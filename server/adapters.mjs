import { providerFor, providerPayload } from '../shared/providers.mjs'
import { readFile } from 'node:fs/promises'
import { fields, fileKey } from '../shared/graph.mjs'
import { gatewayPayload, jsonImageLimit, videoProtocols } from '../shared/protocols.mjs'
import { fail } from './store.mjs'
import { remapKeys } from '../shared/videoLimits.mjs'

// Adapters do not receive credentials or remote URLs. The transport owns the
// configured origin, authorization, redirects, deadlines and download path.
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
  if (providerFor(protocol))
    return {
      fallback,
      path: '/jobs',
      async prepare({ input, files, model, pathFor }) {
        const urls = []
        let size = 0
        for (const file of files) {
          const data = await readFile(pathFor(file))
          size += data.length
          if (data.length >= 20 * 1024 ** 2 || size > 32 * 1024 ** 2) fail('参考图超过云端上传限制')
          urls.push('data:' + file.mime + ';base64,' + data.toString('base64'))
        }
        return {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(providerPayload(protocol, input, model, urls)),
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
