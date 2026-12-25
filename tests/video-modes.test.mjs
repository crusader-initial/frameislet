import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assemble, edge, fields, inputs, node, samples, template, validateGraph } from '../shared/graph.mjs'
import { adaptVideo, compatibility, modesFor, resolveMode } from '../shared/videoModes.mjs'
import { providerFor, providerPayload } from '../shared/providers.mjs'
import { gatewayPayload, videoDescriptor, videoLimits, videoProblem } from '../shared/protocols.mjs'
import { videoCost } from '../shared/videoPricing.mjs'
import { ltxWorkflow } from '../shared/ltxWorkflow.mjs'
import { changeReferences } from '../shared/workspace.mjs'
import { planQueue } from '../shared/queue.mjs'
import { applyTrial } from '../shared/trials.mjs'
import { inspectTakes, inputChanges } from '../shared/takes.mjs'

const assets = samples.map((a) =>
  a.kind === 'video' ? { ...a, width: 1280, height: 720, seedanceVideo: 'asset://demo', duration: 7 } : a,
)
const options = (protocol) => ({
  id: protocol,
  protocol,
  model: providerFor(protocol)?.model || '',
  base:
    protocol === 'happywan' ? 'https://ws.cn-beijing.maas.aliyuncs.com' : providerFor(protocol)?.base || '',
})
function scene(files = ['boat.png', 'canal.png'], prompt = '镜头缓缓推近') {
  const graph = template({ files, prompt, title: '测试镜头' })
  const shot = graph.nodes.find((n) => n.data.kind === 'generate')
  shot.data.duration = 6
  const refs = inputs(graph, shot.id, assets, [])
  const read = (p) => assemble(graph, shot.id, assets, [], p)
  const check = (p) => compatibility(graph, shot.id, assets, [], options(p))
  const wire = (p) => {
    const input = read(p)
    return providerPayload(
      p,
      input,
      providerFor(p).model,
      refs.map((r) => r.label),
      refs.map((r) => r.kind),
    )
  }
  return { graph, id: shot.id, data: shot.data, refs, read, check, wire }
}

test('同一双图镜头按协议区分参考、首尾帧和素材不兼容，选择前不改图', () => {
  const { graph, id, check } = scene()
  const original = structuredClone(graph)
  for (const p of ['h3', 'xyq', 'seedance', 'happywan', 'ltx-msr']) {
    assert.equal(check(p).mode, 'reference')
    assert.equal(check(p).error, '')
  }
  for (const p of ['siliconflow', 'ltx-fast']) {
    const review = compatibility(graph, id, assets, [], options(p), undefined, options('h3'))
    assert.equal(review.mode, 'frames')
    assert.match(review.warning, /图1 参考图 → 首帧.*图2 参考图 → 尾帧/)
    assert.equal(review.error, '')
  }
  assert.match(check('hailuo').error, /1 张/)
  assert.match(check('ltx-fast-audio').error, /音频/)
  assert.deepEqual(graph, original)
  const blank = scene(undefined, '')
  assert.match(blank.check('hailuo').error, /1 张/)
  assert.match(blank.check('h3').warning, /提示词/)
})

test('单图首帧与全参考可显式切换，文生视频不能静默忽略素材', () => {
  const { data, wire, check } = scene(['boat.png'])
  assert.equal(wire('seedance').content[1].role, 'first_frame')
  assert.equal(wire('happywan').input.media[0].type, 'first_frame')
  assert.equal(check('xyq').mode, 'reference')
  data.videoMode = 'reference'
  assert.equal(wire('seedance').content[1].role, 'reference_image')
  assert.equal(wire('happywan').input.media[0].type, 'reference_image')
  assert.equal(wire('happywan').parameters.reference_task_type, 'reference')
  data.videoMode = 'text'
  assert.match(check('seedance').error, /文生视频/)
  assert.match(check('h3').error, /不支持/)
  const blank = scene([])
  assert.equal(blank.check('seedance').mode, 'text')
  assert.equal(blank.check('happywan').error, '')
  assert.match(blank.check('h3').error, /连接/)
})

test('显式首尾帧按角色而非连线先后发送，自动补位且拦截重复和混用', () => {
  const { data, refs, wire, check, read } = scene()
  data.videoMode = 'frames'
  assert.deepEqual(
    read('seedance').files.map((f) => f.role),
    ['first', 'last'],
  )
  data.videoRoles = { [refs[0].source]: 'last' }
  for (const p of ['happywan', 'seedance', 'ltx-fast', 'siliconflow']) assert.equal(check(p).error, '')
  assert.deepEqual(
    wire('seedance')
      .content.slice(1)
      .map((r) => [r.role, r.image_url.url]),
    [
      ['first_frame', '图2'],
      ['last_frame', '图1'],
    ],
  )
  assert.deepEqual(wire('happywan').input.media, [
    { type: 'first_frame', url: '图2' },
    { type: 'last_frame', url: '图1' },
  ])
  assert.equal(wire('happywan').parameters.reference_task_type, 'auto')
  assert.equal(wire('ltx-fast').image_uri, '图2')
  assert.equal(wire('ltx-fast').last_frame_uri, '图1')
  assert.equal(wire('siliconflow').images[0].url, '图2')
  data.videoRoles[refs[1].source] = 'last'
  assert.match(check('seedance').error, /只能绑定/)
  data.videoRoles[refs[1].source] = 'scene'
  assert.match(check('happywan').error, /素材角色/)
  const mixed = scene(['boat.png', 'canal.png', 'lake.wav'])
  mixed.data.videoMode = 'frames'
  assert.match(mixed.check('seedance').error, /不能混用/)
})

test('角色和音色关系写入实际提示词，原文可复用，超长或缺少绑定对象会被拦截', () => {
  const { graph, id, refs, read, wire, data, check } = scene(['boat.png', 'canal.png', 'lake.wav'])
  const original = read('h3')
  data.videoRoles = { [refs[0].source]: 'character1', [refs[1].source]: 'scene', [refs[2].source]: 'voice1' }
  const input = read('h3')
  assert.equal(input.prompt, original.prompt)
  assert.deepEqual(inputChanges(original, input), ['素材角色'])
  const actual = fields(input).prompt
  assert.match(actual, /图1为角色 1.*图2为场景参考.*音频1对应角色 1/)
  assert.equal(gatewayPayload(input, 'custom', []).prompt, actual)
  assert.equal(wire('xyq').video_part_tool_param.prompt, actual)
  assert.equal(wire('seedance').content[0].text, actual)
  assert.equal(wire('happywan').input.prompt, actual)
  assert.equal(check('h3').error, '')
  assert.match(
    videoProblem(input, assets, 'h3', { ...videoLimits('h3'), maxPrompt: input.prompt.length + 1 }),
    /提示词最多/,
  )
  assert.deepEqual(planQueue(graph, [id], assets, [])[0].expected, input)
  assert.equal(
    applyTrial(input, assets, 1, { imageLabel: '图1', imageId: 'canal' }).files[0].role,
    'character1',
  )
  data.videoRoles[refs[2].source] = 'voice2'
  assert.match(check('h3').error, /指定角色 2/)
})

test('百炼编辑和延长发送明确任务，按输入视频时长估算编辑费用', () => {
  const { graph, id, data, wire, read, check } = scene(['motion.mp4'])
  data.videoMode = 'edit'
  assert.equal(check('happywan').error, '')
  const edit = wire('happywan')
  assert.equal(edit.input.media[0].type, 'reference_video')
  assert.equal(edit.parameters.reference_task_type, 'edit')
  assert.equal(edit.parameters.ratio, 'adaptive')
  assert.equal(edit.parameters.duration, -1)
  assert.equal(videoCost(options('happywan'), read('happywan'), assets).amount, 8.4)
  const prior = read('happywan')
  data.videoMode = 'extend'
  assert.equal(wire('happywan').parameters.reference_task_type, 'extend')
  assert.equal(wire('happywan').parameters.duration, 6)
  assert.deepEqual(inputChanges(prior, read('happywan')), ['生成模式'])
  graph.nodes.push(node('added', 0, 0, { kind: 'image', assetId: 'boat', title: '参考' }))
  graph.edges.push(edge('added', id))
  assert.match(check('happywan').error, /只接受一段/)
  assert.match(check('seedance').error, /不支持/)
})

test('MSR 角色和背景图随绑定进入正确工作流槽位，WaveSpeed 分配左右对白', () => {
  const { data, refs, read, check } = scene(['boat.png', 'lake.wav', 'canal.png', 'lake.wav', 'boat.png'])
  data.videoMode = 'dialogue'
  data.videoRoles = {
    [refs[0].source]: 'background',
    [refs[1].source]: 'speaker2',
    [refs[4].source]: 'subject1',
  }
  assert.equal(check('ltx-msr').error, '')
  const msr = read('ltx-msr')
  assert.equal(msr.ltxBackground, true)
  const workflow = ltxWorkflow(msr, ['a.png', 'b.png', 'c.png'], ['a.wav', 'b.wav'])
  const slots = workflow[108].inputs
  const file = (ref) => workflow[ref[0]].inputs
  assert.equal(file(slots.background).image, 'a.png')
  assert.equal(file(slots.pic1).image, 'c.png')
  assert.equal(file(slots.pic2).image, 'b.png')
  assert.equal(file(file(slots.audio_ref2).audio).audio, 'a.wav')
  assert.equal(file(file(slots.audio_ref1).audio).audio, 'b.wav')
  const multi = scene(['boat.png', 'lake.wav', 'lake.wav'])
  multi.data.videoRoles = { [multi.refs[1].source]: 'right' }
  assert.equal(multi.wire('wavespeed-longcat-multi').left_audio, '音频2')
  assert.equal(multi.wire('wavespeed-longcat-multi').right_audio, '音频1')
  assert.match(multi.check('ltx-msr').error, /参考音|主体图|声音/)
})

test('自定义能力仅能收窄模式，兼容性与提交校验均遵循同一规则', () => {
  const { data, read, graph, id } = scene()
  const limits = { ...videoLimits('ltx-msr'), modes: ['dialogue'] }
  assert.deepEqual(modesFor('ltx-msr', limits), ['dialogue'])
  assert.deepEqual(modesFor('h3', { modes: ['frames'] }), [])
  assert.equal(resolveMode('h3', undefined, []), 'reference')
  const error = videoProblem(read('ltx-msr'), assets, 'ltx-msr', limits)
  assert.match(error, /不支持/)
  assert.equal(compatibility(graph, id, assets, [], options('ltx-msr'), limits).error, error)
  data.videoMode = 'dialogue'
  assert.match(videoProblem(read('ltx-msr'), assets, 'ltx-msr', limits), /两段/)
})

test('一键副本仅保留所选图片、适配时长、重编号引用并保护共享文本与已有成片', () => {
  const { graph, data, id, refs } = scene(undefined, '图1看向图2')
  data.duration = 5
  const result = graph.nodes.find((n) => n.data.owner === id)
  result.data.assetId = 'motion'
  graph.nodes.push(node('text', 0, 0, { kind: 'text', text: '图2是场景', title: '原片信息' }))
  graph.edges.push(edge('text', id))
  const old = structuredClone(graph)
  const copy = adaptVideo(graph, id, assets, [], options('hailuo'), undefined, [refs[1].source])
  validateGraph(copy.graph)
  assert.deepEqual(graph, old)
  assert.deepEqual(copy.removed, [refs[0].source])
  const target = copy.graph.nodes.find((n) => n.id === copy.nodeId).data
  assert.equal(target.duration, 6)
  assert.equal(target.videoMode, 'first')
  assert.equal(target.videoProfileId, 'hailuo')
  assert.equal(target.prompt, '【缺少图1】看向图1')
  assert.equal(copy.graph.nodes.find((n) => n.data.owner === copy.nodeId).data.assetId, undefined)
  const input = assemble(copy.graph, copy.nodeId, assets, [], 'hailuo')
  assert.equal(input.files[0].id, 'canal')
  assert.match(input.prompt, /图1是场景/)
  assert.match(videoProblem(input, assets, 'hailuo'), /断开的引用/)
  assert.equal(adaptVideo(graph, id, assets, [], options('hailuo')).removed[0], refs[1].source)
})

test('图边界拒绝无效模式、角色和连接编号，生成记录按镜头独立匹配', () => {
  const { graph, id, data, read } = scene()
  for (const patch of [
    { videoMode: 'fake' },
    { videoProfileId: 'https://invalid/' },
    { videoRoles: { ref: 'not-a-role' } },
    { videoRoles: [] },
  ]) {
    const changed = structuredClone(graph)
    Object.assign(changed.nodes.find((n) => n.id === id).data, patch)
    assert.throws(() => validateGraph(changed), /视频/)
  }
  data.videoProfileId = 'pinned'
  const receiver = { id: 'pinned', protocol: 'h3' }
  const runs = [
    { id: 'r1', nodeId: id, status: 'completed', profileId: 'pinned', input: read('h3'), assetId: 'motion' },
  ]
  assert.equal(inspectTakes(graph, assets, runs, { id: 'default' }, () => receiver).get(id).matches.length, 1)
  assert.equal(
    inspectTakes(graph, assets, runs, { id: 'default' }, () => undefined).get(id).matches.length,
    0,
  )
  assert.equal(inspectTakes(graph, assets, runs, { id: 'default' }).get(id).matches.length, 0)
})

test('移动连线保留绑定，断开清理旧角色，重新连线须重新指定且撤销可恢复', () => {
  const { graph, id, data, refs } = scene(['boat.png', 'canal.png', 'lake.wav'], '图1在图2中说话')
  const [a, b, sound, out] = graph.edges
  data.videoRoles = { [refs[0].source]: 'character1', [refs[1].source]: 'scene', [refs[2].source]: 'voice1' }
  const original = structuredClone(graph)
  const reordered = changeReferences(graph, { ...graph, edges: [b, a, sound, out] }).graph
  const input = assemble(reordered, id, assets, [], 'h3')
  assert.equal(input.prompt, '图2在图1中说话')
  assert.equal(input.files[1].role, 'character1')
  assert.match(fields(input).prompt, /图2为角色 1/)
  const disconnected = changeReferences(reordered, { ...reordered, edges: [b, sound, out] }).graph
  assert.equal(disconnected.nodes.find((n) => n.id === id).data.videoRoles[a.source], undefined)
  const reconnected = changeReferences(disconnected, { ...disconnected, edges: [b, a, sound, out] }).graph
  const missing = assemble(reconnected, id, assets, [], 'h3')
  assert.equal(missing.files[1].role, 'reference')
  assert.match(missing.prompt, /【缺少图2】/)
  assert.match(videoProblem({ ...missing, prompt: '新镜头' }, assets, 'h3'), /指定角色 1/)
  assert.deepEqual(graph, original)
})
