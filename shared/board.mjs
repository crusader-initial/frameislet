/** @typedef {import('../src/model').Card} Card */
/** @typedef {import('../src/model').Graph} Graph */
/** @typedef {import('@xyflow/react').NodeChange<Card>} Change */
/** @typedef {{name:string,x:number,y:number,zoom:number,scene:string}} Bookmark */
/** @typedef {{locked:string[], folded:string[], marks:Bookmark[], compact:boolean, snap:boolean}} BoardPrefs */
/** @typedef {{axis:'x'|'y',value:number,start:number,end:number}} Guide */

/** @param {Card} node */
export function groupKeys(node) {
  const { scene, frame } = node.data
  /** @type {string[]} */
  const ids = []
  if (scene) ids.push('scene:' + scene.id)
  if (frame) ids.push('frame:' + frame.id)
  return ids
}

/** @param {Card[]} nodes @param {Set<string>} folded */
export function hiddenCards(nodes, folded) {
  return new Set(nodes.filter((n) => groupKeys(n).some((k) => folded.has(k))).map((n) => n.id))
}

// Local preferences must not propagate to the saved graph, clones or exported projects.
/** @param {Card[]} nodes @param {unknown} value @returns {BoardPrefs} */
export function boardPreferences(nodes, value) {
  const valid = new Set(nodes.map((n) => n.id)),
    groups = new Set(nodes.flatMap(groupKeys))
  const parsed = /** @type {Partial<BoardPrefs>} */ (value && typeof value === 'object' ? value : {})
  const locked = Array.isArray(parsed.locked) ? parsed.locked.filter((id) => valid.has(id)) : []
  const folded = Array.isArray(parsed.folded) ? parsed.folded.filter((id) => groups.has(id)) : []
  /** @type {Bookmark[]} */
  const marks = []
  if (Array.isArray(parsed.marks))
    for (const item of parsed.marks) {
      if (
        !item ||
        typeof item.name !== 'string' ||
        !item.name.trim() ||
        ![item.x, item.y, item.zoom].every(Number.isFinite) ||
        item.zoom < 0.035 ||
        item.zoom > 2.5
      )
        continue
      const name = item.name.trim().slice(0, 48)
      if (marks.some((m) => m.name === name)) continue
      const scene = groups.has('scene:' + item.scene) ? item.scene : ''
      marks.push({ name, x: item.x, y: item.y, zoom: item.zoom, scene })
    }
  return {
    locked: [...new Set(locked)],
    folded: [...new Set(folded)],
    marks,
    compact: parsed.compact !== false,
    snap: parsed.snap !== false,
  }
}

/** @param {Graph} graph @param {Card[]} original @param {Set<string>} fixed */
export function preservePositions(graph, original, fixed) {
  if (!fixed.size) return graph
  const before = new Map(original.map((n) => [n.id, n.position]))
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      const position = before.get(n.id)
      return position && fixed.has(n.id) ? { ...n, position } : n
    }),
  }
}

/** @param {Card} n @param {{x:number,y:number}} [p] */
function rect(n, p = n.position) {
  return { x: p.x, y: p.y, w: n.measured?.width ?? n.width ?? 0, h: n.measured?.height ?? n.height ?? 0 }
}

/**
 * Snap the entire moving selection by one delta. The cursor tolerance lives in
 * screen pixels so zooming out doesn't lock an entire scene onto distant cards.
 * Locked nodes can be alignment targets. Hidden nodes never move or attract.
 * @param {Card[]} nodes @param {Change[]} raw @param {Set<string>} locked
 * @param {Set<string>} hidden @param {number} zoom @param {boolean} snap
 * @returns {{changes:Change[],guides:Guide[]}}
 */
export function boardChanges(nodes, raw, locked, hidden, zoom, snap) {
  const changes = raw.filter((c) => {
    if (c.type === 'position' && (locked.has(c.id) || hidden.has(c.id))) return false
    if (c.type === 'select' && c.selected && hidden.has(c.id)) return false
    return true
  })
  const empty = { changes, guides: [] }
  if (!snap || !Number.isFinite(zoom) || zoom <= 0) return empty
  const moving = new Map()
  let dragging = false
  for (const c of changes)
    if (c.type === 'position' && c.position && c.dragging !== undefined) {
      moving.set(c.id, c.position)
      dragging ||= c.dragging
    }
  if (!moving.size) return empty
  const cards = nodes.filter((n) => moving.has(n.id)).map((n) => rect(n, moving.get(n.id)))
  if (!cards.length || cards.some((b) => !b.w || !b.h)) return empty
  const minX = Math.min(...cards.map((n) => n.x)),
    minY = Math.min(...cards.map((n) => n.y))
  const box = {
    x: minX,
    y: minY,
    w: Math.max(...cards.map((n) => n.x + n.w)) - minX,
    h: Math.max(...cards.map((n) => n.y + n.h)) - minY,
  }
  /** @type {Guide[]} */
  const guides = []
  const delta = { x: 0, y: 0 }
  const range = Math.min(18, 6 / zoom)
  const neighbors = []
  for (const n of nodes) {
    if (moving.has(n.id) || hidden.has(n.id) || (locked.has(n.id) && n.selected)) continue
    const b = rect(n)
    if (!b.w || !b.h) continue
    if (Math.max(b.x - box.x - box.w, box.x - b.x - b.w, b.y - box.y - box.h, box.y - b.y - b.h) * zoom > 520)
      continue
    neighbors.push(b)
  }
  for (const axis of /** @type {const} */ (['x', 'y'])) {
    const size = axis === 'x' ? 'w' : 'h',
      cross = axis === 'x' ? 'y' : 'x',
      length = axis === 'x' ? 'h' : 'w'
    let best = Infinity
    /** @type {Guide|undefined} */
    let guide
    for (const target of neighbors) {
      for (const ratio of [0, 0.5, 1]) {
        const value = target[axis] + target[size] * ratio
        const offset = value - (box[axis] + box[size] * ratio)
        if (Math.abs(offset) > range) continue
        const distance = Math.abs(target[cross] + target[length] / 2 - box[cross] - box[length] / 2)
        const score = Math.abs(offset) + Math.min(distance, 5000) * 0.00001
        if (score >= best) continue
        best = score
        delta[axis] = offset
        guide = {
          axis,
          value,
          start: Math.min(box[cross], target[cross]) - 14,
          end: Math.max(box[cross] + box[length], target[cross] + target[length]) + 14,
        }
      }
    }
    if (guide && dragging) guides.push(guide)
  }
  return {
    guides,
    changes: changes.map((c) => {
      if (c.type !== 'position' || !c.position || !moving.has(c.id)) return c
      return { ...c, position: { x: c.position.x + delta.x, y: c.position.y + delta.y } }
    }),
  }
}
