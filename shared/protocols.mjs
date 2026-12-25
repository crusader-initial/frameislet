import {
  parseHappyBase,
  validPublicVideo,
  resolutionsFor,
  providerFor,
  providerIds,
  providerPayload,
  providerProblem,
} from './providers.mjs'
import { check, fields, fileKey, ltxBackgroundEnabled } from './graph.mjs'
import { roleProblem, rolePrompt } from './videoRoles.mjs'
import { ltxWorkflow } from './ltxWorkflow.mjs'
import { limitsProblem, parseAdapter, protocolLimits, remapKeys } from './videoLimits.mjs'

// Protocol IDs are persisted with connections and jobs. Missing IDs in older data mean H3.
export const jsonImageLimit = 16 * 1024 ** 2
export const videoProtocols = {
  'ltx-msr': {
    name: 'LTX-2.5 · MSR V2',
    path: '/prompt',
    format: 'application/json',
    fallback: 'LTX-2.5 · MSR V2',
    badge: ['多图 · 双音色', 'MSR · 2 voices'],
    placeholder: 'http://127.0.0.1:18188',
    help: [
      '填写自部署 ComfyUI 根地址。需安装 Licon MSR V2 节点和配套权重。使用 SSH 转发时请保持隧道连接。',
      'Enter the root URL of ComfyUI with Licon MSR V2 and its weights. Keep the SSH tunnel open if using port forwarding.',
    ],
    validate(input, assets) {
      const refs = input.files.map((f) => assets.find((a) => a.id === f.id))
      if (refs.some((a) => a.kind === 'video')) return 'LTX MSR 不支持视频参考，请改用图片或切换模型'
      const images = refs.filter((a) => a.kind === 'image')
      const audio = refs.filter((a) => a.kind === 'audio')
      if (!images.length || images.length > 5) return 'LTX MSR 需要 1 到 5 张参考图'
      if (audio.length > 2) return 'LTX MSR 最多支持 2 段参考音'
      if (audio.length > images.length - Number(ltxBackgroundEnabled(images.length, input.ltxBackground)))
        return '每段参考音都需要对应一张主体图，背景图不能绑定声音'
      if (images.some((a) => !['image/png', 'image/jpeg', 'image/webp'].includes(a.mime)))
        return '参考图请使用 PNG、JPEG 或 WebP'
      if (audio.some((a) => !['audio/wav', 'audio/mpeg'].includes(a.mime))) return '参考音频请使用 WAV 或 MP3'
      return ''
    },
    preview(input, _model, refs, missing) {
      const names = (kind) =>
        refs
          .filter((r) => r.kind === kind)
          .map(
            (r) => '<' + r.label + ' · ' + (r.asset?.name || missing).replace(/[\\/:\x00-\x1f]/g, '_') + '>',
          )
      try {
        return JSON.stringify({ prompt: ltxWorkflow(input, names('image'), names('audio')) }, null, 2)
      } catch (e) {
        return e.message
      }
    },
  },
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
      return JSON.stringify(
        providerPayload(
          id,
          input,
          model || vendor.model,
          labels,
          refs.map((r) => r.asset?.kind || r.kind),
        ),
        null,
        2,
      )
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
/** @returns {ReturnType<typeof protocolLimits> & {resolutions?: string[], temporaryVideo?: boolean, modes?:string[]}} */
export function videoLimits(protocol = 'h3', model = '', base = '') {
  if (protocol === 'ltx-msr')
    return {
      ...protocolLimits('h3', { maxImages: 5, maxVideos: 0, maxAudio: 2, maxReferences: 7 }),
      resolutions: resolutionsFor(protocol),
    }
  const vendor = providerFor(protocol)
  if (vendor)
    return {
      ...(protocol === 'happywan' && {
        temporaryVideo: ['cn-beijing', 'ap-southeast-1'].includes(parseHappyBase(base)?.region),
      }),
      ...(vendor.referenceVideos && { resolutions: resolutionsFor(protocol, model) }),
      ...protocolLimits('h3', {
        durations: vendor.seconds,
        ...(vendor.ratios ? { ratios: vendor.ratios } : {}),
        maxImages: vendor.maxImages,
        maxVideos: vendor.referenceVideos || 0,
        maxAudio: vendor.referenceAudio || vendor.maxAudio || 0,
        maxReferences: vendor.referenceVideos ? 12 : vendor.maxImages + (vendor.maxAudio || 0),
        maxPrompt: vendor.maxPrompt,
      }),
    }
  const descriptor = videoDescriptor(protocol)
  const plugin = descriptor.plugin
  return protocolLimits(
    plugin?.codec || (Object.hasOwn(videoProtocols, protocol) ? protocol : 'h3'),
    plugin?.limits,
  )
}
/** @param {import('../src/model').Input} input @param {import('../src/model').Asset[]} assets @param {string} [protocol] @param {ReturnType<typeof videoLimits>} [limits] */
export function videoProblem(input, assets, protocol = 'h3', limits) {
  if (
    protocol === 'happywan' &&
    limits?.temporaryVideo === false &&
    input.files.some((f) => {
      const a = assets.find((a) => a.id === f.id)
      return a?.kind === 'video' && !validPublicVideo(a.happywanVideo)
    })
  )
    return '该地域不支持临时上传，请在「上下文」绑定公开 HTTPS 视频地址，或选择北京、新加坡业务空间。'
  const issue = check(input, assets, providerFor(protocol)?.text, protocol)
  if (issue) return issue
  limits ??= videoLimits(protocol)
  if (input.resolution && limits.resolutions && !limits.resolutions.includes(input.resolution))
    return '当前模型不支持 ' + input.resolution + '，请在生成参数中选择 ' + limits.resolutions.join(' / ')
  return Object.hasOwn(videoProtocols, protocol)
    ? roleProblem(input, assets, protocol, limits) ||
        videoProtocols[protocol].validate(input, assets) ||
        limitsProblem({ ...input, prompt: rolePrompt(input) }, assets, limits)
    : '未识别的视频协议'
}
export function videoDescriptor(protocol = 'h3') {
  return Object.hasOwn(videoProtocols, protocol)
    ? videoProtocols[protocol]
    : { ...videoProtocols.h3, name: protocol }
}
export function gatewayPayload(input, model, references) {
  return {
    ...(model ? { model } : {}),
    prompt: rolePrompt(input),
    aspect_ratio: input.ratio,
    duration: input.duration,
    fps: 24,
    short_edge: 768,
    steps: input.steps,
    seed: input.seed,
    references,
  }
}
