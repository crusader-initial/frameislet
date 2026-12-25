import { validId } from '../shared/graph.mjs'
import { providerFor, validateProviderConfig } from '../shared/providers.mjs'
import { videoLimits } from '../shared/protocols.mjs'
import { prepareHappyWan } from './happywan.mjs'

// Pin delivery hosts, never follow redirects or forward API authorization.
// LTX uses a shared GCS origin, so also require a signed object URL below.
const mediaHosts = {
  happywan: [
    'dashscope-result-bj.oss-cn-beijing.aliyuncs.com',
    'dashscope-result-bj.oss-accelerate.aliyuncs.com',
    'dashscope-result-sh.oss-cn-shanghai.aliyuncs.com',
    'dashscope-result-sh.oss-accelerate.aliyuncs.com',
    'dashscope-result-wlcb.oss-cn-wulanchabu.aliyuncs.com',
  ],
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
  wavespeed: ['cdn.wavespeed.ai', 'd1q70pf5vjeyhc.cloudfront.net', 'd2p7pge43lyniu.cloudfront.net'],
  ltx: ['storage.googleapis.com'],
}
const states = {
  happywan: {
    PENDING: 'queued',
    RUNNING: 'in_progress',
    SUCCEEDED: 'completed',
    FAILED: 'failed',
    CANCELED: 'failed',
    UNKNOWN: 'failed',
  },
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
  wavespeed: {
    created: 'queued',
    processing: 'in_progress',
    completed: 'completed',
    failed: 'failed',
    cancelled: 'failed',
    timeout: 'failed',
    deleted: 'failed',
  },
  ltx: { pending: 'queued', processing: 'in_progress', completed: 'completed', failed: 'failed' },
}
const fields = {
  happywan: 'task_id',
  seedance: 'id',
  hailuo: 'task_id',
  siliconflow: 'requestId',
  wavespeed: 'id',
  ltx: 'id',
}
const dashScopeErrors = {
  InvalidApiKey: '请管理员核对百炼 API Key 和地域',
  AccessDenied: '请管理员核对百炼业务空间及模型调用权限',
  Arrearage: '请管理员核对百炼账户余额',
  ModelNotFound: '请核对百炼地域和已开通的模型',
  InvalidParameter: '请检查素材格式、时长、画幅及生成参数',
  DataInspectionFailed: '内容未通过审核',
  InputDataInspectionFailed: '输入内容未通过审核',
  OutputDataInspectionFailed: '输出内容未通过审核',
}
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
function failureReason(family, data) {
  if (family === 'happywan') {
    if (data.status === 'UNKNOWN') return '任务不存在或已超过 24 小时查询期限'
    if (data.status === 'CANCELED') return '任务已取消'
    if (typeof data.code === 'string' && Object.hasOwn(dashScopeErrors, data.code))
      return dashScopeErrors[data.code]
  }
  if (data.status === 'expired') return '任务已过期'
  if (data.status === 'timeout') return '任务执行超时'
  if (data.status === 'deleted') return '任务已删除'
  if (family === 'ltx') {
    const reasons = {
      insufficient_funds_error: '账户余额不足',
      content_filtered_error: '内容未通过审核',
      invalid_request_error: '请检查素材格式、时长及生成参数',
      overloaded_error: '服务繁忙，未能按时启动任务',
      service_unavailable_error: '服务商未能读取素材',
    }
    const code = data.error?.type
    if (typeof code === 'string' && Object.hasOwn(reasons, code)) return reasons[code]
  }
  return '生成失败或任务已取消'
}

// Enforce bounds even for chunked or compressed responses. Never include an
// upstream body, URL, fetch exception or response headers in persistent jobs.
export async function read(response, limit) {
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

export async function send(url, options, timeout) {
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

function httpError(response, creating, videoId, status = response.status) {
  const reason = {
    400: '参数或素材被拒绝，请检查模型和画幅要求',
    401: '请管理员核对云端密钥',
    402: '请管理员核对云端账户余额',
    403: '请管理员确认已开通模型及调用权限',
    404: '未找到模型或任务',
    413: '请求过大，请减少参考素材或压缩文件',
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

// LTX does not publish a fixed bucket name. Accept only a direct GCS object
// with the signed-URL parameters, never the JSON API or a bucket listing.
// GCS validates the actual signature when serving the object.
function signedObject(url) {
  if (
    !/^\/[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]\/[^/]/.test(url.pathname) ||
    /^\/(?:storage|upload|download|batch)\//.test(url.pathname)
  )
    return false
  const p = url.searchParams
  return (
    (p.get('X-Goog-Algorithm') === 'GOOG4-RSA-SHA256' &&
      p.get('X-Goog-Credential') &&
      p.get('X-Goog-Date') &&
      p.get('X-Goog-Expires') &&
      p.get('X-Goog-SignedHeaders') &&
      p.get('X-Goog-Signature')) ||
    (p.get('GoogleAccessId') && p.get('Expires') && p.get('Signature'))
  )
}
function mediaURL(family, raw, key) {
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
    !mediaHosts[family].includes(url.hostname) ||
    (family === 'ltx' && !signedObject(url))
  ) {
    throw error('成片下载地址缺失或不受信任，请在服务商控制台按任务 ID 取回，勿重复生成', { terminal: true })
  }
  return url.href
}

const mediaTypes = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
}

// Only local data URIs produced by the adapter are valid inputs. Validate
// every file before sending the first one, even in a two-speaker request.
function localMedia(vendor, payload) {
  const wave = vendor.family === 'wavespeed'
  const names = wave
    ? ['image', ...(vendor.maxAudio === 2 ? ['left_audio', 'right_audio'] : ['audio'])]
    : [
        'image_uri',
        ...(Object.hasOwn(payload, 'last_frame_uri') ? ['last_frame_uri'] : []),
        ...(vendor.maxAudio ? ['audio_uri'] : []),
      ]
  return names.map((name) => {
    const uri = payload[name]
    const type = name.includes('audio') ? 'audio' : 'image'
    const head = typeof uri === 'string' && /^data:([a-z]+\/[a-z]+);base64,/.exec(uri)
    if (!head || !head[1].startsWith(type + '/') || !Object.hasOwn(mediaTypes, head[1]))
      throw error('请检查本地图片和音频格式')
    const encoded = uri.slice(head[0].length)
    if (!encoded || encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))
      throw error('参考素材编码无效')
    if (!wave && uri.length > (type === 'image' ? 7_000_000 : 15_000_000))
      throw error('LTX 参考图或音频编码后超过接口大小限制')
    return { name, type, mime: head[1], encoded }
  })
}

export function createCloudClient({ base, key, model, protocol }) {
  const vendor = providerFor(protocol)
  if (!vendor) throw error('未识别的云端视频协议')
  const family = vendor.family ?? protocol
  const strictJobs = family === 'ltx' || family === 'wavespeed' || family === 'happywan'
  const idField = fields[family]
  const invalid = validateProviderConfig({ base, key, model, protocol })
  const redact = (value) => (key ? String(value).replaceAll(key, '[已隐藏]') : String(value))
  const limits = () => videoLimits(protocol, model, base)
  const health = async () =>
    invalid
      ? { ok: false, endpoint: vendor.base, error: invalid }
      : { ok: true, configuredOnly: true, endpoint: base, model, limits: limits() }
  function beforeSend() {
    if (invalid) throw error(invalid, { terminal: true })
  }
  const safeId = (value) => {
    if (!strictJobs && typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
      value = String(value)
    return validId(value) && redact(value) === value ? value : undefined
  }
  async function api(path, body, creating = false, ms = 15000, resolveOss = false) {
    const headers = { Authorization: 'Bearer ' + key }
    if (typeof body === 'string') headers['Content-Type'] = 'application/json'
    if (family === 'happywan' && creating) {
      headers['X-DashScope-Async'] = 'enable'
      if (resolveOss) headers['X-DashScope-OssResourceResolve'] = 'enable'
    }
    const origin = family === 'happywan' ? base : vendor.base
    const res = await send(origin + path, { method: body ? 'POST' : 'GET', body, headers }, ms)
    let payload
    const raw = await read(res, metadata)
    try {
      payload = JSON.parse(raw.toString())
    } catch {}
    const data = family === 'wavespeed' ? payload?.data : family === 'happywan' ? payload?.output : payload
    const videoId = creating ? safeId(data?.[idField]) : undefined
    if (!res.ok) throw httpError(res, creating, videoId)
    if (family === 'happywan' && payload?.code) {
      const known = typeof payload.code === 'string' && Object.hasOwn(dashScopeErrors, payload.code)
      throw error('HappyWan · ' + (known ? dashScopeErrors[payload.code] : '请核对百炼控制台中的任务记录'), {
        videoId,
        terminal: creating && known && !videoId,
      })
    }
    if (family === 'wavespeed' && payload?.code !== 200) {
      const code = payload?.code
      if (Number.isInteger(code) && code >= 400 && code < 600) throw httpError(res, creating, videoId, code)
      throw error('WaveSpeed 未返回有效响应，请核对服务商控制台', { videoId })
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw error('云端未返回有效任务信息')
    if (family === 'happywan') data.status = data.task_status
    if (
      strictJobs &&
      (data.type === 'error' ||
        (data.error && (typeof data.status !== 'string' || states[family][data.status] !== 'failed')))
    )
      throw error('云端返回异常，请核对服务商控制台', { videoId })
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

  async function prepareMedia(init, timeout, checkAccess) {
    const { body } = init
    if (!strictJobs) return body
    try {
      if (family === 'happywan')
        return await prepareHappyWan(
          init,
          { base, key, model },
          { send, read, httpError, checkAccess },
          timeout,
        )
      const payload = JSON.parse(body)
      if (family === 'ltx' && (payload.model !== model || Buffer.byteLength(body) > 32_000_000))
        throw error('LTX 请求超出大小限制或模型不匹配')
      const files = localMedia(vendor, payload)
      // LTX supports inline data. WaveSpeed's documented binary upload
      // avoids sending references to a dynamic, signed storage origin.
      if (family === 'ltx') return body
      for (const { name, type, mime, encoded } of files) {
        checkAccess()
        const bytes = Buffer.from(encoded, 'base64')
        const form = new FormData()
        form.append('file', new Blob([bytes], { type: mime }), name + '.' + mediaTypes[mime])
        const uploaded = await api('/api/v3/media/upload/binary', form, false, timeout)
        if (
          (uploaded.type != null && uploaded.type !== type) ||
          (uploaded.size != null && uploaded.size !== bytes.length)
        )
          throw error('素材上传结果不一致')
        payload[name] = mediaURL(family, uploaded.download_url, key)
      }
      return JSON.stringify(payload)
    } catch (e) {
      // No generation POST has happened. Even an upload timeout is safe
      // to report as not submitted. Never echo a server body or parser error.
      if (e.accessChanged) throw e
      const detail = e.httpStatus ? e.message : '请检查素材格式、大小及上传服务'
      throw error(vendor.name + ' · 素材准备失败，未提交生成。' + detail, {
        terminal: true,
        retryAfter: e.retryAfter,
        httpStatus: e.httpStatus,
      })
    }
  }

  // Keep an accepted locator for one immediate download. On restart, expiry,
  // or a failed transfer, recover it by querying the same remote task again.
  const results = new Map()
  function query(id) {
    if (family === 'happywan') return api('/api/v1/tasks/' + id)
    if (family === 'hailuo') return api('/v1/query/video_generation?task_id=' + id)
    if (family === 'siliconflow') return api('/v1/video/status', JSON.stringify({ requestId: id }))
    if (family === 'wavespeed') return api('/api/v3/predictions/' + id + '/result')
    return api(vendor.path + '/' + id)
  }
  function resultAddress(data) {
    if (family === 'happywan') return data.video_url
    if (family === 'hailuo') return safeId(data.file_id)
    if (family === 'siliconflow') return data.results?.videos?.[0]?.url
    if (family === 'wavespeed') return Array.isArray(data.outputs) && data.outputs[0]
    if (family === 'ltx') return data.result?.video_url
    return data.content?.video_url
  }
  async function status(id) {
    results.delete(id)
    const data = await query(id)
    const received = data[idField]
    if ((strictJobs || received != null) && safeId(received) !== id)
      throw error('云端任务编号不匹配，已停止取回')
    const values = states[family]
    if (typeof data.status !== 'string' || !Object.hasOwn(values, data.status))
      throw error('云端返回未知任务状态，请核对原任务')
    const state = values[data.status]
    if (state === 'failed') {
      const reason = failureReason(family, data)
      throw error(vendor.name + ' · ' + reason + '，请按任务 ID 核对服务商控制台', {
        terminal: true,
        reportedFailure: true,
      })
    }
    if (state === 'completed') {
      const locator = resultAddress(data)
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
    const url = mediaURL(family, raw, key)
    const response = await send(url, { method: 'GET' }, timeout)
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw error('成片下载暂不可用，请重试取回原任务或前往服务商控制台', {
        retryAfter: retryDelay(response.headers.get('retry-after')),
      })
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
      // A revoked account may still finish retrieving an accepted job. Guard
      // each new upload and the paid submission, never the polling path.
      function checkAccess() {
        try {
          init.assertEnabled?.()
        } catch {
          throw error('当前账号、额度或空间权限已变更，未提交生成', { terminal: true, accessChanged: true })
        }
      }
      const body = await prepareMedia(init, ms, checkAccess)
      checkAccess()
      const data = await api(vendor.path, body, true, ms, !!init.videos?.length)
      const id = safeId(data[idField])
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
