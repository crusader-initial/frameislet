import { profileLimits } from '../shared/profileLimits.mjs'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { fail } from './store.mjs'
import { videoAdapter } from './adapters.mjs'
import { createVideoPlatforms, platformProfiles, readPlatforms } from './videoPlatforms.mjs'
import { needsReview } from '../shared/generation.mjs'
import { configureAdapters, videoDescriptor } from '../shared/protocols.mjs'
import { parseAdapter } from '../shared/videoLimits.mjs'
import { providerFor, providerIds, validXyqTeamId, validateProviderConfig } from '../shared/providers.mjs'

export const defaultBase = 'http://127.0.0.1:18802'

export function normalizeBase(value) {
  const base = typeof value === 'string' ? value.trim() : ''
  if (base.length > 2048 || !/^https?:\/\/[^/]/i.test(base) || /[?#\\\s\x00-\x1f\x7f]/.test(base))
    fail('请填写 HTTP(S) 服务根地址，不含查询参数或片段')
  let url
  try {
    url = new URL(base)
  } catch {
    fail('服务地址无效')
  }
  if (url.username || url.password || base.split('/')[2].includes('@')) fail('服务地址中不能包含账号或密钥')
  return url.href.replace(/\/+$/, '')
}

function spaceFields({ protocol, teamId, teamName }) {
  if (protocol !== 'xyq') return {}
  if (!validXyqTeamId(teamId)) fail('请选择小云雀个人或团队积分空间')
  if (
    teamName !== undefined &&
    (typeof teamName !== 'string' || teamName.length > 128 || /[\x00-\x1f\x7f]/.test(teamName))
  )
    fail('小云雀空间名称无效')
  return { teamId, teamName: teamId === '0' ? '个人空间' : teamName?.trim() || '团队 ' + teamId }
}

function parse({
  capabilities,
  teamId,
  teamName,
  base,
  model = '',
  pollSeconds = 5,
  key = '',
  protocol = 'h3',
  external = false,
}) {
  videoAdapter(protocol)
  if (capabilities !== undefined) {
    try {
      profileLimits({ protocol, capabilities })
    } catch (error) {
      fail(error.message)
    }
  }
  if (typeof external !== 'boolean') fail('请明确是否为外部或计费服务')
  if (typeof model !== 'string' || model.length > 256 || /[\x00-\x1f\x7f]/.test(model))
    fail('模型名最多 256 个字符，不能包含控制字符')
  if (!Number.isInteger(pollSeconds) || pollSeconds < 1 || pollSeconds > 60)
    fail('轮询间隔应为 1 到 60 的整数秒')
  if (typeof key !== 'string' || key.length > 4096 || /[^\x21-\x7e]/.test(key))
    fail('请仅填写密钥本身，不含 Bearer 前缀、空格或换行')
  return {
    ...(capabilities !== undefined && { capabilities: structuredClone(capabilities) }),
    ...spaceFields({ protocol, teamId, teamName }),
    base: normalizeBase(base),
    model: protocol === 'ltx-msr' ? videoDescriptor(protocol).fallback : model.trim(),
    pollSeconds,
    key,
    protocol,
    external: !!providerFor(protocol) || external,
  }
}

const DEFAULT = 'default'
const NEW = 'new'
const reservedNames = ['启动默认', '本机配置']

function selfHosted(entry) {
  return !entry.external && ['h3', 'ltx-msr'].includes(entry.protocol)
}

function platformFields({ platformId, platformName, source }) {
  return platformId ? { platformId, platformName, source } : {}
}

function individual(entry) {
  if (entry?.platformId) fail('此模型由平台账号管理，请在平台中修改或移除账号', 409)
}

// A grant to a local renderer must not silently carry over to a paid provider.
function retainedVisibility(previous, entry, granted) {
  if (granted && (previous.protocol !== entry.protocol || previous.external !== entry.external))
    return undefined
  return granted
}

function checkedProvider(config) {
  const problem = validateProviderConfig(config)
  if (problem) fail(problem)
  return config
}

function visibility(input, fallback = false) {
  if (input === undefined) return fallback
  if (typeof input !== 'boolean') fail('请明确是否向团队开放此连接')
  return input
}
function profileName(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 40 || /[\x00-\x1f\x7f]/.test(value))
    fail('请填写 1 到 40 个字符的连接名称')
  return value.trim()
}
function storedConfig(input) {
  const config = parse(input)
  if (config.protocol === 'xyq') {
    if (!/^[a-f0-9-]{36}$/.test(input.billingId)) fail('小云雀计费连接标识无效')
    config.billingId = input.billingId
    config.keyOwner = input.keyOwner
  }
  // An omitted key can inherit the environment for the exact original URL.
  // An explicit empty key must survive restarts as a deliberate removal.
  if (!Object.hasOwn(input, 'key')) config.key = undefined
  return checkedProvider(config)
}

export function createSettings(root, env = process.env, jobs = () => []) {
  const team = env.FRAMEISLET_MODE === 'team'
  function personal(entry) {
    return team && entry?.protocol === 'xyq' && entry.teamId === '0'
  }
  function visible(entry, actor) {
    return !personal(entry) || (actor && entry.keyOwner === actor)
  }
  function checkSharing(next) {
    if (team && next.entries.some((p) => p.platformId && !p.teamVisible && p.id === next.activeId))
      fail('团队默认模型必须向成员开放，请先切换默认模型或开放该平台', 409)
    if (
      personal(next.manual) ||
      next.entries.some((p) => personal(p) && (!p.keyOwner || p.teamVisible || next.activeId === p.id))
    )
      fail('个人积分只能保存为自己的独立连接，请取消团队开放和设为默认，或选择小云雀团队空间')
    if (
      next.defaultName &&
      (reservedNames.includes(next.defaultName) ||
        next.entries.some((p) => p.name.toLowerCase() === next.defaultName.toLowerCase()))
    )
      fail('连接名称已存在，请换个名称')
    return next
  }
  const file = join(root, '.h3-settings.json')
  const defaults = () =>
    storedConfig({
      base: env.H3_BASE || defaultBase,
      model: env.H3_MODEL,
      pollSeconds: Number(env.H3_POLL_SECONDS || 5),
    })
  function load() {
    configureAdapters()
    const initial = { activeId: DEFAULT, entries: [], adapters: [] }
    if (!existsSync(file)) return initial
    let saved
    try {
      saved = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      fail('无法读取本地模型配置，请检查 .h3-settings.json')
    }
    if (saved?.version !== 2)
      return {
        ...initial,
        manual: storedConfig(saved),
        ...(saved?.teamVisible === false && { defaultTeamVisible: false }),
      }
    const { activeId, manual } = saved
    if (saved.adapters !== undefined && !Array.isArray(saved.adapters)) fail('本地连接列表无效')
    const adapters = (saved.adapters ?? []).map(parseAdapter)
    configureAdapters(adapters)
    if (!Array.isArray(saved.entries)) fail('本地连接列表无效')
    const seen = new Set([DEFAULT, NEW])
    const entries = saved.entries.map((item) => {
      if (typeof item?.id !== 'string' || !/^[a-f0-9-]{36}$/.test(item.id) || seen.has(item.id))
        fail('本地连接 ID 无效')
      seen.add(item.id)
      return {
        id: item.id,
        name: profileName(item.name),
        teamVisible: visibility(item.teamVisible),
        ...storedConfig(item),
      }
    })
    const platforms = readPlatforms(saved.platforms, seen, team)
    entries.push(...platformProfiles(platforms))
    if (activeId !== DEFAULT && !entries.some((entry) => entry.id === activeId))
      fail('已启用的模型连接不存在')
    return {
      activeId,
      entries,
      platforms,
      adapters,
      manual: manual ? storedConfig(manual) : undefined,
      ...(saved.defaultName !== undefined && { defaultName: profileName(saved.defaultName) }),
      ...(saved.defaultTeamVisible !== undefined
        ? { defaultTeamVisible: visibility(saved.defaultTeamVisible) }
        : manual?.teamVisible === false && { defaultTeamVisible: false }),
      ...(saved.teamDefaultsInitialized === true && { teamDefaultsInitialized: true }),
    }
  }
  let state = checkSharing(load())
  let revision = randomUUID()
  // Bootstrap once. Never override, duplicate or re-publish a team's saved
  // connections. This also keeps an explicit removal effective across restarts.
  const ltxUrl = env.FRAMEISLET_LTX_URL
  if (team && ltxUrl && !existsSync(file)) {
    const protocol = 'ltx-msr'
    persist({
      ...state,
      teamDefaultsInitialized: true,
      entries: [
        {
          id: randomUUID(),
          name: videoDescriptor(protocol).fallback,
          teamVisible: true,
          ...parse({ protocol, base: ltxUrl }),
        },
      ],
    })
  }
  function getEntry(id, source = state) {
    if (id === DEFAULT) return source.manual || defaults()
    const entry = source.entries.find((item) => item.id === id)
    if (!entry) fail('连接已移除，请重新打开模型连接', 404)
    return entry
  }
  function defaultName() {
    return state.defaultName || (state.manual ? '本机配置' : '启动默认')
  }
  // The startup slot predates the LTX preset. This policy applies equally to
  // older teams, opt-outs from LTX bootstrap and manually edited local URLs.
  function sharedWhenInactive(id) {
    if (id !== DEFAULT) return getEntry(id).teamVisible
    return team && (state.defaultTeamVisible ?? selfHosted(getEntry(DEFAULT)))
  }
  function ownedEntry(id, actor) {
    if (id === NEW) return
    const entry = getEntry(id)
    if (!visible(entry, actor)) fail('此连接不可用', 403)
    return entry
  }
  function draft(input, source, actor) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('请输入模型配置')
    const next = parse({
      protocol: source?.protocol,
      external: source?.external,
      ...(!input.protocol || input.protocol === source?.protocol
        ? { capabilities: source?.capabilities }
        : {}),
      ...input,
      ...(input.capabilities === null && { capabilities: undefined }),
    })
    if (providerFor(next.protocol) && next.key) {
      if (/\*{3,}|\.{3,}|^(?:x{6,}|\[?(?:redacted|hidden|masked)\]?)$/i.test(next.key))
        fail('请粘贴完整的 API Key，不能使用已遮盖的密钥')
      if (next.protocol === 'happywan' && next.key.length >= 8 && next.base.includes(next.key.toLowerCase()))
        fail('请检查百炼业务空间 ID，不要将密钥填入公开地址')
      if (
        typeof input.name === 'string' &&
        (input.name.trim() === next.key || (next.key.length >= 8 && input.name.includes(next.key)))
      )
        fail('连接名称对使用者可见，请勿填写密钥')
    }
    if ((input.clearKey !== undefined && typeof input.clearKey !== 'boolean') || (input.clearKey && next.key))
      fail('请选择保留、替换或清除密钥')
    // Never search across profiles for a key. This also isolates accounts at
    // the same gateway, and guards against forwarding credentials to a new path.
    if (!next.key && !input.clearKey && next.base === source?.base && next.protocol === source.protocol)
      next.key = source.key
    if (next.protocol === 'xyq' && next.key) {
      if (
        [input.name, next.teamName, next.teamId].some(
          (v) => typeof v === 'string' && (v === next.key || (next.key.length >= 8 && v.includes(next.key))),
        )
      )
        fail('请勿把密钥填入可见字段')
      const reuse = source?.protocol === 'xyq' && next.key === source.key
      if (reuse && team && source.keyOwner !== actor && source.teamId !== next.teamId)
        fail('只有密钥配置者可以切换扣费空间', 403)
      // Persist an opaque identity, never a key fingerprint. A restart keeps
      // this identity, rotation or a change of billing space invalidates it.
      next.billingId = reuse && source.teamId === next.teamId ? source.billingId : randomUUID()
      if (team) next.keyOwner = reuse ? source.keyOwner : actor
    }
    return checkedProvider(next)
  }
  function resolve(entry) {
    const { base, model, pollSeconds, key, protocol, external } = entry
    const inherited =
      protocol === 'h3' && key === undefined && env.H3_API_KEY
        ? parse({ base: env.H3_BASE || defaultBase, key: env.H3_API_KEY })
        : null
    return {
      base,
      model,
      protocol,
      ...(external && { external: true }),
      ...(protocol === 'xyq' && { ...spaceFields(entry), billingId: entry.billingId }),
      ...(entry.capabilities && { capabilities: entry.capabilities }),
      interval: pollSeconds * 1000,
      key: key ?? (inherited?.base === base ? inherited.key : ''),
    }
  }
  function checkRevision(input) {
    if (input?.revision !== undefined && input.revision !== revision)
      fail('连接列表已更新，请重新打开模型连接后再操作', 409)
  }
  function connection(id = state.activeId, stamp = revision) {
    const entry = getEntry(id)
    return {
      id,
      revision: stamp,
      ...platformFields(entry),
      ...(entry.capabilities && { capabilities: entry.capabilities }),
      ...spaceFields(entry),
      base: entry.base,
      protocol: entry.protocol,
      model: entry.model,
      ...(entry.external && { external: true }),
      name: id === DEFAULT ? defaultName() : entry.name,
    }
  }
  // Only server-stored profiles may become destinations. Neither draft URLs
  // nor the administrative profiles list are exposed through this view.
  function forWorkspace(selectedId, manage, stamp = revision, actor) {
    const defaultId = state.activeId
    const shared = (id) => id === defaultId || sharedWhenInactive(id)
    const items = [DEFAULT, ...state.entries.map((entry) => entry.id)]
      .filter((id) => (manage && visible(getEntry(id), actor)) || shared(id))
      .map((id) => ({
        ...connection(id, stamp),
        ...(team && manage && !shared(id) && { teamVisible: false }),
      }))
    const current = items.find((item) => item.id === (selectedId || defaultId))
    const receiver = current || items.find((item) => item.id === defaultId)
    const entry = getEntry(receiver.id)
    return {
      config: { ...resolve(entry), connection: receiver },
      summary: { ...summary(entry), connection: receiver },
      view: {
        connection: receiver,
        videoChoices: { items, selectedId, defaultId, ...(!current && { unavailable: true }) },
        videoAdapters: manage
          ? state.adapters
          : state.adapters.filter((a) => items.some((item) => item.protocol === a.id)),
      },
    }
  }
  // Admin probes can reuse only this exact profile's key. Never forward a
  // credential stored for another provider, even if the host matches.
  function xyqDraft(input, actor) {
    checkRevision(input)
    const source = ownedEntry(input?.profileId ?? NEW, actor)
    if (!input?.key && team && source?.protocol === 'xyq' && source.keyOwner !== actor)
      fail('请使用自己的小云雀 Access Key 获取空间', 403)
    const preset = providerFor('xyq')
    return draft(
      {
        protocol: 'xyq',
        base: preset.base,
        model: preset.model,
        key: input?.key,
        teamId: input?.teamId ?? '0',
      },
      source,
      actor,
    )
  }
  function config(input, actor) {
    if (input === undefined) return { ...resolve(getEntry(state.activeId)), connection: connection() }
    checkRevision(input)
    const id = input?.profileId ?? state.activeId
    const source = ownedEntry(id, actor)
    if (source && input?.profileId && input.base === undefined) {
      const { base, model, pollSeconds } = source
      return resolve(draft({ base, model, pollSeconds, ...spaceFields(source), ...input }, source, actor))
    }
    return resolve(draft(input, source, actor))
  }
  function summary(entry) {
    const { base, model, pollSeconds } = entry
    return {
      base,
      model,
      pollSeconds,
      ...platformFields(entry),
      ...(entry.protocol === 'h3' ? {} : { protocol: entry.protocol }),
      ...(entry.external && { external: true }),
      ...spaceFields(entry),
      ...(entry.capabilities && { capabilities: entry.capabilities }),
      hasKey: Boolean(resolve(entry).key),
    }
  }
  function get() {
    return summary(getEntry(state.activeId))
  }
  // A retry must go to the original server and account. A newly created
  // connection at the same address intentionally receives a different ID.
  function recoveries(id) {
    return jobs().filter((job) => job.profileId === id && needsReview(job))
  }
  function profiles(actor) {
    return {
      revision,
      activeId: state.activeId,
      adapters: state.adapters,
      items: [
        {
          id: DEFAULT,
          name: defaultName(),
          ...(team && { teamVisible: sharedWhenInactive(DEFAULT) }),
          ...summary(getEntry(DEFAULT)),
        },
        ...state.entries
          .filter((entry) => visible(entry, actor))
          .map((entry) => {
            const held = recoveries(entry.id)
            return {
              id: entry.id,
              name: entry.name,
              teamVisible: entry.teamVisible,
              ...summary(entry),
              ...(held.length
                ? {
                    recoveries: held.map((job) => ({
                      id: job.videoId || job.id,
                      status: job.status,
                      projectId: job.projectId,
                    })),
                  }
                : {}),
            }
          }),
      ],
    }
  }
  function persist(next) {
    // Keep an empty team list on disk: deleting the last profile in a legacy
    // team must not bootstrap another LTX connection on the next restart.
    checkSharing(next)
    resolve(getEntry(DEFAULT, next))
    resolve(getEntry(next.activeId, next))
    const contents =
      team ||
      next.defaultName ||
      next.defaultTeamVisible !== undefined ||
      next.teamDefaultsInitialized ||
      next.entries.length ||
      next.adapters.length
        ? { version: 2, ...next, entries: next.entries.filter((p) => !p.platformId) }
        : next.manual
    if (contents) {
      const temp = file + '.' + randomUUID()
      try {
        writeFileSync(temp, JSON.stringify(contents), { mode: 0o600, flag: 'wx' })
        renameSync(temp, file)
      } finally {
        rmSync(temp, { force: true })
      }
    } else rmSync(file, { force: true })
    state = next
    revision = randomUUID()
  }
  function save(input, actor) {
    checkRevision(input)
    // Older clients edit the active connection. Never copy its credential
    // into the default connection when the selected entry happens to be named.
    const selected = getEntry(state.activeId)
    individual(selected)
    const entry = draft(input, selected, actor)
    if (state.activeId === DEFAULT)
      persist({
        ...state,
        manual: entry,
        defaultTeamVisible: retainedVisibility(selected, entry, state.defaultTeamVisible),
      })
    else
      persist({
        ...state,
        entries: state.entries.map((p) =>
          p.id === state.activeId
            ? {
                id: p.id,
                name: p.name,
                teamVisible: retainedVisibility(p, entry, p.teamVisible) ?? false,
                ...entry,
              }
            : p,
        ),
      })
    return get()
  }
  function reset(input) {
    checkRevision(input)
    persist({
      ...state,
      activeId: DEFAULT,
      manual: undefined,
      defaultName: undefined,
      defaultTeamVisible: retainedVisibility(getEntry(DEFAULT), defaults(), state.defaultTeamVisible),
    })
    return get()
  }
  function addFamily(input, actor) {
    // This operation can only create missing built-in profiles. In particular,
    // never let draft() pick up a credential from an existing profile.
    if (input.id !== NEW || input.activate !== false || input.profileId !== undefined)
      fail('批量添加只用于新连接，不能同时更改默认模型')
    if (input.revision !== revision) fail('连接列表已更新，请重新打开模型连接后再操作', 409)
    const selected = providerFor(input.protocol)
    if (!selected || !['wavespeed', 'ltx'].includes(selected.family)) fail('请选择支持批量添加的平台预设')
    if (!Object.hasOwn(input, 'key') || typeof input.key !== 'string' || !input.key)
      fail('批量添加需要填写完整的新 API Key')
    const first = draft(input)
    const teamVisible = visibility(input.teamVisible)
    const existing = new Set([state.manual?.protocol, ...state.entries.map((p) => p.protocol)])
    if (existing.has(input.protocol)) fail('该预设已有连接，请从尚未配置的模型开始添加', 409)
    const names = new Set([
      ...reservedNames,
      defaultName().toLowerCase(),
      ...state.entries.map((p) => p.name.toLowerCase()),
    ])
    const additions = []
    for (const protocol of providerIds) {
      const vendor = providerFor(protocol)
      if (vendor.family !== selected.family || vendor.base !== selected.base || existing.has(protocol))
        continue
      const name = profileName(protocol === input.protocol ? input.name : vendor.name)
      if (names.has(name.toLowerCase())) fail('连接名称已存在，请换个名称或单独添加', 409)
      names.add(name.toLowerCase())
      const entry = draft({
        protocol,
        base: vendor.base,
        model: vendor.model,
        pollSeconds: first.pollSeconds,
        key: first.key,
      })
      additions.push({ id: randomUUID(), name, teamVisible, ...entry })
    }
    // Validate the whole set before one atomic write. No credentials in the response.
    persist({ ...state, entries: [...state.entries, ...additions] })
    return profiles(actor)
  }
  function saveProfile(input, actor) {
    checkRevision(input)
    if (
      input?.editDefault !== undefined &&
      (typeof input.editDefault !== 'boolean' || (input.editDefault && input.id !== DEFAULT))
    )
      fail('只有启动连接支持原地编辑')
    if (input?.addFamily !== undefined && typeof input.addFamily !== 'boolean') fail('批量添加选项无效')
    if (input?.addFamily) return addFamily(input, actor)
    const id = input?.id ?? NEW
    const source = ownedEntry(id, actor)
    individual(source)
    const entry = draft(
      input?.editDefault
        ? {
            base: source.base,
            pollSeconds: source.pollSeconds,
            ...(!input.protocol || input.protocol === source.protocol
              ? { model: source.model, ...spaceFields(source) }
              : {}),
            ...input,
          }
        : input,
      source,
      actor,
    )
    if (input.activate !== undefined && typeof input.activate !== 'boolean') fail('默认连接选项无效')
    // A named save from the startup profile historically meant "save a copy".
    // Only an explicit edit may rename the slot that existing shots refer to.
    if (id === DEFAULT && (input.editDefault || !input.name)) {
      const name =
        input.editDefault && input.name !== undefined
          ? input.name === ''
            ? undefined
            : profileName(input.name)
          : state.defaultName
      const prior = retainedVisibility(source, entry, state.defaultTeamVisible)
      const grant = input.teamVisible === undefined ? prior : visibility(input.teamVisible)
      const activate = input.activate ?? !input.editDefault
      persist({
        ...state,
        activeId: activate ? DEFAULT : state.activeId,
        defaultName: name,
        defaultTeamVisible: team ? grant : state.defaultTeamVisible,
        // Changing only metadata must leave H3_BASE, H3_MODEL and the key live.
        manual: input.editDefault && !state.manual && isDeepStrictEqual(entry, source) ? undefined : entry,
      })
      return profiles(actor)
    }
    const teamVisible = visibility(input.teamVisible, retainedVisibility(source, entry, source?.teamVisible))
    const name = profileName(input.name)
    if (
      reservedNames.includes(name) ||
      state.defaultName?.toLowerCase() === name.toLowerCase() ||
      state.entries.some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase())
    )
      fail('连接名称已存在，请换个名称')
    const creating = id === NEW || id === DEFAULT
    const item = { id: creating ? randomUUID() : id, name, teamVisible, ...entry }
    const entries = creating ? [...state.entries, item] : state.entries.map((p) => (p.id === id ? item : p))
    persist({ ...state, activeId: input.activate === false ? state.activeId : item.id, entries })
    return profiles(actor)
  }
  function activate(input, actor) {
    checkRevision(input)
    ownedEntry(input?.id, actor)
    persist({ ...state, activeId: input.id })
    return profiles(actor)
  }
  function remove(input, actor) {
    checkRevision(input)
    const id = input?.id
    if (id === DEFAULT) fail('启动配置不能移除，请使用恢复默认')
    individual(ownedEntry(id, actor))
    const pending = recoveries(id).length
    if (pending)
      fail('此连接仍有 ' + pending + ' 个任务待核对或下载。请先在生成记录中恢复，或保留连接并清除密钥。', 409)
    persist({
      ...state,
      activeId: id === state.activeId ? DEFAULT : state.activeId,
      entries: state.entries.filter((item) => item.id !== id),
    })
    return profiles(actor)
  }
  function changeAdapter(input, actor) {
    if (input?.revision !== revision) fail('连接列表已更新，请重新打开后再操作', 409)
    let next
    if (input.action === 'add') {
      const manifest = parseAdapter(input.manifest)
      if (state.adapters.length >= 32) fail('最多安装 32 个本地视频适配器')
      if (
        state.adapters.some(
          (p) => p.id === manifest.id || p.name.toLowerCase() === manifest.name.toLowerCase(),
        )
      )
        fail('适配器名称或 ID 已被使用', 409)
      next = [...state.adapters, manifest]
    } else if (input.action === 'remove') {
      if (!state.adapters.some((p) => p.id === input.id)) fail('没有找到适配器', 404)
      if ([state.manual, ...state.entries].some((p) => p?.protocol === input.id))
        fail('已有连接使用该适配器，请先切换这些连接的协议', 409)
      if (jobs().some((job) => job.protocol === input.id && needsReview(job)))
        fail('请先处理依赖该适配器的生成任务', 409)
      next = state.adapters.filter((p) => p.id !== input.id)
    } else fail('无效的适配器操作')
    persist({ ...state, adapters: next })
    configureAdapters(next)
    return profiles(actor)
  }
  const platforms = createVideoPlatforms({
    team,
    jobs,
    ownedEntry,
    snapshot: () => ({ revision, activeId: state.activeId, platforms: state.platforms || [] }),
    persist(platforms, adoptId) {
      const legacy = state.entries.filter((p) => !p.platformId && p.id !== adoptId)
      const entries = [...legacy, ...platformProfiles(platforms)]
      if (state.activeId !== DEFAULT && !entries.some((p) => p.id === state.activeId))
        fail('此平台包含当前默认模型，请先切换默认模型', 409)
      persist({ ...state, entries, platforms })
    },
  })
  return {
    get,
    platforms,
    config,
    xyqDraft,
    connection,
    forWorkspace,
    save,
    reset,
    profiles,
    saveProfile,
    activate,
    remove,
    changeAdapter,
    adapters: () => state.adapters,
  }
}
