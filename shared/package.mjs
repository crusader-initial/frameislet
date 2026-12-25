import { BlobReader, BlobWriter, ZipReader, ZipWriter } from '@zip.js/zip.js/index-native.js'
import { validId, validateGraph } from './graph.mjs'
import { remapPackage } from './archive.mjs'
import { templateKind, templateSummary, validateTemplatePackage } from './templatePackage.mjs'

const MiB = 1024 ** 2
const limit = 2 * 1024 * MiB
const manifestLimit = 8 * MiB
const tooLarge = '工程包超过 2 GiB，请备份本机 data 文件夹'
const options = { useWebWorkers: false, level: 0, checkSignature: true }

// Store video as-is. Blob readers/writers avoid loading the entire archive into
// a JS byte array, especially when the previous cut is already several hundred MiB.
export async function writePackage(doc, read, progress = (_current, _total) => {}) {
  const metadata = new Blob([JSON.stringify(doc)])
  if (metadata.size > manifestLimit) throw Error('工程清单超过 8 MiB，请备份本机 data 文件夹')
  let bytes = metadata.size
  const zip = new ZipWriter(new BlobWriter('application/zip'), options)
  await zip.add('canvas.json', new BlobReader(metadata))
  for (const [i, m] of doc.media.entries()) {
    progress(i + 1, doc.media.length)
    const blob = await read(m)
    bytes += blob.size
    if (bytes > limit) throw Error(tooLarge)
    await zip.add('media/' + m.id, new BlobReader(blob))
  }
  const blob = await zip.close()
  if (blob.size > limit) throw Error(tooLarge)
  return blob
}

async function withPackage(file, template, use) {
  if (file.size > limit) throw Error(tooLarge)
  const zip = new ZipReader(new BlobReader(file), options)
  try {
    const entries = new Map()
    let bytes = 0
    for await (const entry of zip.getEntriesGenerator()) {
      bytes += entry.uncompressedSize
      if (
        entry.directory ||
        entry.compressionMethod !== 0 ||
        entry.encrypted ||
        entry.compressedSize !== entry.uncompressedSize ||
        bytes > limit ||
        entries.has(entry.filename)
      )
        throw Error('仅支持 2 GiB 以内的未压缩帧屿工程包')
      entries.set(entry.filename, entry)
    }
    const metadata = entries.get('canvas.json')
    if (!metadata || metadata.uncompressedSize > manifestLimit) throw Error('工程清单不存在或过大')
    const doc = JSON.parse(await (await metadata.getData(new BlobWriter(), options)).text())
    if (template && doc.kind !== templateKind)
      throw Error('请选择模板包（.frameislet-template.zip）。工程包请从画布菜单导入。')
    if (!template && doc.kind === templateKind) throw Error('这是模板包，请在「模板库」中选择「导入模板」。')
    if (
      ![1, 2].includes(doc.version) ||
      !Array.isArray(doc.media) ||
      (doc.version === 2 && !Array.isArray(doc.versions))
    )
      throw Error('目前无法读取这个版本的工程')
    validateGraph(doc.graph)
    const ids = new Map()
    for (const m of doc.media) {
      const entry = entries.get('media/' + m.id)
      if (
        !validId(m.id) ||
        ids.has(m.id) ||
        !entry ||
        typeof m.name !== 'string' ||
        !m.name ||
        /[/\\]/.test(m.name)
      )
        throw Error('工程包素材清单无效或缺少素材')
      if (entry.uncompressedSize > (m.generated ? 512 : 30) * MiB) throw Error('工程包单个素材过大')
      ids.set(m.id, m.id)
    }
    if (template) {
      if (entries.size !== doc.media.length + 1) throw Error('模板包包含清单之外的文件')
      doc.graph = validateTemplatePackage(doc)
    }
    // Verify all cross-references before importing a single asset.
    const checked = remapPackage(doc, ids)
    const manifest = {
      ...checked,
      version: doc.version,
      ...(template && { kind: templateKind }),
      media: doc.media.map(({ id, name, generated }) => ({
        id,
        name,
        ...(generated === true && { generated: true }),
      })),
    }
    return await use(manifest, entries, ids, bytes - metadata.uncompressedSize)
  } finally {
    await zip.close()
  }
}

// Inspection is read-only. No verification or upload calls until confirmation.
export function inspectTemplate(file) {
  return withPackage(file, true, (doc, _entries, _ids, bytes) =>
    templateSummary(doc.graph, doc.media.length, bytes),
  )
}

/** @param {(ids:string[])=>Promise<string[]>} [verify] */
export async function readPackage(file, save, progress = (_current, _total) => {}, verify, template = false) {
  return withPackage(file, template, async (doc, entries, ids) => {
    const verified = verify
      ? new Set(await verify([...ids.keys()].filter((id) => /^[a-f0-9]{64}$/.test(id))))
      : new Set()
    for (const [i, m] of doc.media.entries()) {
      progress(i + 1, doc.media.length)
      if (verified.has(m.id)) continue
      const entry = entries.get('media/' + m.id)
      const id = await save(m, () => entry.getData(new BlobWriter(), options))
      if (!validId(id) || (/^[a-f0-9]{64}$/.test(m.id) && m.id !== id))
        throw Error('素材校验失败，请检查工程包')
      ids.set(m.id, id)
    }
    return remapPackage(doc, ids)
  })
}

// Same validation as readPackage, but without verifying or sending any bytes.
export function inspectProject(file) {
  return withPackage(file, false, (doc, entries) => ({
    ...doc,
    media: doc.media.map((m) => ({
      ...m,
      path: 'media/' + m.id,
      size: entries.get('media/' + m.id).uncompressedSize,
    })),
  }))
}
