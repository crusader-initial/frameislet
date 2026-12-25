import { ratios } from './graph.mjs'

const range = Array.from({ length: 12 }, (_, i) => i + 4)
const defaults = {
  ratios,
  durations: range,
  minSteps: 2,
  maxSteps: Number.MAX_SAFE_INTEGER,
  maxImages: 9,
  maxVideos: 3,
  maxAudio: 3,
  maxReferences: 12,
  maxPrompt: Number.MAX_SAFE_INTEGER,
}
const builtin = {
  h3: defaults,
  'frameislet-json': { ...defaults, maxImages: 4, maxVideos: 0, maxAudio: 0, maxReferences: 4 },
}
const names = ['model', 'prompt', 'aspect_ratio', 'seed', 'fps', 'short_edge']
const requestFields = {
  h3: [...names, 'num_inference_steps', 'input_reference', 'input_references', 'flow_shift', 'extra_params'],
  'frameislet-json': [...names, 'steps', 'duration', 'references'],
}
function object(value, allowed) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    throw Error('配置含未知字段或格式错误')
}
export function restrict(base, patch) {
  object(patch, Object.keys(base))
  const next = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (Array.isArray(base[key])) {
      if (
        !Array.isArray(value) ||
        !value.length ||
        value.length > base[key].length ||
        value.some((r) => !base[key].includes(r)) ||
        new Set(value).size !== value.length
      )
        throw Error(key + ' 超出当前协议支持的选项')
      next[key] = base[key].filter((r) => value.includes(r))
    } else {
      const min =
        key === 'minSteps' ? base.minSteps : ['maxVideos', 'maxAudio', 'maxImages'].includes(key) ? 0 : 1
      const max = key === 'minSteps' ? base.maxSteps : base[key]
      if (!Number.isSafeInteger(value) || value < min || value > max) throw Error(key + ' 超出有效范围')
      next[key] = value
    }
  }
  if (next.maxSteps < next.minSteps || (!next.maxImages && !next.maxVideos))
    throw Error('模型能力设置互相冲突')
  next.maxReferences = Math.min(next.maxReferences, next.maxImages + next.maxVideos + next.maxAudio)
  return next
}
/** @returns {typeof defaults} */
export function protocolLimits(codec, limits = {}) {
  if (!Object.hasOwn(builtin, codec)) throw Error('未知的适配器类型')
  return restrict(builtin[codec], limits)
}
export function discoverLimits(base, models, model) {
  // Select only a named or unambiguous model. Never adopt unrelated defaults.
  const candidates = model
    ? models.filter((m) => m?.id === model)
    : models.length === 1
      ? models
      : models.filter((m) => m?.default === true)
  const selected = candidates[0]
  if (
    candidates.length !== 1 ||
    typeof selected?.id !== 'string' ||
    !selected.id ||
    selected.id.trim() !== selected.id ||
    selected.frameislet === undefined
  )
    return undefined
  try {
    const advertised = restrict(defaults, selected.frameislet)
    const combined = { ...base }
    for (const key of Object.keys(defaults)) {
      combined[key] = Array.isArray(base[key])
        ? base[key].filter((x) => advertised[key].includes(x))
        : key === 'minSteps'
          ? Math.max(base[key], advertised[key])
          : Math.min(base[key], advertised[key])
    }
    return restrict(base, combined)
  } catch {
    throw Error('服务声明的模型能力无效或与协议冲突，请核对 /v1/models')
  }
}
function mapping(value, fields) {
  object(value, fields)
  const mapped = fields.map((k) => value[k] ?? k)
  if (
    Object.values(value).some(
      (v) =>
        typeof v !== 'string' ||
        !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(v) ||
        Object.hasOwn(Object.prototype, v) ||
        v === 'prototype',
    ) ||
    new Set(mapped).size !== mapped.length
  )
    throw Error('适配器字段名无效或重复')
  return { ...value }
}
// Local JSON declarations contain only scoped paths and field names.
// No script, external URL, header or credential is accepted.
export function parseAdapter(value) {
  object(value, ['id', 'name', 'codec', 'path', 'request', 'response', 'limits'])
  const { id, name, codec, path, limits = {}, request = {}, response = {} } = value
  if (typeof id !== 'string' || !/^local-[a-z0-9][a-z0-9-]{0,40}$/.test(id))
    throw Error('适配器 ID 应为 local- 开头的小写英文、数字或短横线')
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 42 ||
    /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)
  )
    throw Error('适配器名称无效')
  if (typeof path !== 'string' || path.length > 120 || !/^((\/[A-Za-z0-9_-]+)+)$/.test(path))
    throw Error('只允许站内路径，例如 /video/jobs')
  if (typeof codec !== 'string' || !Object.hasOwn(builtin, codec))
    throw Error('只支持 h3 或 frameislet-json 请求格式')
  protocolLimits(codec, limits)
  return {
    id,
    name: name.trim(),
    codec,
    path,
    request: mapping(request, requestFields[codec]),
    response: mapping(response, ['id', 'status', 'progress']),
    limits: { ...limits },
  }
}
export function remapKeys(body, request) {
  return Object.fromEntries(Object.entries(body).map(([key, value]) => [request[key] || key, value]))
}
export const sampleAdapter = {
  id: 'local-storyboard',
  name: 'Storyboard demo',
  codec: 'frameislet-json',
  path: '/storyboard/jobs',
  request: { prompt: 'description', references: 'images' },
  response: { id: 'task_id', status: 'state', progress: 'percent' },
  limits: { ratios: ['16:9', '9:16', '1:1'], durations: [4, 5, 8], maxImages: 2, maxSteps: 40 },
}
export function limitsProblem(input, assets, limits) {
  if (!limits.ratios.includes(input.ratio)) return '当前模型支持画幅 ' + limits.ratios.join('、')
  if (!limits.durations.includes(input.duration))
    return '当前模型支持时长 ' + limits.durations.join('、') + ' 秒'
  if (input.steps < limits.minSteps) return '当前模型至少需要 ' + limits.minSteps + ' 步'
  if (input.steps > limits.maxSteps) return '当前模型最多支持 ' + limits.maxSteps + ' 步'
  if (input.prompt.length > limits.maxPrompt) return '当前模型提示词最多 ' + limits.maxPrompt + ' 字'
  if (input.files.length > limits.maxReferences)
    return '当前模型最多支持 ' + limits.maxReferences + ' 份参考素材'
  const media = input.files.map((f) => assets.find((a) => a.id === f.id)?.kind)
  for (const [key, max, title] of [
    ['image', limits.maxImages, '张图片'],
    ['video', limits.maxVideos, '段视频'],
    ['audio', limits.maxAudio, '段音频'],
  ]) {
    if (media.filter((kind) => kind === key).length > max)
      return max ? '当前模型最多支持 ' + max + ' ' + title : '当前模型不支持' + title.slice(1) + '参考'
  }
  return ''
}
