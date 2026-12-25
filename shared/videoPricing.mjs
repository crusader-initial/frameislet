import { billableSeconds, parseHappyBase, providerFor, videoResolution } from './providers.mjs'

// https://help.aliyun.com/zh/model-studio/model-pricing
// SDR list prices in CNY per second, indexed by output resolution.
const resolutions = ['480p', '720p', '1080p', '4k']
const globalRates = {
  standard: [0.3, 0.6, 1.2],
  primeInput: [0.27, 0.54, 1.08, 1.98],
  primeOutput: [0.45, 0.9, 1.8, 3.3],
}
const singaporeRates = {
  standard: [0.37471, 0.74942, 1.49884],
  primeInput: [0.297503, 0.612506, 1.225012, 2.260439],
  primeOutput: [0.495838, 1.020844, 2.041687, 3.718787],
}

function happyCost({ model, base }, output, seconds, tier) {
  const region = parseHappyBase(base)?.region
  const us = model === 'happywan-prime-us'
  if (!region || (us && region !== 'us-east-1')) return
  const rates = region === 'ap-southeast-1' || us ? singaporeRates : globalRates
  const standard = model === 'happywan'
  if (!standard && !us && model !== 'happywan-prime') return
  const inRate = (standard ? rates.standard : rates.primeInput)[tier]
  const outRate = (standard ? rates.standard : rates.primeOutput)[tier]
  if (!outRate || output < 2 || output > 45 || seconds > 45) return
  const input = +seconds.toFixed(3)
  return {
    amount: seconds * inRate + output * outRate,
    detail:
      (input ? `参考视频 ${input} 秒 × ¥${inRate}/秒 + ` : '') + `输出 ${output} 秒 × ¥${outRate}/秒 · SDR`,
    english:
      (input ? `Video input ${input}s × ¥${inRate}/s + ` : '') + `output ${output}s × ¥${outRate}/s · SDR`,
  }
}

// https://docs.volcengine.com/docs/ark/create-video-generation-task-api?lang=zh
// Seedance 2.0 uses different pixel counts for different aspect ratios.
const pixels = {
  '16:9': [864 * 496, 1280 * 720, 1920 * 1080, 3840 * 2160],
  '4:3': [752 * 560, 1112 * 834, 1664 * 1248, 3326 * 2494],
  '1:1': [640 * 640, 960 * 960, 1440 * 1440, 2880 * 2880],
  '21:9': [992 * 432, 1470 * 630, 2206 * 946, 4398 * 1886],
}

// https://docs.volcengine.com/docs/ark/model-pricing?lang=zh
// CNY per million tokens, [without reference video, with reference video].
const arkRates = {
  'doubao-seedance-2-0-260128': [
    [46, 28],
    [46, 28],
    [51, 31],
    [26, 16],
  ],
  'doubao-seedance-2-0-fast-260128': [
    [37, 22],
    [37, 22],
  ],
  'doubao-seedance-2-0-mini-260615': [
    [23, 14],
    [23, 14],
  ],
}

function seedanceCost({ model, base }, { duration, ratio }, seconds, tier) {
  if (base !== providerFor('seedance').base || duration < 4 || duration > 15 || seconds > 15) return
  const landscape = ratio === '9:16' ? '16:9' : ratio === '3:4' ? '4:3' : ratio
  if (!Object.hasOwn(pixels, landscape)) return
  const rate = arkRates[model]?.[tier]?.[seconds ? 1 : 0]
  if (!rate) return
  // The video-input minimum table is equivalent to ceil(5 × output / 3)
  // total seconds for the supported 4–15 s outputs at 24 fps.
  // https://docs.toapis.com/docs/zh/api-reference/videos/seedance/pricing
  const minimum = seconds ? Math.ceil((5 * duration) / 3) : 0
  const billed = Math.max(minimum, seconds + duration)
  const tokens = Math.round((billed * pixels[landscape][tier] * 24) / 1024)
  const floor = minimum > seconds + duration
  const input = +seconds.toFixed(3)
  return {
    amount: (tokens * rate) / 1e6,
    detail:
      (input ? `按画布参考视频 ${input} 秒 · ` : '') +
      (floor ? '按最低用量 · ' : '') +
      `${tokens} token × ¥${rate}/百万 token`,
    english:
      (input ? `Canvas video input ${input}s · ` : '') +
      (floor ? 'Minimum applied · ' : '') +
      `${tokens} tokens × ¥${rate}/M tokens`,
  }
}

/**
 * List price for identical successful outputs. Unknown inputs have no quote.
 * @returns {{ amount: number, currency: 'CNY' | 'USD', detail: string, english: string } | undefined}
 */
export function videoCost(connection, input, assets, count = 1) {
  const protocol = connection?.protocol
  if (protocol !== 'happywan' && protocol !== 'seedance') return
  if (!providerFor(protocol).models.includes(connection.model)) return
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isInteger(input?.duration)) return
  if (!Array.isArray(input.files) || !Array.isArray(assets)) return
  const tier = resolutions.indexOf(String(videoResolution(protocol, input)).toLowerCase())
  if (tier < 0) return
  let seconds = 0
  for (const file of input.files) {
    if (!file?.id) return
    const asset = assets.find((item) => item?.id === file.id)
    if (asset?.kind === 'image' || asset?.kind === 'audio') continue
    if (asset?.kind !== 'video' || !Number.isFinite(asset.duration) || asset.duration <= 0) return
    seconds += asset.duration
  }
  const quote =
    protocol === 'happywan'
      ? happyCost(connection, input.videoMode === 'edit' ? seconds : input.duration, seconds, tier)
      : seedanceCost(connection, input, seconds, tier)
  if (!quote) return
  return {
    currency: 'CNY',
    amount: Number((quote.amount * count).toFixed(9)),
    detail: quote.detail + (count > 1 ? ` · 共 ${count} 条` : ''),
    english: quote.english + (count > 1 ? ` · ${count} outputs` : ''),
  }
}

// A queued upstream shot has no file yet. Use its confirmed duration for
// the estimate only. Submission always validates the resulting media.
export function planCosts(connection, plan, assets, count = 1, fullPlan = plan) {
  if (!plan.length || !['happywan', 'seedance'].includes(connection?.protocol)) return []
  // A source shot can be billed by another provider. Use its duration for
  // an input estimate, without including its own output in this subtotal.
  const future = fullPlan.map(({ nodeId, expected, duration }) => ({
    id: 'planned:' + nodeId,
    kind: 'video',
    duration: duration ?? expected.duration,
  }))
  const references = [...assets, ...future]
  return plan.map(({ expected, dependsOn }) => {
    let index = 0
    const files = expected.files.map((f) => (f.id ? f : { ...f, id: 'planned:' + dependsOn?.[index++] }))
    return videoCost(connection, { ...expected, files }, references, count)
  })
}
export function totalVideoCost(connection, plan, assets, count = 1, fullPlan = plan) {
  const quotes = planCosts(connection, plan, assets, count, fullPlan)
  if (quotes.length < 2) return quotes[0]
  let amount = 0
  for (const quote of quotes) {
    if (!quote || quote.currency !== 'CNY') return
    amount += quote.amount
  }
  return {
    amount,
    currency: /** @type {const} */ ('CNY'),
    detail: '按 ' + plan.length + ' 个镜头分别估算，参考视频以画布时长为准',
    english: 'Sum of ' + plan.length + ' shot estimates using canvas video lengths',
  }
}

// Save the quote at dispatch, so later changes to list prices or references
// cannot change historical estimates. No currency conversions or inferred bills.
export function dispatchCost(connection, input, assets) {
  const rate = providerFor(connection.protocol)?.usdPerSecond
  if (!rate) return videoCost(connection, input, assets)
  const seconds = billableSeconds(connection.protocol, input, assets)
  if (!Number.isFinite(seconds) || seconds <= 0) return
  return {
    currency: /** @type {const} */ ('USD'),
    amount: Number((rate * seconds).toFixed(9)),
    detail: seconds + ' 秒 × US$' + rate + '/秒',
    english: seconds + 's × US$' + rate + '/s',
  }
}

/** @param {import('../src/model').Run[]} runs */
export function channelCosts(runs) {
  /** @type {Map<string, {protocol:string, model:string, teamId?:string, teamName?:string, jobs:number, complete:number, quoted:number,
   * pending:number, credits:number, preDeducted:number, returned:number, cny:number, usd:number}>} */
  const groups = new Map()
  for (const run of runs) {
    // Imports have no local submission receipt. Don't count drafts/waiting
    // jobs, rejected preflights or manual duplicate copies of existing media.
    if (
      !run.endpoint ||
      run.sourceOnly ||
      (!run.videoId && !run.remoteComplete && run.status !== 'completed')
    )
      continue
    const protocol = run.protocol || 'h3'
    const model = run.model || ''
    const space = protocol === 'xyq' ? run.teamId : undefined
    const group = JSON.stringify([protocol, model, space])
    if (!groups.has(group)) {
      groups.set(group, {
        protocol,
        model,
        ...(space && { teamId: space, teamName: run.teamName }),
        jobs: 0,
        complete: 0,
        quoted: 0,
        pending: 0,
        credits: 0,
        preDeducted: 0,
        returned: 0,
        cny: 0,
        usd: 0,
      })
    }
    const row = groups.get(group)
    row.jobs++
    const delivered = run.status === 'completed' || run.remoteComplete
    if (delivered) row.complete++
    if (protocol === 'xyq') {
      if (!run.credits?.settled) row.pending++
      if (run.credits) {
        row.credits += run.credits.deducted
        row.preDeducted += run.credits.preDeducted
        row.returned += run.credits.returned
      }
    } else if (delivered && run.estimatedCost) {
      const { amount, currency } = run.estimatedCost
      if (currency === 'CNY') row.cny += amount
      if (currency === 'USD') row.usd += amount
      row.quoted++
    }
  }
  return [...groups.values()]
}
