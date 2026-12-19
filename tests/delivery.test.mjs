import assert from 'node:assert/strict'
import test from 'node:test'
import { unzipSync } from 'fflate'
import {
  preferences,
  styledCaptions,
  deliveryZip,
  rangeSignature,
  compareRange,
} from '../shared/delivery.mjs'

test('失效选段、顺序变更、增删镜头、成片变化及裁切变更需重新核对，改名和片外修改不影响选段', () => {
  const shots = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, video: { id: 'file-' + id }, duration: 5 }))
  const original = shots.slice(1, 4)
  const selection = rangeSignature(original)
  const prefs = { first: 'b', last: 'd', all: false, selection, mix: { voice: { assetId: 'narration' } } }
  assert.equal(preferences(shots, [], prefs).invalid, false)
  assert.equal(preferences(shots, [], prefs).unverified, false)
  const persisted = JSON.parse(JSON.stringify(prefs, (key, value) => (key === 'file' ? undefined : value)))
  assert.equal(preferences(shots, [], persisted).unverified, false)
  assert.deepEqual(persisted.selection, selection)
  assert.equal(preferences(shots, [], { ...prefs, selection: undefined }).unverified, true)
  assert.equal(
    preferences(
      shots.filter((s) => s.id !== 'b'),
      [],
      prefs,
    ).invalid,
    true,
  )
  assert.equal(preferences([...shots].reverse(), [], prefs).invalid, true)
  assert.equal(preferences(shots, [], undefined).invalid, false)
  const diff = (next) => compareRange(selection, rangeSignature(next))
  assert.equal(diff(original.map((s) => ({ ...s, title: '新标题' }))), undefined)
  assert.equal(diff([...original].reverse()).reordered, true)
  assert.equal(diff(original.slice(1)).removed, 1)
  assert.equal(diff(shots).added, 2)
  assert.equal(diff([...original.slice(0, 2), { ...original[2], video: undefined }]).changed, 1)
  assert.equal(diff([{ ...original[0], video: { id: 'new' } }, ...original.slice(1)]).changed, 1)
  assert.equal(diff([{ ...original[0], cut: { start: 0, end: 4 } }, ...original.slice(1)]).changed, 1)
})

test('export preferences follow shot ids and do not silently reuse deleted media', () => {
  const data = {
    first: 'c',
    last: 'b',
    mix: { source: -1, enabled: true, music: { assetId: 'gone' }, voice: { assetId: 'v', volume: 33 } },
    look: { size: 'bad' },
  }
  const prefs = preferences([{ id: 'a' }, { id: 'c' }, { id: 'b' }], [{ id: 'v', kind: 'audio' }], data)
  assert.deepEqual([prefs.first, prefs.last], [1, 2])
  assert.equal(prefs.mix.music.assetId, '@file')
  assert.equal(prefs.mix.source, 0)
  assert.equal(prefs.look.size, 'md')
  assert.deepEqual(prefs.mix.voice, { assetId: 'v', volume: 33 })
  assert.equal(preferences([{ id: 'b' }, { id: 'c' }], [], data).first, 0)
})
test('styled captions map frame boundaries and escape ASS override syntax', () => {
  const ass = styledCaptions(
    [{ text: '前半句\n{\\pos(7,2)}', start: 24, end: 61 }],
    { top: true, preset: 'box' },
    9,
    16,
  )
  assert.match(ass, /0:00:01.00,0:00:02.54/)
  assert.ok(ass.includes('前半句\\N｛＼pos(7,2)｝'))
  assert.ok(!ass.includes('{'))
})
test('delivery archive has one cut and three matching sidecars, abort is honored', async () => {
  const content = new Blob(['movie'])
  const files = { srt: '对白', ass: '字幕', edl: 'list' }
  const zip = await deliveryZip(content, files)
  const data = unzipSync(new Uint8Array(await zip.arrayBuffer()))
  assert.deepEqual(Object.keys(data).sort(), ['episode.ass', 'episode.edl', 'episode.mp4', 'episode.srt'])
  for (const [ext, text] of Object.entries({ ...files, mp4: 'movie' }))
    assert.equal(new TextDecoder().decode(data['episode.' + ext]), text)
  await assert.rejects(() => deliveryZip(content, files, AbortSignal.abort()), { name: 'AbortError' })
})
