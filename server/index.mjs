import { channelCosts } from '../shared/videoPricing.mjs'
import express from 'express'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createSettings } from './settings.mjs'
import { createAccounts } from './accounts.mjs'
import { createDispatch } from './dispatch.mjs'
import { diskSpace } from './diskSpace.mjs'
import { createShares } from './shares.mjs'
import { createWorkspace } from './workspace.mjs'
import { fail } from './store.mjs'

const env = process.env
const port = Number(env.PORT || 4318)
const root = resolve(env.H3_DATA || 'data')
const mode = env.FRAMEISLET_MODE || 'personal'
if (!['personal', 'team'].includes(mode)) throw Error('FRAMEISLET_MODE 仅支持 personal 或 team')
const team = mode === 'team'
const dev = process.argv.includes('--dev')
const bind =
  env.FRAMEISLET_CONTAINER === '1'
    ? '0.0.0.0'
    : team && env.FRAMEISLET_BIND
      ? env.FRAMEISLET_BIND
      : '127.0.0.1'
const configured = team
  ? (env.FRAMEISLET_ORIGINS || '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
  : []
const hosts = new Map()
for (const raw of configured) {
  const url = new URL(raw)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    raw.replace(/\/$/, '') !== url.origin ||
    url.host.includes('*') ||
    url.username ||
    url.password
  )
    throw Error('请在 FRAMEISLET_ORIGINS 中填写准确的来源地址，包含协议、域名或 IP 及非默认端口')
  if (
    url.protocol === 'http:' &&
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
    env.FRAMEISLET_ALLOW_HTTP !== '1'
  )
    throw Error('团队模式推荐使用 HTTPS。仅在可信隔离网络测试 HTTP 时显式设置 FRAMEISLET_ALLOW_HTTP=1')
  if (url.protocol === 'http:' && env.FRAMEISLET_SECURE_COOKIE === '1')
    throw Error('安全会话 Cookie 要求所有地址使用 HTTPS')
  if (hosts.has(url.host) && hosts.get(url.host) !== url.origin) throw Error('同一主机和端口应只配置一个协议')
  hosts.set(url.host, url.origin)
}
if (team && !hosts.size && env.FRAMEISLET_SECURE_COOKIE === '1')
  throw Error('请为安全会话配置 HTTPS 来源 FRAMEISLET_ORIGINS')
if (team && dev)
  throw Error('团队模式请运行 npm run build 后使用 npm start，避免将开发服务器和源码发布到内网')
const app = express()
app.disable('x-powered-by')
app.use((req, res, next) => {
  const host = req.headers.host
  const local = ['127.0.0.1:' + req.socket.localPort, 'localhost:' + req.socket.localPort].includes(host)
  const expected = hosts.size ? hosts.get(host) : local ? 'http://' + host : undefined
  const write = !['GET', 'HEAD'].includes(req.method)
  if (req.path === '/readyz' && !write && local) return res.sendStatus(200)
  if (
    !expected ||
    ((req.headers.origin || (team && write)) && req.headers.origin !== expected) ||
    (write && req.headers['x-canvas'] !== '1')
  )
    return res.sendStatus(403)
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
  })
  if (team && !req.path.startsWith('/assets/')) res.set('Cache-Control', 'private, no-store')
  next()
})

const configRoot = team ? join(root, 'team') : root
mkdirSync(configRoot, { recursive: true, mode: 0o700 })
const studios = new Map()
const accounts = team
  ? createAccounts(
      configRoot,
      env,
      (id) => studios.get(id)?.suspend(),
      (id) => studios.get(id)?.roleChanged(),
    )
  : null
const dispatch = team ? createDispatch(env, (id) => accounts.get(id)?.disabled === false) : undefined
const all = () => Array.from(studios.values())
const settings = createSettings(configRoot, env, () => all().flatMap((s) => s.store.jobs.rows))
const hub = {
  settings,
  dispatch,
  configRoot,
  isAdmin: (id) => !team || accounts.get(id)?.role === 'admin',
  quotaMiB: (id) => accounts?.get(id)?.quotaMiB || 0,
  checkUser(req) {
    if (team && accounts.identify(req)?.id !== req.user.id) fail('请重新登录', 401)
  },
  anyBusy: () => all().some((s) => s.busy()),
  reconnect: () => all().forEach((s) => s.connect()),
  imagesBusy: () => all().some((s) => s.images.busy()),
  syncImages: (source) =>
    all().forEach((s) => {
      if (s.images !== source) s.images.reload()
    }),
}
function workspace(id) {
  if (!studios.has(id)) {
    if (team && !accounts.get(id)) fail('成员不存在', 404)
    const path = team ? join(configRoot, 'workspaces', id) : root
    studios.set(id, createWorkspace(path, id, hub))
  }
  return studios.get(id)
}
// Load persisted queues without waiting for the first browser visit.
if (team) {
  for (const user of accounts.list()) {
    const studio = workspace(user.id)
    if (user.disabled) studio.suspend()
  }
} else workspace('personal')

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})
if (team) {
  app.use(['/api', '/media'], (req, res, next) => {
    if (
      req.baseUrl === '/api' &&
      ((req.method === 'POST' && req.path === '/team/login') ||
        (req.method === 'GET' && req.path === '/team/session'))
    )
      return next()
    const user = accounts.identify(req)
    if (!user) fail('请先登录团队账号', 401)
    req.user = user
    const scope = req.get('X-FrameIslet-Scope')
    if ((scope || !['GET', 'HEAD'].includes(req.method)) && scope !== req.teamScope)
      fail('登录账号已切换，请刷新页面', 401)
    next()
  })
  app.use('/api/team', express.json({ limit: '64kb' }), accounts.router)
  app.get('/api/team/usage', (req, res) => {
    const people = req.user.role === 'admin' ? accounts.list() : [req.user]
    const report = dispatch.usage(people)
    for (const entry of report.users) {
      const store = studios.get(entry.id)?.store
      const limitBytes = hub.quotaMiB(entry.id) * 1024 ** 2 || null
      entry.channels = channelCosts(
        (store?.jobs.rows || []).filter(
          (row) =>
            entry.id === req.user.id || (!row.personal && (row.protocol !== 'xyq' || row.teamId !== '0')),
        ),
      )
      entry.quota = store?.quota() || { usedBytes: 0, limitBytes, availableBytes: limitBytes }
    }
    res.json(report)
  })
} else app.get('/api/team/session', (req, res) => res.json({ mode: 'personal', user: null, scope: '' }))

app.use('/api', express.json({ limit: '8mb' }))
if (team) {
  const shares = createShares(configRoot, accounts, workspace, {
    connection: settings.connection,
    get: settings.get,
    adapters: () => settings.forWorkspace('', false).view.videoAdapters,
  })
  app.use((req, res, next) => {
    if (!req.user) return next()
    // Recheck after slow uploads and immediately before any workspace mutation.
    if (accounts.identify(req)?.id !== req.user.id) fail('请重新登录', 401)
    shares(req, res, next)
  })
  app.use((req, res, next) => {
    if (!req.user) return next()
    workspace(req.user.id).router(req, res, next)
  })
} else app.use(workspace('personal').router)
app.get('/api/storage/disk', async (req, res) => {
  if (Object.keys(req.query).length) fail('磁盘查询不接受参数')
  try {
    res.json(await diskSpace(root))
  } catch {
    // statfs errors can include the absolute path of the data volume.
    fail('暂时无法读取服务器数据盘容量，请稍后重试', 503)
  }
})
app.use('/api', (req, res) => res.status(404).json({ error: '接口不存在' }))
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)
  const status = err.status || 400
  const error =
    status === 413
      ? '文件过大'
      : err.type === 'entity.parse.failed'
        ? 'JSON 格式错误'
        : team && err.code
          ? '无法完成操作，请检查文件及存储空间'
          : err.message
  if (err.shareExpired) res.set('X-FrameIslet-Share-Expired', '1')
  res.status(status).json({ error })
})
if (process.argv.includes('--dev')) {
  const { createServer } = await import('vite')
  const deny = [
    '**/.env*',
    '**/.git/**',
    '**/.npmrc',
    '**/*.{crt,pem,key,p12}',
    '**/.h3-settings.json*',
    '**/.frameislet-video-choice.json*',
    '**/.frameislet-video-accounts.json*',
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
} else {
  if (team) {
    app.get(['/', '/index.html'], (req, res) => {
      const html = readFileSync(resolve('dist/index.html'), 'utf8')
      res.type('html').send(html.replace('<head>', '<head><meta name="frameislet-mode" content="team">'))
    })
  }
  app.use(express.static(resolve('dist'), { index: false }))
  if (!team) app.get('/', (req, res) => res.sendFile(resolve('dist/index.html')))
}
const listener = app.listen(port, bind, () => {
  const url = (port && configured[0]) || 'http://127.0.0.1:' + listener.address().port
  console.log('帧屿已启动 ' + url)
  if (team) console.log('团队模式 · ' + accounts.list().length + ' 位成员')
})
