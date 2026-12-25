import { validMode, validRole } from './videoRoles.mjs'
import { providerFor } from './providers.mjs'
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
import { trialLimits } from './trials.mjs'
import { timelineOrder } from './timeline.mjs'
import { changeToken, recordOriginals } from './takes.mjs'

// The package contains completed takes in newest-first order. Remote job IDs,
// endpoints, errors and resumable state never cross the package boundary.
// A video from another editor may have no historical request at all. Use a
// distinct, non-submittable record; never substitute the shot's current draft.
export function sourceOnlyTake() {
  return {
    sourceOnly: true,
    model: '导入成片',
    input: { files: [], prompt: '', ratio: '', duration: 0, steps: 0, seed: 0 },
  }
}
function readSourceOnly(version) {
  const { input } = version
  if (
    version.sourceOnly !== true ||
    version.trial !== undefined ||
    !Array.isArray(input?.files) ||
    input.files.length ||
    input.prompt !== '' ||
    input.ratio !== '' ||
    input.duration !== 0 ||
    input.steps !== 0 ||
    input.seed !== 0
  )
    throw Error('导入成片不能包含未经验证的生成参数或试片信息')
  return sourceOnlyTake()
}

// Only portable data crosses a workspace boundary. Drop model connections,
// credentials, private video mappings and unrecognised UI state on both sides.
// Roles follow source node IDs, not file hashes (two nodes can use one file).
const portableFields = new Set([
  'kind',
  'title',
  'assetId',
  'text',
  'prompt',
  'duration',
  'steps',
  'seed',
  'ratio',
  'resolution',
  'videoMode',
  'videoRoles',
  'ltxResolution',
  'ltxBackground',
  'paint',
  'extracted',
  'owner',
  'usage',
  'branchOf',
  'marker',
  'frame',
  'scene',
  'shot',
  'runId',
  'keepUntilNext',
  'finalized',
  'takeNotes',
  'timeNotes',
  'originalReference',
  'caption',
  'cues',
  'cueVariants',
  'cuts',
])
function portableGraph(source) {
  const { id, name } = source
  const edges = source.edges.map(({ id, source, target }) => ({ id, source, target }))
  const connected = new Map()
  for (const { source, target } of edges) {
    if (!connected.has(target)) connected.set(target, new Set())
    connected.get(target).add(source)
  }
  const nodes = source.nodes.map(({ id, position: { x, y }, data: raw }) => {
    const data = Object.fromEntries(Object.entries(raw).filter(([key]) => portableFields.has(key)))
    if (data.videoRoles) {
      const roles = Object.entries(data.videoRoles).filter(([key]) => connected.get(id)?.has(key))
      if (roles.length) data.videoRoles = Object.fromEntries(roles)
      else delete data.videoRoles
    }
    return { id, position: { x, y }, data }
  })
  return structuredClone({ id, name, nodes, edges })
}

function copyInput(input, resolve) {
  if (!Array.isArray(input?.files) || typeof input.prompt !== 'string') throw Error('缺少版本参数')
  const { prompt, ratio, duration, steps, seed, videoMode } = input
  if (videoMode !== undefined && !validMode(videoMode)) throw Error('版本生成模式无效')
  const files = input.files.map(({ id, label, title, role }) => {
    if (typeof label !== 'string' || typeof title !== 'string') throw Error('版本参考无效')
    if (role !== undefined && !validRole(role)) throw Error('版本素材角色无效')
    return { id: resolve(id), label, title, ...(role !== undefined && { role }) }
  })
  return {
    prompt,
    ratio,
    duration,
    steps,
    seed,
    ...(videoMode !== undefined && { videoMode }),
    ...(input.resolution !== undefined && { resolution: input.resolution }),
    ...(input.ltxBackground === true && { ltxBackground: true }),
    files,
  }
}

// Keep only ordinal group/axis coordinates. The prompt, seed and reference
// already belong to the take. Neither provider IDs nor task state are portable.
function exportTrial(run, groups) {
  if (!run.variant || !run.queueId) return {}
  if (!groups.has(run.queueId)) groups.set(run.queueId, groups.size)
  const group = groups.get(run.queueId)
  if (!run.cell) return { trial: { group } } // legacy seed-only trial
  const { index, promptIndex, imageIndex, seedIndex, imageLabel } = run.cell
  const imageSlot =
    imageLabel === undefined ? undefined : run.input.files.findIndex((f) => f.label === imageLabel)
  return {
    trial: {
      group,
      index,
      promptIndex,
      imageIndex,
      seedIndex,
      ...(imageSlot === undefined ? {} : { imageSlot }),
    },
  }
}

// Called both before moving media from a ZIP and at the server's import
// boundary. Partial groups are allowed if other jobs failed or were skipped.
function importTrial(version, input, groups, kinds) {
  if (version.trial === undefined) return {}
  const invalid = () => {
    throw Error('工程包的试片分组或坐标无效')
  }
  if (!version.trial || typeof version.trial !== 'object' || Array.isArray(version.trial)) invalid()
  const { group, index, promptIndex, imageIndex, seedIndex, imageSlot } = version.trial
  const matrix = index !== undefined
  const allowed = matrix
    ? ['group', 'index', 'promptIndex', 'imageIndex', 'seedIndex', 'imageSlot']
    : ['group']
  const within = (n, max) => Number.isSafeInteger(n) && n >= 0 && n < max
  if (!within(group, Number.MAX_SAFE_INTEGER) || Object.keys(version.trial).some((k) => !allowed.includes(k)))
    invalid()
  if (!groups.has(group))
    groups.set(group, {
      id: kinds ? uid() : undefined,
      owner: version.nodeId,
      matrix,
      imageSlot,
      indexes: new Set(),
      pairs: new Set(),
      prompts: new Map(),
      images: new Map(),
      seeds: new Map(),
    })
  const current = groups.get(group)
  if (current.owner !== version.nodeId || current.matrix !== matrix || current.imageSlot !== imageSlot)
    invalid()
  const key = matrix ? index : input.seed
  if (current.indexes.has(key) || current.indexes.size >= (matrix ? trialLimits.jobs : trialLimits.seeds))
    invalid()
  current.indexes.add(key)
  const trial = { group }
  const restored = { variant: true, queueId: current.id }
  if (matrix) {
    if (
      !within(index, trialLimits.jobs) ||
      !within(promptIndex, trialLimits.prompts) ||
      !within(imageIndex, trialLimits.images) ||
      !within(seedIndex, trialLimits.seeds) ||
      (imageSlot === undefined ? imageIndex !== 0 : !within(imageSlot, input.files.length))
    )
      invalid()
    const ref = imageSlot === undefined ? undefined : input.files[imageSlot]
    if (ref && kinds && kinds.get(ref.id) !== 'image') invalid()
    const pair = [promptIndex, imageIndex, seedIndex].join('-')
    if (current.pairs.has(pair)) invalid()
    current.pairs.add(pair)
    for (const [axis, coordinate, value] of [
      [current.prompts, promptIndex, input.prompt],
      [current.seeds, seedIndex, input.seed],
      [current.images, imageIndex, ref?.id],
    ]) {
      if (axis.has(coordinate) && axis.get(coordinate) !== value) invalid()
      axis.set(coordinate, value)
    }
    const coords = { index, promptIndex, imageIndex, seedIndex }
    Object.assign(trial, coords, ref ? { imageSlot } : {})
    restored.cell = {
      ...coords,
      prompt: input.prompt,
      ...(ref ? { imageId: ref.id, imageLabel: ref.label } : {}),
    }
  }
  return kinds ? restored : { trial }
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
  validateGraph(source)
  const graph = portableGraph(source)
  const media = new Map()
  const byId = new Map(assets.map((a) => [a.id, a]))
  const kinds = new Map(assets.map((a) => [a.id, a.kind]))
  // A generated video may be a V0 or reference on another canvas with no
  // matching job. Never use a provider-derived filename for these bytes.
  const outputs = new Set(runs.filter((r) => r.status === 'completed').map((r) => r.assetId))
  for (const { data } of graph.nodes) for (const v of data.paint?.versions || []) outputs.add(v.assetId)
  const include = (id) => {
    const a = byId.get(id)
    if (!a) throw Error('找不到版本或参考素材，无法完整导出')
    if (!media.has(id)) {
      let name = a.name
      if (a.generated || outputs.has(id)) {
        const suffix = /\.(?:png|jpe?g|webp|mp4|mov|mp3|wav)$/i.exec(name)?.[0] || '.mp4'
        name = 'generated-' + (media.size + 1) + suffix.toLowerCase()
      }
      media.set(id, { id, name, generated: a.generated })
    }
    return id
  }
  const owners = new Set(graph.nodes.filter((n) => n.data.kind === 'result').map((n) => n.data.owner))
  const ids = new Map()
  const groups = new Map()
  const versions = runs
    .filter((r) => owners.has(r.nodeId) && r.status === 'completed')
    .map((r, i) => {
      const id = 'take-' + (i + 1)
      ids.set(r.id, { id, nodeId: r.nodeId })
      const assetId = include(r.assetId)
      const take = { id, nodeId: r.nodeId, assetId, created: r.created }
      if (r.sourceOnly) return { ...take, ...readSourceOnly(r) }
      return {
        ...take,
        model: r.model,
        ...(providerFor(r.protocol) || r.protocol === 'ltx-msr' ? { protocol: r.protocol } : {}),
        input: copyInput(r.input, include),
        ...exportTrial(r, groups),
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
  validateGraph(doc.graph)
  doc.graph = portableGraph(doc.graph)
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
  const groups = new Map()
  const versions =
    doc.version === 1
      ? []
      : doc.versions.map((v) => {
          const take = { id: v.id, nodeId: v.nodeId, created: v.created, assetId: resolve(v.assetId) }
          if (v.sourceOnly !== undefined) return { ...take, ...readSourceOnly(v) }
          const input = copyInput(v.input, resolve)
          return {
            ...take,
            model: v.model,
            ...(providerFor(v.protocol) || v.protocol === 'ltx-msr' ? { protocol: v.protocol } : {}),
            input,
            ...importTrial(v, input, groups),
          }
        })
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
  const graph = portableGraph(source)
  graph.shotOrder = timelineOrder(graph, order ?? source.shotOrder)
  graph.id = uid()
  graph.name = graph.name.slice(0, 95) + ' · 导入'
  const owners = new Set(graph.nodes.filter((n) => n.data.kind === 'result').map((n) => n.data.owner))
  const ids = new Map()
  const videos = new Set(assets.filter((a) => a.kind === 'video').map((a) => a.id))
  const kinds = new Map(assets.map((a) => [a.id, a.kind]))
  const groups = new Map()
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
    const source = v.sourceOnly === undefined ? undefined : readSourceOnly(v)
    const input = source?.input ?? copyInput(v.input, (id) => id)
    if (!source) {
      const problem = check(input, assets, providerFor(v.protocol)?.text, v.protocol)
      if (problem) throw Error('历史版本的参考无效，' + problem)
    }
    const run = {
      id: uid(),
      projectId: graph.id,
      nodeId: v.nodeId,
      assetId: v.assetId,
      created: v.created,
      model: v.model,
      ...(providerFor(v.protocol) || v.protocol === 'ltx-msr' ? { protocol: v.protocol } : {}),
      status: 'completed',
      progress: 100,
      input,
      ...(source || importTrial(v, input, groups, kinds)),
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
