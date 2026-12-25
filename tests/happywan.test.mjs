import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createClient, createH3 } from '../server/h3.mjs'
import { videoAdapter } from '../server/adapters.mjs'
import { defaults, list, samples, template } from '../shared/graph.mjs'

const mp4 = Buffer.from('0000ftypmp42')
const download = 'https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/clip.mp4?Signature=' + randomUUID()
const publicVideo = 'https://media.example.org/motion.mp4'
const remote = { ...list.motion, happywanVideo: publicVideo }
const output = (task_status, fields) =>
  Response.json({ output: { task_id: 'job-1', task_status, ...fields } })

function fixture(t, region = 'cn-beijing') {
  const base = 'https://ws-demo.' + region + '.maas.aliyuncs.com'
  const config = { protocol: 'happywan', base, model: 'happywan-prime', key: randomUUID() }
  const client = createClient(config)
  const dir = mkdtempSync(join(tmpdir(), 'frameislet-happywan-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const sample = join(dir, 'private-filename.mp4')
  writeFileSync(sample, mp4)
  const prepare = (files = []) =>
    videoAdapter('happywan').prepare({
      files,
      model: config.model,
      input: { ...defaults, prompt: '湖面上的纸船', resolution: '1080p' },
      pathFor(file) {
        assert.ok(!file.happywanVideo)
        return sample
      },
    })
  const policy = {
    policy: randomUUID(),
    signature: randomUUID(),
    oss_access_key_id: randomUUID(),
    upload_dir: 'dashscope-instant/abc/2026-01-01/test',
    upload_host: 'https://dashscope-file-foo.oss-' + region + '.aliyuncs.com',
    x_oss_object_acl: 'private',
    x_oss_forbid_overwrite: 'true',
    max_file_size_mb: '100',
  }
  const upload =
    'https://dashscope' +
    (region === 'cn-beijing' ? '' : '-intl') +
    '.aliyuncs.com/api/v1/uploads?action=getPolicy&model=happywan-prime'
  const create = base + '/api/v1/services/aigc/video-generation/video-synthesis'
  const query = base + '/api/v1/tasks/job-1'
  const submit = async (files) => client.request('/jobs', await prepare(files))
  const poll = () => client.request('/jobs/job-1')
  const retrieve = () => client.request('/jobs/job-1/content', {}, true)
  return { client, config, prepare, policy, upload, create, query, submit, poll, retrieve, sample }
}

for (const region of ['cn-beijing', 'ap-southeast-1']) {
  test('HappyWan · ' + region + ' 混合素材，私有 OSS 上传、异步生成和签名过期重取', async (t) => {
    const { config, client, policy, upload, create, query, submit, poll, retrieve } = fixture(t, region)
    const stages = ['PENDING', 'RUNNING', 'SUCCEEDED', 'SUCCEEDED']
    const calls = []
    let downloads = 0
    t.mock.method(global, 'fetch', async (url, init) => {
      calls.push([url, init])
      if (url === upload) return Response.json({ data: policy })
      if (url === policy.upload_host) return new Response(null)
      if (url === create) return output('PENDING')
      if (url === query) return output(stages.shift(), { video_url: download + downloads })
      if (url === download + downloads)
        return downloads++ ? new Response(mp4) : new Response(null, { status: 403 })
      throw Error('unexpected network call')
    })
    assert.ok((await client.health()).limits.temporaryVideo)
    assert.equal(calls.length, 0)
    const mov = { ...list.motion, mime: 'video/quicktime' }
    const mp3 = { ...list.lake, mime: 'audio/mpeg' }
    assert.deepEqual(await submit([remote, list.boat, mov, mp3, list.motion]), { id: 'job-1' })
    for (const status of ['queued', 'in_progress', 'completed']) assert.deepEqual(await poll(), { status })
    await assert.rejects(retrieve(), /重试取回/)
    assert.deepEqual(await retrieve(), mp4)
    assert.deepEqual(
      calls.map(([url]) => url),
      [
        upload,
        policy.upload_host,
        upload,
        policy.upload_host,
        create,
        query,
        query,
        query,
        download + '0',
        query,
        download + '1',
      ],
    )
    for (const [url, init] of calls) {
      assert.equal(init.credentials, 'omit')
      assert.equal(init.redirect, 'error')
      assert.ok(init.signal instanceof AbortSignal)
      const headers = new Headers(init.headers)
      const auth = [upload, create, query].includes(url)
      assert.equal(headers.get('Authorization'), auth ? 'Bearer ' + config.key : null)
      assert.equal(headers.get('X-DashScope-Async'), url === create ? 'enable' : null)
      assert.equal(headers.get('X-DashScope-OssResourceResolve'), url === create ? 'enable' : null)
      assert.equal(init.method, [create, policy.upload_host].includes(url) ? 'POST' : 'GET')
    }
    const objects = []
    for (const [call, extension] of [
      [1, 'mov'],
      [3, 'mp4'],
    ]) {
      const form = calls[call][1].body
      const file = form.get('file')
      assert.ok(file.name.endsWith('.' + extension) && !file.name.includes('private'))
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), mp4)
      assert.equal(form.get('key'), policy.upload_dir + '/' + file.name)
      assert.equal(form.get('OSSAccessKeyId'), policy.oss_access_key_id)
      assert.equal(form.get('Signature'), policy.signature)
      assert.equal(form.get('policy'), policy.policy)
      assert.equal(form.get('x-oss-object-acl'), 'private')
      assert.equal(form.get('x-oss-forbid-overwrite'), 'true')
      assert.equal(form.get('success_action_status'), '200')
      objects.push('oss://' + form.get('key'))
    }
    const raw = calls[4][1].body
    const body = JSON.parse(raw)
    assert.equal(body.model, config.model)
    assert.equal(body.parameters.resolution, '1080P')
    assert.equal(body.parameters.audio, true)
    assert.deepEqual(body.input.media, [
      { type: 'reference_video', url: publicVideo },
      { type: 'reference_image', url: 'data:image/png;base64,' + mp4.toString('base64') },
      { type: 'reference_video', url: objects[0] },
      { type: 'reference_audio', url: 'data:audio/mp3;base64,' + mp4.toString('base64') },
      { type: 'reference_video', url: objects[1] },
    ])
    assert.ok(![config.key, policy.signature, policy.policy, 'local-video:'].some((v) => raw.includes(v)))
  })
}

test('HappyWan · 未开通临时上传的地域仍能使用公开链接或文生视频，地址和空间均在上传前校验', async (t) => {
  const { client, config, submit, create } = fixture(t, 'cn-hongkong')
  const calls = []
  t.mock.method(global, 'fetch', async (url, init) => {
    calls.push([url, init])
    return output('PENDING')
  })
  for (const base of [config.base + '.example.org', config.base + '/foo', 'https://dashscope.aliyuncs.com']) {
    const blocked = createClient({ ...config, base })
    assert.equal((await blocked.health()).ok, false)
    await assert.rejects(blocked.request('/jobs/job-1'))
  }
  assert.equal(client.limits().temporaryVideo, false)
  await assert.rejects(submit([list.motion]), { terminal: true, message: /未提交生成/ })
  await assert.rejects(submit([{ ...remote, happywanVideo: publicVideo + '?key=unsafe' }]))
  assert.equal(calls.length, 0)
  await submit([remote])
  await submit([])
  assert.deepEqual(
    calls.map(([url]) => url),
    [create, create],
  )
  assert.equal(JSON.parse(calls[0][1].body).input.media[0].url, publicVideo)
  assert.equal(JSON.parse(calls[1][1].body).input.media, undefined)
  for (const [, init] of calls) assert.ok(!new Headers(init.headers).has('X-DashScope-OssResourceResolve'))
})

test('HappyWan · 先校验所有素材、模型和分辨率，再申请上传凭证', async (t) => {
  const { prepare, client } = fixture(t)
  const init = await prepare([list.motion, list.lake])
  const original = JSON.parse(init.body)
  const mock = t.mock.method(global, 'fetch', async () => {
    throw Error('unexpected network call')
  })
  const invalid = (body) =>
    assert.rejects(client.request('/jobs', { ...init, body: JSON.stringify(body) }), {
      terminal: true,
      message: /未提交生成/,
    })
  await invalid({ ...original, model: 'other' })
  await invalid({ ...original, parameters: { ...original.parameters, resolution: '8K' } })
  for (const url of [
    'data:audio/wav;base64,!!!!',
    'data:video/mp4;base64,abcd',
    'oss://dashscope-instant/other/clip.wav',
    'https://example.org/clip.wav',
  ]) {
    const body = structuredClone(original)
    body.input.media[1].url = url
    await invalid(body)
  }
  original.input.media[0].url = publicVideo
  await invalid(original)
  assert.equal(mock.mock.callCount(), 0)
})

test('视频绑定变更后，等待中的任务不能改为上传本地视频或引用新链接', async () => {
  for (const protocol of ['happywan', 'seedance']) {
    const mappingId = randomUUID()
    const prepare = (current) =>
      videoAdapter(protocol).prepare({
        files: [current ? { ...remote, mappingId: current, seedanceVideo: 'asset://video-id' } : list.motion],
        input: { ...defaults, prompt: '纸船', files: [{ mappingId }] },
        pathFor: () => assert.fail('不应读取本地视频'),
      })
    await assert.rejects(prepare(undefined), /绑定已变化/)
    await assert.rejects(prepare(randomUUID()), /绑定已变化/)
    await prepare(mappingId)
  }
})

async function teamRender(t, revokeAfter) {
  const { config, policy, upload, create, query, sample } = fixture(t)
  const project = { ...template({ files: ['motion.mp4'], prompt: '纸船' }), revision: 1 }
  const rows = [],
    saved = [],
    calls = []
  let begin
  const service = createH3(
    {
      projects: { rows: [project] },
      allAssets: () => samples,
      projectRuns: () => rows,
      pathFor: () => sample,
      checkQuota() {},
      jobs: {
        rows,
        save(job) {
          if (!rows.includes(job)) rows.push(job)
          saved.push(JSON.stringify(job))
          return job
        },
      },
      addAsset: () => ({ id: 'take' }),
    },
    { ...config, interval: 2 },
    {
      assertEnabled() {
        if (calls.length >= revokeAfter) throw Error('账号已停用 ' + config.key)
      },
      enqueue(job, run) {
        begin = run
      },
      begin(job) {
        delete job.teamWaiting
      },
      finish() {},
    },
  )
  t.after(() => service.close())
  t.mock.method(global, 'fetch', async (url) => {
    calls.push(url)
    if (url === upload) return Response.json({ data: policy })
    if (url === policy.upload_host) return new Response(null)
    if (url === create) return output('PENDING')
    if (url === query) return output('SUCCEEDED', { video_url: download })
    if (url === download) return new Response(mp4)
    throw Error('unexpected network call')
  })
  const job = service.submit({
    id: randomUUID(),
    projectId: project.id,
    revision: 1,
    nodeId: project.nodes.find((n) => n.data.kind === 'generate').id,
  })
  assert.ok(job.teamWaiting)
  assert.equal(calls.length, 0)
  begin()
  for (let i = 0; i < 200 && service.active(); i++) await sleep(5)
  assert.ok(
    saved.every(
      (row) =>
        ![config.key, 'oss://', policy.policy, policy.signature, download].some((v) => row.includes(v)),
    ),
  )
  return { job, calls, upload, host: policy.upload_host, create, query }
}

test('HappyWan · 授权或上传期间停用成员，终止后续上传及计费提交', async (t) => {
  for (const revokeAfter of [1, 2]) {
    const { job, calls, upload, host } = await teamRender(t, revokeAfter)
    assert.equal(job.status, 'failed')
    assert.equal(job.videoId, undefined)
    assert.match(job.error, /权限已变更，未提交生成/)
    assert.deepEqual(calls, [upload, host].slice(0, revokeAfter))
  }
})

test('HappyWan · 已提交的团队任务在停用后仍查询、下载，任务记录不留临时地址', async (t) => {
  const { job, calls, upload, host, create, query } = await teamRender(t, 3)
  assert.equal(job.status, 'completed', job.error)
  assert.deepEqual(calls, [upload, host, create, query, download])
})

test('HappyWan · 不可信上传策略、OSS 拒绝、上传超时均不提交生成，日志不带凭证', async (t) => {
  const { policy, upload, config, submit } = fixture(t)
  let response, fileResponse
  const calls = []
  t.mock.method(global, 'fetch', async (url) => {
    calls.push(url)
    if (url === upload) return response
    if (fileResponse instanceof Error) throw fileResponse
    return fileResponse
  })
  const safe = (e) =>
    e.terminal &&
    /未提交生成/.test(e.message) &&
    ![config.key, policy.signature, policy.policy, policy.upload_host].some((v) =>
      JSON.stringify([e.message, e]).includes(v),
    )
  for (const patch of [
    { upload_host: policy.upload_host + '.example.org' },
    { upload_host: 'https://dashscope-file-foo.oss-ap-southeast-1.aliyuncs.com' },
    { upload_host: 'https://untrusted.oss-cn-beijing.aliyuncs.com' },
    { upload_host: 'https://127.0.0.1/' },
    { upload_host: policy.upload_host + '/?sig=unsafe' },
    { upload_dir: 'dashscope-instant/../other' },
    { x_oss_object_acl: 'public-read' },
    { x_oss_forbid_overwrite: 'false' },
    { signature: config.key },
    { max_file_size_mb: '0' },
  ]) {
    response = Response.json({ data: { ...policy, ...patch } })
    await assert.rejects(submit([list.motion]), safe)
  }
  response = Response.json({ message: policy.signature }, { status: 429, headers: { 'Retry-After': '22' } })
  await assert.rejects(submit([list.motion]), (e) => safe(e) && e.retryAfter === 22)
  response = new Response('x'.repeat(128 * 1024 + 1))
  await assert.rejects(submit([list.motion]), safe)
  assert.ok(calls.every((url) => url === upload))
  calls.length = 0
  for (fileResponse of [
    new DOMException(policy.signature, 'TimeoutError'),
    Response.redirect('https://example.org'),
    new Response(config.key, { status: 403 }),
  ]) {
    response = Response.json({ data: policy })
    await assert.rejects(submit([list.motion]), safe)
  }
  assert.deepEqual(calls, Array(3).fill([upload, policy.upload_host]).flat())
})

test('HappyWan · 任务失败、过期和提交不确定分开处理，不下载来源不明或编号不符的成片', async (t) => {
  const { config, poll, retrieve, submit, query, create } = fixture(t)
  const calls = []
  let response
  t.mock.method(global, 'fetch', async (url) => {
    calls.push(url)
    return response
  })
  const safe = (e) => ![config.key, download].some((v) => JSON.stringify([e.message, e]).includes(v))
  response = Response.json({ code: 'InvalidApiKey', message: config.key })
  await assert.rejects(submit(), (e) => safe(e) && e.terminal && /密钥|API Key/.test(e.message))
  response = output('PENDING', { task_id: config.key })
  await assert.rejects(submit(), (e) => safe(e) && !e.terminal)
  for (const [status, reason] of [
    ['FAILED', /参数/],
    ['CANCELED', /取消/],
    ['UNKNOWN', /24/],
  ]) {
    response = output(status, { code: 'InvalidParameter', message: download })
    await assert.rejects(poll(), (e) => safe(e) && reason.test(e.message) && e.terminal && e.reportedFailure)
  }
  for (const task_id of ['another', undefined]) {
    response = output('SUCCEEDED', { task_id, video_url: download })
    await assert.rejects(retrieve(), /编号不匹配/)
  }
  for (const video_url of [
    'https://example.org/clip.mp4',
    download + config.key,
    download.replace('bj.', 'bad.'),
  ]) {
    response = output('SUCCEEDED', { video_url })
    await assert.rejects(retrieve(), (e) => safe(e) && e.terminal && /地址/.test(e.message))
  }
  assert.deepEqual(calls.slice(0, 2), [create, create])
  assert.ok(calls.slice(2).every((url) => url === query))
})
