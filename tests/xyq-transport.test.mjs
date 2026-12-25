import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { test } from 'node:test'
import { createClient } from '../server/h3.mjs'
import { videoAdapter } from '../server/adapters.mjs'
import { decodeXyqId, encodeXyqId, listXyqSpaces, xyqBalance, xyqPost } from '../server/xyq.mjs'
import { defaults, samples } from '../shared/graph.mjs'
import { providerFor } from '../shared/providers.mjs'

const { base, model } = providerFor('xyq')
const config = { base, model, key: randomUUID(), protocol: 'xyq', teamId: '9043210987654321000' }
const endpoint = base + '/api/biz/v1/skill/'
const media = 'https://v3-lv.vlabvod.com/object.mp4'
const run = { thread_id: 'thread_1', run_id: 'run_2' }
const job = '/jobs/' + encodeXyqId(run.thread_id, run.run_id)
const mp4 = Buffer.from('0000ftypmp42')
const ok = (data) => Response.json({ ret: '0', data })
const pathFor = () => new URL('../package.json', import.meta.url)
function prepare(files = [], patch = {}) {
  const input = {
    ...defaults,
    prompt: '一张纸随风飘落',
    seed: 0,
    files: files.map(({ id }) => ({ id })),
    ...patch,
  }
  return videoAdapter('xyq').prepare({ input, model, files, pathFor })
}
function queryResult(state, url = media, patch = {}) {
  const content = [
    { sub_type: 'biz/x_data_image', data: { image: { url: 'https://example.org/image.png' } } },
    { sub_type: 'biz/x_data_video', data: JSON.stringify({ video: { download_url: url } }) },
  ]
  const target = { run_id: run.run_id, state, entry_list: [{ artifact: { content } }], ...patch }
  const thread = { thread_id: run.thread_id, run_list: [{ run_id: 'other', state: 4 }, target] }
  return { thread }
}
function mockFetch(t, response) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    return response(url, init, calls.length)
  })
  return calls
}

test('小云雀按字符串精确保留大团队 ID，跨页去重，个人空间不带团队头', async (t) => {
  const calls = mockFetch(t, (url, init) => {
    if (url === endpoint + 'get_lite_team_list') {
      const first = JSON.parse(init.body).cursor === '0'
      return ok({
        team_info_list: [
          { team_id: '123', team_name: '创作组' },
          ...(!first ? [{ team_id: config.teamId, team_name: config.key }] : []),
        ],
        has_more: first,
        next_cursor: 'page2',
      })
    }
    return ok({ total_remain_amount: '0' })
  })
  assert.deepEqual(await listXyqSpaces(config), [
    { id: '0', name: '个人空间' },
    { id: '123', name: '创作组' },
    { id: config.teamId, name: '团队空间' },
  ])
  assert.deepEqual(
    calls.map(({ init }) => JSON.parse(init.body)),
    [
      { count: 100, cursor: '0' },
      { count: 100, cursor: 'page2' },
    ],
  )
  assert.equal(await xyqBalance({ ...config, teamId: '0' }), 0)
  assert.equal(await xyqBalance(config), 0)
  assert.deepEqual(
    calls.map(({ init }) => init.headers['X-Team-Id']),
    [undefined, undefined, undefined, config.teamId],
  )
  for (const teamId of [undefined, null, 0, '', '00', '-1', '9223372036854775808']) {
    await assert.rejects(xyqBalance({ ...config, teamId }), /空间/)
  }
  await assert.rejects(xyqPost(config, 'https://example.org/', {}), /格式/)
  assert.equal(calls.length, 4)
})

test('小云雀拒绝异常分页和无效余额，鉴权与网络错误不暴露原报文', async (t) => {
  const inputs = [
    ok({ team_info_list: [], has_more: true, next_cursor: '0' }),
    ...[undefined, null, '', false, '1.2', '5e2', '9007199254740992'].map((value) =>
      ok({ total_remain_amount: value }),
    ),
    new Response(config.key, { status: 401 }),
    new Response(config.key),
    Response.json({ ret: '1', errmsg: config.key }),
  ]
  mockFetch(t, () => {
    if (!inputs.length) throw Error(config.key)
    return inputs.shift()
  })
  await assert.rejects(listXyqSpaces(config), /翻页/)
  for (let i = 0; i < 11; i++)
    await assert.rejects(xyqBalance(config), (e) => !!e.message && !e.message.includes(config.key))
  assert.equal(inputs.length, 0)
})

test('小云雀模型检查仅返回支持的视频，缓存按连接隔离，不触发生成', async (t) => {
  const calls = mockFetch(t, () =>
    ok({
      scene: 'web_turbo_video_generator',
      config: {
        models: [
          { kind: 'video', key: model },
          { kind: 'video', key: config.key },
          { kind: 'image', key: 'Seedance_2.5' },
        ],
      },
    }),
  )
  const client = createClient(config)
  assert.deepEqual((await client.health()).models, [model])
  assert.equal((await client.health()).ok, true)
  assert.equal((await createClient({ ...config, model: 'Seedance_2.5' }).health()).ok, false)
  assert.equal((await createClient({ ...config, base: base + '/gateway' }).health()).ok, false)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url, endpoint + 'get_available_model_list')
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    scene: 'web_turbo_video_generator',
    source_model_key: '',
  })
})

test('小云雀按同一空间上传本地参考、提交一次、跟踪指定任务并匿名下载成片，重启仅查询', async (t) => {
  const files = samples.map((file) => ({
    ...file,
    size: statSync(pathFor()).size,
    seedanceVideo: 'asset://external',
  }))
  const states = [1, 2, 7, 8, 3, 3]
  const calls = mockFetch(t, (url, init, index) => {
    if (url === media) return new Response(mp4)
    if (url === endpoint + 'upload_file') return ok({ pippit_asset_id: 'asset_' + index })
    if (url.startsWith(endpoint + 'submit_run?')) return ok({ run })
    if (url === endpoint + 'get_thread') return ok(queryResult(states.shift()))
    throw Error('unexpected request')
  })
  const client = createClient(config)
  const { id } = await client.request('/jobs', await prepare(files))
  assert.equal(job, '/jobs/' + id)
  assert.deepEqual(decodeXyqId(id), { threadId: run.thread_id, runId: run.run_id })
  for (const state of ['queued', 'in_progress', 'in_progress', 'in_progress', 'completed'])
    assert.deepEqual(await client.request(job), { status: state })
  assert.deepEqual(await client.request(job + '/content', {}, true), mp4)
  assert.deepEqual(await createClient(config).request(job + '/content', {}, true), mp4)
  assert.equal(calls.length, 13)
  for (const { url, init } of calls) {
    assert.equal(init.redirect, 'error')
    assert.equal(init.credentials, 'omit')
    assert.ok(init.signal instanceof AbortSignal)
    if (url === media) {
      assert.equal(init.method, 'GET')
      assert.equal(init.headers, undefined)
      continue
    }
    assert.equal(init.method, 'POST')
    assert.equal(init.headers.Authorization, 'Bearer ' + config.key)
    assert.equal(init.headers['X-Team-Id'], config.teamId)
    if (url === endpoint + 'get_thread') assert.deepEqual(JSON.parse(init.body), run)
  }
  for (const [i, file] of files.entries()) {
    const form = calls[i].init.body
    assert.deepEqual([...form.keys()], ['file'])
    assert.equal(form.get('file').type, file.mime)
    assert.equal(form.get('file').size, file.size)
    assert.notEqual(form.get('file').name, file.name)
  }
  const submit = calls[4]
  assert.equal(JSON.parse(new URL(submit.url).searchParams.get('babi_param')).tool_id, 'instant_video')
  assert.ok(!submit.init.body.includes('asset://'))
  const body = JSON.parse(submit.init.body)
  assert.equal(body.agent_name, 'pippit_video_part_agent')
  assert.equal(body.message, body.video_part_tool_param.prompt)
  assert.deepEqual(body.video_part_tool_param, {
    model,
    seed: 0,
    prompt: '一张纸随风飘落',
    duration_sec: 5,
    ratio: '16:9',
    resolution: '720p',
    images: [{ pippit_asset_id: 'asset_1' }, { pippit_asset_id: 'asset_2' }],
    videos: [{ pippit_asset_id: 'asset_3' }],
    audios: [{ pippit_asset_id: 'asset_4' }],
  })
})

test('上传前检查全部文件；上传失败和积分不足可安全停止，提交超时或可疑回执不自动重发', async (t) => {
  const client = createClient(config)
  const replies = [
    ok({}),
    Response.json({ ret: '1', errmsg: '积分不足' + config.key }),
    ok({ run: { ...run, run_id: config.key } }),
    Response.json({ ret: '5', errmsg: 'failure', data: { run } }),
    new Response(config.key, { status: 503 }),
  ]
  const calls = mockFetch(t, () => {
    if (!replies.length) throw Error(config.key)
    return replies.shift()
  })
  const file = { ...samples[0], size: statSync(pathFor()).size }
  await assert.rejects(prepare([file, samples[1]]), /本地素材/)
  await assert.rejects(client.request('/jobs', { method: 'POST', body: '{}' }), /重新确认/)
  assert.equal(calls.length, 0)
  await assert.rejects(
    client.request('/jobs', await prepare([file])),
    (e) => e.terminal && /未提交/.test(e.message),
  )
  const init = await prepare()
  await assert.rejects(
    client.request('/jobs', init),
    (e) => e.terminal && /积分不足/.test(e.message) && !e.message.includes(config.key),
  )
  for (let i = 0; i < 4; i++) {
    await assert.rejects(
      client.request('/jobs', init),
      (e) =>
        !e.terminal &&
        !e.message.includes(config.key) &&
        (i === 1 ? job === '/jobs/' + e.videoId : !e.videoId),
    )
  }
  assert.equal(calls.length, 6)
})

test('查询出错保留原任务，只有明确创作失败、取消或中断才终止', async (t) => {
  const client = createClient(config)
  const replies = [
    Response.json({ ret: '5', errmsg: '获取会话信息失败' }),
    ok(queryResult(4, media, { run_id: 'some_other_run' })),
    ok(queryResult(6)),
    Response.json({ ret: '5', errmsg: '创作失败', data: queryResult(2) }),
    Response.json({ ret: '5', errmsg: '创作失败：' + config.key }),
    ...[4, 5, 9].map((state) => ok(queryResult(state, media, { error_message: config.key }))),
  ]
  const calls = mockFetch(t, () => replies.shift())
  for (const bad of ['thread', '5_short', '2_ab_', '../bad'])
    await assert.rejects(client.request('/jobs/' + bad), /编号/)
  assert.equal(calls.length, 0)
  for (let i = 0; i < 3; i++)
    await assert.rejects(client.request(job), (e) => !e.terminal && !e.reportedFailure)
  assert.deepEqual(await client.request(job), { status: 'in_progress' })
  for (let i = 0; i < 4; i++)
    await assert.rejects(
      client.request(job),
      (e) => e.terminal && e.reportedFailure && !e.message.includes(config.key),
    )
})

test('个人空间文生视频只发一次，超时前止步，有失败状态和远端编号时保留编号', async (t) => {
  const client = createClient({ ...config, teamId: '0' })
  const init = await prepare()
  const calls = mockFetch(t, () =>
    Response.json({ ret: '1', data: { run }, errmsg: config.key }, { status: 429 }),
  )
  await assert.rejects(client.request('/jobs', init, false, 0), (e) => e.terminal && /未提交/.test(e.message))
  assert.equal(calls.length, 0)
  await assert.rejects(
    client.request('/jobs', init),
    (e) =>
      !e.terminal && e.httpStatus === 429 && job === '/jobs/' + e.videoId && !e.message.includes(config.key),
  )
  assert.equal(calls.length, 1)
  const { headers, body } = calls[0].init
  assert.equal(headers['X-Team-Id'], undefined)
  const params = JSON.parse(body).video_part_tool_param
  assert.equal(params.model, model)
  for (const group of ['images', 'audios', 'videos']) assert.ok(!(group in params))
})

test('拒绝外部地址、混淆域名、凭据与无效媒体，不泄露下载地址', async (t) => {
  const client = createClient(config)
  const unsafe = [
    'http://v3-lv.vlabvod.com/file',
    'https://v3-lv.vlabvod.com.example.org/file',
    'https://localhost/video.mp4',
    media + '?id=' + config.key,
    media.replace('https://', 'https://' + 'user@'),
    media.replace('.com/', '.com:9000/'),
  ]
  const urls = [...unsafe, media, media]
  const calls = mockFetch(t, (url) =>
    url === media
      ? urls.length
        ? new Response('html')
        : new Response('', { headers: { 'Content-Length': String(512 * 1024 ** 2 + 1) } })
      : ok(queryResult(3, urls.shift())),
  )
  for (const url of unsafe)
    await assert.rejects(
      client.request(job + '/content', {}, true),
      (e) => e.terminal && !e.message.includes(url),
    )
  assert.equal(calls.length, unsafe.length)
  await assert.rejects(client.request(job + '/content', {}, true), /MP4/)
  await assert.rejects(client.request(job + '/content', {}, true), /512 MiB/)
})

test('上传期间撤回账号权限会阻止付费提交', async (t) => {
  const file = { ...samples[0], size: statSync(pathFor()).size }
  const init = await prepare([file])
  let enabled = true
  init.assertEnabled = () => {
    if (!enabled) throw Error('disabled')
  }
  const calls = mockFetch(t, () => {
    enabled = false
    return ok({ pippit_asset_id: 'upload' })
  })
  await assert.rejects(
    createClient(config).request('/jobs', init),
    (e) => e.terminal && /未提交生成/.test(e.message),
  )
  assert.deepEqual(
    calls.map(({ url }) => url),
    [endpoint + 'upload_file'],
  )
})
