import { prepareXyq } from './xyq.mjs'
import { prepareComfy } from './comfy.mjs'
import { providerFor, providerPayload, validPublicVideo, validSeedanceVideo } from '../shared/providers.mjs'
import { openAsBlob } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fields, fileKey } from '../shared/graph.mjs'
import { gatewayPayload, jsonImageLimit, videoProtocols } from '../shared/protocols.mjs'
import { fail } from './store.mjs'
import { remapKeys } from '../shared/videoLimits.mjs'

// Adapters can pass on a validated video reference, never fetch it. The
// transport owns credentials, origins, redirects, deadlines and downloads.
const adapters = {
  h3: async ({ input, files, model, pathFor }) => {
    const form = new FormData()
    const field = fileKey(files)
    for (const asset of files) {
      const data = await readFile(pathFor(asset))
      form.append(field, new Blob([data], { type: asset.mime }), asset.name)
    }
    for (const [k, v] of Object.entries(fields(input))) form.append(k, v)
    if (model) form.append('model', model)
    return { method: 'POST', body: form }
  },
  'frameislet-json': async ({ input, files, model, pathFor }) => {
    let total = 0
    const references = []
    for (const [i, asset] of files.entries()) {
      const data = await readFile(pathFor(asset))
      total += data.length
      if (total > jsonImageLimit) fail('FrameIslet JSON 参考图总大小不能超过 16 MiB')
      references.push({ label: input.files[i].label, mime: asset.mime, b64_json: data.toString('base64') })
    }
    return {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(gatewayPayload(input, model, references)),
    }
  },
}
export function videoAdapter(protocol) {
  if (typeof protocol !== 'string' || !Object.hasOwn(videoProtocols, protocol)) fail('未识别的视频协议')
  const { fallback, path, plugin } = videoProtocols[protocol]
  if (protocol === 'xyq') return { fallback, path: '/jobs', prepare: prepareXyq }
  if (protocol === 'ltx-msr') return { fallback, path, prepare: prepareComfy }
  if (providerFor(protocol))
    return {
      fallback,
      path: '/jobs',
      async prepare({ input, files, model, pathFor }) {
        const urls = []
        const videos = []
        const multimodal = protocol === 'happywan' || protocol === 'seedance'
        let size = 0
        for (const [index, file] of files.entries()) {
          if (multimodal && file.kind === 'video') {
            // A removed mapping must never turn a waiting URL-only job
            // into a local file upload without another review.
            if (input.files?.[index]?.mappingId !== file.mappingId)
              fail('排队期间参考视频绑定已变化，请核对后重新提交')
            if (!['video/mp4', 'video/quicktime'].includes(file.mime)) fail('参考视频请使用 MP4 或 MOV')
            if (protocol === 'seedance') {
              if (!validSeedanceVideo(file.seedanceVideo)) fail('请绑定方舟素材 ID 或公开 HTTPS 视频地址')
              urls.push(file.seedanceVideo)
            } else if (file.happywanVideo) {
              if (!validPublicVideo(file.happywanVideo)) fail('请检查百炼参考视频的公开 HTTPS 地址')
              urls.push(file.happywanVideo)
            } else {
              // Keep local videos out of the JSON. The transport streams each
              // blob to temporary OSS and replaces its marker before submission.
              const blob = await openAsBlob(pathFor(file), { type: file.mime })
              size += blob.size
              if (!blob.size || blob.size > 15 * 1024 ** 2 || size > 32 * 1024 ** 2)
                fail('参考视频为空或超过云端上传限制')
              urls.push('local-video:' + videos.length)
              videos.push(blob)
            }
            continue
          }
          const data = await readFile(pathFor(file))
          size += data.length
          if (data.length >= 20 * 1024 ** 2 || size > 32 * 1024 ** 2) fail('参考素材超过云端上传限制')
          if (multimodal && file.kind === 'audio' && data.length > 15_000_000)
            fail('参考音频超过 15 MB，请先压缩')
          const mime = multimodal && file.mime === 'audio/mpeg' ? 'audio/mp3' : file.mime
          urls.push('data:' + mime + ';base64,' + data.toString('base64'))
        }
        return {
          method: 'POST',
          ...(videos.length ? { videos } : {}),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            providerPayload(
              protocol,
              input,
              model,
              urls,
              files.map((file) => file.kind),
            ),
          ),
        }
      },
    }
  const base = adapters[plugin?.codec || protocol]
  if (!base) fail('未识别的视频协议')
  if (!plugin) return { fallback, path, prepare: base }
  return {
    fallback,
    path,
    normalize(data) {
      if (!data || typeof data !== 'object') return data
      const read = (k) => data[plugin.response[k] || k]
      return {
        ...data,
        id: read('id'),
        status: data.status === 'failed' ? 'failed' : read('status'),
        progress: read('progress'),
      }
    },
    async prepare(args) {
      const init = await base(args)
      if (plugin.codec === 'frameislet-json') {
        return { ...init, body: JSON.stringify(remapKeys(JSON.parse(init.body), plugin.request)) }
      }
      const body = new FormData()
      for (const [key, value] of init.body) body.append(plugin.request[key] || key, value)
      return { ...init, body }
    },
  }
}
