import assert from 'node:assert/strict'
import test from 'node:test'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { createSettings, defaultBase } from '../server/settings.mjs'
import { providerFor, providerIds } from '../shared/providers.mjs'
import { planQueue } from '../shared/queue.mjs'
import { mockH3 } from './mock.mjs'

async function fixture(t, team = true) {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-choice-'))
  const local = await mockH3()
  const cloud = await mockH3()
  const password = randomUUID() + 'J8'
  const apiKeys = [randomUUID(), randomUUID(), randomUUID()]
  let child, origin
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    const ended = once(child, 'exit')
    child.kill()
    await ended
  }
  t.after(async () => {
    await stop()
    local.close()
    cloud.close()
    rmSync(root, { recursive: true, force: true })
  })
  async function restart() {
    await stop()
    child = spawn(process.execPath, ['server/index.mjs'], {
      env: {
        PATH: process.env.PATH,
        HOME: root,
        PORT: '0',
        H3_DATA: root,
        FRAMEISLET_MODE: team ? 'team' : 'personal',
        FRAMEISLET_ADMIN_PASSWORD: password,
        H3_BASE: local.base,
        H3_API_KEY: apiKeys[0],
        H3_POLL_SECONDS: '1',
      },
    })
    let log = ''
    child.stderr.on('data', (s) => (log += s))
    const line = await new Promise((ok, no) => {
      child.stdout.once('data', (s) => ok(String(s)))
      child.once('exit', () => no(Error(log)))
    })
    origin = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    assert.ok(origin)
  }
  async function signIn(username = 'admin') {
    const auth = {}
    async function api(path, body, status = 200, share = '') {
      const r = await fetch(origin + '/api/' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Canvas': '1',
          Origin: origin,
          ...auth,
          ...(share ? { 'X-FrameIslet-Share': share } : {}),
        },
        body: JSON.stringify(body),
      })
      const text = await r.text()
      assert.ok(
        apiKeys.every((key) => !text.includes(key)),
        'API returned a private key',
      )
      assert.equal(r.status, status, path + ' ' + text.slice(0, 120))
      const data = JSON.parse(text)
      if (r.headers.has('set-cookie')) {
        auth.cookie = r.headers.get('set-cookie').split(';')[0]
        auth['X-FrameIslet-Scope'] = data.scope
      }
      return data
    }
    const user = team && (await api('team/login', { username, password })).user
    return { api, user }
  }
  await restart()
  const admin = await signIn()
  async function member(username, role = 'member') {
    await admin.api('team/users', { username, password, role })
    return signIn(username)
  }
  const save = (patch = {}) =>
    admin.api('settings/profiles/save', {
      name: 'Studio',
      base: cloud.base,
      model: 'render-v2',
      key: apiKeys[1],
      pollSeconds: 1,
      teamVisible: true,
      activate: false,
      ...patch,
    })
  return { root, admin, member, signIn, restart, save, local, cloud, apiKeys }
}

function choose(client, state, id, status) {
  return client.api('video-choice', { id, revision: state.connection.revision }, status)
}
function request(state) {
  const { graph, connection } = state
  return {
    id: randomUUID(),
    connection,
    projectId: graph.id,
    revision: graph.revision,
    nodeId: graph.nodes.find((node) => node.data.kind === 'generate').id,
  }
}
async function until(ready) {
  const timeout = Date.now() + 20000
  while (!(await ready())) {
    assert.ok(Date.now() < timeout, 'timed out waiting for mock render')
    await pause(60)
  }
}

test('旧连接默认仅管理员可选，全局默认始终可用，保存时保留显式团队权限', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-oldprofiles-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const id = randomUUID()
  const old = { id, base: defaultBase, name: 'Existing', key: randomUUID() }
  writeFileSync(
    join(root, '.h3-settings.json'),
    JSON.stringify({ version: 2, activeId: 'default', entries: [old] }),
  )
  const s = createSettings(root, {})
  const choices = () => s.forWorkspace('', false).view.videoChoices.items.map((i) => i.id)
  assert.equal(s.profiles().items[1].teamVisible, false)
  assert.deepEqual(choices(), ['default'])
  s.activate({ id })
  assert.deepEqual(choices(), [id])
  s.reset()
  assert.throws(() => s.saveProfile({ ...old, teamVisible: 'true' }), { status: 400 })
  assert.throws(() => s.saveProfile({ ...old, activate: 1 }), { status: 400 })
  assert.throws(() => s.saveProfile({ ...old, external: 'false' }), { status: 400 })
  s.saveProfile({ ...old, teamVisible: true, activate: false })
  s.saveProfile({ ...old, activate: false })
  assert.deepEqual(choices(), ['default', id])
  assert.equal(createSettings(root, {}).profiles().items[1].teamVisible, true)
  s.save({ base: defaultBase, external: true })
  assert.equal(createSettings(root, {}).connection().external, true)
  s.save({ base: defaultBase, external: false })
  assert.ok(!createSettings(root, {}).connection().external)
})

test('内置云模型保留本连接密钥，禁止跨地址或协议传递，恢复时重新校验', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-cloudprofiles-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const s = createSettings(root, {})
  for (const protocol of providerIds) {
    const { base, model } = providerFor(protocol)
    const key = randomUUID()
    const profile = { name: protocol, protocol, base, model, activate: false, teamVisible: true }
    const list = s.saveProfile({ ...profile, key, external: false })
    assert.ok(!JSON.stringify(list).includes(key))
    assert.equal(list.items.at(-1).external, true)
    const id = list.items.at(-1).id
    assert.equal(s.forWorkspace(id, false).config.key, key)
    s.saveProfile({ ...profile, id, key: '' })
    assert.equal(s.config({ profileId: id }).key, key)
    assert.throws(() => s.config({ profileId: id, base: 'https://other.example.org', key }), { status: 400 })
    assert.throws(() => s.saveProfile({ ...profile, id, base: base + '/other', key }), { status: 400 })
    assert.equal(s.config({ profileId: id, protocol: 'h3' }).key, '')
    const restarted = createSettings(root, {})
    assert.equal(restarted.forWorkspace(id, false).config.key, key)
    assert.equal(restarted.forWorkspace(id, false).view.connection.external, true)
    assert.ok(!JSON.stringify(restarted.forWorkspace(id, false).view).includes(key))
  }
  const file = join(root, '.h3-settings.json')
  const altered = JSON.parse(readFileSync(file))
  altered.entries[0].base = 'https://other.example.org'
  writeFileSync(file, JSON.stringify(altered))
  assert.throws(() => createSettings(root, {}), { status: 400 })
})

test('外部服务标记来自管理员，更新使旧窗口失效，队列重启后仍保留提醒', async (t) => {
  const { member, save, restart, cloud, signIn } = await fixture(t)
  const id = (await save()).items[1].id
  const editor = await member('editor')
  await choose(editor, await editor.api('state'), id)
  const old = await editor.api('state')
  assert.ok(!old.connection.external)
  assert.equal((await save({ id, external: true })).items[1].external, true)
  await editor.api('jobs', request(old), 409)
  assert.equal(cloud.state.posts, 0)
  // An older client editing the same profile should not disable the warning.
  assert.equal((await save({ id })).items[1].external, true)
  const scene = await editor.api('state')
  const { connection, graph, assets, runs } = scene
  assert.equal(connection.external, true)
  assert.equal((await editor.api('settings')).external, true)
  assert.equal(scene.videoChoices.items.find((item) => item.id === id).external, true)
  cloud.state.mode = 'waiting'
  const req = request(scene)
  const queue = await editor.api('queue', {
    ...req,
    external: false,
    endpoint: connection.base,
    model: connection.model,
    items: planQueue(graph, [req.nodeId], assets, runs),
  })
  assert.equal(queue.external, true)
  await until(() => cloud.state.polls > 0)
  await restart()
  const resumed = await signIn('editor')
  const state = await resumed.api('state')
  assert.equal(state.connection.external, true)
  assert.equal(state.queue.external, true)
  assert.equal(cloud.state.posts, 1)
})

test('按账号独立选模型，管理接口、私有连接、过期窗口和共享画布不能越权提交', async (t) => {
  const { admin, member, save, cloud, local, apiKeys } = await fixture(t)
  const alice = await member('alice')
  const bob = await member('bob')
  const profile = (await save()).items[1]
  const hidden = (
    await save({
      name: 'Private',
      key: apiKeys[2],
      model: 'unlisted',
      teamVisible: false,
    })
  ).items[2]
  const first = await alice.api('state')
  assert.deepEqual(
    first.videoChoices.items.map((p) => p.id),
    ['default', profile.id],
  )
  assert.equal(first.videoChoices.selectedId, '')
  assert.ok(!JSON.stringify(first).includes('unlisted'))
  assert.equal((await admin.api('state')).videoChoices.items.length, 3)
  await alice.api('settings/profiles', undefined, 403)
  await alice.api('settings/profiles/save', { name: 'My own', base: local.base }, 403)
  await choose(alice, first, hidden.id, 403)
  await alice.api(
    'video-choice',
    { id: profile.id, revision: first.connection.revision, base: cloud.base },
    400,
  )
  await alice.api('video-choice', { id: profile.id }, 409)
  const selected = await choose(alice, first, profile.id)
  assert.equal(selected.connection.id, profile.id)
  assert.equal(selected.videoChoices.selectedId, profile.id)
  assert.deepEqual(await alice.api('video-choice'), selected)
  assert.equal((await alice.api('health')).endpoint, cloud.base)
  assert.equal((await alice.api('settings')).model, profile.model)
  assert.equal((await bob.api('health')).endpoint, local.base)
  assert.equal((await admin.api('settings')).connection.id, 'default')
  await choose(alice, first, '', 409)
  const reset = await choose(alice, selected, '')
  assert.notEqual(reset.connection.revision, first.connection.revision)
  const stale = request(first)
  await alice.api('jobs', stale, 409)
  await alice.api('queue', { ...stale, items: [{ nodeId: stale.nodeId }] }, 409)
  await alice.api('resume', stale, 409)
  const grant = (
    await bob.api('team/shares', {
      projectId: (await bob.api('state')).graph.id,
      memberId: alice.user.id,
      permission: 'edit',
    })
  ).outgoing[0]
  await alice.api('video-choice', { id: profile.id, revision: reset.connection.revision }, 403, grant.id)
  assert.equal(local.state.posts + cloud.state.posts, 0)
})

test('本人在途任务锁定接收方，其他成员可独立切换，重启仅追查原服务且不重发', async (t) => {
  const { root, member, signIn, restart, save, local, cloud } = await fixture(t)
  const id = (await save()).items[1].id
  const alice = await member('alice')
  const bob = await member('bob')
  await choose(alice, await alice.api('state'), id)
  const choice = join(root, 'team', 'workspaces', alice.user.id, '.frameislet-video-choice.json')
  assert.deepEqual(JSON.parse(readFileSync(choice)), { selectedId: id })
  if (process.platform !== 'win32') assert.equal(statSync(choice).mode & 0o777, 0o600)
  cloud.state.mode = 'waiting'
  const scene = await alice.api('state')
  const task = await alice.api('jobs', request(scene))
  assert.equal(task.profileId, id)
  await until(() => cloud.state.polls > 0)
  await choose(alice, scene, '', 409)
  const other = await choose(bob, await bob.api('state'), id)
  await choose(bob, other, '')
  assert.equal((await alice.api('state')).connection.revision, scene.connection.revision)
  cloud.state.mode = 'normal'
  await restart()
  const resumed = await signIn('alice')
  assert.equal((await resumed.api('state')).connection.id, id)
  await until(async () => (await resumed.api('state')).runs[0]?.status === 'completed')
  assert.equal(cloud.state.posts, 1)
  assert.equal(local.state.posts + local.state.polls, 0)
  assert.equal((await (await signIn('bob')).api('state')).connection.id, 'default')
})

test('撤回、删除或降级时明确要求重新选择，不能直接改投默认连接', async (t) => {
  const { admin, member, save, local, cloud, signIn } = await fixture(t)
  const a = await member('alice', 'admin')
  const id = (await save()).items[1].id
  await choose(a, await a.api('state'), id)
  await save({ id, teamVisible: false })
  assert.equal((await a.api('settings')).connection.id, id)
  await admin.api('team/users' + '/' + a.user.id, { role: 'member' })
  await a.api('video-choice', undefined, 401)
  const user = await signIn('alice')
  const revoked = await user.api('state')
  assert.equal(revoked.videoChoices.unavailable, true)
  assert.equal(revoked.videoChoices.selectedId, id)
  assert.equal((await user.api('health')).ok, false)
  await user.api('jobs', request(revoked), 409)
  await user.api('queue', {}, 409)
  await user.api('resume', {}, 409)
  await choose(user, revoked, id, 403)
  await choose(user, revoked, '')
  await save({ id })
  await choose(user, await user.api('state'), id)
  await save({ id, teamVisible: false })
  assert.equal((await user.api('state')).videoChoices.unavailable, true)
  await admin.api('settings/profiles/remove', { id })
  const gone = await user.api('state')
  assert.equal(gone.videoChoices.unavailable, true)
  await user.api('jobs', request(gone), 409)
  const back = await choose(user, gone, '')
  assert.equal(back.connection.id, 'default')
  assert.equal(local.state.posts + cloud.state.posts, 0)
})

test('管理员降级时停止尚在排队的私有连接任务，释放名额后不重发', async (t) => {
  const { admin, member, save, signIn, local, cloud } = await fixture(t)
  const second = await member('second', 'admin')
  const id = (await save({ teamVisible: false })).items[1].id
  await choose(second, await second.api('state'), id)
  local.state.mode = 'waiting'
  await admin.api('jobs', request(await admin.api('state')))
  await until(() => local.state.polls > 0)
  await second.api('jobs', request(await second.api('state')))
  assert.equal((await admin.api('team/usage')).waiting, 1)
  await admin.api(['team', 'users', second.user.id].join('/'), { role: 'member' })
  assert.equal((await admin.api('team/usage')).waiting, 0)
  local.state.mode = 'normal'
  await until(async () => (await admin.api('state')).runs[0].status === 'completed')
  const user = await signIn('second')
  const revoked = await user.api('state')
  assert.equal(revoked.runs[0].teamCancelled, true)
  assert.equal(revoked.videoChoices.unavailable, true)
  assert.equal(cloud.state.posts, 0)
  assert.equal(local.state.posts, 1)
  await choose(user, revoked, '')
})

test('损坏的本地选择必须经本人重新确认，避免回退后误发', async (t) => {
  const { root, admin, restart, local } = await fixture(t, false)
  const original = await admin.api('state')
  const { graph, assets, runs, connection } = original
  const { id, projectId, nodeId } = request(original)
  const queue = {
    id,
    projectId,
    status: 'running',
    profileId: connection.id,
    endpoint: connection.base,
    model: connection.model,
    items: planQueue(graph, [nodeId], assets, runs).map((item) => ({ ...item, status: 'waiting' })),
  }
  writeFileSync(join(root, 'queues', id + '.json'), JSON.stringify(queue))
  writeFileSync(join(root, '.frameislet-video-choice.json'), '{')
  await restart()
  const state = await admin.api('state')
  assert.equal(state.videoChoices.unavailable, true)
  assert.equal(state.queue.status, 'paused')
  assert.match(state.queue.error, /重新选择/)
  await admin.api('queue/control', { id, action: 'stop' })
  await admin.api('jobs', request(state), 409)
  assert.equal(local.state.posts, 0)
  const restored = await choose(admin, state, '')
  assert.equal(restored.videoChoices.selectedId, '')
  assert.ok(!restored.videoChoices.unavailable)
  await restart()
  assert.equal((await admin.api('video-choice')).videoChoices.selectedId, '')
})

test('个人模式也可选私有模型，仅保存保留当前选择，设为默认及重置会恢复跟随', async (t) => {
  const { admin, save, restart } = await fixture(t, false)
  const id = (await save({ teamVisible: false })).items[1].id
  await choose(admin, await admin.api('state'), id)
  const alt = (await save({ name: 'Alternative', teamVisible: false })).items[2].id
  assert.equal((await admin.api('state')).connection.id, id)
  await restart()
  assert.equal((await admin.api('video-choice')).connection.id, id)
  await admin.api('settings/profiles/activate', { id: alt })
  const active = await admin.api('state')
  assert.equal(active.connection.id, alt)
  assert.equal(active.videoChoices.selectedId, '')
  await choose(admin, active, id)
  await admin.api('settings/reset', {})
  assert.equal((await admin.api('video-choice')).videoChoices.selectedId, '')
})
