import { usesVideoField } from '../shared/providers.mjs'
import { ORIGINAL, output, pinned } from './graph.mjs'

/** @typedef {import('../src/model').Graph} Graph */
/** @typedef {import('../src/model').Asset} Asset */
/** @typedef {import('../src/model').Run & {model?:string}} Run */
/** @typedef {{key:string, title:string, group:string, asset:Asset, run?:Run, resultId?:string, owner?:string, current?:boolean, pinned?:boolean, versionId?:string}} Version */

/**
 * Runs are unique even if different seeds produce byte-identical files. Local
 * video nodes and imported results can also be compared without a run record.
 * @param {Graph} graph
 * @param {Asset[]} assets
 * @param {Run[]} runs
 * @param {string} [id]
 */
export function comparisonVersions(graph, assets, runs, id) {
  const target = graph.nodes.find((n) => n.id === id)?.data.owner || id
  const videos = new Map(assets.filter((a) => a.kind === 'video').map((a) => [a.id, a]))
  const results = new Map(graph.nodes.filter((n) => n.data.kind === 'result').map((n) => [n.data.owner, n]))
  const shots = new Map(graph.nodes.filter((n) => n.data.kind === 'generate').map((n) => [n.id, n]))
  const titleCounts = new Map()
  const titles = new Map()
  for (const [owner, shot] of shots) {
    const title = shot.data.title || '未命名镜头'
    titleCounts.set(title, (titleCounts.get(title) || 0) + 1)
    titles.set(owner, title + (titleCounts.get(title) > 1 ? ' (' + titleCounts.get(title) + ')' : ''))
  }
  const available = runs.filter((r) => r.status === 'completed' && r.assetId && videos.has(r.assetId))
  const counts = new Map()
  for (const r of available) counts.set(r.nodeId, (counts.get(r.nodeId) || 0) + 1)
  /** @type {Version[]} */
  const versions = []
  const used = new Set()
  function name(owner) {
    return titles.get(owner) || '已移除的镜头'
  }
  for (const run of available) {
    const result = results.get(run.nodeId)
    const ordinal = counts.get(run.nodeId)
    counts.set(run.nodeId, ordinal - 1)
    const current = !!result && output(result.data, runs)?.id === run.id
    versions.push({
      key: 'run-' + run.id,
      asset: videos.get(run.assetId),
      run: run.sourceOnly ? undefined : run,
      versionId: run.id,
      owner: run.nodeId,
      resultId: result?.id,
      current,
      pinned: !!result && pinned(result.data, runs) === run.id,
      title: name(run.nodeId) + ' · V' + ordinal,
      group: target === run.nodeId ? '本镜头' : '画布成片',
    })
    used.add(run.assetId)
  }
  for (const n of graph.nodes) {
    const { assetId, kind, title, owner } = n.data
    if (!assetId || !videos.has(assetId) || !['result', 'video'].includes(kind)) continue
    if (kind === 'video' && used.has(assetId)) continue
    versions.push({
      key: 'node-' + n.id,
      asset: videos.get(assetId),
      owner,
      title: owner ? name(owner) + ' · V0 原版' : title,
      resultId: owner ? n.id : undefined,
      versionId: owner ? ORIGINAL : undefined,
      pinned: !!owner && pinned(n.data, runs) === ORIGINAL,
      group: owner && owner === target ? '本镜头' : '画布视频',
      current: !!owner && !output(n.data, runs)?.assetId,
    })
    used.add(assetId)
  }
  // Unattached stock previews and outputs from other projects should not
  // silently appear as historical versions of this project.
  for (const a of videos.values()) {
    if (!a.generated && !used.has(a.id) && !a.url.startsWith('/samples/'))
      versions.push({ key: 'asset-' + a.id, title: a.title || a.name, group: '本机视频素材', asset: a })
  }
  const rank = (v) => (target && v.owner === target ? 0 : 4) + (v.current ? 0 : v.run ? 1 : 2)
  return versions.sort((a, b) => rank(a) - rank(b))
}

/** @param {Version[]} versions @param {string[]} [chosen] */
export function comparisonPair(versions, chosen = []) {
  const a =
    versions.find((v) => v.key === chosen[0]) || versions.find((v) => v.key !== chosen[1]) || versions[0]
  const rest = versions.filter((v) => v !== a)
  const b =
    rest.find((v) => v.key === chosen[1]) || rest.find((v) => a?.owner && v.owner === a.owner) || rest[0]
  return [a, b]
}

/** Compare the inputs actually submitted, never the shot's current settings.
 * A direct import has no historical inputs. A missing model/time is unknown,
 * not a change. References are positional because prompt tokens use that order.
 * @param {Version[]} pair
 */
export function comparisonDelta(pair) {
  const runs = pair.map((v) => v?.run)
  const [a, b] = runs.map((run) => run?.input)
  const fields = ['ratio', 'duration', 'resolution', 'steps', 'seed'].filter(
    (key) =>
      a &&
      b &&
      runs.every((run) => usesVideoField(run?.protocol, key)) &&
      (key === 'resolution' ? (a[key] || '720p') !== (b[key] || '720p') : a[key] !== b[key]),
  )
  if (a && b && runs.every((run) => run?.protocol === 'ltx-msr') && !!a.ltxBackground !== !!b.ltxBackground)
    fields.push('ltxBackground')
  if (a && b && (a.videoMode || 'auto') !== (b.videoMode || 'auto')) fields.push('videoMode')
  const files = Array.from({ length: Math.max(a?.files.length || 0, b?.files.length || 0) }, (_, i) => i)
  const references = files.filter(
    (i) =>
      a &&
      b &&
      (a.files[i]?.id !== b.files[i]?.id ||
        a.files[i]?.label !== b.files[i]?.label ||
        a.files[i]?.role !== b.files[i]?.role ||
        a.files[i]?.mappingId !== b.files[i]?.mappingId),
  )
  return {
    available: Boolean(a && b),
    fields,
    files,
    references,
    model: Boolean(a && b && runs[0]?.model && runs[1]?.model && runs[0].model !== runs[1].model),
    prompt: Boolean(a && b && a.prompt !== b.prompt),
    elapsed: runs.map((run) =>
      run &&
      Number.isFinite(run.created) &&
      typeof run.updated === 'number' &&
      Number.isFinite(run.updated) &&
      run.updated >= run.created
        ? run.updated - run.created
        : undefined,
    ),
  }
}

/** Highlight both prompts by word, preserving whitespace and Chinese punctuation.
 * Cap the dynamic program for long scripts pasted into a prompt.
 * @param {string} a @param {string} b
 */
export function promptChanges(a, b) {
  if (a === b) return [[{ text: a, changed: false }], [{ text: b, changed: false }]]
  if (a.length + b.length > 12000) return [a, b].map((text) => [{ text, changed: true }])
  const segmenter =
    typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null
  const words = (s) => (segmenter ? Array.from(segmenter.segment(s), (part) => part.segment) : Array.from(s))
  const x = words(a),
    y = words(b)
  const m = x.length,
    n = y.length
  const left = new Set(),
    right = new Set()
  if (m * n <= 500000) {
    const table = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1))
    for (let i = m - 1; i >= 0; i--)
      for (let j = n - 1; j >= 0; j--)
        table[i][j] = x[i] === y[j] ? 1 + table[i + 1][j + 1] : Math.max(table[i + 1][j], table[i][j + 1])
    for (let i = 0, j = 0; i < m && j < n; ) {
      if (x[i] === y[j]) {
        left.add(i++)
        right.add(j++)
      } else if (table[i + 1][j] >= table[i][j + 1]) i++
      else j++
    }
  } else {
    let start = 0
    while (start < m && start < n && x[start] === y[start]) {
      left.add(start)
      right.add(start++)
    }
    for (let i = m - 1, j = n - 1; i >= start && j >= start && x[i] === y[j]; i--, j--) {
      left.add(i)
      right.add(j)
    }
  }
  function spans(items, common) {
    /** @type {{text:string,changed:boolean}[]} */
    const parts = []
    items.forEach((text, i) => {
      const changed = !common.has(i)
      const last = parts.at(-1)
      if (last && last.changed === changed) last.text += text
      else parts.push({ text, changed })
    })
    return parts
  }
  return [spans(x, left), spans(y, right)]
}

/** Common review clock. The shorter video remains on its last frame. */
export const reviewTime = (seconds, limit) => Math.max(0, Math.min(seconds, limit))
export function stepTime(seconds, direction, limit) {
  return reviewTime((Math.round(seconds * 24) + direction) / 24, limit)
}
