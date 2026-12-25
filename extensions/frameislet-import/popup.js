import { capture, interpretAll, platform } from './capture.js'
import { archive, localMedia, prepare } from './transfer.js'

const $ = (id) => document.getElementById(id)
$('version').textContent = 'v' + chrome.runtime.getManifest().version
const rows = []
const seen = new Map()
const linkFields = new WeakMap()
const filters = $('filters').querySelectorAll('button')
let category = 'all'
const mediaTypes = { image: '图片', video: '视频', audio: '声音' }
const tabId = Number(location.hash.slice(1))
let adapter,
  documentId,
  clipped = false,
  cancelled = false
const previewUrls = []
function element(tag, text) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  return node
}
function notice(message, failed = false) {
  $('notice').classList.toggle('failure', failed)
  $('notice').textContent = message
}
async function run(action) {
  if (document.body.hasAttribute('aria-busy')) return
  document.body.setAttribute('aria-busy', 'true')
  document.querySelector('.layout').inert = true
  document.querySelector('.intro').inert = true
  try {
    await action()
  } catch (error) {
    notice(error.message, true)
  } finally {
    $('cancel').hidden = true
    document.body.removeAttribute('aria-busy')
    document.querySelector('.layout').inert = false
    document.querySelector('.intro').inert = false
  }
}
function matches(r, kind) {
  return kind === 'all' || kind === r.kind || (kind === 'missing' && r.kind === 'media' && !r.file)
}
function active() {
  const filter = $('filter').value.toLowerCase().trim()
  return rows.filter(
    (r) =>
      matches(r, category) &&
      (!filter ||
        [r.code, r.title, r.text, r.to, r.file?.name].some((v) => v?.toLowerCase().includes(filter))),
  )
}
function resetFilters() {
  category = 'all'
  $('filter').value = ''
}
const size = (bytes) =>
  bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(1) + ' MiB' : Math.ceil(bytes / 1024) + ' KiB'
function summary() {
  for (const button of filters) {
    const kind = button.dataset.kind
    const n = rows.filter((r) => matches(r, kind)).length
    button.querySelector('b').textContent = n
    button.classList.toggle('pending', kind === 'missing' && n > 0)
    button.setAttribute('aria-pressed', String(category === kind))
  }
  const included = rows.filter((r) => r.include)
  const media = included.filter((r) => r.kind === 'media')
  const pending = media.filter((m) => !m.file)
  const available = pending.filter((m) => m.accessible)
  const shots = included.filter((r) => r.kind === 'shot').length
  const textOnly = included.length > 0 && !media.length && !shots
  const placeholdersOnly = pending.length === included.length
  const counts = [
    ['镜头 / 文本', shots + ' / ' + (included.length - media.length - shots)],
    [
      '图片 / 视频 / 声音',
      Object.keys(mediaTypes)
        .map((type) => media.filter((r) => r.type === type).length)
        .join(' / '),
    ],
    ['已备文件 / 勾选素材', media.length - pending.length + ' / ' + media.length],
    ['素材体积', size(media.reduce((a, m) => a + (m.file?.size || 0), 0))],
  ]
  const groups = new Set(included.map((r) => r.group?.trim()).filter(Boolean))
  if (groups.size) counts.splice(1, 0, ['分组', groups.size])
  const previews = media.filter((r) => r.previewSize)
  const sizes = [...new Set(previews.map((r) => r.previewSize))]
  $('quality').hidden = !previews.length
  $('quality').textContent =
    previews.length +
    ' 张图取自页面' +
    (sizes.length === 1 ? '，尺寸为 ' + sizes[0] + ' 像素' : '') +
    '。需要原图时，可先按名称补文件，再读取其余图片。'
  $('summary').replaceChildren(
    ...counts.flatMap(([label, value]) => [element('dt', label), element('dd', value)]),
  )
  const shown = active()
  const visibleCount = shown.filter((r) => r.include).length
  $('count').textContent =
    '当前勾选 ' + visibleCount + ' / ' + shown.length + ' 张 · 总计已选 ' + included.length + ' 张'
  $('all').disabled = visibleCount === shown.length
  $('none').disabled = !visibleCount
  const next = $('nextStep')
  next.hidden = !included.length
  next.classList.toggle('warn', textOnly || !!pending.length)
  if (textOnly) {
    next.textContent = '当前只会导出文本。要导入分镜，可将对应卡片的「文本」改为「镜头」，再补充素材。'
  } else if (pending.length) {
    const manual = pending.length - available.length
    next.textContent = [
      available.length && available.length + ' 份可尝试读取，请保持素材在原画布可见。',
      manual && manual + ' 份需补本地原件，可点击「按名称补文件」批量匹配。',
      placeholdersOnly && '仅有占位，至少需要一份文件或一张镜头、文本卡才能导出。',
    ]
      .filter(Boolean)
      .join(' ')
  } else {
    next.textContent = media.length
      ? '勾选的素材均已就绪。下载前请核对用途和关联镜号。'
      : '当前没有勾选素材。'
  }
  $('acceptWrap').hidden = !pending.length || placeholdersOnly
  $('save').disabled = placeholdersOnly || (pending.length > 0 && !$('accept').checked)
  $('match').disabled = !pending.length
  $('read').disabled = !available.length
  $('read').textContent = '读取勾选的页面素材 · ' + available.length
  $('newShot').disabled = $('newText').disabled = rows.length >= 1000
}
function addShotDefaults(r) {
  if (!r.code) {
    let i = 1
    const used = new Set(rows.map((item) => item.code?.toUpperCase()))
    do {
      r.code = 'K' + String(i++).padStart(2, '0')
    } while (used.has(r.code))
  }
  r.ratio ||= '9:16'
  r.duration ||= 5
}
function add(row) {
  if (rows.length >= 1000) throw Error('本次最多整理 1000 张，请分批导出。')
  if (row.kind === 'shot') addShotDefaults(row)
  row.include = true
  rows.push(row)
  return row
}
function card(r) {
  const wrap = element('article')
  wrap.className = 'row' + (r.include ? '' : ' omit')
  const top = element('div')
  top.className = 'top'
  const inc = element('input')
  inc.type = 'checkbox'
  inc.checked = r.include
  inc.setAttribute('aria-label', '导出此卡片')
  inc.onchange = () => {
    r.include = inc.checked
    wrap.classList.toggle('omit', !r.include)
    $('accept').checked = false
    summary()
  }
  function select(key, options, label, callback) {
    const s = element('select')
    s.setAttribute('aria-label', label)
    for (const [value, text] of Object.entries(options)) s.add(new Option(text, value))
    s.value = r[key]
    s.onchange = () => {
      r[key] = s.value
      if (key === 'role') delete r.autoOwner
      callback?.()
    }
    return s
  }
  function field(key, label, max, type = 'text', placeholder = '') {
    const input = element(type === 'textarea' ? 'textarea' : 'input')
    input.setAttribute('aria-label', label)
    if (type !== 'textarea') input.type = type
    input.maxLength = max
    input.value = r[key] || ''
    input.oninput = () => {
      r[key] = input.value
      if (key === 'group') summary()
      if (key === 'to') delete r.autoOwner
      if (key === 'code') {
        for (const media of rows) {
          if (media.autoOwner !== r) continue
          media.to = r.code.trim()
          const field = linkFields.get(media)
          if (field) field.value = media.to
        }
      }
    }
    if (key === 'to' && r.kind === 'media') linkFields.set(r, input)
    input.placeholder = placeholder || label
    if (key === 'title') return input
    const tag = element('label', label)
    tag.append(input)
    return tag
  }
  top.append(
    inc,
    r.kind === 'media'
      ? element('b', mediaTypes[r.type])
      : select('kind', { shot: '镜头', text: '文本' }, '卡片类型', () => {
          if (r.kind === 'shot') addShotDefaults(r)
          else {
            for (const media of rows) {
              if (media.autoOwner !== r) continue
              delete media.autoOwner
              media.to = ''
              media.role = 'asset'
            }
          }
          render()
        }),
    field('title', '卡片名称', 200),
  )
  for (const [sign, delta] of [
    ['↑', -1],
    ['↓', 1],
  ]) {
    const button = element('button', sign)
    const i = rows.indexOf(r)
    button.setAttribute('aria-label', delta === -1 ? '上移' : '下移')
    const filtering = category !== 'all' || !!$('filter').value.trim()
    button.disabled = !rows[i + delta] || filtering
    if (filtering) button.title = '请切回「全部」并清空搜索后调整顺序'
    button.onclick = () => {
      rows.splice(i, 1)
      rows.splice(i + delta, 0, r)
      render()
    }
    top.append(button)
  }
  wrap.append(top)
  function fields(...inputs) {
    const group = element('div')
    group.className = 'fields'
    group.append(...inputs)
    wrap.append(group)
  }
  const group = field('group', '分组', 80, 'text', '可选')
  const to = field('to', '关联镜号', 1000, 'text', '多个用逗号分隔')
  if (r.kind === 'shot') {
    const ratio = element('label', '画幅')
    const choices = ['9:16', '16:9', '1:1', '4:3', '3:4']
    ratio.append(select('ratio', Object.fromEntries(choices.map((v) => [v, v])), '画幅'))
    fields(
      field('code', '镜号', 80),
      field('duration', '秒数', 12, 'number'),
      ratio,
      field('scene', '场次', 120, 'text', '可选'),
    )
    if (r.nodeKind === 'video' && !r.text) {
      const hint = element(
        'small',
        (r.emptySlot ? '原画布显示上传空位，已保留镜头。' : '') +
          (r.cue ? '已按分组、镜号匹配分镜表，请核对。' : '') +
          '页面未显示视频提示词，可在这里补写。',
      )
      wrap.append(hint)
    }
    wrap.append(field('text', '提示词', 32000, 'textarea'))
    fields(
      field('line', '对白', 8000, 'text', '可选'),
      field('from', '上游成片镜号', 1000, 'text', '如 K01,K02'),
      group,
    )
  } else if (r.kind === 'text') {
    wrap.append(field('text', '文本内容', 32000, 'textarea'))
    fields(group, to)
  } else {
    const options = { asset: '独立素材', reference: '参考素材' }
    if (r.type === 'video') Object.assign(options, { original: '原片 V0', version: '历史版本' })
    const role = element('label', '用途')
    role.append(select('role', options, '素材用途', render))
    fields(role, ...(r.role === 'asset' ? [] : [to]), group)
    if (['original', 'version'].includes(r.role)) {
      const selected = element('input')
      selected.type = 'checkbox'
      selected.checked = !!r.selected
      selected.onchange = () => (r.selected = selected.checked)
      const current = element('label')
      current.className = 'check'
      current.append(selected, '设为当前版本（默认使用 V0，无原片时使用首个版本）')
      wrap.append(current)
    }
    const upload = element('input')
    upload.type = 'file'
    upload.accept = { image: '.png,.jpg,.jpeg,.webp', video: '.mp4,.mov', audio: '.wav,.mp3' }[r.type]
    upload.hidden = true
    upload.onchange = () => {
      if (!upload.files.length) return
      try {
        const { file, ext } = localMedia(upload.files[0], r.type)
        if (needsMP4(r) && ext !== 'mp4') throw Error('原片和历史版本需要 MP4 文件。')
        Object.assign(r, { file, ext, error: '', previewSize: undefined })
        $('accept').checked = false
        render()
      } catch (error) {
        notice(error.message, true)
      }
    }
    const button = element('button', r.file ? '替换文件' : '补充本地文件')
    button.onclick = () => upload.click()
    const info = r.file
      ? '已就绪 · ' +
        (r.previewSize ? '页面图片 · ' + r.previewSize : r.file.name) +
        ' · ' +
        size(r.file.size)
      : r.error ||
        r.hint ||
        (r.accessible ? '待读取 · 请点击「读取勾选的页面素材」' : '仅占位 · 请补充本地原件')
    const status = element('div')
    status.className = 'smallrow'
    if (r.file && r.type === 'image' && ['image/jpeg', 'image/png', 'image/webp'].includes(r.file.type)) {
      const image = element('img')
      image.alt = '本地参考图预览'
      image.loading = 'lazy'
      image.src = URL.createObjectURL(r.file)
      previewUrls.push(image.src)
      status.append(image)
    }
    const detail = element('span', info)
    detail.className = r.file ? 'ready' : 'waiting'
    status.append(detail, button, upload)
    wrap.append(status)
  }
  return wrap
}
function render() {
  for (const url of previewUrls.splice(0)) URL.revokeObjectURL(url)
  const filtered = active()
  $('cards').replaceChildren(...filtered.map(card))
  $('empty').hidden = !!filtered.length
  if (!filtered.length) {
    const filtering = category !== 'all' || !!$('filter').value.trim()
    $('empty').querySelector('b').textContent = filtering ? '没有匹配的卡片' : '从原画布开始'
    $('emptyHint').hidden = filtering
    $('clearFilter').hidden = !filtering
  }
  summary()
}
function showNew() {
  resetFilters()
  $('accept').checked = false
  render()
  $('cards').lastElementChild?.scrollIntoView({ block: 'nearest' })
}
async function sourceData(read) {
  const { domain, path, nodes } = adapter
  const target = documentId ? { tabId, documentIds: [documentId] } : { tabId }
  const [response] = await chrome.scripting
    .executeScript({ target, func: capture, args: [{ domain, path, nodes, read: read || null }] })
    .catch(() => [])
  if (!response?.result) throw Error('请保持原画布打开。若已换页，请在原标签页重新点击扩展。')
  documentId = response.documentId
  return response.result
}
function attachMedia(row) {
  // Only use an explicit card association. Coordinates are unreliable after a zoom or pan.
  const owner = row.ownerKey && rows.find((r) => r.kind === 'shot' && r.nodeKey === row.ownerKey)
  const code = owner?.code?.trim()
  const matchesCode = (s) => s.trim().toUpperCase() === code?.toUpperCase()
  const originalTaken =
    row.role === 'original' &&
    rows.some((r) => r.role === 'original' && r.to?.split(/[,，、\s]+/).some(matchesCode))
  if (
    code &&
    !/[,，、\s]/.test(code) &&
    (row.role === 'reference' || (row.role === 'original' && row.type === 'video')) &&
    !originalTaken &&
    !rows.some((r) => r !== owner && r.kind === 'shot' && matchesCode(r.code))
  ) {
    row.autoOwner = owner
    row.to = code
  } else {
    row.role = 'asset'
    row.to = ''
  }
}
function refreshMedia(r, key, incoming) {
  let previous = seen.get(key)
  if (r.nodeKey && (!previous || previous.key !== r.key)) {
    // A card may initially only expose its poster. Never guess between multiple media.
    const sameSlot = (m) => m.kind === 'media' && m.nodeKey === r.nodeKey && m.type === r.type
    const existing = rows.filter(sameSlot)
    const unique = existing.length === 1 && incoming.filter((m) => !m.placeholder && sameSlot(m)).length <= 1
    if (unique && (r.type === 'image' || !!existing[0].placeholder !== !!r.placeholder)) {
      previous = existing[0]
      seen.set(key, previous)
    }
  }
  if (!previous) return false
  // Retain both keys in seen, so scrolling back to a poster won't create another row.
  if (
    !previous.file &&
    !r.placeholder &&
    (previous.placeholder || (r.accessible && (!previous.accessible || previous.key !== r.key)))
  ) {
    const { key: mediaKey, hint, accessible, previewSize } = r
    Object.assign(previous, { key: mediaKey, hint, accessible, previewSize, placeholder: false, error: '' })
  }
  return true
}
function mergeCapture(items) {
  // Process shots before their media even when the page returned them in reverse order.
  const incoming = interpretAll(adapter, items)
  let added = 0
  for (const r of incoming.sort((a, b) => Number(a.kind === 'media') - Number(b.kind === 'media'))) {
    const key =
      r.kind === 'media'
        ? 'media:' + r.key
        : r.nodeKey
          ? 'node:' + r.nodeKey
          : JSON.stringify([r.title, r.text])
    if (r.kind === 'media' ? refreshMedia(r, key, incoming) : seen.has(key)) {
      if (r.kind === 'shot' && !r.emptySlot) seen.get(key).emptySlot = false
      continue
    }
    if (rows.length >= 1000) {
      clipped = true
      break
    }
    if (
      r.kind === 'shot' &&
      r.code &&
      rows.some((s) => s.kind === 'shot' && s.code.trim().toUpperCase() === r.code.toUpperCase())
    ) {
      r.code = ''
    }
    if (r.kind === 'media') attachMedia(r)
    seen.set(key, add(r))
    added++
  }
  return { added, incoming }
}
$('scan').onclick = () =>
  run(async () => {
    notice('正在识别原标签页中可见的卡片…')
    const result = await sourceData()
    const { added, incoming } = mergeCapture(result.items)
    clipped ||= result.clipped
    resetFilters()
    $('accept').checked = false
    render()
    const media = incoming.filter((r) => r.kind === 'media').length
    const shots = incoming.filter((r) => r.kind === 'shot').length
    let msg
    if (!incoming.length) {
      msg = '未识别到可见卡片。请在原画布放大目标卡片，等待加载后重读，或使用「本地素材」。'
    } else if (!shots && !media) {
      msg =
        '本次仅识别到 ' +
        incoming.length +
        ' 张文本，未找到镜头或素材。请在原画布放大图片或视频卡，等待加载后重读。也可手动添加本地素材。'
    } else {
      const texts = incoming.length - shots - media
      msg = '识别到 ' + shots + ' 个镜头、' + media + ' 份素材、' + texts + ' 张文本。'
      msg += added ? '新增 ' + added + ' 张卡片。' : '已保留原有编辑。'
      if (!media) msg += '还没有识别到素材，请放大原画布后重读或补充本地文件。'
      if (media && !shots) msg += '未找到镜头，可添加镜头后手动关联素材。'
    }
    const slots = incoming.filter((r) => r.emptySlot).length
    if (slots) msg += slots + ' 个镜头未显示成片。'
    const cues = incoming.filter((r) => r.cue).length
    if (cues) msg += '已匹配 ' + cues + ' 条分镜记录，请核对时长和对白。'
    if (clipped) msg += ' 已达到单批读取或文字长度上限，可能有遗漏。'
    notice(msg, clipped || !media || !shots)
  })
$('cancel').onclick = () => {
  cancelled = true
  notice('本份读取结束后将停止。')
}
$('read').onclick = () =>
  run(async () => {
    cancelled = false
    $('cancel').hidden = false
    const pending = rows.filter((r) => r.include && r.kind === 'media' && !r.file && r.accessible)
    let count = 0
    for (const [i, r] of pending.entries()) {
      if (cancelled) break
      notice('正在读取已选的可见素材 ' + (i + 1) + ' / ' + pending.length)
      try {
        const result = await sourceData(r.key)
        if (result.error) {
          r.error = result.error
          continue
        }
        const bytes = Uint8Array.from(atob(result.bytes), (c) => c.charCodeAt(0))
        const file = new File([bytes], '画布素材.' + result.ext, { type: result.mime })
        const { ext } = localMedia(file, r.type)
        if (needsMP4(r) && ext !== 'mp4') {
          r.error = '原片和历史版本需要 MP4，请补充本地文件。'
          continue
        }
        Object.assign(r, { file, ext, error: '' })
        count++
      } catch {
        r.error = '读取失败，请确认素材仍可见或补充本地文件'
      }
    }
    $('accept').checked = false
    render()
    notice(
      (cancelled ? '已停止。' : '') +
        '已读取 ' +
        count +
        ' / ' +
        pending.length +
        ' 份素材。' +
        (count < pending.length ? '可重新读取或补充缺失文件。' : ''),
      count < pending.length,
    )
  })
$('newShot').onclick = () => {
  add({ kind: 'shot', title: '', text: '' })
  showNew()
}
$('newText').onclick = () => {
  add({ kind: 'text', title: '', text: '' })
  showNew()
}
$('local').onclick = () => $('localFiles').click()
$('localFiles').onchange = () => {
  const files = Array.from($('localFiles').files)
  try {
    const batch = files.map((f) => localMedia(f))
    if (batch.length + rows.length > 1000) throw Error('每批最多 1000 张卡片，请分批添加。')
    batch.forEach(add)
    showNew()
    notice('已添加 ' + files.length + ' 份素材。可指定用途和关联镜号。')
  } catch (error) {
    notice(error.message, true)
  }
  $('localFiles').value = ''
}
const needsMP4 = (r) => r.role === 'original' || r.role === 'version'
const stem = (name) =>
  name
    .normalize('NFC')
    .trim()
    .replace(/\.(?:png|jpe?g|webp|mp4|mov|mp3|wav)$/i, '')
    .trim()
    .toLowerCase()

// Build a plan before mutating any row. Two aliases can point at one slot, and one
// file can match both a title and a different shot's V0. Both cases need review.
function matchLocalFiles(files) {
  const slots = new Map()
  const index = (name, row) => {
    if (!name) return
    if (!slots.has(name)) slots.set(name, new Set())
    slots.get(name).add(row)
  }
  for (const r of rows) {
    if (!r.include || r.kind !== 'media' || r.file) continue
    index(stem(r.title || ''), r)
    if (r.role === 'original') {
      for (const code of (r.to || '').split(/[,，、\s]+/).filter(Boolean)) {
        index(stem(code + '_V0'), r)
        index(stem(code + '_原片'), r)
      }
    }
  }
  const claimed = new Map()
  const names = new Map()
  const plan = files.map((file) => {
    const name = file.name.normalize('NFC').trim().toLowerCase()
    names.set(name, (names.get(name) || 0) + 1)
    let media
    try {
      media = localMedia(file)
    } catch (error) {
      return { file, reason: error.message }
    }
    if (
      !name.includes('.') ||
      (file.type && file.type !== 'application/octet-stream' && !file.type.startsWith(media.type + '/'))
    ) {
      return { file, reason: '文件类型和扩展名不符' }
    }
    const candidates = Array.from(slots.get(stem(file.name)) || [])
    const compatible = candidates.filter((r) => r.type === media.type)
    if (!compatible.length)
      return { file, reason: candidates.length ? '素材类型不符' : '没有同名的勾选待补素材' }
    if (compatible.length !== 1) return { file, reason: '匹配多张素材卡，请逐张补充' }
    const row = compatible[0]
    if (needsMP4(row) && media.ext !== 'mp4') return { file, reason: '原片和历史版本需要 MP4' }
    claimed.set(row, (claimed.get(row) || 0) + 1)
    return { file, name, row, ext: media.ext }
  })
  for (const item of plan) {
    if (item.reason) continue
    if (names.get(item.name) > 1) item.reason = '所选文件重名'
    else if (claimed.get(item.row) > 1) item.reason = '多份文件对应同一张素材卡'
    else Object.assign(item.row, { file: item.file, ext: item.ext, error: '', previewSize: undefined })
  }
  return plan
}
$('match').onclick = () => $('matchFiles').click()
$('matchFiles').onchange = () => {
  const files = Array.from($('matchFiles').files)
  $('matchFiles').value = ''
  if (!files.length) return
  if (files.length > 1000) {
    notice('每批最多选择 1000 份文件，请分批匹配。', true)
    return
  }
  const plan = matchLocalFiles(files)
  const skipped = plan.filter((item) => item.reason)
  const count = plan.length - skipped.length
  $('matchReport').hidden = !skipped.length
  $('matchLabel').textContent = '上次跳过 ' + skipped.length + ' 份文件 · 查看原因'
  $('matchList').replaceChildren(
    ...skipped.map(({ file, reason }) => element('li', file.name + ' · ' + reason)),
  )
  $('matchReport').open = !!skipped.length
  $('accept').checked = false
  render()
  notice(
    '已补充 ' +
      count +
      ' / ' +
      files.length +
      ' 份文件。' +
      (skipped.length ? '请查看「按名称补文件」下方的跳过原因。' : '请核对素材用途和关联镜号。'),
    !!skipped.length,
  )
}
$('save').onclick = () =>
  run(async () => {
    const pkg = prepare({
      name: $('name').value,
      source: adapter?.source || 'generic',
      rows,
      preserve: $('position').checked,
      clipped,
    })
    if (pkg.missing && !$('accept').checked) throw Error('请确认如何处理缺失素材。')
    const blob = await archive(pkg, (n, total) => notice('正在打包 ' + n + ' / ' + total))
    const link = element('a')
    link.href = URL.createObjectURL(blob)
    link.download =
      pkg.manifest.name.replace(/[/\\:*?"<>|\p{C}]/gu, '_').slice(0, 60) + '.frameislet-transfer.zip'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
    notice('已提交下载 · ' + size(blob.size) + '。请在帧屿的导入中心选择 ZIP，并核对导入预览。')
  })
$('open').onclick = () => {
  try {
    const url = new URL($('endpoint').value.trim())
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      throw Error()
    chrome.tabs.create({ url: url.origin })
  } catch {
    notice('请输入完整的帧屿站点地址，仅包含协议、主机和可选端口。', true)
  }
}
for (const id of ['all', 'none'])
  $(id).onclick = () => {
    active().forEach((r) => (r.include = id === 'all'))
    $('accept').checked = false
    render()
  }
$('filter').oninput = render
for (const button of filters) {
  button.onclick = () => {
    category = button.dataset.kind
    render()
  }
}
$('clearFilter').onclick = () => {
  resetFilters()
  render()
}
$('accept').onchange = summary
async function init() {
  render()
  if (!Number.isSafeInteger(tabId) || tabId <= 0) return
  const tab = await chrome.tabs.get(tabId).catch(() => null)
  adapter = platform(tab?.url)
  if (!adapter) {
    $('sourceHint').textContent =
      '仅自动识别小云雀项目页和 LibTV 画布页。在对应页面点击扩展图标，或在这里手动整理。'
    return
  }
  $('scan').disabled = false
  $('source').textContent = adapter.name
  $('sourceHint').textContent =
    '仅处理有权迁移的内容。请保留原标签页，移动画布后可再次读取。关闭本页会丢弃未下载的修改。'
  $('name').value = adapter.name + ' · 迁移画布'
}
init()
