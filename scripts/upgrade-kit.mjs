// Optional overlay for the published 1.18.0 linux/amd64 team image.
// Packaging never contacts Docker and never reads workspace or sample files.
import { createHash, randomUUID } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { zipSync } from 'fflate'
import ts from 'typescript'
import { build } from 'vite'
import { collect, inspect } from './release.mjs'

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const mounts = [
  'server',
  'shared',
  'dist/assets',
  'dist/index.html',
  'dist/mark.svg',
  'dist/frameislet-import.zip',
]
export const overlay = [
  'services:',
  '  frameislet:',
  '    volumes:',
  ...mounts.flatMap((path) => [
    '      - type: bind',
    '        source: "${FRAMEISLET_UPGRADE_DIR:?Set FRAMEISLET_UPGRADE_DIR}/' + path + '"',
    '        target: /app/' + path,
    '        read_only: true',
    '        bind:',
    '          create_host_path: false',
  ]),
  '',
].join('\n')

// Follow runtime imports instead of copying all of shared/. Frontend-only
// dependencies are bundled by Vite, not required in the old container.
export function runtime(files) {
  const result = new Map()
  function include(name) {
    if (result.has(name)) return
    if (!/^(?:server|shared)\/[\w-]+\.mjs$/.test(name) || !files.has(name))
      throw Error('运行文件不在发布清单中 ' + name)
    const bytes = files.get(name)
    result.set(name, bytes)
    for (const { fileName } of ts.preProcessFile(bytes.toString(), true, true).importedFiles) {
      if (fileName.startsWith('node:') || ['express', '@zip.js/zip.js/index-native.js'].includes(fileName))
        continue
      if (name === 'server/index.mjs' && fileName === 'vite') continue // --dev branch only
      if (!fileName.startsWith('.')) throw Error('旧镜像缺少运行依赖 ' + fileName)
      include(posix.join(posix.dirname(name), fileName))
    }
  }
  include('server/index.mjs')
  if (!files.has('shared/cases.json')) throw Error('缺少示例清单')
  result.set('shared/cases.json', files.get('shared/cases.json'))
  return result
}

function checked(dir, name, expected) {
  const path = join(dir, name)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (
    !stat?.isFile() ||
    stat.size !== expected.length ||
    realpathSync(path) !== path ||
    !expected.equals(readFileSync(path))
  )
    throw Error(name + ' 与公开源码不符，请执行 npm run build 后重试')
  return expected
}

async function frontend(root, files) {
  // Build a reference bundle using only reviewed inputs. Never walk dist:
  // local sample clips, extra chunks and public files must not be published.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'frameislet-upgrade-')))
  try {
    for (const [file, bytes] of files) {
      if (!/^(?:src\/|shared\/|public\/mark\.svg$|(?:index\.html|tsconfig\.json|package\.json)$)/.test(file))
        continue
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      writeFileSync(join(dir, file), bytes)
    }
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir')
    const built = await build({
      root: dir,
      configFile: false,
      envFile: false,
      logLevel: 'silent',
      build: { write: false },
    })
    const result = new Map()
    const packages = new Set()
    for (const entry of built.output) {
      if (!/^(?:index\.html|assets\/[\w-]+\.(?:js|css))$/.test(entry.fileName))
        throw Error('前端构建包含未审核的文件类型')
      const name = 'dist/' + entry.fileName
      const expected = Buffer.from(entry.type === 'chunk' ? entry.code : entry.source)
      result.set(name, checked(root, name, expected))
      if (entry.type === 'chunk')
        for (const id of Object.keys(entry.modules)) {
          const pkg = id.split('/node_modules/').at(-1)
          if (!id.includes('/node_modules/')) continue
          const name = pkg
            .split('/')
            .slice(0, pkg.startsWith('@') ? 2 : 1)
            .join('/')
          if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name)) throw Error('无法识别前端依赖')
          packages.add(name)
        }
    }
    if (!result.has('dist/index.html')) throw Error('缺少前端入口')
    result.set('dist/mark.svg', checked(root, 'dist/mark.svg', files.get('public/mark.svg')))
    const extension = [
      'manifest.json',
      'open.js',
      'popup.html',
      'popup.css',
      'popup.js',
      'capture.js',
      'transfer.js',
    ]
    const entries = Object.fromEntries(
      extension.map((name) => [name, files.get('extensions/frameislet-import/' + name)]),
    )
    const zip = Buffer.from(zipSync(entries, { level: 9, mtime: new Date(2000, 0, 1) }))
    result.set('dist/frameislet-import.zip', checked(root, 'dist/frameislet-import.zip', zip))
    for (const pkg of [...packages].sort()) {
      const dir = join(root, 'node_modules', pkg)
      const path = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENSE.TXT', 'LICENSE-MIT']
        .map((n) => join(dir, n))
        .find((p) => lstatSync(p, { throwIfNoEntry: false })?.isFile())
      if (!path || realpathSync(path) !== path) throw Error('缺少许可文件 ' + pkg)
      const license = readFileSync(path)
      const name = 'licenses/' + pkg.replace('/', '-') + '.txt'
      inspect(name, license)
      result.set(name, license)
    }
    return result
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// A fixed regular-file ustar subset keeps local uid, username, xattrs and
// timestamps out of the kit and works with the target's stock tar command.
export function archive(id, files) {
  const entries = [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  entries.push([
    'SHA256SUMS',
    Buffer.from(entries.map(([name, bytes]) => digest(bytes) + '  ' + name + '\n').join('')),
  ])
  const parts = []
  for (const [name, bytes] of entries) {
    const path = id + '/' + name
    if (
      path.length > 99 ||
      !path.split('/').every((p) => /^[\w@-][\w@.-]*$/.test(p)) ||
      bytes.length > 32 * 1024 ** 2
    )
      throw Error('升级包条目超出允许范围')
    const header = Buffer.alloc(512)
    const octal = (value, offset, width = 8) =>
      header.write(value.toString(8).padStart(width - 1, '0') + '\0', offset)
    header.write(path)
    octal(0o644, 100)
    octal(0, 108)
    octal(0, 116)
    octal(bytes.length, 124, 12)
    octal(946684800, 136, 12)
    header.fill(32, 148, 156)
    header.write('0', 156)
    header.write('ustar\0' + '00', 257)
    octal(
      header.reduce((a, b) => a + b, 0),
      148,
      7,
    )
    parts.push(header, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512))
  }
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]), { level: 9 })
}

export async function upgrade(root, check = false) {
  root = realpathSync(root)
  const source = collect(root)
  const id = source.id + '-upgrade-from-1.18.0'
  const files = runtime(source.files)
  for (const [name, bytes] of await frontend(root, source.files)) files.set(name, bytes)
  files.set('compose.upgrade.yaml', Buffer.from(overlay))
  files.set('UPGRADE.md', source.files.get('docs/UPGRADE.md'))
  files.set('LICENSE', source.files.get('LICENSE'))
  const bytes = archive(id, files)
  const name = id + '.tar.gz'
  const checksum = Buffer.from(digest(bytes) + '  ' + name + '\n')
  const output = join(root, 'output', 'release')
  if (!check) {
    for (const dir of [dirname(output), output]) {
      mkdirSync(dir, { recursive: true })
      if (realpathSync(dir) !== dir) throw Error('输出目录不能是符号链接')
    }
    for (const [path, data] of [
      [name, bytes],
      [name + '.sha256', checksum],
    ]) {
      const temp = join(output, path + '.' + randomUUID())
      writeFileSync(temp, data, { flag: 'wx' })
      renameSync(temp, join(output, path))
    }
  }
  checked(output, name, bytes)
  checked(output, name + '.sha256', checksum)
  return 'output/release/' + name + ' · ' + bytes.length + ' bytes\n' + checksum.toString().trim()
}
const here = fileURLToPath(import.meta.url)
if (process.argv[1] && resolve(process.argv[1]) === here) {
  try {
    if (process.argv.length > 3 || (process.argv[2] && process.argv[2] !== '--verify'))
      throw Error('用法 node scripts/upgrade-kit.mjs [--verify]')
    console.log(await upgrade(dirname(dirname(here)), process.argv[2] === '--verify'))
  } catch (error) {
    console.error(error.code ? '升级包检查失败 ' + error.code : error.message)
    process.exitCode = 1
  }
}
