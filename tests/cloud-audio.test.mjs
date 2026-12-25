import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createClient, createH3 } from '../server/h3.mjs'
import { samples, template } from '../shared/graph.mjs'
import { providerFor, providerPayload } from '../shared/providers.mjs'

const fixtures = {
  'wavespeed-longcat': '/api/v3/wavespeed-ai/longcat-avatar-1.6',
  'wavespeed-longcat-multi': '/api/v3/wavespeed-ai/longcat-avatar-1.6/multi',
  'wavespeed-infinitetalk': '/api/v3/wavespeed-ai/infinitetalk-fast',
  'wavespeed-infinitetalk-multi': '/api/v3/wavespeed-ai/infinitetalk-fast/multi',
  'ltx-fast': '/v2/image-to-video',
  'ltx-fast-audio': '/v2/audio-to-video',
}
const upload = '/api/v3/media/upload/binary'
const waveHost = 'https://cdn.wavespeed.ai'
const signed =
  'https://storage.googleapis.com/example/output/clip.mp4?' +
  'X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=test&X-Goog-Date=20260919T100000Z' +
  '&X-Goog-Expires=3600&X-Goog-SignedHeaders=host&X-Goog-Signature=f00d'
const mp4 = Buffer.from('0000ftypmp42')
const data = (type, text) => 'data:' + type + ';base64,' + Buffer.from(text).toString('base64')
const first = data('image/jpeg', 'portrait')
const last = data('image/png', 'end')
const left = data('audio/mpeg', 'left')
const right = data('audio/wav', 'right')
const waveResult = (data, code = 200) => Response.json({ code, data })
const post = (body) => ({ method: 'POST', body: JSON.stringify(body) })

function fixture(protocol) {
  const { base, model, family, maxAudio } = providerFor(protocol)
  const key = randomUUID()
  const client = createClient({ protocol, base, model, key })
  const wave = family === 'wavespeed'
  const refs = wave
    ? maxAudio === 2
      ? [left, first, right]
      : [left, first]
    : maxAudio
      ? [first, left, last]
      : [first, last]
  const input = { prompt: '相视一笑', ratio: '9:16', duration: 6, seed: 0 }
  const body = providerPayload(
    protocol,
    input,
    model,
    refs,
    refs.map((uri) => (uri.startsWith('data:image/') ? 'image' : 'audio')),
  )
  const submit = (payload = body) => client.request('/jobs', post(payload))
  const poll = () => client.request('/jobs/job-42')
  const download = () => client.request('/jobs/job-42/content', {}, true)
  const result = (url) =>
    wave
      ? waveResult({ id: 'job-42', status: 'completed', outputs: [url] })
      : Response.json({ id: 'job-42', status: 'completed', result: { video_url: url } })
  return { base, key, client, body, wave, submit, poll, download, result }
}

for (const [protocol, path] of Object.entries(fixtures)) {
  test(protocol + ' · 素材只在提交时发送，按协议轮询，成片不带授权', async (t) => {
    const { base, key, client, wave, submit, poll, download, result } = fixture(protocol)
    const multi = protocol.endsWith('-multi')
    const source = wave ? waveHost + '/output/video.mp4' : signed
    const lookup = wave ? '/api/v3/predictions/job-42/result' : path + '/job-42'
    const stages = [wave ? 'created' : 'pending', 'processing', 'completed']
    const calls = []
    const uploads = []
    let submitted
    t.mock.method(global, 'fetch', async (url, init) => {
      calls.push({ url, init })
      if (url === base + upload) {
        const file = init.body.get('file')
        uploads.push([file.type, await file.text()])
        return waveResult({
          download_url: waveHost + '/media/' + uploads.length,
          size: file.size,
          type: file.type.split('/')[0],
        })
      }
      if (url === base + path) {
        submitted = JSON.parse(init.body)
        return wave
          ? waveResult({ id: 'job-42', status: 'created', urls: { get: 'https://ignored.invalid' } })
          : Response.json({ id: 'job-42' }, { status: 202 })
      }
      if (url === base + lookup) {
        const status = stages.shift()
        if (status === 'completed') return result(source)
        const job = { id: 'job-42', status }
        return wave ? waveResult(job) : Response.json(job)
      }
      if (url === source) return new Response(mp4)
      throw Error('unexpected network call')
    })
    assert.equal((await client.health()).configuredOnly, true)
    await client.beforeSend()
    assert.equal(calls.length, 0)
    assert.deepEqual(await submit(), { id: 'job-42' })
    if (wave) {
      assert.deepEqual(uploads, [
        ['image/jpeg', 'portrait'],
        ['audio/mpeg', 'left'],
        ...(multi ? [['audio/wav', 'right']] : []),
      ])
      assert.deepEqual(submitted, {
        image: waveHost + '/media/1',
        prompt: '相视一笑',
        seed: 0,
        ...(multi
          ? { left_audio: waveHost + '/media/2', right_audio: waveHost + '/media/3', order: 'left_right' }
          : { audio: waveHost + '/media/2' }),
        ...(protocol.includes('longcat') ? { resolution: '480p' } : {}),
      })
    } else {
      assert.deepEqual(submitted, {
        model: 'ltx-2-5-fast',
        image_uri: first,
        last_frame_uri: last,
        prompt: '相视一笑',
        fps: 24,
        resolution: '720x1280',
        ...(protocol.endsWith('-audio') ? { audio_uri: left } : { duration: 6, generate_audio: true }),
      })
    }
    for (const status of ['queued', 'in_progress', 'completed']) assert.deepEqual(await poll(), { status })
    assert.deepEqual(await download(), mp4)
    assert.deepEqual(
      calls.map(({ url }) => url),
      [
        ...Array(wave ? (multi ? 3 : 2) : 0).fill(base + upload),
        base + path,
        ...Array(3).fill(base + lookup),
        source,
      ],
    )
    for (const { url, init } of calls) {
      assert.equal(init.method, url === source || url === base + lookup ? 'GET' : 'POST')
      assert.equal(init.credentials, 'omit')
      assert.equal(init.redirect, 'error')
      assert.ok(init.signal instanceof AbortSignal)
      const headers = new Headers(init.headers)
      assert.equal(headers.get('authorization'), url === source ? null : 'Bearer ' + key)
      assert.equal(headers.get('content-type'), url === base + path ? 'application/json' : null)
    }
  })
}

test('所有素材在第一次上传前校验，LTX 拒绝过大的内联请求', async (t) => {
  const wave = fixture('wavespeed-longcat-multi')
  const ltx = fixture('ltx-fast-audio')
  const mock = t.mock.method(global, 'fetch', async () => {
    throw Error('unexpected')
  })
  for (const bad of ['https://example.invalid/voice.mp3', first, undefined, 'data:audio/wav;base64,!!??'])
    await assert.rejects(wave.submit({ ...wave.body, right_audio: bad }), {
      terminal: true,
      message: /未提交生成/,
    })
  await assert.rejects(
    ltx.submit({ ...ltx.body, image_uri: 'data:image/png;base64,' + 'A'.repeat(7_000_000) }),
    { terminal: true },
  )
  await assert.rejects(ltx.submit({ ...ltx.body, last_frame_uri: left }), { terminal: true })
  assert.equal(mock.mock.callCount(), 0)
})

test('WaveSpeed 在每份素材和最终生成前核对权限，内联 LTX 请求也受保护', async (t) => {
  const wave = fixture('wavespeed-longcat-multi')
  const ltx = fixture('ltx-fast')
  const calls = []
  t.mock.method(global, 'fetch', async (url) => {
    calls.push(url)
    return waveResult({ download_url: waveHost + '/media/' + calls.length })
  })
  for (const provider of [wave, ltx]) {
    for (let limit = 0; limit <= (provider.wave ? 3 : 0); limit++) {
      calls.length = 0
      await assert.rejects(
        provider.client.request('/jobs', {
          ...post(provider.body),
          assertEnabled() {
            if (calls.length >= limit) throw Error(provider.key)
          },
        }),
        (e) =>
          e.terminal &&
          !e.videoId &&
          /权限已变更，未提交生成/.test(e.message) &&
          !e.message.includes(provider.key),
      )
      assert.deepEqual(calls, Array(limit).fill(wave.base + upload))
    }
  }
})

test('WaveSpeed 上传失败或返回不可信地址，明确未创建生成任务且不会重试上传', async (t) => {
  const { base, key, submit } = fixture('wavespeed-longcat')
  const marker = randomUUID()
  let response
  const calls = []
  t.mock.method(global, 'fetch', async (url) => {
    calls.push(url)
    if (response instanceof Error) throw response
    return response
  })
  for (const failure of [
    new Error(marker),
    new Response('invalid' + marker),
    Response.redirect('https://example.invalid'),
    waveResult({ download_url: waveHost + '/file', size: 99999 }),
    waveResult({ download_url: waveHost + '/file', type: 'audio' }),
    waveResult({ download_url: 'https://untrusted.invalid/file' }),
    waveResult({ download_url: waveHost + '/file?access=' + key }),
    waveResult({ id: 'never-store-this', message: marker }, 500),
  ]) {
    response = failure
    await assert.rejects(
      submit(),
      (e) =>
        e.terminal &&
        !e.videoId &&
        /未提交生成/.test(e.message) &&
        !JSON.stringify([e.message, e]).includes(marker) &&
        !e.message.includes(key),
    )
  }
  response = Response.json({ message: marker }, { status: 429, headers: { 'Retry-After': '31' } })
  await assert.rejects(submit(), { terminal: true, retryAfter: 31, httpStatus: 429 })
  assert.deepEqual(calls, Array(9).fill(base + upload))
})

for (const protocol of ['ltx-fast-audio', 'wavespeed-longcat']) {
  test(protocol + ' · 画布样例通过实际适配器，下载中断只重取原片，历史不留密钥和临时链接', async (t) => {
    const { base, model, family } = providerFor(protocol)
    const key = randomUUID()
    const project = {
      ...template({ files: ['lake.wav', 'boat.png'], prompt: '纸船漂流', ratio: '9:16' }),
      revision: 1,
    }
    const rows = [],
      saved = []
    const service = createH3(
      {
        allAssets: () => samples,
        pathFor: (asset) => new URL('../public' + asset.url, import.meta.url),
        projects: { rows: [project] },
        projectRuns: () => rows,
        jobs: {
          rows,
          save(job) {
            if (!rows.includes(job)) rows.push(job)
            saved.push(JSON.stringify(job))
            return job
          },
        },
        addAsset(bytes) {
          assert.deepEqual(bytes, mp4)
          return { id: 'take' }
        },
      },
      { base, model, key, protocol, interval: 2 },
    )
    t.after(() => service.close())
    const wave = family === 'wavespeed'
    const url = wave ? 'https://d1q70pf5vjeyhc.cloudfront.net/predictions/job-42/1.mp4' : signed
    let uploads = 0,
      submitted = 0,
      queries = 0,
      downloads = 0
    t.mock.method(global, 'fetch', async (link, init) => {
      if (link === base + upload) return waveResult({ download_url: waveHost + '/media/' + ++uploads })
      if (link === base + fixtures[protocol] && init.method === 'POST') {
        submitted++
        const body = JSON.parse(init.body)
        assert.ok(
          wave ? body.audio.startsWith(waveHost) : body.audio_uri.startsWith('data:audio/wav;base64,'),
        )
        return wave ? waveResult({ id: 'job-42' }) : Response.json({ id: 'job-42' }, { status: 202 })
      }
      if (link === url) return ++downloads === 1 ? new Response(null, { status: 503 }) : new Response(mp4)
      queries++
      const job = { id: 'job-42', status: 'completed' }
      return wave
        ? waveResult({ ...job, outputs: [url] })
        : Response.json({ ...job, result: { video_url: url } })
    })
    const job = service.submit({
      id: randomUUID(),
      projectId: project.id,
      revision: 1,
      nodeId: project.nodes.find((n) => n.data.kind === 'generate').id,
    })
    for (let n = 0; n < 300 && service.active(); n++) await delay(5)
    assert.equal(job.status, 'completed', job.error)
    assert.equal(job.assetId, 'take')
    assert.deepEqual([uploads, submitted, queries, downloads], [wave ? 2 : 0, 1, 2, 2])
    assert.ok(saved.every((row) => ![key, url, 'base64', waveHost].some((s) => row.includes(s))))
  })

  test(protocol + ' · 下载时严格校验任务和域名，过期后只重查任务', async (t) => {
    const { base, key, wave, download, result } = fixture(protocol)
    const url = wave ? 'https://d2p7pge43lyniu.cloudfront.net/output/clip.mp4' : signed
    let link, response
    let queries = 0,
      downloads = 0
    t.mock.method(global, 'fetch', async (u, init) => {
      if (init.method !== 'GET') throw Error('unexpected mutation')
      if (u.startsWith(base + '/')) {
        queries++
        return result(link)
      }
      downloads++
      return response
    })
    const userInfo = new URL(url)
    userInfo.username = 'test'
    const invalid = [
      'https://storage.googleapis.com/example/video.mp4',
      'https://evil.cloudfront.net/output/clip.mp4',
      wave ? signed : waveHost + '/output/x.mp4',
      url.replace('https://', 'http://'),
      userInfo.href,
      url.replace(new URL(url).hostname, new URL(url).hostname + '.invalid'),
      url + '&secret=' + key,
    ]
    for (const bad of invalid) {
      link = bad
      await assert.rejects(download(), { terminal: true })
    }
    assert.equal(downloads, 0)
    link = url
    response = new Response('gone', { status: 403, headers: { 'Retry-After': '12' } })
    await assert.rejects(download(), { retryAfter: 12 })
    response = new Response(mp4)
    assert.deepEqual(await download(), mp4)
    assert.equal(queries, invalid.length + 2)
    assert.equal(downloads, 2)
  })
  test(protocol + ' · 任务号、业务错误、限流与不确定提交均保守处理', async (t) => {
    const { base, key, wave, submit, poll } = fixture(protocol)
    const marker = randomUUID()
    let response
    let creations = 0
    t.mock.method(global, 'fetch', async (u, init) => {
      if (u === base + upload) return waveResult({ download_url: waveHost + '/media/test' })
      if (init.method === 'POST') creations++
      if (response instanceof Error) throw response
      return response
    })
    const wrap = (data) => (wave ? waveResult(data) : Response.json(data))
    for (const id of [key, 123, 'job/42', '']) {
      response = wrap({ id })
      await assert.rejects(submit(), (e) => !e.terminal && !e.videoId && !e.message.includes(key))
    }
    response = new Error(marker)
    await assert.rejects(submit(), (e) => !e.terminal && !e.message.includes(marker))
    response = wave
      ? waveResult({ message: marker }, 429)
      : Response.json({ error: { message: marker } }, { status: 429 })
    await assert.rejects(submit(), { terminal: true, httpStatus: 429 })
    response = wave ? waveResult({ id: 'job-42' }, 400) : Response.json({ id: 'job-42' }, { status: 400 })
    await assert.rejects(submit(), { terminal: false, videoId: 'job-42' })
    for (const job of [
      { id: 'other', status: 'completed' },
      { status: 'processing' },
      { id: 'job-42', status: 'toString' },
    ]) {
      response = wrap(job)
      await assert.rejects(poll(), (e) => !e.terminal)
    }
    response = Response.json({ message: marker }, { status: 503, headers: { 'retry-after': '15' } })
    await assert.rejects(poll(), { terminal: false, retryAfter: 15 })
    for (const status of wave ? ['failed', 'timeout', 'deleted', 'cancelled'] : ['failed']) {
      response = wrap({
        id: 'job-42',
        status,
        error: wave ? marker : { type: 'insufficient_funds_error', message: marker },
      })
      await assert.rejects(
        poll(),
        (e) =>
          e.terminal &&
          e.reportedFailure &&
          !e.message.includes(marker) &&
          (wave || e.message.includes('余额')),
      )
    }
    assert.equal(creations, 7)
  })
}
