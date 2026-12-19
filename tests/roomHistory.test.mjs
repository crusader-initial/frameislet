import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../server/store.mjs'
import { template, validateGraph } from '../shared/graph.mjs'
import { findNodes } from '../shared/navigator.mjs'
import { setFrame } from '../shared/workspace.mjs'

const example = () =>
  template(
    JSON.parse(readFileSync('shared/cases.json')).find((c) => c.key === 'pair'),
    'history',
    'Canvas',
  )
test('Color labels are searchable and survive subcanvas grouping without changing references', () => {
  const g = example()
  const [a, b] = g.nodes
  a.data.marker = { label: '待补光', color: 'amber' }
  const next = setFrame(g, [a.id, b.id], { id: 'scene-a', name: '小巷' })
  validateGraph(next)
  assert.equal(findNodes(next.nodes, '小巷 待补光')[0].node.id, a.id)
  assert.deepEqual(next.edges, g.edges)
  assert.equal(g.nodes[0].data.frame, undefined)
  for (const marker of [
    { label: '', color: 'amber' },
    { label: 'x', color: 'url(foo)' },
    null,
    { label: 'y'.repeat(25), color: 'blue' },
  ]) {
    next.nodes[0].data.marker = marker
    assert.throws(() => validateGraph(next), /标签/)
  }
})
test('Editor history uses pre-edit state, throttles per project, survives restart and retains named snapshots', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-history-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const store = createStore(root)
  let g = store.saveEdit(example(), 0)
  assert.equal(store.snapshots.rows.length, 0)
  store.snapshots.capture({ projectId: g.id, revision: g.revision, name: 'protected' })
  assert.throws(() => store.saveEdit(g, 0), /已更新/)
  assert.equal(store.snapshots.rows.length, 1)
  g = store.saveEdit({ ...g, name: 'one' }, g.revision)
  const history = () => store.snapshots.rows.filter((r) => r.source === 'periodic' && r.projectId === g.id)
  assert.equal(history()[0].graph.name, 'Canvas')
  now += 899999
  g = store.saveEdit({ ...g, name: 'two' }, g.revision)
  assert.equal(history().length, 1)
  const other = store.saveEdit({ ...g, id: 'other' }, 0)
  store.saveEdit({ ...other, name: 'another' }, other.revision)
  now++
  for (let i = 0; i < 12; i++) {
    g = store.saveEdit({ ...g, name: 'edit-' + i }, g.revision)
    now += 900000
  }
  assert.equal(history().length, 10)
  const reopened = createStore(root)
  const rows = reopened.snapshots.list(g.id)
  assert.equal(rows.length, 11)
  assert.equal(rows.at(-1).name, 'protected')
  assert.equal(reopened.snapshots.list('other').length, 1)
  assert.equal(reopened.snapshots.rows.find((r) => r.id === rows[0].id).graph.name, 'edit-10')
})
