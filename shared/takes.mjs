import { providerFor, usesVideoField } from './providers.mjs'
import { assemble, shotVersions, ORIGINAL } from './graph.mjs'

/** @typedef {import('../src/model').Input} Input */
/** @typedef {import('../src/model').Graph} Graph */
/** @typedef {import('../src/model').Run} Run */
/** @typedef {import('../src/model').Asset} Asset */
/** @typedef {import('../src/model').OriginalReference} OriginalReference */

// Two independent 32-bit accumulators for synchronous UI comparisons. These
// are not authentication hashes. No source text, title or file path is stored.
/** @param {string | number | undefined} value */
export function changeToken(value) {
  const text = JSON.stringify(value ?? null)
  let a = 0x811c9dc5,
    b = 0x9e3779b9
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x85ebca6b)
    b ^= b >>> 13
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')
}

/** @param {Input} input @param {OriginalReference['source']} source @returns {OriginalReference} */
function reference(input, source) {
  return {
    source,
    prompt: changeToken(input.prompt),
    files: input.files.map((f) => ({ id: changeToken(f.id), label: changeToken(f.label) })),
    ratio: changeToken(input.ratio),
    duration: changeToken(input.duration),
    steps: changeToken(input.steps),
    seed: changeToken(input.seed),
  }
}

// New imports and user confirmations are the only times a baseline is created.
// Always preserve an existing reference on import or when filling an episode.
/** @param {Graph} graph @param {Asset[]} assets @param {Run[]} runs
 * @param {OriginalReference['source']} source @param {string} [owner]
 * @returns {Graph} */
export function recordOriginals(graph, assets, runs, source, owner) {
  let changed = false
  const nodes = graph.nodes.map((n) => {
    const d = n.data
    if (d.kind !== 'result' || !d.owner || !d.assetId || (owner && d.owner !== owner)) return n
    if (d.originalReference && (!owner || source === 'import')) return n
    const originalReference = reference(assemble(graph, d.owner, assets, runs), source)
    changed = true
    return { ...n, data: { ...d, originalReference } }
  })
  return changed ? { ...graph, nodes } : graph
}

// Compare the submitted prompt (including connected text) and media in request
// order. Renaming a card or moving it on the canvas does not change the input.
/** @param {Input | OriginalReference} before @param {Input | OriginalReference} current */
export function inputChanges(before, current, protocol = '') {
  const vendor = providerFor(protocol)
  const changes = []
  if ((before.videoMode || 'auto') !== (current.videoMode || 'auto')) changes.push('生成模式')
  if (
    before.files.length === current.files.length &&
    before.files.some((f, i) => f.role !== current.files[i].role)
  )
    changes.push('素材角色')
  if (before.prompt !== current.prompt) changes.push('提示词')
  if (
    before.files.length !== current.files.length ||
    before.files.some(
      (f, i) =>
        f.id !== current.files[i].id ||
        f.label !== current.files[i].label ||
        (vendor?.referenceVideos && f.mappingId !== current.files[i].mappingId),
    )
  )
    changes.push('参考素材')
  if (usesVideoField(protocol, 'ratio') && before.ratio !== current.ratio) changes.push('画幅')
  if (usesVideoField(protocol, 'duration') && before.duration !== current.duration) changes.push('时长')
  if (
    usesVideoField(protocol, 'resolution') &&
    (before.resolution || '720p') !== (current.resolution || '720p')
  )
    changes.push('分辨率')
  if (protocol === 'ltx-msr' && !!before.ltxBackground !== !!current.ltxBackground) changes.push('背景图')
  if (usesVideoField(protocol, 'steps') && before.steps !== current.steps) changes.push('步数')
  if (vendor?.seed !== false && before.seed !== current.seed) changes.push('种子')
  return changes
}

/** @param {Run} run @param {import('../src/model').Connection=} receiver */
export function sameModel(run, receiver) {
  if (run.sourceOnly) return false
  if (!receiver) return true
  return (
    (run.protocol || 'h3') === (receiver.protocol || 'h3') &&
    (run.model || '') === (receiver.model || '') &&
    (!receiver.base || run.endpoint === receiver.base) &&
    (!run.profileId || run.profileId === receiver.id)
  )
}

/** @param {Graph} graph @param {Asset[]} assets @param {Run[]} runs @param {import('../src/model').Connection=} receiver
 * @param {((id:string) => import('../src/model').Connection | undefined)=} resolveShot */
export function inspectTakes(graph, assets, runs, receiver, resolveShot) {
  const results = graph.nodes.filter((n) => n.data.kind === 'result' && n.data.owner)
  const entries = results.map((result) => {
    const owner = /** @type {string} */ (result.data.owner)
    const destination = resolveShot ? resolveShot(owner) : receiver
    const versions = shotVersions(result.data, runs, assets)
    const current = versions.find((v) => v.current)
    const baseline = result.data.originalReference
    const originalStatus = result.data.assetId ? baseline?.source || 'unknown' : undefined
    const input =
      baseline || versions.some((v) => v.run)
        ? assemble(graph, owner, assets, runs, destination?.protocol ?? current?.run?.protocol)
        : undefined
    const originalChanges = baseline && input ? inputChanges(baseline, reference(input, baseline.source)) : []
    const changes =
      current?.id === ORIGINAL
        ? originalChanges
        : current?.run && !current.run.sourceOnly && input
          ? inputChanges(current.run.input, input, current.run.protocol)
          : []
    // A V0 reference records the local editing state, not a past model request.
    const identical = versions.filter(
      (v) => v.run && !v.run.sourceOnly && input && !inputChanges(v.run.input, input, v.run.protocol).length,
    )
    const matches =
      resolveShot && !destination ? [] : identical.filter((v) => v.run && sameModel(v.run, destination))
    const repeat = matches.at(-1) || identical.at(-1)
    const otherModel = !!repeat && !matches.length
    return /** @type {const} */ ([
      owner,
      {
        resultId: result.id,
        versions,
        current,
        changes,
        matches,
        repeat,
        otherModel,
        originalStatus,
        originalChanges,
      },
    ])
  })
  return new Map(entries)
}

/** @param {Run[]} runs @param {string} id @param {number} seed */
export function freshSeed(runs, id, seed) {
  const used = new Set(runs.filter((r) => r.nodeId === id && !r.sourceOnly).map((r) => r.input.seed))
  used.add(seed)
  let next = Math.floor(Math.random() * 2147483647)
  while (used.has(next)) next = (next + 1) % 2147483647
  return next
}

/** @param {Graph} graph */
export function downloadOwner(graph) {
  const shots = graph.nodes.filter((n) => n.data.kind === 'generate')
  const ids = new Set(
    graph.nodes
      .filter((n) => n.selected && ['generate', 'result'].includes(n.data.kind))
      .map((n) => n.data.owner || n.id),
  )
  if (ids.size === 1) return [...ids][0]
  if (!ids.size && shots.length === 1) return shots[0].id
}
