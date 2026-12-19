import test from 'node:test'
import assert from 'node:assert/strict'
import {
  comparisonVersions,
  comparisonPair,
  comparisonDelta,
  promptChanges,
  stepTime,
  reviewTime,
} from '../shared/compare.mjs'
import { generator, node, samples, output } from '../shared/graph.mjs'

test('compare the submitted model, parameters, ordered references and elapsed job times', () => {
  const file = { id: 'abc', label: '图1', title: '山' }
  const input = { prompt: '甲', duration: 5, seed: 9, steps: 12, ratio: '16:9', files: [file] }
  const a = { run: { model: 'm', created: 100, updated: 2300, input } }
  const b = {
    run: {
      model: 'n',
      created: 80,
      updated: 8080,
      input: {
        ...input,
        seed: 0,
        steps: 16,
        prompt: '乙',
        files: [
          { ...file, id: 'def' },
          { ...file, label: '图2' },
        ],
      },
    },
  }
  assert.deepEqual(comparisonDelta([a, b]), {
    available: true,
    fields: ['steps', 'seed'],
    files: [0, 1],
    references: [0, 1],
    model: true,
    prompt: true,
    elapsed: [2200, 8000],
  })
  const renamed = { run: { ...a.run, input: { ...input, files: [{ ...file, title: '雨山' }] } } }
  assert.deepEqual(comparisonDelta([a, renamed]).references, [])
  assert.deepEqual(
    comparisonDelta([a, { run: { input: { ...input, files: [{ ...file, label: '图2' }] } } }]).references,
    [0],
  )
})

test('imports and missing metadata do not invent parameter differences or generation times', () => {
  const a = { run: { model: 'm', created: 100, input: { files: [{ id: 'asset' }], prompt: '甲', seed: 0 } } }
  for (const peer of [undefined, { asset: { id: 'imported' } }]) {
    const delta = comparisonDelta([a, peer])
    assert.equal(delta.available, false)
    assert.equal(delta.prompt, false)
    assert.equal(delta.model, false)
    assert.deepEqual(delta.fields, [])
    assert.deepEqual(delta.references, [])
    assert.deepEqual(delta.elapsed, [undefined, undefined])
  }
  const unknown = comparisonDelta([a, { run: { ...a.run, model: undefined, updated: 90 } }])
  assert.equal(unknown.model, false)
  assert.deepEqual(unknown.elapsed, [undefined, undefined])
})

function fixture() {
  const a = generator('shot-a', 'out-a', 0, 0)
  const b = generator('shot-b', 'out-b', 400, 0)
  a[0].data.title = '桥下'
  b[0].data.title = '灯影'
  a[1].data.runId = 'a-v1'
  const nodes = [...a, ...b]
  const run = (id, nodeId, assetId, status = 'completed') => ({ id, nodeId, assetId, status })
  const runs = [
    run('a-v4', 'shot-a', 'pending', 'in_progress'),
    run('a-v3', 'shot-a', 'absent'),
    run('b-v1', 'shot-b', 'night'),
    run('a-v2', 'shot-a', 'dawn'),
    run('a-v1', 'shot-a', 'dusk'),
  ]
  const assets = ['night', 'dawn', 'dusk', 'private'].map((id) => ({
    id,
    url: '/media/' + id,
    kind: 'video',
    title: id,
    generated: true,
  }))
  return { graph: { nodes }, runs, assets: [...assets, ...samples] }
}

test('选择目标分镜时按选中版与同镜次新版本配对，不混入未完成、缺失或其他项目的文件', () => {
  const { graph, assets, runs } = fixture()
  const list = comparisonVersions(graph, assets, runs, 'shot-a')
  assert.equal(list.length, 3)
  const [a, b] = comparisonPair(list)
  assert.equal(a.key, 'run-a-v1')
  assert.equal(a.resultId, 'out-a')
  assert.equal(a.current, true)
  assert.equal(a.pinned, true)
  assert.equal(a.title, '桥下 · V1')
  assert.equal(b.key, 'run-a-v2')
  assert.equal(b.title, '桥下 · V2')
  assert.equal(b.current, false)
  assert.deepEqual(list, comparisonVersions(graph, assets, runs, 'out-a'))
  const result = graph.nodes[1]
  assert.equal(output(result.data, runs).assetId, a.asset.id)
  result.data.runId = b.run.id
  const rescanned = comparisonVersions(graph, assets, runs, 'shot-a')
  assert.equal(comparisonPair(rescanned)[0].key, b.key)
  assert.equal(output(result.data, runs).assetId, b.asset.id)
  // Switching which version is in use must not swap the viewer underneath the user.
  assert.deepEqual(
    comparisonPair(rescanned, [a.key, b.key]).map((v) => v.key),
    [a.key, b.key],
  )
})

test('跨镜比较允许选择导入成片、本机视频和内容相同的不同运行记录', () => {
  const { graph, assets, runs } = fixture()
  graph.nodes.push(node('imported', 0, 0, { kind: 'video', assetId: 'motion', title: '参考运动' }))
  assets.push({ id: 'library', title: '水面', kind: 'video', url: '/media/water' })
  graph.nodes[1].data.assetId = 'night'
  const versions = comparisonVersions(graph, assets, runs, 'shot-b')
  const [a, b] = comparisonPair(versions)
  assert.equal(a.owner, 'shot-b')
  assert.equal(b.owner, 'shot-a')
  assert.equal(versions.filter((v) => v.asset.id === 'motion').length, 1)
  const chosen = comparisonPair(versions, ['asset-library', 'node-out-a'])
  assert.equal(chosen[0].title, '水面')
  assert.equal(chosen[1].title, '桥下 · V0 原版')
  assert.equal(chosen[1].resultId, 'out-a')
  assert.equal(chosen[1].run, undefined)
  const dup = comparisonVersions(graph, assets, [{ ...runs[4], id: 'same-media' }, ...runs], 'shot-a')
  assert.equal(dup.filter((v) => v.asset.id === 'dusk').length, 2)
})

test('空工程和单视频提供空槽位，缺少结果节点的历史视频不可固定', () => {
  assert.deepEqual(comparisonPair(comparisonVersions({ nodes: [] }, samples, [])), [undefined, undefined])
  const { assets, runs } = fixture()
  const pair = comparisonPair(comparisonVersions({ nodes: [] }, assets, [runs[2]]))
  assert.equal(pair[0].asset.id, 'night')
  assert.equal(pair[0].resultId, undefined)
  assert.equal(pair[1], undefined)
})

test('提示词差异保留换行和标点，支持中文与长文本', () => {
  const a = '图1的纸船\n向左漂流，停在桥下。'
  const b = '图1的纸船\n向右漂流，停在桥下。'
  function verify(left, right) {
    const result = promptChanges(left, right)
    assert.deepEqual(
      result.map((side) => side.map((span) => span.text).join('')),
      [left, right],
    )
    return result
  }
  const diff = verify(a, b)
  assert.match(diff[0].find((s) => s.changed).text, /左/)
  assert.match(diff[1].find((s) => s.changed).text, /右/)
  assert.ok(diff[0].some((s) => !s.changed && s.text.includes('桥下')))
  assert.ok(
    verify(a, a)
      .flat()
      .every((s) => !s.changed),
  )
  verify('', b)
  verify('船'.repeat(1000) + a, '船'.repeat(1000) + b)
  verify(a.repeat(400), b.repeat(400))
})

test('24 fps 同步进度有界，短片在长片结束前停在尾帧', () => {
  const limit = 5.04
  assert.equal(stepTime(0, 1, limit), 1 / 24)
  assert.equal(stepTime(1, -1, limit), 23 / 24)
  assert.equal(stepTime(0, -1, limit), 0)
  assert.equal(stepTime(limit, 1, limit), limit)
  assert.equal(reviewTime(8, limit), limit)
  assert.equal(reviewTime(2, limit), 2)
})
