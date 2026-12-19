import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { uid } from '../shared/graph.mjs'
import { catalogEntry } from '../shared/catalog.mjs'
import { presetEntry } from '../shared/presets.mjs'
import { fail } from './store.mjs'

export function createCatalog(root, assets) {
  return collection(join(root, 'catalog.json'), '资产', (body) => catalogEntry(body, assets()), true)
}

export function createPresets(root) {
  return collection(join(root, 'prompt-presets.json'), '预设', presetEntry)
}

function collection(file, label, clean, versioned = false) {
  function list() {
    if (!existsSync(file)) return []
    try {
      const rows = JSON.parse(readFileSync(file, 'utf8'))
      if (
        !Array.isArray(rows) ||
        !rows.every(
          (row) =>
            typeof row?.id === 'string' &&
            typeof row?.name === 'string' &&
            (!versioned || Array.isArray(row.items)),
        )
      )
        throw Error('记录格式错误')
      return rows
    } catch {
      fail('无法读取' + label + '记录，原文件已保留。请先检查工作区文件并从备份修复。', 409)
    }
  }
  function change(body, remove = false) {
    const all = list()
    const previous = all.find((e) => e.id === body?.id)
    if ((body?.id || remove) && (!previous || previous.revision !== body.revision))
      fail('这组' + label + '已被更改，请刷新后再操作', 409)
    const next = all.filter((e) => e !== previous)
    if (!remove) {
      const cleaned = clean(body)
      if (
        next.some(
          (e) => e.name.toLowerCase() === cleaned.name.toLowerCase() && e.category === cleaned.category,
        )
      )
        fail('此分类已存在同名' + label)
      const saved = { ...cleaned, id: previous?.id || uid(), revision: (previous?.revision ?? 0) + 1 }
      if (versioned && previous) {
        // Snapshot trusted data only. Never accept nested histories from the client.
        const { history = [], id, revision, ...old } = previous
        if (JSON.stringify(old) === JSON.stringify(cleaned)) return [previous, ...next]
        saved.history = [{ ...old, revision }, ...history]
      }
      next.unshift(saved)
    }
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 })
    renameSync(tmp, file)
    return next
  }
  return { list, save: (body) => change(body), remove: (body) => change(body, true) }
}
