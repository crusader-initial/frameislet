import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { edge, node, output, detachedPaint, uid, validateGraph, EMPTY, ORIGINAL } from '../shared/graph.mjs'
import { timeline } from '../shared/timeline.mjs'
import { snapshotDiff } from '../shared/snapshotDiff.mjs'
import { fail } from './store.mjs'

function file(data, runs) {
  if (!data) return
  const run = output(data, runs)
  if (data.runId && ![ORIGINAL, EMPTY].includes(data.runId) && !run)
    fail('快照中的视频版本已不可用，无法恢复此镜头', 409)
  return run?.assetId || data.assetId
}
function contents(data) {
  const { frame, scene, marker, ...rest } = data
  if (rest.paint) rest.paint = detachedPaint(rest.paint)
  return rest
}
function located(source, current) {
  const copy = structuredClone(source)
  if (current) {
    copy.id = current.id
    copy.position = { ...current.position }
    for (const field of ['scene', 'frame', 'marker', 'usage', 'branchOf']) {
      if (current.data[field] === undefined) delete copy.data[field]
      else copy.data[field] = structuredClone(current.data[field])
    }
  }
  return copy
}
function free(nodes, origin) {
  const right = Math.max(origin.x, ...nodes.map((n) => n.position.x)) + 560
  for (let ring = 0; ring <= 10; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      const dy = ring - Math.abs(dx)
      for (const offset of dy ? [dy, -dy] : [0]) {
        const x = origin.x + dx * 540,
          y = origin.y + offset * 650
        if (!nodes.some((n) => Math.abs(x - n.position.x) < 520 && Math.abs(y - n.position.y) < 630))
          return { x, y }
      }
    }
  }
  return { x: right, y: origin.y }
}

// A single-shot restore keeps episode order and layout. A changed shared input
// gets a private copy, and a changed output does not overwrite downstream shots.
function merge(graph, source, shotId, runs, assets) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const prior = new Map(source.nodes.map((n) => [n.id, n]))
  const old = prior.get(shotId)
  if (old?.data.kind !== 'generate') fail('快照中没有这个镜头', 404)
  const current = byId.get(shotId)
  if (current && current.data.kind !== 'generate') fail('镜头编号已被其他节点使用', 409)
  const oldResult = source.nodes.find((n) => n.data.owner === shotId)
  const currentResult = graph.nodes.find((n) => n.data.owner === shotId)
  const shot = located(old, current)
  if (!current) shot.position = free(graph.nodes, shot.position)
  const result = oldResult
    ? located(oldResult, currentResult)
    : currentResult
      ? {
          ...currentResult,
          data: {
            kind: 'result',
            title: currentResult.data.title,
            owner: shotId,
            scene: currentResult.data.scene,
            frame: currentResult.data.frame,
            marker: currentResult.data.marker,
            runId: EMPTY,
          },
        }
      : undefined
  if (result && !currentResult) {
    if (byId.has(result.id)) result.id = uid()
    if (shot.data.frame) result.data.frame = structuredClone(shot.data.frame)
    result.position = free([...graph.nodes, shot], result.position)
  }
  const nodes = graph.nodes.map((n) => (n === current ? shot : n === currentResult ? result : n))
  if (!current) nodes.push(shot)
  if (result && !currentResult) nodes.push(result)
  const next = { ...graph, nodes, edges: [] }
  function add(data, origin) {
    const pos = free(nodes, origin)
    const item = node(uid(), pos.x, pos.y, structuredClone(data))
    nodes.push(item)
    return item.id
  }
  const outgoing = currentResult ? graph.edges.filter((e) => e.source === currentResult.id) : []
  const previousFile = file(currentResult?.data, runs)
  const restoredFile = file(result?.data, runs)
  let downstream
  if (outgoing.length && previousFile !== restoredFile) {
    if (!previousFile) fail('下游镜头引用了当前空成片。请先断开该引用，再恢复单镜。', 409)
    downstream = add(
      {
        kind: 'video',
        title: currentResult.data.title,
        assetId: previousFile,
        frame: currentResult.data.frame,
        marker: currentResult.data.marker,
      },
      currentResult.position,
    )
  }
  for (const e of graph.edges) {
    if (e.target === shotId || e.source === shotId) continue
    if (!downstream || e.source !== currentResult.id) {
      next.edges.push(e)
      continue
    }
    next.edges.push(edge(downstream, e.target))
    const index = nodes.findIndex((n) => n.id === e.target)
    const peer = nodes[index]
    const roles = peer.data.videoRoles
    if (roles && Object.hasOwn(roles, e.source)) {
      // The frozen video keeps its former purpose in the downstream shot.
      // Copy on write so a restore preview cannot alter the live canvas.
      const videoRoles = { ...roles, [downstream]: roles[e.source] }
      delete videoRoles[e.source]
      nodes[index] = { ...peer, data: { ...peer.data, videoRoles } }
    }
  }
  const incoming = source.edges.filter((e) => e.target === shotId)
  const present = graph.edges.filter((e) => e.target === shotId)
  const used = new Set()
  const sourceIds = new Map()
  let copies = 0,
    frozen = 0
  for (const [i, e] of incoming.entries()) {
    const origin = prior.get(e.source)
    let data = contents(origin.data)
    if (data.kind === 'result') {
      const assetId = file(data, runs)
      if (!assetId) fail('快照中上游镜头尚无成片，不能独立还原这条视频引用。', 409)
      data = { kind: 'video', title: data.title, assetId }
      frozen++
    }
    const match = [e.source, present[i]?.source].find(
      (id) => id && !used.has(id) && byId.has(id) && isDeepStrictEqual(contents(byId.get(id).data), data),
    )
    const id =
      match ||
      add(
        { ...data, frame: shot.data.frame, marker: origin.data.marker },
        { x: shot.position.x - 555, y: shot.position.y },
      )
    if (!match) copies++
    used.add(id)
    sourceIds.set(e.source, id)
    next.edges.push(edge(id, shotId))
  }
  if (shot.data.videoRoles) {
    shot.data.videoRoles = Object.fromEntries(
      Object.entries(shot.data.videoRoles)
        .filter(([id]) => sourceIds.has(id))
        .map(([id, role]) => [sourceIds.get(id), role]),
    )
  }
  if (result) next.edges.push(edge(shotId, result.id))
  if (!current) {
    const order = timeline(graph, assets, runs, graph.shotOrder, 'all').shots.map((s) => s.id)
    next.shotOrder = [...order, shotId]
  }
  validateGraph(next)
  const changed = !!(
    !current ||
    !isDeepStrictEqual(current.data, shot.data) ||
    !isDeepStrictEqual(currentResult?.data, result?.data) ||
    !isDeepStrictEqual(
      present.map((e) => e.source),
      [...used],
    )
  )
  return {
    next,
    changed,
    copies,
    frozen,
    added: !current,
    downstream: downstream ? outgoing.map((e) => byId.get(e.target).data.title) : [],
  }
}

export function planShot(graph, item, runs, assets, selected) {
  const source = item.graph
  const shots = timeline(source, assets, runs, item.order, 'all').shots.map(({ id, title, shot, usage }) => ({
    id,
    title,
    usage,
    code: shot?.code || '',
  }))
  if (!shots.length) fail('这份快照没有可恢复的镜头。')
  if (selected === undefined) return { preview: { shots } }
  const id = selected
  const shot = shots.find((s) => s.id === id)
  if (!shot) fail('快照中没有这个镜头', 404)
  const { next, ...impact } = merge(graph, source, id, runs, assets)
  const fixed = (g) => {
    const copy = structuredClone(g)
    for (const { data } of copy.nodes) {
      if (data.kind === 'result') data.runId = output(data, runs)?.id || (data.assetId ? ORIGINAL : EMPTY)
    }
    return { graph: copy, order: copy.shotOrder || [] }
  }
  const before = fixed(graph),
    after = fixed(next)
  const diff = snapshotDiff(before, after, assets, runs).rows.find((r) => r.id === id)
  const token = createHash('sha256')
    .update(
      JSON.stringify([
        graph.id,
        graph.revision,
        item.id,
        id,
        before.graph.nodes.filter((n) => n.data.kind === 'result').map((n) => [n.id, n.data.runId]),
      ]),
    )
    .digest('hex')
  return { next, preview: { id, shots, token, diff, ...impact } }
}
