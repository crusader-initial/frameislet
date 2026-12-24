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
import { createClient, createH3 } from './h3.mjs'
import { withRenderTiming } from '../shared/renderTiming.mjs'
import { createImages } from './images.mjs'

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
  const describe = (stamp) => settings.forWorkspace(selectedId, !lane || hub.isAdmin(userId), stamp)
  const revoked = '原模型连接已不可用，请重新选择模型后再生成。未向其他服务发送素材。'
  let h3, queue, pollInterval, selection
  function available() {
    if (selection.view.videoChoices.unavailable) fail(revoked, 409)
  }
  const videoLane = lane && {
    ...lane,
    assertEnabled() {
      lane.assertEnabled()
      available()
    },
  }
  function connect(stamp) {
    selection = describe(stamp)
    h3?.close()
    const { config } = selection
    pollInterval = config.interval
    h3 = createH3(store, config, videoLane)
    // On restart a persistent queue can issue its next shot before any HTTP
    // request. Even in personal mode, a damaged choice must block that send.
    queue = createQueue(store, selection.view.videoChoices.unavailable ? { ...h3, submit: available } : h3)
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
  app.get('/api/health', async (req, res) => {
    // Capture the connection before awaiting an in-flight probe on this client.
    const { connection, videoChoices } = selection.view
    if (videoChoices.unavailable) return res.json({ ok: false, connection, error: revoked })
    res.json({ ...(await h3.health()), connection })
  })
  app.get('/api/settings', (req, res) => res.json(selection.summary))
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
    const client = createClient(settings.config(req.body))
    res.json(await client.health())
  })
  function changeSettings(update, follow = () => false) {
    return [
      admin,
      (req, res) => {
        if (hub.anyBusy()) fail('任务执行中，请等任务结束后再更改模型配置', 409)
        const result = update(req.body)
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
  app.get('/api/settings/profiles', admin, (req, res) => res.json(settings.profiles()))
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
    for (const job of store.jobs.rows) if (job.teamWaiting && !job.videoId) h3.waiting(job, 'stop')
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
    if (selection.view.videoChoices.unavailable) suspendVideo()
  }
  return { router: app, store, images, connect, suspend, roleChanged, busy: () => queue.busy(), runsFor }
}
