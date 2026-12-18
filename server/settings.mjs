import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fail } from './store.mjs'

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

function parse({ base, model = '', pollSeconds = 5, key = '' }) {
  if (typeof model !== 'string' || model.length > 256 || /[\x00-\x1f\x7f]/.test(model))
    fail('模型名最多 256 个字符，不能包含控制字符')
  if (!Number.isInteger(pollSeconds) || pollSeconds < 1 || pollSeconds > 60)
    fail('轮询间隔应为 1 到 60 的整数秒')
  if (typeof key !== 'string' || key.length > 4096 || /[^\x21-\x7e]/.test(key))
    fail('请仅填写密钥本身，不含 Bearer 前缀、空格或换行')
  return { base: normalizeBase(base), model: model.trim(), pollSeconds, key }
}

const DEFAULT = 'default'
const NEW = 'new'
function profileName(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 40 || /[\x00-\x1f\x7f]/.test(value))
    fail('请填写 1 到 40 个字符的连接名称')
  return value.trim()
}
function storedConfig(input) {
  const config = parse(input)
  // An omitted key can inherit the environment for the exact original URL.
  // An explicit empty key must survive restarts as a deliberate removal.
  if (!Object.hasOwn(input, 'key')) config.key = undefined
  return config
}

export function createSettings(root, env = process.env) {
  const file = join(root, '.h3-settings.json')
  const defaults = () =>
    storedConfig({
      base: env.H3_BASE || defaultBase,
      model: env.H3_MODEL,
      pollSeconds: Number(env.H3_POLL_SECONDS || 5),
    })
  function load() {
    const initial = { activeId: DEFAULT, entries: [] }
    if (!existsSync(file)) return initial
    let saved
    try {
      saved = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      fail('无法读取本地模型配置，请检查 .h3-settings.json')
    }
    if (saved?.version !== 2) return { ...initial, manual: storedConfig(saved) }
    const { activeId, manual } = saved
    if (!Array.isArray(saved.entries)) fail('本地连接列表无效')
    const seen = new Set([DEFAULT, NEW])
    const entries = saved.entries.map((item) => {
      if (typeof item?.id !== 'string' || !/^[a-f0-9-]{36}$/.test(item.id) || seen.has(item.id))
        fail('本地连接 ID 无效')
      seen.add(item.id)
      return { id: item.id, name: profileName(item.name), ...storedConfig(item) }
    })
    if (activeId !== DEFAULT && !entries.some((entry) => entry.id === activeId))
      fail('已启用的模型连接不存在')
    return { activeId, entries, manual: manual ? storedConfig(manual) : undefined }
  }
  let state = load()
  let revision = randomUUID()
  function getEntry(id, source = state) {
    if (id === DEFAULT) return source.manual || defaults()
    const entry = source.entries.find((item) => item.id === id)
    if (!entry) fail('连接已移除，请重新打开模型连接', 404)
    return entry
  }
  function draft(input, source) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('请输入模型配置')
    const next = parse(input)
    if ((input.clearKey !== undefined && typeof input.clearKey !== 'boolean') || (input.clearKey && next.key))
      fail('请选择保留、替换或清除密钥')
    // Never search across profiles for a key. This also isolates accounts at
    // the same gateway, and guards against forwarding credentials to a new path.
    if (!next.key && !input.clearKey && next.base === source?.base) next.key = source.key
    return next
  }
  function resolve({ base, model, pollSeconds, key }) {
    const inherited =
      key === undefined && env.H3_API_KEY
        ? parse({ base: env.H3_BASE || defaultBase, key: env.H3_API_KEY })
        : null
    return {
      base,
      model,
      interval: pollSeconds * 1000,
      key: key ?? (inherited?.base === base ? inherited.key : ''),
    }
  }
  function checkRevision(input) {
    if (input?.revision !== undefined && input.revision !== revision)
      fail('连接列表已更新，请重新打开模型连接后再操作', 409)
  }
  function config(input) {
    if (input === undefined) return resolve(getEntry(state.activeId))
    checkRevision(input)
    const id = input?.profileId ?? state.activeId
    const source = id === NEW ? undefined : getEntry(id)
    if (source && input?.profileId && input.base === undefined) {
      const { base, model, pollSeconds } = source
      return resolve(draft({ base, model, pollSeconds, ...input }, source))
    }
    return resolve(draft(input, source))
  }
  function summary(entry) {
    const { base, model, pollSeconds } = entry
    return { base, model, pollSeconds, hasKey: Boolean(resolve(entry).key) }
  }
  function get() {
    return summary(getEntry(state.activeId))
  }
  function profiles() {
    return {
      revision,
      activeId: state.activeId,
      items: [
        { id: DEFAULT, name: state.manual ? '本机配置' : '启动默认', ...summary(getEntry(DEFAULT)) },
        ...state.entries.map((entry) => ({ id: entry.id, name: entry.name, ...summary(entry) })),
      ],
    }
  }
  function persist(next) {
    // Validate both active and fallback sources before writing. Keep the old
    // flat format until a named connection is actually saved.
    resolve(getEntry(DEFAULT, next))
    resolve(getEntry(next.activeId, next))
    const contents = next.entries.length ? { version: 2, ...next } : next.manual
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
  function save(input) {
    // Older clients edit the active connection. Never copy its credential
    // into the default connection when the selected entry happens to be named.
    const selected = getEntry(state.activeId)
    const entry = draft(input, selected)
    if (state.activeId === DEFAULT) persist({ ...state, manual: entry })
    else
      persist({
        ...state,
        entries: state.entries.map((p) => (p.id === state.activeId ? { ...p, ...entry } : p)),
      })
    return get()
  }
  function reset(input) {
    checkRevision(input)
    persist({ ...state, activeId: DEFAULT, manual: undefined })
    return get()
  }
  function saveProfile(input) {
    checkRevision(input)
    const id = input?.id ?? NEW
    const entry = draft(input, id === NEW ? undefined : getEntry(id))
    if (id === DEFAULT && !input.name) {
      persist({ ...state, activeId: DEFAULT, manual: entry })
      return profiles()
    }
    const name = profileName(input.name)
    if (
      ['启动默认', '本机配置'].includes(name) ||
      state.entries.some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase())
    )
      fail('连接名称已存在，请换个名称')
    const creating = id === NEW || id === DEFAULT
    const item = { id: creating ? randomUUID() : id, name, ...entry }
    const entries = creating ? [...state.entries, item] : state.entries.map((p) => (p.id === id ? item : p))
    persist({ ...state, activeId: item.id, entries })
    return profiles()
  }
  function activate(input) {
    checkRevision(input)
    getEntry(input?.id)
    persist({ ...state, activeId: input.id })
    return profiles()
  }
  function remove(input) {
    checkRevision(input)
    const id = input?.id
    if (id === DEFAULT) fail('启动配置不能移除，请使用恢复默认')
    getEntry(id)
    persist({
      ...state,
      activeId: id === state.activeId ? DEFAULT : state.activeId,
      entries: state.entries.filter((item) => item.id !== id),
    })
    return profiles()
  }
  return { get, config, save, reset, profiles, saveProfile, activate, remove }
}
