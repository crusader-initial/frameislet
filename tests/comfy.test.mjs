import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createComfyClient, prepareComfy } from '../server/comfy.mjs'
import { createH3 } from '../server/h3.mjs'
import { samples, template } from '../shared/graph.mjs'
import { ltxFiles, ltxWorkflow } from '../shared/ltxWorkflow.mjs'

const base = 'https://studio.example/bridge'
const protocol = 'ltx-msr'
const cfg = { base: base + '/', key: randomUUID(), protocol }
const shot = { prompt: '相视一笑', seed: 0, ratio: '9:16', duration: 5, resolution: '960p' }
const graph = ltxWorkflow(shot, ['left.png', 'right.png'], ['left.wav', 'right.wav'])
const mp4 = Buffer.from('0000ftypmp42')
const done = (id, file = {}) => ({
  [id]: {
    status: { status_str: 'success', completed: true },
    outputs: {
      92: { images: [{ filename: 'FrameIslet_0001_.mp4', subfolder: 'video', type: 'output', ...file }] },
    },
  },
})
function registry() {
  const nodes = Object.fromEntries(Object.values(graph).map((x) => [x.class_type, {}]))
  const loader = (key, spec) => ({ input: { required: { [key]: spec } } })
  nodes.UNETLoader = loader('unet_name', [[ltxFiles.unet]])
  nodes.CLIPLoader = loader('clip_name', [[ltxFiles.clip]])
  nodes.VAELoader = loader('vae_name', [[ltxFiles.videoVae, ltxFiles.audioVae]])
  nodes.ComfyUILTX25MSRICLoRALoader = loader('lora_name', ['COMBO', { options: [ltxFiles.lora] }])
  nodes.LatentUpscaleModelLoader = loader('model_name', ['COMBO', { options: [ltxFiles.upscaler] }])
  return nodes
}
function sampleFiles(t) {
  const dir = mkdtempSync(join(tmpdir(), 'frameislet-comfy-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const pathFor = (file) => join(dir, file.name)
  const files = ['audio/mpeg', 'image/png', 'image/jpeg', 'audio/wav'].map((mime, i) => {
    const file = { mime, kind: mime.split('/')[0], name: 'private-name-' + i }
    writeFileSync(pathFor(file), 'bytes' + i)
    return file
  })
  return { files, pathFor, input: shot }
}
const uploaded = (body) => Response.json({ name: body.get('image').name, type: 'input', subfolder: '' })
const stats = () => Response.json({ devices: [{ type: 'cuda' }] })

test('ComfyUI · 连接仅检查系统与工作流需要的模型、节点，不上传或推理', async (t) => {
  const client = createComfyClient()
  const nodes = registry()
  const calls = []
  t.mock.method(global, 'fetch', async (url, init) => {
    calls.push([url, init])
    return url.endsWith('/system_stats') ? stats() : Response.json(nodes)
  })
  const state = await client.health()
  assert.equal(state.ok, true)
  assert.equal(state.endpoint, 'http://127.0.0.1:18188')
  assert.deepEqual(
    calls.map(([url]) => url),
    [state.endpoint + '/system_stats', state.endpoint + '/object_info'],
  )
  assert.ok(
    calls.every(([, init]) => init.method === 'GET' && !new Headers(init.headers).has('Authorization')),
  )
  nodes.VAELoader.input.required.vae_name[0].pop()
  assert.match((await client.health()).error, /audio-vae/)
  delete nodes.ComfyUILTX25MSRMultiReferenceGuide
  await assert.rejects(client.beforeSend(), /缺少节点.*MSR/)
})

test('ComfyUI · 按图声类别保留引用顺序，轮询与下载只访问配置的地址，重启后可重取', async (t) => {
  const client = createComfyClient(cfg)
  const args = sampleFiles(t)
  const paths = []
  const uploads = []
  let sent
  let stage = 0
  let enabled = 0
  t.mock.method(global, 'fetch', async (url, init) => {
    paths.push({ url, init })
    if (url.endsWith('/upload/image')) {
      const file = init.body.get('image')
      uploads.push({ text: await file.text(), mime: file.type, name: file.name })
      return uploaded(init.body)
    }
    if (url.endsWith('/prompt')) {
      sent = JSON.parse(init.body)
      return Response.json({ prompt_id: sent.prompt_id, number: 1, node_errors: {} })
    }
    if (url.endsWith('/queue')) {
      const row = [1, sent.prompt_id, {}, {}, []]
      return Response.json(stage++ === 0 ? { queue_pending: [row] } : { queue_running: [row] })
    }
    if (url.endsWith('/history/' + sent.prompt_id))
      return Response.json(stage < 2 ? {} : done(sent.prompt_id))
    if (url.startsWith(base + '/view?')) return new Response(mp4)
    throw Error('unexpected')
  })
  const init = await prepareComfy(args)
  init.assertEnabled = () => enabled++
  const { id } = await client.request('/prompt', init)
  assert.equal(enabled, 5)
  assert.equal(id, sent.prompt_id)
  assert.match(id, /^[a-f0-9-]{36}$/)
  assert.deepEqual(
    uploads.map((u) => u.mime),
    args.files.map((f) => f.mime),
  )
  assert.deepEqual(
    uploads.map((u) => u.text),
    ['bytes0', 'bytes1', 'bytes2', 'bytes3'],
  )
  for (const file of uploads) assert.match(file.name, /^frameislet-[a-f0-9]{64}\.(png|jpg|wav|mp3)$/)
  const names = uploads.map((x) => x.name)
  assert.deepEqual(sent.prompt, ltxWorkflow(shot, [names[1], names[2]], [names[0], names[3]]))
  const path = '/prompt/' + id
  for (const status of ['queued', 'in_progress', 'completed'])
    assert.deepEqual(await client.request(path), { status })
  for (const active of [client, createComfyClient(cfg)])
    assert.deepEqual(await active.request(path + '/content', {}, true), mp4)
  const history = '/history/' + id
  const view = '/view?filename=FrameIslet_0001_.mp4&subfolder=video&type=output'
  assert.deepEqual(
    paths.map(({ url }) => url),
    [
      ...Array(4).fill('/upload/image'),
      '/prompt',
      history,
      '/queue',
      history,
      '/queue',
      history,
      view,
      history,
      view,
    ].map((path) => base + path),
  )
  for (const { url, init } of paths) {
    assert.equal(init.method, /\/(upload\/image|prompt)$/.test(url) ? 'POST' : 'GET')
    assert.equal(init.redirect, 'error')
    assert.equal(init.credentials, 'omit')
    assert.ok(init.signal instanceof AbortSignal)
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer ' + cfg.key)
  }
})

test('ComfyUI · 上传失败、权限撤销、校验拒绝和提交结果未知分别处理，不重复 POST', async (t) => {
  const client = createComfyClient(cfg)
  const args = sampleFiles(t)
  const init = await prepareComfy(args)
  let submit = 0
  let references = 0
  let mode = 'upload'
  let id
  t.mock.method(global, 'fetch', async (url, { body }) => {
    if (url.endsWith('/upload/image')) {
      references++
      if (mode === 'upload') return Response.json({ type: 'input', name: '../secret.png' })
      return uploaded(body)
    }
    submit++
    id = JSON.parse(body).prompt_id
    if (mode === 'reject') return Response.json({ error: { message: cfg.key } }, { status: 400 })
    throw Error(cfg.key)
  })
  await assert.rejects(client.request('/prompt', { ...init, input: { ...shot, duration: 100 } }), {
    terminal: true,
  })
  assert.equal(references, 0)
  await assert.rejects(client.request('/prompt', init), { terminal: true })
  assert.equal(submit, 0)
  mode = 'reject'
  let checks = 0
  const assertEnabled = () => {
    if (++checks === 5) throw Error('账号已停用')
  }
  await assert.rejects(client.request('/prompt', { ...init, assertEnabled }), {
    terminal: true,
    message: /已停用/,
  })
  assert.equal(submit, 0)
  await assert.rejects(
    client.request('/prompt', init),
    (e) => e.terminal && !e.videoId && !e.message.includes(cfg.key),
  )
  mode = 'disconnect'
  await assert.rejects(
    client.request('/prompt', init),
    (e) => !e.terminal && e.videoId === id && !e.message.includes(cfg.key),
  )
  assert.equal(submit, 2)
})

test('ComfyUI · 识别执行失败和丢失历史，拒绝跨目录文件、拼接 URL 和非 MP4', async (t) => {
  const client = createComfyClient(cfg)
  const calls = []
  let record = {}
  t.mock.method(global, 'fetch', async (url) => {
    calls.push(url)
    if (url.endsWith('/queue')) return Response.json({ queue_running: [], queue_pending: [] })
    if (url.endsWith('/history/job')) return Response.json(record)
    return new Response('html')
  })
  const poll = () => client.request('/prompt/job')
  const content = () => client.request('/prompt/job/content', {}, true)
  await assert.rejects(client.request('/prompt/../admin'), { terminal: true })
  assert.equal(calls.length, 0)
  await assert.rejects(poll(), { missingJob: true })
  const messages = [['execution_error', { exception_message: 'CUDA out of memory ' + cfg.key }]]
  record = { job: { status: { status_str: 'error', completed: false, messages } } }
  await assert.rejects(
    poll(),
    (e) => e.reportedFailure && e.terminal && e.message.includes('显存不足') && !e.message.includes(cfg.key),
  )
  for (const file of [
    { filename: '../wrong.mp4' },
    { filename: 'https://example.org/file.mp4' },
    { type: 'input' },
    { subfolder: '../../tmp' },
  ]) {
    record = done('job', file)
    await assert.rejects(content(), { terminal: true })
  }
  assert.ok(calls.every((url) => url === base + '/history/job' || url === base + '/queue'))
  record = done('job')
  await assert.rejects(content(), /有效的 MP4/)
})

for (const resume of [false, true])
  test(
    resume
      ? 'ComfyUI · 回执丢失、历史暂缺和成片暂不可用均可恢复，不重发'
      : 'ComfyUI · 从画布提交后回填成片，保留原版本',
    async (t) => {
      let clientId
      let missing = resume
      let unavailable = resume
      const project = template({ files: ['boat.png'], title: 'test', prompt: '纸船', ratio: '16:9' })
      project.revision = 1
      const nodeId = project.nodes.find((n) => n.data.kind === 'generate').id
      const old = { id: 'old', nodeId, status: 'completed', assetId: 'original' }
      const rows = [old]
      const fixture = sampleFiles(t)
      const store = {
        jobs: {
          rows,
          save: (job) => {
            if (!rows.includes(job)) rows.unshift(job)
            return job
          },
        },
        projects: { rows: [project] },
        allAssets: () => samples,
        projectRuns: () => rows,
        pathFor: () => fixture.pathFor(fixture.files[1]),
        addAsset: async (bytes, name) => {
          assert.deepEqual(bytes, mp4)
          assert.equal(name, clientId + '.mp4')
          return { id: 'new' }
        },
      }
      const calls = []
      t.mock.method(global, 'fetch', async (url, { body }) => {
        calls.push(url)
        if (url.endsWith('/system_stats')) return stats()
        if (url.endsWith('/object_info')) return Response.json(registry())
        if (url.endsWith('/upload/image')) return uploaded(body)
        if (url.endsWith('/prompt')) {
          clientId = JSON.parse(body).prompt_id
          if (resume) throw Error('disconnected')
          return Response.json({ prompt_id: clientId })
        }
        if (url.endsWith('/history/' + clientId)) return Response.json(missing ? {} : done(clientId))
        if (url.endsWith('/queue')) return Response.json({ queue_running: [], queue_pending: [] })
        if (url.startsWith(base + '/view?'))
          return unavailable ? new Response(null, { status: 404 }) : new Response(mp4)
        throw Error('unexpected')
      })
      const h3 = createH3(store, { ...cfg, interval: 1 })
      t.after(() => h3.close())
      const job = h3.submit({ id: randomUUID(), nodeId, projectId: project.id, revision: 1 })
      async function settle() {
        for (let i = 0; i < 200 && h3.active(); i++) await delay(5)
      }
      await settle()
      if (resume) {
        assert.equal(job.status, 'uncertain', job.error)
        assert.equal(job.videoId, clientId)
        h3.resume(job.id)
        await settle()
        assert.equal(job.status, 'paused', job.error)
        assert.match(job.error, /队列和历史/)
        missing = false
        h3.resume(job.id)
        await settle()
        assert.equal(job.status, 'download_failed', job.error)
        unavailable = false
        h3.resume(job.id)
        await settle()
      }
      assert.equal(job.status, 'completed', job.error)
      assert.equal(job.assetId, 'new')
      assert.equal(old.assetId, 'original')
      assert.equal(rows.length, 2)
      assert.equal(calls.filter((url) => url.endsWith('/prompt')).length, 1)
      assert.equal(calls.filter((url) => url.endsWith('/upload/image')).length, 1)
    },
  )
