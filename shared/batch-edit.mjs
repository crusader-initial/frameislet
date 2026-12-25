import { providerFor, resolutionsFor } from './providers.mjs'
import { ratios, resolutions } from './graph.mjs'

/** @typedef {import('../src/model').Graph} Graph */
/**
 * @param {Graph} graph
 * @param {string[]} ids
 * @param {{steps:string,ratio:string,mode:string,seed:string,resolution?:string,protocol?:string,model?:string}} fields
 */
export function changeBatch(
  graph,
  ids,
  { steps, ratio, resolution, mode, seed, protocol, model },
  random = () => crypto.getRandomValues(new Uint32Array(1))[0] >>> 1,
) {
  const targets = new Set(ids)
  if (!targets.size) throw Error('请先选择镜头')
  if (steps && (!Number.isSafeInteger(+steps) || +steps < 2)) throw Error('步数须为至少 2 的整数')
  if (ratio && !ratios.includes(ratio)) throw Error('画幅无效')
  if (resolution && !(protocol ? resolutionsFor(protocol, model) : resolutions).includes(resolution))
    throw Error('请检查视频分辨率')
  if (!['keep', 'same', 'increment', 'random'].includes(mode)) throw Error('种子策略无效')
  if (
    ['same', 'increment'].includes(mode) &&
    (!seed ||
      !Number.isSafeInteger(+seed) ||
      +seed < 0 ||
      !Number.isSafeInteger(+seed + (mode === 'same' ? 0 : ids.length - 1)))
  )
    throw Error('请填写有效的非负整数种子')
  const order = new Map(ids.map((id, index) => [id, index]))
  let changes = 0
  const nodes = graph.nodes.map((n) => {
    if (n.data.kind !== 'generate' || !targets.delete(n.id)) return n
    const data = { ...n.data }
    if (steps && protocol !== 'ltx-msr') data.steps = +steps
    if (ratio) data.ratio = ratio
    // Preserve the implicit 720p default on older cards, including mixed edits.
    if (protocol === 'ltx-msr') {
      if (resolution && resolution !== (data.ltxResolution ?? '480p')) data.ltxResolution = resolution
    } else if (resolution && resolution !== (data.resolution ?? '720p')) data.resolution = resolution
    if (mode !== 'keep')
      data.seed = mode === 'random' ? random() : +seed + (mode === 'increment' ? order.get(n.id) : 0)
    if (
      data.ratio === n.data.ratio &&
      data.resolution === n.data.resolution &&
      data.ltxResolution === n.data.ltxResolution &&
      data.steps === n.data.steps &&
      data.seed === n.data.seed
    )
      return n
    changes++
    return { ...n, data }
  })
  if (targets.size) throw Error('有镜头已移除，请重新选择')
  return { graph: changes ? { ...graph, nodes } : graph, changes }
}

// Only compare serial tasks from the same endpoint & configured model.
// Use the median so one long pause cannot dominate a whole episode's estimate.
/** @param {import('../src/model').Run[]} runs @param {{base:string,model?:string,protocol?:string,connection?:{protocol?:string,id?:string}}|undefined} config @param {{duration?:number,steps?:number}[]} items */
export function batchEstimate(runs, config, items) {
  if (!config || !items.length) return
  const protocol = config.connection?.protocol || config.protocol
  const cloud = providerFor(protocol)
  const weight = (item) => Number(item.duration) * (cloud ? 1 : Number(item.steps))
  const times = runs
    .filter(
      (r) =>
        r.status === 'completed' &&
        !r.variant &&
        r.endpoint === config.base &&
        (!protocol || (r.protocol || 'h3') === protocol) &&
        (!config.connection?.id || !r.profileId || r.profileId === config.connection.id) &&
        (r.model || '') === (config.model || '') &&
        r.updated > r.created &&
        r.input.duration > 0 &&
        r.input.steps > 0,
    )
    .sort((a, b) => b.created - a.created)
    .slice(0, 15)
    .map(
      (r) => (r.updated - r.created) / 1000 / weight(r.audioSeconds ? { duration: r.audioSeconds } : r.input),
    )
    .sort((a, b) => a - b)
  if (times.length < 3) return
  const mid = (times.length - 1) / 2
  const cost = (times[Math.floor(mid)] + times[Math.ceil(mid)]) / 2
  const seconds = Math.ceil(items.reduce((sum, i) => sum + weight(i), 0) * cost)
  if (!Number.isFinite(seconds) || seconds <= 0) return
  return { seconds, samples: times.length }
}
