import test from 'node:test'
import assert from 'node:assert/strict'
import { dependencies } from '../shared/dependencies.mjs'
import { edge } from '../shared/graph.mjs'
test('upstream and downstream paths exclude siblings sharing a source', () => {
  const nodes = ['pic', 'a', 'out', 'b', 'c', 'off'].map((id) => ({
    id,
    data: { kind: ['a', 'b', 'c'].includes(id) ? 'generate' : 'image' },
  }))
  const graph = { nodes, edges: [edge('pic', 'a'), edge('a', 'out'), edge('out', 'b'), edge('pic', 'c')] }
  const result = dependencies(graph, 'a')
  assert.deepEqual([...result.active], ['a', 'pic', 'out', 'b'])
  assert.equal(result.edges.size, 3)
  assert.equal(result.shots.length, 1)
  assert.equal(result.shots[0].depth, 2)
  assert.deepEqual(
    dependencies(graph, 'pic').shots.map((s) => s.card.id),
    ['a', 'c', 'b'],
  )
  assert.equal(dependencies(graph, 'off').outputs.length, 0)
})
