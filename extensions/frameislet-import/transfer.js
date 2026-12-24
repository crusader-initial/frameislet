const MiB = 1024 ** 2
const encoder = new TextEncoder()
const extensions = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  wav: 'audio',
  mp3: 'audio',
  mp4: 'video',
  mov: 'video',
}

export function localMedia(file, type) {
  const ext = file.name.split('.').pop().toLowerCase()
  if (!Object.hasOwn(extensions, ext) || (type && extensions[ext] !== type))
    throw Error('请选择同类型的 PNG、JPG、WebP、WAV、MP3、MP4 或 MOV。')
  const max = ext === 'mp4' ? 512 : extensions[ext] === 'image' ? 30 : 15
  if (!file.size || file.size > max * MiB) throw Error('空文件或超过 ' + max + ' MiB，请换一个文件。')
  return { kind: 'media', title: file.name.slice(0, 180), role: 'asset', type: extensions[ext], file, ext }
}

const codes = (input = '') => [...new Set(input.split(/[,，、\s]+/).filter(Boolean))]
function layout(row, preserve) {
  return {
    ...(preserve && Number.isFinite(row.x) && Number.isFinite(row.y) ? { x: row.x, y: row.y } : {}),
    ...(row.group?.trim() ? { group: row.group.trim() } : {}),
  }
}

export function prepare({ name, source, rows, preserve, clipped }) {
  name = name.trim()
  const included = rows.filter((r) => r.include !== false)
  if (!name || name.length > 95) throw Error('请输入 1 至 95 字的画布名称。')
  if (!included.length) throw Error('请至少保留一张卡片。')
  if (included.length > 1000) throw Error('请按场次拆分，每包最多 1000 张卡片。')
  const warnings = ['本包来源于可见内容或手动整理。未渲染卡片、未指定的连线和版本不会自动恢复。']
  if (preserve) warnings.push('位置取自屏幕坐标，缩放及不同批次采集可能引起重叠。')
  if (clipped) warnings.push('原页面内容超出单次读取上限，部分文字或卡片可能缺失。')
  const manifest = {
    format: 'frameislet-transfer',
    version: 1,
    name,
    source,
    shots: [],
    texts: [],
    assets: [],
    warnings,
  }
  const shots = new Map()
  for (const row of included.filter((r) => r.kind === 'shot')) {
    const code = row.code.trim()
    if (!code || codes(code).length !== 1 || /[,，、\s]/.test(code) || code.length > 80)
      throw Error('请为每镜填写一个独立镜号，不含空格或逗号。')
    const id = code.toLowerCase()
    if (shots.has(id)) throw Error('重复镜号 ' + code + '，请修改后重试。')
    const duration = Number(row.duration)
    if (!(duration > 0 && Number.isFinite(duration))) throw Error(code + ' 的时长必须大于 0。')
    const shot = {
      code,
      title: row.title.trim() || code,
      scene: row.scene?.trim() || '',
      line: row.line || '',
      prompt: row.text || '',
      duration,
      ratio: row.ratio || '9:16',
      refs: [],
      from: codes(row.from),
      ...layout(row, preserve),
    }
    shots.set(id, shot)
    manifest.shots.push(shot)
  }
  const targets = (s) =>
    codes(s).map((code) => {
      const target = shots.get(code.toLowerCase())
      if (!target) throw Error('找不到关联镜号 ' + code + '，请核对镜号或取消关联。')
      return target
    })
  for (const shot of manifest.shots) {
    const upstream = targets(shot.from.join(','))
    if (upstream.includes(shot)) throw Error(shot.code + ' 不能引用自身。')
    shot.from = upstream.map((s) => s.code)
  }
  const files = []
  let totalBytes = 0,
    missing = 0
  for (const row of included) {
    if (row.kind === 'shot') continue
    const title = row.title.trim()
    if (row.kind === 'text') {
      if (!row.text?.trim()) throw Error('请填写文本内容，或取消勾选空白卡片。')
      manifest.texts.push({
        title: title || '文本',
        text: row.text,
        to: targets(row.to).map((s) => s.code),
        ...layout(row, preserve),
      })
      continue
    }
    const ext = row.ext || { image: 'png', video: 'mp4', audio: 'wav' }[row.type]
    if (!Object.hasOwn(extensions, ext) || extensions[ext] !== row.type) throw Error('素材类型不匹配。')
    const path = 'media/' + String(manifest.assets.length + 1).padStart(4, '0') + '-' + row.type + '.' + ext
    manifest.assets.push({ path, title: title || path.split('/')[1], ...layout(row, preserve) })
    if (row.file) {
      files.push([path, row.file])
      totalBytes += row.file.size
    } else missing++
    if (row.role === 'asset') continue
    const shotsForRow = targets(row.to)
    if (!shotsForRow.length) throw Error('请给「' + (title || path) + '」填写关联镜号。')
    for (const shot of shotsForRow) {
      if (row.role === 'reference') shot.refs.push(path)
      else {
        if (ext !== 'mp4') throw Error('成片版本需要 MP4 文件，请换用 MP4 或将素材设为参考。')
        if (row.role === 'original') {
          if (shot.original) throw Error(shot.code + ' 有多个原片，请只选一个 V0。')
          shot.original = path
        } else (shot.versions ??= []).push(path)
        if (row.selected) {
          if (shot.selected !== undefined) throw Error(shot.code + ' 有多个当前版本，请只勾选一个。')
          shot.selected = row.role === 'original' ? 0 : shot.versions.length
        }
      }
    }
  }
  for (const shot of manifest.shots) {
    if (shot.refs.length > 100 || shot.from.length > 100 || shot.versions?.length > 100)
      throw Error(shot.code + ' 的关联项过多，请按镜拆分。')
    if (shot.original) shot.selected ??= 0
    else if (shot.versions?.length) shot.selected ??= 1
  }
  if (missing) warnings.push(missing + ' 个素材仅有占位文件名，请核对并补充本地原件。')
  if (!manifest.shots.length && !manifest.texts.length && !files.length)
    throw Error('只有占位素材，请先补充本地文件或添加镜头。')
  if (totalBytes > 2048 * MiB) throw Error('文件总量超过 2 GiB，请按场次拆分。')
  return { manifest, files, missing, totalBytes }
}

// Classic ZIP, UTF-8, store only. Stream the CRC, then attach existing immutable
// Blobs so a long MP4 never has to become one contiguous JavaScript buffer.
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  let n = i
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
async function crc(file) {
  const reader = file.stream().getReader()
  let value = 0xffffffff
  for (;;) {
    const part = await reader.read()
    if (part.done) return (value ^ 0xffffffff) >>> 0
    const bytes = part.value
    for (let i = 0; i < bytes.length; i++) value = table[(value ^ bytes[i]) & 255] ^ (value >>> 8)
  }
}

function header(signature, length) {
  const view = new DataView(new ArrayBuffer(length))
  view.setUint32(0, signature, true)
  return view
}

export async function archive({ manifest, files }, progress = () => {}) {
  const doc = new Blob([JSON.stringify(manifest, null, 2)])
  if (doc.size > 8 * MiB) throw Error('清单超过 8 MiB，请分批导出。')
  const entries = [['manifest.json', doc], ...files]
  const body = [],
    central = []
  let offset = 0,
    centralSize = 0
  for (const [i, [name, file]] of entries.entries()) {
    progress(i + 1, entries.length)
    const path = encoder.encode(name)
    const local = header(0x04034b50, 30)
    local.setUint16(4, 20, true)
    local.setUint16(6, 0x800, true)
    local.setUint16(12, 33, true) // 1980-01-01
    local.setUint32(14, await crc(file), true)
    local.setUint32(18, file.size, true)
    local.setUint32(22, file.size, true)
    local.setUint16(26, path.length, true)
    const entry = header(0x02014b50, 46)
    entry.setUint16(4, 20, true)
    new Uint8Array(entry.buffer, 6, 26).set(new Uint8Array(local.buffer, 4))
    entry.setUint32(42, offset, true)
    central.push(entry, path)
    body.push(local, path, file)
    offset += 30 + path.length + file.size
    centralSize += 46 + path.length
  }
  if (offset + centralSize + 22 > 2048 * MiB) throw Error('压缩包超过 2 GiB，请按场次拆分。')
  const end = header(0x06054b50, 22)
  end.setUint16(8, entries.length, true)
  end.setUint16(10, entries.length, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)
  return new Blob([...body, ...central, end], { type: 'application/zip' })
}
