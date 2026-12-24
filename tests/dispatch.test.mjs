import test from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { createDispatch } from '../server/dispatch.mjs'
import { createH3 } from '../server/h3.mjs'
import { createImages } from '../server/images.mjs'
import { createQueue } from '../server/queue.mjs'
import { createStore } from '../server/store.mjs'
import { describeRun } from '../shared/generation.mjs'
import { node, template } from '../shared/graph.mjs'
import { planQueue } from '../shared/queue.mjs'

const base = 'http://model.invalid'
const users = ['alice', 'bob', 'carol'].map((id) => ({ id, username: id, secret: randomUUID() }))
async function until(check) {
  for (let i = 0; i < 1200; i++) {
    if (check()) return
    await sleep(5)
  }
  assert.fail('团队队列等待超时')
}

function fixture(t, slots = 1) {
  const root = mkdtempSync(join(tmpdir(), 'dispatch-'))
  const state = { posts: [], released: false, unavailable: false, reject: false, images: 0 }
  const disabled = new Set()
  t.mock.method(global, 'fetch', async (url, init) => {
    const path = new URL(url).pathname
    if (path === '/health') return Response.json({ status: 'ok' })
    if (path === '/v1/models') return Response.json({ data: [{ id: 'test' }] })
    if (path === '/v1/images/generations') {
      state.images++
      return Response.json({ data: [{ b64_json: readFileSync('public/samples/boat.png', 'base64') }] })
    }
    if (path === '/v1/videos') {
      state.posts.push(init.body.get('prompt'))
      if (state.unavailable) throw Error('lost')
      if (state.reject) return Response.json({ detail: 'invalid' }, { status: 422 })
      return Response.json({ id: 'remote_' + state.posts.length, status: 'queued' })
    }
    if (path.endsWith('/content') && state.badDownload)
      return Response.json({ detail: 'bad file' }, { status: 422 })
    if (path.endsWith('/content')) return new Response(Buffer.from('0000ftyp'))
    if (path.startsWith('/v1/videos/remote_'))
      return Response.json({ status: state.released ? 'completed' : 'in_progress' })
    assert.fail('未识别请求')
  })
  let workspaces = []
  let scheduler
  const start = (order = users) => {
    scheduler?.close()
    for (const w of workspaces) w.h3.close()
    const d = createDispatch({ FRAMEISLET_GPU_SLOTS: String(slots) }, (id) => !disabled.has(id))
    scheduler = d
    workspaces = order.map(({ id }) => {
      const path = join(root, id)
      const store = createStore(path)
      const add = store.addAsset
      store.addAsset = (data, name, video) => (video ? { id: 'motion' } : add(data, name, video))
      const g =
        store.projects.rows.find((s) => s.id === 'scene') ||
        store.saveProject(template({ files: ['boat.png'], prompt: id }, 'scene', 'test'), 0)
      const nodeId = g.nodes.find((n) => n.data.kind === 'generate').id
      const lane = d.workspace(id, store)
      const images = createImages(path, store, root, lane)
      const h3 = createH3(store, { base, interval: 10 }, lane)
      const queue = createQueue(store, h3)
      function submit(run = 'one') {
        return queue.manual({ id: run, projectId: g.id, nodeId, revision: g.revision })
      }
      function batch(variants = { seeds: [10, 20, 30], parallel: 3 }) {
        const items = planQueue(g, [nodeId], store.allAssets(), []).map(({ nodeId, expected }) => ({
          nodeId,
          expected,
        }))
        return queue.start({
          id: 'batch',
          projectId: g.id,
          revision: g.revision,
          items,
          variants,
          model: '',
          endpoint: base,
        })
      }
      return { path, store, lane, images, h3, queue, submit, batch }
    })
    return { all: workspaces, stats: (visible = users) => d.usage(visible) }
  }
  t.after(() => {
    scheduler.close()
    for (const w of workspaces) w.h3.close()
    rmSync(root, { recursive: true, force: true })
  })
  return { root, state, disabled, start, ...start() }
}

test('团队名额只允许有效整数，按账号轮流，单账号内先进先出并显示实际位置', async (t) => {
  for (const value of ['0', '1.5', 'NaN', '65'])
    assert.throws(() => createDispatch({ FRAMEISLET_GPU_SLOTS: value }), /GPU_SLOTS/)
  assert.equal(createDispatch({}).usage([]).slots, 1)
  const {
    all: [a, b, c],
    state,
    stats,
  } = fixture(t)
  a.batch()
  await until(() => state.posts.length === 1)
  const job = b.submit()
  c.submit()
  assert.equal(job.status, 'queued')
  assert.equal(job.teamWaiting, true)
  assert.equal(a.queue.current().items[1].teamPosition, 3)
  assert.equal(b.lane.runs([job])[0].teamPosition, 1)
  assert.equal(describeRun(job).title, '等待团队生成名额')
  assert.equal(describeRun(b.lane.runs([job])[0]).title, '等待团队生成名额 · 第 1 位')
  assert.equal(stats().active, 1)
  assert.equal(stats().waiting, 4)
  assert.equal(stats([users[1]]).users.length, 1)
  assert.equal(stats([users[1]]).users[0].position, 1)
  assert.ok(!JSON.stringify(stats()).includes(users[0].secret))
  state.released = true
  await until(() => !stats().active && !stats().waiting)
  assert.deepEqual(state.posts, ['alice', 'bob', 'carol', 'alice', 'alice'])
  assert.equal(a.queue.current().status, 'completed')
  assert.deepEqual(
    stats().users.map((u) => [u.total, u.completed, u.failed]),
    [
      [3, 3, 0],
      [1, 1, 0],
      [1, 1, 0],
    ],
  )
})
test('双名额共享，禁用候排账号不会向服务发出新请求，失败释放名额', async (t) => {
  const {
    all: [a, b, c],
    state,
    disabled,
    stats,
  } = fixture(t, 2)
  a.submit()
  b.submit()
  const pending = c.submit()
  await until(() => state.posts.length === 2)
  assert.equal(stats().active, 2)
  assert.equal(stats().waiting, 1)
  disabled.add('carol')
  state.released = true
  await until(() => !stats().active && !stats().waiting)
  assert.equal(state.posts.length, 2)
  assert.equal(pending.status, 'failed')
  assert.equal(stats().users[2].total, 0)
  assert.throws(() => c.submit('disabled'), { status: 403 })
  disabled.clear()
  state.reject = true
  c.submit('another')
  await until(() => stats().users[2].failed === 1)
  assert.equal(stats().active, 0)
})
test('停止或暂停等待名额中的批次，不误发给模型，不消耗用量', async (t) => {
  const {
    all: [a, b, c],
    state,
    stats,
  } = fixture(t)
  a.submit()
  await until(() => state.posts.length === 1)
  b.batch()
  c.batch()
  b.queue.control({ id: 'batch', action: 'pause' })
  c.queue.control({ id: 'batch', action: 'stop' })
  state.released = true
  await until(() => !stats().active)
  assert.equal(stats().waiting, 0)
  assert.equal(b.queue.current().status, 'paused')
  assert.equal(c.queue.current().status, 'stopped')
  assert.equal(stats().users[2].total, 0)
  assert.deepEqual(state.posts, ['alice'])
  assert.equal(describeRun(b.h3.active()).title, '团队队列已暂停')
  b.queue.control({ id: 'batch', action: 'resume' })
  await until(() => b.queue.current().status === 'completed')
  assert.deepEqual(state.posts, ['alice', 'bob', 'bob', 'bob'])
})
test('批次中的首项失败后，其余待排队的候选不会抢占名额或自动重发', async (t) => {
  const {
    all: [a, b],
    state,
    stats,
  } = fixture(t)
  state.reject = true
  a.batch()
  await until(() => a.queue.current().status === 'paused')
  assert.equal(stats().waiting, 0)
  assert.equal(stats().active, 0)
  assert.equal(state.posts.length, 1)
  state.reject = false
  state.released = true
  b.submit()
  await until(() => b.store.jobs.rows[0].status === 'completed')
  assert.deepEqual(state.posts, ['alice', 'bob'])
  a.queue.control({ id: 'batch', action: 'stop' })
  assert.equal(a.queue.current().status, 'stopped')
})
test('重启后已知远端任务只轮询，先保留运行名额再恢复未发送的等待任务，用量可重建', async (t) => {
  const {
    all: [a, b],
    state,
    start,
  } = fixture(t)
  a.submit()
  await until(() => a.h3.active()?.videoId)
  b.submit()
  const restarted = start([users[1], users[0]])
  await sleep(60)
  assert.deepEqual(state.posts, ['alice'])
  assert.equal(restarted.stats().active, 1)
  assert.equal(restarted.stats().users[1].position, 1)
  state.released = true
  await until(() => !restarted.stats().active && !restarted.stats().waiting)
  assert.deepEqual(state.posts, ['alice', 'bob'])
  const again = start()
  assert.deepEqual(
    again.stats().users.map((u) => u.completed),
    [1, 1, 0],
  )
})
test('提交结果未知时拒绝手填其他账户的远端 ID，重启不重发', async (t) => {
  const {
    all: [a],
    state,
    start,
  } = fixture(t)
  state.unavailable = true
  const job = a.submit()
  await until(() => job.status === 'uncertain')
  const {
    all: [again],
  } = start()
  assert.throws(() => again.h3.resume(job.id, 'remote_2'), { status: 403 })
  assert.equal(state.posts.length, 1)
  again.h3.endTracking({ id: job.id, projectId: 'scene', confirmed: true })
  assert.equal(again.store.jobs.rows[0].status, 'tracking_ended')
})

const draft = { id: 'image', size: '1024x1024', prompt: '图像测试' }
function configure(a, b) {
  const cfg = a.images.save({ enabled: true, model: 'test', base, revision: a.images.settings().revision })
  b.images.reload()
  assert.equal(b.images.settings().model, cfg.model)
  return { ...draft, revision: b.images.settings().revision }
}
test('图像与视频共用团队名额，配置共用，记录和文件读取隔离，按请求去重', async (t) => {
  const {
    all: [a, b],
    state,
    stats,
    start,
  } = fixture(t)
  const req = configure(a, b)
  a.submit()
  await until(() => state.posts.length === 1)
  const r = await b.images.submit(req)
  assert.equal(r.status, 'pending')
  assert.equal(r.teamPosition, 1)
  assert.equal((await b.images.submit(req)).id, r.id)
  assert.throws(() => a.images.status(req.id), { status: 404 })
  assert.throws(() => b.images.reload(), { status: 409 })
  assert.equal(state.images, 0)
  state.released = true
  await until(() => !b.images.busy())
  assert.equal(state.images, 1)
  assert.equal(b.images.status(req.id).status, 'completed')
  assert.equal(stats().users[1].completed, 1)
  const dir = join(b.path, 'image-jobs')
  assert.ok(!readFileSync(join(dir, readdirSync(dir)[0]), 'utf8').includes(draft.prompt))
  const restart = start()
  assert.equal(restart.stats().users[1].completed, 1)
  assert.equal(restart.all[1].images.status(req.id).status, 'completed')
})
test('重启只恢复仍在等待且画布输入一致的图像请求，原输入消失则不提交', async (t) => {
  const {
    all: [a, b, c],
    state,
    start,
  } = fixture(t)
  const req = configure(a, b)
  c.images.reload()
  a.submit()
  await until(() => a.h3.active()?.videoId)
  const g = structuredClone(b.store.projects.rows.find((p) => p.id === 'scene'))
  g.nodes.push(
    node('picture', 0, 0, {
      kind: 'image',
      title: 'test',
      paint: {
        prompt: draft.prompt,
        size: draft.size,
        versions: [],
        job: { ...draft, model: 'test' },
      },
    }),
  )
  b.store.saveProject(g, g.revision)
  await b.images.submit(req)
  await c.images.submit({ ...draft, revision: c.images.settings().revision })
  assert.equal(state.images, 0)
  const restart = start()
  const [, second, third] = restart.all
  assert.equal(second.images.status(req.id).status, 'pending')
  assert.equal(third.images.status(req.id).status, 'failed')
  state.released = true
  await until(() => !second.images.busy())
  assert.equal(state.images, 1)
  assert.equal(second.images.status(req.id).status, 'completed')
})

test('队列暂停时可恢复首条候选的成片下载，后续候选要等明确继续后才提交', async (t) => {
  const {
    all: [a],
    state,
  } = fixture(t)
  state.released = true
  state.badDownload = true
  a.batch()
  await until(() => a.queue.current().status === 'paused')
  const first = a.queue.current().items[0]
  assert.equal(first.jobStatus, 'download_failed')
  assert.equal(state.posts.length, 1)
  state.badDownload = false
  a.queue.resumeJob(first.jobId)
  await until(() => a.queue.current().items[0].status === 'completed')
  assert.equal(state.posts.length, 1)
  assert.equal(a.queue.current().status, 'paused')
  a.queue.control({ id: 'batch', action: 'resume' })
  await until(() => a.queue.current().status === 'completed')
  assert.equal(state.posts.length, 3)
})

test('停用成员时可撤回未提交的图片，不能中断已经发送的请求', async (t) => {
  const {
    all: [a, b],
    state,
    stats,
  } = fixture(t)
  const req = configure(a, b)
  a.submit()
  await until(() => state.posts.length === 1)
  await b.images.submit(req)
  assert.equal(b.images.cancelWaiting(), true)
  assert.equal(b.images.cancelWaiting(), false)
  assert.equal(b.images.status(req.id).status, 'failed')
  assert.equal(stats().waiting, 0)
  state.released = true
  await until(() => !stats().active)
  assert.equal(state.images, 0)
  await b.images.submit({ ...req, id: 'later' })
  await until(() => state.images === 1)
  assert.equal(b.images.cancelWaiting(), false)
  await until(() => !b.images.busy())
  assert.equal(b.images.status('later').status, 'completed')
})
