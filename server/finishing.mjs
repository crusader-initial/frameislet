import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { audioBudget, localTrack } from '../shared/finishing.mjs'
import { validId } from '../shared/graph.mjs'
import { fail } from './store.mjs'

const tracks = ['voice', 'music']
const audioInput = ['-protocol_whitelist', 'file', '-format_whitelist', 'wav,mp3']
const limitMessage = '旁白与配乐文件合计不能超过 96 MiB'

// The loopback service checks Origin and the custom X-Canvas header before
// dispatching requests. Reject unknown body sizes before parsing file fields.
export async function exportRequest(req, signal) {
  if (!req.is('multipart/form-data')) return { body: req.body, uploads: new Map() }
  const length = Number(req.headers['content-length'])
  if (!Number.isSafeInteger(length) || length <= 0 || length > audioBudget + 65536) fail(limitMessage, 413)
  let body, form
  try {
    form = await new Request('http://localhost/', {
      method: 'POST',
      headers: { 'Content-Type': req.headers['content-type'] },
      body: req,
      duplex: 'half',
      signal,
    }).formData()
    const raw = form.get('request')
    if (typeof raw !== 'string' || raw.length > 65536) throw Error()
    body = JSON.parse(raw)
  } catch {
    fail('无法读取粗剪导出请求')
  }
  let bytes = 0
  const uploads = new Map()
  let requests = 0
  for (const [key, file] of form) {
    if (key === 'request' && ++requests === 1) continue
    if (
      typeof file === 'string' ||
      !tracks.includes(key) ||
      uploads.has(key) ||
      body?.mix?.[key]?.assetId !== localTrack ||
      !file.size
    )
      fail('音频文件字段无效')
    bytes += file.size
    if (bytes > audioBudget) fail(limitMessage, 413)
    uploads.set(key, file)
  }
  return { body, uploads }
}

function volume(gain) {
  if (!Number.isInteger(gain) || gain < 0 || gain > 100) fail('音量应为 0 到 100 的整数')
  return gain / 100
}

export async function resolveMix(store, mix, uploads, folder, signal, command) {
  if (mix === undefined) return
  if (!mix || typeof mix !== 'object' || Array.isArray(mix)) fail('混音参数无效')
  const source = volume(mix.source)
  const inputs = []
  const assets = store.allAssets()
  for (const key of tracks) {
    const track = mix[key]
    if (track === undefined) continue
    const gain = volume(track?.volume)
    const id = track.assetId
    let path
    if (id === localTrack) {
      const file = uploads.get(key)
      if (!file) fail('请选择旁白或配乐文件')
      // User filenames never reach the filesystem or FFmpeg.
      path = join(folder, key + '.audio')
      await writeFile(path, new Uint8Array(await file.arrayBuffer()), { signal, flag: 'wx', mode: 0o600 })
    } else {
      const asset = validId(id) && assets.find((a) => a.id === id && a.kind === 'audio')
      if (!asset) fail('找不到所选音频，请重新选择')
      path = store.pathFor(asset)
    }
    signal.throwIfAborted()
    try {
      const info = JSON.parse(
        await command(
          process.env.FFPROBE || 'ffprobe',
          [
            '-v',
            'error',
            ...audioInput,
            '-select_streams',
            'a:0',
            '-show_entries',
            'format=format_name,duration:stream=sample_rate,channels',
            '-of',
            'json',
            path,
          ],
          signal,
        ),
      )
      const audio = info.streams?.[0]
      if (
        !['wav', 'mp3'].includes(info.format?.format_name) ||
        !audio ||
        !Number.isFinite(Number(info.format.duration)) ||
        Number(info.format.duration) <= 0 ||
        !(Number(audio.sample_rate) > 0 && Number(audio.sample_rate) <= 192000) ||
        !(audio.channels > 0 && audio.channels <= 8)
      )
        throw Error()
    } catch (e) {
      if (signal.aborted || e?.message?.includes('请安装')) throw e
      fail((key === 'voice' ? '旁白' : '配乐') + '无法读取，请使用有效的 WAV 或 MP3 音频')
    }
    inputs.push({ path, gain, loop: key === 'music' })
  }
  return { source, inputs }
}

export function mixArguments(mix) {
  if (!mix) return ['-map', '0:v:0', '-map', '0:a:0']
  if (!mix.inputs.length) return ['-map', '0:v:0', '-map', '0:a:0', '-af', 'volume=' + mix.source]
  const args = []
  const filters = ['[0:a:0]volume=' + mix.source + '[a0]']
  let streams = '[a0]'
  mix.inputs.forEach(({ path, gain, loop }, index) => {
    const i = index + 1
    if (loop) args.push('-stream_loop', '-1')
    args.push(...audioInput, '-i', path)
    filters.push(
      '[' +
        i +
        ':a:0]asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,volume=' +
        gain +
        '[a' +
        i +
        ']',
    )
    streams += '[a' + i + ']'
  })
  filters.push(
    streams +
      'amix=inputs=' +
      (mix.inputs.length + 1) +
      ':duration=first:normalize=0,alimiter=limit=0.96:level=0:latency=1[mixed]',
  )
  return [...args, '-filter_complex', filters.join(';'), '-map', '0:v:0', '-map', '[mixed]']
}
