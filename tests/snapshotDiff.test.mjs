import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStore } from '../server/store.mjs'
import { edge, generator, node, samples, template, ORIGINAL, EMPTY } from '../shared/graph.mjs'
import { snapshotDiff } from '../shared/snapshotDiff.mjs'

function example() {
  const graph = template({ title: '纸船', files: ['boat.png'], prompt: '图1 小船漂流' })
  const [ref, shot, result] = graph.nodes
  result.data.assetId = 'motion'
  result.data.runId = ORIGINAL
  const [second, end] = generator('second', 'end', 0, 500, '图1 雾起')
  end.data.runId = EMPTY
  graph.nodes.push(second, end)
  graph.edges.push(edge(second.id, end.id))
  return { graph, order: [shot.id, second.id], ref, shot, result, second, end }
}
const compare = (a, b, runs = []) => snapshotDiff(a, b, samples, runs)

test('snapshot comparison does not report layout changes, duplicate shot titles or dormant references', () => {
  const a = example()
  const b = structuredClone(a)
  b.ref.position.x = 123
  b.second.position.y = 456
  b.graph.nodes.push(node('spare', 0, 100, { kind: 'text', title: '备用', text: '' }))
  assert.deepEqual(compare(a, b), { before: 2, after: 2, rows: [], unchanged: 2 })
})

test('each shot comparison covers effective prompt, renamed shot, references, parameters, final version and trim', () => {
  const a = example()
  const b = structuredClone(a)
  b.ref.data.assetId = 'canal'
  const text = node('upstream', 0, 400, { title: '运镜', kind: 'text', text: '由远及近' })
  b.graph.nodes.push(text)
  b.graph.edges.push(edge(text.id, b.shot.id))
  Object.assign(b.shot.data, {
    title: '开场',
    ratio: '9:16',
    duration: 13,
    steps: 30,
    seed: 9,
    cuts: [{ assetId: 'motion', start: 0, end: 2 }],
  })
  b.result.data.runId = 'v1'
  b.result.data.finalized = true
  b.result.data.takeNotes = { v1: { favorite: true, note: '更自然' } }
  b.shot.data.caption = '这是第一镜'
  const run = { nodeId: b.shot.id, id: 'v1', assetId: 'motion', status: 'completed' }
  const report = compare(a, b, [run])
  assert.equal(report.unchanged, 1)
  assert.equal(report.rows[0].title, '开场')
  const byLabel = Object.fromEntries(report.rows[0].fields.map((field) => [field.label, field]))
  assert.match(byLabel['提示词'].after, /由远及近\n\n图1/)
  assert.match(byLabel['参考'].after, /canal/)
  assert.match(byLabel['选版'].before, /V0/)
  assert.equal(byLabel['选版'].after, 'V1')
  assert.equal(byLabel['定稿'].after, '已定稿')
  assert.equal(byLabel['字幕'].after, '这是第一镜')
  assert.equal(byLabel['选版备注'].after, '已收藏 · 更自然')
  assert.equal(byLabel['裁切'].after, '0.000 – 2.000 秒')
  assert.equal(byLabel['画幅'].after, '9:16')
  assert.equal(byLabel['时长'].after, '13 秒')
  assert.equal(byLabel['步数'].after, '30')
  assert.equal(byLabel['种子'].after, '9')
})
test('different takes of the same video still have independent identities', () => {
  const a = example(),
    b = structuredClone(a)
  a.result.data.runId = 'first'
  b.result.data.runId = 'second'
  const runs = ['second', 'first'].map((id) => ({
    id,
    status: 'completed',
    nodeId: a.shot.id,
    assetId: 'motion',
  }))
  assert.deepEqual(compare(a, b, runs).rows[0].fields, [{ label: '选版', before: 'V1', after: 'V2' }])
})
test('added shots do not mark existing shots as moves, and deleted shots are listed last', () => {
  const a = example(),
    b = structuredClone(a)
  const [third, end] = generator('third', 'third-out', 400, 800, '漂远')
  b.graph.nodes.push(third, end)
  b.graph.edges.push(edge(third.id, end.id))
  b.order.unshift('third')
  assert.deepEqual(
    compare(a, b).rows.map((r) => [r.kind, r.id]),
    [['新增', 'third']],
  )
  assert.deepEqual(
    compare(b, a).rows.map((r) => [r.kind, r.id]),
    [['移除', 'third']],
  )
  b.order.reverse()
  const report = compare(a, b)
  assert.deepEqual(
    report.rows.map((r) => r.id),
    b.order,
  )
  assert.ok(report.rows.slice(0, 2).every((r) => r.fields[0].label === '顺序'))
})
test('snapshot lookup enforces project boundaries and does not save, restore or create a backup', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-diff-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createStore(root)
  const make = () =>
    store.saveProject(template({ title: '片段', files: ['boat.png'], prompt: '图1 落日' }), 0)
  const save = (graph) =>
    store.snapshots.capture({ projectId: graph.id, name: '初稿', revision: graph.revision })
  const g = make()
  const before = save(g).id
  const copy = structuredClone(g)
  copy.nodes[1].data.prompt = '图1 黄昏'
  const after = save(store.saveProject(copy, 1)).id
  const unrelated = save(make()).id
  const args = { project: g.id, before, after }
  const frozen = structuredClone([store.projects.rows, store.snapshots.rows])
  const diff = (query) => store.snapshots.compare(query, store.allAssets())
  assert.equal(diff(args).rows[0].fields[0].after, '图1 黄昏')
  assert.throws(() => diff({ ...args, after: unrelated }), { status: 404 })
  assert.throws(() => diff({ ...args, after: before }), /不同的快照/)
  assert.throws(() => diff({ ...args, before: [before] }), /不同的快照/)
  assert.deepEqual([store.projects.rows, store.snapshots.rows], frozen)
})
