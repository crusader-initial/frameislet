import { EMPTY, ORIGINAL, output, uid, detachedPaint } from '../shared/graph.mjs'
import { timelineOrder } from '../shared/timeline.mjs'
import { fail } from './store.mjs'
import { snapshotDiff, imageDifferences } from '../shared/snapshotDiff.mjs'
import { planShot } from './restoreShot.mjs'

// Snapshots keep graph data and durable version references only, never media bytes.
export function createSnapshots(collection, projects, projectRuns, publicGraph, saveProject) {
  const summary = ({ id, projectId, name, created, shots, clips, source }) => ({
    id,
    projectId,
    name,
    created,
    shots,
    clips,
    source,
  })
  function current({ projectId, revision }) {
    const g = projects.rows.find((p) => p.id === projectId)
    if (!g || g.revision !== revision) fail('画布已变化，请刷新后重试', 409)
    return g
  }
  function capture(body, source = 'manual') {
    const g = current(body)
    const name = body.name?.trim()
    if (!name || name.length > 80) fail('请填写不超过 80 个字的快照名称')
    const graph = structuredClone(publicGraph(g))
    const runs = projectRuns(g.id)
    let clips = 0,
      shots = 0
    for (const { data } of graph.nodes) {
      if (data.paint) data.paint = detachedPaint(data.paint)
      if (data.kind === 'generate') shots++
      if (data.kind !== 'result') continue
      data.runId = output(data, runs)?.id || (data.assetId ? ORIGINAL : EMPTY)
      if (data.runId !== EMPTY) clips++
      delete data.keepUntilNext
    }
    return summary(
      collection.save({
        id: uid(),
        projectId: g.id,
        name,
        created: Date.now(),
        source,
        shots,
        clips,
        graph,
        order: timelineOrder(g, g.shotOrder ?? body.order),
      }),
    )
  }
  // Save the state from before the first edit in a window. Only these
  // periodic copies expire. Never evict named, pre-render or restore points.
  function checkpoint(g) {
    const recent = collection.rows
      .filter((r) => r.projectId === g.id && r.source === 'periodic')
      .sort((a, b) => b.created - a.created)
    const age = Date.now() - recent[0]?.created
    if (age >= 0 && age < 15 * 60 * 1000) return
    capture({ projectId: g.id, revision: g.revision, name: '自动历史 · ' + g.revision }, 'periodic')
    for (const old of recent.slice(9)) collection.discardAutomatic(old)
  }
  function compare({ project, before, after }, assets) {
    if (
      ![project, before, after].every((value) => typeof value === 'string' && value.trim()) ||
      before === after
    )
      fail('请选择同一画布下两份不同的快照')
    const get = (id) => collection.rows.find((row) => row.projectId === project && row.id === id)
    const a = get(before),
      b = get(after)
    if (!a || !b || !projects.rows.some((p) => p.id === project)) fail('找不到该画布的快照，请刷新重试', 404)
    return snapshotDiff(a, b, assets, projectRuns(project))
  }
  function target(body, whole = true) {
    const g = current(body)
    const item = collection.rows.find((s) => s.id === body.id && s.projectId === g.id)
    if (!item) fail('该画布没有这份快照', 404)
    if (g.nodes.some((n) => n.data.paint?.job)) fail('请先处理未完成的图像任务，再恢复快照', 409)
    if (!whole) return { g, item }
    const runs = projectRuns(g.id)
    for (const { data } of item.graph.nodes) {
      if (data.kind === 'result' && ![EMPTY, ORIGINAL].includes(data.runId) && !output(data, runs))
        fail('快照中的版本已不可用，当前画布保持不变', 409)
    }
    return { g, item }
  }
  function preview(body) {
    const { g, item } = target(body)
    const images = imageDifferences(g, item.graph).map(({ title, kind, removed }) => ({
      title,
      kind,
      removed,
    }))
    return { images, revision: g.revision }
  }
  function restore(body) {
    const { g, item } = target(body)
    capture({ ...body, name: '恢复前 · ' + item.name.slice(0, 70) }, 'restore')
    const previous = structuredClone(item.graph)
    for (const { data } of previous.nodes) if (data.paint) data.paint = detachedPaint(data.paint)
    previous.shotOrder = timelineOrder(previous, item.order ?? previous.shotOrder)
    const graph = saveProject(previous, g.revision)
    return { id: graph.id, order: graph.shotOrder }
  }
  function shotPlan(body, assets, commit = false) {
    const { g, item } = target(body, false)
    const { next, preview } = planShot(publicGraph(g), item, projectRuns(g.id), assets, body.shotId)
    if (!commit) return preview
    if (!next || !preview.changed) fail('请选择需要恢复的镜头')
    if (!body.token || preview.token !== body.token) fail('选版或引用已变化，请重新预览恢复范围。', 409)
    capture({ ...body, name: '单镜恢复前 · ' + item.name.slice(0, 70) }, 'restore')
    const restored = saveProject(next, g.revision)
    return { id: restored.id, shotId: preview.id }
  }
  return {
    rows: collection.rows,
    capture,
    checkpoint,
    compare,
    preview,
    shotPlan,
    restore,
    list: (id) =>
      collection.rows
        .filter((r) => r.projectId === id)
        .map(summary)
        .sort((a, b) => b.created - a.created),
  }
}
