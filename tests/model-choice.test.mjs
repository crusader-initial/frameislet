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
import { edge, generator } from '../shared/graph.mjs'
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
        FRAMEISLET_LTX_URL: '',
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
    const { model } = providerFor(protocol)
    const base =
      protocol === 'happywan' ? 'https://ws-demo.cn-beijing.maas.aliyuncs.com' : providerFor(protocol).base
    const key = randomUUID()
    const profile = {
      name: protocol,
      protocol,
      base,
      model,
      activate: false,
      teamVisible: true,
      ...(protocol === 'xyq' && { teamId: '9007199254740993' }),
    }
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
    if (protocol === 'xyq') assert.equal(restarted.forWorkspace(id, false).config.teamId, profile.teamId)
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

test('视频绑定仅本人可用，跨账号、共享画布与过期页面不能读取或覆盖', async (t) => {
  const { member, restart, signIn } = await fixture(t)
  const a = await member('alice'),
    b = await member('bob')
  const body = { protocol: 'seedance', id: 'motion', value: 'asset://example-ref' }
  const route = 'assets/video-reference'
  await a.api(route, { ...body, value: 'https://cdn.example.com/v?token=' + randomUUID() }, 400)
  await a.api(route, body)
  await a.api(route, { ...body, value: '' }, 409)
  const state = await a.api('state')
  const video = state.assets.find((asset) => asset.id === body.id)
  assert.equal(video.seedanceVideo, body.value)
  assert.ok(video.mappingId)
  assert.ok(!JSON.stringify(await b.api('state')).includes(body.value))
  const grant = (
    await a.api('team/shares', { projectId: state.graph.id, memberId: b.user.id, permission: 'edit' })
  ).outgoing[0]
  const shared = await b.api('state', undefined, 200, grant.id)
  assert.ok(!JSON.stringify(shared).includes(body.value))
  await b.api(route, body, 403, grant.id)
  await restart()
  const resumed = await signIn('alice')
  assert.equal(
    (await resumed.api('jobs')).assets.find((asset) => asset.id === body.id).seedanceVideo,
    body.value,
  )
  await resumed.api(route, { ...body, previous: video.mappingId, value: '' })
  assert.ok(!JSON.stringify(await resumed.api('state')).includes(body.value))
})

async function pinnedShots(api, profileId, dependency = false) {
  const { graph } = await api('state')
  const shot = graph.nodes.find((n) => n.data.kind === 'generate')
  shot.data.videoProfileId = profileId
  const second = 'following'
  graph.nodes.push(...generator(second, 'following-out', 1000, 0, 'follow'))
  graph.edges.push(
    edge(second, 'following-out'),
    edge(
      dependency
        ? graph.nodes.find((n) => n.data.owner === shot.id).id
        : graph.nodes.find((n) => n.data.kind === 'image').id,
      second,
    ),
  )
  await api('projects', { graph, revision: graph.revision })
  const state = await api('state?project=' + graph.id)
  const bound = state.videoChoices.items.find((entry) => entry.id === profileId)
  const first = shot.id
  const items = planQueue(state.graph, [first, second], state.assets, state.runs).map((item) => ({
    nodeId: item.nodeId,
    expected: item.expected,
    connection: item.nodeId === first ? bound : state.connection,
  }))
  const batch = {
    ...request(state),
    items,
    endpoint: state.connection.base,
    model: state.connection.model,
  }
  return { state, first, second, bound, batch }
}

test('单卡独立模型校验连接、权限和共享编辑，始终保留个人默认选择', async (t) => {
  const { member, save, local, cloud } = await fixture(t)
  const alice = await member('alice')
  const bob = await member('bob')
  const { id } = (await save()).items[1]
  const { state, bound, first } = await pinnedShots(alice.api, id)
  const grant = (
    await alice.api('team/shares', { projectId: state.graph.id, memberId: bob.user.id, permission: 'edit' })
  ).outgoing[0]
  const shared = await bob.api('state', undefined, 200, grant.id)
  assert.ok(!JSON.stringify(shared).includes(id))
  shared.graph.name = 'changed'
  const shareEdit = (status) =>
    bob.api('projects', { graph: shared.graph, revision: shared.graph.revision }, status, grant.id)
  const changed = await shareEdit(200)
  assert.ok(!JSON.stringify(changed).includes(id))
  shared.graph = changed
  shared.graph.nodes.find((n) => n.id === first).data.videoProfileId = 'default'
  await shareEdit(403)
  const current = await alice.api('state')
  assert.equal(current.graph.nodes.find((n) => n.id === first).data.videoProfileId, id)
  assert.equal((await alice.api('health?profileId=' + id)).connection.id, id)
  assert.equal((await alice.api('health')).connection.id, 'default')
  const job = request(current)
  await alice.api('jobs', job, 409)
  await alice.api('jobs', { ...job, connection: { ...bound, base: local.base } }, 409)
  assert.equal(local.state.posts + cloud.state.posts, 0)
  const submitted = await alice.api('jobs', { ...job, connection: bound })
  assert.equal(submitted.profileId, id)
  await until(async () => (await alice.api('state')).runs[0]?.status === 'completed')
  assert.equal((await alice.api('state')).connection.id, 'default')
  assert.equal(cloud.state.posts, 1)
  assert.equal(cloud.requests[0].get('model'), 'render-v2')
  await save({ id, teamVisible: false })
  await alice.api('health?profileId=' + id, undefined, 409)
  await alice.api('xyq/balance?profileId=' + id, undefined, 409)
  const revoked = await alice.api('state')
  await alice.api('jobs', request(revoked), 409)
  assert.equal(local.state.posts, 0)
  assert.equal(cloud.state.posts, 1)
})

test('混合模型队列逐镜核实接收方，重启只恢复原模型并交付下游新成片', async (t) => {
  const { member, save, local, cloud, restart, signIn } = await fixture(t)
  const alice = await member('alice')
  const { id } = (await save({ external: true })).items[1]
  const { batch } = await pinnedShots(alice.api, id, true)
  const wrong = structuredClone(batch)
  delete wrong.items[0].connection
  await alice.api('queue', wrong, 409)
  wrong.items[0].connection = batch.connection
  await alice.api('queue', wrong, 409)
  wrong.items[0].connection = batch.items[0].connection
  wrong.items[1].connection = batch.items[0].connection
  await alice.api('queue', wrong, 409)
  assert.equal(local.state.posts + cloud.state.posts, 0)
  cloud.state.mode = 'waiting'
  const q = await alice.api('queue', batch)
  assert.deepEqual(
    q.items.map((item) => item.connection.id),
    [id, 'default'],
  )
  assert.equal(q.items[0].connection.external, true)
  await until(() => cloud.state.polls > 0)
  assert.equal(local.state.posts, 0)
  await restart()
  const resumed = await signIn('alice')
  cloud.state.mode = 'normal'
  await until(async () => (await resumed.api('queue')).status === 'completed')
  assert.equal(cloud.state.posts, 1)
  assert.equal(cloud.state.downloads, 1)
  assert.equal(local.state.posts, 1)
  assert.equal(local.state.downloads, 1)
  assert.equal(local.requests[0].get('input_references').type, 'video/mp4')
  const final = await resumed.api('state')
  assert.equal(final.runs.find((r) => r.nodeId === batch.items[0].nodeId).profileId, id)
  assert.equal(final.runs.find((r) => r.nodeId === batch.items[1].nodeId).profileId, 'default')
  assert.equal(final.connection.id, 'default')
})

test('镜头在建队后更换绑定时暂停，组合试片只走所选卡片连接', async (t) => {
  const { admin, save, local, cloud } = await fixture(t, false)
  const { id } = (await save()).items[1]
  const { batch, state, first, second } = await pinnedShots(admin.api, id)
  cloud.state.mode = 'waiting'
  await admin.api('queue', batch)
  await until(() => cloud.state.polls > 0)
  state.graph.nodes.find((n) => n.id === second).data.videoProfileId = id
  const next = await admin.api('projects', { graph: state.graph, revision: state.graph.revision })
  cloud.state.mode = 'normal'
  await until(async () => (await admin.api('queue')).status === 'paused')
  assert.match((await admin.api('queue')).error, /模型连接/)
  assert.equal(local.state.posts, 0)
  assert.equal(cloud.state.posts, 1)
  await admin.api('queue/control', { id: batch.id, action: 'stop' })
  const trial = await admin.api('queue', {
    ...batch,
    id: randomUUID(),
    revision: next.revision,
    items: batch.items.slice(0, 1),
    variants: { seeds: [1, 2], parallel: 1 },
  })
  assert.deepEqual(
    trial.items.map((i) => i.connection.id),
    [id, id],
  )
  await until(async () => (await admin.api('queue')).status === 'completed')
  assert.equal(local.state.posts, 0)
  assert.equal(cloud.state.posts, 3)
  assert.ok((await admin.api('state')).runs.every((job) => job.nodeId === first && job.profileId === id))
})

test('旧团队的启动与手工自部署连接在更换默认后仍可用，云、外部和私有连接保持隔离', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-legacy-team-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, '.h3-settings.json')
  const env = { FRAMEISLET_MODE: 'team', H3_API_KEY: randomUUID() }
  const ltx = {
    id: randomUUID(),
    name: 'MSR',
    protocol: 'ltx-msr',
    base: defaultBase + '/msr',
    teamVisible: true,
  }
  const privateH3 = {
    id: randomUUID(),
    name: 'Private H3',
    base: defaultBase + '/second',
    teamVisible: false,
  }
  const cloud = providerFor('hailuo')
  const saved = { version: 2, activeId: ltx.id, entries: [ltx, privateH3] }
  const choices = (settings) => settings.forWorkspace('', false).view.videoChoices.items.map((p) => p.id)
  for (const [manual, shared] of [
    [undefined, true],
    [{ base: defaultBase + '/local' }, true],
    [{ base: defaultBase + '/local', protocol: 'ltx-msr' }, true],
    [{ base: defaultBase + '/local', teamVisible: false }, false],
    [{ base: defaultBase + '/paid', external: true }, false],
    [{ protocol: 'hailuo', base: cloud.base, model: cloud.model, key: randomUUID() }, false],
  ]) {
    writeFileSync(file, JSON.stringify({ ...saved, manual }))
    const s = createSettings(root, env)
    assert.equal(s.profiles().items[0].teamVisible, shared)
    assert.deepEqual(choices(s), shared ? ['default', ltx.id] : [ltx.id])
    assert.equal(s.forWorkspace('default', true).view.connection.teamVisible === false, !shared)
    assert.equal(s.forWorkspace(privateH3.id, false).view.videoChoices.unavailable, true)
  }
  writeFileSync(file, JSON.stringify(saved))
  const s = createSettings(root, env)
  const edit = { id: 'default', editDefault: true, activate: false }
  s.saveProfile({ ...edit, teamVisible: true })
  s.saveProfile({ ...edit, external: true })
  assert.deepEqual(choices(s), [ltx.id])
  s.saveProfile({ ...edit, external: false, teamVisible: true })
  s.saveProfile({ ...edit, protocol: 'hailuo', base: cloud.base, model: cloud.model, key: randomUUID() })
  assert.deepEqual(choices(createSettings(root, env)), [ltx.id])
  s.reset()
  s.remove({ id: privateH3.id })
  s.remove({ id: ltx.id })
  assert.deepEqual(choices(createSettings(root, env)), ['default'])
})

test('成员可在 H3 与默认 LTX 间切换，启动槽编辑、撤回及重启均保留模型 ID', async (t) => {
  const { admin, member, local, cloud, restart, signIn } = await fixture(t)
  const alice = await member('alice')
  const ltx = await admin.api('settings/profiles/save', {
    protocol: 'ltx-msr',
    name: 'MSR',
    base: cloud.base,
    teamVisible: true,
    activate: true,
  })
  assert.notEqual(ltx.activeId, 'default')
  const first = await alice.api('video-choice')
  assert.equal(first.connection.id, ltx.activeId)
  assert.deepEqual(
    first.videoChoices.items.map((c) => c.id),
    ['default', ltx.activeId],
  )
  const h3 = await choose(alice, first, 'default')
  assert.equal(h3.connection.id, 'default')
  assert.equal((await alice.api('health')).endpoint, local.base)
  const body = { id: 'default', editDefault: true, activate: false, teamVisible: true, name: 'Studio H3' }
  await alice.api('settings/profiles/save', body, 403)
  const edited = await admin.api('settings/profiles/save', { ...body, revision: ltx.revision })
  assert.equal(edited.activeId, ltx.activeId)
  assert.equal(edited.items.length, 2)
  assert.equal((await alice.api('video-choice')).connection.name, body.name)
  await choose(alice, h3, ltx.activeId, 409)
  await restart()
  const user = await signIn('alice')
  const manager = await signIn()
  const after = await user.api('video-choice')
  assert.equal(after.connection.id, 'default')
  assert.equal(after.connection.name, body.name)
  const other = await choose(user, after, ltx.activeId)
  assert.equal(other.connection.protocol, 'ltx-msr')
  await choose(user, other, 'default')
  await manager.api('settings/profiles/save', { ...body, teamVisible: false })
  const revoked = await user.api('video-choice')
  assert.equal(revoked.videoChoices.unavailable, true)
  assert.deepEqual(
    revoked.videoChoices.items.map((c) => c.id),
    [ltx.activeId],
  )
  await choose(user, revoked, 'default', 403)
  await manager.api('settings/profiles/save', { ...body, name: '' })
  const restored = await user.api('video-choice')
  assert.equal(restored.connection.id, 'default')
  assert.equal(restored.connection.name, '启动默认')
  assert.equal(cloud.state.posts + local.state.posts, 0)
})

test('新团队仅在配置了 ComfyUI 地址时才会预置 LTX', (t) => {
  for (const [value, expected] of [
    [undefined, ['h3']],
    ['http://127.0.0.1:18188', ['h3', 'ltx-msr']],
    ['', ['h3']],
  ]) {
    const root = mkdtempSync(join(tmpdir(), 'frameislet-startup-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const settings = createSettings(root, { FRAMEISLET_MODE: 'team', FRAMEISLET_LTX_URL: value })
    assert.deepEqual(
      settings.forWorkspace('', false).view.videoChoices.items.map((i) => i.protocol),
      expected,
    )
  }
})

test('新团队预置两个本地服务，LTX 独立授权，不会覆盖已有连接或重新开放', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-defaults-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const env = {
    FRAMEISLET_MODE: 'team',
    H3_BASE: 'https://gateway.example.org',
    H3_API_KEY: randomUUID(),
    FRAMEISLET_LTX_URL: 'https://gateway.example.org/ltx/',
  }
  const s = createSettings(root, env)
  const choices = (settings) => settings.forWorkspace('', false).view.videoChoices.items
  const [h3, msr] = choices(s)
  assert.deepEqual(
    choices(s).map((p) => p.protocol),
    ['h3', 'ltx-msr'],
  )
  assert.equal(h3.id, 'default')
  assert.equal(msr.base, 'https://gateway.example.org/ltx')
  assert.equal(s.forWorkspace(msr.id, false).config.key, '')
  assert.equal(s.forWorkspace('', false).config.key, env.H3_API_KEY)
  assert.ok(!readFileSync(join(root, '.h3-settings.json'), 'utf8').includes(env.H3_API_KEY))
  assert.equal(choices(createSettings(root, env))[1].id, msr.id)
  s.activate({ id: msr.id })
  assert.equal(choices(s).length, 2)
  s.reset({})
  s.saveProfile({ ...msr, revision: undefined, teamVisible: false, activate: false })
  assert.equal(choices(createSettings(root, env)).length, 1)
  s.remove({ id: msr.id })
  assert.equal(choices(createSettings(root, env)).length, 1)
  assert.equal(createSettings(root, env).profiles().items.length, 1)
})

test('个人及已有团队不因新增启动预设而共享私有地址', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-existing-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const env = { FRAMEISLET_LTX_URL: 'https://gateway.example.org/ltx' }
  const personal = createSettings(root, env)
  assert.equal(personal.profiles().items.length, 1)
  const hidden = personal.saveProfile({
    protocol: 'ltx-msr',
    base: 'https://original.example.org',
    name: 'Private',
    teamVisible: false,
    activate: false,
  }).items[1]
  const team = createSettings(root, { ...env, FRAMEISLET_MODE: 'team' })
  assert.deepEqual(
    team.profiles().items.map((p) => p.id),
    ['default', hidden.id],
  )
  assert.equal(team.forWorkspace('', false).view.videoChoices.items.length, 1)
})

test('成员一次保存多个模型，账号、权限和选择在重启、分享与移除时保持隔离', async (t) => {
  const { member, admin, apiKeys, local, cloud, restart, signIn } = await fixture(t)
  const a = await member('alice')
  const b = await member('bob')
  const original = await a.api('state')
  const unchanged = await b.api('video-choice')
  const { revision } = await a.api('video-accounts')
  const input = { revision, name: 'Alice studio', provider: 'ltx', key: apiKeys[2] }
  const preview = await a.api('video-accounts/preview', input)
  assert.equal(preview.source, 'catalog')
  assert.equal(preview.models.length, 2)
  assert.equal((await a.api('video-accounts')).items.length, 0)
  for (const unexpected of [
    { base: local.base },
    { userId: b.user.id },
    { teamVisible: true },
    { protocol: 'h3' },
    { model: 'override' },
  ]) {
    await a.api('video-accounts/save', { ...input, ...unexpected }, 400)
  }
  const saved = await a.api('video-accounts/save', input)
  await a.api('video-accounts/save', input, 409)
  const [account] = saved.items
  const ids = account.models.map((m) => m.id)
  assert.equal(new Set(ids).size, 2)
  const view = await a.api('video-choice')
  assert.equal(view.connection.id, 'default')
  assert.notEqual(view.connection.revision, original.connection.revision)
  const own = view.videoChoices.items.filter((i) => i.personal)
  assert.deepEqual(
    own.map((p) => p.id),
    ids,
  )
  assert.ok(own.every((p) => p.accountId === account.id && p.accountName === input.name && p.external))
  assert.deepEqual(await b.api('video-choice'), unchanged)
  for (const stranger of [b, admin]) {
    const other = await stranger.api('video-accounts')
    assert.deepEqual(other.items, [])
    assert.ok(!JSON.stringify(await stranger.api('state')).includes(input.name))
    await choose(stranger, await stranger.api('video-choice'), ids[0], 403)
    await stranger.api('video-accounts/remove', { id: account.id, revision: other.revision }, 404)
    await stranger.api('health?profileId=' + ids[1], undefined, 409)
  }
  assert.equal((await admin.api('settings/profiles')).items.length, 1)
  const grant = (
    await a.api('team/shares', { projectId: original.graph.id, memberId: b.user.id, permission: 'edit' })
  ).outgoing[0]
  await b.api('video-accounts', undefined, 403, grant.id)
  await b.api('video-accounts/save', input, 403, grant.id)
  const selected = await choose(a, view, ids[1])
  assert.equal(selected.connection.accountId, account.id)
  assert.equal((await a.api('settings')).connection.id, ids[1])
  assert.equal((await a.api('health?profileId=' + ids[0])).connection.id, ids[0])
  assert.ok(!JSON.stringify(await b.api('state', undefined, 200, grant.id)).includes(account.id))
  await restart()
  const owner = await signIn('alice')
  const latest = await owner.api('state')
  assert.equal(latest.connection.id, ids[1])
  const removed = await owner.api('video-accounts/remove', { id: account.id, revision: saved.revision })
  assert.equal(removed.items.length, 0)
  const after = await owner.api('video-choice')
  assert.equal(after.videoChoices.unavailable, true)
  assert.equal((await owner.api('health')).ok, false)
  await owner.api('jobs', request(latest), 409)
  assert.equal((await choose(owner, after, '')).connection.id, 'default')
  assert.equal(local.state.posts + cloud.state.posts, 0)
})

test('个人视频账号只受本人的活跃任务约束', async (t) => {
  const { member, local, apiKeys } = await fixture(t)
  const a = await member('alice')
  const b = await member('bob')
  const connect = async (client, status = 200) =>
    client.api(
      'video-accounts/save',
      {
        provider: 'hailuo',
        key: apiKeys[2],
        name: 'Local',
        revision: (await client.api('video-accounts')).revision,
      },
      status,
    )
  local.state.mode = 'waiting'
  const scene = await a.api('state')
  await a.api('jobs', request(scene))
  await until(() => local.state.polls > 0)
  await connect(a, 409)
  assert.equal((await connect(b)).items[0].models.length, 2)
  assert.equal((await a.api('state')).connection.revision, scene.connection.revision)
  local.state.mode = 'normal'
})

test('团队平台目录仅管理员可管理，平台级共享同步更新所有成员与逐镜选择，取消共享不静默改投', async (t) => {
  const { admin, member, signIn, restart, apiKeys } = await fixture(t)
  const editor = await member('Ava')
  await editor.api('video-platforms', undefined, 403)
  for (const route of ['save', 'remove', 'preview', 'spaces'])
    await editor.api('video-platforms/' + route, { provider: 'ltx', key: apiKeys[1] }, 403)
  const initial = await admin.api('video-platforms')
  const account = { provider: 'ltx', key: apiKeys[1], name: '工作室' }
  const preview = await admin.api('video-platforms/preview', account)
  assert.equal(preview.models.length, 2)
  const saved = await admin.api('video-platforms/save', { ...account, revision: initial.revision })
  const [{ id, models }] = saved.items
  const [first, second] = models.map((m) => m.id)
  const internal = await editor.api('video-choice')
  assert.ok(!internal.videoChoices.items.some((item) => item.platformId === id))
  await choose(editor, internal, first, 403)
  await admin.api('settings/profiles/activate', { id: first, revision: saved.revision }, 409)
  const shared = await admin.api('video-platforms/save', {
    id,
    renameOnly: true,
    revision: saved.revision,
    teamVisible: true,
  })
  const choices = await editor.api('video-choice')
  const visible = choices.videoChoices.items.filter((item) => item.platformId === id)
  assert.equal(visible.length, 2)
  assert.ok(visible.every((p) => p.platformName === account.name && p.external && !p.personal))
  await choose(editor, choices, second)
  await admin.api('settings/profiles/activate', { id: first, revision: shared.revision })
  assert.equal((await editor.api('settings')).connection.id, second)
  assert.equal((await admin.api('settings')).connection.id, first)
  await restart()
  const next = (await signIn()).api
  const memberAgain = await signIn('Ava')
  const memberState = await memberAgain.api('video-choice')
  assert.equal(memberState.connection.id, second)
  const fresh = await next('video-platforms')
  assert.deepEqual(fresh.items, shared.items)
  assert.equal(fresh.activeId, first)
  await next('video-platforms/remove', { id, revision: fresh.revision }, 409)
  const active = await next('settings/profiles/activate', { id: 'default', revision: fresh.revision })
  await next('video-platforms/save', { id, revision: active.revision, renameOnly: true, teamVisible: false })
  const revoked = await memberAgain.api('video-choice')
  assert.ok(revoked.videoChoices.unavailable)
  assert.equal(revoked.videoChoices.selectedId, second)
  await choose(memberAgain, revoked, first, 403)
})
