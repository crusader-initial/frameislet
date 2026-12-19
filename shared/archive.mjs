import {
  EMPTY,
  ORIGINAL,
  pinned,
  uid,
  validId,
  validateGraph,
  check,
  detachedPaint,
  checkPaintMedia,
} from './graph.mjs'
import { timelineOrder } from './timeline.mjs'
import { changeToken, recordOriginals } from './takes.mjs'

// The package contains completed takes in newest-first order. Remote job IDs,
// endpoints, errors and resumable state never cross the package boundary.
function copyInput(input, resolve) {
  if (!Array.isArray(input?.files) || typeof input.prompt !== 'string') throw Error('缺少版本参数')
  const { prompt, ratio, duration, steps, seed } = input
  const files = input.files.map(({ id, label, title }) => {
    if (typeof label !== 'string' || typeof title !== 'string') throw Error('版本参考无效')
    return { id: resolve(id), label, title }
  })
  return { prompt, ratio, duration, steps, seed, files }
}

// Local job IDs become opaque package IDs and then fresh import IDs. A rating
// must follow the take it describes, even when two takes share a media file.
function mapTakes(data, ids) {
  const resolve = (key) => {
    if (key === ORIGINAL || key === EMPTY) return key
    const version = ids.get(key)
    if (!version || version.nodeId !== data.owner) throw Error('已选版本或备注与镜头不匹配')
    return version.id
  }
  if (data.runId) data.runId = resolve(data.runId)
  if (data.timeNotes)
    data.timeNotes = Object.fromEntries(
      Object.entries(data.timeNotes).map(([key, entries]) => [resolve(key), entries]),
    )
  if (data.takeNotes)
    data.takeNotes = Object.fromEntries(
      Object.entries(data.takeNotes).map(([key, info]) => [resolve(key), info]),
    )
}

export function portableProject(source, assets, runs, order = source.shotOrder || []) {
  const { id, name, nodes, edges } = source
  const graph = structuredClone({ id, name, nodes, edges })
  validateGraph(graph)
  const media = new Map()
  const byId = new Map(assets.map((a) => [a.id, a]))
  const kinds = new Map(assets.map((a) => [a.id, a.kind]))
  const include = (id) => {
    const a = byId.get(id)
    if (!a) throw Error('找不到版本或参考素材，无法完整导出')
    if (!media.has(id)) media.set(id, { id, name: a.name, generated: a.generated })
    return id
  }
  const owners = new Set(graph.nodes.filter((n) => n.data.kind === 'result').map((n) => n.data.owner))
  const ids = new Map()
  const versions = runs
    .filter((r) => owners.has(r.nodeId) && r.status === 'completed')
    .map((r, i) => {
      const id = 'take-' + (i + 1)
      ids.set(r.id, { id, nodeId: r.nodeId })
      const assetId = include(r.assetId)
      const item = media.get(assetId)
      if (item.generated && r.videoId && item.name === r.videoId + '.mp4')
        item.name = 'take-' + assetId.slice(0, 12) + '.mp4'
      return {
        id,
        nodeId: r.nodeId,
        assetId,
        created: r.created,
        model: r.model,
        input: copyInput(r.input, include),
      }
    })
  for (const { data } of graph.nodes) {
    if (data.paint) {
      checkPaintMedia(data.paint, kinds)
      data.paint = detachedPaint(data.paint)
      for (const v of data.paint.versions) include(v.assetId)
    }
    if (data.assetId) include(data.assetId)
    if (data.extracted) include(data.extracted.assetId)
    if (data.kind !== 'result') continue
    const pin = pinned(data, runs)
    delete data.keepUntilNext
    delete data.runId
    if (pin) data.runId = pin
    mapTakes(data, ids)
  }
  return {
    version: 2,
    graph,
    versions,
    media: [...media.values()],
    timelineOrder: timelineOrder(graph, order),
  }
}

// All referenced assets must have come from this archive, including references
// that are only used by a historical take. Reuse never depends on a remote URL.
export function remapPackage(doc, ids) {
  const resolve = (id) => {
    if (!ids.has(id)) throw Error('工程包缺少版本或参考素材')
    return ids.get(id)
  }
  const takes = doc.version === 2 ? new Map(doc.versions.map((v) => [v.id, v])) : undefined
  const remapped = new Map()
  for (const [from, to] of ids) if (from !== to) remapped.set(changeToken(from), changeToken(to))
  for (const { data } of doc.graph.nodes) {
    if (data.assetId) data.assetId = resolve(data.assetId)
    if (data.paint) {
      data.paint = detachedPaint(data.paint)
      for (const v of data.paint.versions) v.assetId = resolve(v.assetId)
    }
    if (data.extracted) data.extracted.assetId = resolve(data.extracted.assetId)
    // An older version used to time captions may no longer be in this package.
    // Never require an extra file solely to restore its frame coordinates.
    if (data.cues && ids.has(data.cues.assetId)) data.cues.assetId = resolve(data.cues.assetId)
    if (data.cueVariants) {
      data.cueVariants = data.cueVariants
        .filter((v) => ids.has(v.assetId))
        .map((v) => {
          const assetId = resolve(v.assetId)
          return { ...v, assetId, ...(v.cues ? { cues: { ...v.cues, assetId } } : {}) }
        })
    }
    if (doc.version === 1) {
      delete data.runId
      delete data.keepUntilNext
      delete data.finalized
      delete data.takeNotes
      delete data.timeNotes
      delete data.cuts
      delete data.originalReference
    } else {
      if (data.kind === 'result') mapTakes(data, takes)
      // Historic file fingerprints do not add dependencies to the archive.
      if (data.originalReference)
        for (const f of data.originalReference.files) f.id = remapped.get(f.id) || f.id
      if (data.cuts)
        data.cuts = data.cuts
          .filter((c) => ids.has(c.assetId))
          .map(({ assetId, start, end }) => ({ assetId: resolve(assetId), start, end }))
    }
  }
  const versions =
    doc.version === 1
      ? []
      : doc.versions.map((v) => ({
          id: v.id,
          nodeId: v.nodeId,
          created: v.created,
          model: v.model,
          assetId: resolve(v.assetId),
          input: copyInput(v.input, resolve),
        }))
  return {
    graph: doc.graph,
    versions,
    timelineOrder: doc.version === 2 ? timelineOrder(doc.graph, doc.timelineOrder) : [],
  }
}

// Re-key imported snapshots and bind them to a fresh project. Imported takes
// are read-only history, never live jobs, even if the file contains extra fields.
export function restoreProject({ graph: source, versions, timelineOrder: order }, assets) {
  validateGraph(source)
  if (!Array.isArray(versions)) throw Error('缺少版本清单')
  const graph = structuredClone(source)
  graph.shotOrder = timelineOrder(graph, order ?? source.shotOrder)
  graph.id = uid()
  graph.name = graph.name.slice(0, 95) + ' · 导入'
  const owners = new Set(graph.nodes.filter((n) => n.data.kind === 'result').map((n) => n.data.owner))
  const ids = new Map()
  const videos = new Set(assets.filter((a) => a.kind === 'video').map((a) => a.id))
  const kinds = new Map(assets.map((a) => [a.id, a.kind]))
  const restored = versions.map((v) => {
    if (
      !validId(v.id) ||
      ids.has(v.id) ||
      !owners.has(v.nodeId) ||
      !videos.has(v.assetId) ||
      !Number.isSafeInteger(v.created) ||
      v.created < 0 ||
      v.created > 8640000000000000 ||
      (v.model !== undefined && typeof v.model !== 'string')
    )
      throw Error('工程包的成片版本无效')
    const input = copyInput(v.input, (id) => id)
    const problem = check(input, assets)
    if (problem) throw Error('历史版本的参考无效，' + problem)
    const run = {
      id: uid(),
      projectId: graph.id,
      nodeId: v.nodeId,
      assetId: v.assetId,
      created: v.created,
      model: v.model,
      status: 'completed',
      progress: 100,
      input,
    }
    ids.set(v.id, run)
    return run
  })
  for (const { data } of graph.nodes) {
    if (data.paint) {
      checkPaintMedia(data.paint, kinds)
      data.paint = detachedPaint(data.paint)
    }
    delete data.keepUntilNext
    if (data.kind === 'result') mapTakes(data, ids)
  }
  return { graph: recordOriginals(graph, assets, restored, 'import'), restored }
}
