import { randomBytes, randomUUID, scrypt, scryptSync, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import express from 'express'
import { fail } from './store.mjs'

const derive = promisify(scrypt)
const work = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const salt = () => randomBytes(16).toString('hex')
const random = () => randomBytes(32).toString('base64url')
const sessionName = 'frameislet_session'
const lifetime = 12 * 60 * 60 * 1000
const retryWindow = 5 * 60 * 1000
const isRole = (role) => role === 'admin' || role === 'member'
const exposed = ({ id, username, role, disabled, quotaMiB = 0 }) => ({
  id,
  username,
  role,
  disabled,
  quotaMiB,
})
// Keep existing accounts unlimited until an administrator explicitly sets a limit.
const validQuota = (value) =>
  Number.isSafeInteger(value) && value >= 0 && Number.isSafeInteger(value * 1024 ** 2)
function checkQuota(value) {
  if (!validQuota(value)) fail('素材配额须为非负整数，单位 MiB，0 表示不限额')
}
const normalized = (s) => (typeof s === 'string' && s.length <= 160 ? s.trim().normalize('NFKC') : '')
const keyOf = (s) => normalized(s).toLowerCase()
const validName = (s) => /^[\p{L}\p{N}_.-]{2,48}$/u.test(s) && /[\p{L}\p{N}]/u.test(s)

function checkPassword(value) {
  if (
    typeof value !== 'string' ||
    value.length > 256 ||
    [...value].length < 12 ||
    [...value].length > 128 ||
    /[\p{Cc}\p{Cs}]/u.test(value) ||
    [/\p{L}/u, /\p{N}/u, /[^\p{L}\p{N}\s]/u].filter((pattern) => pattern.test(value)).length < 2
  )
    fail('密码须为 12 到 128 个字符，至少包含字母、数字和符号中的两类')
}

function checkRows(rows) {
  if (
    !Array.isArray(rows) ||
    !rows.every(
      (row) =>
        typeof row?.id === 'string' &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(row.id) &&
        normalized(row.username) === row.username &&
        validName(row.username) &&
        isRole(row.role) &&
        typeof row.disabled === 'boolean' &&
        (row.quotaMiB === undefined || validQuota(row.quotaMiB)) &&
        typeof row.salt === 'string' &&
        /^[a-f0-9]{32}$/.test(row.salt) &&
        typeof row.digest === 'string' &&
        /^[a-f0-9]{64}$/.test(row.digest),
    ) ||
    new Set(rows.map((r) => r.id)).size !== rows.length ||
    new Set(rows.map((r) => keyOf(r.username))).size !== rows.length ||
    !rows.some((r) => !r.disabled && r.role === 'admin')
  )
    fail('团队账号数据无效或缺少可用管理员，请从备份恢复', 503)
}

// One process owns this file. Persist salted verifiers only. Session tokens stay
// in memory, so restoring the directory never restores a browser session.
export function createAccounts(root, env = process.env, onDisabled = () => {}, onRoleChanged = () => {}) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const file = join(root, '.frameislet-accounts.json')
  const router = express.Router()
  const sessions = new Map()
  const attempts = new Map()
  let working = 0
  let rows
  function save(next) {
    checkRows(next)
    const tmp = file + '.' + randomUUID()
    try {
      writeFileSync(tmp, JSON.stringify({ version: 1, users: next }), {
        flag: 'wx',
        mode: 0o600,
        flush: true,
      })
      renameSync(tmp, file)
    } catch {
      rmSync(tmp, { force: true })
      fail('无法保存账号，请检查数据目录权限与磁盘空间', 503)
    }
    rows = next
  }
  let stored
  try {
    stored = readFileSync(file, 'utf8')
  } catch (e) {
    if (e.code !== 'ENOENT') fail('无法读取团队账号，请检查数据目录权限', 503)
  }
  if (stored !== undefined) {
    let doc
    try {
      doc = JSON.parse(stored)
    } catch {
      fail('团队账号记录损坏，请从备份恢复', 503)
    }
    if (doc?.version !== 1) fail('不支持的团队账号记录版本', 503)
    checkRows(doc.users)
    rows = doc.users
  } else {
    const username = normalized(env.FRAMEISLET_ADMIN_USER || 'admin')
    const path = env.FRAMEISLET_ADMIN_PASSWORD_FILE
    let initial = env.FRAMEISLET_ADMIN_PASSWORD
    if (path && initial) fail('初始管理员密码和密码文件只需设置一项')
    if (path) {
      try {
        initial = readFileSync(path, 'utf8').replace(/\r?\n$/, '')
      } catch {
        fail('无法读取 FRAMEISLET_ADMIN_PASSWORD_FILE')
      }
    }
    if (!initial) fail('首次启动团队模式请设置 FRAMEISLET_ADMIN_PASSWORD 或 FRAMEISLET_ADMIN_PASSWORD_FILE')
    if (!validName(username)) fail('初始管理员账号格式不正确')
    checkPassword(initial)
    const s = salt()
    const digest = scryptSync(initial, s, 32, work).toString('hex')
    save([{ id: randomUUID(), username, role: 'admin', disabled: false, salt: s, digest }])
  }

  const lookup = (id) => rows.find((r) => r.id === id)
  const byName = (key) => rows.find((r) => keyOf(r.username) === key)
  const get = (id) => {
    const row = lookup(id)
    return row && exposed(row)
  }
  const list = () => rows.map(exposed)

  function credentials(req) {
    const parts = (req.headers.cookie || '')
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s.startsWith(sessionName + '='))
    if (parts.length === 1) return parts[0].slice(sessionName.length + 1)
  }

  function identify(req) {
    req.teamScope = ''
    const token = credentials(req)
    const s = sessions.get(token)
    if (!s) return
    const user = get(s.id)
    if (!user || user.disabled || s.expires <= Date.now()) {
      sessions.delete(token)
      return
    }
    req.teamScope = s.scope
    return user
  }
  function authorize(req, admin = false) {
    const user = identify(req)
    if (!user) fail('请先登录团队账号', 401)
    if (admin && user.role !== 'admin') fail('需要团队管理员权限', 403)
    return user
  }
  function cookie(req) {
    return {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      secure:
        env.FRAMEISLET_SECURE_COOKIE === '1' ||
        req.secure ||
        req.headers.origin?.startsWith('https://') === true,
    }
  }
  function revoke(id) {
    for (const [token, s] of sessions) if (s.id === id) sessions.delete(token)
  }
  function issue(req, res, row) {
    sessions.delete(credentials(req))
    const now = Date.now()
    const current = []
    for (const [token, s] of sessions) {
      if (s.expires <= now) sessions.delete(token)
      else if (s.id === row.id) current.push(token)
    }
    if (current.length >= 8) sessions.delete(current[0])
    const token = random()
    const scope = random()
    sessions.set(token, { id: row.id, expires: now + lifetime, scope })
    res.cookie(sessionName, token, { ...cookie(req), maxAge: lifetime })
    res.json({ mode: 'team', user: exposed(row), scope })
  }

  // Reserve an attempt before the first await. Never trust client-supplied
  // forwarding headers for rate limits. Bound concurrent scrypt memory too.
  function reserve(req, key) {
    const now = Date.now()
    for (const [k, v] of attempts) if (v.until <= now) attempts.delete(k)
    const peer = 'peer:' + req.socket.remoteAddress
    if (attempts.size >= 8192 || attempts.get(key)?.count >= 8 || attempts.get(peer)?.count >= 100)
      fail('登录尝试过多，请在 5 分钟后重试', 429)
    for (const k of [peer, key]) {
      const state = attempts.get(k) || { count: 0, until: now + retryWindow }
      state.count++
      attempts.set(k, state)
    }
    return () => {
      attempts.delete(key)
      const remote = attempts.get(peer)
      if (remote && --remote.count === 0) attempts.delete(peer)
    }
  }
  async function hash(value, s) {
    if (working >= 4) fail('账号服务繁忙，请稍后重试', 429)
    working++
    try {
      return await derive(value, s, 32, work)
    } finally {
      working--
    }
  }
  async function secret(value) {
    checkPassword(value)
    const s = salt()
    return { salt: s, digest: (await hash(value, s)).toString('hex') }
  }
  async function verify(req, name, value, action) {
    const key = keyOf(name)
    const success = reserve(req, action + ':' + key)
    const row = byName(key)
    // Use the same work factor for unknown, disabled and active accounts.
    const input = typeof value === 'string' && value.length <= 256 ? value : ''
    const actual = await hash(input, row?.salt ?? salt())
    const matches = timingSafeEqual(actual, row ? Buffer.from(row.digest, 'hex') : Buffer.alloc(32))
    if (!matches || !row || row.disabled || lookup(row.id) !== row) fail('账号或密码错误', 401)
    success()
    return row
  }

  router.get('/session', (req, res) => {
    const user = identify(req)
    res.json({ mode: 'team', user: user ?? null, scope: req.teamScope })
  })
  router.post('/login', async (req, res) => {
    const row = await verify(req, req.body?.username, req.body?.password, 'login')
    issue(req, res, row)
  })
  router.post('/logout', (req, res) => {
    sessions.delete(credentials(req))
    res.clearCookie(sessionName, cookie(req))
    res.json({ mode: 'team', user: null, scope: '' })
  })
  router.post('/password', async (req, res) => {
    const user = authorize(req)
    const row = await verify(req, user.username, req.body?.currentPassword, 'change')
    if (req.body.currentPassword === req.body.newPassword) fail('新密码应与原密码不同')
    const next = { ...row, ...(await secret(req.body.newPassword)) }
    authorize(req)
    if (lookup(user.id) !== row) fail('账号已变化，请重新登录', 409)
    save(rows.map((r) => (r === row ? next : r)))
    revoke(row.id)
    issue(req, res, next)
  })
  router.get('/members', (req, res) => {
    const user = authorize(req)
    res.json({
      members: rows
        .filter((r) => r.id !== user.id && !r.disabled)
        .map(({ id, username }) => ({ id, username })),
    })
  })
  const usersPath = '/users'
  router.get(usersPath, (req, res) => {
    authorize(req, true)
    res.json({ users: list() })
  })
  router.post(usersPath, async (req, res) => {
    authorize(req, true)
    const username = normalized(req.body?.username)
    const role = req.body?.role ?? 'member'
    const { quotaMiB = 0 } = req.body || {}
    checkQuota(quotaMiB)
    if (!validName(username)) fail('账号须为 2 到 48 个字符，使用文字、数字和 ._-，含至少一个文字或数字')
    if (!isRole(role)) fail('无效的账号角色')
    const data = await secret(req.body?.password)
    authorize(req, true)
    if (byName(keyOf(username))) fail('账号已存在', 409)
    save([...rows, { id: randomUUID(), username, role, disabled: false, quotaMiB, ...data }])
    res.json({ users: list() })
  })
  router.post(usersPath + '/:id', async (req, res) => {
    const admin = authorize(req, true)
    const prev = lookup(req.params.id)
    if (!prev) fail('账号不存在', 404)
    const { password, role, disabled, revoke: invalidate, quotaMiB } = req.body || {}
    const quotaOnly = quotaMiB !== undefined && Object.keys(req.body).length === 1
    if (admin.id === prev.id && !quotaOnly)
      fail('只能在成员管理中修改自己的素材配额，请在个人账号中改密', 409)
    if (quotaMiB !== undefined) checkQuota(quotaMiB)
    if (role !== undefined && !isRole(role)) fail('无效的账号角色')
    if (disabled !== undefined && typeof disabled !== 'boolean') fail('无效的账号状态')
    if (
      password === undefined &&
      role === undefined &&
      disabled === undefined &&
      invalidate !== true &&
      quotaMiB === undefined
    )
      fail('未指定修改内容')
    const next = { ...prev }
    if (quotaMiB !== undefined) next.quotaMiB = quotaMiB
    if (role !== undefined) next.role = role
    if (disabled !== undefined) next.disabled = disabled
    if (password !== undefined) Object.assign(next, await secret(password))
    authorize(req, true)
    if (lookup(prev.id) !== prev) fail('账号已变化，请刷新后重试', 409)
    save(rows.map((r) => (r === prev ? next : r)))
    // Quota changes take effect on the next write, including in an ongoing import.
    if (!quotaOnly) revoke(prev.id)
    if (next.disabled && !prev.disabled) onDisabled(prev.id)
    if (next.role !== prev.role) onRoleChanged(prev.id)
    res.json({ users: list() })
  })
  return { router, identify, list, get }
}
