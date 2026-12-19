import { editedCaption } from './cues.mjs'

/** @typedef {import('../src/model').Card} Card */
/** @typedef {import('../src/model').Graph} Graph */

const fold = (value) => value.normalize('NFKC').toLowerCase()
const compact = (code) => code.replace(/(^|\D)0+(?=\d)/g, '$1')

/** @param {Card[]} nodes @param {unknown} stored */
export function recentNodeIds(nodes, stored) {
  if (!Array.isArray(stored)) return []
  const known = new Set(nodes.map((n) => n.id))
  return stored.filter((id) => typeof id === 'string' && known.delete(id)).slice(0, 5)
}

// Highlight the original spelling, even when normalization expands a ligature
// or collapses a combining character before the match.
function originalOffset(value, folded, offset, end = false) {
  if (value.length === folded.length) return offset
  let pos = 0
  for (const { segment, index } of new Intl.Segmenter().segment(value)) {
    if (offset === pos) return index
    pos += fold(segment).length
    if (offset < pos) return end ? index + segment.length : index
  }
  return value.length
}

/** @param {string} value @param {string[]} terms */
export function highlightParts(value, terms) {
  if (!terms.length) return [{ text: value, hit: false }]
  const text = fold(value)
  const matches = []
  for (const term of terms) {
    if (!term) continue
    for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + term.length)) {
      matches.push([originalOffset(value, text, i), originalOffset(value, text, i + term.length, true)])
    }
  }
  const parts = []
  let cursor = 0
  for (const [start, end] of matches.sort((a, b) => a[0] - b[0])) {
    if (end <= cursor) continue
    if (start > cursor) parts.push({ text: value.slice(cursor, start), hit: false })
    parts.push({ text: value.slice(Math.max(start, cursor), end), hit: true })
    cursor = end
  }
  if (cursor < value.length) parts.push({ text: value.slice(cursor), hit: false })
  return parts
}

function excerpt(value, terms) {
  const text = fold(value)
  const hit = terms.find((term) => text.includes(term))
  const index = hit ? originalOffset(value, text, text.indexOf(hit)) : 0
  let start = index > 12 ? index - 6 : 0
  if (start && /[\uDC00-\uDFFF]/.test(value[start])) start--
  let end = start + 64
  if (end < value.length && /[\uDC00-\uDFFF]/.test(value[end])) end++
  return (start ? '…' : '') + value.slice(start, end) + (end < value.length ? '…' : '')
}

/**
 * @param {Card[]} nodes
 * @param {string} query
 * @param {'' | import('../src/model').Kind} kind
 * @param {string} sceneId
 */
export function findNodes(nodes, query = '', kind = '', sceneId = '') {
  const terms = [...new Set(fold(query.trim()).split(/\s+/).filter(Boolean))]
  const owners = new Map(nodes.map((n) => [n.id, n.data]))
  const results = []
  for (const node of nodes) {
    const { data } = node
    if (kind && data.kind !== kind) continue
    const { shot, frame, title } = data
    const owner = data.owner && owners.get(data.owner)
    const scene = data.scene || (owner && owner.scene)
    if (sceneId && scene?.id !== sceneId) continue
    const code = shot?.code || (owner && owner.shot?.code) || ''
    const fullTitle = code && !fold(title).includes(fold(code)) ? (code + ' ' + title).trim() : title
    const name = fold(fullTitle)
    const sceneName = scene?.name || ''
    const foldedCode = fold(code)
    const alias = compact(foldedCode)
    // Map K1 and S1E3 back to the codes actually displayed on the card.
    const needles = terms.map((term) => (term === alias ? foldedCode : term))
    const names = [name, fold(title), foldedCode, alias]
    const headings = [...names, fold(sceneName)]
    const hits = needles.filter((term) => !headings.some((h) => h.includes(term)))
    // Prefer evidence from a field not already visible in the heading.
    const fields = [
      ['分组', frame?.name],
      ['标签', data.marker?.label],
      ['台词', shot?.line],
      ['字幕', editedCaption(data)],
      ['文本', data.text],
      ['调度', shot?.staging],
      ['运镜', shot?.direction],
      ['提示词', data.prompt],
      ['图像提示词', data.paint?.prompt],
      ...(data.paint?.versions || []).map((v, i) => ['V' + (i + 1), v.prompt]),
    ].flatMap(([source, value]) => {
      if (typeof value !== 'string' || !value.trim()) return []
      const text = value.trim().replace(/\s+/g, ' ')
      return [{ source, value: text, searchable: needles.length ? fold(text) : '' }]
    })
    if (!hits.every((term) => fields.some((f) => f.searchable.includes(term)))) continue
    const snippetTerms = hits.length ? hits : needles
    const source =
      fields.find((f) => snippetTerms.some((term) => f.searchable.includes(term))) ||
      (!sceneName && fields[0])
    const rank =
      terms.length === 1 && names.includes(terms[0])
        ? 0
        : terms.every((term) => names.some((n) => n.includes(term)))
          ? 1
          : 2
    results.push({
      node,
      rank,
      terms: needles,
      title: excerpt(fullTitle, needles),
      scene: excerpt(sceneName, needles),
      source: source ? source.source : '',
      preview: source ? excerpt(source.value, snippetTerms) : '',
    })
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
