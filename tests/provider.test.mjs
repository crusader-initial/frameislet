import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createH3 } from '../server/h3.mjs'
import { createSettings, defaultBase } from '../server/settings.mjs'
import { createStore } from '../server/store.mjs'
import { mockH3 } from './mock.mjs'

function temporary() {
  return mkdtempSync(join(tmpdir(), 'canvas-provider-'))
}

test('配置在本机保存，环境密钥不复制到文件，同地址保留、替换、清除，换地址不继承', (t) => {
  const root = temporary()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, '.h3-settings.json')
  const env = { H3_BASE: defaultBase, H3_API_KEY: randomUUID(), H3_POLL_SECONDS: '9', H3_MODEL: 'demo' }
  const settings = createSettings(root, env)
  const defaults = { base: defaultBase, pollSeconds: 9, model: 'demo', hasKey: true }
  assert.deepEqual(settings.get(), defaults)
  const input = { base: defaultBase + '///', pollSeconds: 2, model: ' ' }
  assert.deepEqual(settings.save(input), { base: defaultBase, pollSeconds: 2, model: '', hasKey: true })
  assert.equal(settings.config().interval, 2000)
  assert.equal(createSettings(root, env).config().key, env.H3_API_KEY)
  assert.equal(createSettings(root, { ...env, H3_POLL_SECONDS: '0' }).config().interval, 2000)
  assert.equal(readFileSync(file, 'utf8').includes(env.H3_API_KEY), false)
  assert.equal(createSettings(root, { ...env, H3_BASE: defaultBase + '/other' }).get().hasKey, false)
  const key = randomUUID()
  settings.save({ ...input, key })
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(createSettings(root, env).config().key, key)
  assert.equal(settings.config({ ...input, key: '' }).key, key)
  assert.equal(settings.config({ base: defaultBase + '/other' }).key, '')
  assert.equal(settings.save({ ...input, clearKey: true }).hasKey, false)
  assert.equal(createSettings(root, env).config().key, '')
  assert.deepEqual(settings.reset(), defaults)
  assert.equal(settings.save({ base: defaultBase + '/other' }).hasKey, false)
  assert.equal(settings.save(input).hasKey, false)
  settings.reset()
  assert.deepEqual(createSettings(root, {}).get(), {
    base: defaultBase,
    model: '',
    pollSeconds: 5,
    hasKey: false,
  })
})

test('拒绝带凭据、查询或片段的地址、错误协议以及无效参数', (t) => {
  const root = temporary()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const settings = createSettings(root, {})
  const url = new URL(defaultBase)
  url.username = randomUUID()
  for (const base of [
    url.href,
    'file:///tmp',
    defaultBase + '?a=b',
    defaultBase + '#x',
    'http://',
    '',
    null,
  ]) {
    assert.throws(() => settings.save({ base }), { status: 400 })
  }
  for (const bad of [
    { pollSeconds: 0 },
    { pollSeconds: 61 },
    { pollSeconds: 1.5 },
    { key: 'a\nb' },
    { key: randomUUID(), clearKey: true },
    { model: [] },
  ]) {
    assert.throws(() => settings.config({ base: defaultBase, ...bad }), { status: 400 })
  }
})

test('重启时服务地址已变则暂停，不向错误服务恢复，旧记录绑定首次启动时的地址', async (t) => {
  const mock = await mockH3()
  const root = temporary()
  const store = createStore(root)
  const original = mock.base + '/origin'
  store.jobs.save({ id: 'run', status: 'queued', videoId: 'mock_1', endpoint: original })
  store.jobs.save({ id: 'legacy', status: 'uncertain' })
  const h3 = createH3(store, { base: mock.base })
  t.after(() => {
    h3.close()
    mock.close()
    rmSync(root, { recursive: true, force: true })
  })
  assert.equal(h3.active(), undefined)
  assert.equal(store.jobs.rows[0].status, 'paused')
  assert.throws(() => h3.resume('run'), { status: 409 })
  assert.equal(createStore(root).jobs.rows.find((job) => job.id === 'legacy').endpoint, mock.base)
  assert.equal(mock.state.polls, 0)
  const restored = createH3(store, { base: original })
  t.after(() => restored.close())
  assert.throws(() => restored.resume('legacy', 'mock_2'), { status: 409 })
  assert.equal(restored.resume('run').status, 'queued')
  restored.close()
})

async function fixture(t, dev = false) {
  const root = temporary()
  let child
  t.after(async () => {
    if (child?.exitCode === null && child.signalCode === null) {
      child.kill()
      await once(child, 'exit')
    }
    rmSync(root, { recursive: true, force: true })
  })
  const privateFiles = [
    '.env',
    'docs/LOCAL.md',
    'output/archive.txt',
    'data/job.json',
    'custom/job.json',
    '.h3-settings.json',
  ]
  const marker = randomUUID()
  cpSync('shared/cases.json', join(root, 'shared/cases.json'))
  cpSync('public/samples', join(root, 'public/samples'), { recursive: true })
  if (dev)
    for (const item of privateFiles) {
      const path = join(root, item)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, marker)
    }
  const calls = [],
    forms = []
  const model = createServer(async (req, res) => {
    const { authorization } = req.headers
    calls.push({ url: req.url, authorization })
    if (req.url.startsWith('/redirect/')) {
      res.writeHead(307, { location: '/destination' })
      return res.end()
    }
    if (req.url.startsWith('/echo/')) {
      res.writeHead(401)
      return res.end(JSON.stringify({ detail: authorization }))
    }
    if (req.method === 'POST') {
      forms.push(
        await new Request('http://localhost/', {
          method: 'POST',
          headers: req.headers,
          body: req,
          duplex: 'half',
        }).formData(),
      )
      return res.end(JSON.stringify({ id: 'task' }))
    }
    if (req.url.endsWith('/videos/task')) return res.end(JSON.stringify({ status: 'in_progress' }))
    res.end(JSON.stringify({ data: [{ id: 'demo/default' }] }))
  })
  model.listen(0, '127.0.0.1')
  await once(model, 'listening')
  t.after(() => {
    model.close()
    model.closeAllConnections()
  })
  const base = 'http://127.0.0.1:' + model.address().port
  const key = randomUUID()
  child = spawn(process.execPath, [resolve('server/index.mjs'), ...(dev ? ['--dev'] : [])], {
    cwd: root,
    env: {
      ...process.env,
      PORT: '0',
      H3_DATA: 'custom',
      H3_BASE: base,
      H3_MODEL: '',
      H3_POLL_SECONDS: '5',
      H3_API_KEY: key,
    },
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => {
    stderr += chunk
  })
  const address = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('本地服务启动超时')), 15000)
    child.stdout.on('data', (chunk) => {
      const url = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
      if (url) {
        clearTimeout(timeout)
        resolve(url)
      }
    })
    child.once('exit', () => {
      clearTimeout(timeout)
      reject(Error(stderr))
    })
  })
  const api = async (path, payload, status = 200) => {
    const res = await fetch(
      address + '/api/' + path,
      payload === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-canvas': '1' },
            body: JSON.stringify(payload),
          },
    )
    assert.equal(res.status, status, path)
    const text = await res.text()
    assert.equal(text.includes(key), false)
    return JSON.parse(text)
  }
  return { api, base, key, calls, forms, address, privateFiles, marker }
}

test('API 隔离测试与保存，保护跨源访问，禁止重定向，隐藏回显的凭据', async (t) => {
  const { api, base, key, calls, address } = await fixture(t)
  const initial = await api('settings')
  assert.deepEqual(initial, { base, model: '', pollSeconds: 5, hasKey: true })
  assert.deepEqual(await api('health'), { ok: true, endpoint: base, model: 'default' })
  assert.equal(calls.at(-1).authorization, 'Bearer ' + key)
  const next = { base: base + '/new/', model: 'custom', pollSeconds: 2 }
  assert.deepEqual(await api('settings/test', next), { ok: true, endpoint: base + '/new', model: 'custom' })
  assert.equal(calls.at(-1).url, '/new/v1/models')
  assert.equal(calls.at(-1).authorization, undefined)
  assert.deepEqual(await api('settings'), initial)
  assert.equal((await api('settings/test', { base: base + '/echo', key })).ok, false)
  assert.equal((await api('settings/test', { base: base + '/redirect', key })).ok, false)
  assert.equal(
    calls.some((call) => call.url === '/destination'),
    false,
  )
  assert.equal((await api('settings', { ...next, key })).hasKey, true)
  assert.equal((await api('health')).model, 'custom')
  assert.equal(calls.at(-1).authorization, 'Bearer ' + key)
  assert.deepEqual(await api('settings/reset', {}), initial)
  const url = address + '/api/settings'
  assert.equal((await fetch(url, { headers: { origin: base } })).status, 403)
  assert.equal((await fetch(url, { method: 'POST' })).status, 403)
  const invalid = await fetch(url, {
    method: 'POST',
    headers: { 'x-canvas': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ key }) + '!',
  })
  assert.equal(invalid.status, 400)
  assert.equal((await invalid.text()).includes(key), false)
})

for (const model of ['', 'custom'])
  test('提交期间禁止切换，任务和表单使用当前连接，model=' + model, async (t) => {
    const { api, base, key, calls, forms } = await fixture(t)
    const { graph, assets } = await api('state')
    for (const asset of assets) assert.equal(asset.size, statSync(join('public/samples', asset.name)).size)
    await api('settings', { base, model })
    const job = await api('jobs', {
      id: 'run',
      projectId: graph.id,
      revision: graph.revision,
      nodeId: graph.nodes.find((node) => node.data.kind === 'generate').id,
    })
    assert.equal(job.endpoint, base)
    await api('settings', { base: base + '/other' }, 409)
    await api('settings/reset', {}, 409)
    const until = Date.now() + 8000
    while (Date.now() < until && !calls.some((c) => c.url.endsWith('/videos/task'))) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.equal(calls.at(-1).url, '/v1/videos/task')
    assert.ok(calls.every(({ authorization }) => authorization === 'Bearer ' + key))
    assert.equal(forms[0].get('model'), model || null)
    assert.equal((await api('state')).runs[0].model, model || undefined)
  })

test('开发服务拒绝直接读取私有文件和自定义数据目录', async (t) => {
  const { privateFiles, address, marker } = await fixture(t, true)
  for (const path of privateFiles) {
    const response = await fetch(address + '/' + path)
    assert.equal(response.status, 403, path)
    assert.equal((await response.text()).includes(marker), false)
  }
})
