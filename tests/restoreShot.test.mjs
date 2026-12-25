import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../server/store.mjs'
import { generator, node, edge, assemble, output, ORIGINAL, EMPTY, validateGraph } from '../shared/graph.mjs'
import { timeline } from '../shared/timeline.mjs'
import { snapshotDiff } from '../shared/snapshotDiff.mjs'

async function fixture(t, roles = false) {
  const root = mkdtempSync(join(tmpdir(), 'restore-shot-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createStore(root)
  const alt = await store.addAsset(readFileSync('public/samples/motion.mp4'), 'other.mp4')
  const [first, start] = generator('first', 'start', 0, 0, '图1')
  const [second, end] = generator('second', 'end', 1000, 0, '图1 视频1')
  const shared = node('shared', -700, 0, { kind: 'image', title: 'shared', assetId: 'boat' })
  start.data.assetId = end.data.assetId = 'motion'
  first.data.cuts = [{ assetId: 'motion', start: 0, end: 2.5 }]
  first.data.cueVariants = [{ assetId: 'motion', caption: '一' }]
  first.data.title = 'one'
  second.data.title = 'two'
  if (roles) {
    first.data.videoProfileId = 'snapshot-model'
    first.data.videoMode = 'reference'
    first.data.videoRoles = { shared: 'character1' }
    second.data.videoRoles = { shared: 'scene', start: 'video' }
  }
  const g = store.saveProject(
    {
      id: 'demo',
      name: 'episode',
      nodes: [first, start, second, end, shared],
      edges: [
        edge('shared', 'first'),
        edge('first', 'start'),
        edge('shared', 'second'),
        edge('start', 'second'),
        edge('second', 'end'),
      ],
    },
    0,
  )
  const snap = store.snapshots.capture({ projectId: g.id, revision: 1, name: 'A' })
  const assets = store.allAssets()
  const graph = () => store.projects.rows.find((p) => p.id === g.id)
  const run = (id, created) =>
    store.jobs.save({
      projectId: g.id,
      nodeId: 'first',
      id,
      created,
      status: 'completed',
      assetId: alt.id,
      input: assemble(g, 'first', assets, []),
    })
  const plan = (extra = {}, commit = false) =>
    store.snapshots.shotPlan(
      { projectId: g.id, revision: graph().revision, id: snap.id, shotId: 'first', ...extra },
      assets,
      commit,
    )
  const runs = () => store.projectRuns(g.id)
  return { store, alt, assets, snap, graph, run, plan, runs }
}

test('仅恢复目标镜头，保留布局、顺序、其他镜头引用文件与已编辑内容', async (t) => {
  const { store, assets, graph, run, plan, runs } = await fixture(t)
  const next = structuredClone(graph())
  const [first, start, second, , shared] = next.nodes
  first.data.cuts = []
  first.data.prompt = '新提示词'
  first.position.x = 82
  first.data.marker = { color: 'mint', label: '待确认' }
  first.data.frame = { id: 'a', name: '子画布' }
  start.data.frame = first.data.frame
  start.data.marker = { color: 'blue', label: '已收' }
  first.data.cueVariants = []
  second.data.prompt = '保留'
  shared.data.assetId = 'canal'
  next.shotOrder = ['second', 'first']
  run('later', 1)
  const before = store.saveProject(next, 1)
  const peer = assemble(before, second.id, assets, runs())
  const preview = await plan()
  assert.equal(preview.copies, 1)
  assert.deepEqual(preview.downstream, ['two'])
  assert.ok(preview.diff.fields.some((f) => f.label === '裁切'))
  assert.ok(preview.diff.fields.some((f) => f.label === '字幕打点'))
  assert.equal(store.snapshots.rows.length, 1)
  assert.deepEqual(graph().nodes, before.nodes)
  await plan({ token: preview.token }, true)
  const after = graph()
  validateGraph(after)
  assert.equal(after.revision, 3)
  assert.deepEqual(after.shotOrder, before.shotOrder)
  assert.deepEqual(after.nodes[0].position, first.position)
  assert.equal(after.nodes[0].data.prompt, '图1')
  assert.equal(after.nodes[1].data.runId, ORIGINAL)
  assert.equal(after.nodes[0].data.cueVariants[0].caption, '一')
  assert.equal(after.nodes[0].data.cuts[0].end, 2.5)
  assert.equal(assemble(after, 'first', assets, runs()).files[0].id, 'boat')
  assert.deepEqual(after.nodes[0].data.marker, first.data.marker)
  assert.deepEqual(after.nodes[1].data.marker, start.data.marker)
  const restoredRef = after.edges.find((e) => e.target === 'first').source
  assert.deepEqual(after.nodes.find((n) => n.id === restoredRef).data.frame, first.data.frame)
  const frozen = after.nodes.find((n) => n.data.kind === 'video')
  assert.deepEqual(frozen.data.frame, start.data.frame)
  assert.deepEqual(after.nodes[4], shared)
  assert.deepEqual(after.nodes[2], second)
  assert.deepEqual(assemble(after, 'second', assets, runs()), peer)
  assert.equal(store.snapshots.rows.at(-1).graph.nodes[1].data.runId, 'later')
  assert.equal(store.snapshots.rows.at(-1).source, 'restore')
  assert.equal((await plan()).changed, false)
})

test('上游生成卡已换版时恢复旧引用，原上游和其他镜头不动', async (t) => {
  const { graph, assets, plan, run, runs } = await fixture(t)
  run('later', 1)
  const current = structuredClone(graph())
  const args = { shotId: 'second' }
  const preview = await plan(args)
  assert.equal(preview.frozen, 1)
  assert.equal(preview.copies, 1)
  await plan({ ...args, token: preview.token }, true)
  const after = graph()
  assert.deepEqual(after.nodes[1], current.nodes[1])
  assert.equal(output(after.nodes[1].data, runs()).id, 'later')
  assert.equal(assemble(after, 'second', assets, runs()).files[1].id, 'motion')
  assert.equal((await plan(args)).changed, false)
})

test('恢复已删镜头置于末尾，其他镜头和排序不变', async (t) => {
  const { store, assets, graph, plan } = await fixture(t)
  const copy = structuredClone(graph())
  copy.nodes = copy.nodes.filter((n) => !['first', 'start'].includes(n.id))
  copy.edges = copy.edges.filter((e) => !['first', 'start'].includes(e.source) && e.target !== 'first')
  store.saveProject(copy, 1)
  const preview = await plan()
  assert.equal(preview.added, true)
  await plan({ token: preview.token }, true)
  assert.deepEqual(
    timeline(graph(), assets, []).shots.map((s) => s.id),
    ['second', 'first'],
  )
  assert.equal(store.snapshots.rows.at(-1).graph.nodes.length, 3)
})

test('恢复前核验项目、镜头、修改版本和生成结果，预览过期则不写入', async (t) => {
  const { store, graph, plan, run } = await fixture(t)
  assert.deepEqual(
    (await plan({ shotId: undefined })).shots.map((s) => s.id),
    ['first', 'second'],
  )
  await assert.rejects(() => plan({ shotId: 'not-there' }), { status: 404 })
  await assert.rejects(() => plan({ revision: 0 }), { status: 409 })
  await assert.rejects(() => plan({ projectId: store.projects.rows[0].id }), { status: 404 })
  const { token } = await plan()
  run('new', 2)
  await assert.rejects(() => plan({ token }, true), { status: 409 })
  await assert.rejects(() => plan({}, true), { status: 409 })
  assert.equal(store.snapshots.rows.length, 1)
  assert.equal(graph().revision, 1)
})

test('试验和停用镜头仍可对比与恢复，已有镜头保留当前用途和来源', async (t) => {
  const { store, graph, assets } = await fixture(t)
  const a = structuredClone(graph())
  Object.assign(a.nodes[0].data, { usage: 'trial', branchOf: 'second' })
  store.saveProject(a, 1)
  const snap = store.snapshots.capture({ projectId: a.id, revision: 2, name: 'Trial' })
  const b = structuredClone(graph())
  Object.assign(b.nodes[0].data, { usage: 'off', prompt: '不同' })
  b.nodes[0].data.marker = { label: '待调色', color: 'blue' }
  delete b.nodes[0].data.branchOf
  store.saveProject(b, 2)
  const diff = snapshotDiff({ graph: a, order: [] }, { graph: b, order: [] }, assets, [])
  const fields = diff.rows.find((r) => r.id === 'first').fields.map((f) => f.label)
  assert.ok(fields.includes('颜色标签'))
  assert.ok(fields.includes('提示词') && fields.includes('用途') && fields.includes('分支来源'))
  const body = { projectId: a.id, revision: 3, id: snap.id, shotId: 'first' }
  const plan = await store.snapshots.shotPlan(body, assets)
  assert.ok(plan.shots.some((s) => s.usage === 'trial'))
  await store.snapshots.shotPlan({ ...body, token: plan.token }, assets, true)
  assert.equal(graph().nodes[0].data.usage, 'off')
  assert.equal(graph().nodes[0].data.branchOf, undefined)
  assert.equal(graph().nodes[0].data.prompt, a.nodes[0].data.prompt)
  assert.deepEqual(
    timeline(graph(), assets, []).shots.map((s) => s.id),
    ['second'],
  )
})

test('历史上的空结果保持空白，不隐式选中后来生成的版本', async (t) => {
  const { store, assets, graph, run } = await fixture(t)
  const empty = structuredClone(graph())
  delete empty.nodes[1].data.assetId
  delete empty.nodes[1].data.originalReference
  empty.edges = empty.edges.filter((e) => e.source !== 'start')
  store.saveProject(empty, 1)
  const args = { projectId: empty.id, name: '空镜', revision: 2 }
  const snap = store.snapshots.capture(args)
  run('done', 1)
  const body = { ...args, id: snap.id, shotId: 'first' }
  const { token } = await store.snapshots.shotPlan(body, assets)
  await store.snapshots.shotPlan({ ...body, token }, assets, true)
  assert.equal(graph().nodes[1].data.runId, EMPTY)
  assert.equal(store.projectRuns(empty.id).length, 1)
})

test('单镜恢复给复制的素材及下游冻结视频重绑原来的角色，预览不改当前画布', async (t) => {
  const { graph, store, run, plan, assets, runs } = await fixture(t, true)
  const next = structuredClone(graph())
  const [first, , , , shared] = next.nodes
  shared.data.assetId = 'canal'
  delete first.data.videoProfileId
  first.data.videoMode = 'first'
  first.data.videoRoles = { shared: 'first' }
  run('changed', 1)
  const before = store.saveProject(next, 1)
  const report = await plan()
  for (const field of ['素材用途', '生成模式', '视频模型'])
    assert.ok(report.diff.fields.some((f) => f.label === field))
  assert.deepEqual(graph().nodes, before.nodes)
  assert.deepEqual(graph().nodes[2].data.videoRoles, { shared: 'scene', start: 'video' })
  await plan({ token: report.token }, true)
  const restored = graph()
  const input = restored.edges.find((e) => e.target === 'first').source
  const downstream = restored.edges.find((e) => e.target === 'second' && e.source !== 'shared').source
  assert.notEqual(input, 'shared')
  assert.notEqual(downstream, 'start')
  assert.equal(restored.nodes[0].data.videoProfileId, 'snapshot-model')
  assert.deepEqual(restored.nodes[0].data.videoRoles, { [input]: 'character1' })
  assert.deepEqual(restored.nodes[2].data.videoRoles, { shared: 'scene', [downstream]: 'video' })
  assert.deepEqual(
    assemble(restored, 'second', assets, runs(), 'h3').files.map((f) => f.role),
    ['scene', 'video'],
  )
  assert.equal((await plan()).changed, false)
})
