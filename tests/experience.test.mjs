import assert from 'node:assert/strict'
import test from 'node:test'
import {
  renderSelection,
  saveProblem,
  reviewScope,
  activeShot,
  focusGroup,
  openTool,
  afterSubmission,
} from '../shared/experience.mjs'

test('continuous review respects the original search set in timeline order and never widens an empty selection', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  assert.deepEqual(reviewScope(items, ['c', 'a', 'missing']), [items[0], items[2]])
  assert.deepEqual(reviewScope(items, ['b']), [items[1]])
  assert.deepEqual(reviewScope(items, []), [])
  assert.equal(reviewScope(items, undefined), items)
})
const review = { type: 'review' }
const shot = { type: 'shot', id: 'K1' }
const context = { type: 'context', id: 'K1' }
const image = { type: 'media', id: 'first-image' }
test('a submission keeps the editor, timeline player and filtered review mounted', () => {
  const player = { type: 'timeline' }
  const path = [review, player, shot]
  assert.deepEqual(afterSubmission([...path, { type: 'repeat' }], shot.id), path)
  assert.equal(afterSubmission(path, shot.id)[1], player)
  assert.deepEqual(afterSubmission([shot], 'other'), [])
  assert.deepEqual(afterSubmission([], shot.id), [])
})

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

test('A multi-selection must preflight all explicitly selected generators without submitting the first one', () => {
  const nodes = ['image', 'generate', 'result', 'generate'].map((kind, i) => ({
    id: String(i),
    selected: true,
    data: { kind },
  }))
  assert.deepEqual(renderSelection(nodes), { action: 'preflight', ids: ['1', '3'] })
  assert.deepEqual(renderSelection(nodes.slice(0, 3)), { action: 'render', ids: ['1'] })
  nodes[1].selected = false
  assert.equal(renderSelection(nodes.slice(0, 3)).action, 'select')
})
test('Save conflicts keep a separate recovery path from retryable or invalid saves', () => {
  assert.equal(
    saveProblem(Object.assign(Error('另一窗口已更新这个画布。请先导出备份，再刷新页面。'), { status: 409 }))
      .conflict,
    true,
  )
  assert.equal(saveProblem(Object.assign(Error('素材已更新'), { status: 409 })).conflict, false)
  assert.equal(saveProblem(Error('Failed to fetch')).conflict, false)
})
