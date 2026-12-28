import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import express from 'express'
import { createSettings } from '../server/settings.mjs'
import { createWorkspace } from '../server/workspace.mjs'
import { createDispatch } from '../server/dispatch.mjs'
import { createH3 } from '../server/h3.mjs'
import { createQueue } from '../server/queue.mjs'
import { createStore } from '../server/store.mjs'
import { syncReceipt } from '../server/xyqBilling.mjs'
import { encodeXyqId } from '../server/xyq.mjs'
import { providerFor } from '../shared/providers.mjs'
import { channelCosts, dispatchCost } from '../shared/videoPricing.mjs'
import { edge, generator } from '../shared/graph.mjs'
import { planQueue } from '../shared/queue.mjs'
import { describeRun } from '../shared/generation.mjs'

const { base, model } = providerFor('xyq')
const key = randomUUID()
const teamId = '9012345678901234567'
const profile = {
  protocol: 'xyq',
  name: '预览',
  base,
  model,
  key,
  teamId,
  teamName: '创作团队',
  activate: false,
  teamVisible: true,
}
const login = { FRAMEISLET_MODE: 'team', FRAMEISLET_LTX_URL: 'http://127.0.0.1:18188' }
const owner = randomUUID()
const second = randomUUID()
function rootFor(t) {
  const dir = mkdtempSync(join(tmpdir(), 'frameislet-ledger-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('个人积分不可开放、设为团队默认或借用他人的密钥，重启保留原空间', (t) => {
  const dir = rootFor(t)
  const settings = createSettings(dir, login)
  const personal = { ...profile, teamId: '0', teamVisible: false }
  for (const invalid of [undefined, -1, 0, '', '00', ' 0', '9223372036854775808']) {
    assert.throws(() => settings.saveProfile({ ...profile, teamId: invalid }, owner), /空间/)
  }
  assert.throws(() => settings.saveProfile({ ...personal, activate: true }, owner), /个人积分/)
  assert.throws(() => settings.saveProfile({ ...personal, teamVisible: true }, owner), /个人积分/)
  assert.throws(() => settings.save({ ...personal }, owner), /个人积分/)
  const list = settings.saveProfile(personal, owner)
  const { id } = list.items.at(-1)
  assert.equal(list.items.at(-1).teamName, '个人空间')
  assert.throws(() => settings.activate({ id }, owner), /个人积分/)
  assert.throws(() => settings.xyqDraft({ profileId: id }, second), { status: 403 })
  assert.throws(() => settings.config({ profileId: id }, second), { status: 403 })
  assert.throws(() => settings.remove({ id }, second), { status: 403 })
  assert.deepEqual(
    settings.profiles(second).items.map((p) => p.protocol || 'h3'),
    ['h3', 'ltx-msr'],
  )
  for (const [manage, user] of [
    [true, second],
    [false, owner],
    [false, second],
  ]) {
    assert.equal(settings.forWorkspace(id, manage, undefined, user).view.videoChoices.unavailable, true)
  }
  const current = settings.forWorkspace(id, true, undefined, owner)
  assert.equal(current.config.key, key)
  assert.equal(current.config.teamId, '0')
  assert.ok(!JSON.stringify([list, current.view, current.summary]).includes(key))
  assert.throws(() => settings.saveProfile({ ...profile, name: '第二', teamName: key }, owner), /密钥/)
  const restarted = createSettings(dir, login)
  assert.equal(restarted.forWorkspace(id, true, undefined, owner).config.billingId, current.config.billingId)
  const shared = restarted.saveProfile({ ...profile, name: '第二' }, owner).items.at(-1)
  assert.equal(restarted.forWorkspace(shared.id, false, undefined, second).config.teamId, teamId)
  assert.throws(() => restarted.config({ profileId: shared.id, teamId: '0' }, second), { status: 403 })
  assert.throws(() => restarted.xyqDraft({ profileId: 'default' }, owner), /Key/)
})

test('任务账单仅按本空间及双编号匹配，只保存数值，分页与延迟入账不会影响生成时间', async (t) => {
  const config = { ...profile, connection: { id: 'abc' }, billingId: randomUUID() }
  const job = {
    protocol: 'xyq',
    projectId: 'p',
    profileId: 'abc',
    teamId,
    billingId: config.billingId,
    updated: 12,
    videoId: encodeXyqId('our_thread', 'our_run'),
    created: Date.parse('2026-01-01T16:01:00Z'),
  }
  const calls = [],
    saved = []
  let response
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers })
    return Response.json({
      ret: '0',
      data: !JSON.parse(init.body).cursor
        ? {
            items: [
              { threadId: 'other', runId: 'our_run', deducted: 900 },
              { threadId: 'our_thread', runId: 'other', deducted: 100 },
            ],
            nextCursor: 'next',
            hasMore: true,
          }
        : {
            items: [
              { threadId: 'our_thread', runId: 'our_run', userId: key, historyIds: [key], ...response },
            ],
          },
    })
  })
  const sync = (patch = {}) =>
    syncReceipt({ ...config, ...patch }, job, { save: (row) => saved.push(JSON.stringify(row)) })
  for (const patch of [{ teamId: '0' }, { billingId: randomUUID() }, { connection: { id: 'new' } }])
    assert.throws(() => sync(patch), { status: 409 })
  response = { status: 'deducted', deducted: -2 }
  assert.equal(await sync(), undefined)
  assert.equal(saved.length, 0)
  response = { status: 'pending', deducted: 0, preDeducted: 40 }
  const [a, b] = await Promise.all([sync(), sync()])
  assert.deepEqual(a, b)
  assert.equal(a.settled, false)
  assert.equal(a.preDeducted, 40)
  assert.equal(calls.length, 4)
  assert.equal(calls[0].body.start_date, '2026-01-01')
  assert.ok(
    calls.every(
      ({ url, body, headers }) =>
        url.endsWith('/run_credit_list') && body.scope === 'me' && headers['X-Team-Id'] === teamId,
    ),
  )
  response = { status: 'deducted', deducted: 25, preDeducted: 40, returned: 15 }
  await sync()
  assert.equal(job.credits.deducted, 25)
  assert.equal(job.credits.returned, 15)
  assert.equal(job.credits.settled, true)
  assert.equal(job.updated, 12)
  assert.ok(!saved.join('').includes(key))
})

test('分渠道统计只计已受理任务，币种、积分和预扣独立，未知账单不当零成本', () => {
  const input = { duration: 5, ratio: '16:9', files: [] }
  const done = { status: 'completed', endpoint: base, videoId: 'remote' }
  const ark = { protocol: 'seedance', ...providerFor('seedance') }
  const ltx = { protocol: 'ltx-fast' }
  const rows = channelCosts([
    { ...done, protocol: 'xyq', credits: { deducted: 8, preDeducted: 12, returned: 4, settled: true } },
    { ...done, protocol: 'xyq', status: 'failed' },
    { ...done, protocol: 'xyq', sourceOnly: true },
    { ...done, protocol: 'xyq', status: 'failed', videoId: undefined },
    { ...done, protocol: 'seedance', estimatedCost: dispatchCost(ark, input, []) },
    { ...done, protocol: 'ltx-fast', estimatedCost: dispatchCost(ltx, { ...input, duration: 6 }, []) },
    { ...done, protocol: 'h3' },
    { ...done, endpoint: undefined },
  ])
  assert.equal(rows.length, 4)
  assert.deepEqual(
    rows.map((r) => [r.jobs, r.complete, r.cny, r.usd, r.credits, r.pending]),
    [
      [2, 1, 0, 0, 8, 1],
      [1, 1, 4.968, 0, 0, 0],
      [1, 1, 0, 0.54, 0, 0],
      [1, 1, 0, 0, 0, 0],
    ],
  )
  assert.equal(rows[0].returned, 4)
  assert.equal(rows[0].preDeducted, 12)
})

async function fixture(t) {
  const root = rootFor(t)
  const settings = createSettings(root, login)
  const studios = []
  const hub = {
    settings,
    configRoot: root,
    dispatch: createDispatch({}),
    isAdmin: (id) => id === owner,
    anyBusy: () => studios.some((s) => s.busy()),
    reconnect: () => studios.forEach((s) => s.connect()),
    checkUser() {},
  }
  const app = express()
  app.use(express.json())
  for (const id of [owner, second]) {
    const studio = createWorkspace(join(root, id), id, hub)
    studios.push(studio)
    app.use(
      '/' + id,
      (req, res, next) => {
        req.user = { id, role: id === owner ? 'admin' : 'member' }
        next()
      },
      studio.router,
    )
  }
  app.use((err, req, res, next) => res.status(err.status || 400).json({ error: err.message }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    hub.dispatch.close()
    server.close()
  })
  const local = globalThis.fetch
  const state = { balance: '160', submissions: 0, uploads: 0, ledger: false, requests: [], credit: 60 }
  const clip = 'https://v3-lv.vlabvod.com/preview.mp4'
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === clip) return new Response(readFileSync('public/samples/motion.mp4'))
    const endpoint = new URL(url).pathname.split('/').pop()
    state.requests.push({ endpoint, scope: init.headers['X-Team-Id'], auth: init.headers.Authorization })
    if (new URL(url).origin !== base) {
      if (endpoint === 'health') return Response.json({ status: 'healthy' })
      if (endpoint === 'models') return Response.json({ data: [{ id: 'H3' }] })
      if (endpoint === 'videos') {
        state.h3 = init.body.get('input_reference')?.type
        return Response.json({ id: 'h3_mock' })
      }
      if (endpoint === 'h3_mock') return Response.json({ status: 'completed' })
      if (endpoint === 'content') return new Response(readFileSync('public/samples/motion.mp4'))
      assert.fail('unexpected local request')
    }
    const result = (data) => Response.json({ ret: '0', data })
    if (endpoint === 'get_lite_team_list')
      return result({ team_info_list: [{ team_id: teamId, team_name: '创作团队' }] })
    if (endpoint === 'get_credit_balance') return result({ total_remain_amount: state.balance })
    if (endpoint === 'get_available_model_list')
      return result({
        scene: 'web_turbo_video_generator',
        config: { models: [{ key: model, kind: 'video' }] },
      })
    if (endpoint === 'upload_file') return result({ pippit_asset_id: 'file_' + ++state.uploads })
    if (endpoint === 'submit_run')
      return result({ run: { thread_id: 'thread', run_id: 'run_' + ++state.submissions } })
    if (endpoint === 'get_thread') {
      const { run_id } = JSON.parse(init.body)
      const content = [{ sub_type: 'biz/x_data_video', data: { video: { download_url: clip } } }]
      return result({
        thread: {
          thread_id: 'thread',
          run_list: [{ run_id, state: 3, entry_list: [{ artifact: { content } }] }],
        },
      })
    }
    if (endpoint === 'run_credit_list')
      return result({
        items: state.ledger
          ? [{ threadId: 'thread', runId: 'run_1', deducted: state.credit, status: 'deducted', userId: key }]
          : [],
        hasMore: false,
      })
    assert.fail('unexpected request')
  })
  function client(id) {
    return async (path, body, status = 200) => {
      const response = await local('http://127.0.0.1:' + server.address().port + '/' + id + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      })
      const text = await response.text()
      assert.ok(!text.includes(key), '凭据泄露')
      assert.equal(response.status, status, path + ' ' + text.slice(0, 150))
      return JSON.parse(text)
    }
  }
  return { state, admin: client(owner), member: client(second), studios }
}

async function until(fn) {
  for (let i = 0; i < 400; i++) {
    const result = await fn()
    if (result) return result
    await wait(15)
  }
  assert.fail('等待任务超时')
}

test('模拟团队端到端：查询空间及余额、零积分阻止上传、双图提交、回填与延迟对账', async (t) => {
  const { admin, member, state } = await fixture(t)
  const draft = { profileId: 'new', key }
  await member('xyq/spaces', draft, 403)
  await member('xyq/balance', { ...draft, teamId }, 403)
  await member('xyq/balance', undefined, 409)
  assert.equal(state.requests.length, 0)
  assert.deepEqual(
    (await admin('xyq/spaces', draft)).spaces.map((s) => s.id),
    ['0', teamId],
  )
  assert.equal((await admin('xyq/balance', { ...draft, teamId })).balance, 160)
  const list = await admin('settings/profiles/save', profile)
  const { id } = list.items.at(-1)
  assert.equal((await admin('xyq/spaces', { profileId: id, revision: list.revision })).spaces[1].id, teamId)
  const old = await member('state')
  const shotBalance = await member('xyq/balance?profileId=' + id)
  assert.equal(shotBalance.profileId, id)
  assert.equal(shotBalance.revision, old.connection.revision)
  assert.equal(shotBalance.balance, 160)
  assert.equal((await member('state')).connection.id, old.connection.id)
  await member('xyq/balance?profileId=' + id + '&teamId=0', undefined, 409)
  const { connection } = await member('video-choice', { id, revision: old.connection.revision })
  const { graph } = old
  const nodeId = graph.nodes.find((n) => n.data.kind === 'generate').id
  const submit = (id) =>
    member('jobs', { id, projectId: graph.id, nodeId, connection, revision: graph.revision })
  const jobs = async () => (await member('jobs?project=' + graph.id)).runs
  const reading = await member('xyq/balance')
  assert.equal(reading.profileId, id)
  assert.equal(reading.revision, connection.revision)
  assert.equal(reading.teamId, teamId)
  assert.equal(reading.balance, 160)
  assert.equal((await member('health')).ok, true)
  assert.equal(state.submissions, 0)
  for (const value of ['0', undefined]) {
    state.balance = value
    const localId = randomUUID()
    await submit(localId)
    const rejected = await until(async () =>
      (await jobs()).find((r) => r.id === localId && r.status === 'failed'),
    )
    assert.match(describeRun(rejected).title, /积分/)
    assert.equal(state.uploads, 0)
    assert.equal(state.submissions, 0)
  }
  state.balance = '500'
  await submit('first')
  const run = await until(async () =>
    (await jobs()).find((r) => r.id === 'first' && r.status === 'completed'),
  )
  assert.ok(run.assetId)
  assert.ok(!run.credits)
  assert.equal(run.teamId, teamId)
  assert.equal(state.uploads, 2)
  await member('xyq/receipt', { id: 'first' }, 409)
  await admin('xyq/receipt', { id: 'first' }, 404)
  state.ledger = true
  assert.equal((await member('xyq/receipt', { id: 'first', teamId: '0', runId: 'wrong' })).deducted, 60)
  assert.equal((await jobs())[0].credits.deducted, 60)
  assert.ok(
    state.requests.every(
      (r) =>
        r.auth === 'Bearer ' + key && (r.endpoint === 'get_lite_team_list' ? !r.scope : r.scope === teamId),
    ),
  )
  assert.equal(state.submissions, 1)
  await admin('settings/profiles/save', { ...profile, id, key: randomUUID() })
  await member('xyq/receipt', { id: 'first' }, 409)
  assert.equal(state.submissions, 1)
})

test('队列每镜重新检查余额，自动对账，已确认任务不重发，原空间被替换后禁止恢复', async (t) => {
  const root = rootFor(t)
  const store = createStore(root)
  const settings = createSettings(root, {})
  const { id } = settings.saveProfile(profile).items.at(-1)
  const { config } = settings.forWorkspace(id, true)
  const g = store.projects.rows[0]
  const shot = g.nodes.find((n) => n.data.kind === 'generate')
  const items = planQueue(g, [shot.id], store.allAssets(), [], 'xyq')
  let attempts = 0
  t.mock.method(globalThis, 'fetch', async (url) => {
    const reply = (data) => Response.json({ ret: '0', data })
    if (url.endsWith('/get_credit_balance')) return reply({ total_remain_amount: attempts ? '0' : '45' })
    if (url.endsWith('/upload_file')) return reply({ pippit_asset_id: 'ref' })
    if (url.includes('/submit_run?')) {
      attempts++
      return reply({ run: { thread_id: 'abc', run_id: 'render' } })
    }
    if (url.endsWith('/get_thread')) {
      const content = [
        {
          sub_type: 'biz/x_data_video',
          data: { video: { download_url: 'https://v3-lv.vlabvod.com/first.mp4' } },
        },
      ]
      return reply({
        thread: {
          thread_id: 'abc',
          run_list: [{ run_id: 'render', state: 3, entry_list: [{ artifact: { content } }] }],
        },
      })
    }
    if (url.endsWith('/run_credit_list'))
      return reply({ items: [{ threadId: 'abc', runId: 'render', status: 'deducted', deducted: 45 }] })
    if (url.endsWith('/first.mp4')) return new Response(readFileSync('public/samples/motion.mp4'))
    assert.fail('unknown request')
  })
  const engine = createH3(store, config)
  const q = createQueue(store, engine)
  const request = {
    id: 'batch',
    projectId: g.id,
    revision: g.revision,
    connection: config.connection,
    model,
    endpoint: base,
    items,
    variants: { seeds: [1, 2], parallel: 1 },
  }
  assert.throws(() => q.start({ ...request, connection: { ...config.connection, teamId: '0' } }), {
    status: 409,
  })
  q.start(request)
  await until(() => q.current().status === 'paused' && store.jobs.rows[0].credits)
  assert.deepEqual(
    q.current().items.map((i) => i.status),
    ['completed', 'failed'],
  )
  assert.equal(store.jobs.rows[0].credits.deducted, 45)
  assert.equal(attempts, 1)
  engine.close()
  settings.saveProfile({ ...profile, id, teamId: '0' })
  const changed = settings.forWorkspace(id, true).config
  const replacement = createH3(store, changed)
  const next = createQueue(store, replacement)
  next.control({ id: 'batch', action: 'retry', nodeId: shot.id, seed: 2 })
  assert.equal(next.current().status, 'paused')
  assert.match(next.current().error, /变更/)
  assert.equal(attempts, 1)
  replacement.close()
})

test('混合协议队列使用独立请求格式、空间与密钥，并核对小云雀费用', async (t) => {
  const { member, admin, state } = await fixture(t)
  state.ledger = true
  const list = await admin('settings/profiles/save', profile)
  const { id } = list.items.at(-1)
  const { graph, connection, videoChoices, assets } = await member('state')
  const xyq = videoChoices.items.find((item) => item.id === id)
  const shot = graph.nodes.find((n) => n.data.kind === 'generate')
  shot.data.videoProfileId = id
  graph.nodes.push(...generator('local-shot', 'local-out', 1050, 0, 'local'))
  graph.edges.push(
    edge(graph.nodes.find((n) => n.data.kind === 'image').id, 'local-shot'),
    edge('local-shot', 'local-out'),
  )
  const { revision } = await member('projects', { graph, revision: graph.revision })
  const pick = (nodeId) => (nodeId === shot.id ? xyq : connection)
  const items = planQueue(graph, [shot.id, 'local-shot'], assets, [], 'h3', undefined, pick).map(
    ({ nodeId, expected }) => ({ nodeId, expected, connection: pick(nodeId) }),
  )
  const batch = {
    id: 'mixed',
    projectId: graph.id,
    revision,
    connection,
    model: connection.model,
    endpoint: connection.base,
    items,
  }
  const wrong = structuredClone(batch)
  wrong.items[0].connection.teamId = '0'
  await member('queue', wrong, 409)
  assert.equal(state.submissions, 0)
  const started = await member('queue', batch)
  assert.equal(started.items[0].connection.teamId, teamId)
  assert.ok(!('billingId' in started.items[0]))
  const jobs = await until(async () => {
    const progress = await member('state')
    return (
      progress.queue.status === 'completed' &&
      progress.runs.some((job) => job.credits?.settled) &&
      progress.runs
    )
  })
  const billed = jobs.find((job) => job.protocol === 'xyq')
  assert.equal(billed.credits.deducted, 60)
  assert.equal(billed.profileId, id)
  assert.equal(jobs.find((job) => job.protocol === 'h3').profileId, connection.id)
  assert.equal(state.h3, 'image/png')
  assert.equal(state.submissions, 1)
  const localEndpoints = ['health', 'models', 'videos', 'h3_mock', 'content']
  for (const { endpoint, scope, auth } of state.requests) {
    if (localEndpoints.includes(endpoint)) {
      assert.equal(auth, undefined)
      assert.equal(scope, undefined)
    } else {
      assert.equal(auth, 'Bearer ' + key)
      assert.equal(scope, teamId)
    }
  }
})

test('普通成员个人账号发现模型、固定扣费空间、生成回填和对账，管理员无权复用', async (t) => {
  const { admin, member, state } = await fixture(t)
  const account = {
    provider: 'xyq',
    teamId,
    key,
    name: '我的创作组',
    revision: (await member('video-accounts')).revision,
  }
  const spaces = await member('video-accounts/spaces', { key })
  assert.deepEqual(
    spaces.items.map((s) => s.id),
    ['0', teamId],
  )
  const saved = await member('video-accounts/save', account)
  const [own] = saved.items
  const [{ id }] = own.models
  assert.equal(own.source, 'account')
  assert.equal(own.balance, 160)
  assert.equal(own.teamName, '创作团队')
  assert.equal(state.submissions, 0)
  assert.equal(state.uploads, 0)
  const scene = await member('state')
  const { connection } = await member('video-choice', { id, revision: scene.connection.revision })
  assert.equal(connection.accountId, own.id)
  assert.equal((await member('xyq/balance')).balance, 160)
  await admin('xyq/balance?profileId=' + id, undefined, 409)
  const graph = scene.graph
  const nodeId = graph.nodes.find((n) => n.data.kind === 'generate').id
  const body = { id: randomUUID(), projectId: graph.id, revision: graph.revision, nodeId, connection }
  await member('jobs', { ...body, connection: { ...connection, teamId: '0' } }, 409)
  assert.equal(state.submissions, 0)
  const started = await member('jobs', body)
  assert.equal(started.personal, true)
  const complete = await until(async () => {
    const data = await member('state')
    const run = data.runs.find((r) => r.id === body.id)
    return run?.status === 'completed' && data.assets.find((a) => a.id === run.assetId)
  })
  assert.equal(complete.name, 'render-' + body.id + '.mp4')
  assert.equal(state.submissions, 1)
  assert.equal(state.uploads, 2)
  state.ledger = true
  assert.equal((await member('xyq/receipt', { id: body.id })).deducted, 60)
  await admin('xyq/receipt', { id: body.id }, 404)
  assert.deepEqual((await admin('video-accounts')).items, [])
  assert.ok(state.requests.every((r) => r.auth === 'Bearer ' + key))
  assert.equal(state.requests.find((r) => r.endpoint === 'submit_run').scope, teamId)
})
