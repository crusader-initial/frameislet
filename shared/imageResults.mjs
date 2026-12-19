// Image results follow the card across undo and redo, just as video takes do.
/** @param {import('../src/model').Graph} graph
 * @param {string} id @param {import('../src/model').ImageJob} job */
export function trackImage(graph, id, job) {
  const card = graph.nodes.find((n) => n.id === id)
  if (!card?.data.paint || card.data.paint.job) return graph
  const data = { ...card.data, paint: { ...card.data.paint, job } }
  return { ...graph, nodes: graph.nodes.map((n) => (n === card ? { ...card, data } : n)) }
}
// Only a response to this card's own, persisted request may change its history.
/** @param {import('../src/model').Graph} graph
 * @param {string} id @param {string} request @param {string=} assetId */
export function settleImage(graph, id, request, assetId) {
  const card = graph.nodes.find((n) => n.id === id)
  const paint = card?.data.paint
  if (!card || !paint?.job || paint.job.id !== request) return graph
  const { job, ...rest } = paint
  const { prompt, model, size } = job
  if (assetId && !rest.versions.some((v) => v.assetId === assetId)) {
    rest.versions = [...rest.versions, { assetId, prompt, model, size }]
  }
  const data = { ...card.data, paint: rest, assetId: card.data.assetId || assetId }
  return { ...graph, nodes: graph.nodes.map((n) => (n === card ? { ...card, data } : n)) }
}
