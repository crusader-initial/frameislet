import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { assemble, check, edge, generator, node, samples, validateGraph } from '../shared/graph.mjs'
import { pairing, prepareResults, changeReferences, setFrame, snapshot } from '../shared/workspace.mjs'
import { library } from '../server/library.mjs'

const card = (graph, id) => graph.nodes.find((n) => n.id === id)
const media = (id, kind, assetId) => node(id, 0, 0, { kind, title: id, assetId })

function sequence() {
  const graph = {
    id: 'episode',
    name: '分镜',
    nodes: [
      media('ref', 'image', 'boat'),
      ...generator('a', 'first', 100, 150, '参考图1'),
      ...generator('b', 'middle', 1150, 100, '接视频1'),
      ...generator('c', 'last', 2100, 50, '接视频1'),
    ],
    edges: [
      edge('ref', 'a'),
      edge('a', 'first'),
      edge('first', 'b'),
      edge('ref', 'b'),
      edge('b', 'middle'),
      edge('middle', 'c'),
      edge('first', 'c'),
      edge('c', 'last'),
    ],
  }
  card(graph, 'b').selected = true
  card(graph, 'b').data.scene = { id: 'one', index: 1, name: '第一场', x: 1150, y: 100 }
  card(graph, 'first').data.runId = 'pinned'
  validateGraph(graph)
  return graph
}

test('从生成节点或结果制作模板，递归收集上游与配对结果，排除下游并固定所选版本', () => {
  const graph = sequence()
  const before = structuredClone(graph)
  const runs = [
    { nodeId: 'a', id: 'new', status: 'completed', assetId: 'newest' },
    { nodeId: 'a', id: 'pinned', status: 'completed', assetId: 'motion' },
    { nodeId: 'b', id: 'current', status: 'completed', assetId: 'clip' },
  ]
  for (const id of ['b', 'middle']) {
    const saved = snapshot(graph, [id], runs, '  水面运镜  ')
    assert.notEqual(saved.id, graph.id)
    assert.equal(saved.name, '水面运镜')
    assert.deepEqual(
      saved.nodes.map((n) => n.id),
      ['ref', 'a', 'first', 'b', 'middle'],
    )
    assert.deepEqual(saved.edges, graph.edges.slice(0, 5))
    assert.equal(card(saved, 'first').data.assetId, 'motion')
    assert.equal(card(saved, 'middle').data.assetId, 'clip')
    assert.ok(saved.nodes.every((n) => !n.selected && !n.data.runId && !n.data.scene))
    assert.deepEqual(card(saved, 'b').position, { x: 1150, y: 100 })
    validateGraph(saved)
  }
  assert.deepEqual(
    snapshot(graph, ['ref'], [], '单张素材').nodes.map((n) => n.id),
    ['ref'],
  )
  assert.throws(() => snapshot(graph, [], [], '空白'), /选择/)
  assert.deepEqual(graph, before)
})

test('只有草稿的分镜保存时保留镜号和提示词，不额外生成结果', () => {
  const [draft] = generator('d', 'unused', 0, 0, '微风拂过')
  draft.data.shot = { code: 'S02', sourceModel: 'local', mode: 'draft', start: 0, end: 5 }
  const graph = { id: 'g', name: '草稿', nodes: [draft], edges: [] }
  const saved = snapshot(graph, ['d'], [], '草稿模板')
  assert.equal(saved.nodes.length, 1)
  assert.deepEqual(saved.nodes[0].data, draft.data)
  assert.deepEqual(saved.edges, [])
})

test('成组、改名、解除分组只影响指定节点，旧图仍可用于撤销', () => {
  const graph = sequence()
  const ids = ['a', 'first']
  const grouped = setFrame(graph, ids, { id: 'intro', name: '片头' })
  const renamed = setFrame(grouped, ids, { id: 'intro', name: '开场' })
  const detached = setFrame(renamed, ['first'], undefined)
  for (const next of [grouped, renamed, detached]) {
    validateGraph(next)
    assert.equal(next.edges, graph.edges)
    assert.equal(card(next, 'b'), card(graph, 'b'))
  }
  for (const id of ids) {
    assert.equal(card(graph, id).data.frame, undefined)
    assert.equal(card(grouped, id).data.frame.name, '片头')
    assert.equal(card(renamed, id).data.frame.name, '开场')
  }
  assert.equal(card(detached, 'first').data.frame, undefined)
  assert.deepEqual(card(detached, 'a').data.frame, { id: 'intro', name: '开场' })
})

function references() {
  const graph = sequence()
  graph.nodes.push(
    media('pic2', 'image', 'canal'),
    media('pic3', 'image', 'boat'),
    media('clip', 'video', 'motion'),
    media('sound', 'audio', 'lake'),
    media('music', 'audio', 'lake'),
    node('script', 0, 0, { kind: 'text', title: '剧本', text: '图1为首帧' }),
  )
  for (const id of ['pic2', 'pic3', 'clip', 'sound', 'music', 'script']) graph.edges.push(edge(id, 'b'))
  graph.edges.push(edge('script', 'c'))
  card(graph, 'b').data.prompt = '图1 图2 图3 图1 图10 视频1 视频2 音频1 音频2'
  validateGraph(graph)
  return graph
}

function reorder(graph, sources) {
  const next = {
    ...graph,
    edges: [...graph.edges.filter((e) => e.target !== 'b'), ...sources.map((id) => edge(id, 'b'))],
  }
  validateGraph(next)
  return changeReferences(graph, next)
}

test('重排图、音频及上游视频引用时一次性映射，保留其他镜头和共享文本', () => {
  const graph = references()
  const original = structuredClone(graph)
  const {
    graph: next,
    changed,
    shared,
    missing,
  } = reorder(graph, ['pic3', 'ref', 'pic2', 'clip', 'first', 'music', 'sound', 'script'])
  assert.equal(changed, true)
  assert.equal(shared, true)
  assert.equal(missing, false)
  assert.equal(card(next, 'b').data.prompt, '图2 图3 图1 图2 图10 视频2 视频1 音频2 音频1')
  assert.equal(card(next, 'script').data.text, '图1为首帧')
  assert.equal(card(next, 'c'), card(graph, 'c'))
  assert.deepEqual(graph, original)
  const unchanged = changeReferences(next, next)
  assert.equal(unchanged.changed || unchanged.shared || unchanged.missing, false)
})

test('失效编号保留显式标记，重新接线不会静默绑定同号素材，提交前拦截', () => {
  const graph = references()
  const cut = reorder(graph, ['pic2', 'pic3', 'clip', 'music', 'script'])
  assert.equal(cut.missing, true)
  assert.equal(
    card(cut.graph, 'b').data.prompt,
    '【缺少图1】 图1 图2 【缺少图1】 图10 【缺少视频1】 视频1 【缺少音频1】 音频1',
  )
  const restored = reorder(cut.graph, ['ref', 'pic2', 'pic3', 'first', 'clip', 'sound', 'music', 'script'])
  assert.equal(
    card(restored.graph, 'b').data.prompt,
    '【缺少图1】 图2 图3 【缺少图1】 图10 【缺少视频1】 视频2 【缺少音频1】 音频2',
  )
  assert.match(check(assemble(restored.graph, 'b', samples, []), samples), /缺少|断开/)
})

function localLibrary(t) {
  const root = mkdtempSync(join(tmpdir(), 'canvas-templates-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, open: () => library(root, () => samples) }
}

test('本地模板保存、重载、查重和删除可跨实例验证', (t) => {
  const { open } = localLibrary(t)
  const graph = snapshot(sequence(), ['b'], [], '水面模板')
  const { id, name } = graph
  const info = { id, name, count: graph.nodes.length }
  assert.deepEqual(open().save(graph), info)
  const [item] = open().list()
  const { updated, ...saved } = open().get(id)
  assert.ok(Number.isFinite(updated))
  assert.deepEqual(item, { ...info, updated })
  assert.deepEqual(saved, JSON.parse(JSON.stringify(graph)))
  assert.throws(() => open().save(graph), { status: 409 })
  assert.deepEqual(open().remove(id), { id })
  assert.deepEqual(open().list(), [])
  assert.throws(() => open().get(id), { status: 404 })
  assert.throws(() => open().remove(id), { status: 404 })
})

test('模板库拒绝无效 ID、空模板、过长名称和缺失素材，失败不落盘', (t) => {
  const store = localLibrary(t).open()
  const graph = snapshot(sequence(), ['ref'], [], '参考图')
  assert.throws(() => store.get('../other'), { status: 400 })
  assert.throws(() => store.save({ ...graph, nodes: [] }), { status: 400 })
  assert.throws(() => store.save({ ...graph, name: '长'.repeat(81) }), { status: 400 })
  graph.nodes[0].data.assetId = 'missing'
  assert.throws(() => store.save(graph), /素材/)
  assert.deepEqual(store.list(), [])
})

test('损坏或 ID 不符的模板不阻塞正常模板的读取，并能单独删除', (t) => {
  const { root, open } = localLibrary(t)
  const store = open()
  const graph = snapshot(sequence(), ['ref'], [], '参考图')
  store.save(graph)
  writeFileSync(join(root, 'templates', 'partial.json'), '{')
  writeFileSync(join(root, 'templates', 'wrong.json'), JSON.stringify(graph))
  assert.throws(() => store.get('wrong'), /ID/)
  const [saved, ...broken] = store.list()
  assert.equal(saved.id, graph.id)
  assert.equal(broken.length, 2)
  for (const item of broken) {
    assert.equal(item.count, 0)
    store.remove(item.id)
  }
  assert.deepEqual(open().list(), [saved])
})

test('确认入列时为草稿一次补齐不重叠的结果卡，复用已有结果并解除所选版本固定', () => {
  const g = sequence()
  for (const [i, id] of ['b', 'c'].entries()) {
    const gen = card(g, id)
    gen.data.shot = { code: id, sourceModel: 'h3', mode: 'ref', start: i * 5, end: i * 5 + 5 }
    gen.data.scene = { id: 'scene', index: 0, name: '第一场', x: gen.position.x, y: gen.position.y }
  }
  g.nodes = g.nodes.filter((n) => !['middle', 'last'].includes(n.id))
  g.edges = g.edges.filter((e) => !['middle', 'last'].some((id) => [e.source, e.target].includes(id)))
  validateGraph(g)
  const original = JSON.stringify(g)
  const prepared = prepareResults(g, ['a', 'b', 'c'])
  validateGraph(prepared)
  assert.equal(JSON.stringify(g), original)
  assert.equal(card(prepared, 'first').data.runId, undefined)
  const results = prepared.nodes.filter((n) => n.data.kind === 'result')
  assert.equal(results.length, 3)
  assert.equal(new Set(results.map((n) => n.position.x)).size, 3)
  assert.equal(results[2].position.x, results[2].data.scene.x)
  assert.equal(prepareResults(prepared, ['b', 'c']), prepared)
  assert.equal(prepareResults(g, ['b']).nodes.find((n) => n.id === 'first').data.runId, 'pinned')
})

test('Grouping previews missing paired cards in either direction without including other shots', () => {
  const nodes = [...generator('a', 'b', 0, 0), ...generator('c', 'd', 0, 0), media('i', 'image', 'boat')]
  const preview = (ids) => pairing(nodes, ids).map((n) => n.id)
  assert.deepEqual(preview(['i', 'a']), ['b'])
  assert.deepEqual(preview(['b', 'c']), ['a', 'd'])
  assert.deepEqual(preview(['a', 'b', 'i']), [])
})
