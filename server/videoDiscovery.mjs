import { happyBase, providerFor, validXyqTeamId, validateProviderConfig } from '../shared/providers.mjs'
import { accountProviders } from '../shared/videoAccounts.mjs'
import { read, send } from './cloudVideo.mjs'
import { fail } from './store.mjs'
import { listXyqSpaces, xyqBalance, xyqModels } from './xyq.mjs'

function catalog(provider) {
  const item = accountProviders.find((p) => p.id === provider)
  if (!item) fail('请选择已支持的视频服务')
  return item
}

// Never derive a request host from a caller-supplied URL or a model list.
export function accountConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('视频账号参数无效')
  const { provider, key, region, workspace, teamId } = input
  const { protocol, model } = catalog(provider).models[0]
  const base = provider === 'happywan' ? happyBase(workspace, region) : providerFor(protocol).base
  if (!base) fail('请核对百炼业务空间 ID 和地域')
  if (input.base !== undefined && input.base !== base) fail('仅支持所选服务的官方地址')
  if (provider !== 'happywan' && (region !== undefined || workspace !== undefined))
    fail('此服务无需填写百炼业务空间和地域')
  if (provider === 'xyq' ? !validXyqTeamId(teamId) : teamId !== undefined)
    fail('请核对小云雀个人或团队积分空间')
  const issue = validateProviderConfig({ protocol, base, model, key })
  if (issue) fail(issue)
  if (/\*{3,}|\.{3,}|^(?:x{6,}|\[?(?:redacted|hidden|masked)\]?)$/i.test(key))
    fail('请粘贴完整的 API Key，不能使用已遮盖的密钥')
  if (workspace?.includes(key.toLowerCase()) || teamId?.includes(key)) fail('请勿将密钥填入业务空间或团队 ID')
  return {
    provider,
    key,
    base,
    ...(provider === 'xyq' && { teamId }),
    ...(provider === 'happywan' && { workspace, region }),
  }
}

async function fromXyq(request) {
  try {
    return await request()
  } catch (error) {
    if (error.httpStatus === 429) fail('小云雀请求过于频繁，请稍后重试')
    fail('无法读取小云雀账号信息，请检查 Access Key、空间权限和网络')
  }
}

export async function videoSpaces(input) {
  const config = accountConfig({ provider: 'xyq', key: input?.key, teamId: '0' })
  return { items: await fromXyq(() => listXyqSpaces(config)) }
}

async function query(url, key, ms, limit = 4 * 1024 ** 2) {
  if (ms <= 0) fail('读取模型列表超时，请稍后重试')
  const headers = { Authorization: 'Bearer ' + key, Accept: 'application/json' }
  let response
  try {
    response = await send(url, { method: 'GET', headers }, ms)
  } catch {
    fail('无法连接视频服务，请检查网络后重试')
  }
  if (response.status !== 200 || response.redirected) {
    await response.body?.cancel().catch(() => {})
    if (response.status === 401 || response.status === 403) fail('请核对 API Key 和读取模型列表的权限')
    if (response.status === 429) fail('请求过于频繁，请稍后再试')
    fail('模型列表请求未成功，请检查服务与地域设置')
  }
  try {
    return JSON.parse((await read(response, limit)).toString())
  } catch {
    fail('模型列表过大或响应不完整，请稍后重试')
  }
}

// https://help.aliyun.com/zh/model-studio/list-models
// Virginia uses its own list endpoint. Keep the preset's generation URL intact.
async function happyIds({ base, region, key }) {
  const origin = region === 'us-east-1' ? 'https://dashscope-us.aliyuncs.com' : base
  const ids = new Set()
  const end = Date.now() + 15000
  let count = 0
  for (let page = 1; page <= 5; page++) {
    const url = origin + '/api/v1/models?name=HappyWan&page_no=' + page + '&page_size=20'
    const result = await query(url, key, end - Date.now())
    const { models, total, page_no } = result?.output || {}
    if (
      result?.code ||
      !Array.isArray(models) ||
      models.length > 20 ||
      (page_no !== undefined && page_no !== page) ||
      (total !== undefined && (!Number.isSafeInteger(total) || total < 0))
    )
      fail('百炼未返回有效的模型列表，请检查业务空间与地域')
    for (const row of models) ids.add(row?.model)
    count += models.length
    if (total === undefined || count >= total) return ids
    if (!models.length) break
  }
  fail('百炼模型列表分页异常，请稍后重试')
}

const endpoints = {
  seedance: '/api/v3/models',
  siliconflow: '/v1/models?type=video',
  wavespeed: '/api/v3/models',
}
async function remoteIds(config) {
  const { provider, base, key } = config
  if (provider === 'happywan') return happyIds(config)
  // WaveSpeed returns each model's full API schema. Only its model_id is consumed.
  const wave = provider === 'wavespeed'
  const data = await query(base + endpoints[provider], key, 15000, (wave ? 32 : 4) * 1024 ** 2)
  if (!Array.isArray(data?.data) || data.error || (wave && data.code !== 200))
    fail('视频服务未返回有效的模型列表，请检查 API Key 和权限')
  const ids = new Set()
  for (const row of data.data) {
    if (provider === 'seedance' && row?.status && !['Published', 'Retiring'].includes(row.status)) continue
    ids.add(wave ? row?.model_id : row?.id)
  }
  return ids
}

// "account" denotes a live, key-scoped request, not proof of access to a
// paid generation endpoint. A failed live request never becomes a catalog.
export async function discoverVideos(input) {
  const config = accountConfig(input)
  const { provider, teamId } = config
  const supported = catalog(provider).models.filter(
    (entry) => !validateProviderConfig({ ...config, ...entry }),
  )
  let ids
  const extra = {}
  if (provider === 'xyq') {
    const { items } = await videoSpaces(config)
    const space = items.find((item) => item.id === teamId)
    if (!space) fail('所选空间不属于此小云雀账号，请重新选择')
    extra.teamName = space.name
    ids = new Set(await fromXyq(() => xyqModels(config)))
    if (ids.size) extra.balance = await fromXyq(() => xyqBalance(config))
  } else if (provider === 'happywan' || Object.hasOwn(endpoints, provider)) {
    ids = await remoteIds(config)
  }
  const models = supported.filter((entry) => !ids || ids.has(entry.model))
  if (!models.length) fail('未找到画布支持的视频模型，请检查模型权限、空间或地域')
  return { source: ids ? 'account' : 'catalog', models, ...extra }
}
