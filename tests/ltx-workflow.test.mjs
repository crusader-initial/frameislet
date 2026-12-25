import test from 'node:test'
import assert from 'node:assert/strict'
import { ltxFiles, ltxSize, ltxWorkflow } from '../shared/ltxWorkflow.mjs'

const input = { prompt: '图1 在窗边微笑。', ratio: '9:16', duration: 5, seed: 0, steps: 12 }
const images = ['left.png', 'right.jpg', 'three.webp', 'four.png', 'room.jpg']
const voices = ['one.wav', 'two.mp3']
const nodes = (graph, type) => Object.values(graph).filter((n) => n.class_type === type)

function checkGraph(graph) {
  const output = nodes(graph, 'SaveVideo')
  assert.equal(output.length, 1)
  assert.equal(output[0].inputs.format, 'mp4')
  assert.equal(output[0].inputs['format.codec'], 'h264')
  const visited = new Set()
  const visiting = new Set()
  function visit(node) {
    if (visited.has(node)) return
    assert(!visiting.has(node), '图中存在循环')
    visiting.add(node)
    for (const value of Object.values(node.inputs)) {
      if (!Array.isArray(value)) continue
      const [source, slot] = value
      assert.equal(typeof source, 'string')
      assert.ok(Object.hasOwn(graph, source), '悬空连线 ' + source)
      assert.ok(Number.isInteger(slot) && slot >= 0)
      visit(graph[source])
    }
    visiting.delete(node)
    visited.add(node)
  }
  visit(output[0])
  assert.equal(visited.size, Object.keys(graph).length)
}

test('LTX 按画幅生成对齐的音视频，保留提示词、0 和最大安全整数种子', () => {
  const sizes = {
    '16:9': [832, 480],
    '9:16': [480, 832],
    '1:1': [480, 480],
    '4:3': [640, 480],
    '3:4': [480, 640],
  }
  for (const [ratio, size] of Object.entries(sizes)) {
    assert.deepEqual(ltxSize(ratio), size)
    for (let duration = 4; duration <= 15; duration++) {
      const seed = duration % 2 ? 0 : Number.MAX_SAFE_INTEGER
      const graph = ltxWorkflow({ ...input, ratio, duration, seed }, ['folder/ref.png'])
      const length = duration * 24 + 1
      assert.deepEqual(graph[8].inputs, { width: size[0], height: size[1], length, batch_size: 1 })
      assert.deepEqual(graph[22].inputs, {
        frames_number: length,
        frame_rate: 24,
        batch_size: 1,
        audio_vae: ['67', 0],
      })
      assert.equal(graph[7].inputs.frame_rate, 24)
      assert.equal(graph[19].inputs.fps, 24)
      assert.equal(graph[15].inputs.noise_seed, seed)
      assert.equal(graph[69].inputs.text, input.prompt)
    }
  }
})

test('LTX 参考图连续编号，可独立指定最后一张为背景，参考音只配主体图', () => {
  for (let count = 1; count <= 5; count++) {
    for (const ltxBackground of count === 1 ? [false] : [false, true]) {
      const subjects = count - Number(count === 5 || ltxBackground)
      for (let tracks = 0; tracks <= Math.min(subjects, 2); tracks++) {
        for (const resolution of ['480p', '960p']) {
          const graph = ltxWorkflow(
            { ...input, ltxBackground, resolution },
            images.slice(0, count),
            voices.slice(0, tracks),
          )
          checkGraph(graph)
          assert.equal(nodes(graph, 'LoadImage').length, count)
          assert.equal(nodes(graph, 'LoadAudio').length, tracks)
          assert.equal(nodes(graph, 'LTXVAudioVAEEncode').length, tracks)
          const guides = nodes(graph, 'ComfyUILTX25MSRMultiReferenceGuide')
          assert.equal(guides.length, resolution === '480p' ? 1 : 2)
          for (const { inputs: refs } of guides) {
            assert.deepEqual(refs.msr_parameters, ['98', 1])
            assert.equal(refs.reference_frames, '33')
            const file = (port) => graph[refs[port]?.[0]]?.inputs.image
            assert.equal(file('background'), images.slice(0, count)[subjects])
            for (let i = 0; i < 4; i++)
              assert.equal(file('pic' + (i + 1)), i < subjects ? images[i] : undefined)
            for (let i = 0; i < 2; i++) {
              const ref = refs['audio_ref' + (i + 1)]
              if (i >= tracks) assert.equal(ref, undefined)
              else {
                const encoder = graph[ref[0]]
                assert.equal(encoder.class_type, 'LTXVAudioVAEEncode')
                assert.deepEqual(encoder.inputs.audio_vae, ['67', 0])
                assert.equal(graph[encoder.inputs.audio[0]].inputs.audio, voices[i])
              }
            }
          }
        }
      }
    }
  }
})

test('LTX V2 仅 960p 增加 3 步，复用第一阶段的音频和裁掉参考帧的视频', () => {
  const base = ltxWorkflow(input, images, voices)
  for (const resolution of ['480p', '720p', '1080p', 'x2'])
    assert.deepEqual(ltxWorkflow({ ...input, resolution, steps: 30 }, images, voices), base)
  const refined = ltxWorkflow({ ...input, resolution: '960p' }, images, voices)
  for (const graph of [base, refined]) {
    const files = Object.values(graph).flatMap(({ inputs }) =>
      Object.values(inputs).filter((v) => typeof v === 'string' && v.endsWith('.safetensors')),
    )
    const expected = Object.values(ltxFiles).filter((f) => graph === refined || f !== ltxFiles.upscaler)
    assert.deepEqual(files.sort(), expected.sort())
    const steps = nodes(graph, 'ManualSigmas').map((n) => n.inputs.sigmas.split(',').length - 1)
    assert.deepEqual(steps, graph === refined ? [8, 3] : [8])
    assert.deepEqual(graph[23].inputs, { video_latent: ['108', 2], audio_latent: ['22', 0] })
    assert.deepEqual(graph[17].inputs.latent, ['24', 0])
    assert.equal(nodes(graph, 'VAEDecodeTiled').length, 1)
    assert.equal(nodes(graph, 'LTXVAudioVAEDecode').length, 1)
  }
  assert.deepEqual(base[39].inputs.samples, ['17', 2])
  assert.deepEqual(base[25].inputs.samples, ['24', 1])
  assert.deepEqual(refined[77].inputs.samples, ['17', 2])
  assert.deepEqual(refined[83].inputs, { video_latent: ['169', 2], audio_latent: ['24', 1] })
  assert.deepEqual(refined[86].inputs.samples, ['91', 2])
  assert.deepEqual(refined[87].inputs.samples, ['84', 1])
})

test('LTX 拒绝缺失主体、参考音错配、异常参数和越界的上传路径', () => {
  assert.throws(() => ltxWorkflow(input, []), /参考图/)
  assert.throws(() => ltxWorkflow(input, [...images, 'extra.png']), /参考图/)
  assert.throws(() => ltxWorkflow({ ...input, ltxBackground: true }, ['room.jpg']), /主体图/)
  assert.throws(() => ltxWorkflow(input, ['one.png'], voices), /参考音/)
  assert.throws(() => ltxWorkflow({ ...input, ltxBackground: true }, images.slice(0, 2), voices), /参考音/)
  assert.throws(() => ltxWorkflow(input, images, [...voices, 'extra.wav']), /参考音/)
  for (const name of ['', null, '../out.png', '/tmp/a.png', 'input\\a.png', 'a.png [output]'])
    assert.throws(() => ltxWorkflow(input, [name]), /文件名/)
  for (const seed of [-1, 0.5, 2 ** 53]) assert.throws(() => ltxWorkflow({ ...input, seed }, images), /种子/)
  for (const duration of [3, 4.5, 16])
    assert.throws(() => ltxWorkflow({ ...input, duration }, images), /时长/)
  assert.throws(() => ltxSize('2:1'), /画幅/)
  assert.throws(() => ltxWorkflow({ ...input, prompt: ' ' }, images), /提示词/)
})
