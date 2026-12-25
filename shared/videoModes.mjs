import { assemble, edge, generator, inputs, node, uid } from './graph.mjs'
import { videoProblem } from './protocols.mjs'
import { profileLimits } from './profileLimits.mjs'
import { modeName, modesFor, resolveMode, resolveRoles, roleName, rolesFor } from './videoRoles.mjs'

export { modeName, modesFor, resolveMode, resolveRoles, roleName, rolesFor }

/** @typedef {import('../src/model').Graph} Graph */
/** @typedef {import('../src/model').Asset} Asset */
/** @typedef {import('../src/model').Run} Run */
/** @typedef {import('../src/model').Connection} Connection */
/** @typedef {import('../src/model').VideoLimits} Limits */

function shot(graph, id) {
  const source = graph.nodes.find((n) => n.id === id && n.data.kind === 'generate')
  if (!source) throw Error('生成卡已经移除，请重新选择')
  return source
}

// A blank prompt is a normal state during model selection. Still check media,
// dimensions and bindings now. The submission check always uses the real prompt.
/** @param {Graph} graph @param {string} nodeId @param {Asset[]} assets @param {Run[]} runs
 * @param {Connection} connection @param {Limits=} limits @param {Connection=} previousConnection
 * @returns {{error:string, warning:string, mode:string, roles:Record<string,string>}} */
export function compatibility(graph, nodeId, assets, runs, connection, limits, previousConnection) {
  const data = shot(graph, nodeId).data
  const refs = inputs(graph, nodeId, assets, runs)
  const protocol = connection.protocol || 'h3'
  const input = assemble(graph, nodeId, assets, runs, protocol)
  const mode = resolveMode(protocol, data.videoMode, refs)
  const roles = resolveRoles(protocol, mode, refs, data.videoRoles, data.ltxBackground)
  const warnings = []
  if (!input.prompt) warnings.push('生成前请填写提示词')
  const error = videoProblem(
    { ...input, prompt: input.prompt || '…' },
    assets,
    protocol,
    limits || profileLimits(connection),
  )
  if (previousConnection) {
    const old = previousConnection.protocol || 'h3'
    const prior = resolveRoles(old, data.videoMode, refs, data.videoRoles, data.ltxBackground)
    const changes = refs.filter(
      (r) => prior[r.source] && roles[r.source] && prior[r.source] !== roles[r.source],
    )
    if (changes.length)
      warnings.push(
        changes
          .map((r) => r.label + ' ' + roleName(prior[r.source]) + ' → ' + roleName(roles[r.source]))
          .join('，'),
      )
  }
  if (mode === 'edit') warnings.push('编辑输出的时长、画幅跟随原视频')
  if (mode === 'extend') warnings.push('请在提示词中指定延长方向，画幅跟随原视频')
  return { error, warning: warnings.join('。'), mode, roles }
}

function fitRefs(protocol, mode, refs, limits) {
  const max = { image: limits.maxImages, video: limits.maxVideos, audio: limits.maxAudio }
  if (mode === 'text') return []
  if (mode === 'first' || mode === 'frames')
    Object.assign(max, { image: mode === 'first' ? 1 : 2, video: 0, audio: 0 })
  if (mode === 'edit') max.video = 1
  if (mode === 'extend') Object.assign(max, { image: 0, video: 1, audio: 0 })
  const visual = []
  const audio = []
  for (const r of refs) {
    if (r.kind === 'text' || max[r.kind] <= 0) continue
    max[r.kind]--
    if (r.kind === 'audio') audio.push(r.source)
    else visual.push(r.source)
  }
  if (!visual.length) return []
  if (protocol === 'ltx-msr') audio.length = Math.min(audio.length, visual.length)
  return [...visual, ...audio].slice(0, limits.maxReferences)
}

// Duplicate the generator and a blank result, never a paid job, review state
// or version pin. Keep the original nodes/edges immutable. A numbered reference
// that disappears must not silently begin pointing at another person.
/** @param {Graph} graph @param {string} nodeId @param {Asset[]} assets @param {Run[]} runs
 * @param {Connection} connection @param {Limits=} supplied @param {string[]=} keepSources
 * @returns {{graph:Graph,nodeId:string,removed:string[],changes:string[]}} */
export function adaptVideo(graph, nodeId, assets, runs, connection, supplied, keepSources) {
  const source = shot(graph, nodeId)
  const { data } = source
  const protocol = connection.protocol || 'h3'
  const limits = supplied || profileLimits(connection)
  const refs = inputs(graph, nodeId, assets, runs)
  const choices = modesFor(protocol, limits)
  const original = data.videoMode
  const changes = []
  const chosen = choices.includes(original) ? original : 'auto'
  const keep = new Set(keepSources ?? fitRefs(protocol, chosen, refs, limits))
  const retained = refs.filter((r) => r.kind === 'text' || keep.has(r.source))
  const removed = refs.filter((r) => r.kind !== 'text' && !keep.has(r.source)).map((r) => r.source)
  const inferred = resolveMode(protocol, chosen, retained)
  const mode = choices.includes(inferred) ? inferred : choices[0]
  if (mode !== original) changes.push('生成模式 · ' + modeName(mode))
  const roles = Object.fromEntries(
    retained
      .filter((r) => r.kind !== 'text' && data.videoRoles && Object.hasOwn(data.videoRoles, r.source))
      .map((r) => [r.source, data.videoRoles[r.source]])
      .filter(([id, role]) => rolesFor(protocol, mode, retained, id).includes(role)),
  )
  if (Object.keys(roles).length !== Object.keys(data.videoRoles || {}).length)
    changes.push('重置不适用的素材角色')

  const id = uid()
  const out = uid()
  const x = source.position.x
  let y = source.position.y + 540
  while (
    graph.nodes.some(
      (n) => n.position.x >= x - 395 && n.position.x <= x + 875 && Math.abs(n.position.y - y) < 490,
    )
  ) {
    if (y + 540 === y) throw Error('请将原片移至有效的画布坐标后重试')
    y += 540
  }
  const [copy, result] = generator(id, out, x, y, data.prompt, data.ratio)
  Object.assign(copy.data, {
    title: data.title + ' · 适配副本',
    seed: data.seed,
    steps: data.steps,
    duration: data.duration,
    usage: 'trial',
    branchOf: nodeId,
    videoProfileId: connection.id,
    videoMode: mode,
    ...(Object.keys(roles).length && { videoRoles: roles }),
    ...(data.resolution && { resolution: data.resolution }),
    ...(data.ltxResolution && { ltxResolution: data.ltxResolution }),
    ...(data.ltxBackground && protocol === 'ltx-msr' && { ltxBackground: true }),
  })
  const patch = (key, value, name) => {
    if (copy.data[key] === value) return
    changes.push(name + ' · ' + value)
    copy.data[key] = value
  }
  if (!limits.durations.includes(data.duration)) {
    const closest = limits.durations.reduce((a, b) =>
      Math.abs(b - data.duration) < Math.abs(a - data.duration) ? b : a,
    )
    patch('duration', closest, '时长（秒）')
  }
  if (!limits.ratios.includes(data.ratio)) patch('ratio', limits.ratios[0], '画幅')
  patch('steps', Math.min(limits.maxSteps, Math.max(limits.minSteps, data.steps)), '步数')
  const field = protocol === 'ltx-msr' ? 'ltxResolution' : 'resolution'
  const resolution = copy.data[field] || (field === 'ltxResolution' ? '480p' : '720p')
  if (limits.resolutions && !limits.resolutions.includes(resolution))
    patch(field, limits.resolutions.includes('720p') ? '720p' : limits.resolutions[0], '分辨率')

  const nodes = [...graph.nodes, copy, result]
  const edges = [...graph.edges]
  const remap = new Map()
  const counts = { image: 0, audio: 0, video: 0 }
  for (const ref of refs) {
    if (ref.kind === 'text') continue
    const label = ref.label.replace(/\d+$/, '')
    remap.set(ref.label, keep.has(ref.source) ? label + ++counts[ref.kind] : '【缺少' + ref.label + '】')
  }
  const rewrite = (text) =>
    text.replace(/【缺少(?:图|视频|音频)\d+】|(?:图|视频|音频)\d+/g, (label) => remap.get(label) || label)
  copy.data.prompt = rewrite(data.prompt)
  let shift = 0
  for (const ref of retained) {
    let from = ref.source
    if (ref.kind === 'text' && ref.text && rewrite(ref.text) !== ref.text) {
      // Shared text must stay intact for the original shot.
      from = uid()
      nodes.push(
        node(from, x - 390, y + shift, {
          kind: 'text',
          title: ref.title + ' · 副本',
          text: rewrite(ref.text),
        }),
      )
      shift += 280
      changes.push('复制已重新编号的提示词卡片')
    }
    edges.push(edge(from, id))
  }
  edges.push(edge(id, out))
  if (data.prompt !== copy.data.prompt) changes.push('提示词引用已更新，请核对编号或补齐缺失素材')
  return { graph: { ...graph, nodes, edges }, nodeId: id, removed, changes }
}
