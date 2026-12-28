import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { archive } from '../scripts/upgrade-kit.mjs'
import { offlineUpdate } from '../scripts/offline-update.mjs'

const script = readFileSync('scripts/update.sh', 'utf8')
const version = JSON.parse(readFileSync('package.json')).version
const name = 'frameislet-' + version + '-upgrade-from-1.18.0'
const hash = (b) => createHash('sha256').update(b).digest('hex')
function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'frameislet-update-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const cache = join(dir, 'output/team-offline')
  const deploy = join(cache, 'frameislet-1.18.0-linux-amd64')
  const target = join(deploy, '.frameislet-updates', name)
  const path = join(cache, name + '.tar.gz')
  const part = path + '.part'
  const bytes = archive(name, new Map([['compose.upgrade.yaml', Buffer.from('services: {}')]]))
  mkdirSync(deploy, { recursive: true })
  mkdirSync(join(dir, 'scripts'))
  const write = (file, body) => writeFileSync(join(dir, file), '#!/bin/bash\n' + body, { mode: 0o700 })
  const fixture = script.replace(/^expected=[a-f0-9]{64}$/m, 'expected=' + hash(bytes))
  writeFileSync(join(dir, 'scripts/update.sh'), fixture)
  write(
    'scripts/update-service.sh',
    'echo "$FRAMEISLET_UPDATE_VERSION $FRAMEISLET_UPGRADE_DIR $1" >> "$TRACE"',
  )
  write('docker', '[ "$1" == inspect ] && echo true')
  write('flock', '[ "$BUSY" != 1 ] || [ "$1" != -n ]')
  write('sleep', 'exit 0')
  write('curl', 'echo "unexpected download" >> "$TRACE"; exit 18')
  writeFileSync(join(deploy, '.env.team'), '')
  writeFileSync(join(deploy, 'compose.team.yaml'), '')
  const trace = join(dir, 'trace')
  const run = (args = [], extra = {}) =>
    spawnSync('bash', ['scripts/update.sh', ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: { PATH: dir + ':' + process.env.PATH, TRACE: trace, ...extra },
    })
  return { dir, cache, target, path, part, bytes, run, trace, write }
}

test('更新脚本固定当前版本、摘要和 HTTPS 下载位置，拒绝未知参数', (t) => {
  assert.ok(script.includes('\nversion=' + version + '\n'))
  assert.match(script, /^expected=[a-f0-9]{64}$/m)
  const { run, trace } = setup(t)
  assert.equal(run(['--help']).status, 0)
  assert.notEqual(run(['--force']).status, 0)
  assert.notEqual(run([], { BUSY: '1' }).status, 0)
  assert.equal(existsSync(trace), false)
})
test('单文件升级复用原脚本与镜像目录，默认只预检，校验无需 Docker', (t) => {
  const { dir, trace, bytes, write, target } = setup(t)
  const deploy = join(dir, 'output/team-offline/frameislet-1.18.0-linux-amd64')
  const file = join(dir, 'offline.sh')
  const text = (name) => readFileSync(join(dir, 'scripts', name), 'utf8')
  const pack = (kit) => offlineUpdate(version, text('update.sh'), text('update-service.sh'), kit)
  assert.throws(() => pack(Buffer.from('invalid')), /摘要不匹配/)
  const body = pack(bytes)
  writeFileSync(file, body)
  write(
    'docker',
    `[[ "$1" == inspect ]] || exit 2
if [[ $3 == *config_files* ]]; then
  echo "$ORIGINAL/compose.team.yaml,$ORIGINAL/compose.host.yaml"
else
  echo true
fi`,
  )
  const run = (...args) =>
    spawnSync('bash', [file, ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: { PATH: dir + ':' + process.env.PATH, TRACE: trace, ORIGINAL: deploy },
    })
  const verify = run('--verify')
  assert.equal(verify.status, 0, verify.stderr)
  assert.equal(existsSync(target), false)
  assert.notEqual(run('--force').status, 0)
  assert.notEqual(run('--check', '--apply').status, 0)
  assert.equal(existsSync(trace), false)
  const check = run()
  assert.equal(check.status, 0, check.stderr)
  assert.equal(readFileSync(trace, 'utf8'), version + ' ' + target + ' --check\n')
  const apply = run('--apply')
  assert.equal(apply.status, 0, apply.stderr)
  const actions = readFileSync(trace, 'utf8')
  assert.equal(actions, version + ' ' + target + ' --check\n' + version + ' ' + target + ' \n')
  writeFileSync(file, body.replace(bytes.toString('base64').slice(0, 12), 'AAAAAAAAAAAA'))
  assert.notEqual(run('--apply').status, 0)
  writeFileSync(file, body.slice(0, body.indexOf('FRAMEISLET_SUMS')))
  assert.notEqual(run('--apply').status, 0)
  assert.equal(readFileSync(trace, 'utf8'), actions)
})
test('中断后使用原分片续传，下载模式不执行部署，预检和正式更新复用完整包', (t) => {
  const { dir, target, path, part, bytes, run, trace, write } = setup(t)
  writeFileSync(join(dir, 'payload'), bytes)
  write(
    'curl',
    `set -e
[[ " $* " == *" -C - "* && "$*" == *"https://github.com/crusader-initial/frameislet/releases/"* ]] || exit 99
while [[ $1 != -o ]]; do shift; done
if [[ ! -s $2 ]]; then head -c 50 "$PAYLOAD" > "$2"; exit 18; fi
tail -c +51 "$PAYLOAD" >> "$2"`,
  )
  const first = run(['--download-only'], { PAYLOAD: join(dir, 'payload') })
  assert.equal(first.status, 0, first.stderr)
  assert.equal(existsSync(part) || existsSync(target) || existsSync(trace), false)
  assert.deepEqual(readFileSync(path), bytes)
  const check = run(['--check'])
  assert.equal(check.status, 0, check.stderr)
  assert.equal(run().status, 0)
  assert.equal(
    readFileSync(trace, 'utf8'),
    version + ' ' + target + ' --check\n' + version + ' ' + target + ' \n',
  )
  writeFileSync(join(target, 'extra'), 'x')
  assert.notEqual(run().status, 0)
  assert.equal(readFileSync(trace, 'utf8').trim().split('\n').length, 2)
})
test('损坏下载被隔离，校验失败和链接路径不会执行部署', (t) => {
  const { path, cache, target, part, run, trace, bytes, write } = setup(t)
  write('curl', 'while [[ $1 != -o ]]; do shift; done; echo bad > "$2"')
  writeFileSync(path, 'bad')
  assert.notEqual(run().status, 0)
  assert.ok(readdirSync(cache).some((s) => s.includes('.invalid.')))
  assert.equal(existsSync(trace) || existsSync(target), false)
  writeFileSync(path, bytes)
  symlinkSync(path, part)
  assert.notEqual(run().status, 0)
  assert.equal(existsSync(trace), false)
  assert.deepEqual(readFileSync(path), bytes)
})
