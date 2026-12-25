import { openAsBlob } from 'node:fs'
import { validId } from '../shared/graph.mjs'
import { videoLimits, videoProblem } from '../shared/protocols.mjs'
import { providerFor, validXyqTeamId, validateProviderConfig, xyqPayload } from '../shared/providers.mjs'
import { read, send } from './cloudVideo.mjs'

// Access-key protocol used by @pippit-dev/cli 1.0.58. No cookies, executable,
// CLI credential store or machine-wide default space are consulted.
const vendor = providerFor('xyq')
const skill = '/api/biz/v1/skill/'
const submit =
  vendor.path +
  '?' +
  new URLSearchParams({
    babi_param: JSON.stringify({
      scene_lv1: 'ai_agent',
      scene_lv2: 'front_tool',
      tool_id: 'instant_video',
      tab_name: 'other',
      edit_type: 'instant_video',
      enter_from: 'skill',
    }),
  })
const teamList = skill + 'get_lite_team_list'
const catalog = skill + 'get_available_model_list'
const balance = skill + 'get_credit_balance'
const query = skill + 'get_thread'
const upload = skill + 'upload_file'
const allowed = new Set([teamList, catalog, balance, query, upload, submit, skill + 'run_credit_list'])
const problem = (message, extra) => Object.assign(Error('小云雀 · ' + message), { status: 502, ...extra })
const rejected = (message) => problem(message, { terminal: true })
const invalid = () => problem('返回数据不完整，请核对小云雀任务记录')

function deadline(ms) {
  const end = Date.now() + ms
  return () => {
    const left = end - Date.now()
    if (left <= 0) throw rejected('准备请求超时，未提交生成')
    return left
  }
}

// The local job API has a single URL-safe ID. Both provider IDs may contain
// underscores, so store the thread length rather than splitting on a delimiter.
export function encodeXyqId(threadId, runId) {
  if (!validId(threadId) || !validId(runId)) return
  const id = threadId.length + '_' + threadId + '_' + runId
  if (validId(id)) return id
}
export function decodeXyqId(id) {
  if (!validId(id)) return
  const prefix = /^([1-9]\d{0,2})_/.exec(id)
  if (!prefix) return
  const end = prefix[0].length + Number(prefix[1])
  const threadId = id.slice(prefix[0].length, end)
  const runId = id.slice(end + 1)
  if (encodeXyqId(threadId, runId) === id) return { threadId, runId }
}

function reason(message) {
  if (typeof message !== 'string') return
  if (/积分不足|余额不足|积分不够|insufficient (credit|balance)/i.test(message))
    return '所选空间积分不足，请充值或切换空间'
  if (/未登录|登录失效|权限|授权|access[_ ]?key|forbidden|unauthorized/i.test(message))
    return '请核对 Access Key、空间与模型使用权限'
  if (/审核|违规|敏感|拦截/.test(message)) return '请检查提示词及素材是否符合平台要求'
  if (/频繁|限流/.test(message)) return '请求过于频繁，请稍后重试'
}
function runFailed(message) {
  return problem(reason(message) || '创作失败、取消或中断，请核对原任务', {
    terminal: true,
    reportedFailure: true,
  })
}

// Never expose remote error text, signed URLs, headers or JSON parser errors.
// Only a confirmed rejection is terminal on submission. All other failures
// go through the studio's uncertain-submission flow without another POST.
export async function xyqPost({ key, teamId }, path, body, timeout = 15000) {
  const multipart = body instanceof FormData
  if (!allowed.has(path) || (path === upload) !== multipart) throw rejected('请求格式无效')
  if (typeof key !== 'string' || !key || key.length > 4096 || /[^\x21-\x7e]/.test(key))
    throw problem('请填写 Access Key', { status: 400, terminal: true })
  if (!validXyqTeamId(teamId)) throw problem('请选择个人或团队空间', { status: 400, terminal: true })
  const headers = { Authorization: 'Bearer ' + key, Accept: 'application/json' }
  if (teamId !== '0') headers['X-Team-Id'] = teamId
  if (path !== upload) headers['Content-Type'] = 'application/json'
  const payload = path === upload ? body : JSON.stringify(body)
  const res = await send(vendor.base + path, { method: 'POST', headers, body: payload }, timeout)
  const raw = await read(res, 4 * 1024 ** 2)
  let result
  try {
    result = JSON.parse(raw.toString())
  } catch {}
  const { ret, data, errmsg } = result ?? {}
  const run = data?.run
  const id = path === submit && encodeXyqId(run?.thread_id, run?.run_id)
  const accepted = id && !id.includes(key) ? { videoId: id } : {}
  if (!res.ok) {
    const detail = {
      400: '请检查生成参数和空间',
      401: 'Access Key 无效或已过期',
      402: '请核对所选空间积分余额',
      403: '请核对空间和模型权限',
      413: '参考素材过大',
      422: '请检查素材及生成参数',
      429: '请求过于频繁，请稍后重试',
    }
    const delay = Number(res.headers.get('retry-after'))
    throw problem('HTTP ' + res.status + ' · ' + (detail[res.status] || '服务异常，请核对原任务'), {
      httpStatus: res.status,
      terminal: path === submit && !run && Object.hasOwn(detail, res.status),
      ...accepted,
      ...(Number.isSafeInteger(delay) && delay > 0 && { retryAfter: delay }),
    })
  }
  if (ret == null) throw invalid()
  if (ret !== '0' && ret !== 0) {
    // A nonzero get_thread may still carry the exact run. A generic
    // "获取会话信息失败" is a lookup error and does not mean generation failed.
    const runs = data?.thread?.run_list
    if (path === query && Array.isArray(runs) && runs.some((run) => run?.run_id === body.run_id)) return data
    if (
      path === query &&
      (ret === '5' || ret === 5) &&
      typeof errmsg === 'string' &&
      /^(创作失败($|：)|创作已取消$)/.test(errmsg.trim())
    )
      throw runFailed(errmsg)
    const message = reason(errmsg)
    throw problem(message || '请求未获确认，请检查空间权限和任务记录', {
      terminal: path === submit && !!message && !run,
      ...accepted,
    })
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid()
  return data
}

export async function listXyqSpaces({ key }) {
  const spaces = new Map([['0', '个人空间']])
  const seen = new Set()
  const remaining = deadline(15000)
  let cursor = '0'
  do {
    if (seen.has(cursor) || seen.size >= 20) throw problem('团队列表翻页异常，请稍后重试')
    seen.add(cursor)
    const page = await xyqPost({ key, teamId: '0' }, teamList, { cursor, count: 100 }, remaining())
    const rows = page.team_info_list ?? []
    if (!Array.isArray(rows) || rows.length > 100) throw invalid()
    for (const row of rows) {
      const id = row?.team_id
      if (!validXyqTeamId(id) || id === '0' || id.includes(key)) throw invalid()
      const name = typeof row.team_name === 'string' ? row.team_name.trim() : ''
      const safe = name && !name.includes(key) && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)
      spaces.set(id, safe ? name.slice(0, 100) : '团队空间')
    }
    if (!page.has_more) break
    cursor = page.next_cursor
    if (typeof cursor !== 'string' || !cursor || cursor.length > 2048) throw invalid()
  } while (true)
  return Array.from(spaces, ([id, name]) => ({ id, name }))
}

export async function xyqBalance(config) {
  const { total_remain_amount: value } = await xyqPost(config, balance, {})
  if (
    !((typeof value === 'string' && /^-?\d+$/.test(value)) || typeof value === 'number') ||
    !Number.isSafeInteger(Number(value))
  )
    throw problem('未取得有效积分余额，请稍后刷新')
  return Number(value)
}

export async function xyqModels(config) {
  const scene = 'web_turbo_video_generator'
  const data = await xyqPost(config, catalog, { scene, source_model_key: '' })
  if (data.scene !== scene || !Array.isArray(data.config?.models)) throw invalid()
  return vendor.models.filter((model) =>
    data.config.models.some((entry) => entry?.key === model && entry.kind === 'video'),
  )
}

const formats = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'audio/wav': 'wav',
  'audio/mpeg': 'mp3',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
}
const prepared = Symbol('xyq')

// Validate all local references, including the real file lengths, before
// uploading any bytes. Never send asset names, public URL bindings or paths.
export async function prepareXyq({ input, files, model, pathFor }) {
  if (
    !vendor.models.includes(model) ||
    files.length !== input.files.length ||
    files.some((file, i) => file?.id !== input.files[i].id)
  )
    throw rejected('模型或素材已变化，请重新确认')
  const problem = videoProblem(input, files, 'xyq', videoLimits('xyq', model))
  if (problem) throw rejected(problem)
  const media = []
  for (const file of files) {
    if (!Object.hasOwn(formats, file.mime) || !file.mime.startsWith(file.kind + '/'))
      throw rejected('请检查参考素材格式')
    const blob = await openAsBlob(pathFor(file), { type: file.mime }).catch(() => undefined)
    if (!blob?.size || blob.size !== file.size) throw rejected('本地素材已变化，请检查后再提交')
    media.push(blob)
  }
  return { method: 'POST', [prepared]: { model, input, media } }
}

async function create(config, init, timeout) {
  const request = init[prepared]
  if (!request || request.model !== config.model) throw rejected('请重新确认模型与素材')
  const { media, input } = request
  const ids = []
  const remaining = deadline(timeout)
  function checkAccess() {
    try {
      init.assertEnabled?.()
    } catch {
      throw rejected('当前账号、额度或空间权限已变更，未提交生成')
    }
  }
  for (const [index, blob] of media.entries()) {
    checkAccess()
    const form = new FormData()
    form.append('file', blob, 'reference-' + (index + 1) + '.' + formats[blob.type])
    try {
      const { pippit_asset_id: id } = await xyqPost(config, upload, form, remaining())
      if (typeof id !== 'string' || !/^[\w:.-]{1,256}$/.test(id) || id.includes(config.key)) throw invalid()
      ids.push(id)
    } catch {
      throw rejected('第 ' + (index + 1) + ' 份素材上传未确认，未提交生成。请核对空间和网络')
    }
  }
  const body = xyqPayload(
    input,
    config.model,
    ids,
    media.map((v) => v.type.split('/')[0]),
  )
  checkAccess()
  const { run } = await xyqPost(config, submit, body, remaining())
  const id = encodeXyqId(run?.thread_id, run?.run_id)
  if (!id || id.includes(config.key)) throw invalid()
  return { id }
}

function videoUrl(run) {
  if (!Array.isArray(run.entry_list)) return
  for (const entry of run.entry_list) {
    const content = entry?.artifact?.content
    if (!Array.isArray(content)) continue
    for (const item of content) {
      if (item?.sub_type !== 'biz/x_data_video') continue
      let data = item.data
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data)
        } catch {
          continue
        }
      }
      const url = data?.video?.download_url
      if (typeof url === 'string' && url.length <= 16384) return url
    }
  }
}

function deliveryURL(raw, key) {
  try {
    if (
      raw &&
      !/[\x00-\x20\x7f\\]/.test(raw) &&
      !raw.includes(key) &&
      !decodeURIComponent(raw).includes(key)
    ) {
      const url = new URL(raw)
      const cdn =
        /^(?:v\d+[a-z0-9-]*\.(?:vlabvod|bytevcloud|douyinvod|jianying|xiaoyunque)\.com|everphoto-media\.jianying\.com)$/
      if (
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.port &&
        !url.hash &&
        url.pathname !== '/' &&
        cdn.test(url.hostname)
      )
        return url.href
    }
  } catch {}
  throw rejected('成片下载地址缺失或不受信任，请从小云雀取回原成片，勿重复生成')
}

export function createXyqClient({ key, teamId, base, model, protocol }) {
  const config = { key, teamId, base, model, protocol }
  const redact = (value) => (key ? String(value).replaceAll(key, '[已隐藏]') : String(value))
  const limits = () => videoLimits('xyq', model)
  function beforeSend() {
    if (protocol !== 'xyq' || !validXyqTeamId(teamId)) throw rejected('请确认小云雀空间')
    const error = validateProviderConfig(config)
    if (error) throw rejected(error)
  }
  let checked = 0
  let models
  async function health() {
    try {
      beforeSend()
      if (!models || Date.now() - checked >= 300000) {
        models = await xyqModels(config)
        checked = Date.now()
      }
      if (!models.includes(model)) throw problem('当前账号未列出此模型，请检查模型和会员权限')
      return { ok: true, endpoint: base, model, models, modelListed: true, limits: limits() }
    } catch (e) {
      return { ok: false, endpoint: vendor.base, error: redact(e.message) }
    }
  }
  const results = new Map()
  async function status(id) {
    results.delete(id)
    const { threadId, runId } = decodeXyqId(id)
    const { thread } = await xyqPost(config, query, { thread_id: threadId, run_id: runId })
    if (!Array.isArray(thread?.run_list) || (thread.thread_id && thread.thread_id !== threadId))
      throw problem('会话不匹配，请核对原任务')
    const run = thread.run_list.find((v) => v?.run_id === runId)
    if (!run) throw problem('尚未查到对应任务，请核对原任务')
    if (run.state === 1) return { status: 'queued' }
    if ([2, 7, 8].includes(run.state)) return { status: 'in_progress' }
    if ([4, 5, 9].includes(run.state)) throw runFailed(run.fail_reason?.message ?? run.error_message)
    // A manual step in Xiaoyunque requires the queue to pause polling.
    if (run.state === 6) throw problem('任务需要补充信息，请在小云雀中处理后继续查询', { retryAfter: 120 })
    if (run.state !== 3) throw problem('任务状态未知，请核对原任务')
    if (results.size >= 16) results.delete(results.keys().next().value)
    results.set(id, { url: videoUrl(run), expires: Date.now() + 30000 })
    return { status: 'completed' }
  }
  async function download(id, timeout) {
    if (!(results.get(id)?.expires > Date.now())) await status(id)
    const result = results.get(id)
    results.delete(id)
    if (!result) throw problem('成片尚未就绪，请稍后重试取回原任务')
    const response = await send(deliveryURL(result.url, key), { method: 'GET' }, timeout)
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw problem('成片下载暂不可用，请稍后重试取回原任务')
    }
    const bytes = await read(response, 512 * 1024 ** 2)
    if (bytes.toString('ascii', 4, 8) !== 'ftyp') throw problem('没有收到有效 MP4，请核对原任务')
    return bytes
  }
  async function request(path, init = {}, binary = false, ms = 120000) {
    beforeSend()
    if (path === '/jobs' && init.method === 'POST' && !binary) return create(config, init, ms)
    const match = typeof path === 'string' && /^\/jobs\/([\w-]{1,160})(\/content)?$/.exec(path)
    if (!match || !decodeXyqId(match[1]) || !!match[2] !== binary || init.method)
      throw rejected('请检查任务编号和请求格式')
    return binary ? download(match[1], ms) : status(match[1])
  }
  return { base, request, health, redact, limits, beforeSend }
}
