import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createStore } from '../server/store.mjs'
import { createQueue } from '../server/queue.mjs'
import { createH3 } from '../server/h3.mjs'
import { library } from '../server/library.mjs'
import { extractFrame, storageReport } from '../server/media.mjs'
import { assemble, EMPTY, ORIGINAL, output, template, validateGraph } from '../shared/graph.mjs'
import { portableProject, remapPackage, restoreProject } from '../shared/archive.mjs'
import { mockH3 } from './mock.mjs'

function studio(t) {
  const root = mkdtempSync(join(tmpdir(), 'studio-check-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createStore(root)
  const graph = store.saveProject(template({ title: '试片', files: ['boat.png'], prompt: '小船漂流' }), 0)
  const [source, shot, result] = graph.nodes
  const params = {
    projectId: graph.id,
    revision: graph.revision,
    name: '初剪',
    order: ['gone', shot.id, shot.id],
  }
  const input = assemble(graph, shot.id, store.allAssets(), [])
  const run = (id, created) =>
    store.jobs.save({
      id,
      created,
      projectId: graph.id,
      nodeId: shot.id,
      status: 'completed',
      input,
      assetId: 'motion',
    })
  return { root, store, graph, shot, source, result, params, input, run }
}
test('snapshots pin the visible take even when following latest and preserve all newer runs on restore', async (t) => {
  const { store, root, params, run, shot, graph } = studio(t)
  run('a', 1)
  const snap = store.snapshots.capture(params)
  const copy = structuredClone(graph)
  copy.nodes[1].data.prompt = '已修改'
  store.saveProject(copy, 1)
  run('b', 2)
  const restarted = createStore(root)
  await assert.rejects(() => restarted.snapshots.restore({ ...params, id: snap.id }), { status: 409 })
  const restored = await restarted.snapshots.restore({ ...params, id: snap.id, revision: 2 })
  assert.deepEqual(restored.order, [shot.id])
  const g = restarted.projects.rows.find((p) => p.id === graph.id)
  const runs = restarted.projectRuns(g.id)
  assert.equal(g.nodes[1].data.prompt, shot.data.prompt)
  assert.equal(output(g.nodes[2].data, runs).id, 'a')
  assert.equal(runs.length, 2)
  const backup = restarted.snapshots.rows.find((s) => s.source === 'restore')
  assert.equal(backup.graph.nodes[1].data.prompt, '已修改')
  assert.equal(backup.graph.nodes[2].data.runId, 'b')
  assert.equal(g.revision, 3)
})
test('an empty take stays empty across restores and package imports without losing later versions', async (t) => {
  const { store, graph, params, run } = studio(t)
  const snap = store.snapshots.capture(params)
  run('later', 2)
  await store.snapshots.restore({ ...params, id: snap.id })
  const g = store.projects.rows.find((p) => p.id === graph.id)
  const runs = store.projectRuns(g.id),
    assets = store.allAssets()
  assert.equal(g.nodes.at(-1).data.runId, EMPTY)
  assert.equal(output(g.nodes.at(-1).data, runs), undefined)
  const { graph: copy, restored } = restoreProject(portableProject(g, assets, runs), assets)
  assert.equal(output(copy.nodes.at(-1).data, restored), undefined)
  assert.equal(restored.length, 1)
})
test('snapshot V0 is independent from later outputs and scoped to its source project', async (t) => {
  const { graph, store, params, run } = studio(t)
  const g = structuredClone(graph)
  g.nodes.at(-1).data.assetId = 'motion'
  store.saveProject(g, 1)
  const item = store.snapshots.capture({ ...params, revision: 2 })
  run('later', 1)
  assert.equal(store.snapshots.rows[0].graph.nodes.at(-1).data.runId, ORIGINAL)
  const other = store.projects.rows[0]
  await assert.rejects(
    () => store.snapshots.restore({ projectId: other.id, id: item.id, revision: other.revision }),
    { status: 404 },
  )
  assert.throws(() => store.snapshots.capture({ ...params, revision: 2, name: ' ' }))
})
test('extract the actual first, last and timestamp frames, preview never creates an asset', async (t) => {
  const { store } = studio(t)
  const get = (position, time, assetId = 'motion') => extractFrame(store, { assetId, position, time })
  const first = await get('first'),
    last = await get('last'),
    middle = await get('time', 1.5)
  assert.equal(first.index, 0)
  assert.equal(last.index, last.count - 1)
  assert.ok(middle.time <= 1.50001 && middle.time > 1.4)
  assert.equal(first.png.toString('ascii', 1, 4), 'PNG')
  assert.ok(!first.png.equals(last.png))
  assert.equal(store.allAssets().length, 4)
  await assert.rejects(get('time', -1))
  await assert.rejects(get('last', 0, 'boat'))
  await assert.rejects(get('first', 0, '../outside'))
})
test('frame source, timecode and index survive media ID remapping', (t) => {
  const { graph, source, store } = studio(t)
  source.data.extracted = { assetId: 'motion', index: 4, time: 0.16 }
  const pkg = portableProject(graph, store.allAssets(), [])
  assert.ok(pkg.media.some((m) => m.id === 'motion'))
  const copy = remapPackage(
    pkg,
    new Map([
      ['motion', 'moved'],
      ['boat', 'new-boat'],
    ]),
  )
  assert.deepEqual(copy.graph.nodes[0].data.extracted, { assetId: 'moved', index: 4, time: 0.16 })
  source.data.extracted.index = -1
  assert.throws(() => validateGraph(graph), /来源/)
})
test('storage counts each file once, and checks templates, snapshots, run inputs, active queues and sources', async (t) => {
  const { graph, store, root, params, input } = studio(t)
  const lib = library(root, store.allAssets)
  const add = (name) => store.addAsset(readFileSync('public/samples/' + name), name)
  const a = await add('boat.png'),
    b = await add('canal.png'),
    v = await add('motion.mp4')
  assert.equal((await add('boat.png')).id, a.id)
  const g = structuredClone(graph)
  g.nodes[0].data.assetId = a.id
  g.nodes[0].data.extracted = { assetId: v.id, index: 1, time: 0.04 }
  store.saveProject(g, 1)
  lib.save(g)
  store.snapshots.capture({ ...params, revision: 2 })
  store.saveProject(graph, 2)
  store.jobs.save({
    id: 'test',
    projectId: g.id,
    input: { ...input, files: [{ id: v.id }] },
    status: 'failed',
  })
  store.queues.save({ id: 'q', status: 'paused', items: [{ expected: { files: [{ id: a.id }] } }] })
  const report = storageReport(store, lib)
  assert.equal(report.items.length, 3)
  assert.ok(report.total >= report.available)
  assert.equal(report.items.find((i) => i.id === a.id).refs.length, 3)
  assert.equal(report.items.find((i) => i.id === v.id).refs.length, 3)
  assert.deepEqual(report.items.find((i) => i.id === b.id).refs, [])
})

async function setup(t) {
  const base = studio(t)
  const fake = await mockH3()
  let client
  const restart = () => {
    client?.close()
    const store = createStore(base.root)
    client = createH3(store, { base: fake.base, interval: 45 })
    return { queue: createQueue(store, client), store }
  }
  const payload = {
    id: 'trial',
    endpoint: fake.base,
    model: '',
    ...base.params,
    items: [{ nodeId: base.shot.id, expected: base.input }],
    variants: { seeds: [3, 5, 9], parallel: 2 },
  }
  t.after(() => {
    client.close()
    fake.close()
  })
  return { ...base, ...fake, payload, restart, ...restart() }
}
async function until(fn) {
  for (let i = 0; i < 600; i++) {
    if (fn()) return
    await sleep(15)
  }
  assert.fail('queue timeout')
}
test('variant batches validate bounds and confirmed inputs before any work or auto-snapshot', async (t) => {
  const { queue, store, payload, state } = await setup(t)
  for (const [seeds, parallel] of [
    [[1], 1],
    [[3, 3], 1],
    [[1, -1], 1],
    [[1, 2, 3, 4, 5, 6, 7], 2],
    [[1, 2], 3],
    [[1, 2, 3, 4], 4],
    [[1, 2], 0],
    [[1, 2], 1.5],
  ]) {
    assert.throws(() => queue.start({ ...payload, variants: { seeds, parallel } }))
  }
  const changed = structuredClone(payload)
  changed.items[0].expected.prompt += '!'
  assert.throws(() => queue.start(changed), { status: 409 })
  assert.equal(store.snapshots.rows.length, 0)
  assert.equal(state.posts, 0)
})
test('parallel seed batches are bounded, resumable and idempotent without changing the saved seed', async (t) => {
  const { queue, store, payload, state, restart, requests, graph } = await setup(t)
  state.mode = 'waiting'
  queue.start(payload)
  await until(() => state.posts === 2)
  assert.equal(queue.current().items.filter((i) => i.status === 'running').length, 2)
  assert.equal(store.snapshots.rows.length, 1)
  queue.start(payload)
  assert.throws(() => queue.start({ ...payload, variants: { seeds: [1, 2, 3], parallel: 1 } }), {
    status: 409,
  })
  assert.throws(() => queue.manual({ id: 'other' }))
  await until(() => state.polls >= 2)
  queue.control({ id: payload.id, action: 'pause' })
  const after = restart()
  state.mode = 'normal'
  await until(() => after.queue.current().items.filter((i) => i.status === 'completed').length === 2)
  assert.equal(state.posts, 2)
  after.queue.control({ id: payload.id, action: 'resume' })
  await until(() => after.queue.current().status === 'completed')
  assert.equal(state.posts, 3)
  assert.deepEqual(requests.map((f) => Number(f.get('seed'))).sort(), [3, 5, 9])
  assert.equal(after.store.projectRuns(graph.id).length, 3)
  assert.equal(after.store.projects.rows.find((g) => g.id === graph.id).nodes[1].data.seed, 3100)
  assert.equal(after.queue.busy(), undefined)
})
test('stop skips remaining candidates but keeps both accepted tasks until settled', async (t) => {
  const { queue, payload, state } = await setup(t)
  state.mode = 'waiting'
  queue.start(payload)
  await until(() => state.posts === 2)
  queue.control({ id: payload.id, action: 'stop' })
  assert.equal(queue.current().status, 'stopping')
  state.mode = 'normal'
  await until(() => queue.current().status === 'stopped')
  assert.equal(state.posts, 2)
  assert.deepEqual(
    queue.current().items.map((i) => i.status),
    ['completed', 'completed', 'skipped'],
  )
})
test('multiple failed seeds can be skipped and retried individually without duplicating another candidate', async (t) => {
  const { queue, payload, state } = await setup(t)
  state.mode = 'invalid'
  queue.start(payload)
  await until(() => queue.current().items.filter((i) => i.status === 'failed').length === 2)
  const [a, b] = queue.current().items
  const control = (item, action) => queue.control({ ...item, id: payload.id, action })
  assert.throws(() => control({ ...a, seed: b.seed }, 'retry'))
  control(a, 'skip')
  state.mode = 'normal'
  control(b, 'retry')
  await until(() => queue.current().status === 'completed')
  assert.deepEqual(
    queue.current().items.map((i) => i.status),
    ['skipped', 'completed', 'completed'],
  )
  assert.equal(state.posts, 4)
})

test('trial matrix preflight rejects malformed combinations before snapshot, request or job creation', async (t) => {
  const { queue, payload, state, store, input } = await setup(t)
  for (const patch of [
    { prompts: ['stale', 'B'] },
    { prompts: [input.prompt, 'B'], images: ['boat', 'motion'], imageLabel: input.files[0].label },
    {
      prompts: [input.prompt, 'B', 'C', 'D'],
      images: ['boat', 'canal'],
      imageLabel: input.files[0].label,
      seeds: [1, 2, 3, 4],
    },
    { images: ['boat', 'gone'], imageLabel: input.files[0].label },
    { prompts: [input.prompt, input.prompt] },
  ])
    assert.throws(() => queue.start({ ...payload, variants: { ...payload.variants, ...patch } }))
  assert.equal(state.posts, 0)
  assert.equal(store.jobs.rows.length, 0)
  assert.equal(store.snapshots.rows.length, 0)
})
test('cartesian queue persists confirmed prompts, actual image uploads and timing, protecting the pinned take', async (t) => {
  const { queue, payload, state, store, input, graph, requests, shot } = await setup(t)
  store.jobs.save({
    id: 'approved',
    created: 1,
    projectId: graph.id,
    nodeId: shot.id,
    status: 'completed',
    input,
    assetId: 'motion',
  })
  graph.nodes.at(-1).data.runId = 'approved'
  graph.nodes.at(-1).data.finalized = true
  payload.revision = store.saveProject(graph, 1).revision
  const before = structuredClone(store.projects.rows.find((g) => g.id === graph.id))
  payload.variants = {
    seeds: [7, 11],
    prompts: [input.prompt, '第二稿'],
    images: ['boat', 'canal'],
    imageLabel: input.files[0].label,
    parallel: 1,
  }
  const queued = queue.start(payload)
  assert.equal(queued.items.length, 8)
  assert.equal(queue.start(payload).id, queued.id)
  assert.throws(
    () => queue.start({ ...payload, variants: { ...payload.variants, prompts: [input.prompt, '其他'] } }),
    { status: 409 },
  )
  await until(() => queue.current().status === 'completed')
  assert.equal(state.posts, 8)
  assert.equal(store.snapshots.rows.length, 1)
  const runs = store.projectRuns(graph.id)
  for (const [i, item] of queue.current().items.entries()) {
    const job = runs.find((r) => r.id === item.jobId)
    assert.deepEqual(job.cell, item.cell)
    assert.equal(item.cell.index, i)
    assert.equal(requests[i].get('prompt'), i < 4 ? input.prompt : '第二稿')
    assert.equal(requests[i].get('seed'), i % 2 ? '11' : '7')
    assert.equal(
      [...requests[i].values()].find((v) => typeof v !== 'string').name,
      i % 4 < 2 ? 'boat.png' : 'canal.png',
    )
    assert.ok(job.startedAt >= job.created && job.remoteCompletedAt >= job.startedAt)
    assert.equal(job.input.files[0].id, i % 4 < 2 ? 'boat' : 'canal')
  }
  assert.deepEqual(
    store.projects.rows.find((g) => g.id === graph.id),
    before,
  )
  assert.equal(before.nodes.at(-1).data.runId, 'approved')
})
test('two failed cells with the same seed remain independently recoverable after restart', async (t) => {
  const { queue, payload, state, input, restart, requests } = await setup(t)
  state.mode = 'invalid'
  payload.variants = { seeds: [9], prompts: [input.prompt, '第二稿'], parallel: 2 }
  queue.start(payload)
  await until(() => queue.current().items.every((i) => i.status === 'failed'))
  const next = restart().queue
  const [first, second] = next.current().items
  const act = (item, action, cellIndex) =>
    next.control({
      id: payload.id,
      action,
      nodeId: item.nodeId,
      jobId: item.jobId,
      seed: item.seed,
      cellIndex,
    })
  assert.throws(() => act(first, 'retry'), { status: 409 })
  assert.throws(() => act(first, 'retry', 1), { status: 409 })
  act(first, 'skip', 0)
  state.mode = 'normal'
  act(second, 'retry', 1)
  await until(() => next.current().status === 'completed')
  assert.equal(state.posts, 3)
  assert.equal(requests.at(-1).get('prompt'), '第二稿')
  assert.deepEqual(
    next.current().items.map((i) => i.status),
    ['skipped', 'completed'],
  )
})
