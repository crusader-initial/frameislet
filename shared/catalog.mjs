import { uid, edge, inputs, validateGraph, assemble, check } from './graph.mjs'
/** @typedef {import('../src/model').Graph} Graph */
/** @typedef {import('../src/model').Card} Card */
/** @typedef {import('../src/model').Asset} Asset */
/** @typedef {import('../src/model').Run} Run */
/** @typedef {{id:string, name:string, category:string, revision:number, items:{id:string,label:string}[]}} Entry */
export const categories = ['角色', '场景', '道具', '风格', '声音']

export function catalogEntry(source, assets) {
  const name = source?.name?.trim?.()
  if (!name || name.length > 48 || /[\r\n@＠]/.test(name) || !categories.includes(source.category))
    throw Error('请填写不超过 48 字的资产名称并选择分类')
  if (!Array.isArray(source.items) || !source.items.length || source.items.length > 24)
    throw Error('每组可保存 1 到 24 份素材')
  const available = new Set(assets.map((a) => a.id))
  const items = source.items.map((item) => {
    if (!available.delete(item?.id)) throw Error('请检查素材是否重复或缺失')
    if (typeof item.label !== 'string' || item.label.length > 40) throw Error('用途最多 40 字')
    return { id: item.id, label: item.label.trim() }
  })
  return { name, category: source.category, items }
}

/** @param {string} prompt @param {number} cursor */
export function mentionAt(prompt, cursor) {
  const match = prompt.slice(0, cursor).match(/[@＠]([^\s,，。；、！?？:：@＠]{0,48})$/u)
  if (!match) return
  return { text: match[0], query: match[1], start: cursor - match[0].length, end: cursor }
}

/**
 * Resolve a saved group into ordinary numbered inputs in the same undo step.
 * Reuse any already connected file without disturbing the order of earlier inputs.
 * @param {Graph} graph @param {string} shotId @param {Entry} entry @param {string[]} selected
 * @param {Asset[]} assets @param {Run[]} runs
 * @param {(a:Asset,label:string,extra:Card[])=>Card} create
 * @param {{text:string,start:number,end:number}} [mention]
 */
export function attachEntry(graph, shotId, entry, selected, assets, runs, create, mention) {
  const gen = graph.nodes.find((n) => n.id === shotId && n.data.kind === 'generate')
  if (!gen) throw Error('请先选择目标镜头')
  const prompt = gen.data.prompt || ''
  if (mention && prompt.slice(mention.start, mention.end) !== mention.text)
    throw Error('提示词已经变化，请重新选择插入位置')
  const media = entry.items.filter((i) => selected.includes(i.id))
  if (!media.length) throw Error('请选择参考素材')
  const current = inputs(graph, shotId, assets, runs)
  /** @type {Card[]} */
  const added = []
  for (const item of media) {
    const a = assets.find((a) => a.id === item.id)
    if (!a) throw Error('素材已不可用，请先更新资产')
    if (!current.some((r) => r.asset?.id === item.id))
      added.push(create(a, [entry.name, item.label].filter(Boolean).join(' · '), added))
  }
  const next = {
    ...graph,
    nodes: [...graph.nodes, ...added],
    edges: [...graph.edges, ...added.map((n) => edge(n.id, shotId))],
  }
  const refs = inputs(next, shotId, assets, runs)
  const labels = media.map((item) => {
    const ref = refs.find((r) => r.asset?.id === item.id)
    return ref.label + (item.label ? ' ' + item.label : '')
  })
  const text = entry.name + '（' + labels.join('、') + '）'
  const value = mention
    ? prompt.slice(0, mention.start) + text + prompt.slice(mention.end)
    : prompt.includes(text)
      ? prompt
      : [prompt, text].filter(Boolean).join('\n')
  next.nodes = next.nodes.map((n) => (n.id === shotId ? { ...n, data: { ...n.data, prompt: value } } : n))
  validateGraph(next)
  const input = assemble(next, shotId, assets, runs)
  const error = check(input, assets)
  if (error && /最多|超过|12 份|15 秒|体积/.test(error)) throw Error(error + '，请减少勾选的素材')
  return { next, added: added.length, text }
}

/** @param {Graph} graph @param {string} from */
export function consumers(graph, from) {
  const sources = new Set(
    graph.nodes
      .filter((n) => n.data.assetId === from && ['image', 'audio', 'video'].includes(n.data.kind))
      .map((n) => n.id),
  )
  const ids = new Set(graph.edges.filter((e) => sources.has(e.source)).map((e) => e.target))
  return graph.nodes.filter((n) => n.data.kind === 'generate' && ids.has(n.id))
}

/**
 * Edges keep their slot, hence every prompt keeps its numbers. Split a shared card
 * only when a subset of its consumers is being changed.
 * @param {Graph} graph @param {string} from @param {Asset} to @param {string[]} ids
 */
export function replaceReferences(graph, from, to, ids) {
  const selected = new Set(ids)
  const targets = consumers(graph, from).filter((n) => selected.has(n.id))
  if (!targets.length || targets.length !== selected.size || to.id === from)
    throw Error('请重新选择要更换的参考和镜头')
  const nodes = graph.nodes.slice(),
    edges = graph.edges.slice()
  graph.nodes.forEach((n, index) => {
    if (n.data.assetId !== from || n.data.kind === 'result') return
    const links = graph.edges.filter((e) => e.source === n.id)
    const touched = links.filter((e) => selected.has(e.target))
    if (!touched.length) return
    if (to.kind !== n.data.kind) throw Error('只能替换为同类型素材')
    const data = { ...n.data, assetId: to.id, extracted: undefined, title: to.title }
    if (links.length === touched.length) {
      nodes[index] = { ...n, data }
      return
    }
    const position = { ...n.position }
    do position.y += Math.max(280, (n.measured?.height || 360) + 30)
    while (
      nodes.some(
        (o) => Math.abs(o.position.x - position.x) < 340 && Math.abs(o.position.y - position.y) < 380,
      )
    )
    const id = uid()
    if (data.scene) data.scene = { ...data.scene, ...position }
    nodes.push({ id, type: 'studio', position, data })
    graph.edges.forEach((e, i) => {
      if (e.source === n.id && selected.has(e.target)) edges[i] = edge(id, e.target)
    })
  })
  const next = { ...graph, nodes, edges }
  validateGraph(next)
  return next
}
