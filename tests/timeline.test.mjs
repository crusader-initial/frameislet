import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { portableProject, remapPackage, restoreProject } from '../shared/archive.mjs'
import { edge, generator, node, validateGraph, template, samples } from '../shared/graph.mjs'
import { timeline, exportProblem, nextShot, saveRange } from '../shared/timeline.mjs'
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

test('单镜和双镜循环始终限制在指定区间，顺序播放可以跳过缺片', () => {
  const { graph, assets, runs } = fixture()
  const { shots } = timeline(graph, assets, runs)
  assert.equal(nextShot(shots, 0, undefined, false), 1)
  assert.equal(nextShot(shots, 0, undefined, true), 2)
  assert.equal(nextShot(shots, 2, undefined, true), -1)
  assert.equal(nextShot(shots, 0, [0, 0], true), 0)
  assert.equal(nextShot(shots, 1, [1, 1], true), -1)
  assert.equal(nextShot(shots, 1, [1, 2], false), 2)
  assert.equal(nextShot(shots, 2, [1, 2], false), 1)
  assert.equal(nextShot(shots, 2, [1, 2], true), 2)
})
test('裁切只影响指定镜头的对应文件，切换版本或恢复原长不损失其他范围', () => {
  const { graph, assets, runs, store, request } = fixture()
  const gen = graph.nodes.find((n) => n.id === 'a')
  const result = graph.nodes.find((n) => n.id === 'ra')
  const cut = { assetId: 'first', start: 0.25, end: 0.75 }
  const other = { assetId: 'other', start: 0.5, end: 1.5 }
  gen.data.cuts = saveRange([other], cut, 1)
  const sheet = timeline(graph, assets, runs)
  assert.equal(sheet.planned, 15)
  assert.equal(sheet.actual, 2)
  assert.equal(sheet.preview, 7)
  assert.equal(sheet.shots[2].start, 5.5)
  assert.equal(sheet.shots[0].video.duration, 1)
  assert.deepEqual(sheet.clips[0], { nodeId: 'a', ...cut })
  const files = resolveClips(store, { ...request, clips: sheet.clips })
  assert.equal(files[0].duration, 0.5)
  assert.equal(files[0].start, 0.25)
  assert.throws(() => resolveClips(store, request), { status: 409 })
  assert.throws(() => resolveClips(store, { ...request, clips: [{ ...sheet.clips[0], start: 0 }] }), {
    status: 409,
  })
  result.data.runId = 'v2'
  assert.equal(timeline(graph, assets, runs).shots[0].duration, 1)
  result.data.runId = 'v1'
  assert.equal(timeline(graph, assets, runs).shots[0].duration, 0.5)
  gen.data.cuts = saveRange(gen.data.cuts, { assetId: 'first', start: 0, end: 1 }, 1)
  assert.deepEqual(gen.data.cuts, [other])
  assert.equal(timeline(graph, assets, runs).shots[0].duration, 1)
  assert.equal(saveRange(gen.data.cuts, { assetId: 'other', start: 0, end: 2 }, 2), undefined)
  assert.throws(() => saveRange([], { ...cut, start: 0.749 }, 1), /保留/)
  assert.throws(() => saveRange([], { ...cut, end: 1.1 }, 1), /保留/)
})
test('工程包重映射裁切素材，过滤没有随项目打包的其他版本，拒绝非法范围', () => {
  const graph = template({ title: '河面', prompt: '雨后纸船', files: ['boat.png'] })
  const [, gen, result] = graph.nodes
  result.data.assetId = 'motion'
  const range = { assetId: 'motion', start: 0.25, end: 2.25 }
  gen.data.cuts = [range, { ...range, assetId: 'unused' }]
  const pkg = portableProject(graph, samples, [])
  const imported = remapPackage(
    pkg,
    new Map([
      ['boat', 'boat'],
      ['motion', 'newmotion'],
    ]),
  )
  const assets = [...samples, { ...samples.find((a) => a.id === 'motion'), id: 'newmotion' }]
  const { graph: restored } = restoreProject(imported, assets)
  assert.deepEqual(restored.nodes[1].data.cuts, [{ ...range, assetId: 'newmotion' }])
  assert.equal(timeline(restored, assets, []).actual, 2)
  for (const bad of [{ ...range, start: -1 }, { ...range, end: NaN }, { ...range, end: 0.25 }, null]) {
    gen.data.cuts = [bad]
    assert.throws(() => validateGraph(graph), /裁切/)
  }
})
test('FFmpeg 按相同入点截取画面和声音，导出不额外保留片头或片尾', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'timeline-trim-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const ffmpeg = process.env.FFMPEG || 'ffmpeg'
  const input = join(root, 'trim.mp4')
  execFileSync(ffmpeg, [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=red:s=160x90:r=24:d=1[red];color=blue:s=160x90:r=24:d=1[blue];[red][blue]concat=n=2:v=1:a=0',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=48000:d=2',
    '-af',
    'volume=0:enable=lt(t\\,1)',
    '-c:a',
    'aac',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    input,
  ])
  const dest = await renderClips(
    [{ path: input, start: 1.25, duration: 0.5, width: 160, height: 90 }],
    root,
    new AbortController().signal,
  )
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
  assert.equal(info.streams[0].nb_frames, '12')
  assert.ok(Math.abs(Number(info.format.duration) - 0.5) < 0.08)
  const video = execFileSync(ffmpeg, [
    '-v',
    'error',
    '-i',
    dest,
    '-an',
    '-filter:v',
    'scale=1:1,format=rgb24',
    '-f',
    'rawvideo',
    'pipe:1',
  ])
  assert.equal(video.length, 3 * 12)
  for (let i = 0; i < video.length; i += 3) assert.ok(video[i] < 30 && video[i + 2] > 210)
  const audio = execFileSync(ffmpeg, [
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
  assert.ok(audio.subarray(100, 7400).some((n) => n !== 0))
})
