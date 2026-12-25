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
import { planQueue } from '../shared/queue.mjs'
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
    '.image-settings.json',
    'image-jobs/record.json',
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
    if (req.url === '/v1/images/generations') {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      calls.at(-1).body = JSON.parse(Buffer.concat(chunks).toString())
      return res.end(
        JSON.stringify({ data: [{ b64_json: readFileSync('public/samples/boat.png', 'base64') }] }),
      )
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
  const { connection, ...settings } = initial
  assert.equal(connection.id, 'default')
  assert.ok(connection.revision)
  assert.deepEqual(settings, { base, model: '', pollSeconds: 5, hasKey: true })
  assert.deepEqual(await api('health'), {
    ok: true,
    endpoint: base,
    model: 'default',
    models: ['demo/default'],
    connection,
  })
  assert.equal(calls.at(-1).authorization, 'Bearer ' + key)
  const next = { base: base + '/new/', model: 'custom', pollSeconds: 2 }
  assert.deepEqual(await api('settings/test', next), {
    ok: true,
    endpoint: base + '/new',
    model: 'custom',
    models: ['demo/default'],
    modelListed: false,
  })
  assert.equal((await api('settings/test', { ...next, model: 'demo/default' })).modelListed, true)
  assert.equal((await api('settings/test', { ...next, model: 'default' })).modelListed, false)
  assert.equal(calls.filter((c) => c.url.includes('/videos')).length, 0)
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
  assert.deepEqual(await api('settings/reset', {}), settings)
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
      connection: (await api('settings')).connection,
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

test('旧版配置无需迁移即可使用，命名连接独立保存，恢复启动配置保留列表', (t) => {
  const root = temporary()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, '.h3-settings.json')
  const key = randomUUID(),
    env = { H3_BASE: defaultBase, H3_API_KEY: randomUUID() }
  const legacy = { base: defaultBase + '/old', model: 'legacy', pollSeconds: 11, key }
  writeFileSync(file, JSON.stringify(legacy))
  const settings = createSettings(root, env)
  assert.equal(settings.config().key, key)
  const other = settings.saveProfile({
    id: 'new',
    name: '  测试服务  ',
    base: defaultBase + '/test',
    model: 'tester',
    pollSeconds: 2,
    key: randomUUID(),
  })
  assert.equal(other.items.length, 2)
  assert.equal(other.items[1].name, '测试服务')
  assert.equal(other.items[1].hasKey, true)
  assert.ok(other.items.every((p) => !Object.hasOwn(p, 'key')))
  const fileText = readFileSync(file, 'utf8')
  assert.ok(!fileText.includes(env.H3_API_KEY))
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
  const restart = createSettings(root, env)
  assert.equal(restart.get().model, 'tester')
  assert.equal(restart.config().interval, 2000)
  restart.activate({ id: 'default' })
  assert.equal(restart.config().key, key)
  assert.equal(restart.get().model, 'legacy')
  restart.activate({ id: other.activeId })
  restart.reset()
  assert.equal(restart.config().key, env.H3_API_KEY)
  assert.equal(restart.profiles().items.length, 2)
  assert.equal(restart.profiles().activeId, 'default')
  assert.ok(!readFileSync(file, 'utf8').includes(key))
  assert.equal(restart.remove({ id: other.activeId }).items.length, 1)
  assert.equal(createSettings(root, env).profiles().items.length, 1)
})
test('启动连接可原地改名和授权，保持环境参数动态读取及旧版另存语义', (t) => {
  const root = temporary()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, '.h3-settings.json')
  const env = {
    FRAMEISLET_MODE: 'team',
    FRAMEISLET_LTX_URL: '',
    H3_BASE: defaultBase,
    H3_MODEL: 'old',
    H3_POLL_SECONDS: '9',
    H3_API_KEY: randomUUID(),
  }
  let settings = createSettings(root, env)
  const edit = { id: 'default', editDefault: true, activate: false }
  const { revision } = settings.profiles()
  const list = settings.saveProfile({
    ...edit,
    revision,
    name: ' Render A ',
    base: defaultBase + '/',
    model: 'old',
    pollSeconds: 9,
    capabilities: null,
    clearKey: false,
    external: false,
    teamVisible: false,
  })
  assert.equal(list.items.length, 1)
  assert.equal(list.items[0].name, 'Render A')
  assert.equal(list.items[0].teamVisible, false)
  assert.equal(settings.connection().name, 'Render A')
  assert.equal(settings.forWorkspace('', false).view.connection.id, 'default')
  assert.equal(settings.config().key, env.H3_API_KEY)
  const saved = readFileSync(file, 'utf8')
  assert.equal(JSON.parse(saved).manual, undefined)
  assert.ok(!saved.includes(env.H3_API_KEY))
  assert.throws(() => settings.saveProfile({ ...edit, revision, name: 'stale' }), { status: 409 })
  for (const name of ['本机配置', '启动默认', 'a\nb', null])
    assert.throws(() => settings.saveProfile({ ...edit, name }), { status: 400 })
  assert.throws(() => settings.saveProfile({ ...edit, editDefault: 'true' }), { status: 400 })
  assert.throws(() => settings.saveProfile({ ...edit, teamVisible: 'true' }), { status: 400 })
  assert.throws(() => settings.saveProfile({ name: 'render a', base: defaultBase }), { status: 400 })
  const next = {
    ...env,
    H3_BASE: defaultBase + '/next',
    H3_MODEL: 'new',
    H3_POLL_SECONDS: '7',
    H3_API_KEY: randomUUID(),
  }
  settings = createSettings(root, next)
  assert.equal(settings.config().base, next.H3_BASE)
  assert.equal(settings.config().key, next.H3_API_KEY)
  assert.equal(settings.config().model, 'new')
  assert.equal(settings.config().interval, 7000)
  assert.equal(settings.connection().name, 'Render A')
  assert.equal(settings.profiles().items[0].teamVisible, false)
  const copy = settings.saveProfile({ id: 'default', name: 'Render B', base: next.H3_BASE })
  assert.equal(copy.items.length, 2)
  assert.notEqual(copy.activeId, 'default')
  assert.equal(settings.config().key, next.H3_API_KEY)
  assert.throws(() => settings.saveProfile({ ...edit, name: 'render b' }), { status: 400 })
  assert.throws(() => settings.saveProfile({ ...edit, id: copy.activeId, name: 'third' }), { status: 400 })
  assert.throws(() => settings.saveProfile({ id: copy.activeId, name: 'render a', base: next.H3_BASE }), {
    status: 400,
  })
  assert.equal(settings.forWorkspace('default', false).view.videoChoices.unavailable, true)
  const renamed = settings.saveProfile({ ...edit, name: '', teamVisible: true })
  assert.equal(renamed.activeId, copy.activeId)
  assert.equal(renamed.items[0].name, '启动默认')
  assert.equal(settings.forWorkspace('default', false).view.connection.id, 'default')
  assert.ok(!readFileSync(file, 'utf8').includes(next.H3_API_KEY))
})

test('服务根地址和配置共同决定凭据，使用相同网关的连接也独立，环境密钥不落盘', (t) => {
  const root = temporary()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const env = { H3_BASE: defaultBase, H3_API_KEY: randomUUID() }
  const settings = createSettings(root, env)
  const file = join(root, '.h3-settings.json')
  const source = settings.saveProfile({ id: 'default', name: '环境连接', base: defaultBase })
  assert.equal(settings.config().key, env.H3_API_KEY)
  const noKey = settings.saveProfile({ name: '其他账号', base: defaultBase })
  assert.equal(settings.config().key, '')
  assert.equal(settings.config({ profileId: source.activeId }).key, env.H3_API_KEY)
  assert.equal(settings.config({ profileId: source.activeId, clearKey: true }).key, '')
  const own = randomUUID()
  const saved = settings.saveProfile({ id: noKey.activeId, base: defaultBase, key: own, name: '网关服务' })
  assert.equal(saved.activeId, noKey.activeId)
  assert.equal(settings.config().key, own)
  assert.equal(settings.config({ profileId: 'new', base: defaultBase }).key, '')
  assert.equal(settings.config({ profileId: saved.activeId, base: defaultBase + '/v2' }).key, '')
  assert.equal(settings.config({ profileId: saved.activeId, base: defaultBase + '/' }).key, own)
  settings.save({ base: defaultBase, model: 'legacy' })
  assert.equal(settings.profiles().activeId, saved.activeId)
  assert.equal(settings.config().key, own)
  settings.saveProfile({ id: saved.activeId, name: '新地址', base: defaultBase + '/v2' })
  assert.equal(settings.config().key, '')
  settings.saveProfile({ id: saved.activeId, name: '新地址', base: defaultBase })
  assert.equal(settings.config().key, '')
  assert.ok(!readFileSync(file, 'utf8').includes(env.H3_API_KEY))
  settings.activate({ id: source.activeId })
  assert.equal(createSettings(root, { ...env, H3_BASE: defaultBase + '/v3' }).config().key, '')
  assert.equal(createSettings(root, env).config().key, env.H3_API_KEY)
})
test('连接名称唯一，拒绝旧窗口更新和误删默认配置', (t) => {
  const root = temporary()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const settings = createSettings(root, {})
  const revision = settings.profiles().revision
  const input = { name: 'GPU A', base: defaultBase }
  const current = settings.saveProfile({ ...input, revision })
  const id = current.activeId
  for (const name of [' ', 'GPU a', '本机配置', '启动默认', 'a\nb', 'x'.repeat(41)])
    assert.throws(() => settings.saveProfile({ ...input, name }), { status: 400 })
  for (const action of [settings.saveProfile, settings.activate, settings.remove, settings.reset])
    assert.throws(() => action({ id, ...input, revision }), { status: 409 })
  assert.throws(() => settings.remove({ id: 'default' }), { status: 400 })
  assert.throws(() => settings.remove({ id: 'nonexistent' }), { status: 404 })
  assert.throws(() => settings.activate({ id: 'new' }), { status: 404 })
  assert.deepEqual(settings.profiles(), current)
  const removed = settings.remove({ id, revision: current.revision })
  assert.equal(removed.activeId, 'default')
  assert.equal(removed.items.length, 1)
  assert.throws(() => settings.config({ profileId: id }), { status: 404 })
})
test('HTTP 命名连接测试不切换，切换与移除更新实际客户端，密钥不出现在响应中', async (t) => {
  const { api, base, key: envKey, calls } = await fixture(t)
  const key = randomUUID()
  const checked = async (...args) => {
    const body = await api(...args)
    assert.ok(!JSON.stringify(body).includes(key))
    return body
  }
  const start = await checked('settings/profiles')
  const named = await checked('settings/profiles/save', {
    id: 'new',
    revision: start.revision,
    name: '测试连接',
    base: base + '/other',
    key,
    model: 'second',
  })
  const id = named.activeId
  assert.equal((await checked('health')).endpoint, base + '/other')
  assert.equal(calls.at(-1).authorization, 'Bearer ' + key)
  await checked('settings/profiles/activate', { id: 'default' })
  assert.equal((await checked('health')).endpoint, base)
  assert.equal(calls.at(-1).authorization, 'Bearer ' + envKey)
  assert.equal((await checked('settings/test', { profileId: id })).model, 'second')
  assert.equal(calls.at(-1).authorization, 'Bearer ' + key)
  assert.equal((await checked('settings')).base, base)
  await checked('settings/test', { profileId: id, base: base + '/third' })
  assert.equal(calls.at(-1).authorization, undefined)
  assert.equal((await checked('settings/test', { profileId: id, base: base + '/echo', key })).ok, false)
  assert.ok(calls.every((c) => !c.url.includes('/videos')))
  await checked('settings/profiles/activate', { id })
  await checked('settings/profiles/remove', { id })
  assert.equal((await checked('health')).endpoint, base)
  assert.equal(calls.at(-1).authorization, 'Bearer ' + envKey)
  await checked('settings/profiles/activate', { id }, 404)
})
test('任务提交后禁止增删切换命名连接，仍允许只读检查', async (t) => {
  const { api, base, forms } = await fixture(t)
  const saved = await api('settings/profiles/save', { name: '当前配置', base })
  const { graph } = await api('state')
  await api('jobs', {
    connection: (await api('state')).connection,
    id: 'test_busy',
    projectId: graph.id,
    revision: graph.revision,
    nodeId: graph.nodes.find((n) => n.data.kind === 'generate').id,
  })
  await api('settings/profiles/save', { name: '新配置', base }, 409)
  await api('settings/profiles/activate', { id: 'default' }, 409)
  await api('settings/profiles/remove', { id: saved.activeId }, 409)
  assert.deepEqual(await api('settings/profiles'), saved)
  // Wait for the local test server to finish reading the multipart upload before closing it.
  for (let i = 0; i < 200 && !forms.length; i++) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(forms.length, 1)
})

test('连接发生变化后，拒绝其他窗口按旧连接提交的单镜、队列、试片和恢复请求', async (t) => {
  const { api, base, forms } = await fixture(t)
  const { graph, assets, connection } = await api('state')
  const nodeId = graph.nodes.find((n) => n.data.kind === 'generate').id
  const common = { id: 'old', projectId: graph.id, revision: graph.revision }
  const single = { ...common, nodeId }
  const plan = planQueue(graph, [nodeId], assets, [])
  const queue = { ...common, items: plan, endpoint: base, model: '' }
  const noSubmit = async (stamp) => {
    await api('jobs', { ...single, connection: stamp }, 409)
    await api('queue', { ...queue, connection: stamp }, 409)
    await api('queue', { ...queue, connection: stamp, variants: { seeds: [1, 2], parallel: 1 } }, 409)
    await api('resume', { ...single, connection: stamp }, 409)
    assert.equal((await api('state')).runs.length, 0)
    assert.equal((await api('state')).queue, null)
    assert.equal(forms.length, 0)
  }
  await noSubmit(undefined)
  await api('settings/profiles/save', { name: '另一账号', base, key: randomUUID() })
  const current = (await api('health')).connection
  assert.notEqual(current.id, connection.id)
  assert.notEqual(current.revision, connection.revision)
  await noSubmit(connection)
  await noSubmit({ ...current, id: connection.id })
  await api('settings', { base, key: randomUUID() })
  await noSubmit(current)
  const next = (await api('settings')).connection
  assert.equal(next.id, current.id)
  assert.notEqual(next.revision, current.revision)
  await api('settings', { base: base + '/other' })
  await noSubmit(next)
  const active = (await api('settings')).connection
  const job = await api('jobs', { ...single, connection: active })
  assert.equal(job.endpoint, base + '/other')
  assert.equal(job.profileId, active.id)
})

test('待处理任务保护原命名连接，允许切换、清密钥和恢复后移除', (t) => {
  const root = temporary()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const jobs = []
  const settings = createSettings(root, {}, () => jobs)
  const { activeId: id } = settings.saveProfile({ base: defaultBase, name: 'studio', key: randomUUID() })
  for (const status of ['uncertain', 'download_failed', 'paused']) {
    jobs.push({ id: 'job-' + status, videoId: 'v-' + status, status, projectId: 'board', profileId: id })
  }
  const profiles = settings.activate({ id: 'default' })
  assert.equal(profiles.items.find((p) => p.id === id).recoveries.length, 3)
  assert.equal(profiles.items[0].recoveries, undefined)
  assert.throws(() => settings.remove({ id }), { status: 409 })
  assert.equal(settings.profiles().revision, profiles.revision)
  settings.saveProfile({ id, name: 'studio', base: defaultBase, clearKey: true })
  assert.equal(settings.get().hasKey, false)
  assert.throws(() => settings.remove({ id }), { status: 409 })
  for (const job of jobs) job.status = 'completed'
  assert.equal(settings.remove({ id }).items.length, 1)
})

test('视频运行中可单独保存和使用图像连接，重放请求返回原本机素材', async (t) => {
  const { api, base, calls } = await fixture(t)
  const { connection, graph, imageSettings } = await api('state')
  const nodeId = graph.nodes.find((n) => n.data.kind === 'generate').id
  const run = await api('jobs', {
    id: 'activeVideo',
    connection,
    nodeId,
    projectId: graph.id,
    revision: graph.revision,
  })
  assert.equal(run.id, 'activeVideo')
  assert.equal(imageSettings.enabled, false)
  assert.deepEqual(await api('settings/image'), imageSettings)
  const key = randomUUID()
  const options = {
    enabled: true,
    model: 'test-image',
    base: base + '/v1',
    revision: imageSettings.revision,
    key,
  }
  const saved = await api('settings/image', options)
  assert.equal(saved.hasKey, true)
  assert.equal(JSON.stringify(saved).includes(key), false)
  assert.equal((await api('settings')).connection.revision, connection.revision)
  const payload = { id: 'preview', revision: saved.revision, size: '1024x1024', prompt: '小船' }
  await api('images', { ...payload, revision: imageSettings.revision }, 409)
  const result = await api('images', payload)
  assert.equal(result.asset.kind, 'image')
  assert.equal(result.asset.mime, 'image/png')
  assert.equal(result.asset.generated, false)
  assert.equal(result.asset.url.startsWith('/media/'), true)
  assert.deepEqual((await api('images/' + payload.id)).asset, result.asset)
  assert.deepEqual(await api('images', payload), result)
  const matching = calls.filter((call) => call.url === '/v1/images/generations')
  assert.equal(matching.length, 1)
  assert.equal(matching[0].authorization, 'Bearer ' + key)
  assert.deepEqual(matching[0].body, {
    model: options.model,
    prompt: payload.prompt,
    size: payload.size,
    n: 1,
  })
  assert.equal((await api('state')).busy, run.id)
  await api('settings/image', options, 409)
})
