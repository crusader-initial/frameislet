import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, renameSync, rmSync, statfsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { diskSpace } from '../server/diskSpace.mjs'

const GiB = 1024 ** 3
const stats = { blocks: 80n, bsize: BigInt(GiB), bfree: 20n, bavail: 18n }

test('数据盘可用容量排除系统预留块，使用量按实际占用计算', async () => {
  const result = await diskSpace('volume', async (path, options) => {
    assert.equal(path, 'volume')
    assert.deepEqual(options, { bigint: true })
    return stats
  })
  assert.deepEqual(result, {
    totalBytes: 80 * GiB,
    usedBytes: 60 * GiB,
    availableBytes: 18 * GiB,
    level: 'ok',
  })
  for (const field of [{ blocks: 0n }, { bsize: 0n }, { bfree: 99n }, { bavail: 21n }])
    await assert.rejects(
      diskSpace('volume', () => ({ ...stats, ...field })),
      /不可用/,
    )
})

test('数据盘在 5 GiB、1 GiB 时分别提醒和告急，无可用块时显示零', async () => {
  for (const [value, expected] of [
    [6, 'ok'],
    [5, 'low'],
    [2, 'low'],
    [1, 'critical'],
    [0, 'critical'],
    [-1, 'critical'],
  ]) {
    const result = await diskSpace('volume', () => ({ ...stats, bavail: BigInt(value) }))
    assert.equal(result.level, expected)
    assert.equal(result.availableBytes, Math.max(value, 0) * GiB)
  }
})

async function start(t, mode) {
  const home = mkdtempSync(join(tmpdir(), 'frameislet-disk-test-'))
  const dir = join(home, 'volume')
  const password = randomUUID() + 'J8'
  const server = spawn(process.execPath, ['server/index.mjs'], {
    env: {
      PATH: process.env.PATH,
      HOME: home,
      PORT: '0',
      H3_DATA: dir,
      FRAMEISLET_MODE: mode,
      FRAMEISLET_ADMIN_PASSWORD: password,
    },
  })
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const done = once(server, 'exit')
      server.kill()
      await done
    }
    rmSync(home, { recursive: true, force: true })
  })
  let log = ''
  server.stderr.on('data', (s) => (log += s))
  const origin = await new Promise((resolve, reject) => {
    server.stdout.once('data', (s) => resolve(String(s).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]))
    server.once('exit', () => reject(Error(log)))
  })
  assert.ok(origin, log)
  async function request(path, expected, auth = {}, body) {
    const res = await fetch(origin + '/api/' + path, {
      headers: { origin, 'X-Canvas': '1', 'Content-Type': 'application/json', ...auth },
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
    })
    const result = await res.json()
    assert.equal(res.status, expected, path + ' ' + (result.error || ''))
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.ok(!JSON.stringify(result).includes(home))
    if (path === 'team/login')
      return { cookie: res.headers.get('set-cookie').split(';')[0], 'X-FrameIslet-Scope': result.scope }
    return result
  }
  return { request, password, dir }
}

test('个人模式只读取服务数据盘，不接受路径参数，读取失败时不泄露目录', async (t) => {
  const { request, dir } = await start(t, 'personal')
  const disk = await request('storage/disk', 200)
  assert.deepEqual(Object.keys(disk).sort(), ['availableBytes', 'level', 'totalBytes', 'usedBytes'])
  const fs = statfsSync(dir)
  assert.equal(disk.totalBytes, fs.blocks * fs.bsize)
  assert.ok(disk.availableBytes >= 0 && disk.availableBytes + disk.usedBytes <= disk.totalBytes)
  await request('storage/disk?path=/', 400)
  renameSync(dir, dir + '-unmounted')
  const unavailable = await request('storage/disk', 503)
  assert.match(unavailable.error, /暂时无法读取/)
  renameSync(dir + '-unmounted', dir)
  await request('storage/disk', 200)
})

test('团队成员和管理员登录后可看同一数据盘，个人配额和共享链接独立受限', async (t) => {
  const { request, password } = await start(t, 'team')
  await request('storage/disk', 401)
  const admin = await request('team/login', 200, {}, { username: 'admin', password })
  const { users } = await request('team/users', 200, admin, { username: 'editor', password, quotaMiB: 1 })
  const member = await request('team/login', 200, {}, { username: 'editor', password })
  const a = await request('storage/disk', 200, admin)
  const b = await request('storage/disk', 200, member)
  assert.equal(a.totalBytes, b.totalBytes)
  assert.equal((await request('storage/quota', 200, member)).limitBytes, 1024 ** 2)
  assert.ok(!('limitBytes' in b))
  await request('storage/disk', 401, { ...member, 'X-FrameIslet-Scope': 'stale' })
  const { outgoing } = await request('team/shares', 200, admin, {
    memberId: users.find((u) => u.username === 'editor').id,
    projectId: (await request('state', 200, admin)).graph.id,
    permission: 'edit',
  })
  await request('storage/disk', 403, { ...member, 'X-FrameIslet-Share': outgoing[0].id })
})
