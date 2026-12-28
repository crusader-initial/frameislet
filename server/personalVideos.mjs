import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isPending, needsReview } from '../shared/generation.mjs'
import { accountProviders } from '../shared/videoAccounts.mjs'
import { validateProviderConfig } from '../shared/providers.mjs'
import { accountConfig, discoverVideos, videoSpaces } from './videoDiscovery.mjs'
import { fail } from './store.mjs'

const scope = ['provider', 'teamId', 'workspace', 'region']
const fields = ['id', 'revision', 'name', 'key', ...scope]
const saveFields = [...fields, 'confirmScopeChange']
const renameFields = ['id', 'revision', 'name', 'renameOnly']
const uuid = (id) => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
const controls = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/
function checkInput(input, allowed) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !allowed.includes(key))
  )
    fail('请仅填写个人视频账号所需的字段')
}
export function accountName(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 40 || controls.test(value))
    fail('请填写 1 到 40 个字符的账号名称')
  return value.trim()
}
export function protect(values, keys) {
  for (const text of values) {
    if (typeof text !== 'string') continue
    if (keys.some((k) => text === k || (k.length >= 8 && text.toLowerCase().includes(k.toLowerCase()))))
      fail('请勿把密钥填入账号名称或空间信息')
  }
}
export function credentials(input, current) {
  const options = {}
  let changed = false
  for (const field of scope) {
    const value = input[field] === undefined ? current?.[field] : input[field]
    if (current && value !== current[field]) {
      if (field === 'provider') fail('已有账号不能更换平台，请另行接入新平台')
      changed = true
    }
    if (value !== undefined) options[field] = value
  }
  // Never forward a stored credential to a different workspace or billing space.
  if (changed && !input.key) fail('更换空间或地域时请重新填写密钥')
  const key = input.key === undefined || input.key === '' ? current?.key : input.key
  return { config: accountConfig({ ...options, key }), changed }
}
export function sameModel(a, b) {
  // LTX Fast's image and audio protocols share the same model name.
  return a.protocol === b.protocol && a.model === b.model
}
const active = (item) => !item.inactive
export function discovered(config, result, stored = false) {
  const catalog = accountProviders.find((p) => p.id === config.provider)
  if (
    !catalog ||
    !['account', 'catalog'].includes(result.source) ||
    !Array.isArray(result.models) ||
    !result.models.length ||
    result.models.length > catalog.models.length
  )
    fail('没有可用的视频模型')
  const seen = new Set()
  const models = result.models.map((item) => {
    const entry = catalog.models.find((m) => sameModel(m, item))
    // A stored inactive ID may refer to a model limited to the previous region.
    // Always revalidate the live catalog before making any slot selectable.
    if (
      !entry ||
      seen.has(entry) ||
      (!(stored && item.inactive) && validateProviderConfig({ ...config, ...entry }))
    )
      fail('账号模型与服务不匹配')
    seen.add(entry)
    const { protocol, model, name, english } = entry
    return { protocol, model, name, english }
  })
  const value = { source: result.source, models }
  if (config.provider === 'xyq') {
    const { teamName, balance } = result
    if (typeof teamName !== 'string' || !teamName.trim() || teamName.length > 128 || controls.test(teamName))
      fail('小云雀空间名称无效')
    value.teamName = teamName
    if (balance !== undefined) {
      if (!Number.isSafeInteger(balance)) fail('小云雀积分余额无效')
      value.balance = balance
    }
  }
  return value
}

function receiver(account, item, revision) {
  const { teamId, teamName } = account
  return {
    id: item.id,
    revision,
    personal: true,
    external: true,
    accountId: account.id,
    accountName: account.name,
    source: account.source,
    name: account.name + ' · ' + item.name,
    base: account.base,
    protocol: item.protocol,
    model: item.model,
    ...(teamId && { teamId, teamName }),
  }
}

export function createPersonalVideos(root, { jobs = () => [], userId = 'personal' } = {}) {
  const file = join(root, '.frameislet-video-accounts.json')
  const initialRevision = randomUUID()
  function read() {
    try {
      return JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') return { version: 1, owner: userId, revision: initialRevision, items: [] }
      throw error
    }
  }
  function load() {
    const { version, owner, revision, items } = read()
    if (version !== 1 || owner !== userId || !uuid(revision) || !Array.isArray(items)) return
    const ids = new Set()
    function unique(id) {
      if (!uuid(id) || ids.has(id)) fail('账号或模型标识无效')
      ids.add(id)
      return id
    }
    const accounts = items.map((item) => {
      const { config } = credentials(item)
      const info = discovered(config, item, true)
      const name = accountName(item.name)
      protect([name, config.teamId, config.workspace, info.teamName], [config.key])
      if (!Number.isSafeInteger(item.updatedAt) || item.updatedAt <= 0) fail('账号更新时间无效')
      info.models = info.models.map((model, i) => ({
        ...model,
        id: unique(item.models[i].id),
        ...(item.models[i].inactive && { inactive: true }),
      }))
      if (!info.models.some(active)) fail('账号缺少可用模型')
      return {
        id: unique(item.id),
        name,
        ...config,
        ...info,
        updatedAt: item.updatedAt,
        ...(config.provider === 'xyq' && { billingId: unique(item.billingId) }),
      }
    })
    return { revision, items: accounts }
  }
  let state
  try {
    state = load()
  } catch {
    // A damaged file must not take all other workspaces offline. Do not
    // enable any of its destinations or overwrite it with a blank list.
  }
  function available() {
    if (!state) fail('无法读取个人视频账号，原文件已保留，请检查工作区存储', 503)
    return state
  }
  function check(revision) {
    if (revision !== available().revision) fail('个人视频账号已更新，请刷新后再操作', 409)
  }
  function list() {
    const { revision, items } = available()
    return {
      revision,
      items: items.map((item) => {
        const {
          id,
          name,
          provider,
          source,
          models,
          updatedAt,
          teamId,
          teamName,
          balance,
          workspace,
          region,
        } = item
        return {
          id,
          name,
          provider,
          source,
          updatedAt,
          models: models.filter(active).map((m) => ({ ...m })),
          ...(teamId && { teamId, teamName }),
          ...(balance !== undefined && { balance }),
          ...(workspace && { workspace, region }),
        }
      }),
    }
  }
  function connections(stamp = state?.revision) {
    return (
      state?.items.flatMap((item) => item.models.filter(active).map((m) => receiver(item, m, stamp))) || []
    )
  }
  function resolve(id, stamp = state?.revision) {
    for (const account of state?.items || []) {
      const item = account.models.find((m) => m.id === id && active(m))
      if (!item) continue
      const connection = receiver(account, item, stamp)
      const { base, protocol, model, teamId, teamName } = connection
      const target = { base, protocol, model, external: true, ...(teamId && { teamId, teamName }) }
      return {
        config: {
          ...target,
          key: account.key,
          interval: 5000,
          connection,
          ...(teamId && { billingId: account.billingId }),
        },
        summary: { ...target, pollSeconds: 5, hasKey: true },
      }
    }
  }
  function get(id) {
    const item = available().items.find((a) => a.id === id)
    if (!item) fail('找不到个人视频账号，请刷新后再试', 404)
    return item
  }
  function pending(current, retained = []) {
    if (!current) return
    const lost = new Set(
      current.models.filter((m) => !retained.some((r) => sameModel(m, r))).map((m) => m.id),
    )
    if (lost.size && jobs().some((job) => lost.has(job.profileId) && (isPending(job) || needsReview(job))))
      fail('此账号仍有未完成或待恢复的任务，请先处理生成记录，再更换密钥、切换空间或移除模型', 409)
  }
  function persist(items) {
    // No await between the last revision check, exclusive temporary write
    // and atomic rename. An empty list still invalidates older editors.
    const revision = randomUUID()
    const temp = file + '.' + randomUUID()
    let stored
    try {
      stored = read()
    } catch {
      fail('无法读取个人视频账号，原文件已保留', 503)
    }
    if (stored?.owner !== userId || stored.version !== 1) fail('个人视频账号所属工作区不匹配', 503)
    check(stored.revision)
    try {
      const data = { version: 1, owner: userId, revision, items }
      writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx', flush: true })
      renameSync(temp, file)
    } catch {
      fail('无法保存个人视频账号，请检查工作区存储', 503)
    } finally {
      rmSync(temp, { force: true })
    }
    state = { revision, items }
    return list()
  }
  async function inspect(input, saving, guard) {
    const rename = saving && input?.renameOnly === true
    checkInput(input, rename ? renameFields : saving ? saveFields : fields)
    guard?.()
    const revision = available().revision
    if (saving || input.revision !== undefined) check(input.revision)
    const current = input.id === undefined ? undefined : get(input.id)
    if (rename && (!current || input.name === undefined)) fail('请选择要修改的账号并填写新名称')
    const { config, changed } = credentials(input, current)
    if (saving && changed && input.confirmScopeChange !== true) fail('请先确认更换计费空间或地域，再保存账号')
    const name = saving ? accountName(input.name === undefined ? current?.name : input.name) : input.name
    const keys = [config.key, ...state.items.map((a) => a.key)]
    protect([name, config.teamId, config.workspace], keys)
    if (
      saving &&
      state.items.some((a) => a.id !== current?.id && a.name.toLowerCase() === name.toLowerCase())
    )
      fail('个人视频账号名称已存在，请换个名称', 409)
    // updatedAt records the last successful model sync, not a local label change.
    if (rename) return persist(state.items.map((a) => (a === current ? { ...a, name } : a)))
    const reuse = !changed && current?.key === config.key
    if (saving && !reuse) pending(current)
    const result = await discoverVideos(config)
    guard?.()
    check(revision)
    const info = discovered(config, result)
    protect([info.teamName], keys)
    if (!saving) return info
    pending(current, reuse ? info.models : [])
    const models = info.models.map((m) => ({
      ...m,
      id: current?.models.find((old) => sameModel(old, m))?.id || randomUUID(),
    }))
    // Keep the UUID reserved across a temporary loss of entitlement. These
    // slots must never resolve or show up as generation destinations.
    for (const old of current?.models || [])
      if (!models.some((m) => m.id === old.id)) models.push({ ...old, inactive: true })
    const item = {
      id: current?.id || randomUUID(),
      name,
      ...config,
      ...info,
      models,
      updatedAt: Date.now(),
      ...(config.provider === 'xyq' && { billingId: reuse ? current.billingId : randomUUID() }),
    }
    return persist(current ? state.items.map((a) => (a === current ? item : a)) : [...state.items, item])
  }
  function remove(input, guard) {
    checkInput(input, ['id', 'revision'])
    guard?.()
    check(input.revision)
    const current = get(input.id)
    pending(current)
    return persist(state.items.filter((a) => a !== current))
  }
  async function spaces(input, guard) {
    checkInput(input, ['key'])
    guard?.()
    const { items } = await videoSpaces({ key: input.key })
    guard?.()
    return { items: items.map(({ id, name }) => ({ id, name })) }
  }
  return {
    list,
    connections,
    resolve,
    preview: (input, guard) => inspect(input, false, guard),
    save: (input, guard) => inspect(input, true, guard),
    remove,
    spaces,
  }
}
