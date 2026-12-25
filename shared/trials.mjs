import { providerFor, usesVideoField } from './providers.mjs'
import { videoProblem } from './protocols.mjs'
import { sameModel } from './takes.mjs'

/** @typedef {import('../src/model').Input} Input */
/** @typedef {import('../src/model').Run} Run */
/** @typedef {import('../src/model').Asset} Asset */
/** @typedef {import('../src/model').Variants} Variants */
/** @typedef {import('../src/model').TrialCell} TrialCell */

export const trialLimits = { prompts: 4, images: 4, seeds: 6, jobs: 24, parallel: 3 }

/** Rebuild from the checked base shot. A trial never edits the graph or changes a second slot.
 * @param {Input} input @param {Asset[]} assets @param {number} seed @param {TrialCell=} cell
 * @returns {Input}
 */
export function applyTrial(input, assets, seed, cell) {
  const files = cell?.imageId
    ? input.files.map((f) => {
        if (f.label !== cell.imageLabel || f.id === cell.imageId) return f
        const asset = assets.find((a) => a.id === cell.imageId)
        return { ...f, id: cell.imageId, title: asset?.title || asset?.name || f.title }
      })
    : input.files
  return { ...input, seed, prompt: cell?.prompt ?? input.prompt, files }
}

/** Expand once, in a stable order shared by preflight and the persistent queue.
 * @param {Input} input @param {Variants} variants @param {Asset[]} assets
 * @param {string} [protocol] @param {ReturnType<typeof import('./protocols.mjs').videoLimits>} [limits]
 * @returns {{ error:string, trials:Array<{seed:number,cell?:TrialCell,input:Input}> }}
 */
export function trialPlan(input, variants, assets, protocol = 'h3', limits) {
  const { seeds, parallel, images, imageLabel } = variants || {}
  const prompts = variants?.prompts === undefined ? [input.prompt] : variants.prompts
  const reject = (error) => ({ error, trials: [] })
  const invalid = (list, max) =>
    !Array.isArray(list) || !list.length || list.length > max || new Set(list).size !== list.length
  if (invalid(seeds, trialLimits.seeds) || !seeds.every((s) => Number.isSafeInteger(s) && s >= 0))
    return reject('请填写 1 到 6 个不同的非负整数种子')
  if (providerFor(protocol)?.seed === false && seeds.length !== 1)
    return reject('此服务不支持种子对比，请改用不同提示词或不同图片')
  if (
    invalid(prompts, trialLimits.prompts) ||
    prompts.some((p) => typeof p !== 'string' || !p.trim() || p.trim() !== p || p.length > 20000)
  )
    return reject('请填写 1 到 4 条不同的完整提示词，每条最多 20000 个字符')
  if (prompts[0] !== input.prompt) return reject('首条提示词必须与当前镜头一致')
  if (images !== undefined || imageLabel !== undefined) {
    if (
      invalid(images, trialLimits.images) ||
      !imageLabel ||
      !images.every((id) => assets.some((a) => a.id === id && a.kind === 'image'))
    )
      return reject('请选择 1 到 4 张不同且可用的参考图')
    const source = input.files.filter((f) => f.label === imageLabel)
    if (source.length !== 1 || source[0].id !== images[0]) return reject('参考图槽位或原图已变化，请重新预检')
  }
  const count = prompts.length * (images?.length || 1) * seeds.length
  if (count < 2 || count > trialLimits.jobs)
    return reject('试片需要 2 到 24 个组合，请调整提示词、图片或种子数量')
  if (!Number.isInteger(parallel) || parallel < 1 || parallel > Math.min(trialLimits.parallel, count))
    return reject('并发数应为 1 到 3，且不能超过候选数')
  const trials = []
  for (const [promptIndex, prompt] of prompts.entries()) {
    for (const [imageIndex, imageId] of (images || [undefined]).entries()) {
      for (const [seedIndex, seed] of seeds.entries()) {
        // Keep legacy seed-only queues readable by clients that key controls by seed.
        const cell =
          variants.prompts || images
            ? {
                index: trials.length,
                promptIndex,
                imageIndex,
                seedIndex,
                prompt,
                ...(images ? { imageId, imageLabel } : {}),
              }
            : undefined
        const candidate = applyTrial(input, assets, seed, cell)
        const error = videoProblem(candidate, assets, protocol, limits)
        if (error) return reject(error)
        trials.push({ seed, cell, input: candidate })
      }
    }
  }
  return { error: '', trials }
}

function median(times) {
  const sorted = times.sort((a, b) => a - b)
  const i = (sorted.length - 1) / 2
  return (sorted[Math.floor(i)] + sorted[Math.ceil(i)]) / 2
}

/** Use observations, never a synthetic GPU rate. Wall time includes upload, queue and download.
 * @param {Run[]} runs @param {import('../src/model').Connection | undefined} connection
 * @param {Input} input @param {number} count @param {number} parallel
 */
export function trialEstimate(runs, connection, input, count, parallel) {
  const recent = !connection?.base
    ? []
    : runs
        .filter(
          (r) =>
            r.status === 'completed' &&
            sameModel(r, connection) &&
            r.input &&
            (providerFor(connection.protocol) || r.input.steps === input.steps) &&
            (r.audioSeconds ?? r.input.duration) === input.duration &&
            (!usesVideoField(connection.protocol, 'resolution') ||
              (r.input.resolution || '720p') === (input.resolution || '720p')) &&
            (!usesVideoField(connection.protocol, 'ratio') || r.input.ratio === input.ratio) &&
            r.input.files?.length === input.files.length &&
            r.updated > r.created &&
            r.updated - r.created < 86400000,
        )
        .sort((a, b) => b.created - a.created)
        .slice(0, 30)
  const observed = recent.filter(
    (r) => r.startedAt >= r.created && r.remoteCompletedAt > r.startedAt && r.remoteCompletedAt <= r.updated,
  )
  const seconds = recent.length >= 3 ? median(recent.map((r) => r.updated - r.created)) / 1000 : undefined
  const inference =
    observed.length >= 3 ? median(observed.map((r) => r.remoteCompletedAt - r.startedAt)) / 1000 : undefined
  return {
    samples: recent.length,
    observed: observed.length,
    inferenceSeconds: inference && Math.ceil(inference * count),
    waitSeconds: seconds && Math.ceil(seconds * Math.ceil(count / parallel)),
    serialSeconds: seconds && Math.ceil(seconds * count),
  }
}
