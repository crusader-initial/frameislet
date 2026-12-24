import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import express from 'express'
import { createAccounts } from '../server/accounts.mjs'

const fresh = () => 'T5-' + randomBytes(18).toString('base64url')
const temp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'frameislet-users-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function fixture(t, custom = {}, root = temp(t)) {
  const initial = fresh()
  const accounts = createAccounts(root, { FRAMEISLET_ADMIN_PASSWORD: initial, ...custom })
  const app = express()
  app.use(express.json())
  app.use('/api/team', accounts.router)
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port + '/api/team/'
  async function call(route, cookie = '', body, status = 200, origin = 'https://studio.example') {
    const req = await fetch(url + route, {
      headers: { 'Content-Type': 'application/json', cookie, origin },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
    const payload = await req.json()
    assert.ok([status].flat().includes(req.status), route + ' ' + req.status + ' ' + (payload.error || ''))
    if (req.status >= 400) assert.equal(typeof payload.error, 'string')
    const header = req.headers.get('set-cookie') || ''
    const result = { ...payload, cookie: header.split(';')[0], header }
    assert.doesNotMatch(JSON.stringify(payload), /"(?:salt|digest|password)":/)
    return result
  }
  const login = (username = 'admin', password = initial, status = 200, origin) =>
    call('login', '', { username, password }, status, origin)
  return { call, accounts, initial, login, root }
}

test('团队账号首次启动检查密码和文件，重启不覆盖账号，损坏时停止', async (t) => {
  const root = temp(t),
    file = join(root, '.frameislet-accounts.json')
  const initial = fresh()
  assert.throws(() => createAccounts(root, {}), /FRAMEISLET_ADMIN_PASSWORD/)
  for (const p of ['x', 'x'.repeat(12), '1'.repeat(15), 'A1'.repeat(70)]) {
    assert.throws(() => createAccounts(root, { FRAMEISLET_ADMIN_PASSWORD: p }), /密码须/)
  }
  const path = join(root, 'fixture')
  writeFileSync(path, initial + '\n')
  const env = { FRAMEISLET_ADMIN_USER: '导演', FRAMEISLET_ADMIN_PASSWORD_FILE: path }
  assert.throws(() => createAccounts(root, { ...env, FRAMEISLET_ADMIN_PASSWORD: initial }), /只需设置一项/)
  const { login, accounts } = await fixture(t, { ...env, FRAMEISLET_ADMIN_PASSWORD: undefined }, root)
  const session = await login('导演', initial)
  assert.equal(session.user.role, 'admin')
  const before = readFileSync(file, 'utf8')
  assert.ok(!before.includes(initial) && !before.includes(session.scope))
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
  const again = createAccounts(root, {})
  assert.deepEqual(again.list(), accounts.list())
  assert.equal(again.identify({ headers: { cookie: session.cookie } }), undefined)
  assert.equal(readFileSync(file, 'utf8'), before)
  for (const invalid of [
    '{',
    JSON.stringify({ version: 1, users: [] }),
    JSON.stringify({ version: 1, users: [session.user] }),
  ]) {
    writeFileSync(file, invalid)
    assert.throws(() => createAccounts(root, env), /团队账号/)
    assert.equal(readFileSync(file, 'utf8'), invalid)
  }
})

test('团队登录会话标签独立于凭据，访问控制、注销及超时', async (t) => {
  const { login, call, accounts } = await fixture(t)
  const anon = await call('session')
  assert.deepEqual([anon.user, anon.scope, anon.mode], [null, '', 'team'])
  for (const path of ['members', 'users']) await call(path, '', undefined, 401)
  await call('users', '', {}, 401)
  const session = await login()
  assert.match(session.header, /HttpOnly/)
  assert.match(session.header, /SameSite=Strict/)
  assert.match(session.header, /; Secure/)
  assert.ok(session.scope && !session.cookie.includes(session.scope))
  assert.deepEqual(session.user, accounts.get(session.user.id))
  const req = { headers: { cookie: session.cookie } }
  assert.deepEqual(accounts.identify(req), session.user)
  assert.equal(req.teamScope, session.scope)
  const info = await call('session', session.cookie)
  assert.equal(info.scope, session.scope)
  assert.equal((await call('session', session.cookie + '; ' + session.cookie)).user, null)
  const out = await call('logout', session.cookie, {})
  assert.equal(out.user, null)
  assert.equal((await call('session', session.cookie)).user, null)
  const s2 = await login(undefined, undefined, 200, 'http://studio.example')
  assert.doesNotMatch(s2.header, /; Secure/)
  const later = Date.now() + 13 * 60 * 60 * 1000
  t.mock.method(Date, 'now', () => later)
  assert.equal((await call('session', s2.cookie)).user, null)
})

test('仅管理员可管理账号。禁用、改角色、撤销、重置均清理旧会话，保护本人账号', async (t) => {
  const { call, login, accounts, root } = await fixture(t)
  const admin = await login()
  const username = '开发组A'
  const input = { username, password: fresh() }
  for (const patch of [{ disabled: true }, { role: 'member' }, { password: fresh() }, { revoke: true }]) {
    await call('users/' + admin.user.id, admin.cookie, patch, 409)
  }
  for (const invalid of [
    { username: '../bad' },
    { role: 'unknown' },
    { password: input.password.slice(0, 2) },
  ]) {
    await call('users', admin.cookie, { ...input, ...invalid }, 400)
  }
  const added = await call('users', admin.cookie, input)
  const member = added.users.find((u) => u.username === username)
  assert.equal(member.role, 'member')
  assert.deepEqual(accounts.get(member.id), member)
  assert.equal(accounts.list().length, 2)
  const route = 'users/' + member.id
  await call('users', admin.cookie, { ...input, username: '开发组a' }, 409)
  const a = await login('开发组a', input.password)
  await call('users', a.cookie, undefined, 403)
  await call('users', a.cookie, input, 403)
  await call(route, a.cookie, { role: 'admin' }, 403)
  assert.deepEqual((await call('members', admin.cookie)).members, [{ id: member.id, username }])
  await call(route, admin.cookie, { disabled: true })
  assert.equal((await call('session', a.cookie)).user, null)
  assert.deepEqual((await call('members', admin.cookie)).members, [])
  await login(username, input.password, 401)
  await call(route, admin.cookie, { disabled: false })
  const b = await login(username, input.password)
  await call(route, admin.cookie, { role: 'admin' })
  assert.equal((await call('session', b.cookie)).user, null)
  const c = await login(username, input.password)
  assert.equal(c.user.role, 'admin')
  await call(route, admin.cookie, { revoke: true })
  assert.equal((await call('session', c.cookie)).user, null)
  const d = await login(username, input.password)
  const replacement = fresh()
  await call(route, admin.cookie, { role: 'member', password: replacement })
  assert.equal((await call('session', d.cookie)).user, null)
  await login(username, input.password, 401)
  const restarted = await fixture(t, {}, root)
  assert.equal((await restarted.login(username, replacement)).user.role, 'member')
})

test('用户修改密码先验旧密码，轮换当前标签并撤销所有其他会话', async (t) => {
  const { call, login, initial } = await fixture(t)
  const a = await login(),
    b = await login()
  const newPassword = fresh()
  await call('password', a.cookie, { currentPassword: fresh(), newPassword }, 401)
  await call('password', a.cookie, { currentPassword: initial, newPassword: initial }, 400)
  const changed = await call('password', a.cookie, { currentPassword: initial, newPassword })
  assert.notEqual(changed.scope, a.scope)
  for (const s of [a, b]) assert.equal((await call('session', s.cookie)).user, null)
  assert.deepEqual((await call('session', changed.cookie)).user, a.user)
  await login('admin', initial, 401)
  await login('admin', newPassword)
})

test('团队账号并发创建时按规范化名称去重，每个成员独立加盐', async (t) => {
  const { call, login, initial, root, accounts } = await fixture(t)
  const owner = await login()
  await Promise.all([
    call('users', owner.cookie, { username: 'Maker1', password: initial }),
    call('users', owner.cookie, { username: 'Maker2', password: initial }),
  ])
  assert.equal(accounts.list().length, 3)
  const { users } = JSON.parse(readFileSync(join(root, '.frameislet-accounts.json'), 'utf8'))
  assert.equal(new Set(users.map((row) => row.salt)).size, 3)
  assert.equal(new Set(users.map((row) => row.digest)).size, 3)
  const both = await Promise.all(
    ['owner', 'ＯＷＮＥＲ'].map((n) =>
      call('users', owner.cookie, { username: n, password: fresh() }, [200, 409]),
    ),
  )
  assert.equal(both.filter((r) => r.users).length, 1)
  assert.equal(accounts.list().length, 4)
})

test('账号服务限制短时失败尝试，窗口到期自动恢复', async (t) => {
  const { login } = await fixture(t)
  for (let i = 0; i < 8; i++) await login('admin', fresh(), 401)
  await login('ADMIN', undefined, 429)
  const later = Date.now() + 6 * 60 * 1000
  t.mock.method(Date, 'now', () => later)
  await login()
})
