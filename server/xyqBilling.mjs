import { decodeXyqId, xyqBalance, xyqPost, listXyqSpaces } from './xyq.mjs'
import { fail } from './store.mjs'

// Follow @pippit-dev/cli's list-run-credits contract. Look at the selected
// credential's own runs only. Never expose the statement, even to admins.
const date = (time) => new Date(time + 8 * 3600000).toISOString().slice(0, 10)
const validAmount = (n) => Number.isSafeInteger(n) && n >= 0
const synchronizing = new WeakMap()

async function findReceipt(config, job) {
  const ids = decodeXyqId(job.videoId)
  if (!ids) fail('无法识别小云雀任务编号')
  const created = job.acceptedAt || job.created
  // Use China calendar days, with room around midnight for clock skew.
  const body = {
    scope: 'me',
    start_date: date(created - 3600000),
    end_date: date(Math.min(Date.now(), created + 86400000)),
    limit: 200,
  }
  const seen = new Set()
  for (let page = 0; page < 5; page++) {
    const data = await xyqPost(config, '/api/biz/v1/skill/run_credit_list', body)
    if (!Array.isArray(data?.items)) break
    const match = data.items.find((row) => row?.runId === ids.runId && row.threadId === ids.threadId)
    if (match) {
      const { deducted, preDeducted = 0, returned = 0, status } = match
      if (![deducted, preDeducted, returned].every(validAmount)) break
      return {
        deducted,
        preDeducted,
        returned,
        // These are separate ledger columns. Deducted is already the actual
        // charge. A preauthorization and its release are not expenses.
        settled:
          status === 'deducted' ||
          status === 'returned' ||
          (!status && (deducted > 0 || returned > 0) && !preDeducted),
        checkedAt: Date.now(),
      }
    }
    if (
      !data.hasMore ||
      typeof data.nextCursor !== 'string' ||
      !data.nextCursor ||
      data.nextCursor.length > 4096 ||
      seen.has(data.nextCursor)
    )
      break
    seen.add(data.nextCursor)
    body.cursor = data.nextCursor
  }
}

// No change to job.updated: the charge can settle long after rendering and
// must not affect render timing, resubmit a job, or fire another notification.
export function syncReceipt(config, job, jobs) {
  if (
    config.protocol !== 'xyq' ||
    !config.billingId ||
    job.protocol !== 'xyq' ||
    config.teamId !== job.teamId ||
    config.billingId !== job.billingId ||
    config.connection?.id !== job.profileId ||
    !job.videoId
  )
    fail('原小云雀连接或扣费空间已变更，无法同步账单', 409)
  const existing = synchronizing.get(job)
  if (existing) return existing
  const operation = findReceipt(config, job)
    .then((receipt) => {
      if (receipt && (!job.credits?.settled || receipt.settled)) {
        job.credits = receipt
        jobs.save(job)
      }
      return receipt
    })
    .finally(() => synchronizing.delete(job))
  synchronizing.set(job, operation)
  return operation
}

export function registerXyq(app, { admin, settings, userId, hub, store, current, resolve }) {
  app.post('/api/xyq/spaces', admin, async (req, res) => {
    const spaces = await listXyqSpaces(settings.xyqDraft(req.body, userId))
    hub.checkUser(req)
    res.json({ spaces })
  })
  app.post('/api/xyq/balance', admin, async (req, res) => {
    if (!req.body?.teamId) fail('请选择小云雀扣费空间')
    const config = settings.xyqDraft(req.body, userId)
    const balance = await xyqBalance(config)
    hub.checkUser(req)
    res.json({ balance, checkedAt: Date.now(), teamId: config.teamId })
  })
  app.get('/api/xyq/balance', async (req, res) => {
    const { profileId } = req.query
    if (Object.keys(req.query).some((key) => key !== 'profileId')) fail('请先切换到小云雀连接', 409)
    const config = current(profileId)
    if (config.protocol !== 'xyq') fail('请先切换到小云雀连接', 409)
    const balance = await xyqBalance(config)
    hub.checkUser(req)
    const latest = current(profileId)
    if (
      config.connection.revision !== latest.connection.revision ||
      config.connection.id !== latest.connection.id ||
      config.billingId !== latest.billingId
    )
      fail('模型选择已变更，请刷新余额', 409)
    res.json({
      balance,
      checkedAt: Date.now(),
      teamId: config.teamId,
      profileId: config.connection.id,
      revision: config.connection.revision,
    })
  })
  app.post('/api/xyq/receipt', async (req, res) => {
    const job = store.jobs.rows.find((row) => row.id === req.body?.id)
    if (!job || job.protocol !== 'xyq' || !job.videoId || !job.profileId) fail('找不到小云雀任务', 404)
    const receipt = await syncReceipt(resolve(job.profileId), job, store.jobs)
    hub.checkUser(req)
    if (!receipt) fail('未查到匹配的任务账单，请稍后再试', 409)
    res.json(receipt)
  })
}
