import { edge, node, inputs, output, pinned, uid, validateGraph, detachedPaint } from './graph.mjs'
import { reusableCaptions } from './cues.mjs'

// Freeze the visible take before assigning new node IDs. Only the selected
// file's edits travel to the copy. Its render and review history stay here.
/** @param {import('../src/model').Card[]} nodes @param {import('../src/model').Run[]} runs */
export function reusableCards(nodes, runs) {
  const chosen = new Map()
  for (const { data } of nodes) {
    if (data.kind === 'result') chosen.set(data.owner, output(data, runs)?.assetId || data.assetId)
  }
  return nodes.map((n) => {
    let data = { ...n.data }
    if (data.paint) data.paint = detachedPaint(data.paint)
    if (data.kind === 'result') {
      data.assetId = chosen.get(data.owner)
      if (data.assetId !== n.data.assetId) delete data.originalReference
      delete data.runId
      delete data.keepUntilNext
      delete data.finalized
      delete data.takeNotes
      delete data.timeNotes
    }
    if (data.kind === 'generate') {
      const file = chosen.get(n.id)
      data = reusableCaptions(data, file)
      const cuts = data.cuts?.filter((c) => c.assetId === file)
      if (cuts?.length) data.cuts = cuts
      else delete data.cuts
    }
    return { ...n, data }
  })
}

// Preserve both ends of a generation, then include dependencies, never consumers.
export function snapshot(graph, chosen, runs, name) {
  const ids = new Set(chosen)
  const upstream = new Map()
  for (const { source, target } of graph.edges) {
    if (!upstream.has(target)) upstream.set(target, [])
    upstream.get(target).push(source)
  }
  const partners = new Map()
  for (const n of graph.nodes) if (n.data.owner) partners.set(n.data.owner, n.id)
  for (const id of ids) {
    if (partners.has(id)) ids.add(partners.get(id))
    for (const source of upstream.get(id) || []) ids.add(source)
  }
  const nodes = reusableCards(
    graph.nodes.filter((n) => ids.has(n.id)),
    runs,
  ).map(({ id, position, data }) => {
    delete data.scene
    return { id, position: { ...position }, data }
  })
  if (!nodes.length) throw Error('请选择要保存的节点')
  const result = {
    id: uid(),
    name: name.trim(),
    nodes,
    edges: graph.edges
      .filter((e) => ids.has(e.target))
      .map(({ id, source, target }) => ({ id, source, target })),
  }
  validateGraph(result)
  return result
}
export function setFrame(graph, ids, frame) {
  const members = new Set(ids)
  return {
    ...graph,
    nodes: graph.nodes.map((n) => (members.has(n.id) ? { ...n, data: { ...n.data, frame } } : n)),
  }
}

// Renumber in one pass. A removed reference stays explicitly unresolved, even if
// another image later occupies its number. Text nodes can be shared by shots.
export function changeReferences(graph, next) {
  let shared = false,
    changed = false,
    missing = false
  const affected = new Set(graph.edges.filter((e, i) => next.edges[i]?.id !== e.id).map((e) => e.target))
  const nodes = next.nodes.map((n) => {
    if (n.data.kind !== 'generate' || !affected.has(n.id)) return n
    const before = inputs(graph, n.id, [], [])
    const after = inputs(next, n.id, [], [])
    const names = new Map(after.map((r) => [r.source, r.label]))
    // Keep intentional assignments when slots move. Disconnecting a wire
    // removes its assignment, so reconnecting cannot revive a hidden role.
    if (n.data.videoRoles) {
      const entries = Object.entries(n.data.videoRoles).filter(([id]) => names.has(id))
      if (entries.length !== Object.keys(n.data.videoRoles).length) {
        const data = { ...n.data }
        if (entries.length) data.videoRoles = Object.fromEntries(entries)
        else delete data.videoRoles
        n = { ...n, data }
      }
    }
    const map = new Map(
      before
        .filter((r) => r.kind !== 'text' && names.get(r.source) !== r.label)
        .map((r) => [r.label, names.get(r.source)]),
    )
    if (!map.size) return n
    const tokens = /【缺少(?:图|视频|音频)\d+】|(?:图|视频|音频)\d+/g
    if (after.some((r) => r.kind === 'text' && r.text?.match(tokens)?.some((s) => map.has(s)))) shared = true
    const prompt = n.data.prompt.replace(tokens, (label) => {
      if (!map.has(label)) return label
      changed = true
      if (!map.get(label)) missing = true
      return map.get(label) || '【缺少' + label + '】'
    })
    return prompt === n.data.prompt ? n : { ...n, data: { ...n.data, prompt } }
  })
  return { graph: { ...next, nodes }, changed, missing, shared }
}

// Materialize result cards as one undoable edit only after generation is confirmed.
export function prepareResults(graph, ids, runs = []) {
  const targets = new Set(ids)
  const nodes = [...graph.nodes]
  const edges = [...graph.edges]
  let changed = false
  for (const shot of graph.nodes) {
    if (!targets.has(shot.id) || shot.data.kind !== 'generate') continue
    const index = nodes.findIndex((n) => n.data.owner === shot.id)
    if (index !== -1) {
      if (nodes[index].data.runId && !nodes[index].data.finalized) {
        const data = { ...nodes[index].data }
        const latest = runs.find((r) => r.nodeId === shot.id && r.status === 'completed' && r.assetId)
        // A pending, rejected or failed attempt must not change the visible take.
        if (latest) data.keepUntilNext = { latest: latest.id, selected: pinned(data, runs) }
        else delete data.keepUntilNext
        delete data.runId
        nodes[index] = { ...nodes[index], data }
        changed = true
      }
      continue
    }
    if (!shot.data.shot) throw Error('生成节点缺少结果卡，请检查画布')
    const scene = shot.data.scene
    const row = scene ? nodes.filter((n) => n.data.scene?.id === scene.id && n.data.kind !== 'image') : [shot]
    let x = Math.max(...row.map((n) => n.position.x)) + 420
    const y = shot.position.y
    while (nodes.some((n) => Math.abs(n.position.x - x) < 360 && Math.abs(n.position.y - y) < 255)) x += 420
    const out = uid()
    nodes.push(
      node(out, x, y, {
        kind: 'result',
        title: shot.data.shot.code + ' 生成结果',
        owner: shot.id,
        frame: shot.data.frame,
        scene: scene ? { ...scene, x, y } : undefined,
      }),
    )
    edges.push(edge(shot.id, out))
    changed = true
  }
  return changed ? { ...graph, nodes, edges } : graph
}

/** @param {import('../src/model').Card[]} nodes @param {string[]} ids */
export function pairing(nodes, ids) {
  const selected = new Set(ids)
  const need = new Set()
  for (const n of nodes) {
    const owner = n.data.owner
    if (!owner) continue
    if (selected.has(n.id)) need.add(owner)
    if (selected.has(owner)) need.add(n.id)
  }
  return nodes.filter((n) => need.has(n.id) && !selected.has(n.id))
}
