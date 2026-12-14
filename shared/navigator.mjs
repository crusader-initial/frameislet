/** @typedef {import('../src/model').Card} Card */
/** @typedef {import('../src/model').Graph} Graph */

const fold = (value) => value.normalize('NFKC').toLowerCase()

/**
 * @param {Card[]} nodes
 * @param {string} query
 * @param {'' | import('../src/model').Kind} kind
 */
export function findNodes(nodes, query = '', kind = '') {
  const terms = fold(query.trim()).split(/\s+/).filter(Boolean)
  const results = []
  for (const node of nodes) {
    const { data } = node
    if (kind && data.kind !== kind) continue
    const { shot, scene, frame, title } = data
    const code = fold(shot?.code ?? '')
    const names = [fold(title), code, code.replace(/(^|\D)0+(?=\d)/g, '$1')]
    const context = [frame?.name, scene?.name, shot?.code].filter(Boolean).join(' · ')
    const content = [data.text, data.prompt, shot?.line, shot?.staging, shot?.direction]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    const body = fold(content)
    const fields = [...names, fold(context), body]
    if (!terms.every((term) => fields.some((field) => field.includes(term)))) continue

    // Keep a match deep in a long script visible in the results.
    const hit = terms.find((term) => body.includes(term))
    const start = hit ? Math.max(0, body.indexOf(hit) - 6) : 0
    const preview = hit || !context ? (start ? '…' : '') + content.slice(start, start + 60) : context
    const rank =
      terms.length === 1 && names.includes(terms[0])
        ? 0
        : terms.every((term) => names.some((name) => name.includes(term)))
          ? 1
          : 2
    results.push({ node, preview, rank })
  }
  return results.sort((a, b) => a.rank - b.rank)
}

/**
 * Align actual card edges, preserving graph and reference order for undo and generation.
 * @param {Graph} graph
 * @param {'x'|'y'} axis
 * @param {'start'|'center'|'end'|'space'} mode
 * @returns {Graph}
 */
export function arrangeSelection(graph, axis, mode) {
  const dimension = axis === 'x' ? 'width' : 'height'
  const boxes = graph.nodes
    .filter((node) => node.selected)
    .map((node) => ({
      id: node.id,
      start: node.position[axis],
      size: node.measured?.[dimension] ?? node[dimension] ?? 0,
    }))
  if (boxes.length < (mode === 'space' ? 3 : 2) || boxes.some((b) => b.size <= 0)) return graph

  boxes.sort((a, b) => a.start - b.start)
  const min = boxes[0].start
  const max = Math.max(...boxes.map((b) => b.start + b.size))
  const positions = new Map()
  if (mode === 'space') {
    const available = max - min - boxes.reduce((sum, b) => sum + b.size, 0)
    // Expand an overcrowded selection from its first edge instead of overlapping cards.
    const gap = available < 0 ? 24 : available / (boxes.length - 1)
    let cursor = min
    for (const box of boxes) {
      positions.set(box.id, cursor)
      cursor += box.size + gap
    }
  } else {
    const ratio = { start: 0, center: 0.5, end: 1 }[mode]
    for (const box of boxes) positions.set(box.id, min + (max - min - box.size) * ratio)
  }
  if (boxes.every((b) => Math.abs(b.start - positions.get(b.id)) < 1e-6)) return graph
  const nodes = graph.nodes.map((node) => {
    const value = positions.get(node.id)
    if (value === undefined || Math.abs(node.position[axis] - value) < 1e-6) return node
    return { ...node, position: { ...node.position, [axis]: value } }
  })
  return { ...graph, nodes }
}
