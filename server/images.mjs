import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { validId, paintSizes as sizes, paintPromptLimit as maxPrompt } from '../shared/graph.mjs'
import { fail } from './store.mjs'
import { normalizeBase } from './settings.mjs'

const maxBytes = 16 * 1024 ** 2
const maxEncoded = 4 * Math.ceil(maxBytes / 3)
const maxResponse = maxEncoded + 256 * 1024
const digest = (text) => createHash('sha256').update(text).digest('hex')
const interrupted = '图像任务中断，无法确认服务是否已生成。请先检查服务记录，避免重复提交。'

function persist(path, data) {
  const temp = path + '.' + randomUUID()
  try {
    writeFileSync(temp, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

function parse(input, previous) {
  const { enabled, model = '', key = '', clearKey = false } = input || {}
  if (typeof enabled !== 'boolean' || typeof clearKey !== 'boolean') fail('图像连接选项无效')
  const base = !enabled && !input.base ? '' : normalizeBase(input.base)
  if (
    typeof model !== 'string' ||
    (enabled && !model.trim()) ||
    model.length > 256 ||
    /[\x00-\x1f\x7f]/.test(model)
  )
    fail('请填写有效的图像模型 ID，最多 256 个字符')
  if (
    typeof key !== 'string' ||
    key.length > 4096 ||
    /[^\x21-\x7e]/.test(key) ||
    (key && (clearKey || !base))
  )
    fail('请检查图像密钥和服务地址。密钥不应包含 Bearer 前缀、空格或换行。')
  return {
    enabled,
    base,
    model: model.trim(),
    key: key || (!clearKey && base && base === previous?.base ? previous.key : ''),
  }
}

async function boundedResponse(response) {
  if (Number(response.headers.get('content-length')) > maxResponse) {
    await response.body?.cancel().catch(() => {})
    fail('图像响应过大，请调低尺寸后重试', 502)
  }
  if (!response.body) fail('图像服务返回空响应', 502)
  const chunks = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.byteLength
    if (length > maxResponse) fail('图像响应过大，请调低尺寸后重试', 502)
    chunks.push(chunk)
  }
  let data
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    fail('图像服务未返回有效 JSON', 502)
  }
  const item = Array.isArray(data?.data) && data.data.length === 1 && data.data[0]
  if (!item || item.url !== undefined || typeof item.b64_json !== 'string')
    fail('仅接受 data[0].b64_json 中的一张 PNG 或 JPEG。不会访问返回的图片链接。', 502)
  const raw = item.b64_json
  if (raw.length > maxEncoded || !raw || raw.length % 4) fail('图像数据无效或大于 16 MiB', 502)
  const buffer = Buffer.from(raw, 'base64')
  if (buffer.length > maxBytes || buffer.toString('base64') !== raw) fail('图像编码无效或大于 16 MiB', 502)
  return buffer
}

// Bound the decoded dimensions before passing the bytes to a media decoder.
function fileType(buffer) {
  const limit = (width, height) => {
    if (!width || !height || width > 4096 || height > 4096) fail('图片宽高必须在 1 到 4096 像素内', 502)
  }
  if (
    buffer.length >= 45 &&
    buffer.toString('hex', 0, 8) === '89504e470d0a1a0a' &&
    buffer.readUInt32BE(8) === 13 &&
    buffer.toString('ascii', 12, 16) === 'IHDR' &&
    buffer.toString('hex', buffer.length - 12) === '0000000049454e44ae426082'
  ) {
    limit(buffer.readUInt32BE(16), buffer.readUInt32BE(20))
    return 'png'
  }
  if (
    buffer.length >= 12 &&
    buffer.readUInt16BE(0) === 0xffd8 &&
    buffer.readUInt16BE(buffer.length - 2) === 0xffd9
  ) {
    for (let pos = 2; pos + 8 < buffer.length; ) {
      if (buffer[pos++] !== 0xff) break
      while (buffer[pos] === 0xff) pos++
      if (pos + 8 > buffer.length) break
      const marker = buffer[pos++]
      const length = buffer.readUInt16BE(pos)
      if (length < 2 || pos + length > buffer.length || marker === 0xda) break
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        if (length < 8) break
        limit(buffer.readUInt16BE(pos + 5), buffer.readUInt16BE(pos + 3))
        return 'jpg'
      }
      pos += length
    }
  }
  fail('图片内容无效，仅支持 PNG 或 JPEG', 502)
}

async function verifyFrame(buffer, ext) {
  // Decode one frame from stdin only. Do not accept a playlist or paths.
  const code = await new Promise((resolve) => {
    const decoder = spawn(
      process.env.FFMPEG || 'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-xerror',
        '-threads',
        '1',
        '-max_pixels',
        '16777216',
        '-f',
        'image2pipe',
        '-c:v',
        ext === 'png' ? 'png' : 'mjpeg',
        '-protocol_whitelist',
        'pipe',
        '-i',
        'pipe:0',
        '-frames:v',
        '1',
        '-f',
        'null',
        '-',
      ],
      { timeout: 15000, stdio: ['pipe', 'ignore', 'ignore'] },
    )
    decoder.on('error', () => resolve(-1))
    decoder.on('close', resolve)
    decoder.stdin.on('error', () => {})
    decoder.stdin.end(buffer)
  })
  if (code !== 0) fail(code === -1 ? '请安装 FFmpeg 或配置 FFMPEG 路径' : '图片无法解码，请检查图像服务', 502)
}

function endpoint(base) {
  if (base.endsWith('/v1/images/generations')) return base
  return base + (base.endsWith('/v1') ? '' : '/v1') + '/images/generations'
}

export function createImages(root, store, configRoot = root, lane) {
  const path = join(configRoot, '.image-settings.json')
  const folder = join(root, 'image-jobs')
  let config, loadError, revision, active
  function reload() {
    if (active) fail('图像生成中，请在完成后更改图像连接', 409)
    config = parse({ enabled: false })
    loadError = undefined
    revision = randomUUID()
    if (existsSync(path)) {
      try {
        config = parse(JSON.parse(readFileSync(path, 'utf8')))
      } catch {
        loadError = '图像配置文件无法读取，图像生成已停用。请检查 .image-settings.json，保存将覆盖原配置。'
      }
    }
  }
  reload()
  function settings() {
    const { enabled, base, model, key } = config
    return {
      enabled,
      base,
      model,
      hasKey: !!key,
      revision,
      sizes,
      maxPrompt,
      ...(loadError ? { error: loadError } : {}),
    }
  }
  function save(input) {
    if (input?.revision !== revision) fail('图像连接已变化，请重新读取后再保存', 409)
    if (active) fail('图像生成中，请在完成后更改图像连接', 409)
    const next = parse(input, config)
    persist(path, next)
    config = next
    loadError = undefined
    revision = randomUUID()
    return settings()
  }
  const target = (id) => join(folder, digest(id) + '.json')
  function record(job) {
    const row = { ...job, updated: Date.now() }
    persist(target(job.id), row)
    lane?.image(row)
  }
  function read(id) {
    if (!validId(id)) fail('无效的图像任务 ID')
    if (!existsSync(target(id))) return
    const job = JSON.parse(readFileSync(target(id), 'utf8'))
    if (job.status === 'pending' && active?.id !== id)
      return { ...job, status: 'uncertain', error: interrupted }
    return job
  }
  function status(id) {
    const row = read(id)
    if (!row) fail('找不到图像任务，请核对本机记录', 404)
    const asset = row.assetId && store.allAssets().find((a) => a.id === row.assetId && a.kind === 'image')
    if (row.status === 'completed' && (!asset || !existsSync(store.pathFor(asset))))
      return { id, status: 'failed', error: '图片文件已移除，请检查本地素材库' }
    return {
      id,
      status: row.status,
      asset: asset || undefined,
      error: row.error,
      ...(row.teamWaiting && { teamWaiting: true, teamPosition: lane?.position(id, 'image') }),
    }
  }
  async function run(job, prompt, size) {
    const { base, model, key } = config
    let received = false
    try {
      const response = await fetch(endpoint(base), {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(150000),
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
        body: JSON.stringify({ prompt, model, size, n: 1 }),
      })
      received = true
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        fail('图像服务返回 HTTP ' + response.status + '，请核对服务地址、模型、密钥及尺寸', 502)
      }
      const data = await boundedResponse(response)
      const ext = fileType(data)
      await verifyFrame(data, ext)
      const asset = await store.addAsset(data, 'image-' + digest(data).slice(0, 24) + '.' + ext, false)
      lane?.finish(job, 'image')
      record({ ...job, status: 'completed', assetId: asset.id })
      return { id: job.id, asset }
    } catch (e) {
      // Suppress response bodies, headers, local paths and echoed credentials.
      const known = e.status === 502 || e.status === 507
      const uncertain = !received || e.name === 'TimeoutError'
      const error = uncertain ? interrupted : known ? e.message : '图片未能保存，请检查本机素材目录或 FFmpeg'
      lane?.finish(job, 'image')
      record({ ...job, status: uncertain ? 'uncertain' : 'failed', error })
      fail(error, uncertain ? 504 : 502)
    } finally {
      active = undefined
    }
  }
  const receiver = () => digest(JSON.stringify([config.enabled, config.base, config.model]))
  function enqueue(job, prompt, size) {
    active = { id: job.id, job }
    lane.enqueue(
      job,
      () => {
        try {
          lane.assertEnabled()
          store.checkQuota(1)
          if (job.receiver !== receiver()) fail('排队期间图像服务已变化，请重新检查连接。', 409)
          lane.begin(job)
          record(job)
          // Team clients receive an immediate receipt and poll. The provider
          // timeout starts only once the team actually grants execution.
          void run(job, prompt, size).catch(() => {})
        } catch (error) {
          lane.finish(job, 'image')
          active = undefined
          record({ ...job, status: 'failed', error: error.message })
        }
      },
      'image',
    )
  }
  if (lane && existsSync(folder)) {
    for (const file of readdirSync(folder).filter((f) => f.endsWith('.json'))) {
      try {
        const job = JSON.parse(readFileSync(join(folder, file), 'utf8'))
        if (!validId(job?.id) || digest(job.id) + '.json' !== file) throw Error()
        if (job.status !== 'pending') lane.image(job)
        else if (job.teamWaiting) {
          // Recover only a confirmed, unissued image job from this user's
          // matching saved card. Never persist a second copy of its prompt.
          const match = store.projects.rows
            .flatMap((p) => p.nodes)
            .map((n) => n.data.paint?.job)
            .find(
              (j) => j?.id === job.id && digest(JSON.stringify([job.stamp, j.prompt, j.size])) === job.hash,
            )
          if (!active && match && config.enabled && job.receiver === receiver()) {
            lane.image(job)
            enqueue(job, match.prompt, match.size)
          } else {
            lane.finish(job, 'image')
            record({ ...job, status: 'failed', error: '排队时图像输入或连接已变化，未发送。请重新检查。' })
          }
        } else {
          if (job.teamStartedAt) job.teamMs = Math.max(0, job.updated - job.teamStartedAt)
          delete job.teamStartedAt
          record({ ...job, status: 'uncertain', error: interrupted })
        }
      } catch {
        store.storageIssues.push('image-jobs/' + file)
      }
    }
  }
  async function submit(input) {
    const { id, size, prompt, revision: stamp } = input || {}
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > maxPrompt)
      fail('请填写不超过 4000 字的图像提示词')
    if (!sizes.includes(size)) fail('请选择支持的图片尺寸')
    if (typeof stamp !== 'string') fail('请先核对图像连接', 409)
    const hash = digest(JSON.stringify([stamp, prompt.trim(), size]))
    const row = read(id)
    if (row) {
      if (row.hash !== hash) fail('图像任务 ID 已使用，输入有变化', 409)
      if (active?.id === id) return lane ? status(id) : active.promise
      const result = status(id)
      if (result.asset) return { id, asset: result.asset }
      fail(result.error || interrupted, 409)
    }
    if (stamp !== revision) fail('图像连接已变化，请确认新的接收方。提示词未发送。', 409)
    if (!config.enabled) fail('请先在模型连接中启用图像服务', 409)
    if (active) fail('已有图片生成中，请等待当前任务完成', 409)
    lane?.assertEnabled()
    if (lane) store.checkQuota(1)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const job = {
      id,
      hash,
      status: 'pending',
      ...(lane && { teamWaiting: true, stamp, receiver: receiver() }),
    }
    record(job)
    if (lane) {
      enqueue(job, prompt.trim(), size)
      return status(id)
    }
    const promise = Promise.resolve().then(() => run(job, prompt.trim(), size))
    active = { id, promise }
    return promise
  }
  function cancelWaiting() {
    const job = active?.job
    if (!lane || !job?.teamWaiting) return false
    lane.finish(job, 'image')
    active = undefined
    record({ ...job, status: 'failed', error: '已停止排队' })
    return true
  }
  return { settings, save, status, submit, busy: () => !!active, reload, cancelWaiting }
}
