import { providerFor, providerIds } from './providers.mjs'

// One account can back several protocols. In particular, LTX I2V and A2V
// have the same API model ID but require different payloads and endpoints.
const labels = {
  xyq: ['小云雀积分', 'Xiaoyunque credits'],
  happywan: ['阿里云百炼 · HappyWan', 'Alibaba Cloud Model Studio · HappyWan'],
  seedance: ['即梦 · 火山方舟 Seedance', 'Volcengine Ark · Seedance'],
  hailuo: [
    'MiniMax · 海螺',
    'MiniMax · Hailuo',
    'https://platform.minimax.cn/user-center/basic-information/interface-key',
  ],
  siliconflow: ['硅基流动', 'SiliconFlow', 'https://cloud.siliconflow.cn/account/ak'],
  wavespeed: ['WaveSpeed', 'WaveSpeed'],
  ltx: ['Lightricks · LTX', 'Lightricks · LTX'],
}

const modelNames = {
  'seedance2.0_vision': 'Seedance 2.0',
  'seedance2.0_fast_vision': 'Seedance 2.0 Fast',
  'Seedance_2.0_mini': 'Seedance 2.0 Mini',
  'Seedance_2.0_mini_lite': 'Seedance 2.0 Mini Lite',
  'Seedance_2.5': 'Seedance 2.5',
  'doubao-seedance-2-0-260128': 'Seedance 2.0 · 260128',
  'doubao-seedance-2-0-fast-260128': 'Seedance 2.0 Fast · 260128',
  'doubao-seedance-2-0-mini-260615': 'Seedance 2.0 Mini · 260615',
  happywan: 'HappyWan',
  'happywan-prime': 'HappyWan Prime',
  'happywan-prime-us': 'HappyWan Prime US',
  'MiniMax-Hailuo-2.3': 'Hailuo 2.3',
  'MiniMax-Hailuo-2.3-Fast': 'Hailuo 2.3 Fast',
  'MiniMaxAI/MiniMax-H3': 'MiniMax H3',
}

/** @typedef {{ protocol: string, model: string, name: string, english: string }} AccountModel */
/** @type {Array<{id: string, name: string, english: string, keyUrl: string, models: AccountModel[]}>} */
export const accountProviders = Object.entries(labels).map(([id, [name, english, url]]) => {
  const protocols = providerIds.filter((p) => (providerFor(p).family || p) === id)
  const keyUrl = url || providerFor(protocols[0]).keyUrl
  const models = protocols.flatMap((protocol) => {
    const preset = providerFor(protocol)
    return preset.models.map((model) => {
      const label = modelNames[model] || preset.name
      if (preset.family === 'wavespeed') {
        const pair = preset.maxAudio === 2
        return {
          protocol,
          model,
          name: label + (pair ? ' · 双人' : ' · 单人'),
          english: label + (pair ? ' · Two speakers' : ' · One speaker'),
        }
      }
      if (preset.family === 'ltx') {
        return {
          protocol,
          model,
          name: label + (preset.maxAudio ? ' · 音频驱动' : ' · 图生视频'),
          english: label,
        }
      }
      return { protocol, model, name: label, english: label }
    })
  })
  return { id, name, english, keyUrl, models }
})
