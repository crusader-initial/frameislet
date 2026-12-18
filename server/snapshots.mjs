import { EMPTY, ORIGINAL, output, uid } from '../shared/graph.mjs'
import { timelineOrder } from '../shared/timeline.mjs'
import { fail } from './store.mjs'
import { snapshotDiff } from '../shared/snapshotDiff.mjs'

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
        order: timelineOrder(g, body.order),
      }),
    )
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
  function restore(body) {
    const g = current(body)
    const item = collection.rows.find((s) => s.id === body.id && s.projectId === g.id)
    if (!item) fail('该画布没有这份快照', 404)
    const runs = projectRuns(g.id)
    for (const { data } of item.graph.nodes) {
      if (data.kind === 'result' && ![EMPTY, ORIGINAL].includes(data.runId) && !output(data, runs))
        fail('快照中的版本已不可用，当前画布保持不变', 409)
    }
    capture({ ...body, name: '恢复前 · ' + item.name.slice(0, 70) }, 'restore')
    const graph = saveProject(structuredClone(item.graph), g.revision)
    return { id: graph.id, order: item.order }
  }
  return {
    rows: collection.rows,
    capture,
    compare,
    restore,
    list: (id) =>
      collection.rows
        .filter((r) => r.projectId === id)
        .map(summary)
        .sort((a, b) => b.created - a.created),
  }
}
