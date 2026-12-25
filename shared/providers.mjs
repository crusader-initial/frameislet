import { rolePrompt } from './videoRoles.mjs'

// Built-in providers are deliberately separate from user-defined gateway
// manifests. A preset fixes where its API key and references may be sent.
// Retain the draft duration when a soundtrack determines the actual length.
const draftDurations = Array.from({ length: 12 }, (_, i) => 4 + i)
function talkingAvatar(longcat, multi) {
  const slug = longcat ? 'longcat-avatar-1.6' : 'infinitetalk-fast'
  const model = 'wavespeed-ai/' + slug + (multi ? '/multi' : '')
  const help = multi
    ? '一张双人合照和两段音频。音频 1 驱动左侧，音频 2 驱动右侧，先左后右。'
    : '一张单人图和一段音频，时长跟随音频，画幅跟随图片。'
  const english = multi
    ? 'One photo of two people. Audio 1 drives the left speaker, then audio 2 drives the right speaker.'
    : 'One portrait and one audio clip. Uses the audio length and image aspect ratio.'
  return {
    family: 'wavespeed',
    usdPerSecond: longcat ? 0.04 : 0.015,
    name: (longcat ? 'LongCat Avatar 1.6' : 'InfiniteTalk Fast') + (multi ? ' Multi' : ''),
    service: 'WaveSpeed',
    keyUrl: 'https://wavespeed.ai/accesskey',
    base: 'https://api.wavespeed.ai',
    model,
    models: [model],
    path: '/api/v3/' + model,
    guide: 'https://wavespeed.ai/docs/docs-api/' + model,
    seed: true,
    text: false,
    resolution: longcat ? '480p' : 'Auto',
    maxImages: 1,
    maxAudio: multi ? 2 : 1,
    maxPrompt: 2000,
    seconds: draftDurations,
    help: (longcat ? '480p · ' : '') + help + '支持 WAV / MP3，每段至少 2 秒，合计最多 15 秒。',
    english: (longcat ? '480p · ' : '') + english + ' WAV / MP3, at least 2 s each and up to 15 s total.',
  }
}
const ltxResolutions = { '16:9': '1280x720', '9:16': '720x1280', '1:1': '720x720' }
function ltxFast(audio) {
  const task = audio ? 'audio-to-video' : 'image-to-video'
  const model = 'ltx-2-5-fast'
  return {
    family: 'ltx',
    usdPerSecond: 0.09,
    name: 'LTX-2.5 Fast ' + (audio ? 'A2V' : 'I2V'),
    service: 'Lightricks',
    keyUrl: 'https://console.ltx.io/',
    base: 'https://api.ltx.io',
    model,
    models: [model],
    path: '/v2/' + task,
    guide: 'https://docs.ltx.io/api-documentation/api-reference/async-video-generation/submit-' + task + '/',
    seed: false,
    text: false,
    resolution: '720p',
    ratios: Object.keys(ltxResolutions),
    maxImages: 2,
    maxAudio: audio ? 1 : 0,
    maxPrompt: 5000,
    seconds: audio ? draftDurations : [6, 8, 10, 12, 14],
    help:
      '720p · 24 fps。首帧必选，第二张图用作尾帧。' +
      (audio ? '连接一段 2–15 秒的 WAV / MP3，按音频时长生成。' : '可选 6、8、10、12、14 秒，自动生成声音。'),
    english:
      '720p · 24 fps. First frame and optional last frame. ' +
      (audio ? 'One 2–15 s WAV / MP3 sets the length.' : '6, 8, 10, 12 or 14 s with generated audio.'),
  }
}

export const happyRegions = [
  'cn-beijing',
  'cn-hongkong',
  'ap-southeast-1',
  'ap-northeast-1',
  'eu-central-1',
  'us-east-1',
]
export function happyBase(workspace, region) {
  return typeof workspace === 'string' &&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(workspace) &&
    happyRegions.includes(region)
    ? 'https://' + workspace + '.' + region + '.maas.aliyuncs.com'
    : ''
}
export function parseHappyBase(base) {
  if (!base || typeof base !== 'string') return
  const [workspace, region] = base.slice(8).split('.')
  if (happyBase(workspace, region) === base) return { workspace, region }
}
// The personal space is "0". Keep team IDs as canonical decimal strings
// throughout the app, including IDs outside JavaScript's safe integer range.
export function validXyqTeamId(id) {
  return typeof id === 'string' && /^(0|[1-9]\d{0,18})$/.test(id) && BigInt(id) <= 9223372036854775807n
}
// This is an identifier handed to Ark. FrameIslet never fetches this URL.
// Exclude credentials, signed query strings and non-public address literals.
export function validSeedanceVideo(value) {
  if (typeof value !== 'string' || value.length > 1024) return false
  if (/^asset:\/\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)) return true
  return validPublicVideo(value)
}
export function validPublicVideo(value) {
  if (typeof value !== 'string' || value.length > 1024) return false
  if (!/^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,63}\/[^?#\\\s\x00-\x1f\x7f]+$/i.test(value)) return false
  try {
    const url = new URL(value)
    return !/\.(?:local|localhost|internal|lan|home|onion)$/.test(url.hostname) && url.pathname !== '/'
  } catch {
    return false
  }
}
export function resolutionsFor(protocol, model = '') {
  if (protocol === 'ltx-msr') return ['480p', '960p']
  if (protocol === 'xyq')
    return !model || model === 'seedance2.0_vision' || model === 'Seedance_2.5' ? ['720p', '1080p'] : ['720p']
  if (protocol === 'seedance' && /-(fast|mini)-/.test(model)) return ['480p', '720p']
  return protocol === 'happywan' || protocol === 'seedance' ? ['480p', '720p', '1080p'] : []
}
export function videoResolution(protocol, input) {
  if (protocol === 'ltx-msr') return input?.resolution === '960p' ? '960p' : '480p'
  return (resolutionsFor(protocol).length && input?.resolution) || providerFor(protocol)?.resolution
}

const vendors = {
  xyq: {
    name: 'Seedance · 小云雀积分',
    service: '小云雀',
    keyUrl: 'https://www.xiaoyunque.com/cli',
    base: 'https://xyq.jianying.com',
    path: '/api/biz/v1/skill/submit_run',
    model: 'seedance2.0_vision',
    models: [
      'seedance2.0_vision',
      'seedance2.0_fast_vision',
      'Seedance_2.0_mini',
      'Seedance_2.0_mini_lite',
      'Seedance_2.5',
    ],
    seed: true,
    text: true,
    resolution: '720p',
    seconds: draftDurations,
    maxImages: 9,
    referenceVideos: 3,
    referenceAudio: 3,
    maxPrompt: 2000,
    help: '4–15 秒。可用纯文本，或上传本地图片、视频和音频作参考。使用所选小云雀空间的积分，模型权限以该空间为准。',
    english:
      '4–15 s. Use text alone or upload local images, videos and audio as references. Models and credits depend on the selected Xiaoyunque space.',
    guide: 'https://github.com/Pippit-dev/cli/blob/main/skills/xyq-nest-skill/commands/generate-video.md',
  },
  happywan: {
    name: 'HappyWan',
    service: '阿里云百炼',
    keyUrl: 'https://bailian.console.aliyun.com/',
    base: '',
    path: '/api/v1/services/aigc/video-generation/video-synthesis',
    models: ['happywan', 'happywan-prime', 'happywan-prime-us'],
    model: 'happywan',
    seed: false,
    text: true,
    resolution: '720p',
    seconds: draftDurations,
    maxImages: 9,
    referenceVideos: 3,
    referenceAudio: 3,
    maxPrompt: 25000,
    help: '4–15 秒。可用纯文本，单图作首帧，混合素材作参考。北京、新加坡可临时上传视频，其他地域请绑定公开链接。',
    english:
      '4–15 s. Text, a single first frame or mixed references. Temporary video uploads in Beijing and Singapore only. Use public links elsewhere.',
    guide: 'https://help.aliyun.com/zh/model-studio/happywan-video-generation-api-reference',
  },
  seedance: {
    name: 'Seedance 2.0',
    service: '火山方舟',
    keyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    referenceVideos: 3,
    referenceAudio: 3,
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
    help: '4–15 秒。单图作首帧，混合素材作参考。视频需在上下文绑定方舟素材 ID 或公开链接。请勿上传真人人脸。',
    english:
      '4–15 s. A single first frame or mixed references. Link videos to Ark assets or public URLs in Context. Avoid real faces.',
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
  'wavespeed-infinitetalk': talkingAvatar(false, false),
  'wavespeed-infinitetalk-multi': talkingAvatar(false, true),
  'wavespeed-longcat': talkingAvatar(true, false),
  'wavespeed-longcat-multi': talkingAvatar(true, true),
  'ltx-fast-audio': ltxFast(true),
  'ltx-fast': ltxFast(false),
}
export const providerIds = Object.keys(vendors)
export function providerFor(protocol) {
  return typeof protocol === 'string' && Object.hasOwn(vendors, protocol) ? vendors[protocol] : undefined
}
export function validateProviderConfig({ protocol, base, model, key }) {
  const vendor = providerFor(protocol)
  if (!vendor) return ''
  if (protocol === 'happywan') {
    const config = parseHappyBase(base)
    if (!config) return '请使用百炼业务空间专属 HTTPS 地址，检查业务空间 ID 和地域'
    if (model === 'happywan-prime-us' && config.region !== 'us-east-1')
      return 'happywan-prime-us 仅支持美国（弗吉尼亚）地域'
  } else if (base !== vendor.base) return vendor.name + ' 仅支持官方地址 ' + vendor.base
  if (!vendor.models.includes(model)) return '请从列表中选择受支持的 ' + vendor.name + ' 模型'
  if (typeof key !== 'string' || !key || key.length > 4096 || /[^\x21-\x7e]/.test(key))
    return '请填写有效的 API Key，不含 Bearer、空格或换行'
  return ''
}
function audioLengths(protocol, input, assets) {
  const count = providerFor(protocol)?.maxAudio
  if (!count || !input?.files || !Array.isArray(assets)) return
  const tracks = input.files.map((f) => assets.find((a) => a.id === f.id)).filter((a) => a?.kind === 'audio')
  if (tracks.length !== count || tracks.some((a) => !Number.isFinite(a.duration) || a.duration <= 0)) return
  return tracks.map((a) => a.duration)
}
/** Sum both speakers in the preset's sequential playback order. */
export function audioSeconds(protocol, input, assets) {
  // Video-edit requests use the source clip's timing, like audio-driven requests.
  if (protocol === 'happywan' && input?.videoMode === 'edit') {
    const source = input.files?.map((f) => assets.find((a) => a.id === f.id)).find((a) => a?.kind === 'video')
    if (source?.duration > 0) return source.duration
  }
  const tracks = audioLengths(protocol, input, assets)
  if (tracks) return Math.round(tracks.reduce((n, s) => n + s, 0) * 100) / 100
}
// WaveSpeed rounds each speaker up individually before applying the minimum.
export function billableSeconds(protocol, input, assets) {
  const tracks = audioLengths(protocol, input, assets)
  if (tracks && providerFor(protocol)?.family === 'wavespeed')
    return Math.max(
      3,
      tracks.reduce((n, s) => n + Math.ceil(s), 0),
    )
  return audioSeconds(protocol, input, assets) ?? input.duration
}
export function providerProblem(protocol, input, assets) {
  const vendor = providerFor(protocol)
  const refs = input.files.map((f) => assets.find((a) => a.id === f.id))
  if (vendor.referenceVideos) {
    for (const a of refs) {
      if (!a) return '缺少参考素材'
      if (a.kind === 'image' && !['image/png', 'image/jpeg', 'image/webp'].includes(a.mime))
        return '参考图请使用 PNG、JPEG 或 WebP'
      if (
        protocol === 'happywan' &&
        a.kind === 'image' &&
        a.width &&
        a.height &&
        (Math.min(a.width, a.height) < 240 ||
          Math.max(a.width, a.height) > 8000 ||
          Math.max(a.width / a.height, a.height / a.width) > 8)
      )
        return 'HappyWan 参考图宽高须各在 240 到 8000 像素之间，长宽比不超过 8:1'
      if (a.kind === 'audio' && a.size > 15000000) return '单段参考音频不得超过 15 MB'
      if (a.kind === 'audio' && !['audio/wav', 'audio/mpeg'].includes(a.mime))
        return '参考音频请使用 WAV 或 MP3'
      if (a.kind === 'video') {
        if (!['video/mp4', 'video/quicktime'].includes(a.mime)) return '参考视频请使用 MP4 或 MOV'
        if (
          protocol === 'seedance' &&
          a.width &&
          a.height &&
          (a.width * a.height < 407696 || a.width * a.height > 8295044)
        )
          return (
            'Seedance 不支持参考视频的尺寸 ' +
            a.width +
            ' × ' +
            a.height +
            '。请换用 1280 × 720 或 720 × 1280 等尺寸，再绑定对应视频。'
          )
        if (protocol === 'seedance' && !validSeedanceVideo(a.seedanceVideo))
          return '请在「上下文」为参考视频绑定方舟素材 ID 或公开 HTTPS 地址。新生成的上游视频需先完成绑定。'
        if (
          protocol === 'happywan' &&
          a.width &&
          a.height &&
          (Math.min(a.width, a.height) < 240 ||
            Math.max(a.width, a.height) > 4096 ||
            Math.max(a.width / a.height, a.height / a.width) > 8)
        )
          return 'HappyWan 参考视频宽高须各在 240 到 4096 像素之间，长宽比不超过 8:1'
      }
    }
  } else if (vendor.family === 'wavespeed' || vendor.family === 'ltx') {
    const images = refs.filter((a) => a?.kind === 'image')
    const tracks = refs.filter((a) => a?.kind === 'audio')
    if (
      !images.length ||
      images.length > vendor.maxImages ||
      tracks.length !== vendor.maxAudio ||
      refs.length !== images.length + tracks.length
    )
      return vendor.name + ' · ' + vendor.help
    if (images.some((a) => !['image/png', 'image/jpeg', 'image/webp'].includes(a.mime)))
      return '参考图请使用 PNG、JPEG 或 WebP'
    if (tracks.some((a) => !['audio/wav', 'audio/mpeg'].includes(a.mime))) return '参考音频请使用 WAV 或 MP3'
    // LTX's inline limit applies after base64 expansion. Two 7 MB images
    // plus one 15 MB soundtrack leave room for the prompt in a 32 MB body.
    if (
      vendor.family === 'ltx' &&
      refs.some(
        (a) => Math.ceil(a.size / 3) * 4 + a.mime.length + 13 > (a.kind === 'audio' ? 15000000 : 7000000),
      )
    )
      return 'LTX 内嵌素材过大，请将每张图压缩至 5 MB 以内，每段音频压缩至 11 MB 以内'
  } else if (
    refs.length > vendor.maxImages ||
    refs.some((a) => a?.kind !== 'image' || !['image/png', 'image/jpeg', 'image/webp'].includes(a.mime))
  )
    return vendor.name + ' 仅支持最多 ' + vendor.maxImages + ' 张 PNG、JPEG 或 WebP 图片参考。' + vendor.help
  if (refs.some((a) => a.size >= 20 * 1024 ** 2) || refs.reduce((n, a) => n + a.size, 0) > 32 * 1024 ** 2)
    return '云端参考素材每份须小于 20 MiB，合计不超过 32 MiB'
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
    return 'Seedance 图片或视频宽高须各在 300 到 6000 像素之间，宽高比须在 2:5 到 5:2 之间'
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
// Match the public Pippit CLI's video-part payload. The server replaces
// preview labels with asset IDs returned by uploads in the chosen space.
export function xyqParameters(input, model) {
  return {
    model,
    prompt: rolePrompt(input).trim(),
    seed: input.seed,
    ratio: input.ratio,
    duration_sec: input.duration,
    resolution: videoResolution('xyq', input),
    ...(model === 'Seedance_2.5' && { task_type: 'reference' }),
  }
}
export function xyqPayload(input, model, assetIds, kinds) {
  const params = xyqParameters(input, model)
  for (const [index, id] of assetIds.entries()) {
    const kind = kinds[index]
    if (!['image', 'audio', 'video'].includes(kind)) throw Error('小云雀参考素材类型无效')
    const group = (params[kind + 's'] ??= [])
    group.push({ pippit_asset_id: id })
  }
  return {
    agent_name: 'pippit_video_part_agent',
    call_source: 'pippit_cli',
    platform: 'frameislet',
    message: params.prompt,
    video_part_tool_param: params,
  }
}

// The UI passes placeholders in place of base64. Only server-side media
// validation and preparation may turn file IDs into actual media bytes.
export function providerPayload(protocol, input, model, urls, kinds = []) {
  const vendor = providerFor(protocol)
  const { duration, ratio, seed } = input
  const prompt = rolePrompt(input)
  const ordered = (values, second) =>
    values
      .filter((_, i) => input.files?.[i]?.role !== second)
      .concat(values.filter((_, i) => input.files?.[i]?.role === second))
  if (vendor.family === 'wavespeed' || vendor.family === 'ltx') {
    const isAudio = (i) => (kinds[i] ? kinds[i] === 'audio' : input.files?.[i]?.label?.startsWith('音频'))
    const indexes = urls.map((_, i) => i)
    const images = ordered(indexes, 'last')
      .filter((i) => !isAudio(i))
      .map((i) => urls[i])
    const tracks = ordered(indexes, 'right')
      .filter((i) => isAudio(i))
      .map((i) => urls[i])
    if (vendor.family === 'wavespeed')
      return {
        image: images[0],
        ...(vendor.maxAudio === 2
          ? { left_audio: tracks[0], right_audio: tracks[1], order: 'left_right' }
          : { audio: tracks[0] }),
        prompt,
        seed,
        ...(vendor.resolution === '480p' ? { resolution: vendor.resolution } : {}),
      }
    return {
      model,
      prompt,
      image_uri: images[0],
      ...(images[1] ? { last_frame_uri: images[1] } : {}),
      resolution: ltxResolutions[ratio],
      fps: 24,
      ...(vendor.maxAudio ? { audio_uri: tracks[0] } : { duration, generate_audio: true }),
    }
  }
  const common = { model, duration, resolution: videoResolution(protocol, input) }
  const media = urls.map((url, i) => {
    const label = input.files?.[i]?.label || ''
    const kind =
      kinds[i] || (label.startsWith('视频') ? 'video' : label.startsWith('音频') ? 'audio' : 'image')
    const firstOnly = urls.length === 1 && kind === 'image' && input.videoMode !== 'reference'
    const frames = input.videoMode === 'frames'
    const last = input.files?.[i]?.role === 'last' || (!input.files?.[i]?.role && i === 1)
    const role = frames
      ? last
        ? 'last_frame'
        : 'first_frame'
      : firstOnly
        ? 'first_frame'
        : 'reference_' + kind
    return { url, kind, role }
  })
  if (protocol === 'xyq')
    return xyqPayload(
      input,
      model,
      urls,
      media.map(({ kind }) => kind),
    )
  const sound = media.some(({ kind }) => kind === 'audio')
  if (input.videoMode === 'frames' && media[0]?.role === 'last_frame') media.reverse()
  if (protocol === 'happywan') {
    const task = ['edit', 'extend'].includes(input.videoMode)
      ? input.videoMode
      : media.some((m) => m.role.startsWith('reference_'))
        ? 'reference'
        : 'auto'
    return {
      model,
      input: { prompt, ...(media.length && { media: media.map(({ url, role }) => ({ type: role, url })) }) },
      parameters: {
        reference_task_type: task,
        resolution: common.resolution.toUpperCase(),
        ratio: task === 'edit' || task === 'extend' || (task === 'auto' && media.length) ? 'adaptive' : ratio,
        duration: task === 'edit' ? -1 : duration,
        audio: sound,
      },
    }
  }
  if (protocol === 'seedance')
    return {
      ...common,
      ratio,
      seed,
      generate_audio: sound,
      content: [
        { type: 'text', text: prompt },
        ...media.map(({ kind, role, url }) => ({
          type: kind + '_url',
          [kind + '_url']: { url },
          role,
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
        ? { images: ordered(urls, 'last').map((url, i) => ({ url, role: i ? 'last_frame' : 'first_frame' })) }
        : {}),
    }
  throw Error('未识别的视频服务')
}

// A saved draft may contain local parameters that the selected API ignores.
export function usesVideoField(protocol, field) {
  if (protocol === 'ltx-msr') return field !== 'steps'
  const provider = providerFor(protocol)
  if (field === 'resolution') return !!resolutionsFor(protocol).length
  if (!provider) return true
  if (field === 'steps') return false
  if (field === 'seed') return provider.seed
  if (field === 'ratio') return protocol !== 'hailuo' && provider.family !== 'wavespeed'
  if (field === 'duration') return !provider.maxAudio
  return true
}
