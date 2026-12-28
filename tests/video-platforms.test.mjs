import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createSettings } from '../server/settings.mjs'
import { providerFor } from '../shared/providers.mjs'

const key = randomUUID()
const ltx = { provider: 'ltx', key, name: '渲染组' }
const teamId = '9012345678901234567'
const xyq = providerFor('xyq')

function studio(t, team = true) {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-platforms-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, '.h3-settings.json')
  const jobs = []
  const actor = randomUUID()
  const open = () =>
    createSettings(
      root,
      {
        FRAMEISLET_MODE: team ? 'team' : 'personal',
        FRAMEISLET_LTX_URL: '',
      },
      () => jobs,
    )
  const settings = open()
  const { platforms } = settings
  const revision = () => platforms.list().revision
  const save = (payload, guard) => platforms.save({ revision: revision(), ...payload }, actor, guard)
  const remove = (id) => platforms.remove({ revision: revision(), id }, actor)
  return { settings, platforms, actor, open, jobs, save, remove, file }
}

test('团队平台一次配置多个协议。密钥只存一份，公开视图不含密钥，恢复后沿用模型编号', async (t) => {
  const { settings, platforms, file, save, open, remove } = studio(t)
  const preview = await platforms.preview({ provider: 'ltx', key })
  assert.equal(preview.source, 'catalog')
  assert.equal(platforms.list().items.length, 0)
  const directory = await save(ltx)
  const [{ id, models, teamVisible }] = directory.items
  assert.equal(teamVisible, false)
  assert.equal(directory.activeId, 'default')
  assert.equal(directory.revision, settings.profiles().revision)
  assert.equal(models.length, 2)
  assert.notEqual(models[0].id, models[1].id)
  assert.equal(models[0].model, models[1].model)
  assert.notEqual(models[0].protocol, models[1].protocol)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(readFileSync(file, 'utf8').split(key).length, 2)
  const admin = settings.forWorkspace(models[0].id, true)
  assert.equal(admin.config.key, key)
  assert.equal(admin.view.connection.platformId, id)
  assert.equal(admin.view.connection.platformName, ltx.name)
  assert.equal(admin.view.connection.teamVisible, false)
  assert.ok(!JSON.stringify([directory, admin.view, admin.summary, settings.profiles()]).includes(key))
  for (const model of models) {
    assert.ok(settings.forWorkspace(model.id, false).view.videoChoices.unavailable)
    assert.throws(() => settings.activate({ id: model.id }), { status: 409 })
    assert.throws(() => settings.remove({ id: model.id }), { status: 409 })
    assert.throws(() => settings.saveProfile({ id: model.id, base: 'http://example.invalid' }), {
      status: 409,
    })
  }
  await save({ id, renameOnly: true, name: '全组共享', teamVisible: true })
  const first = models[0].id
  const again = open()
  assert.equal(again.forWorkspace(first, false).view.connection.platformName, '全组共享')
  assert.equal(again.forWorkspace(first, false).config.key, key)
  assert.deepEqual(again.platforms.list().items, platforms.list().items)
  settings.activate({ id: first })
  assert.equal(open().connection().id, first)
  assert.throws(() => settings.save({ base: 'http://example.invalid' }), { status: 409 })
  assert.throws(() => remove(id), { status: 409 })
  await assert.rejects(save({ id, renameOnly: true, teamVisible: false }), { status: 409 })
  const nextKey = randomUUID()
  await save({ id, key: nextKey })
  assert.equal(settings.config().key, nextKey)
  assert.equal(settings.forWorkspace(models[1].id, false).config.key, nextKey)
  assert.ok(!readFileSync(file, 'utf8').includes(key))
  settings.activate({ id: 'default' })
  remove(id)
  assert.equal(open().platforms.list().items.length, 0)
  assert.ok(settings.forWorkspace(first, true).view.videoChoices.unavailable)
})

test('将指定的旧连接升级为平台。原模型 ID、旧轮询配置和其他同平台连接不变', async (t) => {
  const { settings, save, open, platforms, remove } = studio(t, false)
  const { base, model } = providerFor('ltx-fast')
  const old = { protocol: 'ltx-fast', name: '旧连接', model, key, base, pollSeconds: 10 }
  const first = settings.saveProfile(old).activeId
  const secondKey = randomUUID()
  const second = settings
    .saveProfile({ ...old, name: '单独保留', key: secondKey, activate: false })
    .items.at(-1).id
  await assert.rejects(save({ adoptId: 'default' }))
  await assert.rejects(save({ adoptId: first, provider: 'xyq' }))
  assert.equal(platforms.list().items.length, 0)
  const [{ id, models }] = (await save({ adoptId: first })).items
  const oldModel = models.find((m) => m.protocol === 'ltx-fast')
  assert.equal(oldModel.id, first)
  assert.equal(open().config().key, key)
  assert.equal(open().config().interval, 10000)
  assert.equal(open().connection().id, first)
  assert.equal(open().config({ profileId: second }).key, secondKey)
  assert.equal(open().profiles().items.length, 4)
  assert.equal(settings.profiles().items.find((p) => p.id === first).platformId, id)
  await assert.rejects(save({ adoptId: first }))
  settings.activate({ id: models[0].id })
  assert.equal(settings.config().key, key)
  settings.activate({ id: second })
  remove(id)
  assert.equal(open().config().key, secondKey)
})

function mockSpaces(t) {
  const remote = { calls: 0, models: xyq.models.slice(0, 2) }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    remote.calls++
    assert.ok(url.startsWith(xyq.base + '/api/biz/v1/skill/'))
    assert.equal(init.redirect, 'error')
    const ok = (data) => Response.json({ ret: '0', data })
    if (url.endsWith('/get_lite_team_list'))
      return ok({
        team_info_list: [
          { team_id: teamId, team_name: '工作室' },
          { team_id: '5', team_name: '其他空间' },
        ],
      })
    if (url.endsWith('/get_credit_balance')) return ok({ total_remain_amount: '12' })
    if (url.endsWith('/get_available_model_list'))
      return ok({
        scene: 'web_turbo_video_generator',
        config: { models: remote.models.map((key) => ({ key, kind: 'video' })) },
      })
    assert.fail('仅允许查询小云雀账号信息')
  })
  return remote
}

test('小云雀限制个人积分与跨空间变更。人手修改、编辑冲突和损坏配置不会放宽授权', async (t) => {
  const { settings, platforms, save, open, file, actor } = studio(t)
  const remote = mockSpaces(t)
  const account = { name: '工作室', provider: 'xyq', key, teamId, teamVisible: true }
  await assert.rejects(save({ ...account, teamId: '0' }))
  await assert.rejects(save({ ...account, key: '*******' }))
  await assert.rejects(save({ ...account, name: key }))
  await assert.rejects(save({ ...account, base: 'https://example.org' }))
  await assert.rejects(save({ ...account, models: [] }))
  await assert.rejects(save({ ...account, revision: undefined }), { status: 409 })
  assert.equal(remote.calls, 0)
  const data = await save(account)
  const [{ id, models, balance }] = data.items
  assert.equal(balance, 12)
  const first = models[0].id
  const initial = settings.forWorkspace(first, false).config.billingId
  assert.ok(initial)
  const calls = remote.calls
  await save({ id, renameOnly: true, name: '新名称' })
  assert.equal(open().forWorkspace(first, false).config.billingId, initial)
  await assert.rejects(save({ id, teamId: '5', key }))
  await assert.rejects(save({ id, teamId: '5', confirmScopeChange: true }))
  await assert.rejects(save({ id, provider: 'seedance' }))
  await assert.rejects(save({ id, revision: data.revision }), { status: 409 })
  await assert.rejects(save({ id, renameOnly: true, key: 'x' }))
  assert.equal(remote.calls, calls)
  await save({ id, teamId: '5', key, confirmScopeChange: true })
  assert.equal(open().forWorkspace(first, false).config.teamId, '5')
  assert.notEqual(open().forWorkspace(first, false).config.billingId, initial)
  const pending = platforms.preview({ id }, actor)
  await save({ id, renameOnly: true, name: '再次修改' })
  await assert.rejects(pending, { status: 409 })
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  raw.platforms[0].models[0].id = raw.platforms[0].models[1].id
  writeFileSync(file, JSON.stringify(raw))
  assert.throws(open, /标识/)
})

test('平台权限变化保留失效编号，阻止未完成任务切换账号或移除，旧连接迁入缺少原模型会被阻止', async (t) => {
  const { settings, save, remove, open, jobs, platforms, actor } = studio(t)
  const remote = mockSpaces(t)
  const [first, second] = remote.models
  const entry = {
    name: '旧',
    protocol: 'xyq',
    base: xyq.base,
    key,
    teamId,
    model: second,
    teamVisible: true,
    activate: false,
  }
  const old = settings.saveProfile(entry, actor).items.at(-1).id
  const billingId = settings.forWorkspace(old, false).config.billingId
  remote.models = [first]
  await assert.rejects(save({ adoptId: old, teamVisible: true }), { status: 409 })
  assert.equal(settings.forWorkspace(old, false).config.billingId, billingId)
  remote.models = [first, second]
  const [{ id, models }] = (await save({ adoptId: old, teamVisible: true })).items
  assert.equal(models[1].id, old)
  assert.equal(settings.forWorkspace(old, false).config.billingId, billingId)
  remote.models = [first]
  jobs.push({ profileId: old, status: 'paused' })
  for (const status of ['queued', 'paused', 'uncertain', 'unconfirmed', 'download_failed']) {
    jobs[0].status = status
    await assert.rejects(save({ id, key: randomUUID() }), { status: 409 })
    await assert.rejects(save({ id }), { status: 409 })
    await assert.rejects(save({ id, teamVisible: false, renameOnly: true }), { status: 409 })
    assert.throws(() => remove(id), { status: 409 })
  }
  jobs[0].status = 'completed'
  settings.activate({ id: old })
  await assert.rejects(save({ id }), { status: 409 })
  settings.activate({ id: 'default' })
  await save({ id })
  assert.ok(open().forWorkspace(old, true).view.videoChoices.unavailable)
  assert.equal(platforms.list().items[0].models.length, 1)
  remote.models = [first, second]
  await save({ id })
  assert.deepEqual(open().platforms.list().items[0].models, models)
})

test('同步完成前复查权限和活动任务，竞争写入只接受最新修订版本', async (t) => {
  const { settings, save, platforms, jobs } = studio(t)
  const result = await Promise.allSettled([save(ltx), save({ ...ltx, name: '团队二' })])
  assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(result.find((r) => r.status === 'rejected').reason.status, 409)
  const before = platforms.list()
  const [{ id, models }] = before.items
  let enabled = true
  const pending = save({ id }, () => {
    if (!enabled) throw Error('管理员已离线')
  })
  enabled = false
  await assert.rejects(pending, /管理员已离线/)
  const update = save({ id, key: randomUUID() })
  jobs.push({ profileId: models[0].id, status: 'uncertain' })
  await assert.rejects(update, { status: 409 })
  assert.deepEqual(platforms.list(), before)
  const stale = save({ id })
  settings.saveProfile({ name: '本地服务', base: 'http://127.0.0.1:8080', activate: false })
  await assert.rejects(stale, { status: 409 })
  assert.deepEqual(platforms.list().items, before.items)
})

test('百炼切换地域必须重新输入密钥并确认，停用的美国区模型保留编号且不在北京生效', async (t) => {
  const { settings, save, open, platforms } = studio(t)
  const us = { workspace: 'ws-original', region: 'us-east-1', key }
  const cn = { workspace: 'ws-other', region: 'cn-beijing', key: randomUUID() }
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const usa = url.startsWith('https://dashscope-us.aliyuncs.com/api/v1/models?')
    requests.push({ url, authorization: init.headers.Authorization })
    const models = usa ? ['happywan', 'happywan-prime-us'] : ['happywan', 'happywan-prime']
    return Response.json({ output: { models: models.map((model) => ({ model })) } })
  })
  const legacy = settings.saveProfile({
    name: '百炼',
    model: 'happywan',
    protocol: 'happywan',
    base: 'https://ws-original.us-east-1.maas.aliyuncs.com',
    key,
    activate: false,
  }).items[1]
  const [{ id, models }] = (await save({ adoptId: legacy.id })).items
  assert.equal(models[0].id, legacy.id)
  const prime = models[1].id
  await assert.rejects(save({ id, ...cn }))
  await assert.rejects(save({ id, ...cn, key: '', confirmScopeChange: true }))
  await assert.rejects(platforms.preview({ id, region: cn.region }))
  assert.equal(requests.length, 1)
  await save({ id, ...cn, confirmScopeChange: true })
  assert.ok(requests[1].url.startsWith('https://ws-other.cn-beijing.maas.aliyuncs.com/api/v1/models?'))
  assert.equal(requests[1].authorization, 'Bearer ' + cn.key)
  const restarted = open()
  assert.ok(restarted.forWorkspace(prime, true).view.videoChoices.unavailable)
  assert.equal(restarted.forWorkspace(legacy.id, true).config.key, cn.key)
  const restored = await restarted.platforms.save({
    id,
    ...us,
    revision: restarted.platforms.list().revision,
    confirmScopeChange: true,
  })
  assert.deepEqual(restored.items[0].models, models)
  assert.equal(requests[2].authorization, 'Bearer ' + key)
})
