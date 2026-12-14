import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  assemble,
  canLink,
  check,
  edge,
  fields,
  fileKey,
  generator,
  node,
  output,
  samples,
  template,
  validateGraph,
} from '../shared/graph.mjs'

const cases = JSON.parse(readFileSync('shared/cases.json'))
for (const item of cases)
  test('样例 ' + item.key + ' 正确保留顺序、画幅与提示词', () => {
    const g = template(item)
    validateGraph(g)
    const id = g.nodes.at(-2).id
    const input = assemble(g, id, samples, [])
    assert.equal(check(input, samples), '')
    assert.deepEqual(
      input.files.map((f) => samples.find((a) => a.id === f.id).name),
      item.files,
    )
    assert.equal(input.prompt, item.prompt)
    const body = fields(input)
    assert.equal(body.aspect_ratio, item.ratio || '16:9')
    assert.equal(body.fps, '24')
    assert.equal(body.short_edge, '768')
    assert.equal(body.flow_shift, '12')
    assert.equal(body.num_inference_steps, '12')
    assert.equal(body.seed, '3100')
    assert.deepEqual(JSON.parse(body.extra_params), { task: 'ref2va', duration: 5, audio_flow_shift: 3 })
    const files = input.files.map((f) => samples.find((a) => a.id === f.id))
    assert.equal(
      fileKey(files),
      ['boat', 'portrait'].includes(item.key) ? 'input_reference' : 'input_references',
    )
  })
test('坐标不影响图片编号，文本和图像各自有序，拒绝环和重复引用', () => {
  const g = template(cases[1])
  const [a, b, gen, result] = g.nodes
  a.position.y = 3000
  g.nodes.reverse()
  for (const i of ['a', 'b']) {
    g.nodes.push(node(i, 0, 0, { kind: 'text', title: i, text: '文本' + i }))
    g.edges.push(edge(i, gen.id))
  }
  validateGraph(g)
  let input = assemble(g, gen.id, samples, [])
  assert.equal(input.prompt, '文本a\n\n文本b\n\n' + cases[1].prompt)
  assert.deepEqual(
    input.files.map((f) => f.id),
    ['boat', 'canal'],
  )
  g.edges.reverse()
  input = assemble(g, gen.id, samples, [])
  assert.deepEqual(
    input.files.map((f) => f.id),
    ['canal', 'boat'],
  )
  assert.equal(input.files[0].label, '图1')
  assert.equal(canLink(g, b.id, gen.id), false)
  assert.equal(canLink(g, result.id, gen.id), false)
  g.nodes.push(...generator('next', 'out', 0, 0))
  g.edges.push(edge('next', 'out'), edge(result.id, 'next'))
  assert.equal(canLink(g, 'out', gen.id), false)
  g.edges.push(edge('out', gen.id))
  assert.throws(() => validateGraph(g), /循环/)
})
test('多版本与导入成片可以再次作为视频参考', () => {
  const g = template(cases[0])
  const [, gen, result] = g.nodes
  const runs = [
    { nodeId: gen.id, status: 'in_progress' },
    { id: 'new', nodeId: gen.id, status: 'completed', assetId: 'motion' },
    { id: 'old', nodeId: gen.id, status: 'completed', assetId: 'oldVideo' },
  ]
  assert.equal(output(result.data, runs).id, 'new')
  result.data.runId = 'old'
  assert.equal(output(result.data, runs).id, 'old')
  result.data.assetId = 'motion'
  g.nodes.push(...generator('next', 'out', 0, 0, '第二个镜头'))
  g.edges.push(edge('next', 'out'), edge(result.id, 'next'))
  validateGraph(g)
  const input = assemble(g, 'next', samples, [])
  assert.equal(input.files[0].label, '视频1')
  assert.equal(input.files[0].id, 'motion')
  assert.equal(check(input, samples), '')
})
test('参考类型、时长、大小、种子与步数校验', () => {
  const g = template(cases[0])
  const input = assemble(g, g.nodes.at(-2).id, samples, [])
  const files = (...ids) => ids.map((id) => ({ id, label: '图1' }))
  assert.match(check({ ...input, files: files('lake') }, samples), /音频需要/)
  assert.match(check({ ...input, files: files(...Array(10).fill('boat')) }, samples), /9 张/)
  assert.match(
    check(
      { ...input, files: files('motion', 'motion', 'motion') },
      samples.map((a) => ({ ...a, duration: 6 })),
    ),
    /总时长/,
  )
  assert.match(
    check(
      input,
      samples.map((a) => ({ ...a, size: 31 * 1024 ** 2 })),
    ),
    /大小/,
  )
  assert.match(check({ ...input, duration: 16 }, samples), /时长/)
  assert.match(check({ ...input, seed: -1 }, samples), /种子/)
  assert.match(check({ ...input, steps: 1 }, samples), /步数/)
})

test('分镜草稿允许推理前不展示空结果，首次运行后允许正常配对', () => {
  const g = template(cases[1])
  const gen = g.nodes.at(-2)
  const result = g.nodes.pop()
  const connection = g.edges.pop()
  assert.throws(() => validateGraph(g), /结果连线/)
  gen.data.scene = { id: 'original', name: '测验日', index: 0, x: 1410, y: 0 }
  gen.data.shot = { code: 'E01', sourceModel: 'HappyWan', mode: '全参考', start: 0, end: 6 }
  validateGraph(g)
  const input = assemble(g, gen.id, samples, [])
  g.nodes.push(result)
  g.edges.push(connection)
  validateGraph(g)
  assert.deepEqual(assemble(g, gen.id, samples, []), input)
  g.nodes.push({ ...result, id: 'another-result' })
  g.edges.push(edge(gen.id, 'another-result'))
  assert.throws(() => validateGraph(g), /不匹配/)
})
