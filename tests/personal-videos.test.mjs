import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createPersonalVideos } from '../server/personalVideos.mjs'
import { providerFor } from '../shared/providers.mjs'

const teamId = '9012345678901234567'
const xyq = providerFor('xyq')
const ltx = { name: '工作账号', provider: 'ltx', key: randomUUID() }
const trial = { name: '个人试用', provider: 'xyq', key: randomUUID(), teamId: '0' }
function directory(t) {
  const path = mkdtempSync(join(tmpdir(), 'frameislet-accounts-video-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

function fixture(t) {
  const root = directory(t)
  const file = join(root, '.frameislet-video-accounts.json')
  const userId = randomUUID()
  const jobs = []
  const open = () => createPersonalVideos(root, { userId, jobs: () => jobs })
  const studio = open()
  const remote = { models: xyq.models.slice(0, 2), calls: [] }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    remote.calls.push({ url, headers: init.headers })
    assert.ok(url.startsWith(xyq.base + '/api/biz/v1/skill/'))
    assert.equal(init.redirect, 'error')
    const ok = (data) => Response.json({ ret: '0', data })
    if (url.endsWith('/get_lite_team_list'))
      return ok({ team_info_list: [{ team_id: teamId, team_name: '创作组' }] })
    if (url.endsWith('/get_credit_balance')) return ok({ total_remain_amount: '0' })
    if (url.endsWith('/get_available_model_list'))
      return ok({
        scene: 'web_turbo_video_generator',
        config: { models: remote.models.map((key) => ({ key, kind: 'video' })) },
      })
    assert.fail('本测试仅允许小云雀只读查询')
  })
  const save = (input, guard) => studio.save({ revision: studio.list().revision, ...input }, guard)
  return { root, file, open, studio, remote, jobs, save }
}

test('一份凭据展开同名不同协议，重启保留选择，浏览器视图不含密钥', async (t) => {
  const { file, studio, open, remote, save } = fixture(t)
  const probe = await studio.preview({ provider: ltx.provider, key: ltx.key })
  assert.equal(probe.source, 'catalog')
  assert.equal(studio.list().items.length, 0)
  const data = await save(ltx)
  const [account] = data.items
  assert.equal(account.models.length, 2)
  assert.deepEqual(new Set(account.models.map((m) => m.protocol)), new Set(['ltx-fast', 'ltx-fast-audio']))
  assert.equal(account.models[0].model, account.models[1].model)
  const [first, second] = studio.connections('stamp')
  assert.notEqual(first.id, second.id)
  assert.equal(first.accountId, account.id)
  assert.equal(first.accountName, ltx.name)
  assert.equal(first.personal, true)
  assert.equal(first.external, true)
  assert.equal(first.revision, 'stamp')
  assert.equal(first.source, 'catalog')
  assert.equal(first.base, providerFor(first.protocol).base)
  assert.equal(studio.resolve(account.id), undefined)
  const { config, summary } = studio.resolve(first.id, 'stamp')
  assert.equal(config.key, ltx.key)
  assert.deepEqual(config.connection, first)
  assert.equal(config.interval, 5000)
  assert.equal(summary.hasKey, true)
  assert.equal(summary.connection, undefined)
  assert.ok(!JSON.stringify([probe, data, first, summary]).includes(ltx.key))
  assert.equal(readFileSync(file, 'utf8').split(ltx.key).length, 2)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const restart = open()
  assert.deepEqual(restart.list(), data)
  assert.deepEqual(restart.resolve(second.id, 'stamp').config.connection, second)
  data.items[0].models[0].id = 'spoof'
  first.base = 'https://example.org'
  assert.equal(studio.resolve(second.id).config.key, ltx.key)
  assert.deepEqual(studio.list(), restart.list())
  assert.equal(remote.calls.length, 0)
})

test('同服务多账号、工作区及空间严格隔离，重命名不改账单，换密钥使原账单失效', async (t) => {
  const { studio, open, save, remote, root } = fixture(t)
  const spaces = await studio.spaces({ key: trial.key })
  assert.deepEqual(
    spaces.items.map((s) => s.id),
    ['0', teamId],
  )
  const a = (await save(trial)).items[0]
  const bKey = randomUUID()
  const b = (await save({ ...trial, teamId, key: bKey, name: '团队' })).items[1]
  const aId = a.models[0].id
  const bId = b.models[0].id
  assert.notEqual(aId, bId)
  const resolve = (id) => studio.resolve(id, 'stamp').config
  assert.equal(resolve(aId).teamId, '0')
  assert.equal(resolve(bId).teamId, teamId)
  assert.equal(resolve(bId).teamName, '创作组')
  assert.equal(resolve(bId).key, bKey)
  assert.equal(b.balance, 0)
  const billing = resolve(aId).billingId
  assert.ok(billing)
  assert.notEqual(billing, resolve(bId).billingId)
  assert.equal(open().resolve(aId).config.billingId, billing)
  remote.calls.length = 0
  const probe = await studio.preview({ id: a.id })
  await save({ id: a.id, name: '私人', key: '' })
  assert.ok(remote.calls.length > 0)
  assert.ok(
    remote.calls.every(
      (call) => call.headers.Authorization === 'Bearer ' + trial.key && !call.headers['X-Team-Id'],
    ),
  )
  assert.equal(resolve(aId).billingId, billing)
  const key = randomUUID()
  await save({ id: a.id, key })
  assert.notEqual(resolve(aId).billingId, billing)
  assert.equal(resolve(aId).key, key)
  assert.equal(resolve(bId).key, bKey)
  const views = JSON.stringify([
    spaces,
    probe,
    studio.list(),
    studio.connections(),
    studio.resolve(aId).summary,
  ])
  for (const value of [trial.key, bKey, key, billing, resolve(aId).billingId])
    assert.ok(!views.includes(value))
  const other = createPersonalVideos(directory(t), { userId: 'admin' })
  assert.equal(other.resolve(aId), undefined)
  await assert.rejects(other.save({ id: a.id, revision: other.list().revision }), { status: 404 })
  const wrongOwner = createPersonalVideos(root, { userId: 'admin' })
  assert.equal(wrongOwner.resolve(aId), undefined)
  assert.deepEqual(wrongOwner.connections(), [])
  assert.throws(() => wrongOwner.list(), { status: 503 })
})

test('不采纳客户端的地址、模型、无效扣费空间或跨账号密钥，未发送请求', async (t) => {
  const { studio, remote, save } = fixture(t)
  const { id } = (await save(ltx)).items[0]
  const data = studio.list()
  for (const patch of [
    { provider: 'h3' },
    { provider: 'ltx-msr' },
    { provider: 'custom' },
    { base: 'https://example.org' },
    { models: [] },
    { teamVisible: true },
    { billingId: randomUUID() },
    { protocol: 'h3' },
    { key: '' },
    { name: 'x' + ltx.key },
    { name: '\n' },
    { key: 'invalid key' },
  ])
    await assert.rejects(save({ ...ltx, name: '二', ...patch }))
  await assert.rejects(save({ ...ltx, key: randomUUID() }), { status: 409 })
  for (const patch of [
    { provider: 'xyq' },
    { teamId: '0' },
    { workspace: 'ws-test' },
    { region: 'us-east-1' },
  ]) {
    await assert.rejects(save({ id, ...patch }))
    await assert.rejects(studio.preview({ id, ...patch }))
  }
  await assert.rejects(studio.spaces({ id }))
  assert.equal(remote.calls.length, 0)
  assert.deepEqual(studio.list(), data)
})

test('小云雀切换扣费空间需重填密钥与明确确认，保留模型编号并更新账单标识', async (t) => {
  const { studio, open, save, remote } = fixture(t)
  const before = await save(trial)
  const [{ id, models }] = before.items
  const original = studio.resolve(models[0].id).config
  const change = { id, teamId, confirmScopeChange: true }
  remote.calls.length = 0
  await assert.rejects(studio.preview({ id, teamId }), /重新填写密钥/)
  await assert.rejects(save({ ...change, key: '' }), /重新填写密钥/)
  await assert.rejects(save({ ...change, key: trial.key, provider: 'seedance' }), /不能更换平台/)
  for (const confirmScopeChange of [undefined, false, 'true'])
    await assert.rejects(save({ id, teamId, key: trial.key, confirmScopeChange }), /请先确认/)
  assert.equal(remote.calls.length, 0)
  const key = randomUUID()
  const preview = await studio.preview({ id, teamId, key })
  assert.equal(preview.teamName, '创作组')
  assert.ok(remote.calls.every((c) => c.headers.Authorization === 'Bearer ' + key))
  assert.ok(remote.calls.some((c) => c.headers['X-Team-Id'] === teamId))
  assert.ok(!JSON.stringify(preview).includes(key))
  await assert.rejects(save({ ...change, teamId: '123', key }), /不属于/)
  assert.deepEqual(studio.list(), before)
  // Re-entering the same credential for another space still changes billing.
  const next = await save({ ...change, provider: 'xyq', key: trial.key, name: '工作室' })
  assert.equal(next.items[0].id, id)
  assert.deepEqual(next.items[0].models, models)
  assert.equal(next.items[0].teamName, '创作组')
  assert.equal(next.items[0].name, '工作室')
  assert.deepEqual(open().list(), next)
  const changed = open().resolve(models[0].id).config
  assert.equal(changed.teamId, teamId)
  assert.notEqual(changed.billingId, original.billingId)
  assert.equal(changed.key, trial.key)
  await save({ id, teamId, key: '' })
  assert.equal(studio.resolve(models[0].id).config.billingId, changed.billingId)
})

test('改名可离线保存，不重查平台、不带入凭据和空间修改，拒绝陈旧请求', async (t) => {
  const { studio, open, save, remote } = fixture(t)
  const [{ id, models }] = (await save(trial)).items
  const before = await save(ltx)
  const original = studio.resolve(models[0].id).config
  remote.calls.length = 0
  const patch = { id, name: '小云雀个人', renameOnly: true }
  for (const wrong of [
    { id: undefined },
    { name: undefined },
    { name: trial.key },
    { name: ltx.key },
    { name: ltx.name },
    { key: randomUUID() },
    { teamId },
    { provider: trial.provider },
  ])
    await assert.rejects(save({ ...patch, ...wrong }))
  await assert.rejects(studio.preview(patch))
  await assert.rejects(
    save(patch, () => {
      throw Error('会话已失效')
    }),
    /会话已失效/,
  )
  assert.deepEqual(studio.list(), before)
  const renamed = await save(patch)
  await assert.rejects(save({ ...patch, revision: before.revision }), { status: 409 })
  const restarted = open()
  assert.equal(renamed.items[0].name, patch.name)
  assert.equal(renamed.items[0].updatedAt, before.items[0].updatedAt)
  assert.deepEqual(renamed.items[0].models, models)
  assert.deepEqual(renamed.items[1], before.items[1])
  assert.deepEqual(restarted.list(), renamed)
  const config = restarted.resolve(models[0].id).config
  assert.equal(config.key, original.key)
  assert.equal(config.billingId, original.billingId)
  assert.equal(config.connection.accountName, patch.name)
  assert.equal(remote.calls.length, 0)
})

test('有任务、等待发现期间新任务或并发改名均阻止切换扣费空间', async (t) => {
  const { studio, open, save, remote, jobs } = fixture(t)
  const before = await save(trial)
  const [{ id, models }] = before.items
  const patch = { id, key: trial.key, teamId, confirmScopeChange: true }
  const job = { profileId: models[0].id, status: 'uncertain' }
  remote.calls.length = 0
  jobs.push(job)
  await assert.rejects(save(patch), { status: 409 })
  assert.equal(remote.calls.length, 0)
  jobs.pop()
  const switching = save(patch)
  jobs.push({ ...job, status: 'queued' })
  await assert.rejects(switching, { status: 409 })
  assert.deepEqual(studio.list(), before)
  jobs.pop()
  const retry = save(patch)
  const renamed = await save({ id, name: '改名优先', renameOnly: true })
  await assert.rejects(retry, { status: 409 })
  assert.equal(renamed.items[0].teamId, '0')
  assert.deepEqual(open().list(), renamed)
})

test('百炼跨地域后休眠的专属模型不会阻止重启，恢复原地域后复用原编号', async (t) => {
  const root = directory(t)
  const open = () => createPersonalVideos(root)
  const studio = open()
  const us = { workspace: 'ws-us', region: 'us-east-1', key: randomUUID() }
  const cn = { workspace: 'ws-cn', region: 'cn-beijing', key: randomUUID() }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const host = new URL(url).hostname
    calls.push([host, init.headers.Authorization])
    const models = [{ model: 'happywan' }, { model: 'happywan-prime-us' }]
    return Response.json({ output: { models } })
  })
  const before = await studio.save({
    name: '团队',
    provider: 'happywan',
    revision: studio.list().revision,
    ...us,
  })
  const [{ id, models }] = before.items
  const update = { id, revision: before.revision, confirmScopeChange: true }
  assert.equal(models.length, 2)
  await assert.rejects(studio.save({ ...update, region: cn.region }), /重新填写密钥/)
  await assert.rejects(studio.save({ ...update, workspace: cn.workspace }), /重新填写密钥/)
  await assert.rejects(studio.save({ ...update, ...cn, confirmScopeChange: false }), /请先确认/)
  assert.equal(calls.length, 1)
  const preview = await studio.preview({ id, ...cn })
  assert.equal(preview.models.length, 1)
  assert.deepEqual(studio.list(), before)
  const next = await studio.save({ ...update, ...cn })
  assert.deepEqual(next.items[0].models, [models[0]])
  assert.deepEqual(calls.slice(1), Array(2).fill(['ws-cn.cn-beijing.maas.aliyuncs.com', 'Bearer ' + cn.key]))
  const restarted = open()
  assert.deepEqual(restarted.list(), next)
  assert.equal(restarted.resolve(models[1].id), undefined)
  assert.equal(restarted.resolve(models[0].id).config.base, 'https://ws-cn.cn-beijing.maas.aliyuncs.com')
  const restored = await restarted.save({ ...update, ...us, revision: next.revision })
  assert.deepEqual(restored.items[0].models, models)
  assert.deepEqual(open().list(), restored)
})

test('百炼按原空间同步，失败不回显密钥、不替换配置，重启重新构造官方地址', async (t) => {
  const root = directory(t)
  const file = join(root, '.frameislet-video-accounts.json')
  const studio = createPersonalVideos(root)
  const profile = { provider: 'happywan', workspace: 'ws-demo', region: 'cn-beijing', key: randomUUID() }
  const base = 'https://ws-demo.cn-beijing.maas.aliyuncs.com'
  const replacement = randomUUID()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls++
    assert.ok(url.startsWith(base + '/api/v1/models?'))
    assert.equal(init.redirect, 'error')
    if (init.headers.Authorization === 'Bearer ' + replacement)
      return new Response(replacement, { status: 401 })
    assert.equal(init.headers.Authorization, 'Bearer ' + profile.key)
    return Response.json({ output: { models: [{ model: 'happywan' }, { model: 'other' }] } })
  })
  const data = await studio.save({ ...profile, name: '创作组', revision: studio.list().revision })
  const [{ id, models, workspace, region }] = data.items
  assert.equal(models.length, 1)
  assert.equal(workspace, profile.workspace)
  assert.equal(region, profile.region)
  const text = readFileSync(file, 'utf8')
  await assert.rejects(
    studio.save({ id, key: replacement, revision: data.revision }),
    (e) => !e.message.includes(replacement),
  )
  await assert.rejects(studio.preview({ id, workspace: 'ws-other' }))
  await assert.rejects(studio.preview({ id, region: 'us-east-1' }))
  await assert.rejects(studio.preview({ ...profile, workspace: profile.key }))
  assert.equal(calls, 2)
  assert.equal(readFileSync(file, 'utf8'), text)
  const raw = JSON.parse(text)
  raw.items[0].base = 'https://example.org'
  writeFileSync(file, JSON.stringify(raw))
  const config = createPersonalVideos(root).resolve(models[0].id).config
  assert.equal(config.base, base)
  assert.equal(config.key, profile.key)
})

test('待恢复任务锁定原密钥和模型，失去权限的模型不再可选，恢复权限后复用原编号', async (t) => {
  const { studio, open, jobs, remote, save } = fixture(t)
  const { id, models } = (await save(trial)).items[0]
  const [first, second] = models
  const before = studio.list()
  jobs.push({ profileId: second.id, status: 'paused' })
  remote.models = [first.model]
  await assert.rejects(save({ id }), { status: 409 })
  assert.deepEqual(studio.list(), before)
  for (const status of ['queued', 'paused', 'uncertain', 'unconfirmed', 'download_failed']) {
    jobs[0].status = status
    await assert.rejects(save({ id, key: randomUUID() }), { status: 409 })
    assert.throws(() => studio.remove({ id, revision: before.revision }), { status: 409 })
  }
  jobs[0].status = 'completed'
  await save({ id })
  const restart = open()
  assert.equal(restart.connections().length, 1)
  assert.equal(restart.resolve(second.id), undefined)
  assert.equal(restart.list().items[0].models.length, 1)
  remote.models = [first.model, second.model]
  const restored = await restart.save({ id, revision: restart.list().revision })
  assert.deepEqual(restored.items[0].models, models)
  const empty = restart.remove({ id, revision: restored.revision })
  assert.deepEqual(empty.items, [])
  assert.equal(restart.resolve(first.id), undefined)
  assert.deepEqual(open().list(), empty)
  const replacement = (await restart.save({ ...trial, revision: empty.revision })).items[0]
  assert.notEqual(replacement.id, id)
  assert.notEqual(replacement.models[0].id, first.id)
})

test('并发同步只接受一个版本，等待期间权限失效或新增任务禁止写入', async (t) => {
  const { studio, open, save, jobs } = fixture(t)
  await assert.rejects(studio.save(ltx), { status: 409 })
  const results = await Promise.allSettled([save(ltx), save({ ...ltx, name: '并行' })])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409)
  const before = studio.list()
  const { id, models } = before.items[0]
  let enabled = true
  const pending = save({ id }, () => {
    if (!enabled) throw Error('会话已失效')
  })
  enabled = false
  await assert.rejects(pending, /会话已失效/)
  const replacement = save({ id, key: randomUUID() })
  jobs.push({ profileId: models[0].id, status: 'uncertain' })
  await assert.rejects(replacement, { status: 409 })
  assert.throws(
    () =>
      studio.remove({ id, revision: before.revision }, () => {
        throw Error('已禁用')
      }),
    /已禁用/,
  )
  assert.deepEqual(studio.list(), before)
  const other = open()
  const updated = await save({ id, name: '重命名' })
  assert.throws(() => studio.remove({ id, revision: before.revision }), { status: 409 })
  await assert.rejects(other.save({ id, revision: before.revision }), { status: 409 })
  assert.deepEqual(open().list(), updated)
})

test('损坏的个人配置不提供连接，不覆盖原文件，也不接受私有适配器', async (t) => {
  const { file, open, save } = fixture(t)
  const data = await save(ltx)
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  raw.items[0].models[0].protocol = 'h3'
  for (const text of ['{', JSON.stringify(raw)]) {
    writeFileSync(file, text)
    const broken = open()
    assert.deepEqual(broken.connections(), [])
    assert.throws(() => broken.list(), { status: 503 })
    await assert.rejects(broken.save({ ...ltx, revision: data.revision }), { status: 503 })
    assert.equal(readFileSync(file, 'utf8'), text)
  }
})
