// Search ancestors and descendants separately, so selecting a shot never
// highlights unrelated shots merely because they reuse the same reference.
/** @param {import('../src/model').Graph} graph @param {string} id */
export function dependencies(graph, id) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const ancestors = new Map(),
    descendants = new Map()
  for (const edge of graph.edges) {
    for (const [index, key] of [
      [ancestors, edge.target],
      [descendants, edge.source],
    ]) {
      if (!index.has(key)) index.set(key, [])
      index.get(key).push(edge)
    }
  }
  const active = new Set([id]),
    edges = new Set()
  function walk(index, key) {
    const visits = new Map([[id, 0]])
    for (const [at, d] of visits)
      for (const edge of index.get(at) || []) {
        const next = edge[key]
        if (!byId.has(next)) continue
        edges.add(edge.id)
        if (!visits.has(next)) {
          active.add(next)
          visits.set(next, d + 1)
        }
      }
    visits.delete(id)
    return [...visits].map(([node, depth]) => ({ card: /** @type {import('../src/model').Card} */ (byId.get(node)), depth }))
  }
  const inputs = walk(ancestors, 'source')
  const outputs = walk(descendants, 'target')
  const shots = outputs.filter((n) => n.card.data.kind === 'generate')
  return { active, edges, inputs, outputs, shots }
}
