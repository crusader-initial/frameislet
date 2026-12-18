import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY, ORIGINAL } from '../shared/graph.mjs'
import { reviewMatch, reviewStatus } from '../shared/review.mjs'

const data = {
  kind: 'generate',
  title: 'K01 桥边',
  scene: { name: '水巷' },
  shot: { code: 'K01', line: '走到桥边，我们就能看见红纸船了。', staging: '少许涟漪' },
}
const input = {
  prompt: '雨后的巷口。\n\n镜头慢慢滑向江心，跟随红纸船顺流而下。',
  files: [{ id: 'boat', title: '白描水巷', label: '图1' }],
}

test('镜号、场次、对白和上下文可组合搜索，保留命中的原文', () => {
  assert.deepEqual(reviewMatch(data, input, ' ｋ１ 水巷 '), {})
  assert.equal(reviewMatch(data, input, 'K01 水巷 Ｋ１ 走到').snippet.match, '走到')
  assert.equal(reviewMatch(data, input, '桥边 涟漪 江心 红纸船').snippet.label, '对白')
  assert.equal(reviewMatch(data, input, '雨后 白描').snippet.match, '雨后')
  assert.equal(reviewMatch(data, input, '白描').snippet.label, '图1')
  assert.equal(reviewMatch(data, input, '雨后 火车'), null)
})
test('普通生成节点也能搜索简写镜号和长提示词，查询中的符号按原文处理', () => {
  const simple = { title: 'K03 华灯初上' }
  const long = { ...input, prompt: '蓝天'.repeat(200) + '(RED) [35mm]' }
  const hit = reviewMatch(simple, long, 'k3 (red) [35mm]').snippet
  assert.ok(hit.before.startsWith('…'))
  assert.equal(hit.match, '(RED)')
  assert.equal(reviewMatch(simple, long, '[XYZ]'), null)
  assert.deepEqual(reviewMatch(simple, long, ' '), {})
})

const result = { kind: 'result', owner: 'shot' }
const latest = { id: 'r', nodeId: 'shot', status: 'completed', assetId: 'render' }
const video = { id: 'render', kind: 'video' }
const status = (patch = {}) =>
  reviewStatus({ result, runs: [], items: [], offline: false, error: '', ...patch })
test('空快照保留历史版本而不报告素材缺失，真正缺片的选版仍会提示', () => {
  const empty = status({ result: { ...result, runId: EMPTY }, latest, runs: [latest] })
  assert.equal(empty.issue, false)
  assert.equal(empty.ready, true)
  assert.equal(empty.done, false)
  assert.ok(status({ runs: [latest], latest }).issue)
  assert.ok(status({ result: { ...result, runId: ORIGINAL, assetId: 'missing' } }).issue)
  assert.ok(status({ result: { ...result, runId: 'deleted' } }).issue)
})
test('保留成片仍显示最近失败、待核对或无效输入，并指向相应操作', () => {
  const failed = status({ video, latest: { status: 'failed', error: 'HTTP 401' } })
  assert.equal(failed.issue, true)
  assert.equal(failed.done, true)
  assert.equal(failed.action, 'settings')
  assert.equal(failed.task, '未能提交')
  const unknown = status({ video, latest: { status: 'uncertain' } })
  assert.equal(unknown.issue, true)
  assert.equal(unknown.action, 'history')
  assert.equal(status({ error: '未连接参考' }).ready, false)
  assert.equal(status({ video, error: '未连接参考' }).done, true)
})
test('未出队的镜头不再显示可生成，离线时不展示过期百分比', () => {
  const waiting = status({ items: [{ status: 'waiting' }] })
  assert.equal(waiting.ready, false)
  assert.equal(waiting.queued, true)
  assert.equal(waiting.task, '队列中')
  const latest = { status: 'in_progress', progress: 43 }
  assert.equal(status({ latest }).task, '生成中 43%')
  assert.equal(status({ latest, offline: true }).task, '连接中断')
  const partial = status({
    latest,
    video,
    items: [{ status: 'running' }, { status: 'failed', error: '候选二失败' }],
  })
  assert.equal(partial.running, true)
  assert.equal(partial.problem, '候选二失败')
  assert.equal(partial.action, 'queue')
  assert.ok(partial.issue && partial.done)
})
