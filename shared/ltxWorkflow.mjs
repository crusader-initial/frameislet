// Licon MSR V2, based on the sample at liconstudio/ComfyUI-LTX2.5-MSR@03061c18.
// ComfyUI API graphs contain only executable nodes, with [node ID, output index] links.
export const ltxFiles = Object.freeze({
  unet: 'ltx-2.5-22b-distilled-transformer-bf16.safetensors',
  clip: 'gemma4-12b-with-proj-ltx-2.5-bf16.safetensors',
  videoVae: 'ltx-2.5-video-vae-bf16.safetensors',
  audioVae: 'ltx-2.5-audio-vae-bf16.safetensors',
  lora: 'LTX-2.5-Licon-MSR-V2.safetensors',
  upscaler: 'ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors',
})

const sizes = {
  '16:9': [832, 480],
  '9:16': [480, 832],
  '1:1': [480, 480],
  '4:3': [640, 480],
  '3:4': [480, 640],
}

/** @returns {[number, number]} */
export function ltxSize(ratio) {
  if (typeof ratio !== 'string' || !Object.hasOwn(sizes, ratio)) throw Error('请检查 LTX 画幅比例')
  return [...sizes[ratio]]
}

function uploaded(name) {
  return (
    typeof name === 'string' &&
    name.trim() &&
    !/[\\:\x00-\x1f\x7f]|\[(?:output|input|temp)\]$/i.test(name) &&
    name.split('/').every((part) => part && part !== '.' && part !== '..')
  )
}

const fps = 24
const baseSigmas = '1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0'
const refineSigmas = '0.85, 0.7250, 0.4219, 0.0'
const link = (id, slot = 0) => [String(id), slot]
const conditioning = (id) => ({ positive: link(id), negative: link(id, 1) })

/** Return the value of ComfyUI's /prompt body.prompt. Files are uploaded input paths. */
export function ltxWorkflow(input, images, audio = []) {
  const { prompt, ratio, duration, seed } = input
  const [width, height] = ltxSize(ratio)
  if (typeof prompt !== 'string' || !prompt.trim()) throw Error('请填写提示词或连接文本节点')
  if (!Number.isInteger(duration) || duration < 4 || duration > 15) throw Error('时长应为 4 到 15 秒的整数')
  if (!Number.isSafeInteger(seed) || seed < 0) throw Error('种子应为非负安全整数')
  if (!Array.isArray(images) || !images.length || images.length > 5) throw Error('LTX 需要 1 到 5 张参考图')
  const background = images.length === 5 || input.ltxBackground === true
  const subjects = images.length - Number(background)
  if (!subjects) throw Error('LTX 至少需要一张主体图，请在背景图前连接主体图')
  if (!Array.isArray(audio) || audio.length > 2 || audio.length > subjects)
    throw Error('LTX 最多支持两段参考音，请按顺序对应主体图 1 和 2，背景图不能配音')
  if (![...images, ...audio].every(uploaded)) throw Error('LTX 参考素材的上传文件名无效')

  // The distilled scheduler has fixed 8 + optional 3 steps. Other models' step
  // counts and resolution presets must not change the sampling schedule.
  const refine = input.resolution === '960p'
  const frames = duration * fps + 1
  const graph = {}
  function add(id, class_type, inputs) {
    graph[id] = { class_type, inputs }
    return link(id)
  }
  const unet = add(64, 'UNETLoader', { unet_name: ltxFiles.unet, weight_dtype: 'default' })
  const model = add(98, 'ComfyUILTX25MSRICLoRALoader', {
    model: unet,
    lora_name: ltxFiles.lora,
    strength_model: 1,
  })
  const clip = add(66, 'CLIPLoader', { clip_name: ltxFiles.clip, type: 'ltxv', device: 'default' })
  const vae = add(65, 'VAELoader', { vae_name: ltxFiles.videoVae })
  const audio_vae = add(67, 'VAELoader', { vae_name: ltxFiles.audioVae })
  const positive = add(69, 'CLIPTextEncode', { text: prompt, clip })
  const negative = add(6, 'CLIPTextEncode', {
    text: 'subtitles, watermark, worst quality, blurry, jittery, distorted, inconsistent appearance',
    clip,
  })
  const refs = {
    vae,
    msr_parameters: link(98, 1),
    strength: 1,
    reference_frames: '33',
    use_tiled_encode: false,
    tile_size: 256,
    tile_overlap: 64,
  }
  // Explicit slots are relative to the original graph order, even when
  // inputs alternate between images and audio or share the same file.
  const portraits = input.files?.filter((f) => f.label?.startsWith('图'))
  const voices = input.files?.filter((f) => f.label?.startsWith('音频'))
  images.forEach((image, i) => {
    const role = portraits?.[i]?.role
    const slot =
      role === 'background'
        ? 'background'
        : /^subject[1-4]$/.test(role)
          ? 'pic' + role.slice(-1)
          : i === subjects
            ? 'background'
            : 'pic' + (i + 1)
    refs[slot] = add(112 + i * 2, 'LoadImage', { image })
  })
  audio.forEach((file, i) => {
    const source = add(101 + i, 'LoadAudio', { audio: file })
    const voice = voices?.[i]?.role
    refs['audio_ref' + (/^speaker[12]$/.test(voice) ? voice.slice(-1) : i + 1)] = add(
      104 + i,
      'LTXVAudioVAEEncode',
      { audio: source, audio_vae },
    )
  })

  // Licon conditions video-only latents. Reference audio guides the model,
  // while the target audio latent starts empty even with two voice samples.
  const latent = add(8, 'EmptyLTXVLatentVideo', { width, height, length: frames, batch_size: 1 })
  const emptyAudio = add(22, 'LTXVEmptyLatentAudio', {
    frames_number: frames,
    frame_rate: fps,
    batch_size: 1,
    audio_vae,
  })
  add(7, 'LTXVConditioning', { positive, negative, frame_rate: fps })
  add(108, 'ComfyUILTX25MSRMultiReferenceGuide', { ...refs, ...conditioning(7), latent })
  const guider = add(41, 'CFGGuider', { model, ...conditioning(108), cfg: 1 })
  const av = add(23, 'LTXVConcatAVLatent', { video_latent: link(108, 2), audio_latent: emptyAudio })
  const sampled = add(16, 'SamplerCustomAdvanced', {
    noise: add(15, 'RandomNoise', { noise_seed: seed }),
    guider,
    sampler: add(40, 'KSamplerSelect', { sampler_name: 'euler_ancestral' }),
    sigmas: add(27, 'ManualSigmas', { sigmas: baseSigmas }),
    latent_image: av,
  })
  const split = add(24, 'LTXVSeparateAVLatent', { av_latent: sampled })
  add(17, 'LTXVCropGuides', { ...conditioning(108), latent: split })

  if (refine) {
    // Reapply references at 2x, preserving the sampled audio and original V2
    // order of the conditioning nodes. Only the final stage is decoded.
    const upscaled = add(77, 'LTXVLatentUpsampler', {
      samples: link(17, 2),
      upscale_model: add(89, 'LatentUpscaleModelLoader', { model_name: ltxFiles.upscaler }),
      vae,
    })
    add(169, 'ComfyUILTX25MSRMultiReferenceGuide', { ...refs, positive, negative, latent: upscaled })
    add(94, 'LTXVConditioning', { ...conditioning(169), frame_rate: fps })
    const refined = add(81, 'SamplerCustomAdvanced', {
      noise: add(78, 'RandomNoise', { noise_seed: 42 }),
      guider: add(79, 'LTXVDualCFGGuider', { model, ...conditioning(94), video_cfg: 1, audio_cfg: 1 }),
      sampler: add(80, 'KSamplerSelect', { sampler_name: 'euler_ancestral' }),
      sigmas: add(85, 'ManualSigmas', { sigmas: refineSigmas }),
      latent_image: add(83, 'LTXVConcatAVLatent', { video_latent: link(169, 2), audio_latent: link(24, 1) }),
    })
    const separated = add(84, 'LTXVSeparateAVLatent', { av_latent: refined })
    add(91, 'LTXVCropGuides', { ...conditioning(94), latent: separated })
  }

  const decoded = add(refine ? 86 : 39, 'VAEDecodeTiled', {
    samples: link(refine ? 91 : 17, 2),
    vae,
    tile_size: 512,
    overlap: 64,
    temporal_size: 64,
    temporal_overlap: 16,
  })
  const sound = add(refine ? 87 : 25, 'LTXVAudioVAEDecode', { samples: link(refine ? 84 : 24, 1), audio_vae })
  const video = add(refine ? 88 : 19, 'CreateVideo', {
    images: decoded,
    audio: sound,
    fps,
    bit_depth: 8,
    color_space: 'sRGB',
  })
  add(refine ? 92 : 20, 'SaveVideo', {
    video,
    filename_prefix: 'video/FrameIslet_MSR',
    format: 'mp4',
    'format.codec': 'h264',
  })
  return graph
}
