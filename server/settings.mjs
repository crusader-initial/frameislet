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

export function createSettings(root, env = process.env) {
  const file = join(root, '.h3-settings.json')
  const defaults = () =>
    parse({
      base: env.H3_BASE || defaultBase,
      model: env.H3_MODEL,
      pollSeconds: Number(env.H3_POLL_SECONDS || 5),
      key: env.H3_API_KEY,
    })
  // Omitted key inherits the environment only for the exact original service.
  // An explicit empty key persists a deliberate removal across restarts.
  function load() {
    if (!existsSync(file)) return { ...defaults(), key: undefined }
    let saved
    try {
      saved = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      fail('无法读取本地模型配置，请检查 .h3-settings.json')
    }
    const config = parse(saved)
    if (!Object.hasOwn(saved, 'key')) config.key = undefined
    return config
  }
  let current = load()
  function draft(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('请输入模型配置')
    const next = parse(input)
    if ((input.clearKey !== undefined && typeof input.clearKey !== 'boolean') || (input.clearKey && next.key))
      fail('请选择保留、替换或清除密钥')
    if (!next.key && !input.clearKey && next.base === current.base) next.key = current.key
    return next
  }
  function config(input) {
    const { base, model, pollSeconds, key } = input === undefined ? current : draft(input)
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
  function get() {
    const { base, model, pollSeconds } = current
    return { base, model, pollSeconds, hasKey: Boolean(config().key) }
  }
  function save(input) {
    const next = draft(input)
    const temp = file + '.' + randomUUID()
    try {
      writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
      renameSync(temp, file)
    } finally {
      rmSync(temp, { force: true })
    }
    current = next
    return get()
  }
  function reset() {
    const next = { ...defaults(), key: undefined }
    rmSync(file, { force: true })
    current = next
    return get()
  }
  return { get, config, save, reset }
}
