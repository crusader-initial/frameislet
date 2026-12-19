import test from 'node:test'
import assert from 'node:assert/strict'
import { generator, edge, finalizeVersion, ORIGINAL, validateGraph } from '../shared/graph.mjs'
import { timeline } from '../shared/timeline.mjs'
import { episode, promote, setUse } from '../shared/episode.mjs'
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
