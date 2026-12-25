import { resolveRoles, rolePrompt, validMode, validRole } from './videoRoles.mjs'
import { validCues, validCueVariants } from './cues.mjs'
import { validFrameNotes } from './rework.mjs'

export const defaults = { ratio: '16:9', duration: 5, steps: 12, seed: 3100 }
export const ratios = ['16:9', '9:16', '1:1', '4:3', '3:4']
export const paintSizes = [
  '1024x1024',
  '1024x1536',
  '1536x1024',
  '1024x1792',
  '1792x1024',
  '512x512',
  '256x256',
]
export const paintPromptLimit = 4000
export const paintVersionLimit = 50
export const list = {
  boat: {
    name: 'boat.png',
    title: '红色纸船',
    kind: 'image',
    mime: 'image/png',
    width: 1672,
    height: 941,
    size: 2025865,
  },
  canal: {
    name: 'canal.png',
    title: '江南水巷',
    kind: 'image',
    mime: 'image/png',
    width: 1672,
    height: 941,
    size: 2598767,
  },
  motion: {
    name: 'motion.mp4',
    title: '漂流运镜',
    kind: 'video',
    mime: 'video/mp4',
    width: 672,
    height: 384,
    duration: 5,
    size: 750139,
  },
  lake: { name: 'lake.wav', title: '湖面水声', kind: 'audio', mime: 'audio/wav', duration: 5, size: 640078 },
}
export const samples = Object.entries(list).map(([id, item]) => ({
  ...item,
  id,
  url: '/samples/' + item.name,
}))
export const labels = { image: '图', video: '视频', audio: '音频', text: '文本' }
// WebCrypto.randomUUID is unavailable over plain HTTP on a LAN. This fallback
// is for canvas IDs only. Session IDs are always minted by the server.
export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}
export function node(id, x, y, data) {
  return { id, type: 'studio', position: { x, y }, data }
}
export function generator(id, resultId, x, y, prompt = '', ratio = defaults.ratio) {
  return [
    node(id, x, y, { kind: 'generate', title: '视频生成', prompt, ...defaults, ratio }),
    node(resultId, x + 490, y + 106, { kind: 'result', title: '生成结果', owner: id }),
  ]
}
export function edge(source, target) {
  return { id: source + '~' + target, source, target }
}
export function template(item, id = uid(), name = '') {
  const base = { id, name: name || item?.title || '未命名画布', nodes: [], edges: [] }
  if (!item) return base
  const gen = uid(),
    result = uid()
  item.files.forEach((file, i) => {
    const asset = samples.find((a) => a.name === file)
    const source = uid()
    base.nodes.push(
      node(source, 0, 137 + (i - (item.files.length - 1) / 2) * 276, {
        title: asset.title,
        kind: asset.kind,
        assetId: asset.id,
      }),
    )
    base.edges.push(edge(source, gen))
  })
  base.nodes.push(...generator(gen, result, 424, 0, item.prompt, item.ratio))
  base.edges.push(edge(gen, result))
  return base
}
// Job IDs cannot contain "@". V0 always points at the original result asset,
// even if a generated file happens to have the very same bytes.
export const EMPTY = '@empty'
export const ORIGINAL = '@original'
export function pinned(data, runs) {
  if (data.runId) return data.runId
  const keep = data.keepUntilNext
  if (!keep) return
  const latest = runs.find((r) => r.nodeId === data.owner && r.status === 'completed' && r.assetId)
  if (latest?.id === keep.latest) return keep.selected
}
export function output(data, runs) {
  const id = pinned(data, runs)
  if (id === ORIGINAL || id === EMPTY) return
  return runs.find(
    (r) => r.nodeId === data.owner && r.status === 'completed' && r.assetId && (!id || r.id === id),
  )
}
export function selectVersion(runId) {
  return { runId, keepUntilNext: undefined }
}
// A final cut is an explicit pin that survives future generations. Notes
// belong to the take ID, never the file hash (identical files can be separate takes).
export function reviewTake(data, id, patch) {
  const notes = { ...data.takeNotes }
  const current = Object.hasOwn(notes, id) ? notes[id] : {}
  const { favorite, note } = { ...current, ...patch }
  if (favorite || note) {
    return { takeNotes: { ...notes, [id]: { ...(favorite && { favorite: true }), ...(note && { note }) } } }
  }
  delete notes[id]
  return { takeNotes: Object.keys(notes).length ? notes : undefined }
}
export function finalizeVersion(runId, finalized = true) {
  if (!runId || runId === EMPTY) throw Error('请先选择可用成片')
  // Unlocking keeps the same take selected until the next successful render.
  return { ...selectVersion(runId), finalized: finalized || undefined }
}

export function shotVersions(data, runs, assets) {
  const versions = []
  const active = output(data, runs)?.id || (data.assetId ? ORIGINAL : EMPTY)
  const fixed = pinned(data, runs)
  let number = 0
  const add = (id, assetId, run) => {
    const asset = assets.find((a) => a.id === assetId && a.kind === 'video')
    if (!asset) return
    const label = run ? 'V' + ++number : 'V0 原版'
    const info = data.takeNotes && Object.hasOwn(data.takeNotes, id) ? data.takeNotes[id] : undefined
    versions.push({
      id,
      label,
      asset,
      run,
      current: active === id,
      pinned: fixed === id,
      finalized: !!data.finalized && fixed === id,
      favorite: !!info?.favorite,
      note: info?.note,
    })
  }
  if (data.assetId) add(ORIGINAL, data.assetId)
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i]
    if (r.nodeId === data.owner && r.status === 'completed' && r.assetId) add(r.id, r.assetId, r)
  }
  return versions
}
export function inputs(graph, id, assets, runs) {
  const count = { image: 0, audio: 0, video: 0, text: 0 }
  return graph.edges
    .filter((e) => e.target === id)
    .map((e) => {
      const data = graph.nodes.find((n) => n.id === e.source).data
      const kind = data.kind === 'result' ? 'video' : data.kind
      const label = labels[kind] + ++count[kind]
      // A pending image has a numbered slot, but never supplies a stale or
      // guessed reference. Only the explicitly selected version is submitted.
      const id = data.kind === 'result' ? output(data, runs)?.assetId || data.assetId : data.assetId
      const asset = id ? assets.find((a) => a.id === id) : undefined
      return { label, kind, source: e.source, title: data.title, text: data.text, asset }
    })
}
export const resolutions = ['480p', '720p', '1080p']
export function ltxBackgroundEnabled(imageCount, checked = false) {
  return imageCount === 5 || (imageCount >= 2 && imageCount < 5 && checked === true)
}
export function assemble(graph, id, assets, runs, protocol = '') {
  const data = graph.nodes.find((n) => n.id === id).data
  const { prompt, ratio, duration, steps, seed } = data
  const msr = protocol === 'ltx-msr'
  const resolution = msr ? (data.ltxResolution ?? '480p') : data.resolution
  const refs = inputs(graph, id, assets, runs)
  // Preserve the effective roles in explicit-mode takes for history and replay.
  // Legacy automatic shots keep the same input shape across upgrades.
  const explicit = data.videoMode && data.videoMode !== 'auto'
  const selected =
    explicit ||
    refs.some(
      (r) =>
        r.kind !== 'text' &&
        data.videoRoles &&
        Object.hasOwn(data.videoRoles, r.source) &&
        data.videoRoles[r.source] !== 'auto',
    )
  const roles = selected
    ? resolveRoles(protocol, data.videoMode, refs, data.videoRoles, data.ltxBackground)
    : undefined
  const background = ltxBackgroundEnabled(
    refs.filter((r) => r.kind === 'image').length,
    data.ltxBackground || (!!roles && Object.values(roles).includes('background')),
  )
  const texts = refs
    .filter((r) => r.kind === 'text')
    .map((r) => r.text?.trim())
    .filter(Boolean)
  return {
    prompt: [...texts, prompt.trim()].filter(Boolean).join('\n\n'),
    ratio,
    duration,
    steps: msr ? (resolution === '960p' ? 11 : 8) : steps,
    seed,
    ...(resolution !== undefined && { resolution }),
    ...(msr && background && { ltxBackground: true }),
    ...(explicit && { videoMode: data.videoMode }),
    files: refs
      .filter((r) => r.kind !== 'text')
      .map((r) => ({
        id: r.asset?.id,
        label: r.label,
        title: r.title,
        ...(roles?.[r.source] && { role: roles[r.source] }),
        ...(['seedance', 'happywan'].includes(protocol) &&
          r.asset?.mappingId && { mappingId: r.asset.mappingId }),
      })),
  }
}
export function check(input, assets, textOnly = false, protocol = '') {
  const { prompt, ratio, duration, steps, seed, files } = input
  if (!prompt) return '请填写提示词或连接文本节点'
  if (/【缺少(?:图|视频|音频)\d+】/.test(prompt)) return '提示词有已断开的引用，请替换「【缺少…】」标记'
  const allowed = protocol === 'ltx-msr' ? ['480p', '960p'] : resolutions
  if (input.resolution !== undefined && !allowed.includes(input.resolution)) return '请检查视频分辨率'
  if (!ratios.includes(ratio)) return '请检查画幅比例'
  if (!Number.isInteger(duration) || duration < 4 || duration > 15) return '时长应为 4 到 15 秒的整数'
  if (!Number.isSafeInteger(steps) || steps < 2) return '推理步数至少为 2，且须为整数'
  if (!Number.isSafeInteger(seed) || seed < 0) return '种子应为非负安全整数'
  if (textOnly && !files.length) return ''
  if (!files.length || files.length > 12) return '请连接 1 到 12 份参考素材'
  const counts = { image: 0, video: 0, audio: 0 },
    time = { video: 0, audio: 0 }
  for (const f of files) {
    const a = assets.find((a) => a.id === f.id)
    if (!a) return f.label + ' 尚无可用素材'
    if (a.size > (a.kind === 'image' ? 30 : 15) * 1024 ** 2) return f.label + ' 超过大小限制，请先压缩'
    counts[a.kind]++
    if (a.kind !== 'image') {
      if (!a.duration || a.duration < 2 || a.duration > 15.001) return f.label + ' 需要 2 到 15 秒'
      time[a.kind] += a.duration
    }
  }
  if (!counts.image && !counts.video) return '音频需要搭配图片或视频'
  if (counts.image > 9 || counts.video > 3 || counts.audio > 3) return '最多 9 张图、3 段视频和 3 段音频'
  if (time.video > 15.001 || time.audio > 15.001) return '视频、音频各自的总时长不能超过 15 秒'
  return ''
}
export function fields(input) {
  return {
    prompt: rolePrompt(input),
    aspect_ratio: input.ratio,
    short_edge: '768',
    fps: '24',
    num_inference_steps: String(input.steps),
    seed: String(input.seed),
    flow_shift: '12',
    extra_params: JSON.stringify({ task: 'ref2va', duration: input.duration, audio_flow_shift: 3 }),
  }
}
export function fileKey(files) {
  return files.length === 1 && files[0].kind === 'image' ? 'input_reference' : 'input_references'
}
export function canLink(graph, source, target) {
  const from = graph.nodes.find((n) => n.id === source),
    to = graph.nodes.find((n) => n.id === target)
  if (!from || !to || to.data.kind !== 'generate' || from.data.kind === 'generate' || source === target)
    return false
  if (graph.edges.some((e) => e.source === source && e.target === target)) return false
  const visited = new Set([target])
  for (const id of visited) for (const e of graph.edges) if (e.source === id) visited.add(e.target)
  return !visited.has(source)
}
export const validId = (s) => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(s)
export const TAKE_NOTE_LIMIT = 500
function validPaint(d) {
  const p = d.paint
  if (p === undefined) return true
  const inputs = (v) =>
    typeof v?.prompt === 'string' && v.prompt.length <= paintPromptLimit && paintSizes.includes(v.size)
  const snapshot = (v, name) =>
    inputs(v) &&
    v.prompt.trim() &&
    typeof v.model === 'string' &&
    v.model.trim() &&
    v.model.length <= 256 &&
    !/[\x00-\x1f\x7f]/.test(v.model) &&
    validId(v[name]) &&
    Object.keys(v).length === 4
  return (
    d.kind === 'image' &&
    d.extracted === undefined &&
    inputs(p) &&
    Object.keys(p).every((k) => ['prompt', 'size', 'versions', 'job'].includes(k)) &&
    Array.isArray(p.versions) &&
    p.versions.length <= paintVersionLimit &&
    p.versions.every((v) => snapshot(v, 'assetId')) &&
    new Set(p.versions.map((v) => v.assetId)).size === p.versions.length &&
    (p.versions.length ? p.versions.some((v) => v.assetId === d.assetId) : d.assetId === undefined) &&
    (p.job === undefined || (p.versions.length < paintVersionLimit && snapshot(p.job, 'id')))
  )
}

// Pending requests are local to their original project. Copies carry only
// the editable draft and completed versions, never a handle that can be polled.
export function detachedPaint(paint) {
  const { prompt, size, versions } = paint
  return { prompt, size, versions: versions.map((v) => ({ ...v })) }
}
export function checkPaintMedia(paint, available) {
  if (paint?.versions.some((v) => available.get(v.assetId) !== 'image'))
    throw Error('图像生成卡的历史图片丢失或类型不匹配，请检查本地素材')
}
function validOriginalReference(d) {
  const ref = d.originalReference
  if (ref === undefined) return true
  const token = (s) => typeof s === 'string' && /^[0-9a-f]{16}$/.test(s)
  return (
    d.kind === 'result' &&
    !!d.assetId &&
    ref !== null &&
    typeof ref === 'object' &&
    Object.keys(ref).length === 7 &&
    ['import', 'confirmed'].includes(ref.source) &&
    [ref.prompt, ref.ratio, ref.duration, ref.steps, ref.seed].every(token) &&
    Array.isArray(ref.files) &&
    ref.files.every((f) => token(f?.id) && token(f?.label) && Object.keys(f).length === 2)
  )
}
function validReview(d) {
  if (d.finalized === undefined && d.takeNotes === undefined) return true
  if (d.kind !== 'result') return false
  if (
    d.finalized !== undefined &&
    (typeof d.finalized !== 'boolean' || (d.finalized && (!d.runId || d.runId === EMPTY || d.keepUntilNext)))
  )
    return false
  const notes = d.takeNotes
  return (
    notes === undefined ||
    (notes !== null &&
      typeof notes === 'object' &&
      !Array.isArray(notes) &&
      Object.entries(notes).every(
        ([id, info]) =>
          (id === ORIGINAL ? !!d.assetId : validId(id)) &&
          info !== null &&
          typeof info === 'object' &&
          !Array.isArray(info) &&
          Object.keys(info).every((k) => k === 'favorite' || k === 'note') &&
          (info.favorite === undefined || typeof info.favorite === 'boolean') &&
          (info.note === undefined || (typeof info.note === 'string' && info.note.length <= TAKE_NOTE_LIMIT)),
      ))
  )
}
export function validateGraph(g) {
  if (
    !validId(g.id) ||
    typeof g.name !== 'string' ||
    !g.name.trim() ||
    !Array.isArray(g.nodes) ||
    !Array.isArray(g.edges)
  )
    throw Error('画布格式错误')
  const ids = new Set()
  const imageJobs = new Set()
  for (const n of g.nodes) {
    const d = n.data
    if (
      (d.usage !== undefined && (d.kind !== 'generate' || !['trial', 'off'].includes(d.usage))) ||
      (d.branchOf !== undefined && (d.kind !== 'generate' || !validId(d.branchOf) || d.branchOf === n.id))
    )
      throw Error('镜头用途或试验来源无效')
    if (d.videoProfileId !== undefined && (d.kind !== 'generate' || !validId(d.videoProfileId)))
      throw Error('视频模型连接编号无效')
    if (d.videoMode !== undefined && (d.kind !== 'generate' || !validMode(d.videoMode)))
      throw Error('视频生成模式无效')
    if (
      d.videoRoles !== undefined &&
      (d.kind !== 'generate' ||
        !d.videoRoles ||
        typeof d.videoRoles !== 'object' ||
        Array.isArray(d.videoRoles) ||
        Object.keys(d.videoRoles).length > 256 ||
        Object.entries(d.videoRoles).some(([source, role]) => !validId(source) || !validRole(role)))
    )
      throw Error('视频素材角色无效')
    if (!validPaint(d)) throw Error('图像生成卡的提示词、尺寸、版本或任务无效')
    if (d.paint?.job) {
      if (imageJobs.has(d.paint.job.id)) throw Error('同一个图像任务不能绑定多张卡片')
      imageJobs.add(d.paint.job.id)
    }
    if (
      d.caption !== undefined &&
      (d.kind !== 'generate' || typeof d.caption !== 'string' || d.caption.length > 1000)
    )
      throw Error('字幕必须是 1000 字以内的文本')
    if (d.cues !== undefined && (d.kind !== 'generate' || !validId(d.cues?.assetId) || !validCues(d.cues)))
      throw Error('逐句字幕无效，请检查文本长度、帧范围与重叠')
    if (d.cueVariants !== undefined && (d.kind !== 'generate' || !validCueVariants(d.cueVariants, validId)))
      throw Error('版本字幕无效，请检查来源文件、字幕和打点')
    if (!validReview(d)) throw Error('定稿、收藏或版本备注无效')
    if (
      d.marker !== undefined &&
      (!['plum', 'amber', 'mint', 'rose', 'blue'].includes(d.marker?.color) ||
        typeof d.marker.label !== 'string' ||
        !d.marker.label.trim() ||
        d.marker.label.length > 24)
    )
      throw Error('颜色标签无效')
    if (!validFrameNotes(d, validId, ORIGINAL)) throw Error('画面批注无效，请检查版本、帧数、字数与重复项')
    if (!validOriginalReference(d)) throw Error('原片输入参照无效')
    if (
      d.cuts !== undefined &&
      (d.kind !== 'generate' ||
        !Array.isArray(d.cuts) ||
        d.cuts.length > 500 ||
        d.cuts.some(
          (cut) =>
            !validId(cut?.assetId) ||
            !Number.isFinite(cut.start) ||
            !Number.isFinite(cut.end) ||
            cut.start < 0 ||
            cut.start >= cut.end,
        ))
    )
      throw Error('镜头裁切范围无效')
    if (
      (d.runId !== undefined &&
        (d.kind !== 'result' ||
          (d.runId === EMPTY ? !!d.assetId : d.runId === ORIGINAL ? !d.assetId : !validId(d.runId)))) ||
      (d.keepUntilNext !== undefined &&
        (d.kind !== 'result' ||
          !validId(d.keepUntilNext?.latest) ||
          (d.keepUntilNext.selected === EMPTY
            ? !!d.assetId
            : d.keepUntilNext.selected === ORIGINAL
              ? !d.assetId
              : !validId(d.keepUntilNext.selected))))
    )
      throw Error('视频版本选择无效')
    if (
      d.extracted !== undefined &&
      (d.kind !== 'image' ||
        !validId(d.extracted?.assetId) ||
        !Number.isSafeInteger(d.extracted?.index) ||
        d.extracted.index < 0 ||
        !Number.isFinite(d.extracted?.time) ||
        d.extracted.time < 0)
    )
      throw Error('取帧来源无效')
    if (
      d.frame !== undefined &&
      (!validId(d.frame?.id) ||
        typeof d.frame.name !== 'string' ||
        !d.frame.name.trim() ||
        d.frame.name.length > 80)
    )
      throw Error('分组信息无效')
    if (
      d.scene &&
      (typeof d.scene.name !== 'string' ||
        typeof d.scene.id !== 'string' ||
        !Number.isInteger(d.scene.index) ||
        ![d.scene.x, d.scene.y].every(Number.isFinite))
    )
      throw Error('场次信息无效')
    if (
      d.shot &&
      (d.kind !== 'generate' ||
        typeof d.shot.code !== 'string' ||
        typeof d.shot.sourceModel !== 'string' ||
        typeof d.shot.mode !== 'string' ||
        !Number.isFinite(d.shot.start) ||
        !Number.isFinite(d.shot.end))
    )
      throw Error('分镜草稿无效')
    if (
      !validId(n.id) ||
      ids.has(n.id) ||
      !Number.isFinite(n.position.x) ||
      !Number.isFinite(n.position.y) ||
      typeof d.title !== 'string' ||
      !['image', 'video', 'audio', 'text', 'generate', 'result'].includes(d.kind) ||
      (d.kind === 'result' && (!validId(d.owner) || (d.assetId !== undefined && !validId(d.assetId)))) ||
      (d.kind !== 'result' && d.owner !== undefined) ||
      (d.kind === 'generate' &&
        (typeof d.prompt !== 'string' ||
          typeof d.ratio !== 'string' ||
          (d.resolution !== undefined && !resolutions.includes(d.resolution)) ||
          (d.ltxResolution !== undefined && !['480p', '960p'].includes(d.ltxResolution)) ||
          (d.ltxBackground !== undefined && typeof d.ltxBackground !== 'boolean') ||
          ![d.seed, d.duration, d.steps].every(Number.isFinite))) ||
      (d.kind === 'text' && typeof d.text !== 'string') ||
      (['image', 'video', 'audio'].includes(d.kind) && !d.paint && !validId(d.assetId))
    )
      throw Error('无效节点')
    ids.add(n.id)
  }
  const results = g.nodes.filter((n) => n.data.kind === 'result')
  const generators = g.nodes.filter((n) => n.data.kind === 'generate')
  // Storyboard drafts hold the shot itself. Reserve result space only on the first run.
  if (
    new Set(results.map((n) => n.data.owner)).size !== results.length ||
    results.some((r) => !generators.some((n) => n.id === r.data.owner))
  )
    throw Error('生成节点与结果不匹配')
  const rest = []
  for (const gen of generators) {
    const out = results.find((n) => n.data.owner === gen.id)
    if (!out && gen.data.shot) continue
    if (!out || !g.edges.some((e) => e.source === gen.id && e.target === out.id)) throw Error('缺少结果连线')
    rest.push(edge(gen.id, out.id))
  }
  for (const e of g.edges) {
    if (e.id !== edge(e.source, e.target).id) throw Error('无效连接')
    if (results.some((n) => n.id === e.target)) continue
    if (!canLink({ ...g, edges: rest }, e.source, e.target)) throw Error('连接重复或存在循环')
    rest.push(e)
  }
  if (g.edges.length !== rest.length) throw Error('重复的结果连线')
}
