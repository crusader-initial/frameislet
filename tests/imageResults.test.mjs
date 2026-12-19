import test from 'node:test'
import assert from 'node:assert/strict'
import { trackImage, settleImage } from '../shared/imageResults.mjs'
import { openTool } from '../shared/experience.mjs'

const job = { id: 'req1', prompt: 'lake', size: '1024x1024', model: 'demo' }
const paint = { prompt: 'next draft', size: '512x512', versions: [], job }
const g = {
  nodes: [
    { id: 'ref', data: { kind: 'image', paint } },
    { id: 'other', data: { kind: 'image', assetId: 'another-image' } },
  ],
  edges: [],
}
test('the first image becomes active and retains the submitted inputs, not later draft edits', () => {
  const { nodes } = settleImage(g, 'ref', 'req1', 'blue')
  assert.equal(nodes[0].data.assetId, 'blue')
  assert.deepEqual(nodes[0].data.paint.versions, [
    { assetId: 'blue', prompt: 'lake', size: '1024x1024', model: 'demo' },
  ])
  assert.equal(nodes[0].data.paint.prompt, 'next draft')
  assert.equal(nodes[0].data.paint.job, undefined)
  assert.equal(g.nodes[0].data.paint.job, job)
  assert.equal(nodes[1], g.nodes[1])
})
test('adding a second image, duplicate replies, and failed renders leave the selected reference intact', () => {
  const first = settleImage(g, 'ref', 'req1', 'blue')
  first.nodes[0].data.paint.job = { ...job, id: 'req2' }
  for (const [id, count] of [
    ['gold', 2],
    ['blue', 1],
    [undefined, 1],
  ]) {
    const output = settleImage(first, 'ref', 'req2', id)
    assert.equal(output.nodes[0].data.assetId, 'blue')
    assert.equal(output.nodes[0].data.paint.job, undefined)
    assert.equal(output.nodes[0].data.paint.versions.length, count)
    assert.equal(settleImage(output, 'ref', 'req2', 'replayed'), output)
  }
})
test('undo and redo keep generated images without overwriting the old draft', () => {
  const history = {
    nodes: [
      { id: 'ref', data: { kind: 'image', paint: { prompt: 'earlier', size: '512x512', versions: [] } } },
    ],
  }
  const pending = trackImage(history, 'ref', job)
  assert.equal(trackImage(pending, 'ref', { ...job, id: 'req2' }), pending)
  const output = settleImage(pending, 'ref', 'req1', 'blue')
  assert.equal(output.nodes[0].data.paint.prompt, 'earlier')
  assert.equal(output.nodes[0].data.assetId, 'blue')
  assert.equal(output.nodes[0].data.paint.versions[0].prompt, 'lake')
  assert.equal(history.nodes[0].data.paint.job, undefined)
})
test('stray results cannot be applied to deleted, copied or newer cards', () => {
  assert.equal(settleImage(g, 'missing', 'req1', 'red'), g)
  assert.equal(settleImage(g, 'ref', 'req9', 'red'), g)
  assert.equal(settleImage(g, 'other', 'req1', 'red'), g)
})
test('image configuration and preview keep a route back to the draft', () => {
  const parent = { type: 'paint', id: 'ref' }
  for (const child of [
    { type: 'settings', imageSetup: true },
    { type: 'media', id: 'blue' },
  ]) {
    assert.deepEqual(openTool([parent], child), [parent, child])
  }
})
