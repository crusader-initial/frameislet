import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createClient, createH3 } from '../server/h3.mjs'
import { providerFor } from '../shared/providers.mjs'
import { samples, template } from '../shared/graph.mjs'

const mp4 = Buffer.from('0000ftypmp42')
const services = {
  seedance: {
    create: '/api/v3/contents/generations/tasks',
    check: '/api/v3/contents/generations/tasks/remote',
    host: 'ark-content-generation-v2-cn-beijing.tos-cn-beijing.volces.com',
    job: { id: 'remote' },
    phases: ['queued', 'running', 'succeeded'],
    result: (url) => ({ content: { video_url: url } }),
    failure: 'expired',
  },
  hailuo: {
    create: '/v1/video_generation',
    check: '/v1/query/video_generation?task_id=remote',
    retrieve: '/v1/files/retrieve?file_id=movie',
    host: 'public-cdn-video-data-algeng.oss-cn-wulanchabu.aliyuncs.com',
    job: { task_id: 'remote', base_resp: { status_code: 0 } },
    phases: ['Queueing', 'Processing', 'Success'],
    result: () => ({ file_id: 'movie' }),
    failure: 'Fail',
  },
  siliconflow: {
    create: '/v1/video/submit',
    check: '/v1/video/status',
    host: 'sf-maas-uat-prod.oss-cn-shanghai.aliyuncs.com',
    job: { requestId: 'remote' },
    phases: ['InQueue', 'InProgress', 'Succeed'],
    result: (url) => ({ results: { videos: [{ url }] } }),
    failure: 'Failed',
  },
}
function clientConfig(protocol) {
  const { base, model } = providerFor(protocol)
  return { protocol, base, model, key: randomUUID() }
}
function fixture(t, files = ['boat.png'], assets = samples) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-cloud-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const sample = join(dir, 'frame')
  writeFileSync(sample, 'fixture')
  const graph = { ...template({ files, prompt: '湖面上的纸船' }), revision: 1 }
  const generator = graph.nodes.find((n) => n.data.kind === 'generate')
  generator.data.duration = 6
  const history = []
  const saved = []
  const store = {
    projects: { rows: [graph] },
    allAssets: () => assets,
    projectRuns: () => history,
    pathFor: () => sample,
    jobs: {
      rows: history,
      save(row) {
        if (!history.includes(row)) history.push(row)
        saved.push(JSON.stringify(row))
        return row
      },
    },
    addAsset(buffer, name, generated) {
      assert.deepEqual(buffer, mp4)
      assert.equal(name, 'remote.mp4')
      assert.equal(generated, true)
      return { id: 'take' }
    },
  }
  return { store, saved, input: { id: randomUUID(), revision: 1, nodeId: generator.id, projectId: graph.id } }
}

for (const [url, audioType] of [
  ['asset://asset-' + randomUUID(), 'wav'],
  ['https://media.example.org/motion.mp4', 'mp3'],
]) {
  test('Seedance 混合参考仅转交绑定的视频地址，内嵌图片和 ' + audioType + '，历史不含映射', async (t) => {
    const config = clientConfig('seedance')
    const { base } = config
    const assets = structuredClone(samples)
    const video = assets.find((a) => a.kind === 'video')
    Object.assign(video, { width: 1280, height: 720, mappingId: randomUUID() })
    if (audioType === 'mp3') assets.find((a) => a.kind === 'audio').mime = 'audio/mpeg'
    const { store, saved, input } = fixture(t, ['motion.mp4', 'lake.wav', 'boat.png'], assets)
    const path = store.pathFor
    store.pathFor = (file) => {
      assert.notEqual(file.kind, 'video')
      return path()
    }
    const generator = store.projects.rows[0].nodes.find((n) => n.id === input.nodeId)
    generator.data.resolution = '480p'
    const service = createH3(store, { ...config, interval: 2 })
    t.after(() => service.close())
    const calls = []
    const result = 'https://' + services.seedance.host + '/clip.mp4'
    t.mock.method(global, 'fetch', async (link, init) => {
      calls.push([link, init])
      if (link === base + services.seedance.create) return Response.json({ id: 'remote' })
      if (link === base + services.seedance.check)
        return Response.json({ id: 'remote', status: 'succeeded', content: { video_url: result } })
      if (link === result) return new Response(mp4)
      throw Error('unexpected request')
    })
    for (const bad of [undefined, 'asset://../id', 'http://example.org/movie', url + '?signature=test']) {
      video.seedanceVideo = bad
      assert.throws(() => service.submit(input), /方舟/)
    }
    assert.equal(calls.length, 0)
    video.seedanceVideo = url
    const job = service.submit(input)
    for (let i = 0; i < 200 && service.active(); i++) await sleep(5)
    assert.equal(job.status, 'completed', job.error)
    assert.deepEqual(
      calls.map(([link]) => link),
      [base + services.seedance.create, base + services.seedance.check, result],
    )
    const body = JSON.parse(calls[0][1].body)
    assert.equal(body.resolution, '480p')
    assert.equal(body.generate_audio, true)
    const data = ';base64,' + Buffer.from('fixture').toString('base64')
    assert.deepEqual(body.content.slice(1), [
      { type: 'video_url', role: 'reference_video', video_url: { url } },
      { type: 'audio_url', role: 'reference_audio', audio_url: { url: 'data:audio/' + audioType + data } },
      { type: 'image_url', role: 'reference_image', image_url: { url: 'data:image/png' + data } },
    ])
    assert.ok(saved.every((row) => !row.includes(url) && !row.includes('base64')))
  })
}

for (const [protocol, expect] of Object.entries(services)) {
  test(
    protocol + ' · 本机校验不调用云端，模拟实际请求、排队、生成、保存，签名和密钥不落入记录',
    async (t) => {
      const config = clientConfig(protocol)
      const { base, key, model } = config
      const signature = randomUUID()
      const url = 'https://' + expect.host + '/clip.mp4?sig=' + signature
      const { store, saved, input } = fixture(t)
      const calls = []
      const phases = [...expect.phases]
      t.mock.method(global, 'fetch', async (link, init) => {
        calls.push([link, init])
        if (link === base + expect.create) return Response.json(expect.job)
        if (link === base + expect.check)
          return Response.json({ ...expect.job, status: phases.shift(), ...expect.result(url) })
        if (expect.retrieve && link === base + expect.retrieve)
          return Response.json({ file: { download_url: url } })
        if (link === url) return new Response(mp4)
        throw Error('unexpected request')
      })
      const service = createH3(store, { ...config, interval: 2 })
      t.after(() => service.close())
      const local = await service.health()
      assert.ok(local.ok && local.configuredOnly)
      assert.ok(!JSON.stringify(local).includes(key))
      assert.equal(calls.length, 0)
      const job = service.submit(input)
      for (let i = 0; i < 200 && service.active(); i++) await sleep(5)
      assert.equal(job.status, 'completed', job.error)
      assert.equal(job.pollCount, 3)
      assert.equal(job.assetId, 'take')
      assert.equal(job.videoId, 'remote')
      assert.equal(job.model, model)
      assert.equal(job.protocol, protocol)
      assert.ok(job.startedAt && job.remoteCompletedAt)
      assert.ok(!saved.some((s) => s.includes(key) || s.includes(signature) || s.includes('base64')))
      assert.deepEqual(
        calls.map(([u]) => u),
        [
          base + expect.create,
          ...expect.phases.map(() => base + expect.check),
          ...(expect.retrieve ? [base + expect.retrieve] : []),
          url,
        ],
      )
      for (const [u, init] of calls) {
        assert.equal(init.redirect, 'error')
        assert.equal(init.credentials, 'omit')
        assert.ok(init.signal instanceof AbortSignal)
        assert.equal(new Headers(init.headers).get('Authorization'), u === url ? null : 'Bearer ' + key)
        if (u === base + expect.check && protocol === 'siliconflow') {
          assert.equal(init.method, 'POST')
          assert.deepEqual(JSON.parse(init.body), { requestId: 'remote' })
        } else assert.equal(init.method, u === base + expect.create ? 'POST' : 'GET')
      }
      const body = JSON.parse(calls[0][1].body)
      const first = 'data:image/png;base64,' + Buffer.from('fixture').toString('base64')
      assert.equal(body.duration, 6)
      assert.equal(body.model, model)
      assert.ok(!Object.hasOwn(body, 'steps'))
      if (protocol === 'seedance') {
        assert.equal(body.generate_audio, false)
        assert.deepEqual(body.content[1], {
          type: 'image_url',
          image_url: { url: first },
          role: 'first_frame',
        })
      } else if (protocol === 'hailuo') {
        assert.equal(body.first_frame_image, first)
        assert.ok(!Object.hasOwn(body, 'seed'))
        assert.equal(body.resolution, '768P')
      } else assert.deepEqual(body.images, [{ url: first, role: 'first_frame' }])
    },
  )
  test(protocol + ' · 重新连接只重查原任务及下载地址，服务端失败不回显明文', async (t) => {
    const config = clientConfig(protocol)
    const vendor = createClient(config)
    let count = 0,
      downloads = 0,
      failure = false
    const marker = randomUUID()
    const link = () => 'https://' + expect.host + '/clip.mp4?sig=' + marker + count
    t.mock.method(global, 'fetch', async (url) => {
      if (url === config.base + expect.check) {
        count++
        return Response.json({
          status: failure ? expect.failure : expect.phases[2],
          ...expect.result(link()),
          detail: marker,
        })
      }
      if (expect.retrieve && url === config.base + expect.retrieve)
        return Response.json({ file: { download_url: link() } })
      if (url === link()) {
        downloads++
        if (downloads === 1) throw Error('service error ' + url)
        return new Response(mp4)
      }
      throw Error('unexpected request')
    })
    const download = () => vendor.request('/jobs/remote/content', {}, true)
    await assert.rejects(download(), (e) => !e.message.includes(marker))
    assert.deepEqual(await download(), mp4)
    assert.equal(count, 2)
    assert.equal(downloads, 2)
    failure = true
    await assert.rejects(
      vendor.request('/jobs/remote'),
      (e) => e.terminal && e.reportedFailure && !e.message.includes(marker),
    )
  })
}

test('仅允许预设云端地址和受信任的同平台 HTTPS 成片，拒绝错误任务 ID、重定向及异常响应', async (t) => {
  const config = clientConfig('seedance')
  const { host } = services.seedance
  let link
  let downloads = 0
  let asset
  let task = 'remote'
  const fetch = t.mock.method(global, 'fetch', async (url, init) => {
    if (url === config.base + services.seedance.check)
      return Response.json({ id: task, status: 'succeeded', content: { video_url: link } })
    downloads++
    assert.equal(init.redirect, 'error')
    return asset
  })
  for (const patch of [{ base: 'https://example.invalid' }, { key: '' }, { model: 'other' }]) {
    const blocked = createClient({ ...config, ...patch })
    assert.equal((await blocked.health()).ok, false)
    await assert.rejects(blocked.request('/jobs/remote'))
  }
  const client = createClient(config)
  for (const path of [
    '/jobs/../x',
    '/jobs/id?x=1',
    '/jobs/a/b',
    'https://example.invalid',
    '/jobs/remote/content',
  ])
    await assert.rejects(client.request(path))
  assert.equal(fetch.mock.callCount(), 0)
  const download = () => client.request('/jobs/remote/content', {}, true)
  const trusted = 'https://' + host + '/test.mp4'
  for (const candidate of [
    'http://' + host,
    'https://127.0.0.1/movie',
    'https://example.invalid',
    'https://' + host + '.example.invalid/clip.mp4',
    'https://' + 'u@' + host,
    'https://' + host + ':442',
    trusted + '?v=' + config.key,
    'https://' + services.siliconflow.host + '/test.mp4',
  ]) {
    link = candidate
    await assert.rejects(download(), { terminal: true })
  }
  assert.equal(downloads, 0)
  link = trusted
  task = 'wrong'
  await assert.rejects(download(), /编号不匹配/)
  task = 'remote'
  asset = new Response(new Blob([mp4]), { headers: { 'Content-Length': String(512 * 1024 ** 2 + 1) } })
  await assert.rejects(download(), { terminal: true, message: /512/ })
  asset = Response.redirect('https://example.invalid')
  await assert.rejects(download(), /下载/)
  asset = Response.json({ unexpected: 'response' })
  await assert.rejects(download(), /MP4/)
  assert.equal(downloads, 3)
})

test('提交超时或编号未知时禁止误判失败，明确拒绝、限流与海螺业务错误单独处理', async (t) => {
  const config = clientConfig('hailuo')
  const client = createClient(config)
  const marker = randomUUID()
  let response
  t.mock.method(global, 'fetch', async () => {
    if (response instanceof Error) throw response
    return response
  })
  const submit = () => client.request('/jobs', { method: 'POST', body: '{}' })
  const safe = (e) =>
    !JSON.stringify([e.message, e]).includes(marker) && !JSON.stringify([e.message, e]).includes(config.key)
  for (const result of [
    new Error(marker),
    Response.json({ task_id: config.key }),
    new Response('bad ' + marker),
    Response.json({ task_id: 'abc/123' }),
    Response.json({ message: marker }, { status: 502 }),
    new Response('x'.repeat(1024 ** 2 + 1)),
  ]) {
    response = result
    await assert.rejects(submit(), (e) => !e.terminal && safe(e))
  }
  response = Response.json({ message: marker }, { status: 429, headers: { 'Retry-After': '45' } })
  await assert.rejects(submit(), (e) => e.terminal && e.retryAfter === 45 && safe(e))
  response = Response.json({ task_id: 'existing', detail: marker }, { status: 400 })
  await assert.rejects(submit(), (e) => !e.terminal && e.videoId === 'existing' && safe(e))
  response = Response.json({ base_resp: { status_code: 1008, status_msg: marker } })
  await assert.rejects(submit(), (e) => e.terminal && e.message.includes('余额') && safe(e))
})
