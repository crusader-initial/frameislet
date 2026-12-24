import express from 'express'
import { appendFileSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { fail } from './store.mjs'

// Staging lives outside /media, under this account's private workspace. Only
// content hashes form filenames. No arbitrary byte ranges or downloads.
const chunk = 4 * 1024 ** 2
const maximum = 512 * 1024 ** 2
const digest = /^[0-9a-f]{64}$/
const expiry = 24 * 60 * 60 * 1000

// Read directly into the final buffer, so a large MP4 doesn't require a
// second full-sized allocation just to append the last part.
async function assemble(file, offset, tail) {
  const bytes = Buffer.alloc(offset + tail.length)
  const handle = await open(file, 'r')
  try {
    let position = 0
    while (position < offset) {
      const { bytesRead } = await handle.read(bytes, position, Math.min(chunk, offset - position), position)
      if (!bytesRead) fail('上传暂存文件不完整，请重新导入', 400)
      position += bytesRead
    }
    tail.copy(bytes, offset)
    return bytes
  } finally {
    await handle.close()
  }
}

export function registerImportChunks(app, root, store, hub) {
  const dir = join(root, '.incoming')
  const busy = new Set()
  function scan() {
    let bytes = 0
    for (const id of readdirSync(dir)) {
      if (!digest.test(id)) continue
      const file = join(dir, id)
      const stat = statSync(file)
      if (!busy.has(id) && Date.now() - stat.mtimeMs > expiry) unlinkSync(file)
      else bytes += stat.size
    }
    return bytes
  }
  if (statSync(dir, { throwIfNoEntry: false })) scan()
  function identify(req) {
    hub.checkUser(req)
    const { id, name, size, result } = req.query
    const length = Number(size)
    if (
      typeof id !== 'string' ||
      !digest.test(id) ||
      typeof name !== 'string' ||
      !name ||
      name.length > 255 ||
      /[\\/\x00-\x1F]/.test(name) ||
      !['0', '1'].includes(result) ||
      typeof size !== 'string' ||
      !Number.isSafeInteger(length) ||
      length <= chunk ||
      length > (result === '1' ? maximum : 30 * 1024 ** 2) ||
      (result === '1' ? !/\.mp4$/i.test(name) : !/\.(png|jpe?g|webp|mp3|wav|mov|mp4)$/i.test(name))
    )
      fail('分片上传参数无效')
    if (busy.has(id)) fail('这份文件正在校验，请稍后继续', 409)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const staged = scan()
    const file = join(dir, id)
    const offset = statSync(file, { throwIfNoEntry: false })?.size || 0
    return { id, name, length, generated: result === '1', file, offset, staged }
  }
  app.post('/api/import-space', (req, res) => {
    const { availableBytes } = store.quota()
    const files = req.body?.files
    if (!Array.isArray(files) || files.length > 5000) fail('素材清单无效')
    const known = new Map(store.allAssets().map((a) => [a.id, a.size]))
    const seen = new Set()
    let needed = 0
    for (const item of files) {
      if (
        !item ||
        typeof item.id !== 'string' ||
        !digest.test(item.id) ||
        seen.has(item.id) ||
        !Number.isSafeInteger(item.size) ||
        item.size < 1 ||
        item.size > maximum
      )
        fail('素材清单无效')
      seen.add(item.id)
      needed += Math.max(0, item.size - (known.get(item.id) || 0))
    }
    if (availableBytes !== null && needed > availableBytes)
      fail(
        '素材配额不足。去重后需新增 ' +
          Math.ceil(needed / 1024 ** 2) +
          ' MiB，剩余 ' +
          Math.floor(availableBytes / 1024 ** 2) +
          ' MiB。请减少文件或联系管理员调整配额。',
        507,
      )
    res.json({ needed, availableBytes })
  })
  app.get('/api/import-chunk', (req, res) => {
    const { id, length, offset } = identify(req)
    store.checkQuota(length, id)
    res.json({ offset })
  })
  app.post(
    '/api/import-chunk',
    express.raw({ type: 'application/octet-stream', limit: chunk }),
    async (req, res) => {
      const { id, name, length, generated, file, offset, staged } = identify(req)
      if (
        !Buffer.isBuffer(req.body) ||
        typeof req.query.offset !== 'string' ||
        req.query.offset !== String(offset)
      )
        fail('上传位置已变化，请继续导入以重新校验', 409)
      if (offset >= length || req.body.length !== Math.min(chunk, length - offset)) fail('分片长度不正确')
      store.checkQuota(length, id)
      if (offset + req.body.length < length) {
        if (staged + req.body.length > maximum * 2) fail('临时上传空间不足，请先完成之前的上传或稍后再试', 507)
        appendFileSync(file, req.body, { mode: 0o600 })
        return res.json({ offset: offset + req.body.length })
      }
      // The last chunk is never persisted on its own. A lost response can be
      // recovered by verifying the asset or sending the final chunk again.
      busy.add(id)
      try {
        const bytes = await assemble(file, offset, req.body)
        hub.checkUser(req)
        const asset = await store.addAsset(bytes, name, generated, id)
        unlinkSync(file)
        res.json({ offset: length, id: asset.id })
      } catch (error) {
        if (error.status === 400) {
          // Corrupt content cannot be fixed by replaying just the last part.
          try {
            unlinkSync(file)
          } catch {}
        }
        throw error
      } finally {
        busy.delete(id)
      }
    },
  )
}
