import { validPublicVideo, validSeedanceVideo } from '../shared/providers.mjs'
import {
  mkdirSync,
  unlinkSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  statSync,
  createReadStream,
} from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, resolve } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import {
  template,
  samples,
  validId,
  uid,
  validateGraph,
  ORIGINAL,
  checkPaintMedia,
} from '../shared/graph.mjs'
import { createSnapshots } from './snapshots.mjs'
import { missingMedia } from './restoreMedia.mjs'
import { restoreProject } from '../shared/archive.mjs'
import { recordOriginals } from '../shared/takes.mjs'
import { timelineOrder } from '../shared/timeline.mjs'

export function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status })
}
const formats = {
  png: ['image/png', 'png'],
  jpg: ['image/jpeg', 'mjpeg'],
  webp: ['image/webp', 'webp'],
  mp4: ['video/mp4', 'h264', 'hevc'],
  mov: ['video/quicktime', 'h264', 'hevc'],
  wav: ['audio/wav'],
  mp3: ['audio/mpeg'],
}
export function createStore(root, quotaMiB = () => 0) {
  root = resolve(root)
  const media = join(root, 'media')
  mkdirSync(media, { recursive: true })
  const storageIssues = []
  function collection(folder) {
    const dir = join(root, folder)
    mkdirSync(dir, { recursive: true })
    const rows = []
    const unreadable = new Set()
    for (const file of readdirSync(dir).filter((s) => s.endsWith('.json'))) {
      try {
        const row = JSON.parse(readFileSync(join(dir, file), 'utf8'))
        if (!validId(row?.id) || file !== row.id + '.json') throw Error('记录编号无效')
        if (folder === 'projects') {
          validateGraph(row)
          if (
            !Number.isSafeInteger(row.revision) ||
            (row.importedRuns !== undefined && !Array.isArray(row.importedRuns))
          )
            throw Error('工程版本无效')
        }
        if (folder === 'snapshots') {
          validateGraph(row.graph)
          if (row.projectId !== row.graph.id || typeof row.name !== 'string') throw Error('快照格式无效')
        }
        if (
          folder === 'assets' &&
          (!['image', 'video', 'audio'].includes(row.kind) ||
            typeof row.name !== 'string' ||
            typeof row.filename !== 'string')
        )
          throw Error('素材格式无效')
        if (
          folder === 'queues' &&
          (!Array.isArray(row.items) || !row.items.every((i) => i && typeof i === 'object'))
        )
          throw Error('队列格式无效')
        // Older tracking records predate project/shot bindings. They still
        // protect the original provider and must survive a restart.
        if (
          folder === 'jobs' &&
          (typeof row.status !== 'string' ||
            (row.projectId !== undefined && !validId(row.projectId)) ||
            (row.nodeId !== undefined && !validId(row.nodeId)))
        )
          throw Error('任务格式无效')
        rows.push(row)
      } catch {
        // Preserve the original file for manual recovery. A partial workspace
        // restore should not prevent unaffected projects from opening.
        unreadable.add(file)
        storageIssues.push(folder + '/' + file)
      }
    }
    return {
      rows,
      discardAutomatic(row) {
        if (folder !== 'snapshots' || row.source !== 'periodic' || !validId(row.id) || !rows.includes(row))
          return
        unlinkSync(join(dir, row.id + '.json'))
        rows.splice(rows.indexOf(row), 1)
      },
      save(row) {
        if (!validId(row.id)) fail('无效 ID')
        if (unreadable.has(row.id + '.json')) fail('原记录损坏，已保留原文件，请先从备份恢复。', 409)
        const path = join(dir, row.id + '.json')
        writeFileSync(path + '.tmp', JSON.stringify(row, null, 2), { mode: 0o600 })
        renameSync(path + '.tmp', path)
        const index = rows.findIndex((r) => r.id === row.id)
        if (index === -1) rows.push(row)
        else rows[index] = row
        return row
      },
    }
  }
  const projects = collection('projects'),
    jobs = collection('jobs'),
    queues = collection('queues'),
    assets = collection('assets')
  const cases = JSON.parse(readFileSync('shared/cases.json', 'utf8'))
  const builtins = samples.map((a) => ({
    ...a,
    size: statSync(resolve('public/samples', a.name), { throwIfNoEntry: false })?.size ?? a.size,
  }))
  // Keep platform references out of project exports and the original asset files.
  const mappings = collection('video-references')
  const byVideo = new Map(mappings.rows.map((row) => [row.id, row]))
  const allAssets = () =>
    [...assets.rows]
      .sort((a, b) => b.created - a.created)
      .concat(builtins)
      .map((a) => (byVideo.has(a.id) ? { ...a, ...byVideo.get(a.id) } : a))
  function linkVideo({ id, protocol, value, previous } = {}) {
    const video = allAssets().find((a) => a.id === id && a.kind === 'video')
    if (!video) fail('找不到参考视频', 404)
    if (video.mappingId !== previous) fail('视频绑定已变更，请刷新后重试', 409)
    if (!['happywan', 'seedance'].includes(protocol) || typeof value !== 'string') fail('不支持此视频绑定')
    const valid = protocol === 'seedance' ? validSeedanceVideo : validPublicVideo
    if (value && !valid(value))
      fail('请使用公开 HTTPS 视频地址，不含账号、参数或签名。方舟还支持 asset:// 素材 ID。')
    const next = { ...byVideo.get(id), id, mappingId: randomUUID() }
    if (value) next[protocol + 'Video'] = value
    else delete next[protocol + 'Video']
    byVideo.set(id, mappings.save(next))
  }
  const projectRuns = (id) => [
    ...jobs.rows.filter((j) => j.projectId === id).sort((a, b) => b.created - a.created),
    ...(projects.rows.find((p) => p.id === id)?.importedRuns || []),
  ]
  const pathFor = (a) =>
    samples.some((s) => s.id === a.id) ? resolve('public/samples', a.name) : join(media, a.filename)
  function saveProject(g, revision, importedRuns, editing = false, importKey) {
    validateGraph(g)
    const available = new Map(allAssets().map((a) => [a.id, a.kind]))
    let reviewedRuns
    for (const { data } of g.nodes) {
      checkPaintMedia(data.paint, available)
      if (data.extracted && available.get(data.extracted.assetId) !== 'video') fail('找不到取帧来源视频')
      if (data.assetId && available.get(data.assetId) !== (data.kind === 'result' ? 'video' : data.kind))
        fail('请检查素材类型或重新导入素材')
      if (data.finalized || data.takeNotes || data.timeNotes) {
        reviewedRuns ??= new Map(
          [...projectRuns(g.id), ...(importedRuns || [])]
            .filter((r) => r.status === 'completed' && available.get(r.assetId) === 'video')
            .map((r) => [r.id, r.nodeId]),
        )
        const reviewed = [...Object.keys(data.takeNotes || {}), ...Object.keys(data.timeNotes || {})]
        if (data.finalized) reviewed.push(data.runId)
        if (reviewed.some((id) => id !== ORIGINAL && reviewedRuns.get(id) !== data.owner))
          fail('定稿或备注找不到对应的镜头版本，请刷新后再试', 409)
      }
    }
    const current = projects.rows.find((p) => p.id === g.id)
    if ((current?.revision ?? 0) !== revision) fail('另一窗口已更新这个画布。请先导出备份，再刷新页面。', 409)
    if (!current) g = recordOriginals(g, allAssets(), importedRuns || [], 'import')
    if (g.shotOrder !== undefined && !Array.isArray(g.shotOrder)) fail('时间线顺序无效')
    // Older clients omit shotOrder. Only an explicit empty array resets it.
    const order = g.shotOrder ?? current?.shotOrder
    const clean = {
      id: g.id,
      name: g.name.trim().slice(0, 100),
      ...(order && { shotOrder: timelineOrder(g, order) }),
      nodes: g.nodes.map((n) => ({ id: n.id, position: n.position, data: n.data, type: 'studio' })),
      edges: g.edges.map(({ id, source, target }) => ({ id, source, target })),
      revision: revision + 1,
      updated: Date.now(),
      importedRuns: current?.importedRuns ?? importedRuns,
      importKey: current?.importKey ?? importKey,
    }
    if (editing && current && current.nodes.length) snapshots.checkpoint(current)
    projects.save(clean)
    return publicGraph(clean)
  }
  function publicGraph({ importedRuns, importKey, ...graph }) {
    return graph
  }
  function importProject(body) {
    const key = body?.importKey
    if (key !== undefined) {
      if (typeof key !== 'string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(key))
        fail('导入编号无效，请重新选择工程')
      // A response may be lost after the atomic file rename. A retry of that
      // import must not duplicate the graph or overwrite edits made since.
      const committed = projects.rows.find((project) => project.importKey === key)
      if (committed) return publicGraph(committed)
    }
    const { graph, restored } = restoreProject(body, allAssets())
    return saveProject(graph, 0, restored, false, key)
  }
  if (!projects.rows.length && !storageIssues.some((file) => file.startsWith('projects/')))
    saveProject(
      template(
        cases.find((c) => c.key === 'pair'),
        uid(),
      ),
      0,
    )

  // Asset metadata can survive a partial restore of data/media. Check bytes
  // before reusing a local file instead of treating the index as proof.
  async function intact(asset) {
    try {
      const file = pathFor(asset)
      const info = statSync(file)
      if (!info.isFile() || info.size !== asset.size) return false
      if (samples.some((s) => s.id === asset.id)) return true
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(file)) hash.update(chunk)
      return hash.digest('hex') === asset.id
    } catch {
      return false
    }
  }
  async function verifyAssets(ids) {
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)))
      fail('工程包素材编号无效')
    const known = new Map(assets.rows.map((asset) => [asset.id, asset]))
    const verified = []
    for (const id of new Set(ids)) {
      const asset = known.get(id)
      if (asset && (await intact(asset))) verified.push(id)
    }
    return verified
  }
  // Quotas cover indexed, content-addressed media, excluding built-in samples.
  // A missing file retains its reservation so repair does not charge it twice.
  function reservedBytes(a) {
    if (!a) return 0
    if (Number.isSafeInteger(a.size) && a.size >= 0) return a.size
    return statSync(pathFor(a), { throwIfNoEntry: false })?.size || 0
  }
  function quota() {
    const limitBytes = quotaMiB() * 1024 ** 2 || null
    const usedBytes = assets.rows.reduce((total, a) => total + reservedBytes(a), 0)
    return {
      usedBytes,
      limitBytes,
      availableBytes: limitBytes === null ? null : Math.max(0, limitBytes - usedBytes),
    }
  }
  function checkQuota(size, id) {
    if (!Number.isSafeInteger(size) || size < 0) fail('无效的素材大小')
    if (!quotaMiB()) return
    const added = size - reservedBytes(id && assets.rows.find((a) => a.id === id))
    if (added <= 0) return
    const { availableBytes } = quota()
    if (added > availableBytes) {
      const message =
        '素材配额不足，当前剩余 ' +
        availableBytes.toLocaleString('en-US') +
        ' 字节。请联系团队管理员增加配额后重试。'
      // Polling a completed job again cannot fix this. A member can resume
      // downloading the same job manually after the admin raises the quota.
      throw Object.assign(new Error(message), { status: 507, terminal: true })
    }
  }
  async function addAsset(buffer, name, generated = false, expected = undefined) {
    const ext = name
      .split('.')
      .pop()
      .toLowerCase()
      .replace(/^jpeg$/, 'jpg')
    if (!Object.hasOwn(formats, ext)) fail('支持 PNG、JPEG、WebP、MP4、MOV、WAV 和 MP3')
    const [mime, ...codecs] = formats[ext],
      kind = mime.split('/')[0]
    const limit = kind === 'image' ? 30 : 15
    if (!buffer.length || (!generated && buffer.length > limit * 1024 ** 2))
      fail('文件为空或超过 ' + limit + ' MiB')
    const id = createHash('sha256').update(buffer).digest('hex')
    if (expected !== undefined && id !== expected) fail('素材校验失败，请检查工程包')
    const filename = id + '.' + ext
    const path = join(media, filename)
    const existing = assets.rows.find((a) => a.id === id)
    if (existing) {
      if (existing.kind !== kind || existing.mime !== mime) fail('文件扩展名和已保存的同一素材不同')
      if (await intact(existing)) return existing
    }
    checkQuota(buffer.length, id)
    const temp = join(media, uid() + '.' + ext)
    writeFileSync(temp, buffer, { mode: 0o600 })
    try {
      const { stdout } = await promisify(execFile)(
        process.env.FFPROBE || 'ffprobe',
        [
          '-v',
          'error',
          '-protocol_whitelist',
          'file',
          '-format_whitelist',
          'png_pipe,jpeg_pipe,webp_pipe,mov,wav,mp3,image2',
          '-show_entries',
          'format=duration,format_name:stream=codec_type,codec_name,width,height,duration',
          '-of',
          'json',
          temp,
        ],
        { timeout: 15000 },
      ).catch((e) =>
        fail(
          e.code === 'ENOENT' ? '请安装 FFmpeg 或配置 FFPROBE 路径' : '无法读取媒体，请检查文件格式与编码',
        ),
      )
      const info = JSON.parse(stdout)
      const stream = info.streams?.find((s) => s.codec_type === (kind === 'audio' ? 'audio' : 'video'))
      if (
        !stream ||
        (codecs.length && !codecs.includes(stream.codec_name)) ||
        (kind === 'audio' && info.format.format_name !== ext) ||
        (kind === 'video' && !info.format.format_name.includes('mov'))
      )
        fail('文件内容与格式不匹配，视频需使用 H.264 或 H.265')
      const duration = kind === 'image' ? undefined : Number(info.format.duration || stream.duration)
      if (
        kind !== 'image' &&
        (!Number.isFinite(duration) || (!generated && (duration < 2 || duration > 15.001)))
      )
        fail('音视频必须为 2 到 15 秒')
      const asset = {
        id,
        name,
        filename,
        title: name.replace(/\.[^.]+$/, ''),
        mime,
        kind,
        size: buffer.length,
        url: '/media/' + filename,
        duration,
        width: stream.width,
        height: stream.height,
        created: Date.now(),
        generated,
      }
      // Parallel candidates may finish with identical content.
      const known = assets.rows.find((a) => a.id === id)
      if (known && known !== existing && (await intact(known))) return known
      // Other uploads and quota edits can finish while ffprobe is running.
      // Keep this last check, rename and metadata write synchronous together.
      checkQuota(buffer.length, id)
      renameSync(temp, path)
      if (existing)
        return assets.save({
          ...asset,
          name: existing.name,
          title: existing.title,
          created: existing.created,
          generated: existing.generated,
        })
      return assets.save(asset)
    } finally {
      const { unlink } = await import('node:fs/promises')
      await unlink(temp).catch(() => {})
    }
  }
  const inspectMedia = (files) => missingMedia(files, allAssets(), intact)
  const snapshots = createSnapshots(
    collection('snapshots'),
    projects,
    projectRuns,
    publicGraph,
    saveProject,
    inspectMedia,
  )
  return {
    storageIssues,
    inspectMedia,
    snapshots,
    media,
    projects,
    jobs,
    queues,
    allAssets,
    linkVideo,
    projectRuns,
    saveProject,
    saveEdit: (g, revision) => saveProject(g, revision, undefined, true),
    importProject,
    publicGraph,
    pathFor,
    verifyAssets,
    quota,
    checkQuota,
    addAsset,
  }
}
