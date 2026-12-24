import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { defaults, samples, template } from '../shared/graph.mjs'
import { providerFor, providerIds, providerPayload, validateProviderConfig } from '../shared/providers.mjs'
import { videoProblem, videoLimits, videoDescriptor } from '../shared/protocols.mjs'
import { portableProject, remapPackage, restoreProject } from '../shared/archive.mjs'
import { inputChanges } from '../shared/takes.mjs'
import { trialPlan } from '../shared/trials.mjs'
import { comparisonDelta } from '../shared/compare.mjs'
import { planQueue } from '../shared/queue.mjs'

const prompt = '街道上雨水渐渐停下'
const text = { ...defaults, prompt, duration: 6, files: [] }
const one = { ...text, files: [{ id: 'boat', label: '图1', title: '帆船' }] }
const two = { ...one, files: [...one.files, { id: 'canal', label: '图2', title: '水道' }] }
const image = samples.find((a) => a.id === 'boat')

test('预设仅接受相应接收方和模型，不识别原型链属性', () => {
  assert.equal(providerFor('__proto__'), undefined)
  for (const protocol of providerIds) {
    const { base, model, models } = providerFor(protocol)
    const valid = { protocol, base, model, key: randomUUID() }
    for (const item of models) assert.equal(validateProviderConfig({ ...valid, model: item }), '')
    for (const change of [
      { base: base + '/mirror' },
      { key: undefined },
      { key: 'Bearer hint' },
      { model: 'alien' },
    ])
      assert.ok(validateProviderConfig({ ...valid, ...change }))
    assert.equal(videoLimits(protocol).maxVideos, 0)
    assert.equal(videoProblem(one, samples, protocol), '')
    assert.ok(videoProblem({ ...one, prompt: '文'.repeat(2001) }, samples, protocol))
    assert.ok(videoProblem(one, [{ ...image, size: 20 * 1024 ** 2 }], protocol))
    assert.ok(videoProblem(one, [{ ...image, mime: 'image/gif' }], protocol))
    assert.ok(videoProblem(one, [{ ...image, kind: 'video', duration: 4 }], protocol))
  }
})

test('Seedance 单张是首帧，多张是参考图，图片尺寸、种子和总量均有预检', () => {
  const protocol = 'seedance'
  const { model } = providerFor(protocol)
  const input = providerPayload(protocol, one, model, ['first'])
  assert.deepEqual(input.content, [
    { type: 'text', text: prompt },
    { type: 'image_url', image_url: { url: 'first' }, role: 'first_frame' },
  ])
  assert.equal(input.generate_audio, false)
  assert.equal(input.resolution, '720p')
  assert.ok(!('steps' in input))
  const preview = JSON.parse(
    videoDescriptor(protocol).preview(two, model, [{ asset: image }, { asset: samples[1] }], '缺失'),
  )
  assert.deepEqual(
    preview.content.slice(1).map((x) => x.role),
    ['reference_image', 'reference_image'],
  )
  assert.equal(preview.content[1].image_url.url, '<boat.png>')
  assert.equal(videoProblem(two, samples, protocol), '')
  assert.ok(
    videoProblem(
      two,
      samples.map((a) => ({ ...a, size: 17 * 1024 ** 2 })),
      protocol,
    ),
  )
  assert.ok(videoProblem({ ...one, seed: 2147483648 }, samples, protocol))
  for (const width of [299, 6001, 301])
    assert.ok(videoProblem(one, [{ ...image, width, height: 1000 }], protocol))
  assert.equal(videoProblem(one, [{ ...image, width: 300, height: 750 }], protocol), '')
})

test('海螺使用首帧和支持的时长，拒绝重复计费的多种子试片', () => {
  const protocol = 'hailuo'
  const { model } = providerFor(protocol)
  assert.deepEqual(providerPayload(protocol, one, model, ['A']), {
    model,
    prompt,
    duration: 6,
    resolution: '768P',
    first_frame_image: 'A',
    prompt_optimizer: false,
  })
  assert.match(videoProblem(two, samples, protocol), /最多 1 张/)
  assert.ok(videoProblem({ ...one, duration: 5 }, samples, protocol))
  assert.ok(videoProblem(one, [{ ...image, width: 300 }], protocol))
  assert.deepEqual(inputChanges(one, { ...one, ratio: '1:1', seed: 999, steps: 999 }, protocol), [])
  assert.match(trialPlan(one, { seeds: [1, 2], parallel: 1 }, samples, protocol).error, /种子/)
  assert.equal(
    trialPlan(one, { seeds: [1], prompts: [prompt, '天空放晴'], parallel: 1 }, samples, protocol).trials
      .length,
    2,
  )
})

test('硅基流动有序传递首尾帧，文生视频省略 images', () => {
  const protocol = 'siliconflow'
  const { model } = providerFor(protocol)
  const data = providerPayload(protocol, two, model, ['A', 'B'])
  assert.deepEqual(data.images, [
    { url: 'A', role: 'first_frame' },
    { url: 'B', role: 'last_frame' },
  ])
  assert.equal(data.resolution, '768p')
  assert.ok(!('images' in providerPayload(protocol, text, model, [])))
  assert.ok(videoProblem({ ...text, duration: 4 }, [], protocol))
  assert.equal(videoProblem({ ...text, duration: 5 }, [], protocol), '')
})

test('纯文本仅供支持的协议，队列和工程导入保留该类型，排除连接和凭据', () => {
  const graph = template({ title: '雨', prompt, files: [] })
  const node = graph.nodes.find((n) => n.data.kind === 'generate')
  for (const protocol of ['hailuo', 'h3', 'frameislet-json']) assert.ok(videoProblem(text, [], protocol))
  for (const protocol of ['seedance', 'siliconflow']) {
    assert.equal(videoProblem(text, [], protocol), '')
    const { base, model } = providerFor(protocol)
    const run = {
      id: 'job',
      status: 'completed',
      nodeId: node.id,
      assetId: 'motion',
      created: 123,
      input: text,
      protocol,
      endpoint: base,
      model,
      key: randomUUID(),
    }
    const doc = portableProject(graph, samples, [run])
    const raw = JSON.stringify(doc)
    assert.ok(!raw.includes(base) && !raw.includes(run.key))
    const remapped = remapPackage(doc, new Map(samples.map((a) => [a.id, a.id])))
    const take = restoreProject(remapped, samples).restored[0]
    assert.equal(take.protocol, protocol)
    assert.deepEqual(take.input, text)
    assert.equal(planQueue(graph, [node.id], samples, [], protocol)[0].error, '')
    doc.versions[0].protocol = 'h3'
    assert.throws(() => restoreProject(doc, samples), /历史版本/)
  }
})

test('对比按两边实际发送的参数判断差异', () => {
  const left = { run: { protocol: 'hailuo', input: one } }
  const right = {
    run: { protocol: 'seedance', input: { ...one, seed: 123, steps: 321, ratio: '1:1', duration: 10 } },
  }
  assert.deepEqual(comparisonDelta([left, right]).fields, ['duration'])
  assert.deepEqual(comparisonDelta([{ run: { ...left.run, protocol: 'h3' } }, right]).fields, [
    'ratio',
    'duration',
    'seed',
  ])
})
