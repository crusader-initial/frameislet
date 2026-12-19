/** @typedef {import('../src/model').Overlay} Overlay */
/** @typedef {import('../src/model').Card} Card */

/** @template {{id:string}} T
 * @param {T[]} shots @param {string[] | undefined} ids */
export function reviewScope(shots, ids) {
  if (!ids) return shots
  const allowed = new Set(ids)
  return shots.filter((s) => allowed.has(s.id))
}

// Preserve a short path back to the user's work. Switching shots replaces
// the current editor. Switching tools never builds a loop in the path.
// Submitting from a nested confirmation should only close the confirmation.
/** @param {Overlay[]} stack @param {string} id */
export function afterSubmission(stack, id) {
  const index = stack.findIndex((entry) => entry.type === 'shot' && entry.id === id)
  return index < 0 ? [] : stack.slice(0, index + 1)
}

const parents = new Set([
  'storyboard',
  'episode',
  'paint',
  'timeline',
  'review',
  'shot',
  'context',
  'history',
  'prompt',
  'compare',
  'assets',
])
/** @param {Overlay[]} stack @param {Overlay|undefined} next @returns {Overlay[]} */
export function openTool(stack, next) {
  if (!next) return []
  const index = stack.findIndex((item) => item.type === next.type)
  if (index >= 0) return [...stack.slice(0, index), next]
  const parent = stack.at(-1)
  const keep =
    parent &&
    parents.has(parent.type) &&
    !(parent.type === 'assets' && next.type !== 'media') &&
    !(parent.type === 'compare' && next.type !== 'frame')
  const path = keep ? stack : stack.slice(0, -1)
  return [...path, next]
}

/** @param {Card[]} nodes @param {{id:string}[]} shots @param {string} scene */
export function activeShot(nodes, shots, scene) {
  const selected = nodes.filter((n) => n.selected)
  if (selected.length > 1) return -1
  const card = selected[0]
  const found = card && shots.findIndex((s) => s.id === (card.data.owner || card.id))
  if (found !== undefined && found >= 0) return found
  if (card) return -1
  if (scene) {
    const ids = new Set(nodes.filter((n) => n.data.scene?.id === scene).map((n) => n.id))
    return shots.findIndex((s) => ids.has(s.id))
  }
  return nodes.some((n) => n.data.scene) || !shots.length ? -1 : 0
}

/** @param {Card[]} nodes @param {string[]} ids */
export function focusGroup(nodes, ids) {
  const wanted = new Set(ids)
  const cards = nodes.filter((n) => wanted.has(n.id))
  return cards.filter((n) => n.data.kind === 'generate').length === 1 && cards.length > 6
    ? cards.filter((n) => ['generate', 'result'].includes(n.data.kind))
    : cards
}

// Only a single explicitly selected generator may submit immediately.
// A selection containing more than one generator always goes through preflight.
/** @param {Card[]} nodes */
export function renderSelection(nodes) {
  const ids = nodes.filter((n) => n.selected && n.data.kind === 'generate').map((n) => n.id)
  return { ids, action: ids.length > 1 ? 'preflight' : ids.length === 1 ? 'render' : 'select' }
}

/** @param {unknown} error */
export function saveProblem(error) {
  const detail = error instanceof Error ? error.message : String(error)
  const conflict = !!(
    error &&
    typeof error === 'object' &&
    'status' in error &&
    error.status === 409 &&
    /另一窗口|另一标签|版本冲突|已更新这个画布/.test(detail)
  )
  return { conflict, detail }
}
