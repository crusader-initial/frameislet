import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { accountConfig, discoverVideos, videoSpaces } from '../server/videoDiscovery.mjs'
import { accountProviders } from '../shared/videoAccounts.mjs'
import { providerFor, providerIds } from '../shared/providers.mjs'

const key = randomUUID()
const workspace = 'ws-test'
const region = 'cn-beijing'
const teamId = '9007199254740993'
const xyq = { provider: 'xyq', key, teamId }
const happywan = { provider: 'happywan', key, region, workspace }
const seedance = { provider: 'seedance', key }
const siliconflow = { provider: 'siliconflow', key }
const models = (id) => accountProviders.find((item) => item.id === id).models
const ok = (data) => Response.json({ ret: '0', data })
const safeFailure = (err) => err.status === 400 && !err.message.includes(key)
function mock(t, respond) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options })
    return respond(calls.length)
  })
  return calls
}
function checkRequests(calls, method = 'GET') {
  for (const { url, options } of calls) {
    assert.equal(url.includes(key), false)
    assert.equal(options.method, method)
    assert.equal(options.headers.Authorization, 'Bearer ' + key)
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.ok(options.signal instanceof AbortSignal)
    if (method === 'GET') assert.equal(options.body, undefined)
  }
}

test('账号目录完整覆盖内置视频协议，每个模型、模式唯一，开户入口使用 HTTPS', () => {
  const found = []
  for (const { models: entries, keyUrl, id, name, english } of accountProviders) {
    assert.match(keyUrl, /^https:\/\//)
    assert.ok(name && english && entries.length)
    assert.equal(new Set(entries.map((item) => item.name)).size, entries.length)
    for (const entry of entries) {
      assert.ok(entry.english && entry.name)
      assert.equal(providerFor(entry.protocol).family || entry.protocol, id)
      found.push(entry.protocol + ':' + entry.model)
    }
  }
  const expected = providerIds.flatMap((p) => providerFor(p).models.map((model) => p + ':' + model))
  assert.deepEqual(found.sort(), expected.sort())
  assert.equal(accountProviders.length, 7)
})

test('发现前拒绝密钥、服务、空间、地域及地址异常，不把用户输入当目标地址', async (t) => {
  const calls = mock(t, () => {
    throw Error('no network')
  })
  for (const input of [
    null,
    [],
    {},
    { provider: 'constructor', key },
    { provider: 'h3', key },
    { ...xyq, teamId: 0 },
    { ...xyq, teamId: '01' },
    { ...xyq, teamId: '9223372036854775808' },
    { ...happywan, workspace: 'ws-attacker.example.org' },
    { ...happywan, region: 'cn-shanghai' },
    { ...happywan, workspace: 'ws-' + key, key: key.toUpperCase() },
    { ...seedance, base: 'https://example.org' },
    { ...seedance, region },
    { ...seedance, teamId: '0' },
  ])
    await assert.rejects(discoverVideos(input), safeFailure)
  for (const invalid of [
    '',
    null,
    'a b',
    'Bearer x',
    '\n',
    '***',
    '[redacted]',
    'xxxxxx',
    'sk-...',
    'k'.repeat(4097),
  ]) {
    assert.throws(() => accountConfig({ provider: 'ltx', key: invalid }), safeFailure)
    await assert.rejects(videoSpaces({ key: invalid }), safeFailure)
  }
  assert.equal(calls.length, 0)
  assert.deepEqual(accountConfig({ ...seedance, model: 'ignored', url: 'https://example.org' }), {
    ...seedance,
    base: 'https://ark.cn-beijing.volces.com',
  })
})

test('海螺和 LTX 返回内置目录，不声称已鉴权，LTX 同 ID 的两种模式分别保留', async (t) => {
  const calls = mock(t, () => {
    throw Error('no network')
  })
  for (const provider of ['ltx', 'hailuo']) {
    const result = await discoverVideos({ provider, key })
    assert.deepEqual(result, { source: 'catalog', models: models(provider) })
    assert.equal(result.models.length, 2)
  }
  assert.equal(models('ltx')[0].model, models('ltx')[1].model)
  assert.notEqual(models('ltx')[0].protocol, models('ltx')[1].protocol)
  assert.equal(calls.length, 0)
})

test('小云雀从真实空间列表确认成员身份，精确绑定团队并仅接受视频模型，零积分保留', async (t) => {
  const teams = () => ok({ team_info_list: [{ team_id: teamId, team_name: '视频组' }] })
  const selected = models('xyq')[1]
  const list = () =>
    ok({
      scene: 'web_turbo_video_generator',
      config: {
        models: [
          { kind: 'video', key: selected.model },
          { kind: 'image', key: models('xyq')[0].model },
          { kind: 'video', key },
          { kind: 'video', key: selected.model },
        ],
      },
    })
  const answers = [
    teams,
    teams,
    list,
    () => ok({ total_remain_amount: '0' }),
    teams,
    list,
    () => ok({ total_remain_amount: 123 }),
  ]
  const calls = mock(t, () => answers.shift()())
  assert.deepEqual(await videoSpaces({ key }), {
    items: [
      { id: '0', name: '个人空间' },
      { id: teamId, name: '视频组' },
    ],
  })
  assert.deepEqual(await discoverVideos({ ...xyq, teamName: '伪造' }), {
    source: 'account',
    teamName: '视频组',
    balance: 0,
    models: [selected],
  })
  assert.deepEqual(await discoverVideos({ ...xyq, teamId: '0' }), {
    source: 'account',
    teamName: '个人空间',
    balance: 123,
    models: [selected],
  })
  checkRequests(calls, 'POST')
  assert.deepEqual(
    calls.map(({ options }) => options.headers['X-Team-Id']),
    [undefined, undefined, teamId, teamId, undefined, undefined, undefined],
  )
  assert.ok(
    calls.every(({ url }) =>
      /^https:\/\/xyq\.jianying\.com\/api\/biz\/v1\/skill\/(get_lite_team_list|get_available_model_list|get_credit_balance)$/.test(
        url,
      ),
    ),
  )
})

test('未加入的空间、空目录和无效积分结果均阻止保存，屏蔽远端错误及回显的密钥', async (t) => {
  const teams = () => ok({ team_info_list: [{ team_id: teamId, team_name: key }] })
  const list = (models) => ok({ scene: 'web_turbo_video_generator', config: { models } })
  const answers = [
    teams,
    teams,
    () => list([]),
    teams,
    () => list([{ kind: 'video', key: models('xyq')[0].model }]),
    () => ok({ total_remain_amount: '1.1' }),
    () => Response.json({ ret: 1, errmsg: key }),
  ]
  const calls = mock(t, () => answers.shift()())
  await assert.rejects(discoverVideos({ ...xyq, teamId: '999' }), safeFailure)
  assert.equal(calls.length, 1)
  await assert.rejects(discoverVideos(xyq), safeFailure)
  assert.equal(calls.length, 3)
  await assert.rejects(discoverVideos(xyq), safeFailure)
  await assert.rejects(videoSpaces({ key }), safeFailure)
  assert.equal(calls.length, 7)
})

test('方舟、硅基和 WaveSpeed 只读取官方模型列表，按已适配 ID 过滤、去重和标记来源', async (t) => {
  const ark = models('seedance')
  const wave = models('wavespeed')
  const responses = [
    {
      data: [
        { id: ark[2].model, status: 'Published' },
        { id: ark[0].model, status: 'Retiring' },
        { id: ark[1].model, status: 'Offline' },
        { id: key },
      ],
    },
    { data: [{ id: 'unknown' }, { id: 'MiniMaxAI/MiniMax-H3' }] },
    {
      code: 200,
      data: [
        ...wave.map(({ model }) => ({ model_id: model, name: key, api_path: 'https://example.org' })),
        { model_id: wave[0].model },
      ],
    },
  ]
  const calls = mock(t, () => Response.json(responses.shift()))
  for (const [config, expected] of [
    [seedance, [ark[0], ark[2]]],
    [siliconflow, models('siliconflow')],
    [{ provider: 'wavespeed', key }, wave],
  ])
    assert.deepEqual(await discoverVideos(config), { source: 'account', models: expected })
  checkRequests(calls)
  assert.deepEqual(
    calls.map(({ url }) => url),
    [
      'https://ark.cn-beijing.volces.com/api/v3/models',
      'https://api.siliconflow.cn/v1/models?type=video',
      'https://api.wavespeed.ai/api/v3/models',
    ],
  )
})

test('百炼按空间和地域派生地址、分页去重，Prime US 限美东，查询不改变生成地址', async (t) => {
  const entries = models('happywan')
  const rows = entries.map(({ model }) => ({ model }))
  const responses = [
    { total: 3, page_no: 1, models: rows.slice(0, 1) },
    { total: 3, page_no: 2, models: rows.slice(1) },
    { total: 3, models: rows },
  ]
  const calls = mock(t, () => Response.json({ output: responses.shift() }))
  assert.deepEqual(await discoverVideos(happywan), { source: 'account', models: entries.slice(0, 2) })
  const us = accountConfig({ ...happywan, region: 'us-east-1' })
  assert.deepEqual(await discoverVideos(us), { source: 'account', models: entries })
  assert.equal(us.base, 'https://ws-test.us-east-1.maas.aliyuncs.com')
  checkRequests(calls)
  assert.deepEqual(
    calls.map(({ url }) => url),
    [
      'https://ws-test.cn-beijing.maas.aliyuncs.com/api/v1/models?name=HappyWan&page_no=1&page_size=20',
      'https://ws-test.cn-beijing.maas.aliyuncs.com/api/v1/models?name=HappyWan&page_no=2&page_size=20',
      'https://dashscope-us.aliyuncs.com/api/v1/models?name=HappyWan&page_no=1&page_size=20',
    ],
  )
})

test('实时查询失败不回退目录、不泄漏响应内容，限制响应大小和异常翻页', async (t) => {
  const responses = [
    () => new Response(key, { status: 403 }),
    () => new Response(key, { status: 302, headers: { location: 'https://example.org' } }),
    () => new Response(key, { status: 429 }),
    () => {
      throw Error(key)
    },
    () => new Response(key),
    () => new Response(key, { headers: { 'content-length': 2 ** 28 } }),
    () => new Response(new Uint8Array(4 * 1024 ** 2 + 1)),
    () => Response.json({ data: [{ id: key }] }),
    () => Response.json({ data: [], error: key }),
    () => Response.json({ output: { models: [], total: 1 } }),
  ]
  const calls = mock(t, () => responses.shift()())
  const count = responses.length
  for (let i = 0; i < count; i++)
    await assert.rejects(discoverVideos(i === count - 1 ? happywan : seedance), safeFailure)
  assert.equal(calls.length, count)
  checkRequests(calls)
})
