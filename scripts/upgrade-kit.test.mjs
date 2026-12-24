import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { archive, overlay, runtime } from './upgrade-kit.mjs'

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'frameislet-test-upgrade-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('升级包仅接纳白名单内实际引用的服务模块，拒绝遗漏模块和新增运行依赖', () => {
  const files = new Map([
    ['server/index.mjs', Buffer.from("import './app.mjs'")],
    ['server/app.mjs', Buffer.from("import '../shared/graph.mjs'")],
    ['shared/graph.mjs', Buffer.from("import 'node:crypto'")],
    ['shared/cases.json', Buffer.from('[]')],
    ['shared/private.mjs', Buffer.from('unused')],
    ['.env.team', Buffer.from('private')],
    ['public/samples/example.png', Buffer.from('private')],
  ])
  assert.deepEqual(
    [...runtime(files).keys()],
    ['server/index.mjs', 'server/app.mjs', 'shared/graph.mjs', 'shared/cases.json'],
  )
  for (const source of [
    "import './missing.mjs'",
    "import '../config.mjs'",
    "import 'other-package'",
    "await import('@noble/hashes/utils')",
  ]) {
    files.set('server/app.mjs', Buffer.from(source))
    assert.throws(() => runtime(files), /发布清单|运行依赖/)
  }
})

test('升级包可重复生成，系统 tar 可解开，文件名不能越出版本目录', (t) => {
  const dir = temp(t)
  const files = new Map([
    ['server/index.mjs', Buffer.from('example')],
    ['dist/assets/main.js', Buffer.alloc(512)],
  ])
  const first = archive('test', files)
  assert.deepEqual(first, archive('test', new Map([...files].reverse())))
  assert.throws(() => archive('test', new Map([['../private', Buffer.alloc(0)]])), /范围/)
  execFileSync('tar', ['-xzf', '-', '-C', dir], { input: first })
  const sums = readFileSync(join(dir, 'test/SHA256SUMS'), 'utf8')
  for (const [name, data] of files) {
    assert.deepEqual(data, readFileSync(join(dir, 'test', name)))
    assert.ok(sums.includes(createHash('sha256').update(data).digest('hex') + '  ' + name + '\n'))
  }
})

test('只解析 Compose 合并结果，保留全部旧网络覆盖项和原数据卷，新增挂载均只读', (t) => {
  const cwd = temp(t)
  const options = {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, FRAMEISLET_UPGRADE_DIR: cwd },
  }
  if (spawnSync('docker', ['compose', 'version'], options).status !== 0)
    return t.skip('未安装 Docker Compose')
  writeFileSync(
    join(cwd, 'base.yaml'),
    'name: test-kit\nservices:\n  frameislet:\n    image: frameislet-pilot:1.18.0-amd64\n    volumes: ["team-data:/app/data"]\nvolumes:\n  team-data:\n',
  )
  writeFileSync(join(cwd, 'host.yaml'), 'services:\n  frameislet:\n    network_mode: host\n')
  writeFileSync(
    join(cwd, 'lan.yaml'),
    'services:\n  frameislet:\n    environment:\n      FRAMEISLET_BIND: "127.0.0.1"\n',
  )
  writeFileSync(join(cwd, 'compose.upgrade.yaml'), overlay)
  const config = (more = []) =>
    JSON.parse(
      execFileSync(
        'docker',
        [
          'compose',
          '-f',
          'base.yaml',
          '-f',
          'host.yaml',
          '-f',
          'lan.yaml',
          ...more,
          'config',
          '--format',
          'json',
        ],
        options,
      ),
    )
  const prev = config()
  const next = config(['-f', 'compose.upgrade.yaml'])
  const svc = next.services.frameislet
  const added = svc.volumes.filter((v) => v.type === 'bind')
  assert.equal(added.length, 6)
  assert.ok(
    added.every((v) => v.read_only === true && !v.bind?.create_host_path && v.source.startsWith(cwd + '/')),
  )
  assert.ok(added.every((v) => !v.target.startsWith('/app/data')))
  svc.volumes = svc.volumes.filter((v) => v.type !== 'bind')
  assert.deepEqual(next, prev)
})
