import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ORIGINAL,
  assemble,
  edge,
  generator,
  node,
  samples,
  selectVersion,
  template,
} from '../shared/graph.mjs'
import { downloadOwner, freshSeed, inputChanges, inspectTakes } from '../shared/takes.mjs'
import { portableProject, remapPackage, restoreProject } from '../shared/archive.mjs'
import { readPackage, writePackage } from '../shared/package.mjs'
import { timeline } from '../shared/timeline.mjs'

function setup() {
  const graph = template({ title: '雨后', prompt: '纸船在河面漂流', files: ['boat.png', 'canal.png'] })
  const [boat, , gen, result] = graph.nodes
  result.data.assetId = 'motion'
  const assets = [...samples, { ...samples.find((a) => a.id === 'motion'), id: 'other', name: 'other.mp4' }]
  const input = () => assemble(graph, gen.id, assets, [])
  const run = (id, params = input(), assetId = 'other') => ({
    id,
    nodeId: gen.id,
    status: 'completed',
    progress: 100,
    assetId,
    created: 1234,
    input: params,
  })
  const inspect = (runs) => inspectTakes(graph, assets, runs).get(gen.id)
  const linkNext = () => {
    const nodes = generator('next', 'out', 1100, 0, '跟随纸船')
    graph.nodes.push(...nodes)
    graph.edges.push(edge(result.id, 'next'), edge('next', 'out'))
    return nodes
  }
  return { graph, assets, boat, gen, result, run, inspect, input, linkNext }
}

test('重复提示优先匹配当前协议、模型和连接，来源缺失时降为参考', () => {
  const { graph, assets, gen, run } = setup()
  const conn = { base: 'https://video.example.org', id: 'studio', model: 'v1', protocol: 'h3' }
  const original = { ...run('original'), model: 'v1', endpoint: conn.base, profileId: conn.id }
  const view = (...runs) => inspectTakes(graph, assets, runs, conn).get(gen.id)
  for (const patch of [
    { protocol: 'frameislet-json' },
    { model: 'v2' },
    { endpoint: undefined },
    { profileId: 'second' },
    { endpoint: conn.base + '/other' },
  ]) {
    const changed = { ...original, id: 'changed', ...patch }
    const take = view(changed)
    assert.equal(take.matches.length, 0)
    assert.equal(take.otherModel, true)
    assert.equal(take.repeat.id, 'changed')
    const both = view(changed, original)
    assert.equal(both.matches.length, 1)
    assert.equal(both.otherModel, false)
    assert.equal(both.repeat.id, 'original')
  }
  assert.equal(view({ ...original, input: { ...original.input, seed: 0 } }).repeat, undefined)
})
test('only usable successes match, and independent renders of the same file retain both labels', () => {
  const { run, inspect, boat, gen } = setup()
  const runs = [
    { ...run('bad'), status: 'failed' },
    { ...run('pending'), status: 'running' },
    run('second'),
    run('missing', undefined, 'gone'),
    run('first'),
  ]
  boat.data.title = '重新命名'
  gen.position.x += 10
  gen.data.prompt += '  '
  const take = inspect(runs)
  assert.equal(take.current.id, 'second')
  assert.deepEqual(take.changes, [])
  assert.deepEqual(
    take.matches.map((v) => [v.id, v.label]),
    [
      ['first', 'V1'],
      ['second', 'V2'],
    ],
  )
  assert.deepEqual(inspect([]).matches, [])
})

test('compare submitted text, ordered references, labels and all generation settings', () => {
  const { graph, gen, input } = setup()
  const initial = input()
  graph.nodes.push(node('txt', 0, 0, { kind: 'text', title: '字幕', text: '雨过天晴' }))
  graph.edges.push(edge('txt', gen.id))
  assert.deepEqual(inputChanges(initial, input()), ['提示词'])
  graph.nodes.at(-1).data.text = ''
  graph.edges.reverse()
  assert.deepEqual(inputChanges(initial, input()), ['参考素材'])
  graph.edges.reverse()
  const relabeled = input()
  relabeled.files[0].label = '图3'
  assert.deepEqual(inputChanges(initial, relabeled), ['参考素材'])
  Object.assign(gen.data, { ratio: '9:16', duration: 10, steps: 20, seed: 25 })
  assert.deepEqual(inputChanges(initial, input()), ['画幅', '时长', '步数', '种子'])
})

test('differences follow the pinned take while duplicates include unselected takes, V0 has no snapshot', () => {
  const { gen, result, inspect, run } = setup()
  const first = run('first')
  gen.data.seed++
  const runs = [run('second'), first]
  Object.assign(result.data, selectVersion('first'))
  assert.deepEqual(inspect(runs).changes, ['种子'])
  assert.deepEqual(
    inspect(runs).matches.map((v) => v.id),
    ['second'],
  )
  Object.assign(result.data, selectVersion(ORIGINAL))
  assert.deepEqual(inspect(runs).changes, [])
  assert.deepEqual(
    inspect(runs).matches.map((v) => v.id),
    ['second'],
  )
})

test('after switching upstream versions only a different referenced file marks the next shot', () => {
  const { graph, assets, result, run, linkNext } = setup()
  linkNext()
  const runs = [run('second'), run('first')]
  runs.unshift({ ...run('next-take', assemble(graph, 'next', assets, runs)), nodeId: 'next' })
  const changed = () => inspectTakes(graph, assets, runs).get('next').changes
  Object.assign(result.data, selectVersion('first'))
  assert.deepEqual(changed(), [])
  Object.assign(result.data, selectVersion(ORIGINAL))
  assert.deepEqual(changed(), ['参考素材'])
})

test('random seed suggestions skip this shot’s used seeds and current value on collision', (t) => {
  const { run, gen, input } = setup()
  const runs = [0, 1].map((seed) => run('take-' + seed, { ...input(), seed }))
  runs.push({ ...run('another', { ...input(), seed: 3 }), nodeId: 'another-shot' })
  t.mock.method(Math, 'random', () => 0)
  assert.equal(freshSeed(runs, gen.id, 2), 3)
})

test('download uses the selected shot or its result and never guesses between shots', () => {
  const { graph, gen, result, linkNext } = setup()
  assert.equal(downloadOwner(graph), gen.id)
  const [next, out] = linkNext()
  assert.equal(downloadOwner(graph), undefined)
  next.selected = true
  assert.equal(downloadOwner(graph), next.id)
  out.selected = true
  assert.equal(downloadOwner(graph), next.id)
  result.selected = true
  assert.equal(downloadOwner(graph), undefined)
  next.selected = out.selected = false
  assert.equal(downloadOwner(graph), gen.id)
})

test('a project round trip retains reordered shots and matches despite re-keying the project and runs', async () => {
  const { graph, assets, gen, result, linkNext, run } = setup()
  linkNext()
  const doc = portableProject(graph, assets, [run('r')], ['next', 'stale', result.id, 'next', gen.id])
  const blob = await writePackage(doc, (m) => new Blob([m.id]))
  const imported = await readPackage(blob, (m) => m.id)
  const { graph: copy, restored } = restoreProject(imported, assets)
  assert.notEqual(copy.id, graph.id)
  assert.deepEqual(
    timeline(copy, assets, restored, imported.timelineOrder).shots.map((s) => s.id),
    ['next', gen.id],
  )
  assert.equal(inspectTakes(copy, assets, restored).get(gen.id).matches.length, 1)
})

test('old or malformed order metadata is optional and stale or repeated IDs are ignored on import', () => {
  const { graph, gen, assets, linkNext } = setup()
  linkNext()
  const doc = portableProject(graph, assets, [])
  const ids = new Map(assets.map((a) => [a.id, a.id]))
  const order = (timelineOrder, version = 2) =>
    remapPackage({ ...structuredClone(doc), version, timelineOrder }, ids).timelineOrder
  assert.deepEqual(order(undefined), [])
  assert.deepEqual(order('next'), [])
  assert.deepEqual(order(['next'], 1), [])
  assert.deepEqual(order(['out', 'stale', gen.id, gen.id, null, 'next']), [gen.id, 'next'])
})
