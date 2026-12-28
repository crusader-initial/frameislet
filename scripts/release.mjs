import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { zipSync, unzipSync } from 'fflate'

// New source files require an explicit review. No globbing or Git history.
export const paths = [
  'shared/videoAccounts.mjs',
  'server/videoDiscovery.mjs',
  'server/personalVideos.mjs',
  'src/PersonalVideos.tsx',
  'src/ModelPicker.tsx',
  'src/VideoConnection.tsx',
  'src/PlatformAccount.tsx',
  'server/videoPlatforms.mjs',
  'tests/video-platforms.test.mjs',
  'src/personal-videos.css',
  'tests/personal-videos.test.mjs',
  'tests/video-discovery.test.mjs',
  'shared/profileLimits.mjs',
  'shared/videoModes.mjs',
  'shared/videoRoles.mjs',
  'src/ShotChoice.tsx',
  'src/ProfileLimits.tsx',
  'src/shotRouting.ts',
  'src/connectionLimits.ts',
  'tests/profile-limits.test.mjs',
  'tests/video-modes.test.mjs',
  'server/xyq.mjs',
  'server/xyqBilling.mjs',
  'src/XyqCredits.tsx',
  'src/ChannelCosts.tsx',
  'src/channel-costs.css',
  'tests/xyq-shared.test.mjs',
  'tests/xyq-transport.test.mjs',
  'tests/xyq-billing.test.mjs',
  'shared/videoPricing.mjs',
  'server/happywan.mjs',
  'server/diskSpace.mjs',
  'src/DiskSpace.tsx',
  'src/disk-space.css',
  'tests/disk-space.test.mjs',
  'tests/happywan.test.mjs',
  'tests/multimodal.test.mjs',
  'tests/videoPricing.test.mjs',
  'shared/providers.mjs',
  'server/cloudVideo.mjs',
  'server/comfy.mjs',
  'shared/ltxWorkflow.mjs',
  'src/ltx.ts',
  'tests/ltx-workflow.test.mjs',
  'tests/comfy.test.mjs',
  'tests/ltx-protocol.test.mjs',
  'src/VideoChoice.tsx',
  'src/video-choice.css',
  'tests/model-choice.test.mjs',
  'tests/cloud-video.test.mjs',
  'tests/providers.test.mjs',
  'docs/IMPORT.md',
  'docs/UPGRADE.md',
  'scripts/update.sh',
  'scripts/update-service.sh',
  'scripts/offline-update.mjs',
  'tests/update.test.mjs',
  'tests/update-service.test.mjs',
  'scripts/upgrade-kit.mjs',
  'scripts/upgrade-kit.test.mjs',
  'shared/transfer.mjs',
  'shared/legacyTransfer.mjs',
  'shared/importSource.mjs',
  'src/ImportCenter.tsx',
  'src/OfflineImport.tsx',
  'src/import-center.css',
  'tests/quota.test.mjs',
  'tests/transfer.test.mjs',
  'tests/importSource.test.mjs',
  'tests/extension-import.test.mjs',
  'scripts/import-kit.mjs',
  'scripts/extension.mjs',
  'server/importChunks.mjs',
  'extensions/frameislet-import/manifest.json',
  'extensions/frameislet-import/popup.js',
  'extensions/frameislet-import/popup.css',
  'extensions/frameislet-import/popup.html',
  'extensions/frameislet-import/transfer.js',
  'extensions/frameislet-import/capture.js',
  'extensions/frameislet-import/open.js',
  'extensions/frameislet-import/README.md',
  '.env.team.example',
  'compose.team.yaml',
  'docs/TEAM.md',
  'docs/nginx.team.conf',
  'scripts/team-start.sh',
  'scripts/team-node.sh',
  'scripts/team-offline.sh',
  'server/accounts.mjs',
  'server/dispatch.mjs',
  'server/shares.mjs',
  'server/workspace.mjs',
  'src/TeamPanel.tsx',
  'src/team.ts',
  'src/team.css',
  'src/SharedViewer.tsx',
  'src/shared-view.css',
  'tests/accounts.test.mjs',
  'tests/dispatch.test.mjs',
  'tests/team.test.mjs',
  'shared/trials.mjs',
  'src/TrialSetup.tsx',
  'src/trial-setup.css',
  'src/TrialMatrix.tsx',
  'src/trial-matrix.css',
  'tests/trials.test.mjs',
  'server/catalogUsage.mjs',
  'src/CatalogUsage.tsx',
  'src/catalog-usage.css',
  'tests/catalogUsage.test.mjs',
  'shared/storyboard.mjs',
  'src/Storyboard.tsx',
  'tests/storyboard.test.mjs',
  'src/storyboard.css',
  'tests/recovery.test.mjs',
  'server/restoreMedia.mjs',
  'src/StorageWarnings.tsx',
  'src/storage-warnings.css',
  'tests/restore-integrity.test.mjs',
  'src/SaveWarning.tsx',
  'src/save-warning.css',
  'src/VideoAdapters.tsx',
  'src/video-adapters.css',
  'shared/videoLimits.mjs',
  'tests/videoPlugins.test.mjs',
  '.github/workflows/verify.yml',
  'shared/templatePackage.mjs',
  'tests/templatePackage.test.mjs',
  'src/PromptLibrary.tsx',
  'src/presets.css',
  'shared/presets.mjs',
  'tests/presets.test.mjs',
  'src/Marker.tsx',
  'src/rooms.css',
  'tests/roomHistory.test.mjs',
  'src/Impact.tsx',
  'src/impact.css',
  'shared/dependencies.mjs',
  'tests/dependencies.test.mjs',
  'server/restoreShot.mjs',
  'src/RestoreShot.tsx',
  'tests/restoreShot.test.mjs',
  'src/rework.css',
  'shared/rework.mjs',
  'tests/rework.test.mjs',
  'shared/episode.mjs',
  'src/Episode.tsx',
  'src/episode.css',
  'tests/episode.test.mjs',
  'src/ReworkList.tsx',
  'tests/storage-repair.test.mjs',
  'src/ImageStudio.tsx',
  'src/image-studio.css',
  'src/useImages.ts',
  'shared/imageResults.mjs',
  'tests/imageResults.test.mjs',
  'tests/paint.test.mjs',
  'shared/cues.mjs',
  'src/CueEditor.tsx',
  'src/cue-editor.css',
  'tests/cues.test.mjs',
  'src/MixPreview.tsx',
  'src/mix-preview.css',
  'shared/mixPreview.mjs',
  'tests/mixPreview.test.mjs',
  'shared/delivery.mjs',
  'src/delivery.css',
  'src/Delivery.tsx',
  'tests/delivery.test.mjs',
  'src/OriginalReference.tsx',
  'src/original-reference.css',
  'tests/original-reference.test.mjs',
  'src/Desk.tsx',
  'src/desk.css',
  '.env.example',
  '.gitignore',
  '.prettierignore',
  '.prettierrc.json',
  'CONTRIBUTING.md',
  'LICENSE',
  '.dockerignore',
  'Dockerfile',
  'compose.yaml',
  'README.en.md',
  'CHANGELOG.md',
  'docs/ADAPTERS.md',
  'shared/protocols.mjs',
  'server/adapters.mjs',
  'server/images.mjs',
  'src/imageSettings.ts',
  'src/ImageConnection.tsx',
  'scripts/mock-video.mjs',
  'tests/adapters.test.mjs',
  'src/Guide.tsx',
  'src/guide.css',
  'src/language.ts',
  'src/language.css',
  'src/Catalog.tsx',
  'src/catalog.css',
  'shared/catalog.mjs',
  'server/catalog.mjs',
  'tests/catalog.test.mjs',
  'src/BatchEdit.tsx',
  'shared/batch-edit.mjs',
  'src/BoardTools.tsx',
  'src/board.css',
  'shared/board.mjs',
  'tests/board.test.mjs',
  'src/TakeReview.tsx',
  'src/take-review.css',
  'src/provider-profiles.css',
  'src/Finishing.tsx',
  'shared/finishing.mjs',
  'tests/finishing.test.mjs',
  'server/finishing.mjs',
  'shared/snapshotDiff.mjs',
  'tests/snapshotDiff.test.mjs',
  'src/SnapshotDiff.tsx',
  'src/snapshot-diff.css',
  'README.md',
  'SECURITY.md',
  'docs/COMPARISON.md',
  'docs/preview.png',
  'index.html',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  '启动画布.command',
  'public/mark.svg',
  'scripts/demo.mjs',
  'scripts/release.mjs',
  'scripts/release.test.mjs',
  'server/h3.mjs',
  'server/index.mjs',
  'server/library.mjs',
  'server/queue.mjs',
  'server/timeline.mjs',
  'server/settings.mjs',
  'server/media.mjs',
  'server/snapshots.mjs',
  'server/store.mjs',
  'src/StudioTools.tsx',
  'src/studio-tools.css',
  'tests/studio.test.mjs',
  'shared/cases.json',
  'shared/archive.mjs',
  'shared/package.mjs',
  'shared/graph.d.mts',
  'shared/generation.mjs',
  'shared/renderTiming.mjs',
  'shared/graph.mjs',
  'shared/navigator.mjs',
  'shared/experience.mjs',
  'shared/review.mjs',
  'shared/compare.mjs',
  'shared/queue.mjs',
  'shared/timeline.mjs',
  'shared/takes.mjs',
  'shared/workspace.mjs',
  'src/Compare.tsx',
  'src/Generation.tsx',
  'src/generation.css',
  'src/Queue.tsx',
  'src/Timeline.tsx',
  'src/compare.css',
  'src/queue.css',
  'src/timeline.css',
  'src/takes.css',
  'src/Navigator.tsx',
  'src/Nodes.tsx',
  'src/Panels.tsx',
  'src/Review.tsx',
  'src/ShotEditor.tsx',
  'src/experience.css',
  'src/shot-editor.css',
  'src/Scenes.tsx',
  'src/Settings.tsx',
  'src/Workspace.tsx',
  'src/main.tsx',
  'src/model.ts',
  'src/useGraph.ts',
  'src/navigator.css',
  'src/review.css',
  'src/scenes.css',
  'src/style.css',
  'src/workspace.css',
  'tests/compare.test.mjs',
  'tests/versions.test.mjs',
  'tests/queue.test.mjs',
  'tests/timeline.test.mjs',
  'tests/takes.test.mjs',
  'tests/graph.test.mjs',
  'tests/generation.test.mjs',
  'tests/mock.mjs',
  'tests/navigator.test.mjs',
  'tests/experience.test.mjs',
  'tests/review.test.mjs',
  'tests/cloud-audio.test.mjs',
  'tests/voice-profiles.test.mjs',
  'tests/provider.test.mjs',
  'tests/server.test.mjs',
  'tests/workspace.test.mjs',
].sort()

const patterns = [
  [
    '私网地址',
    /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01])|169\.254|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}\b|\[(?:f[cd][\da-f]{2}|fe[89ab][\da-f]):/i,
  ],
  ['用户路径', /\/(?:Users|home|private\/(?:tmp|var\/folders))\/[^/\s]+|[A-Z]:\\+Users\\+/i],
  ['内网域名', /https?:\/\/[\w.-]+\.(?:internal|local|lan)(?=[:/\s"']|$)/i],
  [
    '项目标识或私有资源',
    /\b(?:xyq-\d{8,}|video_gen_[a-f\d]{16,}|material-upload:[\da-f-]{12,})|\b(?:thread_id|canvas_id|project_id|project)=[a-z\d_-]{12,}/i,
  ],
  [
    '含凭据的链接',
    /https?:\/\/[^\s/"'<>]+@|[?&](?:api_?key|token|access_token|signature|x-amz-signature)=[\w%+-]{5,}/i,
  ],
  [
    '密钥或访问令牌',
    /\b(?:sk-[\w-]{12,}|gh[pousr]_[a-z0-9]{16,}|github_pat_[\w]{16,}|AKIA[A-Z\d]{16}|npm_[\w]{24,})\b|-----BEGIN (?:[\w ]+ )?PRIVATE KEY-----/i,
  ],
  [
    '硬编码凭证',
    /\b(?:Bearer|Basic)\s+[\w.+/=-]{8,}|\b(?:H3_API_KEY|API[_-]?KEY|ACCESS_?TOKEN|PASSWORD|SECRET|AUTH_?TOKEN|_authToken)["']?[ \t]*[:=][ \t]*["'](?!,[ \t]*["'])[^"'\r\n]+["']|^\s*(?:export\s+)?(?:H3_API_KEY|API_KEY|_authToken)[ \t]*=[ \t]*[^ \t\r\n#'"]|\b(?:key|token)["']?\s*[:=]\s*["'][\w.+/=-]{16,}["']/im,
  ],
  ['内嵌媒体', /data:[\w.+/-]+(?:;[\w=-]+)*;base64,[A-Za-z\d+/]{20,}|[A-Za-z\d+/]{2048}/i],
]

const digest = (data) => createHash('sha256').update(data).digest('hex')
const utf8 = new TextDecoder('utf-8', { fatal: true })
export function inspect(name, bytes) {
  // This exact demo screenshot was reviewed in an empty, generated workspace.
  if (name === 'docs/preview.png') {
    if (digest(bytes) !== '0b64ed49a070fbdecda144a3659ad31cb8d934047462c0e5fc82bcaf112bc7e1')
      throw Error('预览图已变更，请确认仅使用公开演示数据，再更新图片摘要')
    return
  }
  let text
  try {
    text = utf8.decode(bytes)
  } catch {
    throw Error(name + ' 含非 UTF-8 数据')
  }
  if (text.includes('\0')) throw Error(name + ' 含二进制数据')
  if (name === '.env.example') {
    const publicDefaults = new Set([
      'H3_BASE=http://127.0.0.1:18802',
      'H3_API_KEY=',
      'H3_MODEL=',
      'H3_POLL_SECONDS=5',
      'PORT=4318',
    ])
    for (const line of text.split('\n').map((s) => s.trim())) {
      if (line && !line.startsWith('#') && !publicDefaults.delete(line))
        throw Error('请恢复 .env.example 的公开默认配置')
    }
    if (publicDefaults.size) throw Error('.env.example 缺少默认配置')
  }
  for (const [reason, pattern] of patterns) {
    const match = pattern.exec(text)
    if (match) {
      const line = text.slice(0, match.index).split('\n').length
      // Neither the secret nor surrounding source is safe to log.
      throw Error(name + ' 第 ' + line + ' 行疑似包含' + reason)
    }
  }
}

function validateMetadata(files) {
  function json(name) {
    try {
      return JSON.parse(files.get(name).toString())
    } catch {
      throw Error(name + ' JSON 无效')
    }
  }
  const pkg = json('package.json')
  const lock = json('package-lock.json')
  if (
    pkg.name !== 'frameislet' ||
    typeof pkg.version !== 'string' ||
    !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(pkg.version)
  )
    throw Error('包名或版本号无效')
  if (
    lock.lockfileVersion !== 3 ||
    lock.version !== pkg.version ||
    !['name', 'version', 'dependencies', 'devDependencies'].every((key) =>
      isDeepStrictEqual(pkg[key], lock.packages?.['']?.[key]),
    )
  )
    throw Error('请同步 package-lock.json 与 package.json')
  for (const [name, p] of Object.entries(lock.packages)) {
    if (
      name &&
      (!/^https:\/\/registry\.npmjs\.org\/[\w@+./~-]+\.tgz$/.test(p.resolved) ||
        !/^sha512-[a-z\d+/]{86}==$/i.test(p.integrity))
    )
      throw Error('锁文件包含非 npm 官方来源或缺少 SHA-512 摘要的依赖')
  }
  // All prompts in this demo have been reviewed for redistribution.
  if (
    digest(JSON.stringify(json('shared/cases.json'))) !==
    '6bc3e5fad66a8f8ba72138501be216d009e1474c733b886c808fb2954fd0fc72'
  )
    throw Error('演示提示词已变更，请复核示例来源并更新发布脚本中的摘要')
  return pkg.name + '-' + pkg.version
}

function readSource(root, name) {
  const path = join(root, name)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) throw Error('缺少发布文件 ' + name)
  if (!stat.isFile() || realpathSync(path) !== path) throw Error(name + ' 必须是普通文件且路径不能含符号链接')
  if (stat.size > 2 * 1024 * 1024) throw Error(name + ' 超出源码包单文件 2 MiB 限制')
  const bytes = readFileSync(path)
  inspect(name, bytes)
  return bytes
}

export function collect(root) {
  const files = new Map()
  const errors = []
  for (const name of paths) {
    try {
      files.set(name, readSource(root, name))
    } catch (error) {
      errors.push(error.code ? name + ' 读取失败 ' + error.code : error.message)
    }
  }
  if (errors.length) throw Error(errors.join('\n'))
  return { files, id: validateMetadata(files) }
}

function pack({ id, files }) {
  const entries = Object.create(null)
  for (const [name, bytes] of files) {
    const mode = name.endsWith('.command') ? 0o100755 : 0o100644
    entries[id + '/' + name] = [bytes, { os: 3, attrs: mode << 16, mtime: new Date(2000, 0, 1) }]
  }
  return Buffer.from(zipSync(entries, { level: 9 }))
}

export function verify(archive, source) {
  const expected = new Map([...source.files].map(([name, bytes]) => [source.id + '/' + name, bytes]))
  const content = unzipSync(archive, {
    filter(entry) {
      if (expected.get(entry.name)?.length !== entry.originalSize)
        throw Error('压缩包中有额外、重复或大小不符的条目')
      expected.delete(entry.name)
      return true
    },
  })
  if (expected.size) throw Error('压缩包缺少源码文件')
  for (const [name, bytes] of source.files) {
    if (!bytes.equals(content[source.id + '/' + name])) throw Error(name + ' 与当前源码不一致')
  }
}

function save(path, bytes) {
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, bytes, { flag: 'wx' })
  renameSync(temp, path)
}

export function release(root, mode) {
  if (mode !== undefined && mode !== '--check' && mode !== '--verify')
    throw Error('用法 node scripts/release.mjs [--check | --verify]')
  root = realpathSync(root)
  const source = collect(root)
  if (mode === '--check') return '通过检查，共 ' + source.files.size + ' 个源码文件。'
  const filename = source.id + '-source.zip'
  const relative = join('output', 'release', filename)
  const target = join(root, relative)
  const archive = pack(source)
  const sum = digest(archive) + '  ' + filename + '\n'
  if (mode === '--verify') {
    // Compare before inflating, including comments and any trailing data.
    if (!archive.equals(readFileSync(target)) || readFileSync(target + '.sha256', 'utf8') !== sum)
      throw Error('压缩包或 SHA-256 摘要与当前源码不一致，请重新打包')
    verify(archive, source)
    return '已核实所有文件及 SHA-256 摘要。'
  }
  verify(archive, source)
  for (const path of [join(root, 'output'), dirname(target)]) {
    mkdirSync(path, { recursive: true })
    if (realpathSync(path) !== path) throw Error('输出目录不能是符号链接')
  }
  save(target, archive)
  save(target + '.sha256', sum)
  return relative + '\n' + sum.trim()
}

const here = fileURLToPath(import.meta.url)
if (process.argv[1] && resolve(process.argv[1]) === here) {
  try {
    console.log(release(dirname(dirname(here)), process.argv[2]))
  } catch (error) {
    console.error('源码包检查失败\n' + (error.code ? '文件操作失败 ' + error.code : error.message))
    process.exitCode = 1
  }
}
