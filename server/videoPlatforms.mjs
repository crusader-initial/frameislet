import { randomUUID } from 'node:crypto'
import { isPending, needsReview } from '../shared/generation.mjs'
import { parseHappyBase, providerFor } from '../shared/providers.mjs'
import { accountName, credentials, discovered, protect, sameModel } from './personalVideos.mjs'
import { accountConfig, discoverVideos, videoSpaces } from './videoDiscovery.mjs'
import { fail } from './store.mjs'

const editing = ['id', 'revision', 'name', 'teamVisible']
const fields = [...editing, 'adoptId', 'provider', 'key', 'teamId', 'workspace', 'region']
const saveFields = [...fields, 'confirmScopeChange']
const active = (model) => !model.inactive
function checkInput(input, allowed) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some((k) => !allowed.includes(k))
  )
    fail('请仅填写视频平台账号所需的字段')
}
function requireScope(config, team) {
  if (team && config.teamId === '0') fail('个人积分请在「个人使用」中配置，团队账号请选择小云雀团队空间')
}

// Platform accounts and their model IDs live in the same atomic settings
// file as legacy profiles. Only materialize profiles in memory, so a secret
// has a single storage location and cannot drift across models on rotation.
export function readPlatforms(items = [], seen, team) {
  if (!Array.isArray(items)) fail('本地视频平台列表无效')
  function unique(id) {
    if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) || seen.has(id))
      fail('视频平台或模型标识无效')
    seen.add(id)
    return id
  }
  return items.map((item) => {
    const config = accountConfig(item)
    requireScope(config, team)
    const info = discovered(config, item, true)
    const name = accountName(item.name)
    protect([name, config.teamId, config.workspace, info.teamName], [config.key])
    const { updatedAt, teamVisible, pollSeconds } = item
    if (
      !Number.isSafeInteger(updatedAt) ||
      updatedAt <= 0 ||
      typeof teamVisible !== 'boolean' ||
      !Number.isInteger(pollSeconds) ||
      pollSeconds < 1 ||
      pollSeconds > 60
    )
      fail('视频平台配置无效')
    info.models = info.models.map((model, i) => ({
      ...model,
      id: unique(item.models[i].id),
      ...(item.models[i].inactive && { inactive: true }),
    }))
    if (!info.models.some(active)) fail('视频平台缺少可用模型')
    return {
      id: unique(item.id),
      name,
      updatedAt,
      teamVisible,
      pollSeconds,
      ...config,
      ...info,
      ...(config.teamId && { billingId: unique(item.billingId), keyOwner: item.keyOwner }),
    }
  })
}

export function platformProfiles(items) {
  return items.flatMap((item) => {
    const { name, base, key, pollSeconds, teamVisible, teamId, teamName, billingId, keyOwner } = item
    return item.models.filter(active).map((model) => ({
      id: model.id,
      name: name + ' · ' + model.name,
      protocol: model.protocol,
      model: model.model,
      external: true,
      platformId: item.id,
      platformName: name,
      source: item.source,
      base,
      key,
      pollSeconds,
      teamVisible,
      ...(teamId && { teamId, teamName, billingId, keyOwner }),
    }))
  })
}

function publicAccount(item) {
  const { id, provider, name, teamVisible, updatedAt, teamId, teamName, balance, workspace, region, source } =
    item
  return {
    id,
    provider,
    name,
    teamVisible,
    updatedAt,
    source,
    models: item.models.filter(active).map((m) => ({ ...m })),
    ...(teamId && { teamId, teamName, balance }),
    ...(workspace && { workspace, region }),
  }
}

export function createVideoPlatforms({ snapshot, persist, team, jobs, ownedEntry }) {
  function list() {
    const { revision, activeId, platforms } = snapshot()
    return { revision, activeId, items: platforms.map(publicAccount) }
  }
  function check(revision) {
    if (revision !== snapshot().revision) fail('模型连接已更新，请刷新后再操作', 409)
  }
  function find(id) {
    const item = snapshot().platforms.find((account) => account.id === id)
    if (!item) fail('找不到视频平台账号，请刷新后再试', 404)
    return item
  }
  function adopt(id, actor) {
    const item = ownedEntry(id, actor)
    const vendor = providerFor(item?.protocol)
    if (!vendor || item.platformId || id === 'default') fail('仅支持将独立的官方模型连接升级为平台账号')
    requireScope(item, team)
    return {
      provider: vendor.family || item.protocol,
      ...parseHappyBase(item.base),
      ...item,
      models: [{ protocol: item.protocol, model: item.model, id }],
    }
  }
  function protectJobs(previous, retained = []) {
    if (!previous) return
    const removed = new Set(
      previous.models.filter((m) => !retained.some((r) => sameModel(m, r))).map((m) => m.id),
    )
    if (
      removed.size &&
      jobs().some((job) => removed.has(job.profileId) && (isPending(job) || needsReview(job)))
    )
      fail('此平台还有未完成或待恢复的任务，请先处理生成记录', 409)
  }
  function write(current, item, adoptId) {
    const { platforms } = snapshot()
    const next = current ? platforms.map((p) => (p === current ? item : p)) : [...platforms, item]
    persist(next, adoptId)
    return list()
  }
  async function inspect(input, actor, guard, saving) {
    const metadataOnly = saving && input?.renameOnly === true
    checkInput(input, metadataOnly ? [...editing, 'renameOnly'] : saving ? saveFields : fields)
    guard?.()
    const { revision, platforms, activeId } = snapshot()
    if (saving || input.revision !== undefined) check(input.revision)
    const current = input.id === undefined ? undefined : find(input.id)
    if (current && input.adoptId !== undefined) fail('请选择一个待升级的独立连接')
    const prior = input.adoptId === undefined ? current : adopt(input.adoptId, actor)
    const name = saving ? accountName(input.name === undefined ? prior?.name : input.name) : input.name
    const teamVisible = input.teamVisible === undefined ? (current?.teamVisible ?? false) : input.teamVisible
    if (typeof teamVisible !== 'boolean') fail('请明确是否向团队开放此平台')
    if (saving && platforms.some((p) => p !== current && p.name.toLowerCase() === name.toLowerCase()))
      fail('平台账号名称已存在，请换个名称', 409)
    const keys = platforms.map((p) => p.key)
    const sharedBefore = prior && (prior.teamVisible || prior.models.some((m) => m.id === activeId))
    const revoking = team && sharedBefore && !teamVisible
    if (metadataOnly) {
      if (!current) fail('请选择要修改的平台账号')
      protect([name], keys)
      if (revoking) protectJobs(current)
      return write(current, { ...current, name, teamVisible })
    }
    const { config, changed } = credentials(input, prior)
    if (saving && changed && input.confirmScopeChange !== true) fail('请先确认更换计费空间或地域，再保存账号')
    requireScope(config, team)
    keys.push(config.key)
    if (prior) keys.push(prior.key)
    protect([name, config.teamId, config.workspace], keys)
    const reuse = !changed && config.key === prior?.key
    if (saving && (!reuse || revoking)) protectJobs(prior)
    const result = await discoverVideos(config)
    guard?.()
    check(revision)
    const info = discovered(config, result)
    protect([info.teamName], keys)
    if (input.adoptId && !info.models.some((m) => sameModel(prior.models[0], m)))
      fail('平台未返回原连接使用的模型，已保留原连接', 409)
    if (!saving) return info
    protectJobs(prior, reuse && !revoking ? info.models : [])
    const models = info.models.map((m) => ({
      ...m,
      id: prior?.models.find((old) => sameModel(old, m))?.id || randomUUID(),
    }))
    // Keep old IDs reserved across temporary entitlement losses, but never
    // expose inactive IDs as generation destinations.
    for (const old of prior?.models || [])
      if (!models.some((m) => m.id === old.id)) models.push({ ...old, inactive: true })
    return write(
      current,
      {
        id: current?.id || randomUUID(),
        name,
        teamVisible,
        updatedAt: Date.now(),
        pollSeconds: prior?.pollSeconds ?? 5,
        ...config,
        ...info,
        models,
        ...(config.teamId && {
          billingId: reuse ? prior.billingId : randomUUID(),
          keyOwner: reuse ? prior.keyOwner : actor,
        }),
      },
      input.adoptId,
    )
  }
  function remove(input, actor, guard) {
    checkInput(input, ['id', 'revision'])
    guard?.()
    check(input.revision)
    const current = find(input.id)
    protectJobs(current)
    persist(snapshot().platforms.filter((p) => p !== current))
    return list()
  }
  async function spaces(input, actor, guard) {
    checkInput(input, ['key'])
    guard?.()
    const { items } = await videoSpaces({ key: input.key })
    guard?.()
    return { items: items.map(({ id, name }) => ({ id, name })) }
  }
  return {
    list,
    spaces,
    remove,
    save: (input, actor, guard) => inspect(input, actor, guard, true),
    preview: (input, actor, guard) => inspect(input, actor, guard, false),
  }
}
