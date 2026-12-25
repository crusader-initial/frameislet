import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { defaults, samples, template } from '../shared/graph.mjs'
import {
  audioSeconds,
  billableSeconds,
  providerFor,
  providerIds,
  providerPayload,
  validateProviderConfig,
} from '../shared/providers.mjs'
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
    const { model, models } = providerFor(protocol)
    const base =
      protocol === 'happywan' ? 'https://ws-demo.us-east-1.maas.aliyuncs.com' : providerFor(protocol).base
    const valid = { protocol, base, model, key: randomUUID() }
    for (const item of models) assert.equal(validateProviderConfig({ ...valid, model: item }), '')
    for (const change of [
      { base: base + '/mirror' },
      { key: undefined },
      { key: 'Bearer hint' },
      { model: 'alien' },
    ])
      assert.ok(validateProviderConfig({ ...valid, ...change }))
    assert.equal(videoLimits(protocol).maxVideos, ['happywan', 'seedance', 'xyq'].includes(protocol) ? 3 : 0)
    const limits = videoLimits(protocol)
    const refs = Array.from({ length: limits.maxAudio }, (_, i) => ({ id: 'lake', label: '音频' + (i + 1) }))
    const validInput = { ...one, files: [...one.files, ...refs] }
    const changed = (patch) => samples.map((a) => (a.id === 'boat' ? { ...a, ...patch } : a))
    assert.equal(videoProblem(validInput, samples, protocol), '')
    assert.ok(videoProblem({ ...validInput, prompt: '文'.repeat(limits.maxPrompt + 1) }, samples, protocol))
    assert.ok(videoProblem(validInput, changed({ size: 20 * 1024 ** 2 }), protocol))
    assert.ok(videoProblem(validInput, changed({ mime: 'image/gif' }), protocol))
    assert.ok(videoProblem(validInput, changed({ kind: 'video', duration: 4 }), protocol))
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
  for (const protocol of ['seedance', 'siliconflow', 'xyq']) {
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

const voice = { id: 'lake', label: '音频1', title: '对白甲' }
const speech = { ...one, files: [voice, ...one.files] }
const dialogue = {
  ...speech,
  files: [...speech.files, { ...voice, id: 'right', label: '音频2', title: '对白乙' }],
}
const sound = samples.find((a) => a.id === 'lake')
const tracks = [
  image,
  { ...sound, duration: 3.45 },
  { ...sound, id: 'right', name: 'reply.mp3', duration: 2.1, mime: 'audio/mpeg' },
]

test('双人预览按实际媒体类型分配左右声音，时长与计费分开，禁止误加第三人', () => {
  for (const protocol of ['wavespeed-infinitetalk-multi', 'wavespeed-longcat-multi']) {
    assert.ok(videoProblem(speech, tracks, protocol))
    assert.equal(videoProblem(dialogue, tracks, protocol), '')
    assert.ok(videoProblem({ ...dialogue, files: [...dialogue.files, voice] }, tracks, protocol))
    const preview = JSON.parse(
      videoDescriptor(protocol).preview(
        dialogue,
        '',
        [1, 0, 2].map((i) => ({ asset: tracks[i] })),
        '-',
      ),
    )
    assert.equal(preview.order, 'left_right')
    assert.equal(preview.left_audio, '<lake.wav>')
    assert.equal(preview.right_audio, '<reply.mp3>')
    assert.equal(preview.image, '<boat.png>')
    assert.equal(preview.resolution, protocol.includes('longcat') ? '480p' : undefined)
    for (const k of ['duration', 'model', 'ratio', 'steps', 'audio']) assert.ok(!(k in preview))
    assert.equal(audioSeconds(protocol, dialogue, tracks), 5.55)
    assert.equal(audioSeconds(protocol, speech, tracks), undefined)
    assert.equal(billableSeconds(protocol, dialogue, tracks), 7)
    assert.deepEqual(
      inputChanges(dialogue, { ...dialogue, duration: 15, steps: 20, ratio: '9:16' }, protocol),
      [],
    )
    assert.deepEqual(
      inputChanges(dialogue, { ...dialogue, files: [...dialogue.files].reverse() }, protocol),
      ['参考素材'],
    )
    assert.ok(
      videoProblem(
        dialogue,
        tracks.map((a) => (a.kind === 'audio' ? { ...a, duration: 8 } : a)),
        protocol,
      ),
    )
  }
})
test('音频驱动的排队快照保留原镜头参数并按实际音频时长预检', () => {
  const graph = template({ title: '试镜', files: ['lake.wav', 'boat.png'], prompt, ratio: '9:16' })
  const node = graph.nodes.find((n) => n.data.kind === 'generate')
  node.data.duration = 14
  for (const protocol of ['wavespeed-infinitetalk', 'wavespeed-longcat', 'ltx-fast-audio']) {
    assert.ok(videoProblem(one, tracks, protocol))
    assert.ok(videoProblem(dialogue, tracks, protocol))
    assert.ok(
      videoProblem(
        speech,
        tracks.map((a) => (a.kind === 'audio' ? { ...a, mime: 'audio/ogg' } : a)),
        protocol,
      ),
    )
    const [plan] = planQueue(graph, [node.id], tracks, [], protocol)
    assert.equal(plan.error, '')
    assert.equal(plan.duration, 3.45)
    assert.equal(plan.billableSeconds, protocol === 'ltx-fast-audio' ? 3.45 : 4)
    assert.equal(plan.expected.duration, 14)
  }
  assert.equal(audioSeconds('h3', speech, tracks), undefined)
  assert.equal(billableSeconds('wavespeed-longcat', speech, [image, { ...sound, duration: 2 }]), 3)
})
test('LTX 限定首尾帧、画幅、内嵌大小和独立的音画请求参数', () => {
  const i2v = 'ltx-fast',
    a2v = 'ltx-fast-audio'
  const model = 'ltx-2-5-fast'
  assert.ok(videoProblem({ ...one, duration: 5 }, samples, i2v))
  assert.ok(videoProblem({ ...speech, ratio: '4:3' }, samples, a2v))
  assert.equal(videoProblem({ ...speech, duration: 5 }, samples, a2v), '')
  assert.ok(videoProblem(speech, samples, i2v))
  assert.ok(videoProblem(one, [{ ...image, size: 5300000 }], i2v))
  assert.ok(videoProblem(speech, [image, { ...sound, size: 12000000 }], a2v))
  assert.deepEqual(providerPayload(i2v, two, model, ['X', 'Y']), {
    model,
    prompt,
    duration: 6,
    resolution: '1280x720',
    fps: 24,
    generate_audio: true,
    image_uri: 'X',
    last_frame_uri: 'Y',
  })
  const input = { ...two, files: [...two.files, voice], ratio: '9:16' }
  assert.equal(videoProblem(input, samples, a2v), '')
  assert.deepEqual(providerPayload(a2v, input, model, ['X', 'Y', 'Z']), {
    model,
    prompt,
    resolution: '720x1280',
    fps: 24,
    image_uri: 'X',
    last_frame_uri: 'Y',
    audio_uri: 'Z',
  })
  assert.deepEqual(inputChanges(input, { ...input, duration: 14, steps: 45, seed: 10, ratio: '1:1' }, a2v), [
    '画幅',
  ])
})
