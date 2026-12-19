import { execFile } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { timeline, exportProblem, clipRange } from '../shared/timeline.mjs'
import { compareRange, rangeSignature, validSignature } from '../shared/delivery.mjs'
import { validId, shotVersions } from '../shared/graph.mjs'
import { fail } from './store.mjs'
import { exportRequest, resolveMix, mixArguments } from './finishing.mjs'
import { fps, frameCount, frameRange } from '../shared/finishing.mjs'

const exec = promisify(execFile)

// Only accept videos bound to the requested shot in this exact project.
// Paths and durations always come from the local store.
export function resolveClips(store, request) {
  const { projectId, revision, clips } = request || {}
  if (!validId(projectId) || !Array.isArray(clips)) fail('时间线请求无效')
  const graph = store.projects.rows.find((g) => g.id === projectId)
  if (!graph) fail('画布不存在', 404)
  if (!Number.isInteger(revision) || graph.revision !== revision) fail('画布已更新，请重新打开时间线', 409)
  const limit = exportProblem(clips.length, 0)
  if (limit) fail(limit)
  const assets = store.allAssets()
  const runs = store.projectRuns(projectId)
  const { shots } = timeline(graph, assets, runs)
  const results = new Map(
    graph.nodes.filter((n) => n.data.kind === 'result').map((n) => [n.data.owner, n.data]),
  )
  const available = new Map(
    shots.filter((s) => !request.finalOnly || results.get(s.id)?.finalized).map((s) => [s.id, s]),
  )
  // A render can finish after the last poll or while uploading the audio.
  // Compare the live selection including its gaps, not only submitted clips.
  const { expected } = request
  if (expected !== undefined) {
    if (!validSignature(expected) || !expected.every((s) => validId(s.id))) fail('导出选段无效')
    const ids = new Set(expected.map((s) => s.id))
    if (clips.some((c) => !ids.has(c?.nodeId))) fail('镜头不在导出选段内')
    const current = expected.map((s) => available.get(s.id) || { id: s.id, duration: 0 })
    if (compareRange(expected, rangeSignature(current)))
      fail('导出选段的成片已更新，请核对最新清单后再导出', 409)
  }
  let total = 0
  const files = clips.map((clip) => {
    let shot = available.get(clip?.nodeId)
    if (
      shot &&
      request.keepOriginal === true &&
      expected &&
      !request.finalOnly &&
      shot.video?.id !== clip.assetId
    ) {
      // Keeping a reviewed cut may select an earlier take. Only that shot's own
      // completed versions qualify, using the trim stored for that exact file.
      const data = results.get(shot.id)
      const old = data && shotVersions(data, runs, assets).find((v) => v.asset.id === clip.assetId)?.asset
      if (old && Number.isFinite(old.duration) && old.duration > 0) {
        const cuts = graph.nodes.find((n) => n.id === shot.id)?.data.cuts
        const cut = clipRange(cuts, old.id, old.duration)
        shot = { ...shot, video: old, cut, duration: cut ? cut.end - cut.start : old.duration }
      }
    }
    const video = shot?.video
    if (!video || video.id !== clip.assetId) fail('镜头已更新或不可用，请重新确认时间线', 409)
    if (shot.cut?.start !== clip.start || shot.cut?.end !== clip.end) {
      // Old tabs send the exact, unsnapped boundaries stored in the project.
      const original = graph.nodes
        .find((n) => n.id === shot.id)
        ?.data.cuts?.find((c) => c.assetId === video.id)
      if (!original || original.start !== clip.start || original.end !== clip.end)
        fail('裁切范围已更新，请重新确认时间线', 409)
    }
    available.delete(clip.nodeId)
    total += frameCount(shot.duration)
    if (!video.width || !video.height || video.width * video.height > 4096 * 4096)
      fail('镜头尺寸超出本机粗剪范围')
    return {
      path: store.pathFor(video),
      width: video.width,
      height: video.height,
      duration: shot.duration,
      start: shot.cut?.start || 0,
    }
  })
  const problem = exportProblem(files.length, total / fps)
  if (problem) fail(problem)
  return files
}

async function command(binary, args, signal) {
  try {
    const { stdout } = await exec(binary, args, {
      signal,
      timeout: 120000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    })
    return stdout
  } catch (e) {
    if (signal.aborted) throw e
    if (e.code === 'ENOENT') fail('请安装 FFmpeg 和 ffprobe 后再导出')
    fail(e.killed ? '镜头转码超时，请缩短片段' : '粗剪失败，请检查本地成片、磁盘空间及 FFmpeg 编码支持')
  }
}

// Normalize one file at a time to bound decoder memory. PCM intermediates
// avoid per-clip AAC priming offsets, and only the final mux encodes AAC.
export async function renderClips(files, folder, signal, mix) {
  const ffmpeg = process.env.FFMPEG || 'ffmpeg'
  const ffprobe = process.env.FFPROBE || 'ffprobe'
  const first = files[0]
  const ratio = Math.min(1, 1280 / Math.max(first.width, first.height))
  const even = (v) => Math.max(2, 2 * Math.round((v * ratio) / 2))
  const w = even(first.width),
    h = even(first.height)
  const prefix = ['-v', 'error', '-nostdin']
  const source = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov']
  const entries = []
  for (const [i, clip] of files.entries()) {
    signal.throwIfAborted()
    const hasAudio =
      (
        await command(
          ffprobe,
          [
            '-v',
            'error',
            ...source,
            '-select_streams',
            'a:0',
            '-show_entries',
            'stream=index',
            '-of',
            'csv=p=0',
            clip.path,
          ],
          signal,
        )
      ).trim() !== ''
    const name = i + '.mkv'
    // Pad both streams before cutting. One frame spans precisely 2,000 samples.
    // Use the frame visible at each grid instant, also for mixed FPS sources.
    const start = clip.start || 0
    const { source: firstFrame, limit, frames } = frameRange(start, start + clip.duration)
    const samples = 48000 / fps
    const trim = 'trim=start_frame=' + firstFrame + ':end_frame=' + limit + ',setpts=PTS-STARTPTS,'
    const audioTrim =
      ',atrim=start_sample=' + firstFrame * samples + ':end_sample=' + limit * samples + ',asetpts=N/SR/TB'
    const duration = (frames / fps).toFixed(6)
    await command(
      ffmpeg,
      [
        ...prefix,
        ...source,
        '-threads',
        '2',
        '-i',
        clip.path,
        ...(!hasAudio ? ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'] : []),
        '-map',
        '0:V:0',
        '-map',
        hasAudio ? '0:a:0' : '1:a:0',
        '-map_metadata',
        '-1',
        '-map_chapters',
        '-1',
        '-vf',
        'setpts=PTS-STARTPTS,fps=' +
          fps +
          ':round=up,tpad=stop_mode=clone:stop=-1,' +
          trim +
          'scale=' +
          w +
          ':' +
          h +
          ':force_original_aspect_ratio=decrease:force_divisible_by=2,pad=' +
          w +
          ':' +
          h +
          ':(ow-iw)/2:(oh-ih)/2:black,setsar=1,format=yuv420p',
        '-af',
        'asetpts=PTS-STARTPTS,aresample=48000,apad' + audioTrim,
        '-t',
        duration,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '20',
        '-maxrate',
        '5000k',
        '-bufsize',
        '8000k',
        '-threads',
        '2',
        '-c:a',
        'pcm_s16le',
        '-ar',
        '48000',
        '-ac',
        '2',
        join(folder, name),
      ],
      signal,
    )
    // Matroska timestamps are rounded to milliseconds. An explicit duration
    // keeps the concat demuxer from accumulating those errors across cuts.
    entries.push("file '" + name + "'", 'duration ' + duration)
  }
  const manifest = join(folder, 'shots.txt')
  await writeFile(manifest, entries.join('\n') + '\n')
  const dest = join(folder, 'rough-cut.mp4')
  await command(
    ffmpeg,
    [
      ...prefix,
      '-protocol_whitelist',
      'file',
      '-f',
      'concat',
      '-safe',
      '1',
      '-i',
      manifest,
      ...mixArguments(mix),
      '-map_metadata',
      '-1',
      '-map_chapters',
      '-1',
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-movflags',
      '+faststart',
      dest,
    ],
    signal,
  )
  return dest
}

export function registerTimeline(app, store) {
  let busy = false
  // Older services must reject a trimmed export instead of silently rendering full files.
  app.post(['/api/timeline/export', '/api/timeline/export-cut'], async (req, res) => {
    if (busy) fail('本机正在导出另一条时间线，请稍后再试', 409)
    busy = true
    const controller = new AbortController()
    const abort = () => controller.abort()
    res.once('close', abort)
    let dir
    try {
      const { body, uploads } = await exportRequest(req, controller.signal)
      const files = resolveClips(store, body)
      dir = await mkdtemp(join(tmpdir(), 'canvas-export-'))
      const mix = await resolveMix(store, body.mix, uploads, dir, controller.signal, command)
      const file = await renderClips(files, dir, controller.signal, mix)
      const { size } = await stat(file)
      res.set({
        'Content-Type': 'video/mp4',
        'Content-Disposition': 'attachment; filename="rough-cut.mp4"',
        'Content-Length': String(size),
      })
      await pipeline(createReadStream(file), res)
    } catch (e) {
      if (!controller.signal.aborted && !res.headersSent) {
        if (e.status) throw e
        fail('无法导出，请检查本机临时目录和磁盘空间', 500)
      }
    } finally {
      res.off('close', abort)
      if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
      busy = false
    }
  })
}
