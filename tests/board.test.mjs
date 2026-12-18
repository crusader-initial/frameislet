import test from 'node:test'
import assert from 'node:assert/strict'
import {
  boardChanges,
  boardPreferences,
  groupKeys,
  hiddenCards,
  preservePositions,
} from '../shared/board.mjs'

const node = (id, x, y, width = 300, height = 200, data = {}) => ({
  id,
  position: { x, y },
  measured: { width, height },
  data,
})
const drag = (id, x, y, dragging = true) => ({ type: 'position', id, position: { x, y }, dragging })
const a = node('a', 0, 0, 300, 200, { scene: { id: 'one' }, frame: { id: 'two' } })
const b = node('b', 400, 0, 300, 200, { scene: { id: 'one' } })
const c = node('c', 400, 400, 300, 200, { frame: { id: 'two' } })
const nodes = [a, b, c]
test('scene and group collapse compose without modifying nodes or hiding unrelated members', () => {
  const before = structuredClone(nodes)
  assert.deepEqual(groupKeys(a), ['scene:one', 'frame:two'])
  assert.deepEqual([...hiddenCards(nodes, new Set(['frame:two']))], ['a', 'c'])
  assert.deepEqual([...hiddenCards(nodes, new Set(['scene:one', 'frame:two']))], ['a', 'b', 'c'])
  assert.deepEqual([...hiddenCards(nodes, new Set(['scene:one']))], ['a', 'b'])
  assert.deepEqual(nodes, before)
})
test('board preferences reject stale ids, ambiguous marks and invalid viewports', () => {
  const mark = { name: 'foo', x: 200, y: -1, zoom: 0.5, scene: 'deleted' }
  const prefs = boardPreferences(nodes, {
    locked: ['a', 'a', 'none'],
    folded: ['scene:one', 'two'],
    snap: false,
    marks: [mark, mark, null, { ...mark, name: 'bad', zoom: 0 }, { ...mark, name: 'other', y: Infinity }],
  })
  assert.deepEqual(prefs, {
    locked: ['a'],
    folded: ['scene:one'],
    marks: [{ ...mark, scene: '' }],
    snap: false,
    compact: true,
  })
  assert.equal(boardPreferences(nodes, null).snap, true)
})
test('locked cards keep coordinates after layout, even when the result ordering changes', () => {
  const ordered = { nodes: [node('c', 1, 2), node('b', 3, 4), node('a', 5, 6)] }
  const result = preservePositions(ordered, nodes, new Set(['a', 'c']))
  assert.deepEqual(
    result.nodes.map((n) => n.position),
    [c.position, { x: 3, y: 4 }, a.position],
  )
  assert.deepEqual(ordered.nodes[0].position, { x: 1, y: 2 })
})
test('dragging a selection keeps its offsets and produces temporary alignment guides', () => {
  const moved = [drag('a', 6, 398), drag('b', 406, 398)]
  const lineup = [a, b, node('align', 900, 400)]
  const { changes, guides } = boardChanges(lineup, moved, new Set(), new Set(), 1, true)
  assert.deepEqual(
    changes.map((c) => c.position),
    [
      { x: 6, y: 400 },
      { x: 406, y: 400 },
    ],
  )
  assert.equal(guides[0].axis, 'y')
  const drop = boardChanges(
    lineup,
    moved.map((c) => ({ ...c, dragging: false })),
    new Set(),
    new Set(),
    1,
    true,
  )
  assert.deepEqual(
    drop.changes.map((c) => c.position),
    changes.map((c) => c.position),
  )
  assert.equal(drop.guides.length, 0)
  assert.equal(moved[0].position.y, 398)
})
test('ignores hidden targets, inaccessible selections and non-drag layout changes', () => {
  const raw = [
    drag('a', 403, 398),
    drag('b', 98, 54),
    { type: 'select', id: 'c', selected: true },
    { type: 'dimensions', id: 'c' },
  ]
  const { changes, guides } = boardChanges(nodes, raw, new Set(['b']), new Set(['c']), 1, true)
  assert.deepEqual(changes, [drag('a', 400, 398), raw[3]])
  assert.equal(guides.length, 1)
  const keyboard = [{ type: 'position', id: 'b', position: { x: 403, y: 399 } }]
  assert.deepEqual(boardChanges(nodes, keyboard, new Set(), new Set(), 1, true).changes, keyboard)
})
test('snapping respects zoom, bypass switch, card centers and distance', () => {
  const target = node('d', 800, 0, 200, 120)
  const move = (zoom, snap = true, y = 0) =>
    boardChanges([a, target], [drag('a', 755, y)], new Set(), new Set(), zoom, snap)
  assert.equal(move(1).changes[0].position.x, 750)
  assert.equal(move(2).changes[0].position.x, 755)
  assert.equal(move(1, false).changes[0].position.x, 755)
  assert.equal(move(1, true, 3000).changes[0].position.x, 755)
})
