import test from 'node:test'
import assert from 'node:assert/strict'
import { request as httpRequest } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { mockH3 } from './mock.mjs'
import { node, template } from '../shared/graph.mjs'

const password = () => randomUUID() + 'J8'
async function app(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'frameislet-teams-'))
  const provider = await mockH3()
  const initial = password()
  let child, url
  async function close() {
    if (child && child.exitCode === null && child.signalCode === null) {
      const done = once(child, 'exit')
      child.kill()
      await done
    }
  }
  async function start() {
    await close()
    child = spawn(process.execPath, ['server/index.mjs'], {
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        PORT: '0',
        H3_DATA: dir,
        FRAMEISLET_MODE: 'team',
        FRAMEISLET_ADMIN_PASSWORD: initial,
        H3_BASE: provider.base,
        H3_POLL_SECONDS: '1',
        ...extra,
      },
    })
    let log = ''
    child.stderr.on('data', (s) => (log += s))
    const line = await new Promise((ok, no) => {
      child.stdout.once('data', (s) => ok(String(s)))
      child.once('exit', () => no(Error(log)))
    })
    url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    assert.ok(url, log)
  }
  t.after(async () => {
    await close()
    provider.close()
    rmSync(dir, { recursive: true, force: true })
  })
  await start()
  function client() {
    const auth = {}
    async function request(path, body, status = 200, shareId, opts = {}) {
      const raw = Buffer.isBuffer(body)
      const headers = { ...auth, ...(shareId ? { 'X-FrameIslet-Share': shareId } : {}), ...opts }
      if (body !== undefined) {
        headers.Origin ??= url
        headers['X-Canvas'] = '1'
        headers['content-type'] = raw ? 'application/octet-stream' : 'application/json'
      }
      const response = await fetch(url + path, {
        headers,
        method: body === undefined ? 'GET' : 'POST',
        body: raw ? body : JSON.stringify(body),
      })
      if (response.status !== status)
        assert.fail(
          path +
            ' expected ' +
            status +
            ' got ' +
            response.status +
            ' ' +
            (await response.text()).slice(0, 150),
        )
      return response
    }
    const api = async (path, ...args) => {
      const r = await request('/api/' + path, ...args)
      const result = await r.json()
      if (r.ok && r.headers.has('set-cookie')) {
        auth.cookie = r.headers.get('set-cookie').split(';')[0]
        auth['X-FrameIslet-Scope'] = result.scope
      }
      return result
    }
    async function login(username = 'admin', secret = initial) {
      const { user } = await api('team/login', { username, password: secret })
      return user
    }
    return { login, api, request }
  }
  const admin = client()
  if (!extra.FRAMEISLET_ORIGINS) await admin.login()
  async function member(username) {
    const secret = password()
    const u = client()
    await admin.api('team/users', { username, password: secret })
    u.user = await u.login(username, secret)
    u.relogin = () => u.login(username, secret)
    return u
  }
  return { dir, admin, member, client, start, provider, url, initial }
}

test('团队模式要求登录、校验会话与来源，只有管理员能管理成员和共享模型连接', async (t) => {
  const { admin, member, client, dir, start } = await app(t)
  const guest = client()
  assert.equal((await guest.api('team/session')).user, null)
  await guest.api('state', undefined, 401)
  await guest.request('/media/anything', undefined, 401)
  await guest.request('/api/team/login', {}, 403, null, { Origin: 'https://other.example.org' })
  await admin.api('team/shares', {}, 401, null, { 'X-FrameIslet-Scope': 'old-session' })
  const a = await member('EditorA')
  assert.equal((await a.api('team/usage')).users.length, 1)
  assert.equal((await admin.api('team/usage')).users.length, 2)
  for (const route of [
    'settings',
    'settings/test',
    'settings/reset',
    'settings/image',
    'settings/profiles/activate',
    'settings/profiles/save',
    'settings/profiles/remove',
    'settings/adapters',
    'team/users',
  ]) {
    await a.api(route, {}, 403)
  }
  await a.api('settings/profiles', undefined, 403)
  const old = await a.api('settings')
  const key = password()
  await admin.api('settings', { base: old.base, model: 'test-model', pollSeconds: 2, key })
  const updated = await a.api('settings')
  assert.equal(updated.model, 'test-model')
  assert.equal(updated.hasKey, true)
  assert.ok(!JSON.stringify(updated).includes(key))
  assert.notEqual(updated.connection.revision, old.connection.revision)
  assert.equal(existsSync(join(dir, 'projects')), false)
  const project = (await a.api('state')).graph.id
  await admin.api('state?project=' + project, undefined, 404)
  const accountPath = 'team/users' + '/' + a.user.id
  await admin.api(accountPath, { disabled: true })
  await a.api('state', undefined, 401)
  await admin.api(accountPath, { disabled: false })
  await a.api('state', undefined, 401)
  await start()
  await admin.api('state', undefined, 401)
  await a.relogin()
  assert.equal((await a.api('state')).graph.id, project)
})

test('按人共享单个项目，素材只随授权提供。编辑不越出本工程，并发冲突和撤销后保护原数据', async (t) => {
  const { member, admin, start } = await app(t)
  const bob = await member('共享成员')
  const open = await admin.api('state')
  const graph = open.graph
  const give = async (permission) =>
    admin.api('team/shares', { memberId: bob.user.id, projectId: graph.id, permission })
  const source = await admin.api('assets?name=lake.wav', readFileSync('public/samples/lake.wav'))
  const privateFile = await admin.api('assets?name=secret.png', readFileSync('public/samples/boat.png'))
  const privateProject = await admin.api('projects', { graph: template(), revision: 0 })
  graph.nodes.push(node(randomUUID(), 0, 180, { kind: 'audio', assetId: source.id, title: '共享水声' }))
  const saved = await admin.api('projects', { graph, revision: graph.revision })
  await bob.request(source.url, undefined, 404)
  assert.equal((await admin.request(source.url)).headers.get('cache-control'), 'private, no-store')
  const view = (await give('view')).outgoing[0].id
  const state = await bob.api('state', undefined, 200, view)
  assert.equal(state.projects.length, 1)
  assert.equal(state.graph.id, graph.id)
  assert.ok(!state.assets.some((a) => a.id === privateFile.id))
  const media = state.assets.find((a) => a.id === source.id)
  assert.equal((await bob.request(media.url)).headers.get('cache-control'), 'no-store')
  await bob.request(media.url.replace(source.filename, privateFile.filename), undefined, 404)
  await bob.api('projects', { graph, revision: saved.revision }, 403, view)
  await bob.api('state?project=' + privateProject.id, undefined, 403, view)
  const edit = (await give('edit')).outgoing[0].id
  await bob.request(media.url, undefined, 403)
  await bob.api('state', undefined, 403, view)
  await bob.api('jobs', {}, 403, edit)
  await bob.api('templates', undefined, 403, edit)
  await bob.api('projects', { graph: privateProject, revision: 1 }, 403, edit)
  const altered = structuredClone(saved)
  altered.nodes.push(
    node(randomUUID(), 0, 400, { kind: 'image', assetId: privateFile.id, title: '无权限素材' }),
  )
  await bob.api('projects', { graph: altered, revision: saved.revision }, 403, edit)
  const uploaded = await bob.api('assets?name=canal.png', readFileSync('public/samples/canal.png'), 200, edit)
  saved.nodes.push(node(randomUUID(), 0, 500, { kind: 'image', assetId: uploaded.id, title: '补充图' }))
  const request = { graph: { ...saved, name: '共同编辑' }, revision: saved.revision }
  await bob.api('projects', request, 200, edit)
  await bob.api('projects', request, 409, edit)
  assert.equal((await admin.api('state?project=' + graph.id)).graph.name, '共同编辑')
  await start()
  await admin.login()
  await bob.relogin()
  assert.equal((await bob.api('team/shares')).incoming[0].id, edit)
  await bob.request(uploaded.url)
  await give('none')
  await bob.api('projects', request, 403, edit)
  await bob.request(uploaded.url, undefined, 403)
  assert.deepEqual((await bob.api('team/shares')).incoming, [])
})

test('两名用户用同一请求编号提交，单个 GPU 名额下依次完成，各自看到本人的任务，统计跟随重启', async (t) => {
  const { member, admin, provider, start } = await app(t)
  const user = await member('创作人')
  const key = randomUUID()
  async function render(u) {
    const { graph, connection } = await u.api('state')
    const body = {
      projectId: graph.id,
      revision: graph.revision,
      nodeId: graph.nodes.find((n) => n.data.kind === 'generate').id,
      id: key,
      connection,
    }
    await u.api('jobs', body)
    return () => u.api('jobs?project=' + graph.id)
  }
  async function until(predicate) {
    const end = Date.now() + 20000
    while (!(await predicate())) {
      if (Date.now() > end) assert.fail('等待队列超时')
      await sleep(80)
    }
  }
  provider.state.mode = 'waiting'
  const first = await render(admin)
  await until(() => provider.state.posts === 1)
  const second = await render(user)
  assert.equal((await second()).runs[0].teamPosition, 1)
  assert.equal(provider.state.posts, 1)
  assert.equal((await admin.api('team/usage')).waiting, 1)
  await admin.api('settings/reset', {}, 409)
  provider.state.mode = 'normal'
  await until(async () => (await second()).runs[0]?.status === 'completed')
  assert.equal((await first()).runs[0].status, 'completed')
  assert.equal(provider.state.posts, 2)
  assert.equal((await user.api('team/usage')).users.length, 1)
  await start()
  await admin.login()
  const stats = await admin.api('team/usage')
  assert.equal(stats.users.length, 2)
  assert.ok(stats.users.every((row) => row.completed === 1 && row.total === 1 && row.seconds >= 1))
  assert.equal(stats.active, 0)
  assert.equal(provider.state.posts, 2)
})

test('可信 HTTPS 来源可由反代访问，Host 和 Origin 必须一致，容器健康检查无需账号', async (t) => {
  const origin = 'https://frames.example.org:8443'
  const { url, initial } = await app(t, { FRAMEISLET_ORIGINS: origin })
  const login = (host, originHeader) =>
    new Promise((resolve, reject) => {
      const req = httpRequest(
        url + '/api/team/login',
        {
          method: 'POST',
          headers: {
            Host: host,
            'Content-Type': 'application/json',
            'X-Canvas': '1',
            ...(originHeader ? { Origin: originHeader } : {}),
          },
        },
        (response) => {
          response.resume()
          resolve(response)
        },
      )
      req.on('error', reject)
      req.end(JSON.stringify({ username: 'admin', password: initial }))
    })
  const host = new URL(origin).host
  assert.equal((await fetch(url + '/readyz')).status, 200)
  assert.equal((await fetch(url + '/api/team/session')).status, 403)
  assert.equal((await login(host)).statusCode, 403)
  assert.equal((await login('other.example.org', origin)).statusCode, 403)
  assert.equal((await login(host, 'https://other.example.org')).statusCode, 403)
  const ok = await login(host, origin)
  assert.equal(ok.statusCode, 200)
  assert.match(ok.headers['set-cookie'][0], /; Secure/)
})
test('停用排队中的成员后立即释放等待名额，重新启用不重发旧请求', async (t) => {
  const { admin, member, provider } = await app(t)
  const user = await member('在排队')
  provider.state.mode = 'waiting'
  for (const u of [admin, user]) {
    const { graph, connection } = await u.api('state')
    await u.api('jobs', {
      projectId: graph.id,
      revision: graph.revision,
      nodeId: graph.nodes.find((n) => n.data.kind === 'generate').id,
      id: randomUUID(),
      connection,
    })
  }
  const accountPath = 'team/users' + '/' + user.user.id
  assert.equal((await admin.api('team/usage')).waiting, 1)
  await admin.api(accountPath, { disabled: true })
  assert.equal((await admin.api('team/usage')).waiting, 0)
  await admin.api(accountPath, { disabled: false })
  await user.relogin()
  const state = await user.api('state')
  assert.equal(state.runs[0].status, 'failed')
  assert.ok(state.runs[0].teamCancelled)
  assert.equal((await user.api('team/usage')).users[0].total, 0)
})
