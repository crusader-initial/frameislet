import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  assemble,
  check,
  edge,
  generator,
  node,
  samples,
  template,
  validateGraph,
  paintSizes,
} from '../shared/graph.mjs'
import { settleImage } from '../shared/imageResults.mjs'
import { planQueue } from '../shared/queue.mjs'
import { findNodes } from '../shared/navigator.mjs'
import { attachEntry, replaceReferences, upstreamReferences } from '../shared/catalog.mjs'
import { snapshot } from '../shared/workspace.mjs'
import { portableProject, restoreProject } from '../shared/archive.mjs'
import { readPackage, writePackage } from '../shared/package.mjs'
import { createStore } from '../server/store.mjs'
import { library } from '../server/library.mjs'
import { storageReport } from '../server/media.mjs'
import { createImages } from '../server/images.mjs'

const size = '1024x1024'
const job = { id: 'private-task', prompt: '桥下的渔船', size, model: 'demo' }
const version = (assetId, prompt = '河边') => ({ assetId, prompt, size, model: 'local' })
function drawing(...ids) {
  const g = template({ title: '序幕', prompt: '图1 从远处驶来', files: ['boat.png'] })
  g.nodes[0].data.assetId = ids[0]
  g.nodes[0].data.paint = { prompt: '黄昏草稿', size, versions: ids.map((id) => version(id)) }
  return g
}
function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'paint-store-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createStore(root)
  return { root, store, lib: library(root, store.allAssets) }
}
test('空图卡保留图号并阻止视频送出，第一张回填，再次生成不替换当前图', () => {
  const g = drawing(),
    [image, shot] = g.nodes
  image.data.paint.job = job
  validateGraph(g)
  const input = (graph) => assemble(graph, shot.id, samples, [])
  assert.equal(input(g).files[0].label, '图1')
  assert.match(check(input(g), samples), /图1 尚无可用素材/)
  assert.match(planQueue(g, [shot.id], samples, [])[0].error, /尚无可用素材/)
  const first = settleImage(g, image.id, job.id, 'boat')
  validateGraph(first)
  assert.equal(input(first).files[0].id, 'boat')
  first.nodes[0].data.paint.job = { ...job, id: 'again', prompt: '历史关键词' }
  const second = settleImage(first, image.id, 'again', 'canal')
  validateGraph(second)
  assert.deepEqual(input(first), input(second))
  assert.deepEqual(
    second.nodes[0].data.paint.versions.map((v) => v.assetId),
    ['boat', 'canal'],
  )
  assert.equal(findNodes(second.nodes, '历史关键词')[0].source, 'V2')
  assert.equal(findNodes(second.nodes, '黄昏草稿')[0].source, '图像提示词')
  second.nodes[0].data.assetId = 'canal'
  assert.equal(input(second).files[0].id, 'canal')
  assert.equal(input(second).prompt, '图1 从远处驶来')
  assert.doesNotMatch(JSON.stringify(input(second)), /历史关键词|private-task|黄昏草稿/)
})

test('校验七种尺寸、长度、版本上限、当前文件、任务与字段白名单，普通图仍须指定文件', () => {
  const draft = drawing()
  const image = draft.nodes[0].data
  image.paint.prompt = ''
  for (const size of paintSizes) {
    image.paint.size = size
    validateGraph(draft)
  }
  assert.equal(paintSizes.length, 7)
  delete image.paint
  assert.throws(() => validateGraph(draft), /无效节点/)
  const full = drawing(...Array.from({ length: 50 }, (_, i) => 'img' + i))
  full.nodes[0].data.paint.prompt = '星'.repeat(4000)
  full.nodes[0].data.paint.versions[0].model = 'm'.repeat(256)
  validateGraph(full)
  full.nodes[0].data.paint.versions.push(version('overflow'))
  assert.throws(() => validateGraph(full), /图像生成卡/)
  for (const bad of [
    { size: 'auto' },
    { prompt: 'x'.repeat(4001) },
    { key: 'x' },
    { versions: [] },
    { versions: [version('other')] },
    { versions: [version('boat'), version('boat')] },
    { versions: [null] },
    { versions: [version('boat', ' ')] },
    { versions: [{ ...version('boat'), endpoint: 'bad' }] },
    { versions: [{ ...version('boat'), model: 'a'.repeat(257) }] },
    { job: { ...job, id: 'bad/id' } },
    { job: { ...job, key: 'x' } },
    { job: { ...job, prompt: '' } },
    { job: { ...job, size: 'bad' } },
    { job: { ...job, model: 'bad\nmodel' } },
  ]) {
    const g = drawing('boat')
    Object.assign(g.nodes[0].data.paint, bad)
    assert.throws(() => validateGraph(g), /图像生成卡/)
  }
  const g = drawing('boat')
  g.nodes[1].data.paint = g.nodes[0].data.paint
  assert.throws(() => validateGraph(g), /图像生成卡/)
  delete g.nodes[1].data.paint
  g.nodes[0].data.paint.job = job
  g.nodes.push(node('copy', 100, 100, { ...g.nodes[0].data }))
  assert.throws(() => validateGraph(g), /同一个图像任务/)
})

test('图卡任务只保存在原画布，模板和快照保留所有候选但不复制轮询任务', async (t) => {
  const { root, store, lib } = workspace(t)
  const g = drawing('boat', 'canal')
  g.nodes[0].data.paint.job = job
  const saved = store.saveProject(g, 0)
  const revived = createStore(root).projects.rows.find((p) => p.id === saved.id)
  assert.deepEqual(revived.nodes[0].data.paint.job, job)
  const copy = snapshot(saved, [saved.nodes[1].id], [], '可复用')
  assert.equal(copy.nodes[0].data.paint.job, undefined)
  assert.equal(copy.nodes[0].data.paint.versions.length, 2)
  lib.save(saved)
  const template = lib.get(saved.id)
  assert.equal(template.nodes[0].data.paint.job, undefined)
  assert.equal(template.nodes[0].data.paint.versions.length, 2)
  const params = { projectId: saved.id, revision: 1, name: '带图快照' }
  const snap = store.snapshots.capture(params)
  const image = store.snapshots.rows[0].graph.nodes[0].data
  assert.equal(image.paint.job, undefined)
  assert.equal(image.paint.versions.length, 2)
  assert.equal(saved.nodes[0].data.paint.job.id, job.id)
  await assert.rejects(() => store.snapshots.restore({ ...params, id: snap.id }), { status: 409 })
  assert.equal(store.snapshots.rows.length, 1)
})

test('图像修改与候选会进入快照对比，恢复保留旧选版，后续结果可从恢复前快照找回', async (t) => {
  const { store } = workspace(t)
  const g = drawing('boat')
  const current = store.saveProject(g, 0)
  const params = { projectId: g.id, name: '画面' }
  const a = store.snapshots.capture({ ...params, revision: 1 })
  const copy = structuredClone(current)
  copy.nodes[0].data.paint.prompt = '改稿'
  copy.nodes[0].data.paint.versions.push(version('canal', '改稿'))
  store.saveProject(copy, 1)
  const b = store.snapshots.capture({ ...params, revision: 2 })
  const diff = store.snapshots.compare({ project: g.id, before: a.id, after: b.id }, samples)
  assert.equal(diff.rows.length, 1)
  assert.deepEqual(
    diff.rows[0].fields.map((f) => f.version),
    ['图1', '图1 · V2'],
  )
  assert.match(diff.rows[0].fields[1].after, /改稿/)
  copy.nodes[0].data.assetId = 'canal'
  store.saveProject(copy, 2)
  await store.snapshots.restore({ ...params, id: a.id, revision: 3 })
  const restored = store.projects.rows.find((p) => p.id === g.id).nodes[0].data
  assert.equal(restored.assetId, 'boat')
  const backup = store.snapshots.rows.find((s) => s.source === 'restore')
  assert.equal(backup.graph.nodes[0].data.paint.versions[1].assetId, 'canal')
  await store.snapshots.restore({ ...params, id: backup.id, revision: 4 })
  assert.equal(store.projects.rows.find((p) => p.id === g.id).nodes[0].data.assetId, 'canal')
})

test('工程 ZIP 收集并重映射全部历史，拒绝缺失候选且不导入任何任务', async () => {
  const g = drawing('boat', 'canal')
  g.nodes[0].data.paint.job = job
  const doc = portableProject(g, samples, [])
  assert.deepEqual(
    doc.media.map((a) => a.id),
    ['boat', 'canal'],
  )
  assert.equal(JSON.stringify(doc).includes(job.id), false)
  assert.equal(g.nodes[0].data.paint.job.id, job.id)
  const blob = ({ id }) => new Blob([readFileSync('public/samples/' + samples.find((s) => s.id === id).name)])
  // Even a crafted archive cannot introduce a live job.
  doc.graph.nodes[0].data.paint.job = job
  const zip = await writePackage(doc, blob)
  const imported = await readPackage(zip, async (m, read) => {
    assert.ok((await read()).size > 0)
    return 'copy-' + m.id
  })
  assert.equal(imported.graph.nodes[0].data.paint.job, undefined)
  imported.graph.nodes[0].data.paint.job = job
  const assets = samples.map((a) => ({ ...a, id: 'copy-' + a.id }))
  const { graph } = restoreProject(imported, assets)
  const image = graph.nodes[0].data
  assert.equal(image.paint.job, undefined)
  assert.equal(image.assetId, 'copy-boat')
  assert.deepEqual(
    image.paint.versions.map((v) => v.assetId),
    ['copy-boat', 'copy-canal'],
  )
  validateGraph(graph)
  doc.media.pop()
  let calls = 0
  await assert.rejects(
    readPackage(await writePackage(doc, blob), async () => {
      calls++
      return 'should-not-import'
    }),
    /缺少/,
  )
  assert.equal(calls, 0)
})

test('未选中的图片也受类型和存在性校验，草稿与无版本工程均可移交', (t) => {
  const { store, lib } = workspace(t)
  for (const id of ['motion', 'stale']) {
    const g = drawing('boat', id)
    assert.throws(() => store.saveProject(g, 0), /历史图片/)
    assert.throws(() => lib.save(g), /历史图片/)
    assert.throws(() => portableProject(g, samples, []), /历史图片/)
    assert.throws(() => restoreProject({ graph: g, versions: [] }, samples), /历史图片/)
  }
  const draft = portableProject(drawing(), samples, [])
  assert.deepEqual(draft.media, [])
  assert.equal(store.importProject(draft).nodes[0].data.paint.versions.length, 0)
})

test('磁盘统计保护历史图片，生成图片用内容摘要命名，不泄漏任务编号', async (t) => {
  const { store, lib, root } = workspace(t)
  const service = createImages(root, store)
  const { revision } = service.save({
    ...service.settings(),
    base: 'http://127.0.0.1:9080',
    model: 'demo',
    enabled: true,
  })
  const png = readFileSync('public/samples/canal.png')
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ data: [{ b64_json: png.toString('base64') }] }),
  )
  const { asset } = await service.submit({ ...job, revision })
  assert.equal(asset.name, 'image-' + asset.id.slice(0, 24) + '.png')
  const g = drawing('boat', asset.id)
  store.saveProject(g, 0)
  lib.save(g)
  store.snapshots.capture({ projectId: g.id, revision: 1, name: '归档图' })
  const item = () => storageReport(store, lib).items.find((i) => i.id === asset.id)
  assert.deepEqual(item().refs, ['画布 · 序幕', '快照 · 归档图', '模板 · 序幕'])
  const empty = template(undefined, g.id)
  store.saveProject(empty, 1)
  lib.remove(g.id)
  assert.deepEqual(item().refs, ['快照 · 归档图'])
})

test('@ 默认固定当前图，显式跟随才使用生成卡，替换连线也保留原图卡与任务', () => {
  const g = drawing('boat', 'canal')
  const [image, first] = g.nodes
  image.data.paint.job = job
  const entry = { name: '主角', items: [{ id: 'boat', label: '近景' }] }
  const create = (a, title) => node('static', 1, 2, { kind: 'image', title, assetId: a.id })
  const add = (follow) => attachEntry(g, first.id, entry, ['boat'], samples, [], create, undefined, follow)
  const fixed = add()
  assert.equal(fixed.added, 1)
  assert.match(fixed.text, /图2/)
  const linked = add(new Map([['boat', image.id]]))
  assert.equal(linked.added, 0)
  assert.match(linked.text, /图1/)
  assert.equal(upstreamReferences(fixed.next, first.id, samples, []).length, 1)
  const switched = structuredClone(fixed.next)
  switched.nodes[0].data.assetId = 'canal'
  assert.deepEqual(
    assemble(switched, first.id, samples, []).files.map((f) => f.id),
    ['canal', 'boat'],
  )
  const [second, out] = generator('second', 'next', 600, 400, '图1')
  g.nodes.push(second, out)
  g.edges.push(edge(image.id, second.id), edge(second.id, out.id))
  for (const ids of [[second.id], [first.id, second.id]]) {
    const next = replaceReferences(
      g,
      'boat',
      samples.find((a) => a.id === 'canal'),
      ids,
      { assets: samples, runs: [], sourceId: image.id },
    )
    assert.equal(next.nodes.length, g.nodes.length + 1)
    assert.deepEqual(next.nodes[0], image)
    assert.equal(next.nodes.at(-1).data.paint, undefined)
    assert.equal(next.nodes.at(-1).data.assetId, 'canal')
    assert.equal(next.nodes.filter((n) => n.data.paint?.job).length, 1)
    assert.equal(assemble(next, first.id, samples, []).files[0].id, ids.includes(first.id) ? 'canal' : 'boat')
    assert.equal(assemble(next, second.id, samples, []).files[0].id, 'canal')
    validateGraph(next)
  }
})
