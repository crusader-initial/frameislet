import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { validId } from '../shared/graph.mjs'
import { ltxFiles, ltxWorkflow } from '../shared/ltxWorkflow.mjs'
import { videoDescriptor } from '../shared/protocols.mjs'
import { profileLimits } from '../shared/profileLimits.mjs'
import { read } from './cloudVideo.mjs'
import { normalizeBase } from './settings.mjs'

const MiB = 1024 ** 2
const problem = (message, flags) => Object.assign(Error('ComfyUI · ' + message), flags)
const rejected = (message) => problem(message, { terminal: true })
const formats = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'audio/wav': 'wav',
  'audio/mpeg': 'mp3',
}

// LoadAudio and LoadImage both read the input folder. Name by content to let
// ComfyUI deduplicate repeated renders without exposing users' original names.
export async function prepareComfy({ input, files, pathFor }) {
  const uploads = []
  for (const asset of files) {
    const { kind, mime } = asset
    if (!Object.hasOwn(formats, mime) || !mime.startsWith(kind + '/'))
      throw rejected('仅支持 PNG、JPEG、WebP 图片和 WAV、MP3 参考音')
    const bytes = await readFile(pathFor(asset)).catch(() => {
      throw rejected('无法读取本地参考素材，请重新关联')
    })
    if (!bytes.length || bytes.length > (kind === 'image' ? 30 : 15) * MiB)
      throw rejected('参考素材为空或超过上传限制')
    const name = 'frameislet-' + createHash('sha256').update(bytes).digest('hex') + '.' + formats[mime]
    uploads.push({ kind, name, blob: new Blob([bytes], { type: mime }) })
  }
  return { method: 'POST', input, uploads }
}

function inspectNodes(registry) {
  // The two-stage graph with both voices covers the simpler modes too.
  const graph = ltxWorkflow(
    { prompt: 'test', seed: 1, ratio: '9:16', duration: 5, resolution: '960p' },
    ['one.png', 'two.png'],
    ['one.wav', 'two.wav'],
  )
  const missing = [...new Set(Object.values(graph).map((node) => node.class_type))].filter(
    (name) => !registry[name],
  )
  if (missing.length) throw rejected('缺少节点 ' + missing.join('、') + '，请核对 ComfyUI 和 Licon MSR 插件')
  const loaders = [
    ['UNETLoader', 'unet_name', ltxFiles.unet],
    ['CLIPLoader', 'clip_name', ltxFiles.clip],
    ['VAELoader', 'vae_name', ltxFiles.videoVae],
    ['VAELoader', 'vae_name', ltxFiles.audioVae],
    ['ComfyUILTX25MSRICLoRALoader', 'lora_name', ltxFiles.lora],
    ['LatentUpscaleModelLoader', 'model_name', ltxFiles.upscaler],
  ]
  for (const [type, field, file] of loaders) {
    const spec = registry[type]?.input?.required?.[field]
    const list = Array.isArray(spec?.[0]) ? spec[0] : spec?.[1]?.options
    if (!Array.isArray(list) || !list.includes(file)) throw rejected('未找到模型文件 ' + file)
  }
}

// Never surface upstream prompt text, filenames, headers, raw tracebacks or
// other users' queue details in a workspace.
function result(record) {
  const { status } = record
  const messages = Array.isArray(status?.messages) ? status.messages : []
  const issue = messages.find(
    (item) => item?.[0] === 'execution_error' || item?.[0] === 'execution_interrupted',
  )
  if (issue || status?.status_str === 'error') {
    const reason =
      issue?.[0] === 'execution_interrupted'
        ? '任务已被中断'
        : /out of memory|OutOfMemoryError/i.test(
              issue?.[1]?.exception_type + ' ' + issue?.[1]?.exception_message,
            )
          ? '显存不足，请缩短时长、降低分辨率或减少参考图'
          : '执行失败，请在 ComfyUI 历史记录中查看报错节点'
    throw problem(reason, { terminal: true, reportedFailure: true })
  }
  if (status?.completed !== true || status.status_str !== 'success') throw problem('任务状态暂时无法确认')
  // Native SaveVideo puts the MP4 in "images" in ComfyUI 0.50. Some versions
  // use "videos". Ignore everything other than an output MP4 on this server.
  for (const node of Object.values(record.outputs || {})) {
    for (const values of [node?.images, node?.videos]) {
      if (!Array.isArray(values)) continue
      for (const file of values) {
        const { type, filename, subfolder = '' } = file || {}
        if (
          type === 'output' &&
          typeof filename === 'string' &&
          /^[\w -]{1,220}\.mp4$/i.test(filename) &&
          typeof subfolder === 'string' &&
          subfolder.length <= 240 &&
          (!subfolder || subfolder.split('/').every((part) => /^[\w -]+$/.test(part)))
        )
          return '/view?' + new URLSearchParams({ filename, subfolder, type })
      }
    }
  }
  throw rejected('任务完成但未找到可安全取回的 MP4，请检查原任务输出')
}

export function createComfyClient({
  base = 'http://127.0.0.1:18188',
  key = '',
  model = '',
  protocol = 'ltx-msr',
  capabilities,
} = {}) {
  base = normalizeBase(base)
  const redact = (text) => (key ? String(text).replaceAll(key, '[已隐藏]') : String(text))
  const limits = () => profileLimits({ protocol, model, base, capabilities })
  const safeId = (id) => validId(id) && id === redact(id)
  const results = new Map()
  async function api(path, { body, binary = false, ms = 15000 } = {}) {
    const headers = key ? { Authorization: 'Bearer ' + key } : {}
    if (typeof body === 'string') headers['Content-Type'] = 'application/json'
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      body,
      headers,
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(ms),
    }).catch((e) => {
      throw problem(
        e.name === 'TimeoutError'
          ? '请求超时，请检查服务和隧道'
          : '连接失败，请检查服务地址、SSH 隧道及重定向设置',
      )
    })
    const media = response.ok && binary
    const raw = await read(response, (media ? 512 : 32) * MiB).catch((e) => {
      throw e.terminal
        ? rejected('成片超过 512 MiB，请在原服务取回')
        : problem('响应中断或过大，请核对原服务')
    })
    if (media) {
      if (response.status !== 200 || raw.toString('latin1', 4, 8) !== 'ftyp')
        throw rejected('未收到有效的 MP4，请核对原任务的输出')
      return raw
    }
    let data
    try {
      data = JSON.parse(raw.toString())
    } catch {}
    if (!response.ok) {
      const code = response.status
      const videoId = path === '/prompt' && safeId(data?.prompt_id) ? data.prompt_id : undefined
      const detail = {
        400: '工作流或素材校验未通过，请检查节点、权重和参考文件',
        401: '请核对模型连接的密钥',
        403: '无权访问此服务',
        404: binary ? '未找到原成片，文件可能已清理' : '未找到接口或任务，请核对服务地址',
        405: '接口不支持该请求，请检查根地址',
        413: '文件过大，请压缩参考素材',
        422: '工作流参数不符合要求',
        429: '服务繁忙，请稍后重试',
      }[code]
      const delay = Number(response.headers.get('retry-after'))
      throw problem('HTTP ' + code + ' · ' + (detail || '服务暂时不可用'), {
        httpStatus: code,
        videoId,
        retryAfter: Number.isSafeInteger(delay) && delay > 0 ? delay : undefined,
        terminal: !videoId && (path === '/prompt' ? !!detail : binary && code === 404),
      })
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw problem('未收到有效的接口数据')
    return data
  }

  async function beforeSend() {
    const stats = await api('/system_stats', { ms: 5000 })
    if (!Array.isArray(stats.devices) || !stats.devices.some((d) => d?.type === 'cuda'))
      throw rejected('未检测到可用的 CUDA 显卡，请检查显卡分配')
    inspectNodes(await api('/object_info', { ms: 8000 }))
  }
  async function health() {
    try {
      await beforeSend()
      const selected = model || videoDescriptor(protocol).fallback
      return { ok: true, endpoint: base, model: selected, models: [selected], limits: limits() }
    } catch (e) {
      return { ok: false, endpoint: base, error: redact(e.message) }
    }
  }

  async function create({ input, uploads, assertEnabled }, ms) {
    const id = randomUUID()
    let body
    try {
      // Validate the graph before sending even the first reference. The names
      // are immutable and each upload must acknowledge exactly that filename.
      const names = (kind) => uploads.filter((u) => u.kind === kind).map((u) => u.name)
      const prompt = ltxWorkflow(input, names('image'), names('audio'))
      body = JSON.stringify({ prompt, prompt_id: id })
      for (const { name, blob } of uploads) {
        assertEnabled?.()
        const form = new FormData()
        form.append('image', blob, name)
        form.append('type', 'input')
        const file = await api('/upload/image', { body: form, ms })
        if (file.name !== name || file.type !== 'input' || (file.subfolder ?? '') !== '')
          throw rejected('上传文件未确认，请核对服务的输入目录')
      }
      assertEnabled?.()
    } catch (e) {
      throw Object.assign(e, { terminal: true })
    }
    // Only the final POST can enqueue work. ComfyUI 0.50 accepts a client UUID,
    // so a lost response can be reconciled with GETs without submitting again.
    try {
      const data = await api('/prompt', { body, ms })
      if (!safeId(data.prompt_id)) throw problem('服务未确认任务编号')
      return { id: data.prompt_id }
    } catch (e) {
      if (!e.terminal && !e.videoId && safeId(id)) e.videoId = id
      throw e
    }
  }

  async function poll(id) {
    const history = await api('/history/' + id)
    if (Object.hasOwn(history, id) && history[id]) {
      const path = result(history[id])
      if (results.size >= 32) results.delete(results.keys().next().value)
      results.set(id, path)
      return { status: 'completed' }
    }
    const queue = await api('/queue')
    for (const [field, status] of [
      ['queue_running', 'in_progress'],
      ['queue_pending', 'queued'],
    ]) {
      if (Array.isArray(queue[field]) && queue[field].some((row) => row?.[1] === id)) return { status }
    }
    throw problem('队列和历史中均未找到该任务，可能已清理或服务已重启，请先核对原任务', { missingJob: true })
  }
  async function request(path, init = {}, binary = false, ms = 120000) {
    if (path === '/prompt' && init.method === 'POST' && !binary) return create(init, ms)
    const match = typeof path === 'string' && /^\/prompt\/([\w-]{1,160})(\/content)?$/.exec(path)
    if (!match || !safeId(match[1]) || !!match[2] !== binary || init.method)
      throw rejected('任务编号或路径无效')
    const id = match[1]
    if (!binary) return poll(id)
    if (!results.has(id)) await poll(id)
    const output = results.get(id)
    if (!output) throw problem('成片暂未就绪，请稍后取回原任务')
    results.delete(id)
    return api(output, { binary: true, ms })
  }
  return { base, request, health, redact, limits, beforeSend }
}
