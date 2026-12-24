import { capture, interpret, platform } from './capture.js'
import { archive, localMedia, prepare } from './transfer.js'

const $ = (id) => document.getElementById(id)
const rows = []
const seen = new Set()
const mediaTypes = { image: '图片', audio: '声音', video: '视频' }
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
function active() {
  const filter = $('filter').value.toLowerCase().trim()
  return rows.filter(
    (r) => !filter || [r.code, r.title, r.text].some((v) => v?.toLowerCase().includes(filter)),
  )
}
const size = (bytes) =>
  bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(1) + ' MiB' : Math.ceil(bytes / 1024) + ' KiB'
function summary() {
  const included = rows.filter((r) => r.include)
  const media = included.filter((r) => r.kind === 'media')
  const pending = media.filter((m) => !m.file)
  const available = pending.filter((m) => m.accessible)
  const counts = [
    ['分镜 / 文本', ['shot', 'text'].map((k) => included.filter((r) => r.kind === k).length).join(' / ')],
    ['已备素材', media.length - pending.length + ' / ' + media.length],
    ['素材体积', size(media.reduce((a, m) => a + (m.file?.size || 0), 0))],
    ['缺失文件', pending.length],
  ]
  $('summary').replaceChildren(
    ...counts.flatMap(([label, value]) => [element('dt', label), element('dd', value)]),
  )
  $('count').textContent =
    '已选 ' + included.length + ' / ' + rows.length + ' 张 · 显示 ' + active().length + ' 张'
  $('acceptWrap').hidden = !pending.length
  $('save').disabled = !included.length || (pending.length > 0 && !$('accept').checked)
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
  rows.push({ ...row, include: true })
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
    }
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
    button.disabled = !rows[i + delta] || !!$('filter').value.trim()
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
        Object.assign(r, { file, ext, error: '' })
        $('accept').checked = false
        render()
      } catch (error) {
        notice(error.message, true)
      }
    }
    const button = element('button', r.file ? '替换文件' : '补充本地文件')
    button.onclick = () => upload.click()
    const info = r.file
      ? r.file.name + ' · ' + size(r.file.size)
      : r.error || (r.accessible ? '可尝试从画布读取' : '外部来源，请手动选择已下载的文件')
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
    status.append(element('span', info), button, upload)
    wrap.append(status)
  }
  return wrap
}
function render() {
  for (const url of previewUrls.splice(0)) URL.revokeObjectURL(url)
  const filtered = active()
  $('cards').replaceChildren(...filtered.map(card))
  $('empty').hidden = !!filtered.length
  if (!filtered.length)
    $('empty').querySelector('b').textContent = rows.length ? '没有匹配的卡片' : '从原画布开始'
  summary()
}
function showNew() {
  $('filter').value = ''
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
$('scan').onclick = () =>
  run(async () => {
    notice('正在识别原标签页中可见的卡片…')
    const result = await sourceData()
    let added = 0
    for (const item of result.items) {
      const key = item.key || JSON.stringify([item.title, item.text])
      if (seen.has(key)) continue
      if (rows.length >= 1000) {
        clipped = true
        break
      }
      seen.add(key)
      add(interpret(adapter, item))
      added++
    }
    clipped ||= result.clipped
    $('filter').value = ''
    $('accept').checked = false
    render()
    let msg = added
      ? '新增 ' + added + ' 张卡片。请核对识别结果，重复文字和同源文件已合并。'
      : '没有发现新卡片。可以移动画布后再读、在原页选中文字或改用本地文件。'
    if (clipped) msg += ' 已达到单批读取或文字长度上限，可能有遗漏。'
    notice(msg, clipped)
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
