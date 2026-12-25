import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSettings } from '../server/settings.mjs'
import { videoAdapter } from '../server/adapters.mjs'
import { assemble, inputs, samples, template, validateGraph, ltxBackgroundEnabled } from '../shared/graph.mjs'
import { videoDescriptor, videoLimits, videoProblem } from '../shared/protocols.mjs'
import { usesVideoField, videoResolution } from '../shared/providers.mjs'
import { portableProject, remapPackage, restoreProject } from '../shared/archive.mjs'
import { changeBatch } from '../shared/batch-edit.mjs'
import { comparisonDelta } from '../shared/compare.mjs'
import { inputChanges } from '../shared/takes.mjs'
import { planQueue } from '../shared/queue.mjs'

const protocol = 'ltx-msr'
const profile = { protocol, name: 'LTX', base: 'http://127.0.0.1:18188', activate: false }
function setup(files = ['boat.png', 'lake.wav', 'canal.png']) {
  const graph = template({ files, title: 'Test', prompt: '纸船在河上漂流', ratio: '9:16' })
  const node = graph.nodes.find((n) => n.data.kind === 'generate')
  Object.assign(node.data, { steps: 12, resolution: '1080p', seed: 0 })
  const assembleFor = (p = protocol) => assemble(graph, node.id, samples, [], p)
  return { graph, node, assembleFor }
}
test('自部署 MSR 连接单独保存，成员只能看到管理员开放的连接', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'frameislet-msr-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const env = { H3_API_KEY: crypto.randomUUID(), FRAMEISLET_MODE: 'team', FRAMEISLET_LTX_URL: '' }
  const settings = createSettings(dir, env)
  const item = settings.saveProfile(profile).items.find((p) => p.protocol === protocol)
  assert.equal(settings.forWorkspace(item.id, false).view.videoChoices.unavailable, true)
  settings.saveProfile({ ...profile, id: item.id, teamVisible: true })
  const s = createSettings(dir, env)
  assert.equal(s.forWorkspace('', true).config.protocol, 'h3')
  const { view, config } = s.forWorkspace(item.id, false)
  assert.equal(view.connection.protocol, protocol)
  assert.equal(view.connection.model, videoDescriptor(protocol).fallback)
  assert.equal(config.key, '')
  assert.equal(view.connection.external, undefined)
  assert.equal(videoAdapter(protocol).path, '/prompt')
  assert.ok(!JSON.stringify(view).includes(env.H3_API_KEY))
})

test('老镜头切换到 MSR 后用独立画质与步数，批量精修不会改变 H3 参数', () => {
  const { graph, node, assembleFor } = setup()
  const before = assembleFor('h3')
  const base = assembleFor()
  assert.equal(videoProblem(base, samples, protocol), '')
  assert.equal(base.seed, 0)
  assert.equal(base.resolution, '480p')
  assert.equal(base.steps, 8)
  assert.equal(usesVideoField(protocol, 'steps'), false)
  assert.equal(videoResolution(protocol, base), '480p')
  const updated = changeBatch(graph, [node.id], {
    steps: '',
    mode: 'keep',
    ratio: '',
    seed: '',
    resolution: '960p',
    protocol,
  })
  const next = assemble(updated.graph, node.id, samples, [], protocol)
  assert.equal(next.steps, 11)
  assert.equal(next.resolution, '960p')
  assert.deepEqual(assemble(updated.graph, node.id, samples, [], 'h3'), before)
  assert.deepEqual(inputChanges(base, next, protocol), ['分辨率'])
  assert.equal(videoProblem(next, samples, protocol), '')
  assert.deepEqual(videoLimits(protocol).resolutions, ['480p', '960p'])
  const bad = structuredClone(graph)
  bad.nodes.find((n) => n.id === node.id).data.ltxResolution = '720p'
  assert.throws(() => validateGraph(bad))
})

test('MSR 按类型绑定两路音色，背景不能占音色位，视频参考会被清楚拦截', () => {
  const { node, assembleFor } = setup(['lake.wav', 'boat.png', 'lake.wav', 'canal.png'])
  assert.equal(videoProblem(assembleFor(), samples, protocol), '')
  node.data.ltxBackground = true
  assert.match(videoProblem(assembleFor(), samples, protocol), /背景图/)
  assert.equal(ltxBackgroundEnabled(5, false), true)
  assert.equal(ltxBackgroundEnabled(1, true), false)
  assert.match(videoProblem(setup(['motion.mp4']).assembleFor(), samples, protocol), /视频参考/)
  assert.match(videoProblem(setup(Array(6).fill('boat.png')).assembleFor(), samples, protocol), /5 张/)
})

test('工作流预览、队列、历史对比与工程迁移均保留末图背景和精修', () => {
  const { graph, node, assembleFor } = setup()
  Object.assign(node.data, { ltxBackground: true, ltxResolution: '960p' })
  const input = assembleFor()
  const [plan] = planQueue(graph, [node.id], samples, [], protocol)
  assert.equal(plan.error, '')
  assert.deepEqual(plan.expected, input)
  const preview = JSON.parse(
    videoDescriptor(protocol).preview(input, '', inputs(graph, node.id, samples, []), '?'),
  )
  assert.ok(preview.prompt['108'].inputs.background)
  assert.ok(preview.prompt['108'].inputs.audio_ref1)
  assert.ok(preview.prompt['92'])
  const run = {
    protocol,
    input,
    nodeId: node.id,
    id: 'take',
    assetId: 'motion',
    created: 123,
    status: 'completed',
  }
  const old = { ...input, ltxBackground: false }
  assert.deepEqual(inputChanges(old, input, protocol), ['背景图'])
  assert.deepEqual(comparisonDelta([{ run }, { run: { ...run, input: old } }]).fields, ['ltxBackground'])
  const doc = portableProject(graph, samples, [run])
  const restored = restoreProject(remapPackage(doc, new Map(samples.map((a) => [a.id, a.id]))), samples)
    .restored[0]
  assert.equal(restored.protocol, protocol)
  assert.equal(restored.input.resolution, '960p')
  assert.equal(restored.input.ltxBackground, true)
})
