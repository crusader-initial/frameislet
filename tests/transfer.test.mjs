import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../server/store.mjs'
import { buildTransfer } from '../shared/transfer.mjs'
import { ORIGINAL, inputs, shotVersions, validateGraph } from '../shared/graph.mjs'
import { forLegacy } from '../shared/legacyTransfer.mjs'
import { remapPackage, restoreProject, portableProject } from '../shared/archive.mjs'
import { readPackage, writePackage } from '../shared/package.mjs'
import { inspectTakes, sameModel } from '../shared/takes.mjs'
import { timeline } from '../shared/timeline.mjs'

const files = (...paths) => paths.map((path) => ({ path, size: 16 }))
const manifest = (shots = [], extra = {}) => ({
  format: 'frameislet-transfer',
  version: 1,
  source: 'generic',
  name: '测试项目',
  shots,
  ...extra,
})
const byKind = (graph, kind) => graph.nodes.filter((n) => n.data.kind === kind)
function installed(doc) {
  const ids = new Map(doc.media.map((m, i) => [m.id, 'local-' + i]))
  const assets = doc.media.map((m) => ({
    id: ids.get(m.id),
    name: m.name,
    size: 16,
    duration: 5,
    kind: /mp4|mov/i.test(m.name) ? 'video' : /wav|mp3/i.test(m.name) ? 'audio' : 'image',
  }))
  const { graph, restored } = restoreProject(remapPackage(structuredClone(doc), ids), assets)
  validateGraph(graph)
  return { graph, runs: restored, assets }
}

test('迁移清单保留场次、分组、共享素材、文本和跨镜连线，不接收远端任务及多余文件', () => {
  const input = manifest(
    [
      {
        code: 'K02',
        title: '回头',
        scene: '室外',
        from: ['k01'],
        refs: ['face.png'],
        x: 1300,
        y: -50,
        group: 'A',
      },
      {
        code: 'K01',
        title: '开门',
        scene: '室内',
        group: 'A',
        ratio: '9:16',
        duration: 7,
        refs: ['media/face.png', 'room.jpg', 'line.mp3'],
        line: '等等',
        prompt: '图1 走进图2',
        original: 'cut.mp4',
        jobId: 'remote-id',
      },
    ],
    {
      source: 'xiaoyunque',
      warnings: ['仅保留可见内容'],
      assets: [
        { path: 'media/face.png', title: '角色', x: -5, y: 22, group: 'A' },
        { path: 'independent.wav' },
      ],
      texts: [{ title: '场记', text: '下午', x: 10, y: 5, to: ['K01', 'K02'] }],
    },
  )
  const before = structuredClone(input)
  const { doc, warnings, matches, missing } = buildTransfer(
    input,
    files('media/face.png', 'room.jpg', 'cut.mp4', 'line.mp3', 'independent.wav', 'ignored.mp4'),
  )
  assert.deepEqual(before, input)
  assert.equal(warnings.length, 2)
  assert.equal(warnings[0], '仅保留可见内容')
  assert.deepEqual(missing, [])
  assert.equal(matches.filter((m) => m.path === 'media/face.png').length, 2)
  assert.equal(doc.media.length, 5)
  assert.ok(!JSON.stringify(doc).includes('remote-id'))
  const { graph, assets, runs } = installed(doc)
  const [s2, s1] = byKind(graph, 'generate')
  assert.deepEqual(graph.shotOrder, [s2.id, s1.id])
  assert.equal(s1.data.scene.name, '室内')
  assert.equal(s1.data.shot.line, '等等')
  assert.equal(s1.data.duration, 7)
  assert.equal(s1.data.ratio, '9:16')
  assert.deepEqual(s2.position, { x: 1300, y: -50 })
  assert.equal(s2.data.scene.x, 1300)
  assert.equal(s2.data.frame.id, s1.data.frame.id)
  const [pic] = byKind(graph, 'image')
  assert.deepEqual(pic.position, { x: -5, y: 22 })
  assert.equal(pic.data.frame.id, s2.data.frame.id)
  assert.deepEqual(
    inputs(graph, s1.id, assets, runs).map((r) => r.title),
    ['场记', '角色', 'room', 'line'],
  )
  assert.deepEqual(
    inputs(graph, s2.id, assets, runs).map((r) => r.asset?.name),
    [undefined, 'face.png', 'cut.mp4'],
  )
  assert.deepEqual(
    timeline(graph, assets, runs).shots.map((s) => s.id),
    graph.shotOrder,
  )
  assert.equal(byKind(graph, 'result')[1].data.originalReference.source, 'import')
})

test('外部 V0 / V1 / V2 按导入选版，完整导出重导仍可切换，不捏造生成历史', async () => {
  for (const selected of [0, 1, 2, undefined]) {
    const { doc } = buildTransfer(
      manifest([{ code: 'J01B', original: '原片.mp4', versions: ['剪辑.mp4', '复核.mp4'], selected }]),
      files('原片.mp4', '剪辑.mp4', '复核.mp4'),
    )
    const { graph, runs, assets } = installed(doc)
    const [gen] = byKind(graph, 'generate')
    const check = (g, r) => {
      const result = byKind(g, 'result')[0]
      const takes = shotVersions(result.data, r, assets)
      assert.deepEqual(
        takes.map((t) => t.label),
        ['V0 原版', 'V1', 'V2'],
      )
      assert.deepEqual(
        takes.map((t) => t.asset.name),
        ['原片.mp4', '剪辑.mp4', '复核.mp4'],
      )
      assert.equal(takes[selected ?? 2].current, true)
      assert.equal(takes[0].id, ORIGINAL)
      const info = inspectTakes(g, assets, r).get(gen.id)
      assert.deepEqual(info.changes, [])
      assert.equal(info.repeat, undefined)
      assert.equal(r.length, 2)
      for (const run of r) {
        assert.equal(run.sourceOnly, true)
        assert.equal(run.status, 'completed')
        assert.equal(sameModel(run), false)
        assert.equal(run.input.prompt, '')
        assert.deepEqual(run.input.files, [])
      }
    }
    check(graph, runs)
    const portable = portableProject(graph, assets, runs)
    const zipped = await writePackage(portable, () => new Blob(['example']))
    const body = await readPackage(zipped, (m) => m.id)
    const restored = restoreProject(body, assets)
    check(restored.graph, restored.restored)
  }
})

test('无参数视频记录不允许夹带试片、虚构输入或错误媒体类型', () => {
  const { doc } = buildTransfer(manifest([{ code: 'A', versions: ['a.mp4'] }]), files('a.mp4'))
  const ids = new Map(doc.media.map((m) => [m.id, m.id]))
  const assets = doc.media.map((m) => ({ ...m, kind: 'video' }))
  for (const mutate of [
    (v) => (v.input.prompt = 'abc'),
    (v) => (v.input.files = [{ id: 'unknown' }]),
    (v) => (v.trial = { group: 0 }),
    (v) => (v.sourceOnly = 'true'),
  ]) {
    const bad = structuredClone(doc)
    mutate(bad.versions[0])
    assert.throws(() => remapPackage(structuredClone(bad), ids), /生成参数/)
    assert.throws(() => restoreProject(bad, assets), /生成参数/)
  }
  assert.throws(() => restoreProject(doc, [{ ...assets[0], kind: 'image' }]), /版本无效/)
  const bad = structuredClone(doc)
  delete bad.versions[0].sourceOnly
  assert.throws(() => restoreProject(bad, assets), /历史版本的参考无效/)
})

test('CSV 迁移按完整镜号自动匹配文件夹和文件名，忽略原工程基线', () => {
  const csv =
    '镜头ID,基线,镜号,场次,名称,画幅,时长,提示词\r\nx,r,K010,卧室,起床,9:16,8,晨光\r\ny,r,K01,走廊,奔跑,9:16,5,中景\r\nz,r,S+3,走廊,开门,16:9,7,夜晚'
  const { doc, matches, warnings } = buildTransfer(
    null,
    files(
      'k01_参考.mp4',
      'K01/图2.png',
      'K01/图1.png',
      'K01_原片.mp4',
      'K01_V1.mp4',
      'K010_图1.webp',
      'K010_对白.wav',
      'S+3_图1.jpeg',
      'K01_K010_未知.jpg',
      'other.png',
    ),
    csv,
  )
  assert.ok(warnings.some((w) => w.includes('多个镜号')))
  assert.ok(warnings.some((w) => w.includes('基线')))
  assert.equal(matches.filter((m) => m.role === '独立素材').length, 2)
  assert.equal(matches.find((m) => m.path === 'S+3_图1.jpeg').code, 'S+3')
  const { graph, runs, assets } = installed(doc)
  const [a, b] = byKind(graph, 'generate')
  assert.equal(a.data.shot.code, 'K010')
  assert.equal(inputs(graph, a.id, assets, runs).length, 2)
  assert.equal(b.data.shot.code, 'K01')
  assert.deepEqual(
    inputs(graph, b.id, assets, runs)
      .filter((r) => r.kind === 'image')
      .map((r) => r.asset.name),
    ['图1.png', '图2.png'],
  )
  const versions = shotVersions(byKind(graph, 'result')[1].data, runs, assets)
  assert.deepEqual(
    versions.map((v) => v.asset.name),
    ['K01_原片.mp4', 'K01_V1.mp4'],
  )
})

test('无 CSV 时自然排序，重复原片或非镜号文件不误连', () => {
  const { doc, matches, warnings } = buildTransfer(
    null,
    files(
      'unknown/BGM.mp3',
      'K10/演员.jpg',
      'K2_V0.mp4',
      'K2_成片.mp4',
      'K2_参考_v2.mp4',
      'V12_J01B_正片.mp4',
      'IMG_2026.jpg',
    ),
  )
  assert.deepEqual(
    byKind(doc.graph, 'generate').map((s) => s.data.shot.code),
    ['J01B', 'K2', 'K10'],
  )
  assert.equal(matches.filter((m) => m.role === '独立素材').length, 4)
  assert.equal(matches.find((m) => m.path === 'K2_参考_v2.mp4').role, '参考视频')
  assert.equal(matches.find((m) => m.path === 'V12_J01B_正片.mp4').role, 'V0 原片')
  assert.ok(warnings.some((w) => w.includes('多个 V0')))
  assert.equal(doc.versions.length, 0)
  const board = buildTransfer(null, files('角色.png', '片尾.mp4')).doc.graph
  assert.equal(byKind(board, 'generate').length, 0)
  assert.equal(board.nodes.length, 2)
})

test('缺失参考不会错位，重连后恢复原序，重复素材只建一张卡', () => {
  const input = manifest([
    { code: 'K01', refs: ['absent.jpg', 'person.png', 'person.png'], prompt: '图1 指向图2，图3 是重复' },
  ])
  const media = files('A/real.jpg', 'person.png')
  const preview = buildTransfer(input, media)
  assert.deepEqual(preview.missing, ['absent.jpg'])
  assert.equal(
    byKind(preview.doc.graph, 'generate')[0].data.prompt,
    '【缺少图1】 指向图1，【缺少图3】 是重复',
  )
  const fixed = buildTransfer(input, media, '', { 'absent.jpg': 'A/real.jpg' })
  assert.deepEqual(fixed.missing, [])
  assert.equal(byKind(fixed.doc.graph, 'generate')[0].data.prompt, '图1 指向图2，【缺少图3】 是重复')
  assert.equal(byKind(fixed.doc.graph, 'image').length, 2)
  const missing = buildTransfer(
    manifest([], { assets: [{ path: 'role.png' }] }),
    files('A/role.png', 'B/role.png'),
  )
  assert.deepEqual(missing.missing, ['role.png'])
  assert.equal(missing.doc.graph.nodes.length, 0)
})

test('循环、无效上游或缺失历史版本有提示，其余镜头继续迁移', () => {
  const { doc, warnings, missing } = buildTransfer(
    manifest([
      { code: 'A', from: ['B', 'X'], duration: 2, ratio: '3:1', prompt: '视频2' },
      { code: 'B', from: ['A'], original: 'gone.mp4', versions: ['gone2.mp4', 'present.mp4'], selected: 2 },
    ]),
    files('present.mp4'),
  )
  validateGraph(doc.graph)
  assert.equal(doc.graph.edges.length, 3)
  assert.deepEqual(missing, ['gone.mp4', 'gone2.mp4'])
  assert.deepEqual(
    byKind(doc.graph, 'generate').map((n) => n.data.duration),
    [4, 5],
  )
  assert.equal(doc.versions.length, 1)
  const { graph, runs, assets } = installed(doc)
  assert.equal(inputs(graph, graph.shotOrder[0], assets, runs)[0].asset.name, 'present.mp4')
  assert.ok(warnings.some((w) => w.includes('循环')))
  assert.ok(warnings.some((w) => w.includes('未知')))
  assert.ok(warnings.some((w) => w.includes('V2 将显示为 V1')))
})

test('拒绝外链、路径穿越、过大文件、重复镜号和不合法清单', () => {
  for (const path of [
    'https://bad.invalid/image.png',
    '/abs.png',
    '../a.png',
    'media/../a.png',
    'nested\\file.png',
    'x\0.png',
    'C:/x.png',
    'a.png?key=1',
  ]) {
    assert.throws(() => buildTransfer(null, files(path)))
    assert.throws(() => buildTransfer(manifest([{ code: 'A', refs: [path] }]), []))
  }
  for (const [manifestValue, media, csv] of [
    [null, []],
    [{ version: 1 }, []],
    [manifest([], { version: 2 }), []],
    [manifest(), [], '镜号\nK01'],
    [manifest([{ code: 'A' }, { code: 'a' }]), []],
    [manifest([{ code: 'A', selected: 1 }]), []],
    [manifest([{ code: 'A', x: 1, y: Infinity }]), []],
    [manifest([{ code: 'A', refs: 'file.png' }]), []],
    [manifest([{ code: 'A', duration: 0 }]), []],
    [null, files('dup.mp4', 'dup.mp4')],
    [null, files('a.js')],
    [null, [{ path: 'huge.mp4', size: 512 * 1024 ** 2 + 1 }]],
    [null, [], '镜号,时长\nK01,0'],
  ])
    assert.throws(() => buildTransfer(manifestValue, media, csv))
})

test('旧版兼容包以 V1 作为当前原片，其他版本独立保留，源清单不变', async () => {
  const { doc } = buildTransfer(
    manifest([
      { code: 'K01', scene: '楼梯', original: 'v0.mp4', versions: ['v1.mp4', 'v2.mp4'], selected: 1 },
      { code: 'K02', from: ['K01'], original: 'second.mp4' },
    ]),
    files('v0.mp4', 'v1.mp4', 'v2.mp4', 'second.mp4'),
  )
  const before = structuredClone(doc)
  const compatible = forLegacy(doc)
  assert.deepEqual(doc, before)
  assert.equal(doc.versions.length, 2)
  assert.ok(doc.versions.every((v) => v.sourceOnly))
  assert.deepEqual(compatible.versions, [])
  assert.deepEqual(compatible.timelineOrder, doc.timelineOrder)
  assert.deepEqual(compatible.media, doc.media)
  const packed = await writePackage(compatible, () => new Blob(['video']))
  const remapped = await readPackage(packed, (m) => m.id)
  const assets = doc.media.map((m) => ({ ...m, kind: 'video', duration: 5 }))
  const { graph, restored } = restoreProject(remapped, assets)
  const clipName = (card) => assets.find((a) => a.id === card.data.assetId).name
  assert.deepEqual(restored, [])
  assert.deepEqual(byKind(graph, 'result').map(clipName), ['v1.mp4', 'second.mp4'])
  assert.deepEqual(byKind(graph, 'video').map(clipName), ['v0.mp4', 'v2.mp4'])
  assert.ok(byKind(graph, 'video').every((n) => n.data.scene?.name === '楼梯'))
  assert.equal(inputs(graph, graph.shotOrder[1], assets, restored)[0].asset.name, 'v1.mp4')
  assert.deepEqual(forLegacy(compatible), compatible)
})

test('旧版兼容不丢弃有参数的生成历史或人工定稿', () => {
  const { doc } = buildTransfer(
    manifest([{ code: 'K01', original: 'a.mp4', versions: ['b.mp4', 'c.mp4'], selected: 0 }]),
    files('a.mp4', 'b.mp4', 'c.mp4'),
  )
  const result = byKind(doc.graph, 'result')[0]
  assert.equal(result.data.runId, ORIGINAL)
  assert.equal(byKind(forLegacy(doc).graph, 'result')[0].data.assetId, result.data.assetId)
  result.data.finalized = true
  assert.throws(() => forLegacy(doc), /版本|审核/)
  delete result.data.finalized
  delete doc.versions[0].sourceOnly
  assert.throws(() => forLegacy(doc), /版本|审核/)
})

test('手动替代不能改变素材类型，选中成片卡保留源布局及分组', () => {
  const project = manifest(
    [{ code: 'K01', original: 'a.mp4', versions: ['b.mp4'], selected: 1, refs: ['missing.png'] }],
    {
      assets: [{ path: 'b.mp4', title: '成片 B', x: 172, y: -8, group: '候选' }],
    },
  )
  const plan = buildTransfer(project, files('a.mp4', 'b.mp4', 'audio.mp3'), '', {
    'missing.png': 'audio.mp3',
  })
  assert.deepEqual(plan.missing, ['missing.png'])
  assert.equal(plan.doc.media.length, 2)
  const [result] = byKind(plan.doc.graph, 'result')
  assert.deepEqual(result.position, { x: 172, y: -8 })
  assert.equal(result.data.frame.name, '候选')
  assert.equal(result.data.title, '成片 B')
})

test('素材去重不合并多个版本，存储重开后选版与定稿仍在，导入不创建真实任务', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-transfer-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { doc } = buildTransfer(
    manifest([
      { code: 'K01', refs: ['image.png'], original: 'a.mp4', versions: ['b.mp4', 'c.mp4'], selected: 1 },
    ]),
    files('a.mp4', 'b.mp4', 'c.mp4', 'image.png'),
  )
  const ids = new Map(doc.media.map((m) => [m.id, m.name.endsWith('.mp4') ? 'motion' : 'boat']))
  const store = createStore(root)
  const graph = store.importProject(remapPackage(doc, ids))
  byKind(graph, 'result')[0].data.finalized = true
  store.saveEdit(graph, graph.revision)
  const next = createStore(root)
  const project = next.projects.rows.find((p) => p.id === graph.id)
  const runs = next.projectRuns(graph.id)
  const takes = shotVersions(byKind(project, 'result')[0].data, runs, next.allAssets())
  assert.equal(takes.length, 3)
  assert.equal(new Set(takes.map((v) => v.asset.id)).size, 1)
  assert.equal(takes[1].current, true)
  assert.equal(takes[1].finalized, true)
  assert.ok(runs.every((v) => v.sourceOnly === true))
  assert.equal(next.jobs.rows.length, 0)
  assert.equal(next.queues.rows.length, 0)
})
