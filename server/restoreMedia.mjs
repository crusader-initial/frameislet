import { output } from '../shared/graph.mjs'

// Snapshots reference local media, not copies. Verify every file restored by
// this operation, without making a single shot depend on unrelated scenes.
export function restoreMedia(graph, runs, shotId, previous) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const existing = new Set(previous?.nodes.map((n) => n.id))
  const inputs = new Set()
  const uses = new Map()
  function label(id) {
    const d = byId.get(id)?.data
    return d?.shot?.code || d?.title || id
  }
  for (const { source, target } of graph.edges) {
    if (byId.get(target)?.data.kind !== 'generate') continue
    if (target === shotId) inputs.add(source)
    if (!uses.has(source)) uses.set(source, new Set())
    uses.get(source).add(label(target))
  }
  const files = new Map()
  for (const { id, data } of graph.nodes) {
    if (shotId && data.owner !== shotId && !inputs.has(id) && existing.has(id)) continue
    const shots = new Set(uses.get(id))
    if (data.owner) shots.add(label(data.owner))
    if (!shots.size) shots.add(data.title)
    function include(assetId) {
      if (!assetId) return
      if (!files.has(assetId)) files.set(assetId, new Set())
      for (const shot of shots) files.get(assetId).add(shot)
    }
    include(data.assetId)
    if (data.kind === 'result') include(output(data, runs)?.assetId)
    include(data.extracted?.assetId)
    for (const version of data.paint?.versions || []) include(version.assetId)
  }
  return files
}

export async function missingMedia(files, assets, intact) {
  const available = new Map(assets.map((a) => [a.id, a]))
  const missing = []
  for (const [id, shots] of files) {
    const asset = available.get(id)
    if (!asset || !(await intact(asset))) {
      missing.push({
        id,
        name: asset?.name || id,
        shots: [...shots].sort((a, b) => a.localeCompare(b, 'zh', { numeric: true })),
      })
    }
  }
  return missing
}
