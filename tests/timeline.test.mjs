import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { edge, generator, node } from '../shared/graph.mjs'
import { timeline, exportProblem } from '../shared/timeline.mjs'
import { resolveClips, renderClips } from '../server/timeline.mjs'

function fixture() {
  const graph = { id: 'project-1', name: '演示', revision: 2, nodes: [], edges: [] }
  for (const [id, index, start] of [
    ['c', 1, 15],
    ['a', 0, 0],
    ['b', 1, 10],
  ]) {
    const [g, r] = generator(id, 'r' + id, 0, 0, '画面测试')
    g.data.scene = { index, name: '场次' + index }
    g.data.shot = { code: id, start }
    graph.nodes.push(g, r)
    graph.edges.push(edge(id, r.id))
  }
  graph.nodes.push(node('pic', 10, 10, { kind: 'image', assetId: 'image-1' }))
  graph.edges.push(edge('pic', 'b'))
  graph.nodes.find((n) => n.id === 'ra').data.runId = 'v1'
  graph.nodes.find((n) => n.id === 'rc').data.assetId = 'second'
  const assets = [
    { id: 'first', kind: 'video', width: 160, height: 90, duration: 1 },
    { id: 'second', kind: 'video', width: 90, height: 160, duration: 1.5 },
    { id: 'other', kind: 'video', duration: 2 },
    { id: 'image-1', kind: 'image' },
  ]
  const runs = [
    { id: 'v2', nodeId: 'a', status: 'completed', assetId: 'other' },
    { id: 'v1', nodeId: 'a', status: 'completed', assetId: 'first' },
    { id: 'err', nodeId: 'b', status: 'failed' },
  ]
  const store = {
    projects: { rows: [graph] },
    allAssets: () => assets,
    projectRuns: () => runs,
    pathFor: (a) => a.id,
  }
  const request = {
    projectId: graph.id,
    revision: 2,
    clips: [
      { nodeId: 'a', assetId: 'first' },
      { nodeId: 'c', assetId: 'second' },
    ],
  }
  return { graph, assets, runs, store, request }
}
test('整集时间线按场次和镜头排序、尊重固定版本和导入成片，缺片用参考图占位', () => {
  const { graph, assets, runs, request } = fixture()
  const result = timeline(graph, assets, runs)
  assert.deepEqual(result.clips, request.clips)
  assert.deepEqual(
    result.shots.map((s) => [s.id, s.start]),
    [
      ['a', 0],
      ['b', 1],
      ['c', 6],
    ],
  )
  assert.equal(result.shots[1].video, undefined)
  assert.equal(result.shots[1].image.id, 'image-1')
  assert.equal(result.planned, 15)
  assert.equal(result.actual, 2.5)
  assert.equal(result.preview, 7.5)
  assert.equal(result.gaps, 1)
  assert.deepEqual(timeline(graph, assets, runs, ['c', 'a', 'b']).clips, [...request.clips].reverse())
  assert.deepEqual(timeline(graph, assets, runs).clips, request.clips)
})
test('时间线导出按选片顺序取本地视频并拒绝旧版本、重复镜号、任意素材与超限任务', () => {
  const { store, request } = fixture()
  const clips = request.clips
  assert.deepEqual(
    resolveClips(store, { ...request, clips: [...clips].reverse() }).map((f) => f.path),
    ['second', 'first'],
  )
  assert.throws(() => resolveClips(store, { ...request, revision: 1 }), { status: 409 })
  assert.throws(() => resolveClips(store, { ...request, projectId: 'unknown' }), { status: 404 })
  assert.throws(() => resolveClips(store, { ...request, clips: [clips[0], clips[0]] }), { status: 409 })
  assert.throws(() => resolveClips(store, { ...request, clips: [{ nodeId: 'a', assetId: 'other' }] }), {
    status: 409,
  })
  assert.throws(() => resolveClips(store, { ...request, clips: [] }), /还没有/)
  assert.throws(() => resolveClips(store, { ...request, clips: Array(61).fill(clips[0]) }), /最多/)
  assert.match(exportProblem(1, 601), /最多/)
})
test('FFmpeg 粗剪保留有声片并为无声片添加静音，兼容横竖混剪', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'canvas-test-edit-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const { store, request } = fixture()
  const files = resolveClips(store, request)
  for (const [i, file] of files.entries()) {
    const { width, height, duration } = file
    file.path = join(root, 'source ' + i + '.mp4')
    execFileSync(process.env.FFMPEG || 'ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=s=' + width + 'x' + height + ':c=' + (i ? 'red' : 'blue') + ':r=24',
      ...(i ? ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'] : []),
      '-t',
      String(duration),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      file.path,
    ])
  }
  const dest = await renderClips(files, root, new AbortController().signal)
  const info = JSON.parse(
    execFileSync(process.env.FFPROBE || 'ffprobe', [
      '-v',
      'error',
      '-of',
      'json',
      '-show_streams',
      '-show_format',
      dest,
    ]),
  )
  assert.ok(Math.abs(Number(info.format.duration) - 2.5) < 0.09)
  assert.deepEqual(
    info.streams.map((s) => s.codec_name),
    ['h264', 'aac'],
  )
  assert.equal(info.streams[0].width, 160)
  assert.equal(info.streams[0].height, 90)
  assert.equal(info.streams[0].nb_frames, '60')
  const audio = execFileSync(process.env.FFMPEG || 'ffmpeg', [
    '-v',
    'error',
    '-i',
    dest,
    '-vn',
    '-ar',
    '8000',
    '-ac',
    '1',
    '-f',
    's16le',
    'pipe:1',
  ])
  assert.ok(audio.subarray(0, 12000).every((x) => x === 0))
  assert.ok(audio.subarray(20000, 32000).some((x) => x !== 0))
})
