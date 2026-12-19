import { timeline } from './timeline.mjs'
import { isPending } from './generation.mjs'
import { reusableCaptions } from './cues.mjs'

/** @typedef {import('../src/model').Graph} Graph */
/** @typedef {import('../src/model').Info['usage']} Usage */

// The render supplies the exact historical prompt, settings and reference files.
// Editorial metadata lives on the source shot, outside that render's input.
/** @param {import('../src/model').Card[]} cards
 * @param {import('../src/model').Info | undefined} owner
 * @param {string} assetId */
export function trialMetadata(cards, owner, assetId) {
  if (!owner) return cards
  const { caption, cues } = reusableCaptions(owner, assetId)
  const cut = owner.cuts?.find((v) => v.assetId === assetId)
  return cards.map((card) => {
    const data = { ...card.data }
    if (owner.scene) data.scene = { ...owner.scene, ...card.position }
    if (data.kind === 'generate') {
      if (owner.shot) data.shot = structuredClone(owner.shot)
      if (caption !== undefined) data.caption = caption
      if (cues) data.cues = cues
      if (cut) data.cuts = [{ ...cut }]
    }
    return { ...card, data }
  })
}

/** @param {Graph} graph @param {string} id @param {Usage} usage */
export function setUse(graph, id, usage) {
  const nodes = graph.nodes.map((n) => {
    if (n.id !== id || n.data.kind !== 'generate') return n
    return { ...n, data: { ...n.data, usage, branchOf: usage ? n.data.branchOf : undefined } }
  })
  return { ...graph, nodes }
}

// Swap editorial roles without changing card IDs, sources, history or outgoing links.
/** @param {Graph} graph @param {string} branch @param {string} original */
export function promote(graph, branch, original) {
  const backup = graph.nodes.find((n) => n.id === branch)
  const main = graph.nodes.find((n) => n.id === original)
  if (
    !backup ||
    !main ||
    backup.data.kind !== 'generate' ||
    main.data.kind !== 'generate' ||
    backup.data.usage !== 'trial' ||
    main.data.usage ||
    branch === original
  )
    throw Error('镜头用途已变化，请重新选择')
  const order = timeline(graph, [], [], graph.shotOrder, 'all').shots.map((s) => s.id)
  return {
    ...graph,
    shotOrder: order.map((id) => (id === original ? branch : id === branch ? original : id)),
    nodes: graph.nodes.map((n) => {
      if (n.id === branch) return { ...n, data: { ...n.data, usage: undefined, branchOf: undefined } }
      if (n.id === original)
        return { ...n, data: { ...n.data, usage: /** @type {const} */ ('trial'), branchOf: branch } }
      if (n.data.branchOf === original) return { ...n, data: { ...n.data, branchOf: branch } }
      return n
    }),
  }
}
/** @param {Graph} graph @param {import('../src/model').Asset[]} assets @param {import('../src/model').Run[]} runs
 * @param {ReturnType<typeof import('./takes.mjs').inspectTakes>} takes */
export function episode(graph, assets, runs, takes) {
  const all = timeline(graph, assets, runs, graph.shotOrder, 'all').shots
  const list = all.map((s) => {
    const take = takes.get(s.id)
    const task = runs.find((r) => r.nodeId === s.id)
    const busy = !!task && isPending(task)
    const issue = !!task && !busy && task.status !== 'completed'
    const ready = !!s.video
    const final = !!take?.current?.finalized && ready
    return {
      ...s,
      ready,
      final,
      busy,
      issue,
      task,
      changed: !!take?.changes.length,
      missing: !ready,
      pending: ready && !final,
    }
  })
  const main = list.filter((s) => !s.usage)
  const extra = list.filter((s) => !!s.usage)
  const missing = main.filter((s) => s.missing)
  const done = main.filter((s) => s.ready)
  const final = main.filter((s) => s.final)
  const pending = main.filter((s) => s.pending)
  const issues = main.filter((s) => s.issue)
  const seconds = done.reduce((sum, s) => sum + s.duration, 0)
  return { list, main, extra, missing, done, final, pending, issues, seconds }
}
