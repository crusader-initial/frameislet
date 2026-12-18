import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { Readable } from 'node:stream'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { audioBudget, decisions, editList, frameCount, localTrack, subtitles } from '../shared/finishing.mjs'
import { exportRequest, mixArguments, resolveMix } from '../server/finishing.mjs'
import { renderClips } from '../server/timeline.mjs'

const items = decisions([
  { id: 'intro', title: '无对白', video: { name: 'intro.mp4' }, duration: 1 },
  { id: 'missing', duration: 9 },
  { id: 'next', title: '下镜', video: { name: 'second.mp4' }, cut: { start: 1.25 }, duration: 0.75 },
  { id: 'end', title: '末镜', video: { name: 'third.mp4' }, duration: 1 / 24 },
])
test('SRT 按 24 帧时基换算，保留无对白镜头时长且跳过缺片', () => {
  assert.equal(frameCount(1.009), 24)
  const captions = new Map([
    ['missing', '不应出现'],
    ['next', ' 下雨了\r\n\r\n快走 '],
    ['end', '天晴'],
  ])
  assert.equal(
    subtitles(items, captions),
    '1\r\n00:00:01,000 --> 00:00:01,750\r\n下雨了\r\n快走\r\n\r\n2\r\n00:00:01,750 --> 00:00:01,792\r\n天晴\r\n',
  )
  assert.equal(subtitles(items, new Map()), '')
})
test('EDL 分别记录原片和粗剪时码，剔除目录及换行', () => {
  const edl = editList(items, '江南')
  assert.match(edl, /FCM: NON-DROP FRAME/)
  assert.match(edl, /00:00:01:06 00:00:02:00 00:00:01:00 00:00:01:18/)
  assert.match(edl, /FROM CLIP NAME: second.mp4/)
  assert.doesNotMatch(edl, /004  AX/)
  const text = editList([{ ...items[0], name: 'folder/movie.mp4', title: 'ok\r\n123  AX' }], '标题\n正文')
  assert.doesNotMatch(text, /folder|\n123/)
  assert.match(text, /FROM CLIP NAME: movie.mp4/)
})
const signal = new AbortController().signal
const fake = { allAssets: () => [{ id: 'notAudio', kind: 'image' }] }
const request = async (form) => {
  const res = new Response(form)
  const bytes = new Uint8Array(await res.arrayBuffer())
  return exportRequest(
    Object.assign(Readable.from([bytes]), {
      is: () => true,
      headers: { 'content-length': String(bytes.length), 'content-type': res.headers.get('content-type') },
    }),
    signal,
  )
}
test('仅接收声明的音频字段并在解析表单前限制请求总量', async () => {
  const original = { projectId: 'demo' }
  assert.deepEqual((await exportRequest({ body: original, is: () => false }, signal)).body, original)
  await assert.rejects(
    exportRequest({ is: () => true, headers: { 'content-length': String(audioBudget + 65537) } }, signal),
    { status: 413 },
  )
  await assert.rejects(exportRequest({ is: () => true, headers: {} }, signal), { status: 413 })
  const form = new FormData()
  form.set('request', JSON.stringify({ mix: { voice: { assetId: localTrack } } }))
  form.set('music', new Blob(['bad']), 'test.wav')
  await assert.rejects(request(form), /字段/)
  form.delete('music')
  form.append('voice', new Blob(['first']), 'one.wav')
  form.append('voice', new Blob(['duplicate']), 'two.wav')
  await assert.rejects(request(form), /字段/)
})
test('混音只接受本机库音频和有效音量，无混音仍使用原声', async () => {
  assert.deepEqual(mixArguments(), ['-map', '0:v:0', '-map', '0:a:0'])
  assert.ok(mixArguments({ source: 0, inputs: [] }).includes('volume=0'))
  const validate = (opts) => resolveMix(fake, opts, new Map(), '', signal)
  for (const source of [-1, 101, 1.5, '40', NaN]) await assert.rejects(validate({ source }), /音量/)
  for (const assetId of ['path/other.wav', 'notAudio', 'absent'])
    await assert.rejects(validate({ source: 50, voice: { assetId, volume: 10 } }), /找不到/)
  await assert.rejects(validate({ source: 100, music: { assetId: localTrack, volume: 10 } }), /请选择/)
})
const ffmpeg = process.env.FFMPEG || 'ffmpeg'
const ffprobe = process.env.FFPROBE || 'ffprobe'
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'post-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const probe = (binary, args) => execFileSync(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString()
test('音频格式探测拒绝非音频文件和伪装扩展名', async (t) => {
  const root = folder(t)
  const form = new FormData()
  form.set('request', JSON.stringify({ mix: { source: 100, voice: { assetId: localTrack, volume: 95 } } }))
  form.set('voice', new Blob(['not an audio file']), 'fake.wav')
  const { body, uploads } = await request(form)
  await assert.rejects(resolveMix(fake, body.mix, uploads, root, signal, probe), /无法读取/)
})
test('导出本机 WAV 旁白一次，循环库中 MP3 配乐，保持选段时长', async (t) => {
  const root = folder(t)
  const video = join(root, 'silent.mp4'),
    voice = join(root, 'narration.wav'),
    music = join(root, 'score.mp3')
  const args = ['-v', 'error', '-f', 'lavfi', '-i']
  execFileSync(ffmpeg, [...args, 'color=black:s=160x90:r=24:d=2', '-c:v', 'libx264', video])
  execFileSync(ffmpeg, [...args, 'sine=frequency=440:duration=0.5:sample_rate=48000', voice])
  execFileSync(ffmpeg, [...args, 'sine=frequency=990:duration=0.5:sample_rate=48000', music])
  const form = new FormData()
  form.set(
    'request',
    JSON.stringify({
      mix: {
        source: 0,
        voice: { assetId: localTrack, volume: 100 },
        music: { assetId: 'score', volume: 25 },
      },
    }),
  )
  form.set('voice', new Blob([readFileSync(voice)]), 'ignore-name.wav')
  const { body, uploads } = await request(form)
  const store = { allAssets: () => [{ id: 'score', kind: 'audio' }], pathFor: () => music }
  const mix = await resolveMix(store, body.mix, uploads, root, signal, probe)
  assert.equal(mix.inputs[0].path, join(root, 'voice.audio'))
  assert.equal(mix.inputs[0].loop, false)
  assert.equal(mix.inputs[1].loop, true)
  const dest = await renderClips(
    [{ path: video, start: 0.25, duration: 1.5, width: 160, height: 90 }],
    root,
    signal,
    mix,
  )
  const duration = Number(
    probe(ffprobe, ['-v', 'error', '-of', 'csv=p=0', '-show_entries', 'format=duration', dest]),
  )
  assert.ok(Math.abs(duration - 1.5) < 0.07)
  const samples = execFileSync(ffmpeg, [
    '-v',
    'error',
    '-i',
    dest,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '8000',
    '-f',
    's16le',
    'pipe:1',
  ])
  function peak(offset) {
    let max = 0
    for (let i = offset; i < offset + 3200; i += 2) max = Math.max(max, Math.abs(samples.readInt16LE(i)))
    return max
  }
  assert.ok(peak(17600) > 100, '配乐应在原始长度之后继续')
  assert.ok(peak(1600) > peak(17600) * 2, '旁白只在片头出现一次')
})
