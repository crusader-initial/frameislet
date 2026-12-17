import { output } from './graph.mjs'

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
      const duration = video?.duration || plan
      const item = {
        id,
        title: data.title || '未命名镜头',
        scene: data.scene?.name,
        shot: data.shot,
        prompt: data.prompt,
        image: covers.get(id),
        video,
        plan,
        duration,
        start: preview,
      }
      planned += plan
      preview += duration
      actual += video?.duration || 0
      return item
    })
  const clips = shots.flatMap((s) => (s.video ? [{ nodeId: s.id, assetId: s.video.id }] : []))
  return { shots, clips, planned, actual, preview, gaps: shots.length - clips.length }
}

export function exportProblem(count, seconds) {
  if (!count) return '还没有可导出的成片'
  if (count > 60 || seconds > 600) return '每次最多导出 60 镜、10 分钟，请分段导出'
  return ''
}
