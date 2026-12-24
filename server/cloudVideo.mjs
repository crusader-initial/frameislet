import { validId } from '../shared/graph.mjs'
import { providerFor, validateProviderConfig } from '../shared/providers.mjs'
import { videoLimits } from '../shared/protocols.mjs'

// Only provider-owned delivery hosts. Do not accept whole object storage
// domains, follow redirects or forward API authorization to media downloads.
const mediaHosts = {
  seedance: [
    'ark-content-generation-cn-beijing.tos-cn-beijing.volces.com',
    'ark-content-generation-v2-cn-beijing.tos-cn-beijing.volces.com',
  ],
  hailuo: [
    'video-product.cdn.minimax.io',
    'video-product.cdn.minimax.cn',
    'video-product.cdn.minimaxi.com',
    'filecdn.minimax.chat',
    'cdn.hailuoai.com',
    'public-cdn-video-data-algeng.oss-cn-wulanchabu.aliyuncs.com',
    'public-cdn-video-data-algeng.oss-cn-shanghai.aliyuncs.com',
    'algeng-video-infer.oss-cn-shanghai.aliyuncs.com',
  ],
  siliconflow: [
    'sf-maas-uat-prod.oss-cn-shanghai.aliyuncs.com',
    'sf-maas-prod.oss-cn-shanghai.aliyuncs.com',
    'cdn.siliconflow.cn',
  ],
}
const states = {
  seedance: {
    queued: 'queued',
    running: 'in_progress',
    succeeded: 'completed',
    failed: 'failed',
    cancelled: 'failed',
    canceled: 'failed',
    expired: 'failed',
  },
  hailuo: {
    Preparing: 'queued',
    Queueing: 'queued',
    Processing: 'in_progress',
    Success: 'completed',
    Fail: 'failed',
  },
  siliconflow: { InQueue: 'queued', InProgress: 'in_progress', Succeed: 'completed', Failed: 'failed' },
}
const fields = { seedance: 'id', hailuo: 'task_id', siliconflow: 'requestId' }
const maximum = 512 * 1024 ** 2
const metadata = 1024 ** 2
function error(message, properties = {}) {
  return Object.assign(new Error(message), properties)
}
function retryDelay(value) {
  if (!value) return
  const delay = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000)
  return Number.isSafeInteger(delay) && delay > 0 ? delay : undefined
}

// Enforce bounds even for chunked or compressed responses. Never include an
// upstream body, URL, fetch exception or response headers in persistent jobs.
async function read(response, limit) {
  const tooLarge = Number(response.headers.get('content-length')) > limit
  if (tooLarge) await response.body?.cancel().catch(() => {})
  const parts = []
  let total = 0
  if (!tooLarge && response.body) {
    try {
      for await (const bytes of response.body) {
        total += bytes.length
        if (total > limit) break
        parts.push(bytes)
      }
    } catch {
      throw error('云端响应中断，请检查网络后核对原任务')
    }
  }
  if (tooLarge || total > limit) {
    if (limit === maximum) throw error('云端成片超过 512 MiB，请在服务商控制台取回', { terminal: true })
    throw error('云端返回的任务信息过大，请核对服务商控制台')
  }
  return Buffer.concat(parts, total)
}

async function send(url, options, timeout) {
  try {
    return await fetch(url, {
      ...options,
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(timeout),
    })
  } catch (e) {
    throw error(e.name === 'TimeoutError' ? '云端请求超时' : '无法连接云端服务，请检查网络与重定向限制')
  }
}

function httpError(response, creating, videoId) {
  const status = response.status
  const reason = {
    400: '参数或素材被拒绝，请检查模型和画幅要求',
    401: '请管理员核对云端密钥',
    402: '请管理员核对云端账户余额',
    403: '请管理员确认已开通模型及调用权限',
    404: '未找到模型或任务',
    413: '请求过大，请减少参考图或压缩文件',
    422: '参数或素材不符合模型要求',
    429: '请求过于频繁或额度不足',
  }
  const rejected = Object.hasOwn(reason, status)
  return error('HTTP ' + status + ' · ' + (reason[status] || '云端服务未正常响应'), {
    httpStatus: status,
    videoId,
    retryAfter: retryDelay(response.headers.get('retry-after')),
    terminal: creating ? rejected && !videoId : [400, 404, 422].includes(status),
    missingJob: !creating && status === 404,
  })
}

function mediaURL(protocol, raw, key) {
  let url
  try {
    if (typeof raw === 'string' && raw.length <= 16384 && !/[\x00-\x20\\]/.test(raw)) {
      url = new URL(raw)
      if (raw.includes(key) || decodeURIComponent(raw).includes(key)) url = undefined
    }
  } catch {
    url = undefined
  }
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !mediaHosts[protocol].includes(url.hostname)
  ) {
    throw error('成片下载地址缺失或不受信任，请在服务商控制台按任务 ID 取回，勿重复生成', { terminal: true })
  }
  return url.href
}

export function createCloudClient({ base, key, model, protocol }) {
  const vendor = providerFor(protocol)
  if (!vendor) throw error('未识别的云端视频协议')
  const invalid = validateProviderConfig({ base, key, model, protocol })
  const redact = (value) => (key ? String(value).replaceAll(key, '[已隐藏]') : String(value))
  const limits = () => videoLimits(protocol)
  const health = async () =>
    invalid
      ? { ok: false, endpoint: vendor.base, error: invalid }
      : { ok: true, configuredOnly: true, endpoint: base, model, limits: limits() }
  function beforeSend() {
    if (invalid) throw error(invalid, { terminal: true })
  }
  const safeId = (value) => {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) value = String(value)
    return validId(value) && redact(value) === value ? value : undefined
  }
  async function api(path, body, creating = false, ms = 15000) {
    const headers = { Authorization: 'Bearer ' + key }
    if (body) headers['Content-Type'] = 'application/json'
    const res = await send(vendor.base + path, { method: body ? 'POST' : 'GET', body, headers }, ms)
    let data
    const raw = await read(res, metadata)
    try {
      data = JSON.parse(raw.toString())
    } catch {}
    const videoId = creating ? safeId(data?.[fields[protocol]]) : undefined
    if (!res.ok) throw httpError(res, creating, videoId)
    if (!data || typeof data !== 'object') throw error('云端未返回有效任务信息')
    if (protocol === 'hailuo' && data.base_resp && data.base_resp.status_code !== 0) {
      const code = data.base_resp.status_code
      const detail = {
        1002: '访问频率过高',
        1004: '请核对密钥',
        1008: '余额不足',
        1026: '输入内容未通过审核',
        1027: '输出内容未通过审核',
        2013: '请求参数不符合要求',
      }
      const known = Number.isInteger(code) && Object.hasOwn(detail, code)
      throw error('海螺 · ' + (known ? detail[code] : '请核对服务商控制台中的任务记录'), {
        videoId,
        terminal: creating ? known && !videoId : data.status === 'Fail',
        reportedFailure: !creating && data.status === 'Fail',
      })
    }
    return data
  }

  // Keep an accepted locator for one immediate download. On restart, expiry,
  // or a failed transfer, recover it by querying the same remote task again.
  const results = new Map()
  async function status(id) {
    results.delete(id)
    const data =
      protocol === 'hailuo'
        ? await api('/v1/query/video_generation?task_id=' + id)
        : protocol === 'siliconflow'
          ? await api('/v1/video/status', JSON.stringify({ requestId: id }))
          : await api(vendor.path + '/' + id)
    const received = data[fields[protocol]]
    if (received != null && safeId(received) !== id) throw error('云端任务编号不匹配，已停止取回')
    const values = states[protocol]
    if (typeof data.status !== 'string' || !Object.hasOwn(values, data.status))
      throw error('云端返回未知任务状态，请核对原任务')
    const state = values[data.status]
    if (state === 'failed') {
      const reason = data.status === 'expired' ? '任务已过期' : '生成失败或任务已取消'
      throw error(vendor.name + ' · ' + reason + '，请按任务 ID 核对服务商控制台', {
        terminal: true,
        reportedFailure: true,
      })
    }
    if (state === 'completed') {
      const locator =
        protocol === 'hailuo'
          ? safeId(data.file_id)
          : protocol === 'siliconflow'
            ? data.results?.videos?.[0]?.url
            : data.content?.video_url
      if (typeof locator === 'string' && locator.length <= 16384) {
        if (results.size >= 16) results.delete(results.keys().next().value)
        results.set(id, { locator, expires: Date.now() + 30000 })
      }
    }
    return { status: state }
  }
  async function download(id, timeout) {
    if (!(results.get(id)?.expires > Date.now())) await status(id)
    const result = results.get(id)
    results.delete(id)
    if (!result) throw error('尚未取得原任务成片，请稍后重试下载')
    const raw =
      protocol === 'hailuo'
        ? (await api('/v1/files/retrieve?file_id=' + result.locator)).file?.download_url
        : result.locator
    const url = mediaURL(protocol, raw, key)
    const response = await send(url, { method: 'GET' }, timeout)
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw error('成片下载暂不可用，请重试取回原任务或前往服务商控制台')
    }
    const bytes = await read(response, maximum)
    if (bytes.toString('ascii', 4, 8) !== 'ftyp') throw error('云端未返回有效 MP4，请核对原任务')
    return bytes
  }
  // Only the studio's virtual job operations are accepted here. No request
  // path, headers or origin from a browser are used to build a vendor request.
  async function request(path, init = {}, binary = false, ms = 120000) {
    beforeSend()
    if (path === '/jobs' && init.method === 'POST' && typeof init.body === 'string' && !binary) {
      const data = await api(vendor.path, init.body, true, ms)
      const id = safeId(data[fields[protocol]])
      if (!id) throw error('云端没有返回有效任务编号')
      return { id }
    }
    const match = typeof path === 'string' && /^\/jobs\/([a-zA-Z0-9_-]{1,160})(\/content)?$/.exec(path)
    if (!match || !safeId(match[1]) || !!match[2] !== binary || init.method)
      throw error('云端任务请求格式无效', { terminal: true })
    return binary ? download(match[1], ms) : status(match[1])
  }
  return { base, request, health, redact, limits, beforeSend }
}
