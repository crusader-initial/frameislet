import test from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  existsSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { unzipSync, zipSync } from 'fflate'
import { paths, inspect, release, verify } from './release.mjs'

test('识别敏感内容且报错不输出匹配值', () => {
  const fake = 'only-for-unit-tests'
  for (const s of [
    [10, 1, 2, 3].join('.'),
    [172, 16, 0, 1].join('.'),
    [192, 168, 1, 1].join('.'),
    'https://' + 'service.internal',
    ['', 'Users', fake].join('/'),
    'xyq-' + '1'.repeat(14),
    'https://' + fake + ':test@example.org',
    'Bearer ' + fake,
    ['H3_API_KEY', fake].join('='),
    JSON.stringify({ key: fake }),
    'sk-' + fake,
    '-----BEGIN ' + 'PRIVATE KEY-----',
    'data:video/mp4;base64,' + 'a'.repeat(30),
    'a'.repeat(2090),
    '\0',
  ]) {
    assert.throws(
      () => inspect('file', Buffer.from('line\n' + s)),
      (e) => e.message.startsWith('file') && !e.message.includes(s),
    )
  }
  assert.doesNotThrow(() =>
    inspect('file', Buffer.from('H3_BASE=http://127.0.0.1:18802\nH3_API_KEY=\n^10.6.0')),
  )
  assert.doesNotThrow(() => inspect('file', Buffer.from("['H3_API_KEY=', 'H3_MODEL=']")))
  assert.throws(() => inspect('file', Buffer.from([0xff])), /UTF-8/)
  assert.throws(() => inspect('docs/preview.png', Buffer.from('other-image')), /预览图/)
  assert.throws(() => inspect('.env.example', Buffer.from('H3_BASE=https://studio.example.org')), /公开默认/)
})

// Use synthetic files so tests never read any local projects or user settings.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'canvas-release-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (name, content) => {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), content)
  }
  const pkg = { name: 'frameislet', version: '0.0.0' }
  for (const name of paths) write(name, 'export {}')
  write('package.json', JSON.stringify(pkg))
  write(
    'package-lock.json',
    JSON.stringify({ version: pkg.version, lockfileVersion: 3, packages: { '': pkg } }),
  )
  write('docs/preview.png', readFileSync(new URL('../docs/preview.png', import.meta.url)))
  write('shared/cases.json', readFileSync(new URL('../shared/cases.json', import.meta.url)))
  write('.env.example', readFileSync(new URL('../.env.example', import.meta.url)))
  const archive = join(root, 'output', 'release', 'frameislet-0.0.0-source.zip')
  return { root, archive, write }
}

test('只收录白名单，检查无落盘，压缩包可复现且核对文件与摘要', (t) => {
  const { root, archive, write } = fixture(t)
  for (const name of [
    '.env',
    '.h3-settings.json',
    '.frameislet-video-accounts.json',
    'data/jobs/job.json',
    'public/samples/sample.png',
    'scripts/episode.mjs',
    'scripts/other.mjs',
    'src/local.ts',
    'docs/LOCAL.md',
    'debug.log',
  ]) {
    assert.ok(!paths.includes(name))
    write(name, 'private')
  }
  release(root, '--check')
  assert.ok(!existsSync(archive))
  release(root)
  const bytes = readFileSync(archive)
  const files = unzipSync(bytes)
  assert.deepEqual(
    Object.keys(files),
    paths.map((name) => 'frameislet-0.0.0/' + name),
  )
  assert.ok(!Object.values(files).some((value) => Buffer.from(value).includes('private')))
  release(root)
  assert.deepEqual(readFileSync(archive), bytes)
  release(root, '--verify')
  appendFileSync(archive, 'extra')
  assert.throws(() => release(root, '--verify'), /不一致/)
  release(root)
  appendFileSync(archive + '.sha256', 'changed')
  assert.throws(() => release(root, '--verify'), /不一致/)
  release(root)
  write('README.md', 'different')
  assert.throws(() => release(root, '--verify'), /不一致/)
})

test('解包复核拒绝包内夹带、漏项和等长替换', () => {
  const source = { id: 'test', files: new Map([['a', Buffer.from('A')]]) }
  const a = { 'test/a': Buffer.from('A') }
  assert.throws(() => verify(zipSync({ ...a, extra: Buffer.alloc(0) }), source), /额外/)
  assert.throws(() => verify(zipSync({}), source), /缺少/)
  assert.throws(() => verify(zipSync({ 'test/a': Buffer.from('B') }), source), /不一致/)
})

test('阻止未经审核的演示文本与非标准依赖来源', (t) => {
  const { root, write } = fixture(t)
  write('docs/preview.png', readFileSync(new URL('../docs/preview.png', import.meta.url)))
  write('shared/cases.json', '[]')
  assert.throws(() => release(root, '--check'), /提示词/)
  const pkg = JSON.parse(readFileSync(join(root, 'package.json')))
  write(
    'package-lock.json',
    JSON.stringify({
      version: pkg.version,
      lockfileVersion: 3,
      packages: { '': pkg, 'node_modules/a': { resolved: 'file:a' } },
    }),
  )
  assert.throws(() => release(root, '--check'), /锁文件/)
})

test('禁止通过符号链接引入其他目录中的文件', { skip: process.platform === 'win32' }, (t) => {
  const { root } = fixture(t)
  const path = join(root, 'README.md')
  rmSync(path)
  symlinkSync('LICENSE', path)
  assert.throws(() => release(root, '--check'), /符号链接/)
})

test('锁文件顶层与根包必须和发布版本一致', (t) => {
  const { root, write } = fixture(t)
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json')))
  for (const entry of [lock, lock.packages['']]) {
    entry.version = '0.0.1'
    write('package-lock.json', JSON.stringify(lock))
    assert.throws(() => release(root, '--check'), /同步 package-lock/)
    entry.version = '0.0.0'
  }
})

// Keep validation in the ordinary test suite, including the tagged release job.
test('团队部署脚本语法和 CI Compose 配置', { skip: process.platform === 'win32' }, () => {
  for (const script of ['team-node', 'team-start', 'team-offline']) {
    execFileSync('bash', ['-n', 'scripts/' + script + '.sh'])
  }
  if (process.env.GITHUB_ACTIONS === 'true') {
    execFileSync('docker', [
      'compose',
      '--env-file',
      '.env.team.example',
      '-f',
      'compose.team.yaml',
      'config',
      '--quiet',
    ])
  }
})

test('离线部署拒绝损坏的缓存包，保留原文件且不解压', { skip: process.platform === 'win32' }, (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-download-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'scripts'))
  const cache = join(root, 'output/team-offline')
  mkdirSync(cache, { recursive: true })
  const script = readFileSync('scripts/team-offline.sh', 'utf8')
  writeFileSync(join(root, 'scripts/team-offline.sh'), script)
  const name = 'frameislet-' + script.match(/^version=([\d.]+)$/m)[1] + '-linux-amd64'
  const file = join(cache, name + '.tar.gz')
  writeFileSync(file, 'incomplete')
  const check = spawnSync('bash', ['scripts/team-offline.sh', '--check'], { cwd: root, encoding: 'utf8' })
  assert.equal(check.status, 1)
  assert.match(check.stderr, /SHA-256/)
  assert.equal(readFileSync(file, 'utf8'), 'incomplete')
  assert.equal(existsSync(join(cache, name)), false)
})
