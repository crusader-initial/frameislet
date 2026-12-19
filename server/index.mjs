import express from 'express'
import { createCatalog, createPresets } from './catalog.mjs'
import { catalogUsage } from './catalogUsage.mjs'
import { createQueue } from './queue.mjs'
import { storageReport, extractFrame } from './media.mjs'
import { registerTimeline } from './timeline.mjs'
import { library } from './library.mjs'
import { resolve } from 'node:path'
import { createStore, fail } from './store.mjs'
import { createClient, createH3 } from './h3.mjs'
import { createSettings } from './settings.mjs'
import { createImages } from './images.mjs'
const port = Number(process.env.PORT || 4318)
const root = resolve(process.env.H3_DATA || 'data')
const store = createStore(root)
const settings = createSettings(root, process.env, () => store.jobs.rows)
const images = createImages(root, store)
let h3 = createH3(store, settings.config())
let queue = createQueue(store, h3)
const app = express()
app.disable('x-powered-by')
app.use((req, res, next) => {
  const host = req.headers.host
  if (
    !['127.0.0.1:' + req.socket.localPort, 'localhost:' + req.socket.localPort].includes(host) ||
    (req.headers.origin && req.headers.origin !== 'http://' + host) ||
    (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-canvas'] !== '1')
  )
    return res.sendStatus(403)
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Resource-Policy': 'same-origin',
  })
  next()
})
app.use('/api', express.json({ limit: '8mb' }), (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})
app.get('/api/health', async (req, res) => {
  // Capture the connection before awaiting an in-flight probe on this client.
  const connection = settings.connection()
  res.json({ ...(await h3.health()), connection })
})
app.get('/api/settings', (req, res) => res.json({ ...settings.get(), connection: settings.connection() }))
app.post('/api/settings/test', async (req, res) => {
  const client = createClient(settings.config(req.body))
  res.json(await client.health())
})
function changeSettings(update) {
  return (req, res) => {
    if (queue.busy()) fail('任务执行中，请等任务结束后再更改模型配置', 409)
    const result = update(req.body)
    h3.close()
    h3 = createH3(store, settings.config())
    queue = createQueue(store, h3)
    res.json(result)
  }
}
app.post('/api/settings', changeSettings(settings.save))
app.post('/api/settings/reset', changeSettings(settings.reset))
app.get('/api/settings/profiles', (req, res) => res.json(settings.profiles()))
app.post('/api/settings/adapters', changeSettings(settings.changeAdapter))
app.post('/api/settings/profiles/save', changeSettings(settings.saveProfile))
app.post('/api/settings/profiles/activate', changeSettings(settings.activate))
app.post('/api/settings/profiles/remove', changeSettings(settings.remove))
app.get('/api/settings/image', (_, res) => res.json(images.settings()))
app.post('/api/settings/image', (req, res) => res.json(images.save(req.body)))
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
app.get('/api/storage', (req, res) => res.json(storageReport(store, templates, catalog.list())))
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
    videoAdapters: settings.adapters(),
    imageSettings: images.settings(),
    connection: settings.connection(),
    catalog: entries,
    graph: store.publicGraph(graph),
    assets: store.allAssets(),
    runs: store.projectRuns(graph.id),
    busy: queue.busy(),
    queue: queue.current(),
  })
})
app.get('/api/jobs', (req, res) =>
  res.json({
    runs: store.projectRuns(req.query.project),
    assets: store.allAssets(),
    busy: queue.busy(),
    queue: queue.current(),
  }),
)
app.post('/api/projects', (req, res) => res.json(store.saveEdit(req.body.graph, req.body.revision)))
app.post('/api/import-project', (req, res) => res.json(store.importProject(req.body)))
app.post('/api/assets/verify', async (req, res) => res.json(await store.verifyAssets(req.body?.ids)))
app.get('/api/queue', (req, res) => res.json(queue.current()))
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
registerTimeline(app, store)
app.use('/api', (req, res) => res.status(404).json({ error: '接口不存在' }))
app.use('/media', express.static(store.media, { fallthrough: false, immutable: true, maxAge: '1y' }))
app.use((err, req, res, next) => {
  const error =
    err.status === 413 ? '文件过大' : err.type === 'entity.parse.failed' ? 'JSON 格式错误' : err.message
  res.status(err.status || 400).json({ error })
})
if (process.argv.includes('--dev')) {
  const { createServer } = await import('vite')
  const deny = [
    '**/.env*',
    '**/.git/**',
    '**/.npmrc',
    '**/*.{crt,pem,key,p12}',
    '**/.h3-settings.json*',
    '**/.image-settings.json*',
    '**/image-jobs/**',
    '**/data/**',
    '**/docs/LOCAL.md',
    '**/output/**',
    '**/scripts/episode.mjs',
    '**/.playwright-cli/**',
    root.replaceAll('\\', '/') + '/**',
  ]
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, fs: { deny } },
    appType: 'spa',
  })
  app.use(vite.middlewares)
} else app.use(express.static(resolve('dist')))
const listener = app.listen(port, process.env.FRAMEISLET_CONTAINER === '1' ? '0.0.0.0' : '127.0.0.1', () =>
  console.log('帧屿已启动 http://127.0.0.1:' + listener.address().port),
)
