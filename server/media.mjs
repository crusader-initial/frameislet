import { join, dirname } from 'node:path'
import { statfsSync, statSync, lstatSync, readdirSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { samples } from '../shared/graph.mjs'
import { fail } from './store.mjs'

const run = promisify(execFile)
export function storageReport(store, templates, catalog = []) {
  const refs = new Map()
  function add(id, ref) {
    if (!id) return
    if (!refs.has(id)) refs.set(id, new Set())
    refs.get(id).add(ref)
  }
  function graph(g, ref) {
    for (const { data } of g.nodes) {
      add(data.assetId, ref)
      for (const v of data.paint?.versions || []) add(v.assetId, ref)
      add(data.extracted?.assetId, ref)
    }
  }
  function record(job, ref) {
    add(job.assetId, ref)
    for (const file of job.input?.files || []) add(file.id, ref)
  }
  for (const entry of catalog) {
    for (const item of entry.items) add(item.id, '项目资产 · ' + entry.name)
    for (const version of entry.history || [])
      for (const item of version.items) add(item.id, '项目资产 · ' + entry.name + ' V' + version.revision)
  }
  for (const p of store.projects.rows) {
    graph(p, '画布 · ' + p.name)
    for (const run of store.projectRuns(p.id)) record(run, '生成记录 · ' + p.name)
  }
  for (const s of store.snapshots.rows) graph(s.graph, '快照 · ' + s.name)
  for (const t of templates.list()) graph(templates.get(t.id), '模板 · ' + t.name)
  for (const queue of store.queues.rows) {
    if (['running', 'paused', 'stopping'].includes(queue.status))
      for (const item of queue.items) {
        for (const f of item.expected.files) add(f.id, '队列 · ' + queue.projectName)
        add(item.cell?.imageId, '队列 · ' + queue.projectName)
      }
  }
  const items = store
    .allAssets()
    .filter((a) => !samples.some((s) => s.id === a.id))
    .map((a) => {
      const stat = statSync(store.pathFor(a), { throwIfNoEntry: false })
      return { id: a.id, bytes: stat?.size || 0, missing: !stat, refs: [...(refs.get(a.id) || [])] }
    })
    .sort((a, b) => b.bytes - a.bytes)
  const disk = statfsSync(store.media)
  // Count regular files in the local export directory separately. Exported
  // archives are backups and must never be counted as unused library assets.
  const dir = join(dirname(store.media), 'exports')
  const exports = lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()
    ? readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isFile())
        .reduce((sum, e) => sum + (lstatSync(join(dir, e.name), { throwIfNoEntry: false })?.size || 0), 0)
    : 0
  return { items, exports, available: disk.bavail * disk.bsize, total: disk.blocks * disk.bsize }
}

// Use decoded frame numbers for VFR clips, including the real last frame when
// the audio stream continues past the video. Preview does not write any asset.
export async function extractFrame(store, { assetId, position, time }) {
  const a = store.allAssets().find((a) => a.id === assetId && a.kind === 'video')
  if (!a) fail('请选择本机视频', 404)
  if (
    !['first', 'last', 'time'].includes(position) ||
    (position === 'time' && (!Number.isFinite(time) || time < 0 || time > a.duration + 0.01))
  )
    fail('取帧位置无效')
  const args = ['-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mov']
  const file = store.pathFor(a)
  try {
    const { stdout } = await run(
      process.env.FFPROBE || 'ffprobe',
      [
        ...args,
        '-select_streams',
        'v:0',
        '-show_entries',
        'frame=best_effort_timestamp_time',
        '-of',
        'json',
        file,
      ],
      { timeout: 30000, maxBuffer: 8 * 1024 ** 2 },
    )
    const frames = JSON.parse(stdout).frames.map((f) => Number(f.best_effort_timestamp_time))
    if (!frames.length || frames.some((f) => !Number.isFinite(f))) fail('无法读取视频时间码')
    let index = position === 'last' ? frames.length - 1 : 0
    if (position === 'time')
      while (index + 1 < frames.length && frames[index + 1] - frames[0] <= time + 0.00001) index++
    const { stdout: png } = await run(
      process.env.FFMPEG || 'ffmpeg',
      [
        '-nostdin',
        ...args,
        '-i',
        file,
        '-map',
        '0:v:0',
        '-an',
        '-vf',
        'select=eq(n\\,' + index + ')',
        '-frames:v',
        '1',
        '-f',
        'image2pipe',
        '-c:v',
        'png',
        'pipe:1',
      ],
      { encoding: 'buffer', timeout: 30000, maxBuffer: 30 * 1024 ** 2 },
    )
    if (!png.length) fail('当前帧不可用，请换一个位置')
    return { png, index, time: frames[index] - frames[0], count: frames.length }
  } catch (e) {
    if (e.status) throw e
    fail(e.code === 'ENOENT' ? '请安装 FFmpeg 和 ffprobe' : '取帧失败，请检查视频文件、编码或 FFmpeg 配置')
  }
}
