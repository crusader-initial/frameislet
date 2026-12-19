import test from 'node:test'
import assert from 'node:assert/strict'
import { generator, edge, finalizeVersion, ORIGINAL, validateGraph } from '../shared/graph.mjs'
import { timeline, reorderEpisode } from '../shared/timeline.mjs'
import { episode, promote, setUse, trialMetadata } from '../shared/episode.mjs'
import { reusableCards } from '../shared/workspace.mjs'
import { cueList, cueSrt } from '../shared/cues.mjs'
import { decisions } from '../shared/finishing.mjs'
import { inspectTakes } from '../shared/takes.mjs'
import { resolveClips } from '../server/timeline.mjs'
const nodes = ['A', 'B', 'T', 'X'].flatMap((id) => generator(id, id + '-out', 1, 1, 'walk'))
nodes[1].data.assetId = 'v'
nodes[5].data.assetId = 'v'
Object.assign(nodes[1].data, finalizeVersion(ORIGINAL))
nodes[4].data.usage = 'trial'
nodes[4].data.branchOf = 'A'
nodes[6].data.usage = 'off'
const graph = {
  id: 'ep',
  name: 'ep',
  revision: 1,
  nodes,
  edges: nodes.filter((n) => n.data.owner).map((n) => edge(n.data.owner, n.id)),
  shotOrder: ['X', 'B', 'A', 'T'],
}
const assets = [{ id: 'v', kind: 'video', duration: 2, width: 80, height: 100 }]
test('trials and muted shots are excluded from timing and server export', () => {
  validateGraph(graph)
  const sheet = timeline(graph, assets, [])
  assert.deepEqual(
    sheet.shots.map((s) => s.id),
    ['B', 'A'],
  )
  assert.equal(sheet.actual, 2)
  assert.equal(sheet.planned, 10)
  const store = {
    projects: { rows: [graph] },
    allAssets: () => assets,
    projectRuns: () => [],
    pathFor: () => '/test',
  }
  assert.throws(
    () => resolveClips(store, { projectId: graph.id, revision: 1, clips: [{ nodeId: 'T', assetId: 'v' }] }),
    /确认时间线/,
  )
  const stats = episode(graph, assets, [], inspectTakes(graph, assets, []))
  assert.equal(stats.seconds, 2)
  assert.equal(stats.missing.length, 1)
  assert.equal(stats.final.length, 1)
  assert.equal(stats.extra.length, 2)
  assert.deepEqual(
    timeline(setUse(graph, 'X', undefined), assets, []).shots.map((s) => s.id),
    ['X', 'B', 'A'],
  )
})
test('调序只改正片位置，支持多镜停用、试验及筛选子集，前移再后移可还原', () => {
  const ids = ['A', 'B', 'C', 'D', 'E', 'F']
  const base = {
    id: 'cut',
    name: '正片',
    nodes: ids.flatMap((id) => generator(id, id + '-out', 0, 0)),
    edges: ids.map((id) => edge(id, id + '-out')),
  }
  const muted = setUse(setUse(setUse(base, 'B', 'off'), 'D', 'off'), 'E', 'trial')
  const first = { ...muted, shotOrder: reorderEpisode(muted, ['C', 'A', 'F']) }
  assert.deepEqual(first.shotOrder, ['C', 'B', 'A', 'D', 'E', 'F'])
  const reverse = { ...first, shotOrder: reorderEpisode(first, ['A', 'C', 'F']) }
  assert.deepEqual(reverse.shotOrder, ids)
  assert.equal(muted.shotOrder, undefined)
  const partial = reorderEpisode(muted, ['F', 'F', 'old', 'D', 'E', 'A'])
  assert.deepEqual(partial, ['F', 'B', 'C', 'D', 'E', 'A'])
  const reopened = JSON.parse(JSON.stringify(reverse))
  const restored = setUse(setUse(reopened, 'D', undefined), 'B', undefined)
  assert.deepEqual(
    timeline(restored, [], []).shots.map((s) => s.id),
    ['A', 'B', 'C', 'D', 'F'],
  )
  assert.deepEqual(reorderEpisode(graph, ['A', 'B']), ['X', 'A', 'B', 'T'])
  assert.deepEqual(reorderEpisode(graph, []), graph.shotOrder)
  assert.deepEqual(reorderEpisode(first, ['A', 'C']), ids)
})
test('promotion exchanges positions and preserves immutable history and wiring', () => {
  const next = promote(graph, 'T', 'A')
  assert.deepEqual(
    timeline(next, assets, []).shots.map((s) => s.id),
    ['B', 'T'],
  )
  assert.equal(next.nodes[0].data.branchOf, 'T')
  assert.equal(next.nodes[1].data.finalized, true)
  assert.equal(next.edges, graph.edges)
  assert.equal(graph.nodes[4].data.usage, 'trial')
  assert.throws(() => promote(next, 'T', 'A'))
  assert.throws(() => validateGraph(setUse(graph, 'A', 'bad')))
})

test('V0 与历史试验镜替换正片后保留分镜、场次、选中版裁切及字幕，主动留空不恢复对白', () => {
  const scene = { id: 'bridge', name: '桥边', index: 0, x: 20, y: 50 }
  const shot = {
    code: 'K01',
    sourceModel: 'demo',
    mode: 'text',
    start: 0,
    end: 2,
    staging: '抬头',
    direction: '推近',
    line: '纸船出发。',
  }
  const cut = { assetId: 'v', start: 0.5, end: 1.5 }
  const track = { assetId: 'v', source: 12, frames: 24, items: [{ start: 2, end: 15, text: '打点' }] }
  const original = generator('K01', 'out', 20, 50, '当前输入')
  const owner = original[0].data
  Object.assign(owner, { scene, shot, cuts: [cut, { ...cut, assetId: 'other' }] })
  original[1].data.assetId = 'v'
  const pair = generator('T1', 'T1-out', 500, 700, '历史输入')
  Object.assign(pair[0].data, { usage: 'trial', branchOf: 'K01' })
  pair[1].data.assetId = 'v'
  const srt = (g) => cueSrt(cueList(decisions(timeline(g, assets, []).shots), g.nodes))
  for (const variant of [{}, { caption: '手动' }, { caption: '' }, { cues: track }]) {
    owner.cueVariants = [
      { assetId: 'other', caption: '其他版本' },
      { assetId: 'v', ...variant },
    ]
    const copy = reusableCards(original, [])
    const trial = trialMetadata(pair, owner, 'v')
    for (const group of [copy, trial]) {
      assert.deepEqual(group[0].data.shot, shot)
      assert.deepEqual(group[0].data.cuts, [cut])
      assert.equal(group[0].data.cueVariants, undefined)
      assert.equal(group[0].data.scene.name, '桥边')
    }
    assert.equal(trial[0].data.prompt, '历史输入')
    for (const n of trial) assert.deepEqual(n.data.scene, { ...scene, ...n.position })
    const episode = {
      id: 'test',
      name: 'test',
      nodes: [...original, ...trial],
      edges: [edge('K01', 'out'), edge('T1', 'T1-out')],
    }
    const swapped = promote(episode, 'T1', 'K01')
    validateGraph(swapped)
    assert.equal(srt(swapped), srt(episode))
    assert.equal(srt(swapped).includes('纸船出发。'), !('caption' in variant || 'cues' in variant))
    assert.equal(!srt(swapped), variant.caption === '')
    assert.equal(owner.cueVariants.length, 2)
  }
})
