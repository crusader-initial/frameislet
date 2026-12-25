import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { edge, generator, node, samples } from '../shared/graph.mjs'
import { planQueue } from '../shared/queue.mjs'
import { createH3 } from '../server/h3.mjs'
import { createQueue } from '../server/queue.mjs'
import { createStore } from '../server/store.mjs'
import { mockH3 } from './mock.mjs'

function project() {
  return {
    id: 'shots',
    name: '队列测试',
    nodes: [
      node('img', 0, 0, { kind: 'image', title: '船', assetId: 'boat' }),
      ...['a', 'b', 'c', 'd'].flatMap((id, i) => generator(id, id + '-out', i * 900, 0, '镜头 ' + id)),
    ],
    edges: [
      edge('img', 'a'),
      edge('a', 'a-out'),
      edge('a-out', 'b'),
      edge('b', 'b-out'),
      edge('b-out', 'c'),
      edge('c', 'c-out'),
      edge('img', 'd'),
      edge('d', 'd-out'),
    ],
  }
}
function request(graph, ids, endpoint, assets = samples, runs = []) {
  const items = planQueue(graph, ids, assets, runs).map(({ nodeId, expected }) => ({ nodeId, expected }))
  return { id: 'batch', projectId: graph.id, revision: graph.revision, endpoint, model: '', items }
}
async function fixture(t, mode = 'normal') {
  const root = mkdtempSync(join(tmpdir(), 'h3-queue-'))
  const fake = await mockH3()
  fake.state.mode = mode
  let h3
  function restart(base = fake.base) {
    h3?.close()
    const store = createStore(root)
    h3 = createH3(store, { base, interval: 30 })
    const queue = createQueue(store, h3)
    return { store, queue }
  }
  const { store, queue } = restart()
  const graph = store.saveProject(project(), 0)
  t.after(() => {
    h3.close()
    fake.close()
    rmSync(root, { recursive: true, force: true })
  })
  const payload = (...ids) => request(graph, ids, fake.base, store.allAssets(), store.projectRuns(graph.id))
  return { ...fake, queue, store, graph, restart, payload }
}
async function until(check) {
  const end = Date.now() + 8000
  while (Date.now() < end) {
    if (check()) return
    await sleep(10)
  }
  assert.fail('队列模拟服务超时')
}

test('按依赖拓扑排序，不自动添加未选镜头，预检用预计时长校验上游成片', () => {
  const g = project()
  const before = structuredClone(g)
  const rows = planQueue(g, ['c', 'b', 'a'], samples, [])
  assert.deepEqual(
    rows.map((i) => i.nodeId),
    ['a', 'b', 'c'],
  )
  assert.deepEqual(
    rows.map((i) => i.dependsOn),
    [[], ['a'], ['b']],
  )
  assert.equal(rows[1].expected.files[0].id, undefined)
  assert.ok(rows.every((i) => !i.error))
  assert.deepEqual(g, before)
  assert.match(planQueue(g, ['b'], samples, [])[0].error, /尚无/)
  assert.throws(() => planQueue(g, ['img'], samples, []), /生成节点/)
  assert.throws(() => planQueue(g, ['a', 'a'], samples, []), /重复/)
  g.nodes.find((n) => n.id === 'a').data.duration = 13
  g.edges.push(edge('d-out', 'b'))
  assert.match(planQueue(g, ['b', 'a', 'd'], samples, []).at(-1).error, /总时长/)
})

test('确认服务、项目版本及全部输入，无效预览和重复节点都不会发起推理', async (t) => {
  const { queue, state, payload } = await fixture(t)
  assert.equal(queue.current(), null)
  const body = payload('a', 'b')
  for (const bad of [{ revision: 0 }, { model: 'new-model' }, { endpoint: body.endpoint + '/elsewhere' }]) {
    assert.throws(() => queue.start({ ...body, ...bad }), { status: 409 })
  }
  assert.throws(() => queue.start({ ...body, items: [body.items[0], body.items[0]] }), /重复/)
  assert.throws(() => queue.start(payload('b')), /尚无/)
  body.items[1].expected.prompt = '未确认的变更'
  assert.throws(() => queue.start(body), { status: 409 })
  assert.equal(queue.busy(), undefined)
  assert.equal(state.posts, 0)
})

test('上游固定旧版时同批下游仍引用这次的新成片，同一批次 ID 持久去重', async (t) => {
  const { queue, store, graph, base, restart, requests, state } = await fixture(t)
  store.jobs.save({
    id: 'old',
    nodeId: 'a',
    projectId: graph.id,
    created: 1,
    status: 'completed',
    assetId: 'motion',
  })
  const g = structuredClone(graph)
  g.nodes.find((n) => n.id === 'a-out').data.runId = 'old'
  const saved = store.saveProject(g, graph.revision)
  const body = request(saved, ['c', 'b', 'a'], base, store.allAssets(), store.projectRuns(g.id))
  const first = queue.start(body)
  assert.equal(first.items[0].status, 'running')
  assert.equal('expected' in first.items[0], false)
  assert.equal(queue.start(body).id, first.id)
  assert.throws(() => queue.start({ ...body, id: 'other' }), { status: 409 })
  assert.throws(() => queue.manual({ id: 'manual' }), { status: 409 })
  await until(() => queue.current().status === 'completed')
  assert.deepEqual(
    requests.map((form) => form.get('prompt')),
    ['镜头 a', '镜头 b', '镜头 c'],
  )
  assert.equal(requests[1].get('input_references').name, 'mock_1.mp4')
  const jobs = store.jobs.rows.filter((j) => j.queueId === first.id)
  assert.equal(jobs[1].input.files[0].id, jobs[0].assetId)
  assert.notEqual(jobs[1].input.files[0].id, 'motion')
  assert.equal(queue.busy(), undefined)
  const recovered = restart()
  assert.equal(recovered.queue.start(body).status, 'completed')
  assert.equal(state.posts, 3)
})

test('暂停保留在途任务，编辑无关坐标后继续串行，停止保留本镜并跳过余项', async (t) => {
  const { state, graph, queue, payload, store } = await fixture(t, 'waiting')
  const { id } = queue.start(payload('a', 'b', 'c'))
  queue.control({ id, action: 'pause' })
  await until(() => queue.current().items[0].progress === 33)
  assert.equal(state.posts, 1)
  state.mode = 'normal'
  await until(() => queue.current().items[0].status === 'completed')
  assert.equal(queue.current().status, 'paused')
  assert.equal(queue.busy(), id)
  const g = structuredClone(graph)
  g.nodes[0].position.y += 70
  store.saveProject(g, graph.revision)
  state.mode = 'waiting'
  queue.control({ id, action: 'resume' })
  await until(() => queue.current().items[1].progress === 33)
  assert.equal(queue.control({ id, action: 'stop' }).status, 'stopping')
  state.mode = 'normal'
  await until(() => queue.current().status === 'stopped')
  assert.deepEqual(
    queue.current().items.map((i) => i.status),
    ['completed', 'completed', 'skipped'],
  )
  assert.equal(queue.busy(), undefined)
  assert.equal(state.posts, 2)
})

test('调整待执行镜头的输入后暂停，恢复原内容再确认重试', async (t) => {
  const { state, graph, queue, payload, store } = await fixture(t)
  const { id } = queue.start(payload('a', 'b'))
  const g = structuredClone(graph)
  g.nodes.find((n) => n.id === 'b').data.prompt = '未确认的文字'
  const changed = store.saveProject(g, 1)
  await until(() => queue.current().status === 'paused')
  assert.match(queue.current().error, /变化/)
  assert.equal(state.posts, 1)
  assert.equal(queue.current().items[1].retryable, true)
  assert.throws(() => queue.control({ id, action: 'resume' }), { status: 409 })
  store.saveProject(graph, changed.revision)
  queue.control({ id, action: 'retry', nodeId: 'b' })
  await until(() => queue.current().status === 'completed')
  assert.equal(state.posts, 2)
})

test('上游失败后跳过其全部间接依赖，不会丢掉独立的镜头', async (t) => {
  const { queue, state, requests, payload } = await fixture(t, 'invalid')
  const { id } = queue.start(payload('a', 'b', 'c', 'd'))
  await until(() => queue.current().status === 'paused')
  const { jobId } = queue.current().items[0]
  const skipped = queue.control({ id, nodeId: 'a', jobId, action: 'skip' })
  assert.deepEqual(
    skipped.items.map((i) => i.status),
    ['skipped', 'skipped', 'skipped', 'waiting'],
  )
  assert.equal(skipped.status, 'paused')
  state.mode = 'normal'
  queue.control({ id, action: 'resume' })
  await until(() => queue.current().status === 'completed')
  assert.deepEqual(
    requests.map((form) => form.get('prompt')),
    ['镜头 a', '镜头 d'],
  )
})

test('失败后明确重试才产生新任务，过期操作不可重试后续失败', async (t) => {
  const { queue, payload, state } = await fixture(t, 'failure')
  const { id } = queue.start(payload('a'))
  await until(() => queue.current().status === 'paused')
  const { jobId } = queue.current().items[0]
  const action = { id, action: 'retry', nodeId: 'a', jobId }
  queue.control(action)
  await until(() => queue.current().status === 'paused')
  assert.notEqual(queue.current().items[0].jobId, jobId)
  assert.throws(() => queue.control(action), { status: 409 })
  assert.equal(state.posts, 2)
})

test('重启后查询已知任务，完成后继续下一镜，提交计数不增加额外次数', async (t) => {
  const { queue, payload, state, restart } = await fixture(t, 'waiting')
  queue.start(payload('a', 'b'))
  await until(() => queue.current().items[0].progress === 33)
  const restored = restart()
  state.mode = 'normal'
  await until(() => restored.queue.current().status === 'completed')
  assert.equal(state.posts, 2)
})

test('提交中断后的未确认任务禁止重试 POST，只能补远端 ID 恢复查询', async (t) => {
  const { queue, payload, state, restart } = await fixture(t, 'disconnect')
  const { id } = queue.start(payload('a', 'b'))
  await until(() => queue.current().status === 'paused')
  const { queue: restored } = restart()
  const { jobId, jobStatus, retryable } = restored.current().items[0]
  assert.equal(jobStatus, 'uncertain')
  assert.equal(retryable, false)
  assert.throws(() => restored.control({ id, action: 'retry', nodeId: 'a', jobId }), { status: 409 })
  state.mode = 'normal'
  restored.resumeJob(jobId, 'mock_1')
  await until(() => restored.current().items[0].status === 'completed')
  assert.equal(restored.current().status, 'paused')
  assert.equal(state.posts, 1)
  restored.control({ id, action: 'resume' })
  await until(() => restored.current().status === 'completed')
  assert.equal(state.posts, 2)
})

test('模型地址变更后重启，不跨服务查询或重发旧队列', async (t) => {
  const { queue, payload, state, restart, base } = await fixture(t, 'waiting')
  const { id } = queue.start(payload('a', 'b'))
  await until(() => queue.current().items[0].progress === 33)
  const { queue: restored } = restart(base + '/other')
  assert.equal(restored.current().status, 'paused')
  assert.throws(() => restored.resumeJob(restored.current().items[0].jobId), { status: 409 })
  assert.equal(restored.control({ id, action: 'stop' }).status, 'stopped')
  assert.equal(state.posts, 1)
})

test('HTTP 队列状态跨项目可见，暂停时依然禁止单任务和更换设置', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'h3-queue-route-'))
  const fake = await mockH3()
  fake.state.mode = 'waiting'
  const child = spawn(process.execPath, ['server/index.mjs'], {
    env: {
      ...process.env,
      PORT: '0',
      H3_DATA: root,
      H3_BASE: fake.base,
      H3_MODEL: '',
      H3_API_KEY: '',
      H3_POLL_SECONDS: '1',
    },
  })
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill()
      await once(child, 'exit')
    }
    fake.close()
    rmSync(root, { recursive: true, force: true })
  })
  const [chunk] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(10000) })
  const url = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)[0] + '/api/'
  async function api(path, body, status = 200) {
    const response = await fetch(
      url + path,
      body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Canvas': '1' },
            body: JSON.stringify(body),
          },
    )
    assert.equal(response.status, status, path)
    return response.json()
  }
  assert.equal(await api('queue'), null)
  const g = await api('projects', { graph: project(), revision: 0 })
  const { id } = await api('queue', {
    ...request(g, ['a', 'b'], fake.base),
    connection: (await api('state')).connection,
  })
  const pause = await api('queue/control', { id, action: 'pause' })
  assert.equal(pause.status, 'paused')
  fake.state.mode = 'normal'
  const end = Date.now() + 6000
  while ((await api('queue')).items[0].status !== 'completed' && Date.now() < end) await sleep(35)
  assert.equal((await api('queue')).items[0].status, 'completed')
  for (const path of ['jobs?project=other', 'state']) {
    const response = await api(path)
    assert.equal(response.queue.status, 'paused')
    assert.equal(response.busy, id)
  }
  await api('settings/reset', {}, 409)
  await api('settings', { base: fake.base + '/new' }, 409)
  await api('jobs', { id: 'manual' }, 409)
  assert.equal((await api('queue/control', { id, action: 'stop' })).status, 'stopped')
  await api('settings/reset', {})
  assert.equal(fake.state.posts, 1)
})

test('已定稿上游在同批重做时仅产生候选，下游仍使用定稿文件', async (t) => {
  const { queue, store, graph, base, requests } = await fixture(t)
  const g = structuredClone(graph)
  Object.assign(g.nodes.find((n) => n.id === 'a-out').data, {
    assetId: 'motion',
    runId: '@original',
    finalized: true,
  })
  const saved = store.saveProject(g, graph.revision)
  const body = request(saved, ['a', 'b', 'c'], base, store.allAssets(), store.projectRuns(g.id))
  const batch = queue.start(body)
  assert.deepEqual(
    batch.items.map((item) => item.dependsOn),
    [[], [], ['b']],
  )
  await until(() => queue.current().status === 'completed')
  assert.equal(requests[1].get('input_references').name, 'motion.mp4')
  const jobs = store.jobs.rows.filter((j) => j.queueId === batch.id)
  assert.equal(jobs[1].input.files[0].id, 'motion')
  assert.notEqual(jobs[1].input.files[0].id, jobs[0].assetId)
  assert.equal(jobs[2].input.files[0].id, jobs[1].assetId)
})
test('运行中将上游设为定稿，依赖变化时暂停，防止下游误用候选', async (t) => {
  const { queue, store, graph, state, base } = await fixture(t, 'waiting')
  const g = structuredClone(graph)
  Object.assign(g.nodes.find((n) => n.id === 'a-out').data, { assetId: 'motion', runId: '@original' })
  const saved = store.saveProject(g, graph.revision)
  queue.start(request(saved, ['a', 'b'], base, store.allAssets(), []))
  await until(() => queue.current().items[0].progress === 33)
  const updated = structuredClone(saved)
  updated.nodes.find((n) => n.id === 'a-out').data.finalized = true
  store.saveProject(updated, saved.revision)
  state.mode = 'normal'
  await until(() => queue.current().status === 'paused')
  assert.match(queue.current().error, /上游依赖已变化/)
  assert.equal(state.posts, 1)
})

test('查询暂停或提交结果未知时，单镜、队列和多种子试片均不得静默重新发送', async (t) => {
  const { queue, store, graph, payload, state, base } = await fixture(t)
  for (const status of ['paused', 'uncertain']) {
    const old = { id: 'previous', nodeId: 'a', projectId: graph.id, created: 2, endpoint: base, status }
    store.jobs.save(old)
    const preflight = planQueue(graph, ['a', 'd'], samples, [old])
    assert.match(preflight[0].error, /核对/)
    assert.ok(!preflight[1].error)
    assert.throws(() => queue.start(payload('a', 'd')), /核对/)
    assert.throws(() => queue.start({ ...payload('a'), variants: { seeds: [80, 81], parallel: 1 } }), /核对/)
    assert.throws(() => queue.manual({ id: 'single', nodeId: 'a', projectId: graph.id, revision: 1 }), /核对/)
    assert.throws(
      () => queue.manual({ id: 'single', nodeId: 'a', projectId: graph.id, revision: 1, reviewed: 'stale' }),
      /核对/,
    )
  }
  assert.equal(store.snapshots.rows.length, 0)
  assert.equal(state.posts, 0)
  queue.manual({ id: 'confirmed', nodeId: 'a', projectId: graph.id, revision: 1, reviewed: 'previous' })
  await until(() => store.jobs.rows.find((r) => r.id === 'confirmed')?.status === 'completed')
  assert.equal(state.posts, 1)
})

test('已接收任务在短暂 404 后自行恢复，只查询原 ID', async (t) => {
  const { queue, state, payload } = await fixture(t, 'delayedVisibility')
  queue.start(payload('a'))
  await until(() => queue.current().status === 'completed')
  assert.equal(state.posts, 1)
  assert.equal(state.polls, 3)
  assert.equal(state.downloads, 1)
})

test('持续查询 404 保留原任务，重启仍可恢复且不允许重发', async (t) => {
  const { queue, state, payload, restart, store } = await fixture(t, 'missingJob')
  const { id } = queue.start(payload('a'))
  await until(() => queue.current().status === 'paused')
  const { jobId, jobStatus, retryable } = queue.current().items[0]
  assert.equal(jobStatus, 'paused')
  assert.equal(retryable, false)
  assert.equal(state.posts, 1)
  assert.equal(state.polls, 5)
  assert.equal(store.jobs.rows.find((j) => j.id === jobId).videoId, 'mock_1')
  const restored = restart().queue
  assert.throws(() => restored.control({ id, action: 'retry', nodeId: 'a', jobId }), { status: 409 })
  state.mode = 'normal'
  restored.resumeJob(jobId)
  await until(() => restored.current().status === 'completed')
  assert.equal(state.posts, 1)
  assert.equal(state.downloads, 1)
})

test('服务明确返回任务失败时不反复查询', async (t) => {
  const { queue, state, payload } = await fixture(t, 'failed404')
  queue.start(payload('a'))
  await until(() => queue.current().status === 'paused')
  assert.equal(queue.current().items[0].jobStatus, 'failed')
  assert.equal(queue.current().items[0].retryable, true)
  assert.equal(state.polls, 1)
  assert.equal(state.posts, 1)
})
test('已生成视频下载 404 仅重新下载，重启后保留任务 ID 和暂停的下游队列', async (t) => {
  const { queue, state, store, payload, restart } = await fixture(t, 'missingContent')
  const { id } = queue.start(payload('a', 'b'))
  await until(() => queue.current().status === 'paused')
  const { jobId, jobStatus, retryable } = queue.current().items[0]
  assert.equal(jobStatus, 'download_failed')
  assert.equal(retryable, false)
  assert.equal(store.jobs.rows.find((j) => j.id === jobId).videoId, 'mock_1')
  assert.equal(state.downloads, 1)
  const restored = restart().queue
  assert.throws(() => restored.control({ id, action: 'retry', nodeId: 'a', jobId }), { status: 409 })
  const polls = state.polls
  state.mode = 'normal'
  restored.resumeJob(jobId)
  await until(() => restored.current().items[0].status === 'completed')
  assert.equal(restored.current().status, 'paused')
  assert.equal(state.posts, 1)
  assert.equal(state.polls, polls)
  assert.equal(state.downloads, 2)
  restored.control({ id, action: 'resume' })
  await until(() => restored.current().status === 'completed')
  assert.equal(state.posts, 2)
})

test('混合队列按每卡协议预检，音频驱动镜头向下游提供真实预计时长', () => {
  const graph = project()
  graph.nodes.push(node('voice', 0, 500, { kind: 'audio', title: '声音', assetId: 'lake' }))
  graph.edges.push(edge('voice', 'a'), edge('d-out', 'b'))
  graph.nodes.find((n) => n.id === 'd').data.duration = 10
  const assets = samples.map((asset) => (asset.id === 'lake' ? { ...asset, duration: 6 } : asset))
  const plan = planQueue(graph, ['b', 'a', 'd'], assets, [], 'h3', undefined, (id) => ({
    protocol: id === 'a' ? 'wavespeed-infinitetalk' : 'h3',
    ...(id === 'd' ? { error: '原模型已不可用' } : {}),
  }))
  assert.equal(plan[0].nodeId, 'a')
  assert.equal(plan[0].duration, 6)
  assert.equal(plan[0].error, '')
  assert.equal(plan[1].error, '原模型已不可用')
  assert.match(plan[2].error, /总时长/)
})
