import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { createStore } from '../server/store.mjs'
import { createH3 } from '../server/h3.mjs'
import { mockH3 } from './mock.mjs'
import { template } from '../shared/graph.mjs'

async function fixture(t, mode = 'normal') {
  const root = mkdtempSync(join(tmpdir(), 'frame-h3-test-'))
  const fake = await mockH3()
  fake.state.mode = mode
  const store = createStore(root)
  const h3 = createH3(store, { base: fake.base, interval: 15 })
  const project = store.projects.rows[0]
  const params = { id: 'test', nodeId: project.nodes.at(-2).id, projectId: project.id, revision: 1 }
  t.after(() => {
    h3.close()
    fake.close()
    rmSync(root, { recursive: true, force: true })
  })
  return { store, h3, params, project, root, ...fake }
}
async function wait(check) {
  for (let i = 0; i < 500; i++) {
    if (check()) return
    await sleep(10)
  }
  assert.fail('本地测试超时')
}
test('真实 multipart 对模拟端点，单任务互斥，重复 ID 只提交一次，返回 MP4 持久化', async (t) => {
  const { h3, params, store, state, requests, root } = await fixture(t)
  assert.equal((await h3.health()).ok, true)
  const job = h3.submit(params)
  assert.equal(job, h3.submit(params))
  assert.throws(() => h3.submit({ ...params, id: 'second' }), /运行/)
  await wait(() => job.status === 'completed')
  assert.equal(state.posts, 1)
  const form = requests[0]
  assert.deepEqual(
    form.getAll('input_references').map((f) => f.name),
    ['boat.png', 'canal.png'],
  )
  assert.equal(form.get('prompt'), job.input.prompt)
  assert.equal(form.get('extra_params'), '{"task":"ref2va","duration":5,"audio_flow_shift":3}')
  const saved = createStore(root).jobs.rows[0]
  assert.equal(saved.videoId, 'mock_1')
  const a = store.allAssets().find((a) => a.id === saved.assetId)
  assert.equal(a.duration, 5)
  assert.deepEqual(readFileSync(store.pathFor(a)), readFileSync('public/samples/motion.mp4'))
})
test('单图与三类混合素材使用对应字段和 MIME', async (t) => {
  const { h3, store, requests } = await fixture(t)
  for (const key of ['boat', 'mix']) {
    const graph = template(JSON.parse(readFileSync('shared/cases.json')).find((c) => c.key === key))
    store.saveProject(graph, 0)
    const job = h3.submit({ id: key, nodeId: graph.nodes.at(-2).id, projectId: graph.id, revision: 1 })
    await wait(() => job.status === 'completed')
  }
  assert.equal(requests[0].get('input_reference').name, 'boat.png')
  assert.deepEqual(
    requests[1].getAll('input_references').map((f) => f.type),
    ['image/png', 'video/mp4', 'audio/wav'],
  )
})
test('重启恢复轮询，避免重发', async (t) => {
  const { base, root, params, h3, state } = await fixture(t, 'waiting')
  const job = h3.submit(params)
  await wait(() => job.progress === 33)
  h3.close()
  const store = createStore(root)
  assert.equal(store.jobs.rows[0].videoId, 'mock_1')
  state.mode = 'normal'
  const restarted = createH3(store, { base, interval: 10 })
  t.after(() => restarted.close())
  await wait(() => store.jobs.rows[0].status === 'completed')
  assert.equal(state.posts, 1)
})
test('POST 中断后人工补 ID，查询错误暂停后只恢复 GET', async (t) => {
  const { params, h3, state } = await fixture(t, 'disconnect')
  const job = h3.submit(params)
  await wait(() => job.status === 'uncertain')
  assert.throws(() => h3.resume(job.id, '../bad'), /任务 ID/)
  state.mode = 'unavailable'
  h3.resume(job.id, 'mock_1')
  await wait(() => job.status === 'paused')
  state.mode = 'normal'
  h3.resume(job.id)
  await wait(() => job.status === 'completed')
  assert.equal(state.posts, 1)
})
test('失败信息可读，多窗口修改不会静默覆盖', async (t) => {
  const { params, h3, store, state, project } = await fixture(t, 'invalid')
  const job = h3.submit(params)
  await wait(() => job.status === 'failed')
  assert.match(job.error, /bad parameters/)
  state.mode = 'failure'
  const next = h3.submit({ ...params, id: 'again' })
  await wait(() => next.status === 'failed')
  assert.match(next.error, /sample failure/)
  store.saveProject({ ...project, name: '新标题' }, 1)
  assert.throws(() => store.saveProject(project, 1), /另一窗口/)
  assert.throws(() => h3.submit({ ...params, id: 'stale' }), /画布已变化/)
})
test('媒体格式与内容匹配，重复素材只保存一次', async (t) => {
  const { store } = await fixture(t)
  const png = readFileSync('public/samples/boat.png')
  const a = await store.addAsset(png, '图片.png')
  const b = await store.addAsset(png, '副本.png')
  assert.equal(a.id, b.id)
  assert.equal(a.width, 1672)
  await assert.rejects(store.addAsset(Buffer.from('not a video'), 'bad.mp4'), /媒体/)
  await assert.rejects(store.addAsset(Buffer.from('x'), 'x.gif'), /支持/)
})
