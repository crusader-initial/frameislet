import { modesFor } from './videoRoles.mjs'
import { videoLimits } from './protocols.mjs'
import { restrict } from './videoLimits.mjs'

// Profile limits may narrow a real wire format, never grant unsupported input types.
export function customizable(protocol = 'h3') {
  return ['h3', 'frameislet-json', 'ltx-msr'].includes(protocol) || protocol.startsWith('local-')
}
export function allowedModes(protocol) {
  return modesFor(protocol)
}
/** @param {{protocol?:string,model?:string,base?:string,capabilities?:Record<string,unknown>}} profile */
export function profileLimits({ protocol = 'h3', model = '', base = '', capabilities }) {
  const original = videoLimits(protocol, model, base)
  if (capabilities === undefined) return original
  if (
    !customizable(protocol) ||
    !capabilities ||
    typeof capabilities !== 'object' ||
    Array.isArray(capabilities)
  )
    throw Error('该协议不支持自定义能力或配置格式无效')
  const { modes, ...fields } = capabilities
  const limits = restrict(original, fields)
  if (modes !== undefined) {
    if (
      !Array.isArray(modes) ||
      !modes.length ||
      new Set(modes).size !== modes.length ||
      modes.some((mode) => !allowedModes(protocol).includes(mode))
    )
      throw Error('请选择协议支持的生成模式')
    if (
      modes.includes('dialogue') &&
      (limits.maxAudio < 2 || limits.maxImages < 2 || limits.maxReferences < 4)
    )
      throw Error('多人对白需要两张主体图和两段声音')
    limits.modes = [...modes]
  }
  if (fields.resolutions !== undefined && !original.resolutions) throw Error('该协议不支持指定分辨率')
  if (protocol === 'ltx-msr' && !limits.maxImages) throw Error('LTX MSR 需要至少一张主体图')
  return limits
}
