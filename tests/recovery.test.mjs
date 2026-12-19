import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { createH3 } from '../server/h3.mjs'
import { createQueue } from '../server/queue.mjs'
import { createSettings } from '../server/settings.mjs'
import { describeRun, needsReview } from '../shared/generation.mjs'
import { template, samples } from '../shared/graph.mjs'
import { planQueue } from '../shared/queue.mjs'

function fake(t) {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-recovery-'))
  const file = join(root, 'mock')
  writeFileSync(file, 'test fixture')
  const collection = () => ({
    rows: [],
    save(row) {
      if (!this.rows.includes(row)) this.rows.unshift(row)
      return row
    },
  })
  const g = { ...template({ files: ['boat.png'], prompt: '湖面' }, 'scene', 'Mock'), revision: 1 }
  const nodeId = g.nodes.find((n) => n.data.kind === 'generate').id
  const store = {
    jobs: collection(),
    queues: collection(),
    projects: { rows: [g] },
    snapshots: {
      capture() {
        return { id: 'snapshot' }
      },
    },
    pathFor: () => file,
    addAsset: () => ({ id: 'take' }),
    allAssets: () => samples,
    projectRuns: () => store.jobs.rows,
  }
  const settings = createSettings(root, {}, () => store.jobs.rows)
  settings.saveProfile({ base: 'http://example.invalid', name: 'Mock' })
  const connection = settings.connection()
  const h = createH3(store, { ...settings.config(), interval: 2 })
  const queue = createQueue(store, h)
  const state = { posts: 0, list: 200, create: 200, poll: 200, download: 200 }
  t.after(() => {
    h.close()
    rmSync(root, { recursive: true, force: true })
  })
  const reject = (status, id) =>
    Response.json({ detail: 'rejected', id }, { status, headers: { 'Retry-After': '45' } })
  t.mock.method(global, 'fetch', async (url, init) => {
    const action = (init.method || 'GET') + ' ' + new URL(url).pathname
    if (action === 'GET /health') return Response.json({ status: 'ok' })
    if (action === 'GET /v1/models')
      return state.list === 200 ? Response.json({ data: [{ id: 'Mock' }] }) : reject(state.list)
    if (action === 'POST /v1/videos') {
      state.posts++
      if (state.create === 0) throw Error('offline')
      if (state.create !== 200) return reject(state.create, state.remoteId)
      return Response.json({ id: 'remote', status: 'queued' })
    }
    if (action === 'GET /v1/videos/remote')
      return state.poll === 200 ? Response.json({ status: 'completed' }) : reject(state.poll)
    if (action === 'GET /v1/videos/remote/content')
      return state.download === 200 ? new Response(Buffer.from('0000ftyp')) : reject(state.download)
    throw Error('unexpected request ' + action)
  })
  const submit = (id, reviewed) =>
    queue.manual({ nodeId, revision: 1, projectId: g.id, id, connection, reviewed })
  const start = (id, variants) =>
    queue.start({
      id,
      projectId: g.id,
      revision: 1,
      endpoint: connection.base,
      model: connection.model,
      connection,
      variants,
      items: planQueue(g, [nodeId], samples, []).map(({ nodeId, expected }) => ({ nodeId, expected })),
    })
  async function done() {
    for (let i = 0; i < 300; i++) {
      await sleep(5)
      if (!h.active() && queue.current()?.status !== 'running') return store.jobs.rows[0]
    }
    assert.fail('mock timeout')
  }
  return { state, h, queue, store, settings, connection, submit, start, done }
}

test('创建明确拒绝时队列允许手动重试，401/403/413/429 给出对应处理方式', async (t) => {
  const { state, start, queue, done } = fake(t)
  for (const [code, reason] of [
    [401, /密钥/],
    [403, /密钥/],
    [413, /压缩/],
    [429, /45 秒/],
    [422, /画幅/],
  ]) {
    state.create = code
    const id = 'q' + code
    start(id)
    const job = await done()
    assert.equal(job.status, 'failed')
    assert.match(describeRun(job).hint, reason)
    assert.equal(queue.current().items[0].retryable, true)
    queue.control({ id, action: 'stop' })
  }
  assert.equal(state.posts, 5)
})
test('同样的 HTTP 错误发生在轮询或下载时保护远端任务，明确带任务 ID 时保留恢复能力', async (t) => {
  const { state, submit, h, done, connection } = fake(t)
  state.create = 403
  state.remoteId = 'remote'
  submit('accepted')
  const job = await done()
  assert.equal(job.status, 'uncertain')
  assert.equal(job.videoId, 'remote')
  const end = () => h.endTracking({ projectId: 'scene', id: job.id, confirmed: true })
  assert.throws(end, { status: 409 })
  state.poll = 401
  h.resume(job.id, undefined, connection)
  assert.throws(end, { status: 409 })
  assert.equal((await done()).status, 'paused')
  assert.throws(end, { status: 409 })
  state.poll = 200
  state.download = 413
  h.resume(job.id, undefined, connection)
  assert.equal((await done()).status, 'download_failed')
  assert.throws(end, { status: 409 })
  assert.equal(state.posts, 1)
})
test('重做不自动结束未知提交，明确核对后仅结束本机跟踪并解锁旧连接', async (t) => {
  const { state, submit, done, h, settings, connection, store } = fake(t)
  state.create = 0
  submit('original')
  const old = await done()
  assert.equal(old.status, 'uncertain')
  state.create = 200
  submit('new', old.id)
  assert.equal((await done()).status, 'completed')
  assert.throws(() => settings.remove({ id: connection.id }), { status: 409 })
  const end = { id: 'original', projectId: 'scene', confirmed: true }
  assert.throws(() => h.endTracking({ ...end, confirmed: false }), { status: 409 })
  assert.throws(() => h.endTracking({ ...end, projectId: 'other' }), { status: 409 })
  assert.equal(h.endTracking(end).status, 'tracking_ended')
  assert.equal(needsReview(old), false)
  assert.equal(store.jobs.rows.length, 2)
  assert.ok(old.error)
  assert.equal(state.posts, 2)
  settings.remove({ id: connection.id })
})
test('暂停队列结束未知本地跟踪后仍需要手动确认重试', async (t) => {
  const { state, start, done, queue, h } = fake(t)
  state.create = 0
  start('batch')
  const job = await done()
  assert.equal(queue.current().items[0].retryable, false)
  h.endTracking({ id: job.id, projectId: 'scene', confirmed: true })
  await sleep(15)
  assert.equal(queue.current().items[0].retryable, true)
  assert.equal(state.posts, 1)
  assert.equal(queue.current().status, 'paused')
  state.create = 200
  queue.control({ id: 'batch', action: 'retry', jobId: job.id, nodeId: job.nodeId })
  assert.equal((await done()).status, 'completed')
  assert.equal(state.posts, 2)
})
test('模型列表不支持时允许单镜、批量与试片，鉴权失败和网关异常不会上传', async (t) => {
  const { state, h, submit, start, done } = fake(t)
  for (const code of [404, 405, 501]) {
    state.list = code
    const health = await h.health()
    assert.equal(health.ok, true)
    assert.equal(health.modelListUnsupported, true)
    assert.equal(health.modelListed, undefined)
  }
  submit('one')
  assert.equal((await done()).status, 'completed')
  start('batch')
  assert.equal((await done()).status, 'completed')
  start('trials', { parallel: 1, seeds: [11, 12] })
  assert.equal((await done()).status, 'completed')
  assert.equal(state.posts, 4)
  for (const code of [401, 403, 500]) {
    state.list = code
    assert.equal((await h.health()).ok, false)
    submit('job' + code)
    assert.equal((await done()).status, 'failed')
  }
  assert.equal(state.posts, 4)
})
