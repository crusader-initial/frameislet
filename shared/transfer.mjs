// Portable *source* manifests are data, not native project JSON. Whitelist the
// fields we understand and allocate every local ID ourselves before upload.
import { ORIGINAL, edge, labels, node, ratios, template, uid, validateGraph } from './graph.mjs'
import { commitSheet, parseSheet, reviewSheet, shotColumns } from './storyboard.mjs'
import { sourceOnlyTake } from './archive.mjs'

const MiB = 1024 ** 2
const order = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' }).compare
const basename = (path) => path.split('/').at(-1)
const stem = (path) => basename(path).replace(/\.[^.]+$/, '')
const key = (s) => s.normalize('NFC').trim().toLowerCase()
function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('清单条目应为对象')
  return value
}
function list(value, max, label) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > max) throw Error(label + '应为最多 ' + max + ' 项的列表')
  return value
}
function text(value, max = 200) {
  if (value === undefined) return ''
  if (typeof value !== 'string' || value.length > max || value.includes('\0'))
    throw Error('清单字段类型或长度无效')
  return value
}
function pathOf(path) {
  if (
    !text(path, 1024).trim() ||
    /[\\:\x00-\x1f\x7f?#]/.test(path) ||
    path.split('/').some((part) => !part.trim() || part === '..' || part === '.' || part.length > 255)
  )
    throw Error('清单只能引用本地相对路径，请检查文件名、网址或上级目录')
  return path.normalize('NFC')
}
function kindOf(path) {
  if (/\.(png|jpe?g|webp)$/i.test(path)) return 'image'
  if (/\.(mp4|mov)$/i.test(path)) return 'video'
  if (/\.(wav|mp3)$/i.test(path)) return 'audio'
}
function indexMedia(files) {
  const media = new Map(),
    names = new Map()
  let bytes = 0
  for (const file of list(files, 2000, '素材')) {
    const path = pathOf(object(file).path),
      kind = kindOf(path)
    if (!kind) throw Error('不支持的素材格式：' + path)
    const generated = /\.mp4$/i.test(path)
    const limit = generated ? 512 : kind === 'image' ? 30 : 15
    if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > limit * MiB)
      throw Error(path + ' 为空或超过 ' + limit + ' MiB')
    bytes += file.size
    if (bytes > 2048 * MiB) throw Error('素材合计超过 2 GiB，请按场次拆分')
    const name = basename(path)
    if (media.has(path)) throw Error('素材路径重复：' + path)
    media.set(path, { id: uid(), name, generated, path })
    names.set(name, names.has(name) ? null : path)
  }
  return { media, names }
}

function manifestShots(manifest, warn) {
  const m = object(manifest)
  if (m.format !== 'frameislet-transfer' || m.version !== 1) throw Error('请使用 frameislet-transfer v1 清单')
  if (m.source !== undefined && !['xiaoyunque', 'libtv', 'generic'].includes(m.source))
    throw Error('来源应为 xiaoyunque、libtv 或 generic')
  for (const line of list(m.warnings, 500, '原平台说明')) warn(text(line, 1024))
  return list(m.shots, 1000, '镜头').map((item, index) => {
    const s = object(item)
    const code = text(s.code, 80).trim(),
      title = text(s.title).trim()
    if (!code && !title) throw Error('第 ' + (index + 1) + ' 镜需要镜号或名称')
    const who = code || title
    const shot = {
      code,
      title,
      scene: text(s.scene, 120).trim(),
      line: text(s.line, 8000),
      prompt: text(s.prompt, 32000),
      refs: list(s.refs, 100, '参考'),
      from: list(s.from, 100, '上游镜号'),
      group: s.group,
      x: s.x,
      y: s.y,
      takes: [s.original, ...list(s.versions, 100, '其他版本')],
      selected: s.selected,
    }
    if (
      s.selected !== undefined &&
      (!Number.isSafeInteger(s.selected) || s.selected < 0 || s.selected >= shot.takes.length)
    )
      throw Error(who + ' 的选版编号无效，0 表示原片，1 表示第一个其他版本')
    if (s.duration !== undefined) {
      if (!Number.isFinite(s.duration) || s.duration <= 0) throw Error(who + ' 的时长应为正数')
      shot.duration = String(Math.min(15, Math.max(4, Math.round(s.duration))))
      if (Number(shot.duration) !== s.duration)
        warn(who + ' 原时长 ' + s.duration + ' 秒，生成时长调整为 ' + shot.duration + ' 秒，已有成片不裁切')
    }
    if (s.ratio) {
      shot.ratio = ratios.includes(text(s.ratio)) ? s.ratio : '16:9'
      if (shot.ratio !== s.ratio) warn(who + ' 的画幅 ' + s.ratio + ' 不受支持，已使用 16:9')
    }
    return shot
  })
}

// Match a whole shot code, never K01 inside K010. With no sheet only infer
// conventional shot codes. Do not turn random camera filenames into shots.
function matchFiles(media, csv, warn) {
  const rows = csv ? parseSheet(csv) : []
  if (rows.some((r) => r.code?.length > 80)) throw Error('镜号请使用 80 字以内的文本')
  if (rows.some((r) => r.id || r.base)) warn('将新建画布，已忽略 CSV 原镜头 ID 和基线')
  const shots = rows.map((r) => ({ ...r, code: (r.code || '').trim(), refs: [], takes: [], from: [] }))
  const byCode = new Map(shots.filter((s) => s.code).map((s) => [key(s.code), s]))
  const pattern = csv
    ? [...byCode.keys()]
        .sort((a, b) => b.length - a.length)
        .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('|')
    : '(?:[a-uw-z]|shot|sh)\\d{1,4}[a-z]?'
  if (!pattern) return shots
  const token = new RegExp('(?:^|[^a-z0-9])(' + pattern + ')(?=$|[^a-z0-9])', 'gi')
  const duplicates = new Set()
  for (const path of [...media.keys()].sort(order)) {
    const base = key(stem(path)),
      folder = key(path.split('/').at(-2) || '')
    const codes = new Set([base, folder].flatMap((s) => Array.from(s.matchAll(token), (m) => m[1])))
    if (codes.size > 1) warn(path + ' 匹配到多个镜号，保留为独立素材')
    if (codes.size !== 1) continue
    const [code] = codes
    if (!byCode.has(code)) {
      if (csv) continue
      const shot = { code: code.toUpperCase(), refs: [], takes: [], from: [] }
      shots.push(shot)
      byCode.set(code, shot)
    }
    const shot = byCode.get(code)
    const number = base.match(/(?:^|[^a-z0-9])v(\d{1,3})(?=$|[^a-z0-9])/i)
    const original = /原片|成片|原版|正片|终版|(?:^|[^a-z0-9])(?:original|final|output)(?=$|[^a-z0-9])/.test(
      base,
    )
    const ref = /参考|(?:^|[^a-z0-9])ref(?:erence)?(?=$|[^a-z0-9])/.test(base)
    if (kindOf(path) !== 'video' || ref || (!original && !number)) {
      shot.refs.push(path)
      continue
    }
    const n = original ? 0 : Number(number[1])
    const id = code + '/' + n
    if (shot.takes[n] || duplicates.has(id)) {
      warn(shot.code + ' 有多个 V' + n + ' 候选，均保留为独立素材，请核对文件名')
      duplicates.add(id)
      delete shot.takes[n]
    } else shot.takes[n] = path
  }
  if (!csv) shots.sort((a, b) => order(a.code, b.code))
  return shots
}

function createBoard(shots, name) {
  if (shots.length > 1000) throw Error('每次最多导入 1000 镜')
  const graph = template(undefined, uid(), name)
  const records = shots.map((s) =>
    Object.fromEntries(shotColumns.filter((k) => s[k] !== undefined).map((k) => [k, s[k]])),
  )
  const plan = reviewSheet(graph, records)
  const conflict = plan.findIndex((p) => p.error)
  if (conflict >= 0) throw Error('第 ' + (conflict + 1) + ' 镜：' + plan[conflict].error)
  const board = commitSheet(graph, plan)
  const gens = board.nodes.filter((n) => n.data.kind === 'generate')
  const results = new Map(board.nodes.filter((n) => n.data.kind === 'result').map((n) => [n.data.owner, n]))
  const frames = new Map()
  function place(card, config, x, y, scene) {
    if (config.x !== undefined || config.y !== undefined) {
      if (![config.x, config.y].every((v) => Number.isFinite(v) && Math.abs(v) <= 1e7))
        throw Error('卡片位置无效，请检查 x 和 y')
      x = config.x
      y = config.y
    }
    card.position = { x, y }
    if (scene) card.data.scene = { ...scene, x, y }
    const group = text(config.group, 80).trim()
    if (!group) return
    if (!frames.has(group)) frames.set(group, { id: uid(), name: group })
    card.data.frame = frames.get(group)
  }
  const lookup = new Map()
  let y = 0
  for (const [i, shot] of shots.entries()) {
    const gen = gens[i],
      result = results.get(gen.id)
    place(gen, shot, 424, y, gen.data.scene)
    place(result, { group: shot.group }, gen.position.x + 490, gen.position.y + 106, gen.data.scene)
    result.data.title = (shot.code || gen.data.title) + ' · 成片'
    if (shot.code) lookup.set(key(shot.code), shot)
    Object.assign(shot, { gen, result, code: shot.code || gen.data.title })
    y = Math.max(y, gen.position.y + Math.max(780, Math.min(3, shot.refs.length) * 350 + 90))
  }
  return { board, lookup, place }
}

// Keep timeline order independent of dependencies. Visit upstream shots first
// so graph validation is also fast for long chains written in reverse order.
function upstreamOrder(shots, lookup, warn) {
  const sorted = [],
    visiting = new Set(),
    done = new Set()
  function visit(shot) {
    if (done.has(shot)) return
    visiting.add(shot)
    shot.upstream = []
    for (const code of shot.from) {
      const source = lookup.get(key(text(code, 80)))
      if (!source || visiting.has(source) || shot.upstream.includes(source)) {
        warn(
          shot.code +
            ' 已略过' +
            (!source ? '未知' : visiting.has(source) ? '循环' : '重复') +
            '的上游镜头 ' +
            code,
        )
        shot.upstream.push(null)
        continue
      }
      visit(source)
      shot.upstream.push(source)
    }
    visiting.delete(shot)
    done.add(shot)
    sorted.push(shot)
  }
  for (const shot of shots) visit(shot)
  return sorted
}

function bindTakes(shot, { resolve, emitted, versions, matches, warn, assets, place }) {
  const { code, result } = shot
  const selected = new Map()
  let index = 0
  shot.takes.forEach((path, n) => {
    if (path === undefined) return
    const file = resolve(path, 'video')
    if (!file) return
    emitted.add(file.path)
    if (!n) {
      result.data.assetId = file.id
      selected.set(n, { id: ORIGINAL, path: file.path })
    } else {
      const id = uid()
      selected.set(n, { id, path: file.path })
      versions.push({ id, nodeId: shot.gen.id, assetId: file.id, created: Date.now(), ...sourceOnlyTake() })
      if (n !== ++index) warn(code + ' 缺少部分版本，V' + n + ' 将显示为 V' + index)
    }
    matches.push({ path: file.path, code, role: n ? '版本 V' + index : 'V0 原片' })
  })
  if (shot.selected !== undefined) {
    const pin = selected.get(shot.selected)
    if (pin) result.data.runId = pin.id
    else warn(code + ' 所选的 V' + shot.selected + ' 不可用，请重新核对选版')
  }
  const active = selected.get(shot.selected) || [...selected.values()].at(-1)
  const config = active && assets.get(active.path)
  if (config) {
    place(result, config, result.position.x, result.position.y, result.data.scene)
    const title = text(config.title).trim()
    if (title) result.data.title = title
  }
}

// When a reference is missing, later inputs must never silently inherit its
// number. Show the same unresolved token as a manual disconnection.
function wireInputs(shot, mediaCard, connect, warn) {
  const before = { image: 0, video: 0, audio: 0 }
  const after = { ...before },
    rename = new Map()
  let unknown = false
  function add(kind, card) {
    if (!kind) {
      unknown = true
      return
    }
    const prior = labels[kind] + ++before[kind]
    const label = card && connect(card, shot.gen) ? labels[kind] + ++after[kind] : '【缺少' + prior + '】'
    if (label !== prior) rename.set(prior, label)
  }
  for (const [index, path] of shot.refs.entries()) {
    const card = mediaCard(path, shot, index)
    add(card?.data.kind || kindOf(path), card)
  }
  for (const source of shot.upstream) add('video', source?.result)
  const data = shot.gen.data
  data.prompt = data.prompt.replace(/【缺少(?:图|视频|音频)\d+】|(?:图|视频|音频)\d+/g, (label) =>
    unknown && !label.startsWith('【') ? '【缺少' + label + '】' : rename.get(label) || label,
  )
  if (unknown || rename.size) warn(shot.code + ' 的参考缺失或重复，请核对提示词中的素材编号')
  if (after.image > 9 || after.video > 3 || after.audio > 3 || after.image + after.video + after.audio > 12)
    warn(shot.code + ' 参考数量超过默认模型上限，生成前请精简')
}

/**
 * Read-only preview. IDs point only to supplied bytes until remapPackage maps
 * them to verified asset IDs. Never resolve a URL or schedule work here.
 */
export function buildTransfer(manifest, files, csvText = '', relinks = {}) {
  if (manifest != null && csvText) throw Error('请仅选择一份来源清单或分镜 CSV')
  const warnings = new Set(),
    missing = new Set(),
    matches = [],
    versions = []
  const warn = (s) => {
    if (s) warnings.add(s)
  }
  const { media, names } = indexMedia(files)
  const shots = manifest == null ? matchFiles(media, csvText, warn) : manifestShots(manifest, warn)
  if (shots.reduce((n, s) => n + s.from.length + s.refs.length + s.takes.filter(Boolean).length, 0) > 6000)
    throw Error('镜头的关联项超过 6000 个，请按场次拆分')
  const title = text(manifest?.name).trim() || (csvText ? '分镜表' : '迁移画布')
  const { board, lookup, place } = createBoard(shots, title)
  const assets = new Map(),
    emitted = new Set(),
    cards = new Map()
  function resolve(value, expected) {
    const path = pathOf(value)
    const replaced = Object.hasOwn(relinks, path)
    const target = replaced ? pathOf(relinks[path]) : path
    const file = media.get(target) || (!target.includes('/') && media.get(names.get(target)))
    const kind = expected || kindOf(path)
    if (!file || (kind && kindOf(file.path) !== kind)) {
      missing.add(path)
      warn((!file ? '找不到素材：' : expected ? '成片必须是视频：' : '请补充同类型素材：') + path)
      return
    }
    return file
  }
  for (const item of list(manifest?.assets, 2000, '素材清单')) {
    const file = resolve(object(item).path)
    if (!file) continue
    if (assets.has(file.path)) warn(file.path + ' 有多条素材记录，保留首条卡片信息')
    else assets.set(file.path, item)
  }
  const wires = new Set()
  function connect(source, target) {
    const wire = edge(source.id, target.id)
    if (wires.has(wire.id)) return false
    if (wires.size >= 4000) throw Error('参考连线超过 4000 条，请按场次拆分')
    wires.add(wire.id)
    board.edges.push(wire)
    return true
  }
  const takes = { resolve, emitted, versions, matches, warn, assets, place }
  for (const shot of shots) bindTakes(shot, takes)
  const looseTop = Math.max(0, ...board.nodes.map((n) => n.position.y + 1150))
  let loose = 0
  function nextSlot() {
    const n = loose++
    return [(n % 6) * 425, looseTop + Math.floor(n / 6) * 430]
  }
  for (const item of list(manifest?.texts, 1000, '文本卡')) {
    const content = text(object(item).text, 64000)
    if (!content.trim()) throw Error('文本卡内容不能为空')
    const card = node(uid(), 0, 0, { kind: 'text', title: text(item.title) || '文本', text: content })
    place(card, item, ...nextSlot())
    board.nodes.push(card)
    for (const code of list(item.to, 1000, '文本引用')) {
      const shot = lookup.get(key(text(code, 80)))
      if (shot) connect(card, shot.gen)
      else warn(card.data.title + ' 找不到目标镜号 ' + code)
    }
  }
  function mediaCard(path, shot, index) {
    const file = resolve(path)
    if (!file) return
    const kind = kindOf(file.path)
    const role = shot ? '参考' + labels[kind] : '独立素材'
    matches.push({ path: file.path, code: shot?.code || '', role })
    if (cards.has(file.path)) return cards.get(file.path)
    const config = assets.get(file.path) || {}
    const card = node(uid(), 0, 0, { kind, title: text(config.title) || stem(file.path), assetId: file.id })
    if (shot) {
      const { x, y } = shot.gen.position
      place(card, config, x - 415 * (1 + Math.floor(index / 3)), y + (index % 3) * 350, shot.gen.data.scene)
    } else place(card, config, ...nextSlot())
    emitted.add(file.path)
    cards.set(file.path, card)
    board.nodes.push(card)
    return card
  }
  for (const shot of upstreamOrder(shots, lookup, warn)) wireInputs(shot, mediaCard, connect, warn)
  for (const path of media.keys()) {
    if (emitted.has(path)) continue
    if (manifest != null && !assets.has(path)) warn('未在清单中声明，已跳过：' + path)
    else mediaCard(path)
  }
  if (!board.nodes.length && !missing.size) throw Error('没有可导入的镜头、文本或本地素材')
  validateGraph(board)
  const doc = {
    version: 2,
    graph: board,
    media: [...media.values()].filter((m) => emitted.has(m.path)),
    versions: versions.reverse(),
    timelineOrder: board.shotOrder || [],
  }
  if (new TextEncoder().encode(JSON.stringify(doc)).length > 8 * MiB - 512)
    throw Error('清单超过 8 MiB，请按场次拆分')
  return { doc, warnings: [...warnings], matches, missing: [...missing] }
}
