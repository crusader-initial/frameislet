import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createSettings } from '../server/settings.mjs'
import { providerFor } from '../shared/providers.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-voice-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const env = { H3_API_KEY: randomUUID() }
  const restart = () => createSettings(root, env)
  const settings = restart()
  function request(protocol) {
    const { name, base, model } = providerFor(protocol)
    return {
      protocol,
      name,
      base,
      model,
      id: 'new',
      addFamily: true,
      activate: false,
      key: randomUUID(),
      pollSeconds: 4,
      revision: settings.profiles().revision,
    }
  }
  return { settings, request, restart, env }
}

test('分平台批量添加，默认模型和工作区选择保持不变，团队只看得到已开放的连接', (t) => {
  const { settings, request, restart, env } = fixture(t)
  const wave = request('wavespeed-longcat-multi')
  const first = settings.saveProfile(wave)
  assert.equal(first.activeId, 'default')
  assert.deepEqual(
    first.items
      .slice(1)
      .map((p) => p.protocol)
      .sort(),
    [
      'wavespeed-infinitetalk',
      'wavespeed-infinitetalk-multi',
      'wavespeed-longcat',
      'wavespeed-longcat-multi',
    ],
  )
  const ltx = request('ltx-fast-audio')
  const list = settings.saveProfile({ ...ltx, teamVisible: true })
  const restarted = restart()
  assert.deepEqual(restarted.profiles().items, list.items)
  assert.equal(restarted.config().key, env.H3_API_KEY)
  assert.deepEqual(
    restarted
      .forWorkspace('', false)
      .view.videoChoices.items.map((p) => p.protocol)
      .sort(),
    ['h3', 'ltx-fast', 'ltx-fast-audio'],
  )
  for (const p of list.items.slice(1)) {
    const preset = providerFor(p.protocol)
    const { config, view, summary } = restarted.forWorkspace(p.id, true)
    assert.equal(view.connection.id, p.id)
    assert.equal(p.name, preset.name)
    assert.equal(p.base, preset.base)
    assert.equal(p.model, preset.model)
    assert.equal(new URL(preset.keyUrl).protocol, 'https:')
    assert.ok(p.external && p.hasKey)
    assert.equal(config.interval, 4000)
    assert.equal(config.key, preset.family === 'wavespeed' ? wave.key : ltx.key)
    const visible = JSON.stringify({ list, view, summary })
    for (const key of [wave.key, ltx.key, env.H3_API_KEY]) assert.ok(!visible.includes(key))
  }
})

test('单个保存仍然只添加一个模型，批量补齐时跳过已有协议，原名称、密钥和权限不变', (t) => {
  const { settings, request } = fixture(t)
  const single = request('wavespeed-infinitetalk')
  const { addFamily, ...original } = single
  const first = settings.saveProfile({ ...original, name: 'Studio', activate: true })
  assert.equal(first.items.length, 2)
  assert.throws(() => settings.saveProfile(request(single.protocol)), { status: 409 })
  const bulk = request('wavespeed-longcat')
  assert.throws(() => settings.saveProfile({ ...bulk, key: '' }), { status: 400 })
  for (const next of [bulk, request('ltx-fast')]) {
    const { protocol, base, model } = next
    assert.throws(() => settings.config({ profileId: first.activeId, protocol, base, model }), {
      status: 400,
    })
  }
  assert.throws(() => settings.config({ ...bulk, profileId: 'new', key: '********' }), { status: 400 })
  assert.deepEqual(settings.profiles(), first)
  const list = settings.saveProfile({ ...bulk, name: 'Studio 2', teamVisible: true })
  assert.equal(list.activeId, first.activeId)
  assert.equal(settings.config().key, single.key)
  assert.deepEqual(list.items[1], first.items[1])
  assert.equal(list.items.length, 5)
  assert.equal(list.items.find((p) => p.protocol === bulk.protocol).name, 'Studio 2')
  assert.ok(list.items.slice(2).every((p) => p.teamVisible))
  assert.throws(() => settings.saveProfile(request(bulk.protocol)), { status: 409 })
  assert.deepEqual(settings.profiles(), list)
})

test('批量添加拒绝复用密钥、伪造平台及版本或名称冲突，整批失败不写入任何连接', (t) => {
  const { settings, request, restart } = fixture(t)
  const input = request('wavespeed-longcat-multi')
  const prior = settings.profiles()
  for (const invalid of [
    { key: undefined },
    { key: '' },
    { key: '********' },
    { key: 'abc****xyz' },
    { key: 'abc...xyz' },
    { key: '••••' },
    { clearKey: true },
    { id: 'default' },
    { profileId: 'default' },
    { activate: true },
    { activate: undefined },
    { addFamily: 'true' },
    { revision: undefined },
    { revision: randomUUID() },
    { protocol: 'h3' },
    request('seedance'),
    { model: 'wrong' },
    { base: providerFor('ltx-fast').base },
    { name: input.key },
    { name: providerFor('wavespeed-infinitetalk').name.toUpperCase() },
    { teamVisible: 1 },
  ]) {
    assert.throws(
      () => settings.saveProfile({ ...input, ...invalid }),
      (e) => [400, 409].includes(e.status),
    )
    assert.deepEqual(settings.profiles(), prior)
  }
  assert.deepEqual(restart().profiles().items, prior.items)
})
