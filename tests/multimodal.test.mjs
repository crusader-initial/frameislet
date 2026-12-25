import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { assemble, defaults, template, samples, validateGraph } from '../shared/graph.mjs'
import {
  providerFor,
  providerPayload,
  validSeedanceVideo,
  validPublicVideo,
  validateProviderConfig,
  happyBase,
  parseHappyBase,
} from '../shared/providers.mjs'
import { videoProblem, videoLimits, videoDescriptor } from '../shared/protocols.mjs'
import { portableProject, remapPackage, restoreProject } from '../shared/archive.mjs'
import { planQueue } from '../shared/queue.mjs'
import { inputChanges } from '../shared/takes.mjs'
import { comparisonDelta } from '../shared/compare.mjs'
import { totalVideoCost, planCosts } from '../shared/videoPricing.mjs'

const base = happyBase('ws-example', 'cn-beijing')
const happy = { protocol: 'happywan', base, model: 'happywan' }
const ark = { protocol: 'seedance', base: providerFor('seedance').base, model: providerFor('seedance').model }
const input = { ...defaults, prompt: '山谷', files: [] }
const assets = samples.map((a) =>
  a.kind === 'video'
    ? { ...a, width: 1280, height: 720, mappingId: randomUUID(), seedanceVideo: 'asset://demo-asset' }
    : a,
)
const graph = template({ title: '测试', prompt: '山谷', files: ['lake.wav', 'motion.mp4', 'boat.png'] })
const node = graph.nodes.find((n) => n.data.kind === 'generate')
node.data.resolution = '1080p'

test('百炼仅使用地域业务空间 HTTPS 根地址，切换接收方必须重新配置', () => {
  assert.deepEqual(parseHappyBase(base), { workspace: 'ws-example', region: 'cn-beijing' })
  const key = randomUUID()
  assert.equal(validateProviderConfig({ ...happy, key }), '')
  for (const value of [
    '',
    base + '/v1',
    base + ':8080',
    base + '.example.org',
    base.replace('https', 'http'),
    base.replace('ws-example', 'abc.def'),
    base.replace('beijing', 'unknown'),
    'https://dashscope.aliyuncs.com',
  ])
    assert.ok(validateProviderConfig({ ...happy, base: value, key }))
  assert.ok(validateProviderConfig({ ...happy, key, model: 'happywan-prime-us' }))
  assert.equal(
    validateProviderConfig({
      ...happy,
      key,
      model: 'happywan-prime-us',
      base: happyBase('ws-demo', 'us-east-1'),
    }),
    '',
  )
})
test('混合参考保留素材顺序，实际请求与预览同构，单图才作首帧', () => {
  const data = assemble(graph, node.id, assets, [], 'seedance')
  const names = ['audio', 'video', 'image']
  const refs = names.map((kind) => ({ asset: assets.find((a) => a.kind === kind) }))
  const urls = refs.map((r) => '<' + r.asset.name + '>')
  for (const c of [ark, happy]) {
    const payload = providerPayload(c.protocol, data, c.model, urls, names)
    assert.deepEqual(JSON.parse(videoDescriptor(c.protocol).preview(data, c.model, refs, '')), payload)
    assert.equal(videoProblem(data, assets, c.protocol, videoLimits(c.protocol, c.model, c.base)), '')
    const media = payload.input?.media || payload.content.slice(1)
    assert.deepEqual(
      media.map((item) => item.role || item.type),
      ['reference_audio', 'reference_video', 'reference_image'],
    )
    assert.equal(payload.parameters?.audio ?? payload.generate_audio, true)
    assert.equal((payload.parameters?.resolution || payload.resolution).toLowerCase(), '1080p')
    assert.equal(
      planQueue(graph, [node.id], assets, [], c.protocol)[0].expected.files[1].mappingId,
      data.files[1].mappingId,
    )
  }
  assert.deepEqual(providerPayload('happywan', input, 'happywan', []).input, { prompt: '山谷' })
  assert.equal(providerPayload('happywan', input, 'happywan', ['first']).input.media[0].type, 'first_frame')
  assert.equal(
    providerPayload('happywan', input, 'happywan', ['a', 'b']).parameters.reference_task_type,
    'reference',
  )
  assert.equal(providerPayload('happywan', input, 'happywan', []).parameters.resolution, '720P')
})
test('视频绑定拒绝内网、签名、裸凭据与伪造协议，临时上传受地域限制', () => {
  for (const invalid of [
    'http://cdn.example.org/a',
    'https://cdn.example.org/f?secret=x',
    'https://' + randomUUID() + '@cdn.example.org/f',
    'https://127.0.0.1/a',
    'https://localhost/f',
    'https://test.' + 'local/f',
    'asset://a/b',
    'file:///a',
    'https://cdn.example.org/f#s',
    'https://cdn.example.org:9000/v',
    'oss://example/a',
  ]) {
    assert.equal(validPublicVideo(invalid), false)
    assert.equal(validSeedanceVideo(invalid), false)
  }
  const url = 'https://video.example.org/clip.mp4'
  assert.ok(validPublicVideo(url))
  assert.ok(validSeedanceVideo('asset://demo-abCD9_0'))
  assert.ok(!validPublicVideo('asset://demo'))
  const raw = assemble(graph, node.id, samples, [])
  assert.match(videoProblem(raw, samples, 'seedance'), /672 × 384.*1280 × 720/)
  assert.match(
    videoProblem(
      raw,
      assets.map(({ seedanceVideo, ...a }) => a),
      'seedance',
    ),
    /绑定/,
  )
  const jp = videoLimits('happywan', 'happywan', happyBase('ws-demo', 'ap-northeast-1'))
  assert.match(videoProblem(raw, samples, 'happywan', jp), /地域/)
  assert.equal(
    videoProblem(
      raw,
      samples.map((a) => ({ ...a, happywanVideo: url })),
      'happywan',
      jp,
    ),
    '',
  )
  assert.equal(videoProblem(raw, samples, 'happywan', videoLimits('happywan', 'happywan', base)), '')
  assert.match(
    videoProblem(
      { ...input, resolution: '1080p' },
      [],
      'seedance',
      videoLimits('seedance', providerFor('seedance').models[1]),
    ),
    /不支持/,
  )
  assert.match(videoProblem({ ...input, resolution: 'invalid' }, [], 'seedance'), /分辨率/)
  const bad = structuredClone(graph)
  bad.nodes.find((n) => n.id === node.id).data.resolution = '9999p'
  assert.throws(() => validateGraph(bad))
})
test('费用包含上游参考与全部试片，缺少时长不可按零价估算', () => {
  const plan = [
    { nodeId: 'aaa', expected: input },
    { nodeId: 'bbb', expected: { ...input, files: [{ label: '视频1' }] }, dependsOn: ['aaa'] },
  ]
  assert.deepEqual(
    planCosts(happy, plan, []).map((c) => c.amount),
    [3, 6],
  )
  assert.equal(totalVideoCost(happy, plan, []).amount, 9)
  assert.equal(totalVideoCost(happy, [plan[0]], [], 6).amount, 18)
  assert.equal(totalVideoCost(happy, plan.slice(1), []), undefined)
})
test('分辨率进入版本比对和工程迁移，视频外链、绑定编号不会导出', () => {
  const data = assemble(graph, node.id, assets, [], 'seedance')
  const old = { ...data, resolution: undefined }
  assert.deepEqual(inputChanges(old, data, 'seedance'), ['分辨率'])
  assert.deepEqual(inputChanges(old, { ...data, resolution: '720p' }, 'seedance'), [])
  assert.deepEqual(inputChanges(old, data, 'h3'), [])
  const run = {
    id: 'job',
    nodeId: node.id,
    created: 123,
    assetId: 'motion',
    status: 'completed',
    input: data,
    ...ark,
  }
  assert.deepEqual(comparisonDelta([{ run }, { run: { ...run, input: old } }]).fields, ['resolution'])
  const pkg = portableProject(graph, assets, [run])
  assert.doesNotMatch(JSON.stringify(pkg), /asset:\/\/|mappingId|seedanceVideo/)
  const remapped = remapPackage(pkg, new Map(assets.map((a) => [a.id, a.id])))
  assert.equal(restoreProject(remapped, assets).restored[0].input.resolution, '1080p')
})
