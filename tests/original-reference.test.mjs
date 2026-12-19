import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  assemble,
  edge,
  generator,
  node,
  ORIGINAL,
  template,
  samples,
  validateGraph,
} from '../shared/graph.mjs'
import { recordOriginals, inspectTakes } from '../shared/takes.mjs'
import { portableProject, remapPackage, restoreProject } from '../shared/archive.mjs'
import { snapshot } from '../shared/workspace.mjs'
import { createStore } from '../server/store.mjs'

function pair() {
  const graph = template({ title: '双镜', prompt: '图1 和图2', files: ['boat.png', 'canal.png'] })
  const [, , first, original] = graph.nodes
  original.data.assetId = 'motion'
  const [second, out] = generator('second', 'out', 800, 300, '跟随视频1')
  const text = node('line', 20, 200, { kind: 'text', title: '分镜', text: '镜头从水面升起' })
  out.data.assetId = 'motion'
  graph.nodes.push(second, out, text)
  graph.edges.push(edge(original.id, second.id), edge(second.id, out.id), edge(text.id, first.id))
  return graph
}
const inspect = (g, runs = [], assets = samples) => inspectTakes(g, assets, runs)
const all = (g) => recordOriginals(g, samples, [], 'confirmed')

test('旧原片须手动确认，批量设置只处理未设参照的镜头，始终不推断原片参数', () => {
  const g = pair(),
    first = g.nodes[2].id
  assert.equal(inspect(g).get(first).originalStatus, 'unknown')
  const one = recordOriginals(g, samples, [], 'confirmed', first)
  assert.equal(g.nodes[3].data.originalReference, undefined)
  assert.equal(inspect(one).get(first).originalStatus, 'confirmed')
  assert.equal(inspect(one).get('second').originalStatus, 'unknown')
  one.nodes[2].data.seed++
  const both = all(one)
  assert.deepEqual(inspect(both).get(first).changes, ['种子'])
  assert.deepEqual(inspect(both).get('second').changes, [])
  assert.deepEqual(inspect(both).get('second').matches, [])
  assert.equal(inspect(both).get(first).current.run, undefined)
  assert.equal(all(both), both)
  const revised = recordOriginals(both, samples, [], 'confirmed', first)
  assert.deepEqual(inspect(revised).get(first).changes, [])
})

test('改回输入后取消标记，跟踪上游文本、参考顺序和全部生成参数，忽略布局和标题', () => {
  const g = all(pair())
  const n = g.nodes[2],
    base = { ...n.data }
  const changes = () => inspect(g).get(n.id).changes
  g.nodes[0].position.y += 2
  g.nodes[1].data.title = '清晨'
  n.data.prompt += '  '
  assert.deepEqual(changes(), [])
  g.nodes.at(-1).data.text += '，转场'
  g.edges.reverse()
  Object.assign(n.data, { duration: 9, ratio: '9:16', steps: 21, seed: 42 })
  assert.deepEqual(changes(), ['提示词', '参考素材', '画幅', '时长', '步数', '种子'])
  g.nodes.at(-1).data.text = '镜头从水面升起'
  g.edges.reverse()
  Object.assign(n.data, base)
  assert.deepEqual(changes(), [])
})

test('上游成片变化会标记下游原片，有生成记录的当前版本仍与实际请求对比', () => {
  const g = all(pair())
  const assets = [...samples, { ...samples.find((a) => a.id === 'motion'), id: 'new-file' }]
  const gen = g.nodes[2]
  gen.data.prompt += '！'
  const run = {
    nodeId: gen.id,
    status: 'completed',
    assetId: 'new-file',
    id: 'v1',
    input: assemble(g, gen.id, assets, []),
  }
  const takes = inspect(g, [run], assets)
  assert.deepEqual(takes.get(gen.id).changes, [])
  assert.deepEqual(takes.get(gen.id).originalChanges, ['提示词'])
  assert.deepEqual(takes.get('second').changes, ['参考素材'])
  assert.deepEqual(
    takes.get(gen.id).matches.map((v) => v.id),
    ['v1'],
  )
  const copy = snapshot(g, [gen.id], [run], '新模板')
  assert.equal(copy.nodes.find((n) => n.data.owner === gen.id).data.originalReference, undefined)
  g.nodes[3].data.runId = ORIGINAL
  assert.deepEqual(inspect(g, [run], assets).get(gen.id).changes, ['提示词'])
  assert.deepEqual(inspect(g, [run], assets).get('second').changes, [])
})

test('旧工程包导入自动建立参照，带参照的新包在媒体 ID 重映射后仍能识别历史变化', () => {
  const g = pair(),
    id = g.nodes[2].id
  const legacy = restoreProject(portableProject(g, samples, []), samples)
  assert.equal(inspect(legacy.graph).get(id).originalStatus, 'import')
  const confirmed = all(g)
  confirmed.nodes[2].data.duration++
  const ids = new Map(samples.map((a) => [a.id, 'new-' + a.id]))
  const media = samples.map((a) => ({ ...a, id: ids.get(a.id) }))
  const doc = remapPackage(portableProject(confirmed, samples, []), ids)
  const { graph } = restoreProject(doc, media)
  const take = inspect(graph, [], media).get(id)
  assert.equal(take.originalStatus, 'confirmed')
  assert.deepEqual(take.changes, ['时长'])
})

test('输入参照不包含原始提示词、文件名、路径，也不会将已移除的素材加入工程包', () => {
  const g = all(pair())
  g.nodes.shift()
  g.edges.shift()
  const doc = portableProject(g, samples, [])
  const reference = doc.graph.nodes[2].data.originalReference
  assert.ok(reference)
  assert.doesNotMatch(JSON.stringify(reference), /boat|canal|图1|水面|png|\/|\\/)
  assert.equal(
    doc.media.some((m) => m.id === 'boat'),
    false,
  )
  assert.deepEqual(inspect(restoreProject(doc, samples).graph).get(g.nodes[1].id).changes, ['参考素材'])
  for (const bad of [
    null,
    { ...reference, path: 'other' },
    { ...reference, prompt: 'raw' },
    { ...reference, files: [{ id: 'other' }] },
  ]) {
    g.nodes[2].data.originalReference = bad
    assert.throws(() => validateGraph(g), /参照/)
  }
})

test('只对新建含 V0 的画布自动设参照，旧画布保存不回填，快照可显示和还原参照变化', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-v0-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const fresh = createStore(root).saveProject(pair(), 0)
  assert.equal(inspect(fresh).get('second').originalStatus, 'import')
  const old = pair()
  writeFileSync(join(root, 'projects', old.id + '.json'), JSON.stringify({ ...old, revision: 1 }))
  const store = createStore(root)
  const saved = store.saveProject(old, 1)
  assert.equal(inspect(saved).get('second').originalStatus, 'unknown')
  const projectId = old.id
  const snap = (revision) => store.snapshots.capture({ projectId, revision, name: '进度' }).id
  const a = snap(2)
  store.saveProject(all(saved), 2)
  const b = snap(3)
  const diff = store.snapshots.compare({ project: projectId, before: a, after: b }, samples)
  assert.equal(diff.rows.length, 2)
  assert.equal(diff.rows[0].fields[0].label, '原片参照')
  await store.snapshots.restore({ projectId, id: a, revision: 3 })
  assert.equal(
    inspect(store.projects.rows.find((p) => p.id === projectId)).get('second').originalStatus,
    'unknown',
  )
})
