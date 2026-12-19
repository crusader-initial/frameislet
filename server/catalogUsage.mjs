import { createHash } from 'node:crypto'
import { inputs, output } from '../shared/graph.mjs'
import { replaceReferences, replacementIssues } from '../shared/catalog.mjs'
import { timeline } from '../shared/timeline.mjs'
import { fail } from './store.mjs'

function resolve(store, catalog, body) {
  const row = catalog.list().find((r) => r.id === body?.entryId)
  if (!row || row.revision !== body.revision) fail('资产版本已变化，请重新打开项目资产。', 409)
  const versions = [row, ...(row.history || [])]
  const assets = store.allAssets()
  function find(choice) {
    const version = versions.find((v) => v.revision === choice?.revision)
    const item = version?.items.find((i) => i.id === choice?.assetId)
    const asset = item && assets.find((a) => a.id === item.id)
    if (!asset) fail('找不到此版本的素材，请刷新资产列表。', 409)
    return { asset, revision: version.revision, label: item.label, name: version.name }
  }
  const from = find(body.from),
    to = body.to && find(body.to)
  if (to && (to.asset.id === from.asset.id || to.asset.kind !== from.asset.kind))
    fail('请选择另一份同类型素材。')
  const sameFile = versions.filter((v) => v.items.some((i) => i.id === from.asset.id)).map((v) => v.revision)
  return { row, from, to, assets, sameFile }
}

function usage(store, project, { row, from, to, assets }) {
  const { id, name, revision } = project
  const file = from.asset.id
  if (from.asset.kind !== 'video' && !project.nodes.some((n) => n.data.assetId === file)) return
  const runs = store.projectRuns(id)
  const nodes = new Map(project.nodes.map((n) => [n.id, n.data]))
  const sources = new Set()
  for (const [key, data] of nodes) {
    const active = data.kind === 'result' ? output(data, runs)?.assetId || data.assetId : data.assetId
    if (active === file) sources.add(key)
  }
  const affected = new Set(project.edges.filter((e) => sources.has(e.source)).map((e) => e.target))
  if (!affected.size) return
  const finals = new Set(
    project.nodes.filter((n) => n.data.kind === 'result' && n.data.finalized).map((n) => n.data.owner),
  )
  const pending = project.nodes.some((n) => n.data.paint?.job)
  const errors = to ? replacementIssues(project, file, to.asset, assets, runs) : new Map()
  const shots = []
  const all = timeline(project, assets, runs, project.shotOrder, 'all').shots
  for (const [i, shot] of all.entries()) {
    if (!affected.has(shot.id)) continue
    const refs = inputs(project, shot.id, assets, runs).filter((r) => r.asset?.id === file)
    if (!refs.length) continue
    const dynamic = refs.some((r) => nodes.get(r.source)?.kind === 'result')
    const fixedImage = refs.some((r) => nodes.get(r.source)?.paint)
    const reason = finals.has(shot.id)
      ? 'final'
      : pending
        ? 'pending'
        : dynamic
          ? 'upstream'
          : errors.get(shot.id)
    shots.push({
      id: shot.id,
      code: shot.shot?.code || '#' + String(i + 1).padStart(2, '0'),
      title: shot.title,
      scene: shot.scene,
      usage: shot.usage,
      labels: refs.map((r) => r.label),
      fixedImage,
      reason,
    })
  }
  if (!shots.length) return
  // A revision protects user edits. Check the visible results too, as a render
  // can complete independently of an edit between preview and submission.
  const token = createHash('sha256')
    .update(
      JSON.stringify([
        row.id,
        row.revision,
        from.revision,
        file,
        to?.revision,
        to?.asset.id,
        id,
        revision,
        shots,
        all.map((s) => s.video?.id),
      ]),
    )
    .digest('hex')
  return { id, name, revision, shots, token }
}

export function catalogUsage(store, catalog, busy) {
  function preview(body) {
    const data = resolve(store, catalog, body)
    const projects = store.projects.rows.map((p) => usage(store, p, data)).filter(Boolean)
    const history = store.snapshots.rows
      .filter(
        (s) =>
          s.catalogChange?.id === data.row.id &&
          [s.catalogChange.from, s.catalogChange.to].includes(data.from.asset.id),
      )
      .sort((a, b) => b.created - a.created)
      .map((s) => ({
        id: s.id,
        name: s.graph.name,
        created: s.created,
        from: s.catalogChange.before,
        to: s.catalogChange.after,
        codes: s.catalogChange.codes,
      }))
    return { projects, history, sameFile: data.sameFile }
  }

  async function apply(body) {
    if (!Array.isArray(body?.projects) || !body.projects.length) fail('请先选择要更新的镜头。')
    const initial = resolve(store, catalog, body)
    if (!initial.to) fail('请选择替换素材。')
    const files = new Map([[initial.to.asset.id, []]])
    if ((await store.inspectMedia(files)).length) fail('目标素材缺失或损坏，请先补回文件。', 409)
    // No await below: validate all selected boards before the first write,
    // then back them all up. A failure rolls already written projects back.
    if (busy()) fail('请在生成任务或队列结束后再替换跨集引用。', 409)
    const data = resolve(store, catalog, body)
    const { from, to, row, assets } = data
    const seen = new Set()
    const changes = body.projects.map((request) => {
      const current = store.projects.rows.find((g) => g.id === request?.id)
      if (!current || seen.has(current.id)) fail('项目已移除或重复，请重新预览。', 409)
      seen.add(current.id)
      const plan = usage(store, current, data)
      if (!plan || request.token !== plan.token || request.revision !== plan.revision)
        fail(current.name + ' 已变化，请重新预览。', 409)
      const chosen = request.shots
      if (!Array.isArray(chosen) || !chosen.length || new Set(chosen).size !== chosen.length)
        fail('镜头选择为空或重复，请重新预览。')
      const targets = chosen.map((id) => {
        const s = plan.shots.find((s) => s.id === id)
        if (!s || s.reason) fail(current.name + ' 中有已定稿或不可替换的镜头，请重新预览。', 409)
        return s
      })
      const destination = { ...to.asset, title: [to.name, to.label].filter(Boolean).join(' · ') }
      const next = replaceReferences(current, from.asset.id, destination, chosen, {
        assets,
        runs: store.projectRuns(current.id),
        retainSource: true,
      })
      return { current, next, codes: targets.map((s) => s.code) }
    })
    const backups = changes.map(({ current, codes }) =>
      store.snapshots.capture(
        {
          projectId: current.id,
          revision: current.revision,
          name: ('资产替换前 · V' + from.revision + ' → V' + to.revision + ' · ' + row.name).slice(0, 80),
        },
        'catalog',
        {
          id: row.id,
          from: from.asset.id,
          to: to.asset.id,
          before: from.revision,
          after: to.revision,
          codes,
        },
      ),
    )
    const written = []
    try {
      for (const { current, next } of changes) {
        store.saveProject(next, current.revision)
        written.push(current)
      }
    } catch (error) {
      const failed = []
      for (const old of written.reverse()) {
        try {
          store.projects.save(old)
        } catch {
          failed.push(old.name)
        }
      }
      if (failed.length)
        fail('以下画布回滚失败，请检查磁盘并从「资产替换前」快照恢复：' + failed.join('、'), 500)
      fail('没有应用任何替换。' + error.message, error.status || 409)
    }
    return {
      projects: changes.map((c) => c.current.id),
      shots: changes.reduce((n, c) => n + c.codes.length, 0),
      backups: backups.map((s) => s.id),
    }
  }
  return { preview, apply }
}
