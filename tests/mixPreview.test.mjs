import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mixFrame, previewSequence, trackTime, previewFrame } from '../shared/mixPreview.mjs'

test('播放中打点读取源片当前帧并扣除入点，不越过选段边界', () => {
  const shot = { record: 48, source: 24, frames: 72 }
  assert.equal(previewFrame(shot, 0.999), 48)
  assert.equal(previewFrame(shot, 1.75), 66)
  assert.equal(previewFrame(shot, 3.999), 119)
  assert.equal(previewFrame(shot, 4), 119)
})

test('混音预览与导出共用裁切、时间轴和缺片跳过规则', () => {
  const video = { id: 'same', name: 'same.mp4', url: '/samples/motion.mp4' }
  const shots = [
    { id: 'missing', duration: 9 },
    { id: 'first', video, cut: { start: 1.25, end: 1.75 }, duration: 0.5 },
    { id: 'missing2', duration: 4 },
    { id: 'second', video, cut: { start: 3, end: 4.25 }, duration: 1.25 },
    { id: 'third', video, cut: { start: 0.04, end: 1.05 }, duration: 1.01 },
  ]
  const sequence = previewSequence(shots)
  assert.equal(sequence.frames, 66)
  assert.equal(mixFrame(sequence, 0).sourceTime, 1.25)
  assert.equal(mixFrame(sequence, 11).sourceTime, 41 / 24)
  const next = mixFrame(sequence, 12)
  assert.equal(next.item.id, 'second')
  assert.equal(next.localFrame, 0)
  assert.equal(next.sourceTime, 3)
  assert.equal(mixFrame(sequence, 42).sourceTime, 1 / 24)
  assert.equal(mixFrame(sequence, 999).sourceTime, 1)
  assert.equal(mixFrame(sequence, -100).frame, 0)
  assert.equal(mixFrame(previewSequence([shots[0]]), 0), undefined)
  const sub = previewSequence(shots.slice(2, 4))
  assert.equal(mixFrame(sub, 0).sourceTime, 3)
  assert.equal(mixFrame(sub, 0).frame, 0)
})
test('旁白仅播放一次，配乐跨切点循环，拖回有效区间恢复旁白', () => {
  assert.equal(trackTime(0, 3, false), 0)
  assert.equal(trackTime(1.25, 3, false), 1.25)
  assert.equal(trackTime(3, 3, false), null)
  assert.equal(trackTime(4, 3, false), null)
  assert.equal(trackTime(4, 3, true), 1)
  assert.equal(trackTime(2, 3, false), 2)
  assert.equal(trackTime(10.25, 0.5, true), 0.25)
  assert.equal(trackTime(10.5, 0.5, true), 0)
  for (const duration of [0, NaN, Infinity, -1]) assert.equal(trackTime(0, duration, true), null)
})
