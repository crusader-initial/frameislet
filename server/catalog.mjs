import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { uid } from '../shared/graph.mjs'
import { catalogEntry } from '../shared/catalog.mjs'
import { fail } from './store.mjs'

export function createCatalog(root, assets) {
  const file = join(root, 'catalog.json')
  const list = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [])
  function change(body, remove = false) {
    const all = list()
    const previous = all.find((e) => e.id === body?.id)
    if ((body?.id || remove) && (!previous || previous.revision !== body.revision))
      fail('这组资产已被更改，请刷新后再操作', 409)
    const next = all.filter((e) => e !== previous)
    if (!remove) {
      const cleaned = catalogEntry(body, assets())
      if (
        next.some(
          (e) => e.name.toLowerCase() === cleaned.name.toLowerCase() && e.category === cleaned.category,
        )
      )
        fail('此分类已存在同名资产')
      next.unshift({ ...cleaned, id: previous?.id || uid(), revision: (previous?.revision ?? 0) + 1 })
    }
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 })
    renameSync(tmp, file)
    return next
  }
  return { list, save: (body) => change(body), remove: (body) => change(body, true) }
}
