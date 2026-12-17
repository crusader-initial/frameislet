import { assemble, shotVersions } from './graph.mjs'

/** @typedef {import('../src/model').Input} Input */
/** @typedef {import('../src/model').Graph} Graph */
/** @typedef {import('../src/model').Run} Run */
/** @typedef {import('../src/model').Asset} Asset */

// Compare the submitted prompt (including connected text) and media in request
// order. Renaming a card or moving it on the canvas does not change the input.
/** @param {Input} before @param {Input} current */
export function inputChanges(before, current) {
  const changes = []
  if (before.prompt !== current.prompt) changes.push('提示词')
  if (
    before.files.length !== current.files.length ||
    before.files.some((f, i) => f.id !== current.files[i].id || f.label !== current.files[i].label)
  )
    changes.push('参考素材')
  if (before.ratio !== current.ratio) changes.push('画幅')
  if (before.duration !== current.duration) changes.push('时长')
  if (before.steps !== current.steps) changes.push('步数')
  if (before.seed !== current.seed) changes.push('种子')
  return changes
}

/** @param {Graph} graph @param {Asset[]} assets @param {Run[]} runs */
export function inspectTakes(graph, assets, runs) {
  const results = graph.nodes.filter((n) => n.data.kind === 'result' && n.data.owner)
  const entries = results.map((result) => {
    const owner = /** @type {string} */ (result.data.owner)
    const versions = shotVersions(result.data, runs, assets)
    const current = versions.find((v) => v.current)
    const input = versions.some((v) => v.run) ? assemble(graph, owner, assets, runs) : undefined
    // V0 has no input snapshot. Never infer changes or duplicates from its filename.
    const changes = current?.run && input ? inputChanges(current.run.input, input) : []
    const matches = versions.filter((v) => v.run && input && !inputChanges(v.run.input, input).length)
    return /** @type {const} */ ([owner, { resultId: result.id, versions, current, changes, matches }])
  })
  return new Map(entries)
}

/** @param {Run[]} runs @param {string} id @param {number} seed */
export function freshSeed(runs, id, seed) {
  const used = new Set(runs.filter((r) => r.nodeId === id).map((r) => r.input.seed))
  used.add(seed)
  let next = Math.floor(Math.random() * 2147483647)
  while (used.has(next)) next = (next + 1) % 2147483647
  return next
}

/** @param {Graph} graph */
export function downloadOwner(graph) {
  const shots = graph.nodes.filter((n) => n.data.kind === 'generate')
  const ids = new Set(
    graph.nodes
      .filter((n) => n.selected && ['generate', 'result'].includes(n.data.kind))
      .map((n) => n.data.owner || n.id),
  )
  if (ids.size === 1) return [...ids][0]
  if (!ids.size && shots.length === 1) return shots[0].id
}
