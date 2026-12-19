import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { validId, validateGraph, detachedPaint, checkPaintMedia } from '../shared/graph.mjs'
import { fail } from './store.mjs'

export function library(root, allAssets) {
  const dir = resolve(root, 'templates')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = (id) => {
    if (!validId(id)) fail('无效的模板 ID')
    return join(dir, id + '.json')
  }
  function get(id) {
    const file = path(id)
    if (!existsSync(file)) fail('未找到此模板', 404)
    const graph = JSON.parse(readFileSync(file, 'utf8'))
    validateGraph(graph)
    if (graph.id !== id) fail('模板文件名与 ID 不符')
    for (const { data } of graph.nodes) if (data.paint) data.paint = detachedPaint(data.paint)
    return graph
  }
  function list() {
    return readdirSync(dir)
      .filter((f) => f.endsWith('.json') && validId(f.slice(0, -5)))
      .map((f) => {
        const id = f.slice(0, -5)
        try {
          const { name, nodes, updated } = get(id)
          return { id, name, count: nodes.length, updated }
        } catch {
          return { id, name: '无法读取的模板 · ' + id.slice(0, 6), count: 0, updated: 0 }
        }
      })
      .sort((a, b) => b.updated - a.updated)
  }
  function save(graph) {
    validateGraph(graph)
    if (!graph.nodes.length || graph.name.length > 80) fail('请检查模板名称与节点')
    const ids = new Map(allAssets().map((a) => [a.id, a.kind]))
    if (graph.nodes.some((n) => n.data.assetId && !ids.has(n.data.assetId))) fail('模板中的素材已丢失')
    for (const { data } of graph.nodes) checkPaintMedia(data.paint, ids)
    const file = path(graph.id)
    if (existsSync(file)) fail('模板已存在', 409)
    const { id, name, edges } = graph
    const nodes = graph.nodes.map((n) =>
      n.data.paint
        ? {
            ...n,
            data: { ...n.data, paint: detachedPaint(n.data.paint) },
          }
        : n,
    )
    writeFileSync(file, JSON.stringify({ id, name, nodes, edges, updated: Date.now() }), {
      flag: 'wx',
      mode: 0o600,
    })
    return { id, name, count: nodes.length }
  }
  function remove(id) {
    if (!existsSync(path(id))) fail('未找到此模板', 404)
    unlinkSync(path(id))
    return { id }
  }
  return { get, list, save, remove }
}
