import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { linkSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStore } from '../server/store.mjs'
import { createAccounts } from '../server/accounts.mjs'
import { template, uid } from '../shared/graph.mjs'
import { portableProject } from '../shared/archive.mjs'

const MiB = 1024 ** 2
const fixture = (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-quota-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
const image = () => readFileSync('public/samples/boat.png')
// An MP4 free box makes the boundary exact regardless of local x264 output.
function movie(minimumMiB = 1) {
  const clip = readFileSync('public/samples/motion.mp4')
  const padding = Buffer.alloc(Math.max(minimumMiB, Math.ceil((clip.length + 8) / MiB)) * MiB - clip.length)
  padding.writeUInt32BE(padding.length)
  padding.write('free', 4)
  return Buffer.concat([clip, padding])
}
const over = { status: 507, terminal: true, message: /配额不足/ }

test('并发上传不超额，重复与修复不加量，样例不占配额', async (t) => {
  const dir = fixture(t)
  let maximum = 0
  const store = createStore(dir, () => maximum)
  assert.deepEqual(store.quota(), { usedBytes: 0, limitBytes: null, availableBytes: null })
  const first = movie()
  maximum = first.length / MiB
  const second = readFileSync('public/samples/lake.wav')
  const uploads = await Promise.allSettled([
    store.addAsset(first, 'preview.mp4', true),
    store.addAsset(second, 'line.wav'),
  ])
  assert.equal(uploads.filter((a) => a.status === 'fulfilled').length, 1)
  assert.throws(() => {
    throw uploads.find((a) => a.status === 'rejected').reason
  }, over)
  assert.equal(readdirSync(store.media).length, 1)
  const saved = uploads.find((a) => a.status === 'fulfilled').value
  const content = saved.kind === 'video' ? first : second
  assert.deepEqual(store.quota(), {
    usedBytes: content.length,
    limitBytes: first.length,
    availableBytes: first.length - content.length,
  })
  store.checkQuota(first.length - content.length)
  assert.throws(() => store.checkQuota(first.length - content.length + 1), over)
  store.checkQuota(content.length, saved.id)
  unlinkSync(store.pathFor(saved))
  const again = createStore(dir, () => maximum)
  assert.equal(again.quota().usedBytes, content.length)
  const repaired = await again.addAsset(content, saved.name, saved.generated, saved.id)
  assert.equal(repaired.id, saved.id)
  assert.deepEqual(await again.verifyAssets([saved.id]), [saved.id])
  maximum = 0
  const other = saved.kind === 'video' ? second : first
  const filename = saved.kind === 'video' ? 'a.wav' : 'b.mp4'
  const added = await Promise.all([again.addAsset(other, filename), again.addAsset(other, filename)])
  assert.equal(added[0].id, added[1].id)
  maximum = 1
  assert.equal(again.quota().availableBytes, 0)
  assert.equal(again.quota().usedBytes, first.length + second.length)
  assert.equal((await again.addAsset(other, filename)).id, added[0].id)
  assert.equal(readdirSync(again.media).length, 2)
})

test('重试仅返回当前账号已保存的工程，不覆盖后来编辑。导入编号不随导出、快照或保存数据流出', (t) => {
  const dir = fixture(t)
  const store = createStore(dir)
  const graph = template({ files: ['boat.png'], prompt: '水面' })
  const body = { graph, versions: [], importKey: uid() }
  for (const importKey of [false, null, '', {}, '../', 'a'.repeat(500)]) {
    assert.throws(() => store.importProject({ ...body, importKey }), /导入编号/)
  }
  assert.throws(() => store.importProject({ ...body, versions: null }), /版本清单/)
  const first = store.importProject(body)
  assert.equal(first.importKey, undefined)
  const edit = store.saveEdit({ ...first, name: '已调整', importKey: uid() }, first.revision)
  assert.equal(edit.importKey, undefined)
  assert.ok(!JSON.stringify(store.snapshots.rows).includes(body.importKey))
  const again = createStore(dir)
  const doc = again.projects.rows.find((p) => p.id === first.id)
  assert.equal(doc.importKey, body.importKey)
  assert.ok(!JSON.stringify(portableProject(doc, again.allAssets(), [])).includes(body.importKey))
  const result = again.importProject(body)
  assert.equal(result.name, edit.name)
  assert.equal(result.id, first.id)
  assert.equal(result.importKey, undefined)
  assert.equal(again.projects.rows.length, 2)
  assert.notEqual(again.importProject({ ...body, importKey: uid() }).id, first.id)
  assert.notEqual(createStore(fixture(t)).importProject(body).id, first.id)
})

async function studio(t, { dir = fixture(t), secret = randomUUID() + 'A8' } = {}) {
  const app = spawn(process.execPath, ['server/index.mjs'], {
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      PORT: '0',
      H3_DATA: dir,
      FRAMEISLET_MODE: 'team',
      FRAMEISLET_ADMIN_PASSWORD: secret,
    },
  })
  async function stop() {
    if (app.exitCode === null && app.signalCode === null) {
      const done = once(app, 'exit')
      app.kill()
      await done
    }
  }
  t.after(stop)
  let reason = ''
  app.stderr.on('data', (line) => (reason += line))
  const addr = await new Promise((resolve, reject) => {
    app.stdout.once('data', (line) => resolve(String(line).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]))
    app.once('exit', () => reject(Error(reason)))
  })
  assert.ok(addr)
  async function login(username) {
    const headers = {}
    async function api(path, body, expected = 200, share) {
      const raw = Buffer.isBuffer(body)
      const response = await fetch(addr + '/api/' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          ...headers,
          origin: addr,
          'X-Canvas': '1',
          'content-type': raw ? 'application/octet-stream' : 'application/json',
          ...(share ? { 'X-FrameIslet-Share': share } : {}),
        },
        body: raw ? body : JSON.stringify(body),
      })
      const data = await response.json()
      assert.equal(response.status, expected, path + ' ' + (data.error || ''))
      if (response.headers.has('set-cookie')) {
        headers.cookie = response.headers.get('set-cookie').split(';')[0]
        headers['X-FrameIslet-Scope'] = data.scope
      }
      return data
    }
    await api('team/login', { username, password: secret })
    return api
  }
  return { login, secret, dir, stop }
}

test('团队配额由管理员设置，即刻生效且保留旧会话，按所有者限额并隔离查看范围', async (t) => {
  const { login, secret, dir } = await studio(t)
  const admin = await login('admin')
  const self = (await admin('team/session')).user
  assert.equal(self.quotaMiB, 0)
  await admin('team/users' + '/' + self.id, { quotaMiB: 1, role: 'member' }, 409)
  await admin('team/users' + '/' + self.id, { quotaMiB: 1 })
  const sample = movie()
  const { users } = await admin('team/users', {
    username: 'director',
    password: secret,
    quotaMiB: sample.length / MiB,
  })
  const id = users.find((u) => u.username === 'director').id
  const target = 'team/users' + '/' + id
  const member = await login('director')
  await member(target, { quotaMiB: 0 }, 403)
  for (const quotaMiB of [-1, 0.5, 1e18, '1', null, true]) await admin(target, { quotaMiB }, 400)
  const files = [{ id: 'e'.repeat(64), size: sample.length + 1 }]
  await member('import-space', { files }, 507)
  await member('import-space', { files: [...files, ...files] }, 400)
  await member('import-space', { files: [{ ...files[0], size: sample.length }] })
  const first = await member('import-result?name=clip.mp4', sample)
  const again = await member('import-result?name=clip.mp4', sample)
  assert.equal(first.id, again.id)
  const denied = await member('assets?name=story.png', image(), 507)
  assert.match(denied.error, /联系团队管理员/)
  await member('jobs', { id: uid() }, 507)
  const quota = { usedBytes: sample.length, limitBytes: sample.length, availableBytes: 0 }
  assert.deepEqual(await member('storage/quota'), quota)
  assert.deepEqual((await member('storage')).quota, quota)
  const stats = (await member('team/usage')).users
  assert.equal(stats.length, 1)
  assert.deepEqual(stats[0].quota, quota)
  assert.equal((await admin('storage/quota')).usedBytes, 0)
  assert.deepEqual((await admin('team/usage')).users.find((u) => u.id === id).quota, quota)
  const payload = { graph: template(), versions: [], importKey: uid() }
  const created = await member('import-project', payload)
  assert.equal((await member('import-project', payload)).id, created.id)
  const grant = (
    await member('team/shares', { memberId: self.id, projectId: created.id, permission: 'edit' })
  ).outgoing[0]
  const shared = await admin('state', undefined, 200, grant.id)
  assert.ok(!JSON.stringify(shared).includes(payload.importKey))
  await admin('storage/quota', undefined, 403, grant.id)
  const failure = await admin('assets?name=ref.png', image(), 507, grant.id)
  assert.match(failure.error, /画布所有者/)
  assert.ok(!failure.error.includes('字节'))
  await admin(target, { quotaMiB: Math.ceil((sample.length + image().length) / MiB) })
  await admin('assets?name=ref.png', image(), 200, grant.id)
  assert.equal((await member('storage/quota')).usedBytes, sample.length + image().length)
  assert.equal((await admin('storage/quota')).usedBytes, 0)
  await admin(target, { quotaMiB: 1 })
  assert.equal((await member('storage/quota')).availableBytes, 0)
  const previous = await member('state?project=' + created.id)
  assert.equal(previous.graph.id, created.id)
  assert.equal(createAccounts(join(dir, 'team'), {}).get(id).quotaMiB, 1)
  await admin(target, { quotaMiB: 0 })
  assert.equal((await member('storage/quota')).availableBytes, null)
})

test('分片续传跨重启保持进度，按账号隔离，校验偏移、配额和内容，失败与过期分片及时清理', async (t) => {
  const service = await studio(t)
  const { dir, secret } = service
  const admin = await service.login('admin')
  const adminId = (await admin('team/session')).user.id
  const { users } = await admin('team/users', { username: 'artist', password: secret })
  const memberId = users.find((u) => u.username === 'artist').id
  const member = await service.login('artist')
  const projectId = (await admin('state')).graph.id
  const share = (await admin('team/shares', { projectId, memberId, permission: 'edit' })).outgoing[0]
  const clip = movie(5)
  const id = createHash('sha256').update(clip).digest('hex')
  const chunk = 4 * MiB
  const head = clip.subarray(0, chunk)
  const tail = clip.subarray(chunk)
  const query =
    'import-chunk?' + new URLSearchParams({ name: 'first.mp4', result: '1', size: String(clip.length), id })
  const start = query + '&offset=0'
  const finish = query + '&offset=' + chunk
  const staged = (userId) => join(dir, 'team', 'workspaces', userId, '.incoming')
  const verify = (user) => user('assets/verify', { ids: [id] })
  await admin(query.replace(id, '../other'), undefined, 400)
  await admin(query.replace('first.mp4', 'first.png'), undefined, 400)
  await admin(query.replace(String(clip.length), String(513 * MiB)), undefined, 400)
  await admin(query.replace(String(clip.length), String(chunk)), undefined, 400)
  await admin(start, head.subarray(0, 64), 400)
  await admin(start, clip, 413)
  assert.equal((await admin(query)).offset, 0)
  assert.equal((await admin(start, head)).offset, chunk)
  await admin(start, head, 409)
  assert.equal((await admin(query)).offset, chunk)
  assert.deepEqual(await verify(admin), [])
  assert.deepEqual(readdirSync(staged(adminId)), [id])
  await member(query, undefined, 403, share.id)
  await member(finish, tail, 403, share.id)
  assert.equal((await member(query)).offset, 0)
  await member(finish, tail, 409)
  assert.equal((await member(start, head)).offset, chunk)
  const corrupt = Buffer.from(tail)
  corrupt[0] ^= 1
  await member(finish, corrupt, 400)
  assert.deepEqual(await verify(member), [])
  assert.deepEqual(readdirSync(staged(memberId)), [])
  assert.equal((await member(start, head)).offset, chunk)
  const old = new Date(Date.now() - 25 * 3600000)
  utimesSync(join(staged(memberId), id), old, old)
  await service.stop()
  const restarted = await studio(t, service)
  const resumed = await restarted.login('admin')
  const peer = await restarted.login('artist')
  assert.deepEqual(readdirSync(staged(memberId)), [])
  assert.equal((await resumed(query)).offset, chunk)
  await resumed('team/users' + '/' + adminId, { quotaMiB: 4 })
  await resumed(query, undefined, 507)
  await resumed(finish, tail, 507)
  assert.deepEqual(await verify(resumed), [])
  await resumed('team/users' + '/' + adminId, { quotaMiB: clip.length / MiB })
  assert.equal((await resumed(query)).offset, chunk)
  // Simulate 1 GiB of unfinished uploads without writing 1 GiB to disk.
  const pending = Array.from({ length: 255 }, (_, i) => join(staged(adminId), String(i).padStart(64, '0')))
  for (const path of pending) linkSync(join(staged(adminId), id), path)
  await resumed(start.replace(id, 'a'.repeat(64)), head, 507)
  assert.deepEqual(await resumed(finish, tail), { id, offset: clip.length })
  for (const path of pending) unlinkSync(path)
  assert.deepEqual(await verify(resumed), [id])
  assert.deepEqual(await verify(peer), [])
  assert.deepEqual(readdirSync(staged(adminId)), [])
  assert.deepEqual(readFileSync(join(dir, 'team', 'workspaces', adminId, 'media', id + '.mp4')), clip)
  assert.equal((await resumed('storage/quota')).availableBytes, 0)
  await resumed(finish, tail, 409)
  assert.deepEqual(await verify(resumed), [id])
})
