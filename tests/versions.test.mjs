import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import {
  ORIGINAL,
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
