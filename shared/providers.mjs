// Built-in providers are deliberately separate from user-defined gateway
// manifests. A preset fixes where its API key and references may be sent.
const vendors = {
  seedance: {
    name: 'Seedance 2.0',
    service: '火山方舟',
    base: 'https://ark.cn-beijing.volces.com',
    path: '/api/v3/contents/generations/tasks',
    models: [
      'doubao-seedance-2-0-260128',
      'doubao-seedance-2-0-fast-260128',
      'doubao-seedance-2-0-mini-260615',
    ],
    model: 'doubao-seedance-2-0-260128',
    seed: true,
    text: true,
    resolution: '720p',
    seconds: Array.from({ length: 12 }, (_, i) => 4 + i),
    maxImages: 9,
    maxPrompt: 2000,
    help: '4–15 秒 · 720p 无声。可用纯文本，单图作为首帧，多图作为参考图。请勿上传含真人人脸的素材。',
    english:
      '4–15 s · silent 720p. Text, one first frame or up to 9 reference images. Do not submit images of real faces.',
    guide: 'https://docs.volcengine.com/docs/ark/seedance-2-0?lang=zh',
  },
  hailuo: {
    name: '海螺 2.3',
    service: 'MiniMax',
    base: 'https://api.minimax.cn',
    path: '/v1/video_generation',
    models: ['MiniMax-Hailuo-2.3', 'MiniMax-Hailuo-2.3-Fast'],
    model: 'MiniMax-Hailuo-2.3',
    seed: false,
    text: false,
    resolution: '768P',
    seconds: [6, 10],
    maxImages: 1,
    maxPrompt: 2000,
    help: '6 或 10 秒 · 768P。连接一张首帧，短边大于 300 像素。画幅跟随首帧，不发送步数和种子。',
    english:
      '6 or 10 s · 768P. One first frame with short side over 300 px. Uses its aspect ratio. Steps and seed are omitted.',
    guide: 'https://platform.minimax.cn/docs/api-reference/video-generation-i2v',
  },
  siliconflow: {
    name: '硅基流动 · H3',
    service: 'SiliconFlow',
    base: 'https://api.siliconflow.cn',
    path: '/v1/video/submit',
    models: ['MiniMaxAI/MiniMax-H3'],
    model: 'MiniMaxAI/MiniMax-H3',
    seed: true,
    text: true,
    resolution: '768p',
    seconds: Array.from({ length: 11 }, (_, i) => 5 + i),
    maxImages: 2,
    maxPrompt: 2000,
    help: '5–15 秒 · 768p。可用纯文本，第一张图作为首帧，第二张作为尾帧。实际比例受参考图影响。本地图片兼容性待验证。',
    english:
      '5–15 s · 768p. Text or a first frame and optional last frame, in order. Images affect output aspect ratio. Inline image support is unverified.',
    guide: 'https://docs.siliconflow.cn/docs/userguide/capabilities/video',
  },
}
export const providerIds = Object.keys(vendors)
export function providerFor(protocol) {
  return typeof protocol === 'string' && Object.hasOwn(vendors, protocol) ? vendors[protocol] : undefined
}
export function validateProviderConfig({ protocol, base, model, key }) {
  const vendor = providerFor(protocol)
  if (!vendor) return ''
  if (base !== vendor.base) return vendor.name + ' 仅支持官方地址 ' + vendor.base
  if (!vendor.models.includes(model)) return '请从列表中选择受支持的 ' + vendor.name + ' 模型'
  if (typeof key !== 'string' || !key || key.length > 4096 || /[^\x21-\x7e]/.test(key))
    return '请填写有效的 API Key，不含 Bearer、空格或换行'
  return ''
}
export function providerProblem(protocol, input, assets) {
  const vendor = providerFor(protocol)
  const refs = input.files.map((f) => assets.find((a) => a.id === f.id))
  if (
    refs.length > vendor.maxImages ||
    refs.some((a) => a?.kind !== 'image' || !['image/png', 'image/jpeg', 'image/webp'].includes(a.mime))
  )
    return vendor.name + ' 仅支持最多 ' + vendor.maxImages + ' 张 PNG、JPEG 或 WebP 图片参考。' + vendor.help
  if (refs.some((a) => a.size >= 20 * 1024 ** 2) || refs.reduce((n, a) => n + a.size, 0) > 32 * 1024 ** 2)
    return '云端参考图每张须小于 20 MiB，合计不超过 32 MiB'
  if (vendor.seed && input.seed > 2147483647) return '云端种子须为 0 到 2147483647 之间的整数'
  if (
    protocol === 'seedance' &&
    refs.some(
      ({ width, height }) =>
        width &&
        height &&
        (Math.min(width, height) < 300 ||
          Math.max(width, height) > 6000 ||
          Math.max(width / height, height / width) > 2.5),
    )
  )
    return 'Seedance 参考图宽高须各在 300 到 6000 像素之间，宽高比须在 2:5 到 5:2 之间'
  if (protocol === 'hailuo') {
    const a = refs[0]
    if (!a) return '请连接一张首帧图片'
    if (
      a.width &&
      a.height &&
      (Math.min(a.width, a.height) <= 300 || Math.max(a.width / a.height, a.height / a.width) > 2.5)
    )
      return '海螺首帧短边须大于 300 像素，宽高比须在 2:5 到 5:2 之间'
  }
  return ''
}
// The UI passes placeholders in place of base64. Only server-side media
// validation and preparation may turn file IDs into actual image bytes.
export function providerPayload(protocol, input, model, urls) {
  const vendor = providerFor(protocol)
  const { prompt, duration, ratio, seed } = input
  const common = { model, duration, resolution: vendor.resolution }
  if (protocol === 'seedance')
    return {
      ...common,
      ratio,
      seed,
      generate_audio: false,
      content: [
        { type: 'text', text: prompt },
        ...urls.map((url) => ({
          type: 'image_url',
          image_url: { url },
          role: urls.length === 1 ? 'first_frame' : 'reference_image',
        })),
      ],
    }
  if (protocol === 'hailuo') return { ...common, prompt, first_frame_image: urls[0], prompt_optimizer: false }
  if (protocol === 'siliconflow')
    return {
      ...common,
      prompt,
      ratio,
      seed,
      ...(urls.length
        ? { images: urls.map((url, i) => ({ url, role: i ? 'last_frame' : 'first_frame' })) }
        : {}),
    }
  throw Error('未识别的视频服务')
}

// A saved draft may contain local parameters that the selected API ignores.
export function usesVideoField(protocol, field) {
  const provider = providerFor(protocol)
  if (!provider) return true
  if (field === 'steps') return false
  if (field === 'seed') return provider.seed
  if (field === 'ratio') return protocol !== 'hailuo'
  return true
}
