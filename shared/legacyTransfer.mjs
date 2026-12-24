import { node, uid, validateGraph } from './graph.mjs'

// v1.18 cannot represent selectable takes without a model request. Preserve
// the chosen take as V0 and keep the rest as adjacent standalone clips.
export function forLegacy(doc) {
  const next = structuredClone(doc)
  if (!next.versions?.some((v) => v.sourceOnly)) return next
  const { graph } = next
  if (
    next.versions.some((v) => !v.sourceOnly) ||
    graph.nodes.some(
      (n) => n.data.takeNotes || n.data.timeNotes || n.data.finalized || n.data.cuts || n.data.cueVariants,
    )
  )
    throw Error('此帧屿工程包含选版历史或审核记录。请用 1.19 或更新版本直接导入原包。')
  for (const card of [...graph.nodes]) {
    const data = card.data
    if (data.kind !== 'result') continue
    const extras = next.versions.filter((v) => v.nodeId === data.owner).reverse()
    if (!extras.length) continue
    const options = [{ assetId: data.assetId, id: '@original' }, ...extras]
    const chosen = options.find((o) => o.id === data.runId) || options.at(-1)
    data.assetId = chosen.assetId
    delete data.runId
    delete data.originalReference
    let slot = 0
    for (const [i, v] of options.entries()) {
      if (!v.assetId || v === chosen) continue
      const x = card.position.x + 425 * ++slot,
        y = card.position.y
      graph.nodes.push(
        node(uid(), x, y, {
          kind: 'video',
          title: (data.title + ' · V' + i).slice(0, 200),
          assetId: v.assetId,
          ...(data.scene ? { scene: { ...data.scene, x, y } } : {}),
        }),
      )
    }
  }
  next.versions = []
  validateGraph(graph)
  return next
}
