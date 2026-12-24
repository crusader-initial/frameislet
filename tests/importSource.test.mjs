import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { zipSync, strToU8 } from 'fflate'
import { openImport, importSession, sampleCSV, sampleManifest } from '../shared/importSource.mjs'
import { writePackage } from '../shared/package.mjs'
import { restoreProject } from '../shared/archive.mjs'
import { comparisonVersions } from '../shared/compare.mjs'

const file = (name, s) => new File([s], name)
function folder(name, s) {
  const f = file(name.split('/').at(-1), s)
  Object.defineProperty(f, 'webkitRelativePath', { value: name })
  return f
}
function zipped(entries, level = 0) {
  return file(
    'project.zip',
    zipSync(Object.fromEntries(Object.entries(entries).map(([name, s]) => [name, strToU8(s)])), { level }),
  )
}
test('导入中心仅在确认后写入，压缩包支持单一外层目录、缺件替换和重新读取', async (t) => {
  const source = await openImport([
    zipped(
      {
        'work/manifest.json': JSON.stringify(sampleManifest),
        'work/media/replacement.jpg': 'demo',
        'work/media/K01_V0.mp4': 'clip',
        'work/.DS_Store': 'ignored',
        'work/media/K01_V1.mp4': 'clip2',
        'outside.mp4': 'ignored',
      },
      6,
    ),
  ])
  t.after(() => source.close())
  assert.equal(source.plan().missing.length, 1)
  const p = source.plan({ 'media/K01_角色.png': 'media/replacement.jpg' })
  assert.equal(p.missing.length, 0)
  assert.equal(p.doc.media.length, 3)
  assert.equal(p.doc.versions[0].sourceOnly, true)
  assert.equal(p.doc.graph.nodes.filter((n) => n.data.kind === 'generate').length, 2)
  assert.equal(await (await source.read('media/replacement.jpg')).text(), 'demo')
  assert.equal(await (await source.read('media/replacement.jpg')).text(), 'demo')
  const native = await openImport([
    file('native.h3.zip', await writePackage(p.doc, (m) => source.read(m.path))),
  ])
  t.after(() => native.close())
  assert.ok(native.native)
  assert.equal(native.plan().doc.media.length, 3)
  assert.equal(native.plan().doc.versions[0].sourceOnly, true)
  assert.equal((await native.read(native.plan().doc.media[0].path)).size, native.plan().doc.media[0].size)
})

test('文件夹可追加参考图，重复选择、外来地址、目录穿越和未知清单安全拒绝', async () => {
  const source = await openImport([folder('第1集/storyboard.csv', sampleCSV), file('K01_角色.jpg', 'pic')])
  assert.equal(source.plan().matches[0].code, 'K01')
  assert.equal(source.plan().doc.media[0].size, 3)
  await source.close()
  for (const files of [
    [zipped({ '../bad.jpg': 'x' })],
    [file('a.json', '{}')],
    [file('x.csv', 's'), file('b.csv', 't')],
    [file('f.mp4', 'a'), file('f.mp4', 'b')],
    [file('a.zip', 'bad')],
    [file('a.json', 'null')],
    [file('f.csv', new Uint8Array([255]))],
  ])
    await assert.rejects(openImport(files))
  const external = await openImport([
    file(
      'manifest.json',
      JSON.stringify({ ...sampleManifest, assets: [{ path: 'https://example.org/foo.mp4' }] }),
    ),
  ])
  assert.throws(() => external.plan(), /路径/)
  await external.close()
})
test('中断、续传、去重、丢失保存响应重试会复用同一个提交编号并保持选版', async (t) => {
  const clip = new Uint8Array(4 * 1024 ** 2 + 1024)
  const hash = createHash('sha256').update(clip).digest('hex')
  const source = await openImport([
    file('shots.csv', sampleCSV),
    file('K01_V0.mp4', clip),
    file('K01_V1.mp4', clip),
  ])
  t.after(() => source.close())
  const p = source.plan()
  const session = importSession(source, p, '迁移')
  const abort = new AbortController()
  let offset = 0,
    stored = false,
    calls = 0,
    attempts = 0
  const request = async (path, body) => {
    if (path === 'assets/verify') {
      assert.deepEqual(body.ids, [hash])
      return stored ? [hash] : []
    }
    if (path === 'import-space') {
      assert.deepEqual(body.files, [{ id: hash, size: clip.length }])
      return {}
    }
    if (path.startsWith('import-chunk?')) {
      const params = new URLSearchParams(path.split('?')[1])
      assert.equal(params.get('id'), hash)
      if (!body) return { offset }
      calls++
      assert.equal(Number(params.get('offset')), offset)
      offset += body.size
      if (calls === 1) abort.abort()
      if (offset === clip.length) stored = true
      return { offset, id: hash }
    }
    assert.equal(path, 'import-project')
    assert.equal(body.importKey, session.key)
    attempts++
    if (attempts === 1) throw Error('connection closed')
    const assets = [{ id: hash, kind: 'video', duration: 4 }]
    const { graph, restored } = restoreProject(body, assets)
    assert.equal(graph.nodes.find((n) => n.data.kind === 'result').data.assetId, hash)
    assert.equal(restored[0].assetId, hash)
    assert.equal(comparisonVersions(graph, assets, restored).filter((v) => v.run).length, 0)
    return graph
  }
  await assert.rejects(
    session.transfer(request, () => {}, abort.signal),
    (err) => err.name === 'AbortError',
  )
  assert.equal(calls, 1)
  await assert.rejects(
    session.transfer(request, () => {}, new AbortController().signal),
    /closed/,
  )
  const result = await session.transfer(request, () => {}, new AbortController().signal)
  assert.match(result.name, /迁移/)
  assert.equal(calls, 2)
  assert.equal(attempts, 2)
  assert.equal(await session.transfer(request, () => {}, new AbortController().signal), result)
})
test('空间预检拒绝后不发送媒体，校验错误不创建画布', async (t) => {
  const source = await openImport([file('K01.png', 'demo')])
  t.after(() => source.close())
  const plan = source.plan()
  for (const quota of [true, false]) {
    const seen = []
    const session = importSession(source, plan, '样片')
    const request = async (path) => {
      seen.push(path.split('?')[0])
      if (path === 'assets/verify') return []
      if (path === 'import-space' && quota) throw Error('配额不足')
      return { id: 'wrong' }
    }
    await assert.rejects(
      session.transfer(request, () => {}, new AbortController().signal),
      quota ? /配额不足/ : /素材校验失败/,
    )
    assert.deepEqual(
      seen,
      quota ? ['assets/verify', 'import-space'] : ['assets/verify', 'import-space', 'assets'],
    )
  }
})

test('扩展 ZIP 占位文件可在预览时补入本地原件', async (t) => {
  const input = zipped({ 'export/manifest.json': JSON.stringify(sampleManifest) })
  const source = await openImport([input, file('original.jpg', 'image')])
  t.after(() => source.close())
  const preview = source.plan({ 'media/K01_角色.png': 'original.jpg' })
  assert.deepEqual(preview.missing, ['media/K01_V0.mp4', 'media/K01_V1.mp4'])
  assert.equal(preview.doc.media.length, 1)
  assert.equal(preview.matches[0].role, '参考图')
})
