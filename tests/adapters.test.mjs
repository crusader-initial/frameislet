import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { mockGateway } from '../scripts/mock-video.mjs'
import { createImages } from '../server/images.mjs'
import { createSettings, defaultBase } from '../server/settings.mjs'
import { createH3 } from '../server/h3.mjs'
import { createQueue } from '../server/queue.mjs'
import { createStore } from '../server/store.mjs'
import { edge, generator, node, samples, defaults } from '../shared/graph.mjs'
import { videoProblem, videoDescriptor } from '../shared/protocols.mjs'
import { planQueue } from '../shared/queue.mjs'

const protocol = 'frameislet-json'
const draft = { size: '1024x1024', id: 'img', prompt: '孤舟' }
function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-adapters-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, store: createStore(root) }
}
async function gateway(t) {
  const server = mockGateway().listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return 'http://127.0.0.1:' + server.address().port
}
function project() {
  return {
    id: 'demo',
    name: 'Demo',
    nodes: [
      node('source', 0, 0, { kind: 'image', title: '图', assetId: 'boat' }),
      ...generator('scene', 'take', 300, 0, '海面'),
      ...generator('next', 'take2', 1200, 0, '船帆'),
    ],
    edges: [edge('source', 'scene'), edge('scene', 'take'), edge('take', 'next'), edge('next', 'take2')],
  }
}
test('旧版连接默认为 H3，切换协议不会继承密钥，重启后保留已选协议', (t) => {
  const { root } = workspace(t)
  const env = { H3_API_KEY: randomUUID() }
  const settings = createSettings(root, env)
  assert.equal(settings.config().protocol, 'h3')
  for (const bad of ['unknown', '__proto__', 'constructor', false, ['h3']])
    assert.throws(() => settings.save({ base: defaultBase, protocol: bad }), { status: 400 })
  const entry = { base: defaultBase, protocol, model: 'studio' }
  assert.equal(settings.config(entry).key, '')
  const key = randomUUID()
  const result = settings.saveProfile({ ...entry, name: 'JSON', key })
  assert.equal(result.items.at(-1).protocol, protocol)
  assert.equal(JSON.stringify(result).includes(key), false)
  const again = createSettings(root, env)
  assert.equal(again.connection().protocol, protocol)
  assert.equal(again.config({ profileId: result.activeId }).key, key)
  assert.equal(again.config({ ...entry, protocol: 'h3' }).key, '')
  assert.equal(again.config().key, key)
})
test('图片总量与类型预检覆盖上游待生成视频和单镜头', () => {
  const refs = [{ id: 'boat' }]
  const input = { ...defaults, prompt: '晴天', files: refs }
  assert.equal(videoProblem(input, samples, protocol), '')
  const media = [{ kind: 'image', label: '图1', asset: samples.find((a) => a.id === 'boat') }]
  const preview = JSON.parse(videoDescriptor(protocol).preview(input, 'demo', media, 'missing'))
  assert.deepEqual(preview.references, [{ label: '图1', mime: 'image/png', b64_json: '<boat.png>' }])
  assert.match(videoDescriptor().preview(input, undefined, media, 'missing'), /^input_reference = boat.png/)
  assert.equal(preview.model, 'demo')
  assert.match(videoProblem({ ...input, files: Array(5).fill(refs[0]) }, samples, protocol), /1 到 4/)
  assert.match(
    videoProblem(
      input,
      [{ id: 'boat', kind: 'image', mime: 'image/jpeg', size: 16 * 1024 ** 2 + 1 }],
      protocol,
    ),
    /16 MiB/,
  )
  assert.equal(planQueue(project(), ['scene', 'next'], samples, [])[1].error, '')
  assert.match(planQueue(project(), ['scene', 'next'], samples, [], protocol)[1].error, /PNG/)
})
test('示例网关可批量提交通用视频、轮询和保存，原 H3 的任务不能跨协议恢复', async (t) => {
  const base = await gateway(t)
  const { store } = workspace(t)
  const connection = { id: 'json', revision: 'r1', protocol }
  const model = 'demo-video'
  const key = randomUUID()
  const requests = []
  const fetchOriginal = global.fetch
  t.mock.method(global, 'fetch', async (url, init) => {
    requests.push({ url, init })
    return fetchOriginal(url, init)
  })
  const graph = store.saveProject(project(), 0)
  const plan = planQueue(graph, ['scene', 'next'], store.allAssets(), [], protocol)
  store.jobs.save({ id: 'legacy', status: 'queued', videoId: 'remote', endpoint: base })
  const client = createH3(store, { base, key, interval: 30, protocol, model, connection })
  t.after(() => client.close())
  assert.throws(() => client.resume('legacy', 'remote', connection), { status: 409 })
  const queue = createQueue(store, client)
  const body = {
    id: 'q',
    connection,
    projectId: graph.id,
    revision: graph.revision,
    endpoint: base,
    model,
    items: plan.map(({ nodeId, expected }) => ({ nodeId, expected })),
  }
  assert.throws(() => queue.start(body), /PNG/)
  assert.equal(requests.length, 0)
  queue.start({ ...body, items: body.items.slice(0, 1) })
  const end = Date.now() + 10000
  while (queue.busy() && Date.now() < end) await sleep(20)
  assert.equal(queue.current().status, 'completed', queue.current().error)
  const item = store.projectRuns(graph.id)[0]
  assert.equal(item.status, 'completed')
  assert.equal(item.protocol, protocol)
  assert.equal(
    store.allAssets().some((a) => a.id === item.assetId && a.mime === 'video/mp4'),
    true,
  )
  assert.ok(requests.every((r) => r.init.headers.Authorization === 'Bearer ' + key))
  const posts = requests.filter((r) => r.init.method === 'POST')
  assert.equal(posts.length, 1)
  assert.equal(posts[0].url, base + '/video/jobs')
  assert.equal(posts[0].init.headers['Content-Type'], 'application/json')
  const sent = JSON.parse(posts[0].init.body)
  assert.equal(sent.model, model)
  assert.equal(sent.prompt, '海面')
  assert.equal(sent.references[0].b64_json, readFileSync('public/samples/boat.png', 'base64'))
  assert.equal(sent.references[0].mime, 'image/png')
  assert.equal(requests.at(-1).url, base + '/video/jobs/' + item.videoId + '/content')
})

test('图像连接独立，默认停用，切换地址不转发密钥，损坏配置不影响视频', async (t) => {
  const { store, root } = workspace(t)
  const config = join(root, '.image-settings.json')
  writeFileSync(config, 'broken')
  const images = createImages(root, store)
  const initial = images.settings()
  assert.equal(initial.enabled, false)
  assert.ok(initial.error)
  await assert.rejects(images.submit({ ...draft, revision: initial.revision }), { status: 409 })
  const key = randomUUID()
  const options = { enabled: true, model: 'sample', base: defaultBase, key, revision: initial.revision }
  for (const patch of [
    { base: 'https://' + randomUUID() + '@example.org' },
    { base: defaultBase + '?key=1' },
    { model: '' },
    { key: 'bad key' },
    { clearKey: true },
  ]) {
    assert.throws(() => images.save({ ...options, ...patch }), { status: 400 })
  }
  const saved = images.save(options)
  assert.equal(saved.hasKey, true)
  assert.equal(saved.error, undefined)
  assert.equal(statSync(config).mode & 0o777, 0o600)
  assert.equal(JSON.stringify(saved).includes(key), false)
  assert.throws(() => images.save(options), { status: 409 })
  const same = images.save({ ...saved, base: defaultBase + '/' })
  assert.equal(same.hasKey, true)
  const other = images.save({ ...same, base: defaultBase + '/new' })
  assert.equal(other.hasKey, false)
  assert.equal(createImages(root, store).settings().hasKey, false)
  await assert.rejects(images.submit({ ...draft, revision: saved.revision }), { status: 409 })
  await assert.rejects(images.submit({ ...draft, revision: other.revision, prompt: 'x'.repeat(4001) }), {
    status: 400,
  })
  await assert.rejects(images.submit({ ...draft, revision: other.revision, size: '32x32' }), { status: 400 })
  assert.throws(() => images.status('../bad'), { status: 400 })
  assert.throws(() => images.status('missing'), { status: 404 })
})
test('图像任务并发合并、独占图像配置，重启可查原素材，不会重新生成', async (t) => {
  const base = await gateway(t)
  const { store, root } = workspace(t)
  const service = createImages(root, store)
  const key = randomUUID()
  const config = service.save({ ...service.settings(), enabled: true, model: 'demo', base, key })
  const payload = { ...draft, revision: config.revision }
  const fetchOriginal = global.fetch
  const spy = t.mock.method(global, 'fetch', (url, options) => fetchOriginal(url, options))
  const first = service.submit(payload)
  const second = service.submit(payload)
  assert.equal(service.status(payload.id).status, 'pending')
  assert.throws(() => service.save(config), { status: 409 })
  const interrupted = createImages(root, store)
  assert.equal(interrupted.status(payload.id).status, 'uncertain')
  await assert.rejects(interrupted.submit(payload), { status: 409 })
  await assert.rejects(service.submit({ ...payload, id: 'other' }), { status: 409 })
  await assert.rejects(service.submit({ ...payload, prompt: '不同文本' }), { status: 409 })
  const [a, b] = await Promise.all([first, second])
  assert.deepEqual(a, b)
  assert.equal(a.asset.mime, 'image/png')
  assert.equal(a.asset.generated, false)
  assert.equal(a.asset.size, statSync(store.pathFor(a.asset)).size)
  assert.equal(a.asset.width > 0 && a.asset.height > 0, true)
  const reopened = createImages(root, createStore(root))
  assert.deepEqual((await reopened.submit(payload)).asset, reopened.status(payload.id).asset)
  assert.equal(spy.mock.callCount(), 1)
  const path = join(root, 'image-jobs')
  const record = readFileSync(join(path, readdirSync(path)[0]), 'utf8')
  assert.equal(record.includes(key) || record.includes(payload.prompt), false)
  assert.equal(service.save({ ...config, clearKey: true }).hasKey, false)
})
test('拒绝无效或过大的图片、链接、凭证回显，不重试结果未知的任务', async (t) => {
  const { store, root } = workspace(t)
  const service = createImages(root, store)
  const key = randomUUID()
  const { revision } = service.save({
    ...service.settings(),
    enabled: true,
    model: 'test',
    base: defaultBase + '/v1/images/generations',
    key,
  })
  const png = readFileSync('public/samples/boat.png')
  const large = Buffer.from(png)
  large.writeUInt32BE(5000, 16)
  const invalid = Buffer.concat([png.subarray(0, 33), png.subarray(-12)])
  const url = 'https://example.org/untrusted'
  const cases = [
    { url },
    { url, b64_json: png.toString('base64') },
    { b64_json: 'bad' },
    { b64_json: Buffer.from('not image').toString('base64') },
    { b64_json: large.toString('base64') },
    { b64_json: invalid.toString('base64') },
    new Response('!', { headers: { 'Content-Length': String(40 * 1024 * 1024) } }),
    new Response(key, { status: 401 }),
    new Response('broken'),
    new Response('{}'),
  ]
  let response
  const spy = t.mock.method(global, 'fetch', async (endpoint, init) => {
    assert.equal(endpoint, defaultBase + '/v1/images/generations')
    assert.equal(init.redirect, 'error')
    assert.ok(init.signal instanceof AbortSignal)
    if (response === undefined) throw Error(key)
    return response instanceof Response ? response : Response.json({ data: [response] })
  })
  for (const [i, item] of cases.entries()) {
    response = item
    const payload = { ...draft, id: 'bad' + i, revision }
    await assert.rejects(service.submit(payload), { status: 502 })
    const state = service.status(payload.id)
    assert.equal(state.status, 'failed')
    assert.equal(state.error.includes(key), false)
  }
  response = undefined
  const payload = { ...draft, id: 'interrupted', revision }
  await assert.rejects(service.submit(payload), { status: 504 })
  assert.equal(service.status(payload.id).status, 'uncertain')
  await assert.rejects(service.submit(payload), { status: 409 })
  assert.equal(spy.mock.callCount(), cases.length + 1)
  const jpeg = execFileSync(process.env.FFMPEG || 'ffmpeg', [
    '-v',
    'error',
    '-i',
    'public/samples/boat.png',
    '-frames:v',
    '1',
    '-f',
    'image2pipe',
    '-c:v',
    'mjpeg',
    'pipe:1',
  ])
  response = { b64_json: jpeg.toString('base64') }
  const result = await service.submit({ ...draft, id: 'jpeg', revision })
  assert.equal(result.asset.mime, 'image/jpeg')
})
