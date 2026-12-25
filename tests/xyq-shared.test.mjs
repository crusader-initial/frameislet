import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assemble, defaults, edge, generator, inputs, samples, template } from '../shared/graph.mjs'
import { providerFor, usesVideoField, validXyqTeamId, xyqPayload } from '../shared/providers.mjs'
import { videoDescriptor, videoLimits, videoProblem } from '../shared/protocols.mjs'
import { planQueue } from '../shared/queue.mjs'
import { trialPlan } from '../shared/trials.mjs'
import { portableProject } from '../shared/archive.mjs'

const protocol = 'xyq'
const { model, base } = providerFor(protocol)
const text = { ...defaults, prompt: '纸船漂过石桥', seed: 0, files: [] }

test('小云雀空间 ID 必须是规范十进制字符串，保留 int64 精度', () => {
  for (const id of ['0', '1', '9007199254740993', '9223372036854775807']) assert.ok(validXyqTeamId(id))
  for (const id of [0, 1, null, undefined, '', ' 0', '00', '01', '-1', '1e3', '2\n', '9223372036854775808'])
    assert.equal(validXyqTeamId(id), false)
})

test('小云雀预览和提交按媒体类别保序，只用本次上传的素材 ID', () => {
  const assets = samples.map((a) =>
    a.kind === 'video'
      ? { ...a, mappingId: 'private', seedanceVideo: 'asset://ark', happywanVideo: 'https://example.org/a' }
      : a,
  )
  const graph = template({
    title: '纸船',
    prompt: text.prompt,
    files: ['lake.wav', 'boat.png', 'motion.mp4', 'canal.png'],
  })
  const shot = graph.nodes.find((n) => n.data.kind === 'generate')
  const input = assemble(graph, shot.id, assets, [], protocol)
  assert.equal(videoProblem(input, assets, protocol), '')
  const refs = inputs(graph, shot.id, assets, [])
  const descriptor = videoDescriptor(protocol)
  const preview = JSON.parse(descriptor.preview(input, model, refs, ''))
  const labels = refs.map((ref) => '<' + ref.asset.name + '>')
  assert.deepEqual(
    preview,
    xyqPayload(
      input,
      model,
      labels,
      refs.map((ref) => ref.kind),
    ),
  )
  assert.equal(descriptor.path, '/api/biz/v1/skill/submit_run')
  assert.deepEqual(preview.video_part_tool_param.images, [
    { pippit_asset_id: '<boat.png>' },
    { pippit_asset_id: '<canal.png>' },
  ])
  assert.deepEqual(preview.video_part_tool_param.videos, [{ pippit_asset_id: '<motion.mp4>' }])
  assert.deepEqual(preview.video_part_tool_param.audios, [{ pippit_asset_id: '<lake.wav>' }])
  assert.doesNotMatch(JSON.stringify({ input, preview }), /private|asset:\/\/|example\.org|mappingId/)
  assert.throws(() => xyqPayload(input, model, ['asset'], ['text']), /类型/)
})

test('纯文本和试片保留显式种子，2.5 使用参考生成，旧卡片默认 720p', () => {
  assert.deepEqual(xyqPayload(text, model, [], []), {
    agent_name: 'pippit_video_part_agent',
    call_source: 'pippit_cli',
    platform: 'frameislet',
    message: text.prompt,
    video_part_tool_param: {
      model,
      prompt: text.prompt,
      seed: 0,
      ratio: '16:9',
      duration_sec: 5,
      resolution: '720p',
    },
  })
  assert.equal(xyqPayload(text, 'Seedance_2.5', [], []).video_part_tool_param.task_type, 'reference')
  assert.equal(usesVideoField(protocol, 'steps'), false)
  assert.equal(usesVideoField(protocol, 'resolution'), true)
  assert.match(videoProblem({ ...text, resolution: '480p' }, [], protocol), /不支持/)
  const full = { ...text, resolution: '1080p' }
  assert.equal(videoProblem(full, [], protocol, videoLimits(protocol, model)), '')
  assert.match(videoProblem(full, [], protocol, videoLimits(protocol, 'Seedance_2.0_mini')), /不支持/)
  const plan = trialPlan(text, { seeds: [0, 1], parallel: 1 }, [], protocol)
  assert.equal(plan.error, '')
  assert.deepEqual(
    plan.trials.map((trial) => trial.input.seed),
    [0, 1],
  )
})

test('小云雀队列可直接引用上游成片，导出保留协议并排除空间与账单', () => {
  const graph = template({ title: '纸船', files: [], prompt: text.prompt })
  const start = graph.nodes.find((n) => n.data.kind === 'generate').id
  const result = graph.nodes.find((n) => n.data.kind === 'result').id
  graph.nodes.push(...generator('next', 'take', 1000, 0, '船只进入远处薄雾中'))
  graph.edges.push(edge(result, 'next'), edge('next', 'take'))
  const plan = planQueue(graph, ['next', start], samples, [], protocol)
  assert.deepEqual(
    plan.map((p) => p.error),
    ['', ''],
  )
  assert.deepEqual(plan[1].dependsOn, [start])
  const run = {
    id: 'job',
    nodeId: start,
    created: 123,
    assetId: 'motion',
    status: 'completed',
    input: text,
    protocol,
    model,
    endpoint: base,
    teamId: '9007199254740993',
    teamName: 'private',
    credits: 456,
  }
  const archive = portableProject(graph, samples, [run])
  assert.equal(archive.versions[0].protocol, protocol)
  assert.doesNotMatch(JSON.stringify(archive), /teamId|teamName|private|credits|9007199254740993|jianying/)
})
