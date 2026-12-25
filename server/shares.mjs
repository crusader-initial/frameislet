import express from 'express'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { validateGraph, validId } from '../shared/graph.mjs'
import { fail } from './store.mjs'

// Share grants expose a single live graph. Neither admins nor recipients use the
// owner's private router. The allowlist only follows links present in this graph.
function graphFiles(graph) {
  const ids = new Set()
  for (const { data } of graph.nodes) {
    if (data.assetId) ids.add(data.assetId)
    if (data.extracted?.assetId) ids.add(data.extracted.assetId)
    for (const version of data.paint?.versions || []) ids.add(version.assetId)
  }
  return ids
}

function available(graph, runs, uploaded) {
  const ids = graphFiles(graph)
  for (const r of runs) {
    if (r.assetId) ids.add(r.assetId)
    for (const f of r.input?.files || []) if (f.id) ids.add(f.id)
  }
  for (const id of uploaded || []) ids.add(id)
  return ids
}

export function createShares(root, accounts, workspace, settings) {
  const path = join(root, 'shares.json')
  let grants = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : []
  if (
    !Array.isArray(grants) ||
    !grants.every(
      (g) =>
        g &&
        [g.id, g.ownerId, g.memberId, g.projectId].every(validId) &&
        ['view', 'edit'].includes(g.permission) &&
        Array.isArray(g.uploaded) &&
        g.uploaded.every(validId),
    )
  )
    fail('团队共享记录损坏，请检查备份', 503)
  function persist(rows) {
    const temp = path + '.tmp'
    writeFileSync(temp, JSON.stringify(rows), { mode: 0o600 })
    renameSync(temp, path)
    grants = rows
  }
  function project(ownerId, projectId) {
    return workspace(ownerId).store.projects.rows.find((p) => p.id === projectId)
  }
  function list(user) {
    const incoming = [],
      outgoing = []
    for (const g of grants) {
      if (user.id !== g.memberId && user.id !== g.ownerId) continue
      const member = accounts.get(g.memberId),
        owner = accounts.get(g.ownerId)
      if (!member || !owner || owner.disabled) continue
      const graph = project(owner.id, g.projectId)
      if (!graph) continue
      const entry = {
        id: g.id,
        projectId: g.projectId,
        owner: owner.username,
        name: graph.name,
        permission: g.permission,
      }
      if (owner.id === user.id) outgoing.push({ ...entry, memberId: member.id, member: member.username })
      else incoming.push(entry)
    }
    return { incoming, outgoing }
  }
  function update(user, { projectId, memberId, permission } = {}) {
    const member = accounts.get(memberId)
    if (
      !member ||
      memberId === user.id ||
      !['view', 'edit', 'none'].includes(permission) ||
      (member.disabled && permission !== 'none')
    )
      fail('请选择有效的成员和共享权限')
    if (!project(user.id, projectId)) fail('只能共享自己的项目', 403)
    const other = grants.filter(
      (g) => g.ownerId !== user.id || g.projectId !== projectId || g.memberId !== memberId,
    )
    // Changing rights always invalidates previously opened edit sessions and media URLs.
    if (permission !== 'none')
      other.push({ id: randomUUID(), ownerId: user.id, memberId, projectId, permission, uploaded: [] })
    persist(other)
    return list(user)
  }
  function access(req, id, write = false) {
    const g = grants.find((g) => g.id === id && g.memberId === req.user.id)
    const owner = g && accounts.get(g.ownerId)
    if (!g || !owner || owner.disabled || !project(owner.id, g.projectId)) {
      throw Object.assign(new Error('共享已失效，请返回我的画布'), { status: 403, shareExpired: true })
    }
    if (write && g.permission !== 'edit') fail('这张画布仅可查看', 403)
    return g
  }
  function context(req, id, write = false) {
    const grant = access(req, id, write)
    const { store, runsFor } = workspace(grant.ownerId)
    const graph = project(grant.ownerId, grant.projectId)
    if (req.query.project && req.query.project !== graph.id) fail('此授权仅限指定的画布', 403)
    const shots = new Set(graph.nodes.filter((n) => n.data.kind === 'generate').map((n) => n.id))
    const runs = runsFor(graph.id).filter((r) => shots.has(r.nodeId))
    const allowed = available(graph, runs, grant.uploaded)
    const assets = store.allAssets().filter((a) => allowed.has(a.id) || a.url.startsWith('/samples/'))
    return { grant, store, graph, runs, assets }
  }
  const linked = ({ seedanceVideo, happywanVideo, mappingId, ...a }, g) =>
    a.filename ? { ...a, url: '/api/team/shares/' + g.id + '/media/' + a.filename } : a
  const router = express.Router()
  router.get('/api/team/shares', (req, res) => res.json(list(req.user)))
  router.post('/api/team/shares', (req, res) => res.json(update(req.user, req.body)))
  router.get('/api/team/shares/:grant/media/:file', (req, res) => {
    const { store, assets } = context(req, req.params.grant)
    const file = assets.find((a) => a.filename && a.filename === req.params.file)
    if (!file) fail('素材不在共享范围', 404)
    res.sendFile(store.pathFor(file), { cacheControl: false, lastModified: false })
  })
  const shared = express.Router()
  function sharedGraph(graph) {
    return {
      ...graph,
      nodes: graph.nodes.map(({ data: { videoProfileId, ...data }, ...node }) => ({ ...node, data })),
    }
  }
  function read(req, res, full) {
    const { store, grant, graph, runs, assets } = context(req, req.get('X-FrameIslet-Share'))
    // Existing takes and references are part of the shared canvas. Provider
    // tracking IDs, upstream diagnostics and the rest of the library stay private.
    const activity = {
      runs: runs.map(
        ({
          videoId,
          endpoint,
          profileId,
          personal,
          error,
          billingId,
          teamId,
          teamName,
          credits,
          estimatedCost,
          ...run
        }) => {
          if (!run.input?.files) return run
          return {
            ...run,
            input: { ...run.input, files: run.input.files.map(({ mappingId, ...file }) => file) },
          }
        },
      ),
      assets: assets.map((a) => {
        const asset = linked(a, grant)
        const legacy =
          a.generated && runs.find((r) => r.assetId === a.id && r.videoId && a.name === r.videoId + '.mp4')
        if (!legacy) return asset
        const title = 'render-' + legacy.id
        return { ...asset, name: title + '.mp4', title }
      }),
      queue: null,
    }
    if (!full) return res.json(activity)
    const { id, name, updated, nodes } = graph
    res.json({
      ...activity,
      projects: [{ id, name, updated, count: nodes.length }],
      graph: sharedGraph(store.publicGraph(graph)),
      catalog: [],
      storageIssues: [],
      connection: settings.connection(),
      videoAdapters: settings.adapters(),
      imageSettings: { enabled: false },
      permission: grant.permission,
    })
  }
  shared.get('/api/state', (req, res) => read(req, res, true))
  shared.get('/api/jobs', (req, res) => read(req, res, false))
  shared.get('/api/health', (req, res) => res.json({ ok: false, connection: settings.connection() }))
  shared.get('/api/settings', (req, res) =>
    res.json({ ...settings.get(), connection: settings.connection() }),
  )
  shared.get('/api/settings/image', (req, res) => res.json({ enabled: false }))
  shared.post('/api/projects', (req, res) => {
    const { store, graph, assets } = context(req, req.get('X-FrameIslet-Share'), true)
    const candidate = req.body?.graph
    if (candidate?.id !== graph.id || req.body.revision !== graph.revision) {
      if (candidate?.id !== graph.id) fail('不能修改其他画布', 403)
      fail('另一窗口已更新这个画布。请先导出备份，再刷新页面。', 409)
    }
    validateGraph(candidate)
    const originalShots = new Set(graph.nodes.filter((n) => n.data.kind === 'generate').map((n) => n.id))
    const hidden = new Set(
      store
        .projectRuns(graph.id)
        .filter((r) => !originalShots.has(r.nodeId))
        .map((r) => r.nodeId),
    )
    if (candidate.nodes.some((n) => hidden.has(n.id))) fail('无法引入画布以外的历史镜头，请让所有者恢复', 403)
    const allowed = new Set(assets.map((a) => a.id))
    if ([...graphFiles(candidate)].some((id) => !allowed.has(id)))
      fail('引用了共享范围以外的素材，请重新上传', 403)
    const jobs = new Set(graph.nodes.map((n) => n.data.paint?.job?.id).filter(Boolean))
    if (candidate.nodes.some((n) => n.data.paint?.job && !jobs.has(n.data.paint.job.id)))
      fail('不能绑定其他图片任务', 403)
    // Per-shot billing destinations stay private and owner-controlled.
    // Preserve an existing pin on unrelated shared edits, including autosaves.
    const pins = new Map(
      graph.nodes.filter((n) => n.data.videoProfileId).map((n) => [n.id, n.data.videoProfileId]),
    )
    for (const node of candidate.nodes) {
      if (node.data.videoProfileId !== undefined) fail('仅画布所有者可指定镜头模型', 403)
      if (node.data.kind === 'generate' && pins.has(node.id)) node.data.videoProfileId = pins.get(node.id)
    }
    res.json(sharedGraph(store.saveEdit(candidate, req.body.revision)))
  })
  shared.post(
    '/api/assets',
    express.raw({ type: 'application/octet-stream', limit: '30mb' }),
    async (req, res) => {
      const { name } = req.query
      if (
        typeof name !== 'string' ||
        !name ||
        name.length > 255 ||
        /[\\/\x00-\x1f]/.test(name) ||
        !Buffer.isBuffer(req.body)
      )
        fail('无效文件')
      const id = req.get('X-FrameIslet-Share')
      if (accounts.identify(req)?.id !== req.user.id) fail('会话已失效', 401)
      const grant = access(req, id, true)
      const { store } = workspace(grant.ownerId)
      const asset = await store.addAsset(req.body, name).catch((error) => {
        if (error.status === 507) fail('画布所有者的素材配额不足，请联系所有者或团队管理员。', 507)
        throw error
      })
      if (accounts.identify(req)?.id !== req.user.id) fail('会话已失效', 401)
      const current = access(req, id, true)
      if (!current.uploaded.includes(asset.id))
        persist(grants.map((g) => (g.id === id ? { ...g, uploaded: [...g.uploaded, asset.id] } : g)))
      res.json(linked(asset, current))
    },
  )
  shared.use((req, res) => fail('共享编辑只支持这张画布的编辑和素材上传。请让所有者生成或管理项目。', 403))
  router.use((req, res, next) => {
    const id = req.get('X-FrameIslet-Share')
    if (!id) return next()
    access(req, id)
    shared(req, res, next)
  })
  return router
}
