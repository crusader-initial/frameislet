import { BlobReader, ZipReader } from '@zip.js/zip.js/index-native.js'
import { sha256 } from '@noble/hashes/sha2'
import { bytesToHex } from '@noble/hashes/utils'
import { inspectProject } from './package.mjs'
import { buildTransfer } from './transfer.mjs'
import { remapPackage } from './archive.mjs'
import { uid } from './graph.mjs'

const MiB = 1024 ** 2
const limit = 2048 * MiB
const chunk = 4 * MiB
const mediaFile = /\.(png|jpe?g|webp|mp4|mov|wav|mp3)$/i
const allowed = /\.(json|csv|png|jpe?g|webp|mp4|mov|wav|mp3)$/i
const metadata = /\.(json|csv)$/i
const digest = /^[a-f0-9]{64}$/
const options = { useWebWorkers: false, checkSignature: true }
function safePath(value) {
  const path = value.normalize('NFC')
  if (
    !path ||
    path.length > 1024 ||
    /[\\:\x00-\x1F]/.test(path) ||
    path.split('/').some((s) => !s || s === '.' || s === '..' || s.length > 255)
  )
    throw Error('发现不安全或过长的文件路径，请检查工程目录')
  return path
}
// Validate limits both before and while inflating, independent of ZIP metadata.
async function extract(entry) {
  const parts = []
  let bytes = 0
  await entry.getData(
    new WritableStream({
      write(data) {
        bytes += data.byteLength
        if (bytes > entry.uncompressedSize) throw Error('压缩包中的文件尺寸异常')
        parts.push(data)
      },
    }),
    options,
  )
  if (bytes !== entry.uncompressedSize) throw Error('压缩包不完整')
  return new Blob(parts)
}
async function readText(row) {
  if (row.size > (row.path.toLowerCase().endsWith('.csv') ? 4 : 8) * MiB)
    throw Error('CSV 上限 4 MiB，JSON 上限 8 MiB')
  const buffer = await (await row.read()).arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    throw Error('请将清单或分镜表另存为 UTF-8')
  }
}
export const sampleCSV =
  '\ufeff镜号,名称,场次,对白,时长,画幅,提示词\r\nK01,夜班电梯,写字楼,等一下！,5,9:16,中景，职员抱着纸箱奔向即将关闭的电梯。\r\nK02,电梯停住,写字楼,你也去顶楼？,5,9:16,近景，电梯门重新打开，同事抬头看向门外。\r\n'
export const sampleManifest = {
  format: 'frameislet-transfer',
  version: 1,
  source: 'generic',
  name: '夜班电梯',
  shots: [
    {
      code: 'K01',
      title: '夜班电梯',
      scene: '写字楼',
      line: '等一下！',
      duration: 5,
      ratio: '9:16',
      prompt: '图1 中的人抱着纸箱跑向电梯。',
      refs: ['media/K01_角色.png'],
      original: 'media/K01_V0.mp4',
      versions: ['media/K01_V1.mp4'],
      selected: 0,
    },
    {
      code: 'K02',
      title: '电梯停住',
      scene: '写字楼',
      duration: 5,
      ratio: '9:16',
      prompt: '电梯门重新打开，同事抬头看向门外。',
      from: ['K01'],
    },
  ],
}
// Keep an open ZIP reader only while the preview dialog holds this source.
// Input can be an archive, a FileList from a folder, or a multi-file selection.
export async function openImport(files) {
  if (!files.length || files.length > 5000 || files.reduce((n, f) => n + f.size, 0) > limit)
    throw Error('请选择 1 至 5000 个文件，总量不超过 2 GiB')
  const rows = new Map()
  const warnings = []
  let reader
  const close = async () => {
    if (reader) await reader.close()
  }
  let size = 0
  function add(path, length, read) {
    path = safePath(path)
    size += length
    if (!Number.isSafeInteger(length) || length < 0 || size > limit || length > 512 * MiB)
      throw Error('展开后总量上限 2 GiB，单个文件上限 512 MiB')
    if (path.split('/').some((p) => p.startsWith('.') || p === '__MACOSX')) return
    if (rows.has(path)) throw Error('文件路径重复：' + path)
    rows.set(path, { path, size: length, read })
  }
  try {
    const archive = files.find((f) => /\.zip$/i.test(f.name))
    const supplements = new Set()
    if (archive) {
      if (files.some((f) => f !== archive && !mediaFile.test(f.name)))
        throw Error('每次请选择一个 ZIP，可以同时追加本地媒体文件。')
      reader = new ZipReader(new BlobReader(archive), options)
      let count = 0
      for await (const e of reader.getEntriesGenerator()) {
        if (++count > 5000 || e.encrypted || ![0, 8].includes(e.compressionMethod))
          throw Error('仅支持 5000 项以内、未加密的 ZIP（存储或 Deflate）')
        if (e.directory) continue
        add(e.filename, e.uncompressedSize, () => extract(e))
      }
      if (rows.has('canvas.json') && !rows.has('manifest.json')) {
        if (files.length !== 1) throw Error('原生工程请单独导入，不能追加其他文件')
        const doc = await inspectProject(archive)
        return {
          native: true,
          source: 'frameislet',
          close,
          paths: [],
          plan: () => ({ doc, matches: [], warnings, missing: [] }),
          read: (path) => rows.get(path).read(),
        }
      }
      for (const file of files)
        if (file !== archive) {
          const path = safePath(file.name)
          supplements.add(path)
          add(path, file.size, async () => file)
        }
    } else {
      for (const file of files) add(file.webkitRelativePath || file.name, file.size, async () => file)
    }
    if (rows.size > 5000) throw Error('文件总数超过 5000 个')
    const accepted = [...rows.values()].filter((r) => allowed.test(r.path))
    const skipped = rows.size - accepted.length
    if (skipped) warnings.push('已忽略 ' + skipped + ' 个不支持的文件。')
    const lists = accepted.filter((r) => metadata.test(r.path))
    const primary = lists.find((r) => /(^|\/)manifest\.json$/i.test(r.path))
    if (lists.length > 1 && !primary) throw Error('有多份清单，请只保留一个 CSV 或 manifest.json')
    if (lists.filter((r) => /(^|\/)manifest\.json$/i.test(r.path)).length > 1)
      throw Error('存在多份 manifest.json，请分开导入')
    const index = primary || lists[0]
    if (lists.length > 1) warnings.push('仅使用 manifest.json，其他表格或清单未导入。')
    const prefix = index?.path.slice(0, index.path.lastIndexOf('/') + 1) || ''
    const items = new Map()
    for (const row of accepted)
      if (mediaFile.test(row.path)) {
        const external = (!reader && !row.path.includes('/')) || supplements.has(row.path)
        if (!row.path.startsWith(prefix) && !external) {
          warnings.push('未导入清单目录外的文件：' + row.path)
          continue
        }
        const relative = external ? row.path : row.path.slice(prefix.length)
        if (items.has(relative)) throw Error('素材文件重名：' + relative)
        items.set(relative, row)
      }
    let manifest = null,
      csv = ''
    if (index) {
      const text = await readText(index)
      if (/\.csv$/i.test(index.path)) csv = text
      else {
        try {
          manifest = JSON.parse(text)
        } catch {
          throw Error('JSON 格式错误，请使用通用清单示例')
        }
        if (manifest?.format !== 'frameislet-transfer' || manifest.version !== 1)
          throw Error('无法识别此平台的原始 JSON，请先转换为帧屿通用清单或使用采集扩展。')
      }
      if (!csv && !manifest) throw Error('分镜表是空的')
    }
    const media = [...items].map(([path, row]) => ({ path, size: row.size }))
    const plan = (relinks = {}) => {
      const result = buildTransfer(manifest, media, csv, relinks)
      const doc = result.doc
      if (!manifest)
        doc.graph.name = (
          index?.path
            .split('/')
            .at(-1)
            ?.replace(/\.csv$/i, '') ||
          files[0].webkitRelativePath?.split('/')[0] ||
          (files.length === 1 && /\.zip$/i.test(files[0].name) ? files[0].name.slice(0, -4) : '素材画布')
        ).slice(0, 95)
      const used = new Set()
      for (const m of doc.media) {
        const item = items.get(m.path)
        if (!item) throw Error('找不到待导入文件：' + m.path)
        m.size = item.size
        used.add(m.path)
      }
      const remaining = media.length - used.size
      return {
        ...result,
        warnings: [
          ...warnings,
          ...result.warnings,
          ...(remaining > 0 ? ['未使用的 ' + remaining + ' 份素材将留在本地。'] : []),
        ],
      }
    }
    return {
      native: false,
      source: manifest?.source || (csv ? 'csv' : 'files'),
      paths: [...items.keys()],
      close,
      plan,
      read: (path) => items.get(path).read(),
    }
  } catch (error) {
    await close()
    throw error
  }
}

async function fingerprint(blob, signal) {
  const hash = sha256.create()
  for (let i = 0; i < blob.size; i += chunk) {
    signal?.throwIfAborted()
    hash.update(new Uint8Array(await blob.slice(i, i + chunk).arrayBuffer()))
  }
  return bytesToHex(hash.digest())
}
function reportError(error, filename) {
  if (error.name === 'AbortError') throw error
  throw Object.assign(Error(filename + ' · ' + error.message), { status: error.status })
}
// Retries can be invoked with the same session; all persisted bytes are verified
// against the current account. Never retry a project commit under a new key.
export function importSession(source, preview, name) {
  const key = uid()
  const doc = preview.doc
  const known = new Map()
  const byHash = new Map()
  const ids = new Map()
  let committed
  let bytes = 0
  const total = doc.media.reduce((n, m) => n + m.size, 0)
  const notify = (progress, phase, m, i, done = 0) =>
    progress({
      phase,
      name: m?.name || '',
      index: i + 1,
      count: doc.media.length,
      bytes: bytes + done,
      total,
    })
  async function transfer(request, progress, signal) {
    if (committed) return committed
    bytes = 0
    const ready = new Set()
    const unique = new Set()
    for (const [i, m] of doc.media.entries()) {
      signal.throwIfAborted()
      notify(progress, 'check', m, i)
      try {
        if (!known.has(m.id))
          known.set(m.id, digest.test(m.id) ? m.id : await fingerprint(await source.read(m.path), signal))
        const id = known.get(m.id)
        const entry = byHash.get(id)
        if (
          entry &&
          entry.name.split('.').pop().toLowerCase().replace('jpeg', 'jpg') !==
            m.name.split('.').pop().toLowerCase().replace('jpeg', 'jpg')
        )
          throw Error('同一内容有不同格式的扩展名，请核对')
        if (!entry) byHash.set(id, m)
        ids.set(m.id, id)
        unique.add(id)
      } catch (error) {
        reportError(error, m.name)
      }
    }
    const payload = remapPackage(structuredClone(doc), ids)
    payload.graph.name = name
    const body = { ...payload, importKey: key }
    if (new Blob([JSON.stringify(body)]).size > 8 * MiB) throw Error('工程清单超过 8 MiB，请按场次拆分')
    signal.throwIfAborted()
    if (unique.size) {
      notify(progress, 'verify', null, -1)
      for (const id of await request('assets/verify', { ids: [...unique] })) ready.add(id)
      const required = [...unique]
        .filter((id) => !ready.has(id))
        .map((id) => ({ id, size: byHash.get(id).size }))
      if (required.length) {
        notify(progress, 'space', null, -1)
        await request('import-space', { files: required })
      }
    }
    for (const [i, m] of doc.media.entries()) {
      signal.throwIfAborted()
      const id = ids.get(m.id)
      if (!ready.has(id)) {
        notify(progress, 'upload', m, i)
        try {
          const blob = await source.read(m.path)
          const query = new URLSearchParams({ name: m.name, expected: id })
          signal.throwIfAborted()
          if (blob.size > chunk) {
            const path =
              'import-chunk?' +
              new URLSearchParams({
                id,
                name: m.name,
                size: String(blob.size),
                result: m.generated ? '1' : '0',
              })
            let { offset } = await request(path)
            if (!Number.isSafeInteger(offset) || offset < 0 || offset >= blob.size)
              throw Error('续传位置异常')
            while (offset < blob.size) {
              signal.throwIfAborted()
              notify(progress, 'upload', m, i, offset)
              const end = Math.min(blob.size, offset + chunk)
              const result = await request(path + '&offset=' + offset, blob.slice(offset, end))
              if (result.offset !== end || (end === blob.size && result.id !== id))
                throw Error('分片校验失败')
              offset = end
            }
          } else {
            const asset = await request((m.generated ? 'import-result?' : 'assets?') + query, blob)
            if (asset.id !== id) throw Error('素材校验失败')
          }
          ready.add(id)
        } catch (error) {
          reportError(error, m.name)
        }
      }
      bytes += m.size
      notify(progress, 'uploaded', m, i)
    }
    signal.throwIfAborted()
    notify(progress, 'commit', null, doc.media.length - 1)
    committed = await request('import-project', body)
    return committed
  }
  return { transfer, key }
}
