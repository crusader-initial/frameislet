import { registerXyq } from './xyqBilling.mjs'
import express from 'express'
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { registerImportChunks } from './importChunks.mjs'
import { createCatalog, createPresets } from './catalog.mjs'
import { catalogUsage } from './catalogUsage.mjs'
import { createQueue } from './queue.mjs'
import { storageReport, extractFrame } from './media.mjs'
import { registerTimeline } from './timeline.mjs'
import { library } from './library.mjs'
import { createStore, fail } from './store.mjs'
import { createClient, createH3, pending } from './h3.mjs'
import { withRenderTiming } from '../shared/renderTiming.mjs'
import { createImages } from './images.mjs'
import { createPersonalVideos } from './personalVideos.mjs'

function savedChoice(file) {
  try {
    const { selectedId } = JSON.parse(readFileSync(file, 'utf8'))
    if (
      typeof selectedId === 'string' &&
      (selectedId === '' || selectedId === 'default' || /^[a-f0-9-]{36}$/.test(selectedId))
    )
      return selectedId
  } catch (error) {
    if (error.code === 'ENOENT') return ''
  }
  // Never silently route an unreadable selection to the team default.
  return 'unavailable'
}

export function createWorkspace(root, userId, hub) {
  const app = express.Router()
  const store = createStore(root, () => hub.quotaMiB?.(userId) || 0)
  const { settings } = hub
  const lane = hub.dispatch?.workspace(userId, store)
  const images = createImages(root, store, hub.configRoot, lane)
  const accounts = createPersonalVideos(root, { jobs: () => store.jobs.rows, userId })
  const choiceFile = join(root, '.frameislet-video-choice.json')
  let selectedId = savedChoice(choiceFile)
  function remember(id) {
    if (selectedId === id) return
    const temp = choiceFile + '.' + randomUUID()
    try {
      writeFileSync(temp, JSON.stringify({ selectedId: id }), { mode: 0o600, flag: 'wx', flush: true })
      renameSync(temp, choiceFile)
      selectedId = id
    } catch {
      fail('无法保存个人模型选择，请检查工作区存储', 503)
    } finally {
      rmSync(temp, { force: true })
    }
  }
  function describe(stamp) {
    const team = settings.forWorkspace(selectedId, !lane || hub.isAdmin(userId), stamp, userId)
    const { view } = team
    const { revision } = view.connection
    view.videoChoices.items.push(...accounts.connections(revision))
    const own = accounts.resolve(selectedId, revision)
    if (!own) return team
    delete view.videoChoices.unavailable
    view.connection = own.config.connection
    return { view, config: own.config, summary: { ...own.summary, connection: view.connection } }
  }
  const revoked = '原模型连接已不可用，请重新选择模型后再生成。未向其他服务发送素材。'
  let h3, queue, pollInterval, selection
  const clientById = new Map()
  let settled
  const visible = (id) => selection.view.videoChoices.items.some((item) => item.id === id)
  function available(id) {
    if (selection.view.videoChoices.unavailable || (id !== undefined && !visible(id))) fail(revoked, 409)
  }
  // Credentials are resolved from the server-side allowlist only. A graph
  // persists a profile ID, never an endpoint, secret or billing-space override.
  function profile(id) {
    const { connection } = selection.view
    if (!visible(id)) fail(revoked, 409)
    if (connection.id === id) return selection.config
    const own = accounts.resolve(id, connection.revision)
    if (own) return own.config
    const choice = settings.forWorkspace(id, !lane || hub.isAdmin(userId), connection.revision, userId)
    if (choice.view.videoChoices.unavailable || choice.view.connection.id !== id) fail(revoked, 409)
    return choice.config
  }
  function createRenderer(config, recover) {
    const id = config.connection.id
    const videoLane = lane && {
      ...lane,
      assertEnabled() {
        lane.assertEnabled()
        available(id)
      },
    }
    const renderer = createH3(store, config, videoLane, recover)
    renderer.onSettled((job) => settled?.(job))
    clientById.set(id, renderer)
    return renderer
  }
  function rendererFor(id = selection.view.connection.id) {
    available(id)
    if (!clientById.has(id)) return createRenderer(profile(id), [])
    return clientById.get(id)
  }
  const pool = {
    rendererFor,
    onSettled(fn) {
      settled = fn
    },
    // Existing jobs keep their original engine even after access is revoked.
    // Its lane checks current permissions at admission, before any upload.
    waiting(job, action) {
      const renderer = clientById.get(job.profileId || h3.profileId)
      if (renderer) renderer.waiting(job, action)
    },
  }
  function connect(stamp) {
    selection = describe(stamp)
    for (const client of clientById.values()) client.close()
    clientById.clear()
    settled = undefined
    const { config } = selection
    pollInterval = config.interval
    // Partition startup recovery once. The default client also marks orphaned
    // jobs paused/failed via sameReceiver, without contacting another service.
    const fallback = config.connection.id
    const groups = new Map([[fallback, []]])
    for (const job of store.jobs.rows) {
      if (!pending(job) && !['paused', 'uncertain', 'download_failed'].includes(job.status)) continue
      const id = job.profileId && visible(job.profileId) ? job.profileId : fallback
      if (!groups.has(id)) groups.set(id, [])
      groups.get(id).push(job)
    }
    for (const [id, jobs] of groups) createRenderer(profile(id), jobs)
    h3 = clientById.get(fallback)
    queue = createQueue(store, h3, pool)
  }
  connect()
  const runsFor = (id) => (lane ? lane.runs(store.projectRuns(id)) : store.projectRuns(id))
  // Only an owner's personal view may include estimates from other projects.
  // The shared view calls runsFor directly and receives no cross-project data.
  const activityFor = (id) => withRenderTiming(runsFor(id), store.jobs.rows, pollInterval)
  const admin = (req, res, next) => {
    if (hub.dispatch && req.user?.role !== 'admin') fail('仅团队管理员可管理模型连接', 403)
    next()
  }
  registerXyq(app, {
    admin,
    settings,
    userId,
    hub,
    store,
    current(id) {
      available(id)
      return id === undefined ? selection.config : profile(id)
    },
    resolve: profile,
  })
  app.get('/api/health', async (req, res) => {
    // Capture the receiver before awaiting a probe. Never reuse the workspace
    // probe for a pinned shot, even when both use the same protocol.
    const { connection, videoChoices } = selection.view
    if (videoChoices.unavailable) return res.json({ ok: false, connection, error: revoked })
    const engine = rendererFor(req.query.profileId)
    const result = await engine.health()
    hub.checkUser(req)
    if (engine !== rendererFor(req.query.profileId)) fail('模型选择已变更，请刷新后再试', 409)
    res.json({ ...result, connection: engine.connection })
  })
  app.get('/api/settings', (req, res) => res.json(selection.summary))
  app.get('/api/video-platforms', admin, (req, res) => res.json(settings.platforms.list()))
  for (const action of ['spaces', 'preview', 'save', 'remove']) {
    app.post('/api/video-platforms/' + action, admin, async (req, res) => {
      const edit = action === 'save' || action === 'remove'
      const guard = () => {
        hub.checkUser(req)
        if (hub.dispatch && !hub.isAdmin(userId)) fail('仅团队管理员可管理模型连接', 403)
        if (edit && hub.anyBusy()) fail('任务执行中，请等任务结束后再更改模型配置', 409)
      }
      const data = await settings.platforms[action](req.body, userId, guard)
      if (edit) hub.reconnect()
      hub.checkUser(req)
      res.json(data)
    })
  }
  // Personal accounts belong to this authenticated workspace, including for
  // admins. They can only use the built-in providers, never custom endpoints.
  app.get('/api/video-accounts', (req, res) => res.json(accounts.list()))
  for (const action of ['spaces', 'preview', 'save', 'remove']) {
    app.post('/api/video-accounts/' + action, async (req, res) => {
      const edit = action === 'save' || action === 'remove'
      const guard = () => {
        hub.checkUser(req)
        if (edit && queue.busy()) fail('请等自己的视频任务和队列结束后再修改个人账号', 409)
      }
      const data = await accounts[action](req.body, guard)
      if (edit) connect(randomUUID())
      hub.checkUser(req)
      res.json(data)
    })
  }
  app.get('/api/video-choice', (req, res) => res.json(selection.view))
  app.post('/api/video-choice', (req, res) => {
    const { id, revision } = req.body || {}
    if (typeof id !== 'string' || Object.keys(req.body).some((key) => !['id', 'revision'].includes(key)))
      fail('请从可用模型列表中选择')
    const { connection, videoChoices } = selection.view
    if (revision !== connection.revision) fail('模型选择已变化，请刷新后重新选择', 409)
    if (id && !videoChoices.items.some((item) => item.id === id)) fail('此连接不可用，请联系管理员', 403)
    if (id !== selectedId) {
      if (queue.busy()) fail('请先完成或停止自己的视频任务和队列，再切换模型', 409)
      remember(id)
      // A → B → A must invalidate the first A, even if no admin settings changed.
      connect(randomUUID())
    }
    res.json(selection.view)
  })
  app.post('/api/settings/test', admin, async (req, res) => {
    const client = createClient(settings.config(req.body, userId))
    res.json(await client.health())
  })
  function changeSettings(update, follow = () => false) {
    return [
      admin,
      (req, res) => {
        if (hub.anyBusy()) fail('任务执行中，请等任务结束后再更改模型配置', 409)
        const result = update(req.body, userId)
        try {
          if (follow(req.body)) remember('')
        } finally {
          hub.reconnect()
        }
        res.json(result)
      },
    ]
  }
  app.post(
    '/api/settings',
    changeSettings(settings.save, () => true),
  )
  app.post(
    '/api/settings/reset',
    changeSettings(settings.reset, () => true),
  )
  app.get('/api/settings/profiles', admin, (req, res) => res.json(settings.profiles(userId)))
  app.post('/api/settings/adapters', changeSettings(settings.changeAdapter))
  app.post(
    '/api/settings/profiles/save',
    changeSettings(settings.saveProfile, (body) => body.activate !== false),
  )
  app.post(
    '/api/settings/profiles/activate',
    changeSettings(settings.activate, () => true),
  )
  app.post('/api/settings/profiles/remove', changeSettings(settings.remove))
  app.get('/api/settings/image', (_, res) => res.json(images.settings()))
  app.post('/api/settings/image', admin, (req, res) => {
    if (hub.imagesBusy()) fail('图片生成中，请等任务结束后再更改配置', 409)
    const next = images.save(req.body)
    hub.syncImages(images)
    res.json(next)
  })
  app.post('/api/images', async (req, res) => res.json(await images.submit(req.body)))
  app.get('/api/images/:id', (req, res) => res.json(images.status(req.params.id)))
  const catalog = createCatalog(root, store.allAssets)
  const crossProject = catalogUsage(store, catalog, () => queue.busy())
  app.post('/api/catalog/usage', (req, res) => res.json(crossProject.preview(req.body)))
  app.post('/api/catalog/replace', async (req, res) => res.json(await crossProject.apply(req.body)))
  app.get('/api/catalog', (_req, res) => res.json(catalog.list()))
  app.post('/api/catalog', (req, res) => res.json(catalog.save(req.body)))
  app.post('/api/catalog/remove', (req, res) => res.json(catalog.remove(req.body)))
  const presets = createPresets(root)
  app.get('/api/presets', (_req, res) => res.json(presets.list()))
  app.post('/api/presets', (req, res) => res.json(presets.save(req.body)))
  app.post('/api/presets/remove', (req, res) => res.json(presets.remove(req.body)))
  const templates = library(root, store.allAssets)
  app.get('/api/storage/quota', (_req, res) => res.json(store.quota()))
  app.get('/api/storage', (_req, res) =>
    res.json({ ...storageReport(store, templates, catalog.list()), quota: store.quota() }),
  )
  app.post('/api/frame', async (req, res) => {
    const frame = await extractFrame(store, req.body)
    res.set({
      'X-Frame-Index': String(frame.index),
      'X-Frame-Count': String(frame.count),
      'X-Frame-Time': String(frame.time),
    })
    res.type('png').send(frame.png)
  })
  app.get('/api/snapshots', (req, res) => res.json(store.snapshots.list(req.query.project)))
  app.get('/api/snapshots/compare', (req, res) =>
    res.json(store.snapshots.compare(req.query, store.allAssets())),
  )
  app.post('/api/snapshots', (req, res) => res.json(store.snapshots.capture(req.body)))
  app.post('/api/snapshots/preview', async (req, res) => res.json(await store.snapshots.preview(req.body)))
  app.post('/api/snapshots/shot-plan', async (req, res) =>
    res.json(await store.snapshots.shotPlan(req.body, store.allAssets())),
  )
  function idleForRestore() {
    if (queue.busy()) fail('请先等生成任务结束，再恢复快照', 409)
  }
  app.post('/api/snapshots/restore-shot', async (req, res) => {
    idleForRestore()
    res.json(await store.snapshots.shotPlan(req.body, store.allAssets(), true, idleForRestore))
  })
  app.post('/api/snapshots/restore', async (req, res) => {
    idleForRestore()
    res.json(await store.snapshots.restore(req.body, idleForRestore))
  })
  app.get('/api/templates', (req, res) => res.json(templates.list()))
  app.get('/api/templates/:id', (req, res) => res.json(templates.get(req.params.id)))
  app.post('/api/templates', (req, res) => res.json(templates.save(req.body)))
  app.post('/api/templates/remove', (req, res) => res.json(templates.remove(req.body.id)))
  app.get('/api/state', (req, res) => {
    const { project } = req.query
    const projects = store.projects.rows
      .map(({ id, name, updated, nodes }) => ({ id, name, updated, count: nodes.length }))
      .sort((a, b) => b.updated - a.updated)
    if (!projects.length)
      fail(
        '所有画布均无法读取。原文件已保留，请检查工作区并从备份恢复后重启服务。' +
          store.storageIssues.join('、'),
        503,
      )
    const graph = store.projects.rows.find((g) => g.id === (project || projects[0].id))
    if (!graph) fail('找不到画布', 404)
    const storageIssues = [...store.storageIssues]
    let entries = []
    try {
      entries = catalog.list()
    } catch {
      storageIssues.push('catalog.json')
    }
    res.json({
      projects,
      storageIssues,
      ...selection.view,
      imageSettings: images.settings(),
      catalog: entries,
      graph: store.publicGraph(graph),
      assets: store.allAssets(),
      runs: activityFor(graph.id),
      busy: queue.busy(),
      queue: queue.current(),
    })
  })
  app.get('/api/jobs', (req, res) =>
    res.json({
      runs: activityFor(req.query.project),
      assets: store.allAssets(),
      busy: queue.busy(),
      queue: queue.current(),
    }),
  )
  app.post('/api/projects', (req, res) => res.json(store.saveEdit(req.body.graph, req.body.revision)))
  app.post('/api/import-project', (req, res) => res.json(store.importProject(req.body)))
  app.post('/api/assets/video-reference', (req, res) => {
    if (queue.busy()) fail('请在生成任务和队列结束后修改视频绑定', 409)
    store.linkVideo(req.body)
    res.json({ ok: true })
  })
  app.post('/api/assets/verify', async (req, res) => res.json(await store.verifyAssets(req.body?.ids)))
  app.get('/api/queue', (req, res) => res.json(queue.current()))
  app.post(['/api/queue', '/api/queue/control', '/api/jobs', '/api/resume'], (req, res, next) => {
    if (req.path !== '/api/queue/control' || req.body?.action !== 'stop') available()
    next()
  })
  app.post('/api/queue', (req, res) => res.json(queue.start(req.body)))
  app.post('/api/queue/control', (req, res) => res.json(queue.control(req.body)))
  app.post('/api/jobs', (req, res) => res.json(queue.manual(req.body)))
  app.post('/api/jobs/end-tracking', (req, res) => res.json(h3.endTracking(req.body)))
  app.post('/api/resume', (req, res) =>
    res.json(queue.resumeJob(req.body.id, req.body.videoId, req.body.connection)),
  )
  app.post(
    ['/api/assets', '/api/import-result'],
    (req, res, next) => {
      const limit = req.path === '/api/import-result' ? '512mb' : '30mb'
      express.raw({ type: 'application/octet-stream', limit })(req, res, next)
    },
    async (req, res) => {
      hub.checkUser(req)
      const name = req.query.name
      if (
        typeof name !== 'string' ||
        !name ||
        name.length > 255 ||
        /[\\/\x00-\x1F]/.test(name) ||
        !Buffer.isBuffer(req.body)
      )
        fail('无效文件')
      const result = req.path === '/api/import-result'
      if (result && !name.toLowerCase().endsWith('.mp4')) fail('工程包的成片应为 MP4')
      res.json(await store.addAsset(req.body, name, result, req.query.expected))
    },
  )
  registerImportChunks(app, root, store, hub)
  registerTimeline(app, store)
  app.use(
    '/media',
    express.static(
      store.media,
      hub.dispatch
        ? { fallthrough: false, cacheControl: false, etag: false, lastModified: false }
        : { fallthrough: false, immutable: true, maxAge: '1y' },
    ),
  )
  function suspendVideo() {
    const current = queue.current()
    if (current && ['paused', 'running'].includes(current.status))
      queue.control({ id: current.id, action: 'stop' })
    for (const job of store.jobs.rows) if (job.teamWaiting && !job.videoId) pool.waiting(job, 'stop')
  }
  function suspend() {
    suspendVideo()
    images.cancelWaiting?.()
  }
  function roleChanged() {
    if (!queue.busy()) return connect(randomUUID())
    // Keep already submitted work on its original receiver. A demotion
    // stops any unissued items and immediately removes private choices.
    selection = describe(selection.view.connection.revision)
    const lostAccess = (id) => id && !visible(id)
    if (
      selection.view.videoChoices.unavailable ||
      store.jobs.rows.some((job) => job.teamWaiting && lostAccess(job.profileId)) ||
      queue
        .current()
        ?.items.some(
          (item) => !['completed', 'skipped'].includes(item.status) && lostAccess(item.connection?.id),
        )
    )
      suspendVideo()
  }
  return { router: app, store, images, connect, suspend, roleChanged, busy: () => queue.busy(), runsFor }
}
