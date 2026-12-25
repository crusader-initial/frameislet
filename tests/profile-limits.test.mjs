import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createSettings } from '../server/settings.mjs'
import { createClient } from '../server/h3.mjs'
import { profileLimits } from '../shared/profileLimits.mjs'
import { discoverLimits } from '../shared/videoLimits.mjs'
import { videoProblem } from '../shared/protocols.mjs'
import { comparisonDelta } from '../shared/compare.mjs'

const base = 'http://localhost:4389'
const caps = {
  maxImages: 2,
  maxVideos: 0,
  maxAudio: 1,
  maxReferences: 3,
  durations: [5, 8],
  ratios: ['16:9'],
  maxPrompt: 512,
}
test('自定义能力跟随连接保存，切换或还原该连接不影响其他卡片', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'limits-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const settings = createSettings(dir, {})
  const item = {
    name: '预览专用',
    base,
    protocol: 'h3',
    model: 'preview',
    activate: false,
    capabilities: caps,
  }
  const first = settings.saveProfile(item).items.at(-1)
  const after = createSettings(dir, {})
  const { config, view } = after.forWorkspace(first.id, true)
  assert.deepEqual(view.connection.capabilities, caps)
  assert.deepEqual(config.capabilities, caps)
  assert.equal(createClient(config).limits().maxImages, 2)
  assert.equal(view.videoChoices.items[0].capabilities, undefined)
  const cleared = after.saveProfile({ ...item, id: first.id, capabilities: null })
  assert.equal(cleared.items.at(-1).capabilities, undefined)
  assert.equal(createClient(after.forWorkspace(first.id, true).config).limits().maxImages, 9)
})
test('能力上限与服务声明取交集，不允许提高协议边界', () => {
  const limits = profileLimits({ protocol: 'h3', capabilities: caps })
  const remote = discoverLimits(
    limits,
    [{ id: 'preview', frameislet: { maxImages: 1, durations: [4, 5] } }],
    'preview',
  )
  assert.deepEqual(remote.durations, [5])
  assert.equal(remote.maxImages, 1)
  assert.equal(remote.maxVideos, 0)
  for (const [protocol, capabilities] of [
    ['frameislet-json', { maxVideos: 1 }],
    ['h3', { modes: ['edit'] }],
    ['h3', { ratios: [] }],
    ['h3', { maxAudio: 99 }],
    ['h3', { key: 'not allowed' }],
    ['hailuo', caps],
    ['ltx-msr', { modes: ['dialogue'], maxImages: 1 }],
  ]) {
    assert.throws(() => profileLimits({ protocol, capabilities }))
  }
  assert.throws(() => discoverLimits(limits, [{ id: 'preview', frameislet: { durations: [7] } }], 'preview'))
})
test('MSR 自定义分辨率和模式同步进入预检与客户端', () => {
  const config = { base, protocol: 'ltx-msr', capabilities: { modes: ['dialogue'], resolutions: ['960p'] } }
  const available = createClient(config).limits()
  assert.deepEqual(available.resolutions, ['960p'])
  const assets = [{ id: 'a', kind: 'image', mime: 'image/jpeg', size: 1000 }]
  const input = {
    files: [{ id: 'a', label: '图1' }],
    prompt: '走过石桥',
    duration: 5,
    ratio: '16:9',
    steps: 8,
    seed: 100,
    resolution: '480p',
  }
  assert.match(videoProblem(input, assets, config.protocol, available), /960p/)
  assert.match(videoProblem({ ...input, resolution: '960p' }, assets, config.protocol, available), /模式/)
})
test('双版本对比展示模式和素材用途的差异', () => {
  const pair = ['reference', 'frames'].map((videoMode, i) => ({
    run: {
      protocol: 'happywan',
      input: { videoMode, files: [{ id: 'img', label: '图1', role: i ? 'first' : 'scene' }] },
    },
  }))
  const delta = comparisonDelta(pair)
  assert.ok(delta.fields.includes('videoMode'))
  assert.deepEqual(delta.references, [0])
})
