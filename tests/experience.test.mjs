import assert from 'node:assert/strict'
import test from 'node:test'
import { activeShot, focusGroup, openTool } from '../shared/experience.mjs'

const review = { type: 'review' }
const shot = { type: 'shot', id: 'K1' }
const context = { type: 'context', id: 'K1' }
const image = { type: 'media', id: 'first-image' }

test('close a media preview one level at a time and keep the original review panel', () => {
  const path = [review, shot, context, image].reduce(openTool, [])
  assert.deepEqual(path, [review, shot, context, image])
  assert.equal(path[0], review)
  assert.deepEqual(openTool(path, undefined), [])
})
test('switching shots or returning to a parent replaces descendants without cycles', () => {
  const other = { type: 'shot', id: 'K2' }
  assert.deepEqual(openTool([review, shot], other), [review, other])
  assert.deepEqual(openTool([review, shot, context, image], shot), [review, shot])
  assert.deepEqual(openTool([review, shot, { type: 'params' }], image), [review, shot, image])
})
test('asset and compare tools return to their caller when moving to an unrelated tool', () => {
  const assets = { type: 'assets', id: 'K1' },
    compare = { type: 'compare', id: 'K1' },
    frame = { type: 'frame', id: 'K1' }
  assert.deepEqual(openTool([shot, assets], image), [shot, assets, image])
  assert.deepEqual(openTool([shot, assets], context), [shot, context])
  assert.deepEqual(openTool([shot, compare], frame), [shot, compare, frame])
  assert.deepEqual(openTool([shot, compare], context), [shot, context])
})
const card = (id, kind = 'image', scene, owner) => ({
  id,
  data: { kind, owner, scene: scene ? { id: scene } : undefined },
})
const first = card('first', 'generate', 'a'),
  second = card('second', 'generate', 'b'),
  out = card('out', 'result', 'b', 'second')
const shots = [second, first]
const select = (n) => ({ ...n, selected: true })
test('dock respects the active scene, custom timeline order and selected result owner', () => {
  assert.equal(activeShot([first, second], shots, 'a'), 1)
  assert.equal(activeShot([first, second], shots, 'b'), 0)
  assert.equal(activeShot([first, second, select(out)], shots, 'a'), 0)
  assert.equal(activeShot([first, second], shots, 'unrelated'), -1)
  assert.equal(activeShot([first, second], shots, ''), -1)
  assert.equal(activeShot([card('first', 'generate'), card('second', 'generate')], shots, ''), 0)
})
test('no default editor on an empty board, a reference or multiple selected cards', () => {
  assert.equal(activeShot([], [], ''), -1)
  assert.equal(activeShot([first, select(card('other'))], shots, 'a'), -1)
  assert.equal(activeShot([select(first), select(out), second], shots, 'a'), -1)
})
test('fit new cards locally and zoom to the generator when many references were imported', () => {
  const refs = Array.from({ length: 8 }, (_, i) => card('ref' + i))
  const group = [second, out, ...refs]
  assert.deepEqual(
    focusGroup(
      [first, ...group],
      group.map((n) => n.id),
    ),
    [second, out],
  )
  assert.deepEqual(
    focusGroup(
      [first, ...group],
      refs.map((n) => n.id),
    ),
    refs,
  )
  assert.deepEqual(focusGroup([first, ...group], ['ref1', 'missing']), [refs[1]])
})

test('editing a shot from the timeline keeps both the player and its review origin', () => {
  const timeline = { type: 'timeline' }
  const stack = openTool([review], timeline)
  const editing = openTool(stack, shot)
  assert.deepEqual(editing, [review, timeline, shot])
  assert.equal(editing[1], timeline)
  assert.deepEqual(openTool(editing, timeline), stack)
})
