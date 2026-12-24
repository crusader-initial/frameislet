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
import { renderSamples, withRenderTiming, timingStatus } from '../shared/renderTiming.mjs'
const baseJob = {
  id: 'current',
  endpoint: 'https://example.invalid',
  profileId: 'video',
  protocol: 'h3',
  model: 'default',
  created: 1e8,
  startedAt: 1e8 + 120000,
  lastPollAt: 1e8 + 240000,
  status: 'in_progress',
  input: { files: [{ label: '图1' }, { label: '音频1' }], steps: 12, duration: 15, ratio: '9:16' },
}
const completed = (id, seconds, overrides = {}) => ({
  ...baseJob,
  id: 'history-' + id,
  created: id * 1000,
  startedAt: id * 1000 + 600000,
  remoteCompletedAt: id * 1000 + 600000 + seconds * 1000,
  updated: id * 1000 + 602000 + seconds * 1000,
  status: 'completed',
  ...overrides,
})
const history = [completed(1, 1100), completed(2, 1157), completed(3, 2800)]
test('单镜估时使用同服务同工作量的中位数，排队和保存不混入模型处理时间', () => {
  const unrelated = [
    { status: 'failed' },
    { profileId: 'different' },
    { protocol: 'custom' },
    { endpoint: 'https://other.invalid' },
    { model: 'other' },
    { sourceOnly: true },
    ...[
      { duration: 6 },
      { steps: 50 },
      { ratio: '1:1' },
      { files: [{ label: '图1' }, { label: '图2' }] },
    ].map((extra) => ({ input: { ...baseJob.input, ...extra } })),
    { startedAt: 0 },
    { remoteCompletedAt: 1 },
    { updated: 1e8 + 1 },
  ].map((patch, i) => completed(i + 4, 5, patch))
  assert.deepEqual(renderSamples(baseJob, [...unrelated, ...history]), {
    count: 3,
    ms: 1157000,
    basis: 'processing',
  })
  const [job] = withRenderTiming([baseJob], history, 5000, baseJob.lastPollAt)
  const result = timingStatus(job, baseJob.lastPollAt + 2000, false)
  assert.equal(result.total, 1277000)
  assert.equal(result.left, 1035000)
  assert.equal(result.age, 2000)
  assert.equal(baseJob.timing, undefined)
  assert.equal(job.timing.at, baseJob.lastPollAt)
  assert.deepEqual(Object.keys(job.timing.sample).sort(), ['basis', 'count', 'ms'])
})
test('前三次只参考已完成的历史。旧记录只有总用时，不当作推理时长', () => {
  for (const samples of [
    [],
    history.slice(0, 1),
    history.slice(0, 2),
    history.map((r) => ({ ...r, startedAt: undefined, remoteCompletedAt: undefined })),
  ]) {
    const [job] = withRenderTiming([baseJob], samples, 5000)
    assert.equal(timingStatus(job, baseJob.lastPollAt, false).left, undefined)
    assert.equal(job.timing.sample?.count ?? 0, samples.length)
    if (samples.length === 3) assert.equal(job.timing.sample.basis, 'legacy')
  }
  const queued = { ...baseJob, teamWaiting: true, status: 'queued' }
  assert.equal(withRenderTiming([queued], history, 5000)[0], queued)
})
test('断网、重连、超期未响应隐藏倒计时。仍有响应但超出估时另行提醒', () => {
  const [job] = withRenderTiming([baseJob], history, 5000)
  const now = job.lastPollAt
  assert.equal(timingStatus(job, now, true).left, undefined)
  for (const status of ['retrying', 'queued', 'downloading', 'completed'])
    assert.equal(timingStatus({ ...job, status }, now, false).left, undefined)
  const late = timingStatus(job, now + 31000, false)
  assert.equal(late.stale, true)
  assert.equal(late.left, undefined)
  const [long] = withRenderTiming([baseJob], history, 60000)
  assert.equal(timingStatus(long, now + 90000, false).stale, false)
  const at = baseJob.startedAt + 1800000
  const slow = timingStatus({ ...job, lastPollAt: at }, at, false)
  assert.equal(slow.slow, true)
  assert.equal(slow.stale, false)
  assert.ok(slow.left < 0)
})
test('新建镜头只参考最近 30 条，本人之外的数据不进入返回字段', () => {
  const many = Array.from({ length: 36 }, (_, i) => completed(i + 1, 600 + i, { projectId: 'private-' + i }))
  assert.deepEqual(renderSamples(baseJob, many), { basis: 'processing', count: 30, ms: 620500 })
  assert.equal(renderSamples({ ...baseJob, endpoint: undefined }, many), undefined)
  assert.equal(renderSamples({ ...baseJob, sourceOnly: true }, many), undefined)
})
