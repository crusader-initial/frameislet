import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { mockGateway } from '../scripts/mock-video.mjs'
import { videoAdapter } from '../server/adapters.mjs'
import { createClient, createH3 } from '../server/h3.mjs'
import { createSettings, defaultBase } from '../server/settings.mjs'
import { createStore } from '../server/store.mjs'
import { samples, defaults, template } from '../shared/graph.mjs'
import { configureAdapters, videoDescriptor, videoProblem, videoLimits } from '../shared/protocols.mjs'
import { discoverLimits, parseAdapter, sampleAdapter } from '../shared/videoLimits.mjs'
import { planQueue } from '../shared/queue.mjs'

test('英文进度、队列和能力提示能覆盖失败原因并保留原始诊断', async () => {
  const { describeRun } = await import('../shared/generation.mjs')
  const { default: ts } = await import('typescript')
  const source = readFileSync(new URL('../src/language.ts', import.meta.url), 'utf8')
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const load = (lang) =>
    import(
      'data:text/javascript,' +
        encodeURIComponent('const localStorage={getItem:()=>' + JSON.stringify(lang) + '}\n' + js)
    )
  const { statusLabel: en } = await load('en')
  const { statusLabel: zh } = await load('zh')
  const errors = ['CUDA OOM', 'HTTP 401', 'HTTP 422', '模型连接超时', '无法连接模型', 'unknown']
  const states = [
    'saving',
    'sending',
    'submitting',
    'queued',
    'in_progress',
    'downloading',
    'completed',
    'paused',
    'uncertain',
    'retrying',
    'download_failed',
    'unconfirmed',
  ]
  for (const job of [
    ...states.map((status) => ({ status })),
    ...errors.map((error) => ({ status: 'failed', error })),
    { status: 'failed', videoId: 'sample', error: 'HTTP 404' },
  ]) {
    const notice = describeRun(job)
    for (const original of [notice.title, notice.hint, notice.label]) {
      assert.equal(zh(original), original)
      assert.doesNotMatch(en(original), /[一-鿿]/, original)
    }
  }
  assert.equal(en('第一个镜头 · 当前模型支持时长 5、8 秒'), '第一个镜头 · Supported durations · 5, 8 s')
  assert.equal(en('图1 尚无可用素材'), '图1 has no media yet.')
  assert.equal(en('HTTP 503 网关状态未知'), 'HTTP 503 网关状态未知')
})

const protocol = sampleAdapter.id
const input = { ...defaults, prompt: '湖面', files: [{ id: 'boat', label: '图1' }] }
const refs = [{ kind: 'image', label: '图1', asset: samples.find((a) => a.id === 'boat') }]
function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-plugins-'))
  t.after(() => {
    configureAdapters()
    rmSync(root, { recursive: true, force: true })
  })
  return root
}
test('只读声明拒绝重定向、脚本、密钥、危险字段、重名与越界配置', () => {
  assert.deepEqual(parseAdapter(sampleAdapter), sampleAdapter)
  for (const patch of [
    { id: 'constructor' },
    { id: 'h3' },
    { id: 'local-' },
    { name: 'a\u202eb' },
    { name: '\n' },
    { codec: 'toString' },
    { base: defaultBase },
    { headers: {} },
    { key: 'secret' },
    { js: 'x' },
    JSON.parse('{"__proto__":{"x":true}}'),
    ...['https://example.com', '//example.com', '/../path', '/a%2fb', '/q?n=1', '/a#id', '/a/', '/a\\b'].map(
      (path) => ({ path }),
    ),
    { request: { prompt: 'seed' } },
    { request: { extra_params: 'x' } },
    { request: { prompt: 'constructor' } },
    { request: { prompt: '__proto__' } },
    { response: { id: 'status' } },
    { response: { progress: 'p.n' } },
    { response: { id: 'a', status: 'a' } },
    ...[
      { ratios: [] },
      { durations: [6, 6] },
      { durations: [2, 3] },
      { maxImages: 9 },
      { maxVideos: 1 },
      { maxImages: 0 },
      { maxPrompt: -1 },
      { minSteps: 6, maxSteps: 5 },
      { maxSteps: 1.5 },
      { foo: 1 },
    ].map((limits) => ({ limits })),
  ])
    assert.throws(() => parseAdapter({ ...sampleAdapter, ...patch }), Error)
  assert.throws(() => configureAdapters([sampleAdapter, sampleAdapter]))
  assert.throws(() => configureAdapters(Array(33).fill(sampleAdapter)))
  assert.throws(() => videoAdapter(protocol))
})
test('仅按明确模型 ID 或唯一默认模型识别，合并约束只允许收紧', () => {
  const base = videoLimits('frameislet-json')
  const features = {
    ratios: ['9:16'],
    durations: [5, 8],
    maxImages: 6,
    maxVideos: 2,
    minSteps: 6,
    maxSteps: 40,
    maxPrompt: 3,
  }
  const mini = { id: 'mini', frameislet: features }
  const many = [{ id: 'other' }, mini]
  assert.equal(discoverLimits(base, many, ''), undefined)
  assert.equal(discoverLimits(base, many, 'alias'), undefined)
  assert.equal(discoverLimits(base, [mini, mini], 'mini'), undefined)
  assert.equal(discoverLimits(base, [{ id: 'mini', ratios: ['9:16'] }], 'mini'), undefined)
  assert.equal(discoverLimits(base, [{ frameislet: features }], ''), undefined)
  assert.throws(
    () => discoverLimits(base, [{ ...mini, frameislet: { ratios: ['5:3'] } }], 'mini'),
    /能力无效/,
  )
  assert.throws(() => discoverLimits(base, [{ ...mini, frameislet: { maxImages: 0 } }], 'mini'), /协议冲突/)
  const caps = discoverLimits(base, many, 'mini')
  assert.deepEqual(caps, discoverLimits(base, [mini], ''))
  assert.deepEqual(caps, discoverLimits(base, [many[0], { ...mini, default: true }], ''))
  assert.equal(caps.maxImages, 4)
  assert.equal(caps.maxVideos, 0)
  const supported = { ...input, ratio: '9:16' }
  assert.equal(videoProblem(supported, samples, 'frameislet-json', caps), '')
  for (const [change, reason] of [
    [{ ratio: '4:3' }, /画幅/],
    [{ steps: 5 }, /至少/],
    [{ steps: 41 }, /最多/],
    [{ prompt: '多于三个字' }, /提示词/],
    [{ duration: 4 }, /时长/],
  ]) {
    assert.match(videoProblem({ ...supported, ...change }, samples, 'frameislet-json', caps), reason)
  }
})
test('保存、重启、冲突保护、跨协议密钥隔离，连接或待恢复任务使用中不能卸载', (t) => {
  const root = workspace(t)
  const key = randomUUID()
  const settings = createSettings(root, { H3_API_KEY: key })
  const old = settings.profiles().revision
  const add = { action: 'add', revision: old, manifest: sampleAdapter }
  const list = settings.changeAdapter(add)
  assert.equal(settings.config().key, key)
  assert.throws(() => settings.changeAdapter(add), { status: 409 })
  assert.throws(() => settings.changeAdapter({ ...add, revision: list.revision }), /已被使用/)
  assert.deepEqual(list.adapters, [sampleAdapter])
  const jobs = []
  const next = createSettings(root, { H3_API_KEY: key }, () => jobs)
  assert.deepEqual(next.profiles().adapters, [sampleAdapter])
  const entry = next.saveProfile({ name: '测试', base: defaultBase, protocol })
  assert.equal(next.config().key, '')
  const remove = () =>
    next.changeAdapter({ action: 'remove', revision: next.profiles().revision, id: protocol })
  assert.throws(remove, /已有连接/)
  next.remove({ id: entry.activeId })
  jobs.push({ id: 'job', protocol, status: 'download_failed' })
  assert.throws(remove, /依赖/)
  jobs.pop()
  assert.deepEqual(remove().adapters, [])
  assert.throws(() => videoAdapter(protocol))
  assert.equal(createSettings(root, {}).config().protocol, 'h3')
})
test('H3 文件与表单预览对应，映射不会破坏模型、文件名与多行提示词', async (t) => {
  workspace(t)
  const manifest = {
    id: 'local-upload',
    name: 'Upload',
    codec: 'h3',
    path: '/shots',
    request: { input_reference: 'image', prompt: 'description' },
  }
  configureAdapters([manifest])
  const actual = { ...input, prompt: '海面\nprompt = 太阳' }
  const preview = videoDescriptor(manifest.id).preview(actual, 'model-id', refs, '?')
  assert.match(preview, /^image = boat.png\ndescription = 海面\nprompt = 太阳\n/)
  const { body } = await videoAdapter(manifest.id).prepare({
    input: actual,
    files: [refs[0].asset],
    model: 'model-id',
    pathFor: () => 'public/samples/boat.png',
  })
  assert.equal(body.get('image').name, 'boat.png')
  assert.equal(body.get('description'), actual.prompt)
  assert.equal(body.get('model'), 'model-id')
  assert.equal(body.has('prompt'), false)
})
test('服务声明冲突时停止发送，即使上一次能力有效或下次探测超时', async (t) => {
  const model = 'storyboard-mini'
  let capabilities = { maxImages: 1 }
  t.mock.method(global, 'fetch', async (url) => {
    if (url.endsWith('/health')) return Response.json({ ok: true })
    assert.ok(url.endsWith('/v1/models'))
    if (!capabilities) throw Error('offline')
    return Response.json({ data: [{ id: model, frameislet: capabilities }] })
  })
  const client = createClient({ protocol: 'frameislet-json', model })
  assert.equal((await client.health()).ok, true)
  capabilities = { maxVideos: -2 }
  assert.equal((await client.health()).ok, false)
  capabilities = null
  await assert.rejects(client.beforeSend(), /能力无效/)
  capabilities = { maxImages: 2 }
  await client.beforeSend()
  assert.equal(client.limits().maxImages, 2)
})
test('演示网关识别、无缓存拦截、批量预检、发起、轮询、下载闭环', async (t) => {
  const root = workspace(t)
  const gateway = mockGateway().listen(0, '127.0.0.1')
  await once(gateway, 'listening')
  t.after(() => {
    gateway.close()
    gateway.closeAllConnections()
  })
  const model = 'storyboard-mini'
  const base = 'http://127.0.0.1:' + gateway.address().port
  const settings = createSettings(root, {})
  settings.changeAdapter({ action: 'add', revision: settings.profiles().revision, manifest: sampleAdapter })
  settings.saveProfile({ base, protocol, model, name: '演示' })
  const again = createSettings(root, {})
  const connection = again.connection()
  const store = createStore(root)
  const client = createH3(store, { ...again.config(), interval: 45 })
  t.after(() => client.close())
  const fetchOriginal = global.fetch
  const requests = []
  t.mock.method(global, 'fetch', (url, init) => {
    assert.ok(url.startsWith(base + '/'))
    requests.push({ url, init })
    return fetchOriginal(url, init)
  })
  const draft = template({ files: ['boat.png'], prompt: input.prompt, title: '演示' })
  const scene = draft.nodes.find((n) => n.data.kind === 'generate')
  scene.data.duration = 4
  const bad = store.saveProject(draft, 0)
  const run = (graph, id) =>
    client.submit({ connection, id, nodeId: scene.id, projectId: graph.id, revision: graph.revision })
  async function completed(id, status) {
    const end = Date.now() + 9000
    while (client.active() && Date.now() < end) await sleep(20)
    const result = store.jobs.rows.find((j) => j.id === id)
    assert.equal(result?.status, status, result?.error)
    return result
  }
  run(bad, 'invalid')
  assert.match((await completed('invalid', 'failed')).error, /时长/)
  assert.equal(requests.filter((r) => r.init.method === 'POST').length, 0)
  const health = await client.health()
  assert.equal(health.modelListed, true)
  assert.deepEqual(health.limits.durations, [5, 8])
  assert.equal(health.limits.maxSteps, 24)
  assert.equal(health.limits.maxReferences, 2)
  assert.deepEqual(health.limits.ratios, ['16:9', '9:16'])
  assert.throws(() => run(bad, 'blocked'), /时长/)
  assert.match(planQueue(bad, [scene.id], store.allAssets(), [], protocol, client.limits())[0].error, /时长/)
  scene.data.duration = 5
  const ready = store.saveProject(draft, bad.revision)
  run(ready, 'good')
  const job = await completed('good', 'completed')
  const posts = requests.filter((r) => r.init.method === 'POST')
  assert.equal(posts.length, 1)
  assert.equal(posts[0].url, base + sampleAdapter.path)
  const sent = JSON.parse(posts[0].init.body)
  assert.equal(sent.model, model)
  assert.equal(sent.description, input.prompt)
  assert.equal(sent.images[0].b64_json, readFileSync('public/samples/boat.png', 'base64'))
  const preview = JSON.parse(videoDescriptor(protocol).preview(input, model, refs, '?'))
  assert.equal(preview.description, sent.description)
  assert.equal(preview.images[0].b64_json, '<boat.png>')
  assert.equal(requests.at(-1).url, base + sampleAdapter.path + '/' + job.videoId + '/content')
  assert.ok(store.allAssets().find((a) => a.id === job.assetId && a.mime === 'video/mp4'))
})
