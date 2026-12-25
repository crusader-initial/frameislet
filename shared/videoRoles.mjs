// Wire modes, independent of graph persistence and UI. A connection may
// restrict a mode, but can never add a mode its serializer doesn't implement.
const modes = {
  auto: ['自动匹配', 'Auto'],
  text: ['文生视频', 'Text to video'],
  reference: ['全参考', 'References'],
  first: ['图生视频 · 首帧', 'First frame'],
  frames: ['首尾帧', 'First & last frames'],
  audio: ['音频驱动', 'Audio driven'],
  dialogue: ['多角色对白', 'Dialogue'],
  edit: ['视频编辑', 'Edit video'],
  extend: ['视频延长', 'Extend video'],
}
const labels = {
  auto: ['自动', 'Auto'],
  first: ['首帧', 'First frame'],
  last: ['尾帧', 'Last frame'],
  reference: ['参考图', 'Reference image'],
  video: ['视频参考', 'Reference video'],
  target: ['原始视频', 'Source video'],
  sound: ['声音参考', 'Sound reference'],
  portrait: ['人物图', 'Portrait'],
  pair: ['双人合照', 'Two-person portrait'],
  scene: ['场景参考', 'Scene'],
  style: ['风格参考', 'Style'],
  background: ['背景图', 'Background'],
  left: ['左侧人物对白', 'Left speaker'],
  right: ['右侧人物对白', 'Right speaker'],
  track: ['驱动音频', 'Soundtrack'],
}
for (let n = 1; n <= 4; n++) {
  labels['character' + n] = ['角色 ' + n, 'Character ' + n]
  labels['subject' + n] = ['主体 ' + n, 'Subject ' + n]
  labels['voice' + n] = ['绑定角色 ' + n, 'Voice ' + n]
  labels['speaker' + n] = ['绑定主体 ' + n, 'Subject ' + n + ' voice']
}

export const validMode = (name) => typeof name === 'string' && Object.hasOwn(modes, name)
export const validRole = (name) => typeof name === 'string' && Object.hasOwn(labels, name)
export function modeName(mode, english = false) {
  return validMode(mode) ? modes[mode][+english] : '—'
}
export function roleName(role, english = false) {
  return validRole(role) ? labels[role][+english] : '—'
}
function available(protocol) {
  switch (protocol) {
    case 'happywan':
      return ['text', 'first', 'frames', 'reference', 'edit', 'extend']
    case 'seedance':
      return ['text', 'first', 'frames', 'reference']
    case 'xyq':
      return ['text', 'reference']
    case 'siliconflow':
      return ['text', 'first', 'frames']
    case 'hailuo':
      return ['first']
    case 'ltx-fast':
      return ['first', 'frames']
    case 'ltx-fast-audio':
      return ['audio']
    case 'ltx-msr':
      return ['reference', 'dialogue']
    case 'wavespeed-infinitetalk':
    case 'wavespeed-longcat':
      return ['audio']
    case 'wavespeed-infinitetalk-multi':
    case 'wavespeed-longcat-multi':
      return ['dialogue']
    default:
      return ['reference']
  }
}
/** @param {string} protocol @param {{modes?:string[], maxVideos?:number, maxImages?:number, maxAudio?:number, maxReferences?:number}} [limits] */
export function modesFor(protocol, limits) {
  return available(protocol).filter((mode) => {
    if (limits?.modes && !limits.modes.includes(mode)) return false
    if (mode === 'frames' && (limits?.maxImages < 2 || limits?.maxReferences < 2)) return false
    if ((mode === 'extend' || mode === 'edit') && limits?.maxVideos === 0) return false
    if (
      mode === 'dialogue' &&
      protocol === 'ltx-msr' &&
      (limits?.maxImages < 2 || limits?.maxAudio < 2 || limits?.maxReferences < 4)
    )
      return false
    return true
  })
}
const kind = (refs, type) => refs.filter((r) => r.kind === type)
const multi = (p) => p?.startsWith('wavespeed-') && p.endsWith('-multi')
export function resolveMode(protocol, mode, refs) {
  if (mode && mode !== 'auto') return mode
  const choices = available(protocol)
  const media = refs.filter((r) => r.kind !== 'text')
  if (choices.includes('text') && !media.length) return 'text'
  if (choices.includes('first') && media.length === 1 && media[0].kind === 'image') return 'first'
  if (protocol === 'ltx-msr' && kind(media, 'audio').length === 2) return 'dialogue'
  if (choices.includes('reference')) return 'reference'
  if (choices.includes('frames') && media.length >= 2) return 'frames'
  return choices.find((key) => key !== 'text') || 'reference'
}
const numbered = (base, count) => Array.from({ length: Math.min(count, 4) }, (_, i) => base + (i + 1))

/** @returns {string[]} */
export function rolesFor(protocol, mode, refs, source) {
  const type = refs.find((ref) => ref.source === source)?.kind
  const active = resolveMode(protocol, mode, refs)
  const n = kind(refs, 'image').length
  if (!type || type === 'text' || active === 'text') return []
  if (protocol === 'ltx-msr') {
    if (type === 'image') return [...numbered('subject', n), ...(n > 1 ? ['background'] : [])]
    return type === 'audio' ? numbered('speaker', Math.min(n, 2)) : []
  }
  if (protocol?.startsWith('wavespeed-')) {
    if (type === 'image') return multi(protocol) ? ['pair'] : ['portrait']
    return type === 'audio' ? (multi(protocol) ? ['left', 'right'] : ['track']) : []
  }
  if (active === 'audio' && type === 'audio') return ['track']
  if (active === 'first') return type === 'image' ? ['first'] : []
  if (active === 'frames' || active === 'audio')
    return type === 'image' ? (n === 1 ? ['first'] : ['first', 'last']) : []
  if (type === 'video') return [active === 'edit' || active === 'extend' ? 'target' : 'video']
  if (active === 'extend') return []
  if (type === 'audio') return ['sound', ...numbered('voice', Math.min(n, 4))]
  return ['reference', ...numbered('character', Math.min(n, 4)), 'scene', 'style']
}

// Reserve explicit slots first. Setting the second image to first frame also
// moves the previous automatic first frame to the free slot. Two explicit
// selections for a single slot are a conflict, never silently overwritten.
/** @returns {Record<string,string>} */
export function resolveRoles(protocol, mode, refs, roles = {}, ltxBackground = false) {
  const result = Object.create(null)
  const media = refs.filter((r) => r.kind !== 'text')
  const images = kind(media, 'image')
  for (const { source } of media) {
    if (roles && Object.hasOwn(roles, source) && roles[source] !== 'auto') result[source] = roles[source]
  }
  const used = new Set(Object.values(result))
  if (
    protocol === 'ltx-msr' &&
    (ltxBackground || images.length === 5) &&
    images.length > 1 &&
    !used.has('background')
  ) {
    const free = images
      .slice()
      .reverse()
      .find((r) => !result[r.source])
    if (free) {
      result[free.source] = 'background'
      used.add('background')
    }
  }
  for (const { source } of media) {
    if (result[source]) continue
    const list = rolesFor(protocol, mode, refs, source)
    const first = list[0]
    if (!first) continue
    const slot = /^(subject|speaker|first|left)/.test(first)
    const role = slot ? list.find((r) => r !== 'background' && !used.has(r)) || first : first
    result[source] = role
    used.add(role)
  }
  return result
}

export function roleProblem(input, assets, protocol, limits) {
  const tagged = input.files.some((f) => f.role)
  if (!tagged && !input.videoMode && !limits?.modes) return ''
  const refs = input.files.map((f, i) => ({
    source: String(i),
    kind: assets.find((a) => a.id === f.id)?.kind,
    role: f.role,
  }))
  const mode = resolveMode(protocol, input.videoMode, refs)
  if (!modesFor(protocol, limits).includes(mode))
    return '当前模型不支持「' + modeName(mode) + '」，请调整生成模式'
  const images = kind(refs, 'image').length
  const videos = kind(refs, 'video').length
  const audio = kind(refs, 'audio').length
  if (mode === 'text' && refs.length) return '文生视频不使用参考素材，请移除连线或改用参考模式'
  if (mode === 'first' && (refs.length !== 1 || images !== 1)) return '首帧模式只接受一张图片'
  if (mode === 'frames' && (images !== 2 || refs.length !== 2))
    return '首尾帧模式需要两张图片，不能混用其他参考素材'
  if (mode === 'reference' && !images && !videos) return '全参考模式至少需要一张图片或一段视频'
  if (mode === 'edit' && videos !== 1) return '视频编辑需要一段原始视频'
  if (mode === 'extend' && (videos !== 1 || refs.length !== 1)) return '视频延长只接受一段原始视频'
  if (mode === 'dialogue' && protocol === 'ltx-msr' && (images < 2 || audio !== 2))
    return 'MSR 对白需要两张主体图和两段对应的参考音'
  if (!tagged) return ''
  const selected = Object.fromEntries(refs.filter((r) => r.role).map((r) => [r.source, r.role]))
  const resolved = resolveRoles(protocol, mode, refs, selected, input.ltxBackground)
  const assigned = new Set()
  for (const { source } of refs) {
    const role = resolved[source]
    if (!rolesFor(protocol, mode, refs, source).includes(role))
      return input.files[Number(source)].label + ' 的素材角色与当前模式不兼容，请调整用途'
    if (assigned.has(role) && !['reference', 'video', 'sound', 'scene', 'style'].includes(role))
      return roleName(role) + ' 只能绑定一份素材，请重新分配'
    assigned.add(role)
  }
  for (const role of assigned) {
    if (role.startsWith('voice') && !assigned.has('character' + role.slice(-1)))
      return '请先为图片指定角色 ' + role.slice(-1) + '，再绑定声音'
    if (role.startsWith('speaker') && !assigned.has('subject' + role.slice(-1)))
      return '请先为图片指定主体 ' + role.slice(-1) + '，再绑定参考音'
  }
  if (protocol === 'ltx-msr') {
    if (!!input.ltxBackground !== assigned.has('background')) return '背景图设置与素材用途不符，请确认背景图'
    for (let n = 1; n <= images - Number(input.ltxBackground || 0); n++)
      if (!assigned.has('subject' + n))
        return '请按顺序指定主体 1 至主体 ' + (images - Number(input.ltxBackground || 0))
  }
  return ''
}

// The generic reference APIs have no identity/scene slots. Express only the
// user's explicit bindings in the model prompt, never asset names or paths.
export function rolePrompt(input) {
  const lines = []
  for (const { role, label } of input.files || []) {
    if (!role || !/^(图|音频)\d+$/.test(label)) continue
    if (role === 'scene' || role === 'style') lines.push(label + '为' + roleName(role))
    else if (/^character[1-4]$/.test(role)) lines.push(label + '为' + roleName(role) + ' 的参考图')
    else if (/^voice[1-4]$/.test(role)) lines.push(label + '对应角色 ' + role.slice(-1) + ' 的声音')
  }
  return lines.length ? input.prompt + '\n\n' + lines.join('，') + '。' : input.prompt
}
