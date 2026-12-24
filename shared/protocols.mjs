import { providerFor, providerIds, providerPayload, providerProblem } from './providers.mjs'
import { check, fields, fileKey } from './graph.mjs'
import { limitsProblem, parseAdapter, protocolLimits, remapKeys } from './videoLimits.mjs'

// Protocol IDs are persisted with connections and jobs. Missing IDs in older data mean H3.
export const jsonImageLimit = 16 * 1024 ** 2
export const videoProtocols = {
  h3: {
    name: 'H3 · Ref2VA',
    path: '/v1/videos',
    format: 'multipart/form-data',
    validate: () => '',
    fallback: 'MiniMax-H3',
    badge: ['全参考', 'Ref2VA'],
    placeholder: 'http://127.0.0.1:18802',
    help: [
      '兼容 H3 · Ref2VA 的根地址，可含网关前缀。自动追加 /v1/videos。',
      'H3 · Ref2VA base URL, including any gateway prefix. /v1/videos is added automatically.',
    ],
    preview(input, model, refs, missing) {
      const key = fileKey(refs)
      const body = { ...fields(input), ...(model ? { model } : {}) }
      return refs
        .map((r) => key + ' = ' + (r.asset?.name || missing))
        .concat(Object.entries(body).map(([k, v]) => k + ' = ' + v))
        .join('\n')
    },
  },
  'frameislet-json': {
    name: 'FrameIslet JSON',
    path: '/video/jobs',
    format: 'application/json',
    fallback: 'FrameIslet JSON',
    badge: ['JSON', 'JSON'],
    placeholder: 'http://127.0.0.1:4389',
    help: [
      '需使用项目定义的 /video/jobs 接口。仅支持 1–4 张 PNG、JPEG 或 WebP，共 16 MiB 以内。',
      'Requires the project’s /video/jobs gateway. Use 1–4 PNG, JPEG or WebP images up to 16 MiB total.',
    ],
    preview(input, model, refs, missing) {
      const references = refs.map(({ label, asset }) => ({
        label,
        mime: asset?.mime,
        b64_json: '<' + (asset?.name || missing) + '>',
      }))
      return JSON.stringify(gatewayPayload(input, model, references), null, 2)
    },
    validate(input, assets) {
      const refs = input.files.map((f) => assets.find((a) => a.id === f.id))
      if (
        refs.length > 4 ||
        refs.some((a) => a.kind !== 'image' || !['image/png', 'image/jpeg', 'image/webp'].includes(a.mime))
      )
        return 'FrameIslet JSON 仅支持 1 到 4 张 PNG、JPEG 或 WebP 图片'
      return refs.reduce((sum, a) => sum + a.size, 0) > jsonImageLimit
        ? 'FrameIslet JSON 参考图总大小不能超过 16 MiB'
        : ''
    },
  },
}
for (const id of providerIds) {
  const vendor = providerFor(id)
  videoProtocols[id] = {
    name: vendor.name,
    path: vendor.path,
    format: 'application/json',
    fallback: vendor.model,
    badge: [vendor.name, vendor.name],
    placeholder: vendor.base,
    help: [vendor.help, vendor.english],
    validate: (input, assets) => providerProblem(id, input, assets),
    preview(input, model, refs, missing) {
      const labels = refs.map((r) => '<' + (r.asset?.name || missing) + '>')
      return JSON.stringify(providerPayload(id, input, model || vendor.model, labels), null, 2)
    },
  }
}
/** @param {unknown[]} [adapters] */
export function configureAdapters(adapters = []) {
  if (!Array.isArray(adapters) || adapters.length > 32) throw Error('最多安装 32 个本地视频适配器')
  const additions = new Map()
  for (const raw of adapters) {
    const plugin = parseAdapter(raw)
    if (additions.has(plugin.id)) throw Error('适配器 ID 重复')
    const base = videoProtocols[plugin.codec]
    additions.set(plugin.id, {
      ...base,
      name: '[Local] ' + plugin.name,
      path: plugin.path,
      plugin,
      fallback: plugin.name,
      badge: ['本地插件', 'Local'],
      help: [plugin.name + ' · ' + plugin.path, plugin.name + ' · ' + plugin.path],
      preview(input, model, refs, missing) {
        const source = base.preview(input, model, refs, missing)
        if (plugin.codec === 'frameislet-json')
          return JSON.stringify(remapKeys(JSON.parse(source), plugin.request), null, 2)
        const names = refs.map((r) => fileKey(refs) + ' = ' + (r.asset?.name || missing))
        const params = Object.entries({ ...fields(input), ...(model ? { model } : {}) }).map(
          ([key, value]) => key + ' = ' + value,
        )
        return [...names, ...params]
          .map((line) => line.replace(/^[a-z_]+(?= = )/, (key) => plugin.request[key] || key))
          .join('\n')
      },
    })
  }
  for (const key of Object.keys(videoProtocols)) if (key.startsWith('local-')) delete videoProtocols[key]
  for (const [key, value] of additions) videoProtocols[key] = value
}
export function videoLimits(protocol = 'h3') {
  const vendor = providerFor(protocol)
  if (vendor)
    return protocolLimits('h3', {
      durations: vendor.seconds,
      maxImages: vendor.maxImages,
      maxVideos: 0,
      maxAudio: 0,
      maxReferences: vendor.maxImages,
      maxPrompt: vendor.maxPrompt,
    })
  const descriptor = videoDescriptor(protocol)
  const plugin = descriptor.plugin
  return protocolLimits(
    plugin?.codec || (Object.hasOwn(videoProtocols, protocol) ? protocol : 'h3'),
    plugin?.limits,
  )
}
/** @param {import('../src/model').Input} input @param {import('../src/model').Asset[]} assets @param {string} [protocol] @param {ReturnType<typeof videoLimits>} [limits] */
export function videoProblem(input, assets, protocol = 'h3', limits) {
  return (
    check(input, assets, providerFor(protocol)?.text) ||
    (Object.hasOwn(videoProtocols, protocol)
      ? videoProtocols[protocol].validate(input, assets) ||
        limitsProblem(input, assets, limits || videoLimits(protocol))
      : '未识别的视频协议')
  )
}
export function videoDescriptor(protocol = 'h3') {
  return Object.hasOwn(videoProtocols, protocol)
    ? videoProtocols[protocol]
    : { ...videoProtocols.h3, name: protocol }
}
export function gatewayPayload(input, model, references) {
  return {
    ...(model ? { model } : {}),
    prompt: input.prompt,
    aspect_ratio: input.ratio,
    duration: input.duration,
    fps: 24,
    short_edge: 768,
    steps: input.steps,
    seed: input.seed,
    references,
  }
}
