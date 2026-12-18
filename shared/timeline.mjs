import { output } from './graph.mjs'

/** @typedef {NonNullable<import('../src/model').Info['cuts']>[number]} Cut */

// A range belongs to one file on one shot. Selecting a different take should
// never silently reuse the range from a different source clip.
/** @param {Cut[] | undefined} cuts @param {string} assetId @param {number} duration */
export function clipRange(cuts, assetId, duration) {
  const cut = cuts?.find((c) => c.assetId === assetId)
  if (
    !cut ||
    !Number.isFinite(cut.start) ||
    !Number.isFinite(cut.end) ||
    cut.start < 0 ||
    cut.end > duration ||
    cut.end - cut.start < 1 / 24 - 1e-6 ||
    (cut.start === 0 && cut.end === duration)
  )
    return undefined
  return cut
}

/** @param {Cut[] | undefined} cuts @param {Cut} change @param {number} duration */
export function saveRange(cuts, change, duration) {
  const rest = (cuts || []).filter((c) => c.assetId !== change.assetId)
  if (change.start === 0 && change.end === duration) return rest.length ? rest : undefined
  if (!clipRange([change], change.assetId, duration)) throw Error('请至少保留一帧画面')
  if (rest.length >= 500) throw Error('单镜最多保存 500 个不同文件的裁切，请先恢复其他版本的原长')
  return [...rest, change]
}

/** @param {{video?:unknown}[]} shots @param {number} index
 * @param {[number,number]|undefined} loop @param {boolean} skipGaps */
export function nextShot(shots, index, loop, skipGaps) {
  const first = loop?.[0] ?? 0
  const last = loop?.[1] ?? shots.length - 1
  const available = (i) => shots[i] && (!skipGaps || shots[i].video)
  for (let i = Math.max(first, index + 1); i <= last; i++) if (available(i)) return i
  if (loop) for (let i = first; i <= Math.min(index, last); i++) if (available(i)) return i
  return -1
}

// Project IDs change on import, shot IDs do not. Drop stale entries left by
// deleted shots without changing the relative order of the remaining clips.
/** @param {import('../src/model').Graph} graph @param {unknown} ids @returns {string[]} */
export function timelineOrder(graph, ids) {
  if (!Array.isArray(ids) || !ids.length) return []
  const valid = new Set(graph.nodes.filter((n) => n.data.kind === 'generate').map((n) => n.id))
  return ids.filter((id) => typeof id === 'string' && valid.delete(id))
}

/**
 * @param {import('../src/model').Graph} graph
 * @param {import('../src/model').Asset[]} assets
 * @param {import('../src/model').Run[]} runs
 * @param {string[]} order
 */
export function timeline(graph, assets, runs, order = []) {
  const index = new Map(order.map((id, i) => [id, i]))
  const missing = Number.MAX_SAFE_INTEGER
  const position = (value) => value ?? missing
  const results = new Map(
    graph.nodes.filter((n) => n.data.kind === 'result').map((n) => [n.data.owner, n.data]),
  )
  const byId = new Map(assets.map((a) => [a.id, a]))
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]))
  /** @type {Map<string,import('../src/model').Asset>} */
  const covers = new Map()
  for (const e of graph.edges) {
    if (!covers.has(e.target)) {
      const origin = nodeById.get(e.source)
      const image = origin?.data.kind === 'image' && byId.get(origin.data.assetId)
      if (image?.kind === 'image') covers.set(e.target, image)
    }
  }
  let planned = 0,
    actual = 0,
    preview = 0
  const shots = graph.nodes
    .filter((n) => n.data.kind === 'generate')
    .sort(
      (a, b) =>
        position(index.get(a.id)) - position(index.get(b.id)) ||
        position(a.data.scene?.index) - position(b.data.scene?.index) ||
        position(a.data.shot?.start) - position(b.data.shot?.start),
    )
    .map(({ id, data }) => {
      const d = results.get(id)
      const assetId = d && (output(d, runs)?.assetId || d.assetId)
      const candidate = assetId ? byId.get(assetId) : undefined
      const video =
        candidate?.kind === 'video' && Number.isFinite(candidate.duration) && candidate.duration > 0
          ? candidate
          : undefined
      const plan = Number.isFinite(data.duration) && Number(data.duration) > 0 ? Number(data.duration) : 0
      const cut = video?.duration ? clipRange(data.cuts, video.id, video.duration) : undefined
      const duration = cut ? cut.end - cut.start : video?.duration || plan
      const item = {
        id,
        title: data.title || '未命名镜头',
        scene: data.scene?.name,
        shot: data.shot,
        prompt: data.prompt,
        image: covers.get(id),
        video,
        cut,
        plan,
        duration,
        start: preview,
      }
      planned += plan
      preview += duration
      if (video) actual += duration
      return item
    })
  const clips = timelineClips(shots)
  return { shots, clips, planned, actual, preview, gaps: shots.length - clips.length }
}

/** @param {{id:string,video?:{id:string},cut?:Cut}[]} shots */
export function timelineClips(shots) {
  return shots.flatMap((s) =>
    s.video
      ? [{ nodeId: s.id, assetId: s.video.id, ...(s.cut ? { start: s.cut.start, end: s.cut.end } : {}) }]
      : [],
  )
}

export function exportProblem(count, seconds) {
  if (!count) return '还没有可导出的成片'
  if (count > 60 || seconds > 600) return '每次最多导出 60 镜、10 分钟，请分段导出'
  return ''
}
