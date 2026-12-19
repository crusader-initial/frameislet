import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../server/store.mjs'
import { ORIGINAL, node, samples, template } from '../shared/graph.mjs'
import { reusableCards, snapshot } from '../shared/workspace.mjs'
import { timeline } from '../shared/timeline.mjs'
import { portableProject } from '../shared/archive.mjs'
import { writePackage, readPackage } from '../shared/package.mjs'

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'storage-repair-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return createStore(root)
}

test('复制和插入模板都保留选中成片、裁切和字幕，不携带其他版本的编辑', () => {
  const g = template({ title: '远去', files: ['boat.png'], prompt: '图1 漂流' })
  const [, shot, out] = g.nodes
  out.data.assetId = 'original'
  out.data.runId = 'pinned'
  out.data.finalized = true
  out.data.takeNotes = { pinned: { note: 'test' } }
  const runs = ['newest', 'pinned'].map((id) => ({
    nodeId: shot.id,
    id,
    status: 'completed',
    assetId: id === 'pinned' ? 'motion' : 'newest',
  }))
  shot.data.cuts = [
    { assetId: 'original', start: 0, end: 1 },
    { assetId: 'motion', start: 2.5, end: 5 },
  ]
  shot.data.cueVariants = [
    { assetId: 'original', caption: 'old' },
    { assetId: 'motion', caption: 'current' },
  ]
  const before = structuredClone(g)
  const saved = snapshot(g, [shot.id], runs, '测试模板')
  for (const copy of [reusableCards(g.nodes, runs), reusableCards(saved.nodes, [])]) {
    const result = copy[2].data
    assert.equal(result.assetId, 'motion')
    assert.equal(result.runId, undefined)
    assert.equal(result.finalized, undefined)
    assert.equal(result.takeNotes, undefined)
    assert.equal(copy[1].data.caption, 'current')
    assert.equal(copy[1].data.cueVariants, undefined)
    assert.deepEqual(copy[1].data.cuts, [shot.data.cuts[1]])
    assert.equal(timeline({ ...g, nodes: copy }, samples, []).shots[0].duration, 2.5)
  }
  assert.deepEqual(g, before)
  out.data.runId = ORIGINAL
  assert.equal(reusableCards(g.nodes, runs)[2].data.assetId, 'original')
  delete out.data.runId
  delete out.data.assetId
  delete out.data.finalized
  assert.equal(reusableCards(g.nodes, runs)[2].data.assetId, 'newest')
  out.data.keepUntilNext = { latest: 'newest', selected: 'pinned' }
  assert.equal(reusableCards(g.nodes, runs)[2].data.assetId, 'motion')
})

test('ZIP 导入核实磁盘内容，复用完整媒体，补回缺件及同长度损坏的文件', async (t) => {
  const store = workspace(t)
  const bytes = readFileSync('public/samples/boat.png')
  const asset = await store.addAsset(bytes, 'lake.png')
  const path = store.pathFor(asset)
  const g = {
    id: 'p',
    name: 'demo',
    nodes: [node('still', 0, 0, { kind: 'image', assetId: asset.id, title: 'image' })],
    edges: [],
  }
  const zip = await writePackage(portableProject(g, store.allAssets(), []), () => new Blob([bytes]))
  let writes = 0
  const save = async (entry, read) => {
    writes++
    const body = Buffer.from(await (await read()).arrayBuffer())
    return (await store.addAsset(body, 'different-name.png', false, entry.id)).id
  }
  const load = async () => store.importProject(await readPackage(zip, save, undefined, store.verifyAssets))
  assert.deepEqual(await store.verifyAssets([asset.id, asset.id]), [asset.id])
  await load()
  assert.equal(writes, 0)
  unlinkSync(path)
  assert.deepEqual(await store.verifyAssets([asset.id]), [])
  await load()
  assert.equal(writes, 1)
  assert.deepEqual(readFileSync(path), bytes)
  const damaged = Buffer.from(bytes)
  damaged[9] ^= 1
  writeFileSync(path, damaged)
  assert.deepEqual(await store.verifyAssets([asset.id]), [])
  await assert.rejects(store.addAsset(damaged, 'lake.png', false, asset.id), /校验/)
  await load()
  assert.equal(writes, 2)
  assert.deepEqual(readFileSync(path), bytes)
  assert.deepEqual(
    store.allAssets().find((a) => a.id === asset.id),
    asset,
  )
  await assert.rejects(store.verifyAssets(['boat']), /编号/)
})

test('未连线图卡的草稿、版本和选版进入快照差异，恢复预检只读且列出会移出当前卡的版本', async (t) => {
  const store = workspace(t)
  const size = '1024x1024'
  const drawing = node('pic', 0, 0, {
    kind: 'image',
    title: '未连接图',
    paint: { prompt: 'old', size, versions: [] },
  })
  const g = { id: 'p', name: 'demo', nodes: [drawing], edges: [] }
  store.saveProject(g, 0)
  const snapshot = (name, revision) => store.snapshots.capture({ projectId: g.id, name, revision })
  const first = snapshot('old', 1)
  const newer = structuredClone(g)
  const data = newer.nodes[0].data
  data.assetId = 'boat'
  data.paint.prompt = 'new'
  data.paint.versions = [{ assetId: 'boat', model: 'sample', size, prompt: 'new' }]
  store.saveProject(newer, 1)
  const second = snapshot('new', 2)
  const report = store.snapshots.compare({ project: g.id, before: first.id, after: second.id }, samples)
  assert.equal(report.rows.length, 0)
  assert.equal(report.images.length, 1)
  assert.equal(report.images[0].title, drawing.data.title)
  assert.equal(report.images[0].fields.length, 3)
  const args = { projectId: g.id, id: first.id, revision: 2 }
  const before = structuredClone([store.projects.rows, store.snapshots.rows])
  const impact = await store.snapshots.preview(args)
  assert.deepEqual(impact.images, [{ title: drawing.data.title, kind: '修改', removed: 1 }])
  await assert.rejects(() => store.snapshots.preview({ ...args, revision: 1 }), { status: 409 })
  assert.deepEqual([store.projects.rows, store.snapshots.rows], before)
  await store.snapshots.restore(args)
  assert.equal(store.snapshots.rows.at(-1).graph.nodes[0].data.assetId, 'boat')
})
