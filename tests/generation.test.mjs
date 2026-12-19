import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  describeRun,
  elapsedTime,
  isPending,
  needsReview,
  progressOf,
  unreadTask,
} from '../shared/generation.mjs'
import { pending } from '../server/h3.mjs'

test('重新打开可看到刚结束的任务，关闭提示后不再重复，导入历史不触发', () => {
  const done = { id: 'recent', status: 'completed', updated: 4000 }
  assert.equal(unreadTask(done, null, null, 4100), done.id)
  assert.equal(unreadTask(done, null, 'recent@4000', 4100), undefined)
  assert.equal(unreadTask(done, null, null, 4000000), undefined)
  assert.equal(unreadTask(done, done.id, null, 4000000), done.id)
  assert.equal(unreadTask({ ...done, updated: undefined }, null, null, 4100), undefined)
  assert.equal(unreadTask(undefined, null, null), undefined)
})

test('本机收到请求和模型接收有不同提示，下载时还不能播放', () => {
  for (const status of ['saving', 'sending', 'submitting']) {
    const info = describeRun({ status })
    assert.ok(info.running)
    assert.doesNotMatch(info.title, /模型已接收|生成成功/)
  }
  for (const status of ['queued', 'in_progress']) {
    assert.match(describeRun({ status, videoId: 'task' }).title, /模型已接收/)
  }
  assert.equal(describeRun({ status: 'downloading', progress: 100 }).running, true)
  assert.notEqual(describeRun({ status: 'downloading' }).action, 'play')
  assert.equal(describeRun({ status: 'completed' }).action, 'play')
})

test('服务器不报进度或进度无效时只显示等待，不伪造百分比', () => {
  for (const progress of [0, undefined, NaN, Infinity, -1, 210])
    assert.equal(progressOf({ status: 'in_progress', progress }), undefined)
  assert.match(describeRun({ status: 'in_progress', progress: 0 }).hint, /暂未提供进度/)
  assert.equal(progressOf({ status: 'in_progress', progress: 42.3 }), 42)
  for (const status of ['queued', 'retrying', 'downloading', 'completed', 'failed'])
    assert.equal(progressOf({ status, progress: 100 }), undefined)
  assert.equal(elapsedTime(69540), '01:09')
  assert.equal(elapsedTime(3661999), '01:01:01')
  assert.equal(elapsedTime(-999), '00:00')
})

test('查询失败时不误报生成失败，也不把上次进度当作实时进度', () => {
  for (const status of ['submitting', 'queued', 'in_progress', 'downloading', 'retrying']) {
    const info = describeRun({ status, progress: 65 }, true)
    assert.equal(info.progress, undefined)
    assert.equal(info.tone, 'warn')
    assert.ok(info.running)
  }
  assert.equal(describeRun({ status: 'completed' }, true).tone, 'ok')
  for (const status of ['paused', 'uncertain', 'unconfirmed']) {
    assert.equal(needsReview({ status }), true)
    assert.equal(describeRun({ status }).tone, 'warn')
  }
  assert.match(describeRun({ status: 'uncertain' }).hint, /核对/)
  assert.match(describeRun({ status: 'uncertain', videoId: 'old' }).hint, /恢复查询/)
  assert.equal(needsReview({ status: 'failed' }), false)
})

test('不同错误对应具体的修复建议，保留原始错误给详情查看', () => {
  const checks = [
    ['模型连接超时', 'settings', /超时/],
    ['HTTP 401 invalid key', 'settings', /拒绝/],
    ['HTTP 422 invalid media', 'context', /参数/],
    ['HTTP 500 CUDA out of memory', 'context', /显存/, 'old'],
    ['HTTP 404', 'settings', /找不到/, 'old'],
    ['HTTP 500 model failed', 'history', /生成失败/, 'old'],
  ]
  for (const [error, action, title, videoId] of checks) {
    const info = describeRun({ status: 'failed', error, videoId })
    assert.equal(info.action, action)
    assert.equal(info.tone, 'bad')
    assert.match(info.title, title)
    assert.doesNotMatch(info.hint, /HTTP/)
  }
})

test('前端与服务端对所有持久化任务的在途判断保持一致', () => {
  for (const status of [
    'submitting',
    'queued',
    'in_progress',
    'downloading',
    'retrying',
    'paused',
    'uncertain',
    'failed',
    'completed',
  ]) {
    const run = { status }
    assert.equal(isPending(run), pending(run), status)
    assert.equal(describeRun(run).running, pending(run), status)
  }
})

test('下载失败保留已生成的结果，提醒只取回原文件', () => {
  const job = { status: 'download_failed', videoId: 'done', error: 'HTTP 404' }
  assert.ok(needsReview(job))
  const info = describeRun(job)
  assert.match(info.title, /生成完成/)
  assert.match(info.hint, /重新下载/)
  assert.equal(info.running, false)
  assert.equal(info.action, 'history')
})
