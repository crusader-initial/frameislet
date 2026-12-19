import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ORIGINAL, template, validateGraph, assemble, samples } from '../shared/graph.mjs'
import {
  notesFor,
  updateNote,
  frameLabel,
  noteFrame,
  appendRevision,
  promptRevision,
} from '../shared/rework.mjs'
import { snapshotDiff } from '../shared/snapshotDiff.mjs'
import { snapshot } from '../shared/workspace.mjs'
import { portableProject, restoreProject, remapPackage } from '../shared/archive.mjs'

const first = { id: 'first', frame: 42, text: '人物转身自然一些', done: false }
function setup() {
  const graph = template({ title: '运镜', prompt: '图1 纸船随水漂流', files: ['boat.png'] })
  const [, shot, result] = graph.nodes
  const data = result.data
  data.assetId = 'motion'
  data.runId = ORIGINAL
  data.finalized = true
  const run = {
    id: 'sensitive-run',
    nodeId: shot.id,
    status: 'completed',
    progress: 100,
    assetId: 'motion',
    created: 1234,
    input: assemble(graph, shot.id, samples, []),
  }
  Object.assign(data, updateNote(data, ORIGINAL, first.id, first))
  return { graph, shot, result, data, run }
}
test('原片按24帧标记，最后时刻停在实际的最后一帧', () => {
  assert.equal(noteFrame(0, 5), 0)
  assert.equal(noteFrame(1.75, 5), 42)
  assert.equal(noteFrame(5, 5), 119)
  assert.equal(frameLabel(1441), '01:00:01')
})
test('返工记录独立于选版和定稿，修改、排序和删除只触及对应版本', () => {
  const { data, run } = setup()
  Object.assign(data, updateNote(data, run.id, 'other', { ...first, id: 'other', text: '另一版' }))
  Object.assign(data, updateNote(data, ORIGINAL, 'prior', { ...first, id: 'prior', frame: 0 }))
  assert.deepEqual(
    notesFor(data, ORIGINAL).map((n) => n.frame),
    [0, 42],
  )
  Object.assign(data, updateNote(data, ORIGINAL, 'first', { ...first, done: true }))
  assert.ok(notesFor(data, ORIGINAL)[1].done)
  assert.equal(notesFor(data, run.id)[0].text, '另一版')
  Object.assign(data, updateNote(data, run.id, 'other'))
  assert.equal(data.timeNotes[run.id], undefined)
  assert.equal(data.runId, ORIGINAL)
  assert.ok(data.finalized)
})
test('批注转换不会覆盖原提示词，空白或已追加内容不会重复写入', () => {
  const draft = promptRevision(first, false)
  assert.match(draft, /1\.75/)
  const full = appendRevision('原文  ', draft)
  assert.equal(full, '原文  \n\n' + draft)
  assert.equal(appendRevision(full, draft), full)
  assert.equal(appendRevision(full, '  '), full)
})
test('工程包重映射版本号且不携带实际任务编号，模板不复制私有批注，快照反映关闭状态', () => {
  const { graph, data, run, shot, result } = setup()
  Object.assign(data, updateNote(data, run.id, 'new', { ...first, id: 'new', text: '新版本建议' }))
  const a = { graph, order: [] }
  const b = structuredClone(a)
  b.graph.nodes.find((n) => n.id === result.id).data.timeNotes[run.id][0].done = true
  const fields = snapshotDiff(a, b, samples, [run]).rows[0].fields
  assert.equal(fields[0].label, '画面批注')
  assert.match(fields[0].after, /已解决/)
  const pkg = portableProject(graph, samples, [run])
  assert.ok(!JSON.stringify(pkg).includes(run.id))
  const doc = remapPackage(pkg, new Map(samples.map((s) => [s.id, s.id])))
  const loaded = restoreProject(doc, samples)
  const restored = loaded.graph.nodes.find((n) => n.id === result.id).data
  assert.equal(notesFor(restored, ORIGINAL)[0].text, first.text)
  assert.equal(notesFor(restored, loaded.restored[0].id)[0].text, '新版本建议')
  const copy = snapshot(graph, [shot.id], [run], '可复用模板')
  assert.ok(!JSON.stringify(copy).includes('新版本建议'))
})
test('无效帧数、未知属性、重复 ID、无效版本与超长文本会被拦截', () => {
  const { graph, data, shot } = setup()
  validateGraph(graph)
  for (const bad of [
    { frame: -1 },
    { frame: 1.25 },
    { text: '  ' },
    { text: 'a'.repeat(501) },
    { done: 5 },
    { hidden: true },
    { id: 'a/b' },
  ]) {
    data.timeNotes = { [ORIGINAL]: [{ ...first, ...bad }] }
    assert.throws(() => validateGraph(graph), /批注/)
  }
  for (const bad of [{ [ORIGINAL]: [first, first] }, { 'bad/id': [first] }, { x: [] }, true, null]) {
    data.timeNotes = bad
    assert.throws(() => validateGraph(graph), /批注/)
  }
  delete data.timeNotes
  shot.data.timeNotes = { v1: [first] }
  assert.throws(() => validateGraph(graph), /批注/)
})
