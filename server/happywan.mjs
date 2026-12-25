import { randomUUID } from 'node:crypto'
import { parseHappyBase, resolutionsFor, validPublicVideo } from '../shared/providers.mjs'

// https://help.aliyun.com/zh/model-studio/get-temporary-file-url
// Only these two regions support temporary OSS uploads. The policy endpoint
// requires the same account, region and model as the generation request.
const policyOrigins = {
  'cn-beijing': 'https://dashscope.aliyuncs.com',
  'ap-southeast-1': 'https://dashscope-intl.aliyuncs.com',
}
const formats = { 'video/mp4': 'mp4', 'video/quicktime': 'mov' }

function uploadForm(data, region, video, key) {
  const { upload_dir: dir, upload_host: host, max_file_size_mb: max } = data
  // DashScope assigns the bucket suffix. Accept only a bucket root on the
  // configured region's public OSS endpoint, with a private, write-once key.
  if (
    typeof host !== 'string' ||
    !/^https:\/\/dashscope-file-[a-z0-9-]{1,48}\.oss-[a-z0-9-]+\.aliyuncs\.com\/?$/.test(host) ||
    !new URL(host).hostname.endsWith('.oss-' + region + '.aliyuncs.com') ||
    typeof dir !== 'string' ||
    dir.length > 900 ||
    !/^dashscope-instant(?:\/[a-zA-Z0-9_-]+)+$/.test(dir) ||
    data.x_oss_object_acl !== 'private' ||
    ![true, 'true'].includes(data.x_oss_forbid_overwrite) ||
    (max != null && (!Number.isFinite(Number(max)) || Number(max) * 1024 ** 2 < video.size)) ||
    [host, dir, data.oss_access_key_id, data.signature, data.policy].some(
      (v) => typeof v !== 'string' || !v || /[\x00-\x20\x7f]/.test(v) || v.includes(key),
    )
  )
    throw Error('Invalid upload policy')

  const name = randomUUID() + '.' + formats[video.type]
  const object = dir + '/' + name
  const form = new FormData()
  form.append('OSSAccessKeyId', data.oss_access_key_id)
  form.append('Signature', data.signature)
  form.append('policy', data.policy)
  form.append('x-oss-object-acl', 'private')
  form.append('x-oss-forbid-overwrite', 'true')
  form.append('key', object)
  form.append('success_action_status', '200')
  form.append('file', video, name)
  return { host, form, object }
}

function inlineSize(type, url) {
  const audio = type === 'reference_audio'
  if (!audio && !['first_frame', 'last_frame', 'reference_image'].includes(type))
    throw Error('Unknown reference')
  const header = audio
    ? /^data:audio\/(?:wav|mp3);base64,/.exec(url)
    : /^data:image\/(?:png|jpeg|webp);base64,/.exec(url)
  if (!header) throw Error('Invalid inline media')
  const data = url.slice(header[0].length)
  const size = Buffer.byteLength(data, 'base64')
  if (
    !size ||
    (audio ? size > 15_000_000 : size >= 20 * 1024 ** 2) ||
    data.length % 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
  )
    throw Error('Invalid inline media')
  return size
}

// Validate every reference before requesting any temporary storage. Neither
// public HTTPS references nor browser-supplied OSS locators are fetched here.
export async function prepareHappyWan(
  { body, videos = [] },
  { base, key, model },
  { send, read, httpError, checkAccess },
  ms,
) {
  const { region } = parseHappyBase(base)
  const payload = JSON.parse(body)
  const { media = [] } = payload.input
  if (
    payload.model !== model ||
    !resolutionsFor('happywan', model).includes(payload.parameters.resolution.toLowerCase()) ||
    !Array.isArray(media) ||
    !Array.isArray(videos) ||
    media.length > 12 ||
    videos.length > 3
  )
    throw Error('Invalid request')
  const pending = []
  let total = 0
  for (const item of media) {
    const { type, url } = item
    if (typeof url !== 'string') throw Error('Invalid reference')
    if (type === 'reference_video') {
      if (validPublicVideo(url) && !url.includes(key) && !decodeURIComponent(url).includes(key)) continue
      const video = videos[pending.length]
      if (
        !Object.hasOwn(policyOrigins, region) ||
        url !== 'local-video:' + pending.length ||
        !(video instanceof Blob) ||
        !Object.hasOwn(formats, video.type) ||
        !video.size ||
        video.size > 15 * 1024 ** 2
      )
        throw Error('Invalid video')
      pending.push({ item, video })
      total += video.size
    } else total += inlineSize(type, url)
    if (total > 32 * 1024 ** 2) throw Error('Upload too large')
  }
  if (pending.length !== videos.length) throw Error('Unmatched videos')
  if (!pending.length) return body
  const api = policyOrigins[region] + '/api/v1/uploads?action=getPolicy&model=' + encodeURIComponent(model)
  for (const { item, video } of pending) {
    checkAccess()
    const response = await send(
      api,
      {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      },
      15000,
    )
    const bytes = await read(response, 128 * 1024)
    if (!response.ok) throw httpError(response, false)
    const { host, form, object } = uploadForm(JSON.parse(bytes.toString()).data, region, video, key)
    // Never send the API key to OSS. The policy is a single-purpose credential.
    checkAccess()
    const upload = await send(host, { method: 'POST', body: form }, ms)
    await upload.body?.cancel().catch(() => {})
    if (upload.status !== 200) throw httpError(upload, false)
    item.url = 'oss://' + object
  }
  return JSON.stringify(payload)
}
