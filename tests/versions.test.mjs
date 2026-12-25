import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync, unzipSync } from 'fflate'
import {
  ORIGINAL,
  EMPTY,
  finalizeVersion,
  reviewTake,
  TAKE_NOTE_LIMIT,
  output,
  inputs,
  pinned,
  template,
  edge,
  generator,
  shotVersions,
  selectVersion,
  validateGraph,
  samples,
} from '../shared/graph.mjs'
import { portableProject, restoreProject } from '../shared/archive.mjs'
import { readPackage, writePackage } from '../shared/package.mjs'
import { comparisonPair, comparisonVersions } from '../shared/compare.mjs'
import { prepareResults, snapshot } from '../shared/workspace.mjs'
import { timeline } from '../shared/timeline.mjs'
import { createStore } from '../server/store.mjs'
function setup() {
  const graph = template({ files: ['boat.png'], prompt: '纸船缓缓移动', title: '雨后' })
  const [, gen, result] = graph.nodes
  result.data.assetId = 'motion'
  graph.nodes.push(...generator('follow', 'out', 1000, 0, '下一镜'))
  graph.edges.push(edge(result.id, 'follow'), edge('follow', 'out'))
  const assets = [...samples, { ...samples[2], id: 'new', name: 'privatejob.mp4', generated: true }]
  const version = (n, assetId = 'new') => ({
    id: 'private-run-' + n,
    nodeId: gen.id,
    videoId: 'privatejob',
    status: 'completed',
    model: 'studio',
    assetId,
    created: 100 + n,
    progress: 100,
    endpoint: 'secret-endpoint',
    input: {
      prompt: '镜头' + n,
      seed: 100 + n,
      ratio: '9:16',
      duration: 5,
      steps: 12,
      files: [{ id: 'canal', label: '图1', title: '旧参考' }],
    },
  })
  const runs = [version(2), { ...version(12), status: 'failed', assetId: undefined }, version(1)]
  return { graph, gen, result, assets, version, runs }
}
test('原版与同文件的多次生成独立编号，失败和排队中不占版本号', () => {
  const { result, runs, assets, gen, version } = setup()
  runs.unshift({ ...version(4), status: 'queued' }, version(3, 'motion'))
  const versions = shotVersions(result.data, runs, assets)
  assert.deepEqual(
    versions.map((v) => v.label),
    ['V0 原版', 'V1', 'V2', 'V3'],
  )
  assert.equal(versions.at(-1).current, true)
  assert.equal(versions[0].asset.id, versions.at(-1).asset.id)
  assert.equal(versions[1].asset.id, versions[2].asset.id)
  assert.equal(versions[1].run.nodeId, gen.id)
  delete result.data.assetId
  assert.deepEqual(
    shotVersions(result.data, runs, assets).map((v) => v.label),
    ['V1', 'V2', 'V3'],
  )
})
test('回到 V0 改变预览、下游、模板、对比和时间线，跟随最新恢复 V2', () => {
  const { graph, result, runs, gen, assets } = setup()
  Object.assign(result.data, selectVersion(ORIGINAL))
  validateGraph(graph)
  assert.equal(output(result.data, runs), undefined)
  assert.equal(inputs(graph, 'follow', assets, runs)[0].asset.id, 'motion')
  assert.equal(timeline(graph, assets, runs).clips[0].assetId, 'motion')
  const saved = snapshot(graph, [gen.id], runs, 'test')
  assert.equal(saved.nodes.find((n) => n.id === result.id).data.assetId, 'motion')
  const [a, b] = comparisonPair(comparisonVersions(graph, assets, runs, gen.id))
  assert.equal(a.versionId, ORIGINAL)
  assert.equal(a.resultId, result.id)
  assert.equal(a.pinned, true)
  assert.equal(b.versionId, runs[0].id)
  Object.assign(result.data, selectVersion())
  assert.equal(inputs(graph, 'follow', assets, runs)[0].asset.id, 'new')
  assert.equal(timeline(graph, assets, runs).clips[0].assetId, 'new')
})
test('已固定 V0 或旧版时，等待与失败不抢占选择，新片成功才跟随', () => {
  const { graph, gen, result, runs, assets, version } = setup()
  for (const id of [ORIGINAL, 'private-run-1']) {
    Object.assign(result.data, selectVersion(id))
    const pending = prepareResults(graph, [gen.id], runs)
    const d = pending.nodes.find((n) => n.id === result.id).data
    validateGraph(pending)
    for (const status of ['queued', 'failed', 'paused', 'uncertain']) {
      const jobs = [{ ...version(3), status }, ...runs]
      assert.equal(pinned(d, jobs), id)
      assert.equal(shotVersions(d, jobs, assets).find((v) => v.current).id, id)
    }
    const done = [version(3), ...runs]
    assert.equal(pinned(d, done), undefined)
    assert.equal(output(d, done).id, done[0].id)
    Object.assign(d, selectVersion(ORIGINAL))
    assert.equal(output(d, done), undefined)
  }
})
test('全版本工程包保留原片、已选版本、旧参考和参数，移除远程信息，重复媒体只写一次', async () => {
  const { graph, result, runs, assets } = setup()
  for (const choice of [ORIGINAL, 'private-run-1', undefined]) {
    Object.assign(result.data, selectVersion(choice))
    const doc = portableProject({ ...graph, importedRuns: runs }, assets, runs)
    assert.equal(doc.graph.importedRuns, undefined)
    assert.equal(result.data.runId, choice)
    assert.equal(doc.versions.length, 2)
    assert.equal(doc.media.length, 4)
    assert.doesNotMatch(JSON.stringify(doc), /privatejob|private-run|secret-endpoint/)
    const blob = await writePackage(doc, ({ id }) => new Blob([id]))
    const data = await readPackage(blob, async (m, read) => {
      assert.equal(await (await read()).text(), m.id)
      return 'restored-' + m.id
    })
    const mapped = assets.map((a) => ({ ...a, id: 'restored-' + a.id }))
    const { graph: copy, restored } = restoreProject(data, mapped)
    const d = copy.nodes.find((n) => n.id === result.id).data
    assert.notEqual(copy.id, graph.id)
    assert.equal(d.assetId, 'restored-motion')
    assert.equal(
      shotVersions(d, restored, mapped).find((v) => v.current).label,
      choice === ORIGINAL ? 'V0 原版' : choice ? 'V1' : 'V2',
    )
    assert.equal(restored[1].input.files[0].id, 'restored-canal')
    assert.equal(restored[1].input.seed, 101)
    assert.equal(restored[1].videoId, undefined)
    assert.equal(portableProject(copy, mapped, restored).versions.length, 2)
  }
})
test('跨画布模板的 V0、视频参考、图像候选和再次迁移使用中性文件名', async () => {
  const { graph, gen, runs, assets } = setup()
  const other = snapshot(graph, [gen.id], runs, '第二集')
  const { title } = other.nodes[0].data
  const ref = other.nodes[0]
  ref.data.paint = {
    prompt: '纸船',
    size: '1024x1024',
    versions: [{ assetId: ref.data.assetId, prompt: '纸船', size: '1024x1024', model: 'demo' }],
  }
  const media = assets.map((a) => (a.id === ref.data.assetId ? { ...a, name: 'private-image-task.png' } : a))
  other.nodes.push({
    id: 'ref',
    position: { x: 0, y: 0 },
    data: { kind: 'video', title: '手写参考', assetId: 'new' },
  })
  other.edges.push(edge('ref', gen.id))
  const doc = portableProject(other, media, [])
  assert.equal(doc.versions.length, 0)
  assert.equal(doc.media.length, 2)
  assert.equal(doc.graph.nodes[0].data.title, title)
  assert.ok(doc.media.every((m) => /^generated-\d+\.(mp4|png)$/.test(m.name)))
  const blob = await writePackage(doc, ({ id }) => new Blob([id]))
  const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()))
  assert.doesNotMatch(Object.keys(entries).join(' '), /private/)
  assert.doesNotMatch(new TextDecoder().decode(entries['canvas.json']), /private/)
  const read = await readPackage(blob, (m) => m.id)
  const { graph: copy, restored } = restoreProject(read, media)
  assert.doesNotMatch(JSON.stringify(portableProject(copy, media, restored)), /private/)
})
test('旧包仍能导入为 V0，拒绝漏掉原片或历史参考的包', async () => {
  const { graph, assets, runs } = setup()
  const v1 = {
    version: 1,
    graph,
    media: [
      { id: 'boat', name: 'boat.png' },
      { id: 'motion', name: 'motion.mp4' },
    ],
  }
  const bytes = zipSync(
    {
      'canvas.json': Buffer.from(JSON.stringify(v1)),
      'media/boat': Buffer.from('1'),
      'media/motion': Buffer.from('2'),
    },
    { level: 0 },
  )
  const copy = await readPackage(new Blob([bytes]), (m) => m.id)
  assert.equal(copy.graph.nodes[2].data.assetId, 'motion')
  assert.deepEqual(copy.versions, [])
  for (const missing of ['motion', 'canal']) {
    const doc = portableProject(graph, assets, runs)
    doc.media = doc.media.filter((m) => m.id !== missing)
    let saves = 0
    const blob = await writePackage(doc, (m) => new Blob([m.id]))
    await assert.rejects(
      readPackage(blob, () => saves++),
      /缺少/,
    )
    assert.equal(saves, 0)
  }
})
test('导入历史和远程任务隔离，保存与服务重启后仍能选回原片，禁止跨镜固定', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'take-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { graph, assets, result, runs } = setup()
  result.data.runId = runs[0].id
  const doc = portableProject(graph, assets, runs)
  doc.versions.forEach((v) => {
    v.assetId = 'motion'
    v.status = 'queued'
    v.endpoint = 'no'
    v.videoId = 'unknown'
  })
  const store = createStore(dir)
  const imported = store.importProject(doc)
  assert.equal(store.jobs.rows.length, 0)
  const history = store.projectRuns(imported.id)
  assert.equal(history.length, 2)
  assert.ok(history.every((r) => r.status === 'completed' && !r.endpoint && !r.videoId))
  assert.equal(imported.nodes[2].data.runId, history[0].id)
  imported.nodes[2].data.runId = ORIGINAL
  store.saveProject(imported, 1)
  const reopened = createStore(dir)
  assert.equal(reopened.projectRuns(imported.id).length, 2)
  assert.equal(reopened.projects.rows.find((p) => p.id === imported.id).nodes[2].data.runId, ORIGINAL)
  doc.versions[0].nodeId = 'follow'
  assert.throws(() => store.importProject(doc), /不匹配/)
})

test('原片与已生成版本都可定稿，重试成功后时间线、引用、预览仍使用定稿版', () => {
  const { graph, gen, result, runs, assets, version } = setup()
  for (const [id, assetId, nextId] of [
    [ORIGINAL, 'motion', 'new'],
    [runs[2].id, 'new', 'motion'],
  ]) {
    Object.assign(result.data, finalizeVersion(id))
    validateGraph(graph)
    const pending = prepareResults(graph, [gen.id], runs)
    const next = version(3, nextId)
    const updated = [next, ...runs]
    const selected = pending.nodes.find((n) => n.id === result.id).data
    assert.equal(pinned(selected, updated), id)
    const choices = shotVersions(selected, updated, assets)
    assert.deepEqual(
      choices.filter((v) => v.finalized).map((v) => v.id),
      [id],
    )
    assert.equal(choices.find((v) => v.current).id, id)
    assert.equal(choices.at(-1).id, next.id)
    assert.equal(choices.at(-1).current, false)
    assert.equal(timeline(pending, assets, updated).clips[0].assetId, assetId)
    assert.equal(inputs(pending, 'follow', assets, updated)[0].asset.id, assetId)
    Object.assign(result.data, finalizeVersion(next.id))
    assert.equal(inputs(graph, 'follow', assets, updated)[0].asset.id, nextId)
    Object.assign(result.data, finalizeVersion(next.id, false))
    assert.equal(result.data.finalized, undefined)
    const unlocked = prepareResults(graph, [gen.id], updated)
    assert.equal(timeline(unlocked, assets, updated).clips[0].assetId, nextId)
    assert.equal(timeline(unlocked, assets, [version(4, assetId), ...updated]).clips[0].assetId, assetId)
  }
})
test('收藏和备注精确绑定版本，即使同文件也不串版，清空后移除无用数据', () => {
  const { result, runs, assets } = setup()
  const id = runs[2].id
  const data = { ...result.data, ...reviewTake(result.data, id, { note: '运镜稳定' }) }
  assert.equal(result.data.takeNotes, undefined)
  Object.assign(data, reviewTake(data, id, { favorite: true }))
  const versions = shotVersions(data, runs, assets)
  assert.ok(versions[1].favorite)
  assert.equal(versions[1].note, '运镜稳定')
  assert.equal(versions[1].asset.id, versions[2].asset.id)
  assert.equal(versions[2].favorite, false)
  assert.equal(versions[2].note, undefined)
  Object.assign(data, reviewTake(data, id, { favorite: false }))
  assert.deepEqual(data.takeNotes[id], { note: '运镜稳定' })
  assert.equal(reviewTake(data, id, { note: '' }).takeNotes, undefined)
})
test('工程包重映射定稿和备注 ID，跨镜头注入拒绝导入，复用模板去除审片记录', async () => {
  const { graph, gen, result, runs, assets } = setup()
  const id = runs[2].id
  Object.assign(
    result.data,
    finalizeVersion(id),
    reviewTake(result.data, id, { favorite: true, note: '选此版' }),
  )
  Object.assign(result.data, reviewTake(result.data, ORIGINAL, { note: '备选' }))
  const project = portableProject(graph, assets, runs)
  assert.doesNotMatch(JSON.stringify(project), /private-run/)
  const blob = await writePackage(project, ({ id }) => new Blob([id]))
  const doc = await readPackage(blob, (m) => m.id)
  const { graph: copy, restored } = restoreProject(doc, assets)
  const submitted = copy.nodes.find((n) => n.id === result.id).data
  assert.notEqual(submitted.runId, id)
  assert.equal(submitted.finalized, true)
  assert.equal(submitted.runId, restored[1].id)
  assert.deepEqual(submitted.takeNotes, {
    [ORIGINAL]: { note: '备选' },
    [submitted.runId]: { favorite: true, note: '选此版' },
  })
  const cloned = snapshot(copy, [gen.id], restored, '镜头模板')
  const extracted = cloned.nodes.find((n) => n.id === result.id).data
  assert.equal(extracted.assetId, 'new')
  assert.equal(extracted.takeNotes, undefined)
  assert.equal(extracted.finalized, undefined)
  const second = doc.graph.nodes.find((n) => n.id === 'out')
  second.data.takeNotes = { [doc.versions[0].id]: { note: '错误的引用' } }
  assert.throws(() => restoreProject(doc, assets), /不匹配/)
  const wrong = await writePackage({ ...project, graph: doc.graph }, ({ id }) => new Blob([id]))
  let saves = 0
  await assert.rejects(
    readPackage(wrong, () => saves++),
    /不匹配/,
  )
  assert.equal(saves, 0)
})
test('导入后保存、快照恢复和重启保留定稿，拒绝其他镜头或不存在的版本', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'approved-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { graph, result, runs, assets } = setup()
  Object.assign(
    result.data,
    finalizeVersion(runs[0].id),
    reviewTake(result.data, runs[0].id, { favorite: true }),
  )
  const project = portableProject(graph, assets, runs)
  project.versions.forEach((v) => (v.assetId = 'motion'))
  const store = createStore(dir)
  const imported = store.importProject(project)
  const selected = imported.nodes[2].data.runId
  const saved = store.saveProject(imported, 1)
  const snap = store.snapshots.capture({ projectId: saved.id, revision: 2, name: '定稿' })
  const changed = structuredClone(saved)
  Object.assign(changed.nodes[2].data, finalizeVersion(ORIGINAL, false), { takeNotes: undefined })
  store.saveProject(changed, 2)
  const restarted = createStore(dir)
  await restarted.snapshots.restore({ projectId: saved.id, revision: 3, id: snap.id })
  const current = restarted.projects.rows.find((g) => g.id === saved.id)
  assert.equal(current.nodes[2].data.runId, selected)
  assert.equal(current.nodes[2].data.finalized, true)
  assert.equal(current.nodes[2].data.takeNotes[selected].favorite, true)
  const broken = structuredClone(current)
  broken.nodes.at(-1).data.takeNotes = { [selected]: { favorite: true } }
  assert.throws(() => restarted.saveProject(broken, 4), { status: 409 })
  delete broken.nodes.at(-1).data.takeNotes
  broken.nodes[2].data.runId = 'unknown'
  assert.throws(() => restarted.saveProject(broken, 4), { status: 409 })
})
test('定稿需要已有成片，版本备注只接收长度受限的文字和收藏状态', () => {
  const { graph, result, gen } = setup()
  const original = { ...result.data }
  assert.throws(() => finalizeVersion(EMPTY))
  for (const invalid of [
    { finalized: true },
    { finalized: 'yes', runId: ORIGINAL },
    { finalized: true, runId: ORIGINAL, keepUntilNext: { selected: ORIGINAL, latest: 'x' } },
    { takeNotes: { x: { favorite: 'true' } } },
    { takeNotes: { x: { note: '字'.repeat(TAKE_NOTE_LIMIT + 1) } } },
    { takeNotes: { x: { unknown: 42 } } },
    { takeNotes: { x: null } },
    { takeNotes: [] },
    { takeNotes: { [ORIGINAL]: { favorite: true } }, assetId: undefined },
  ]) {
    result.data = { ...original, ...invalid }
    assert.throws(() => validateGraph(graph), /定稿|备注/)
  }
  result.data = original
  gen.data.takeNotes = { x: { favorite: true } }
  assert.throws(() => validateGraph(graph), /备注/)
})

test('工程和历史版本保留模式与素材节点角色，外部包不能导入本地模型或账单绑定', async () => {
  const { graph, gen, runs, assets } = setup()
  const sourceId = graph.nodes[0].id
  Object.assign(gen.data, {
    videoProfileId: 'private-destination',
    videoMode: 'reference',
    videoRoles: { [sourceId]: 'character1', 'private-unwired': 'scene' },
    connection: { id: 'private-target', key: 'private-key' },
  })
  const run = runs[0]
  run.input.videoMode = 'reference'
  run.input.files[0].role = 'scene'
  run.input.files[0].mappingId = 'private-mapping'
  run.profileId = 'private-billing'
  const doc = portableProject(graph, assets, runs)
  assert.equal(gen.data.videoProfileId, 'private-destination')
  assert.doesNotMatch(JSON.stringify(doc), /private-/)
  assert.equal(doc.versions[0].input.videoMode, 'reference')
  assert.equal(doc.versions[0].input.files[0].role, 'scene')
  const edited = doc.graph.nodes.find((n) => n.id === gen.id).data
  assert.deepEqual(edited.videoRoles, { [sourceId]: 'character1' })
  Object.assign(edited, {
    videoProfileId: 'default',
    connection: { key: 'resurrect' },
    endpoint: 'resurrect',
  })
  Object.assign(doc.versions[0], { profileId: 'resurrect', teamId: 'resurrect', videoId: 'resurrect' })
  doc.versions[0].input.files[0].mappingId = 'resurrect'
  const direct = restoreProject(doc, assets)
  assert.doesNotMatch(JSON.stringify(direct), /resurrect|videoProfileId/)
  const blob = await writePackage(doc, ({ id }) => new Blob([id]))
  const read = await readPackage(blob, (m) => 'copy-' + m.id)
  assert.doesNotMatch(JSON.stringify(read), /resurrect|videoProfileId/)
  const mapped = assets.map((a) => ({ ...a, id: 'copy-' + a.id }))
  const { graph: copy, restored } = restoreProject(read, mapped)
  const shot = copy.nodes.find((n) => n.id === gen.id).data
  assert.equal(shot.videoMode, 'reference')
  assert.deepEqual(shot.videoRoles, { [sourceId]: 'character1' })
  assert.equal(restored[0].input.files[0].id, 'copy-canal')
  assert.equal(restored[0].input.files[0].role, 'scene')
  assert.equal(restored[0].input.videoMode, 'reference')
  const forged = structuredClone(doc)
  forged.versions[0].input.files[0].role = { key: 'bad' }
  assert.throws(() => restoreProject(forged, assets), /素材角色/)
  await assert.rejects(
    readPackage(await writePackage(forged, ({ id }) => new Blob([id])), () =>
      assert.fail('must reject before upload'),
    ),
    /素材角色/,
  )
  forged.versions[0].input.videoMode = 'constructor'
  assert.throws(() => restoreProject(forged, assets), /生成模式/)
})
