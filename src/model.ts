import type { Node, Edge, XYPosition } from '@xyflow/react'
import { edge, uid } from '../shared/graph.mjs'
import { portableProject } from '../shared/archive.mjs'
import { isPending } from '../shared/generation.mjs'
import { timelineOrder } from '../shared/timeline.mjs'

export type Media = 'video' | 'image' | 'audio'
export type Kind = Media | 'text' | 'generate' | 'result'
export type Asset = {
  id: string
  kind: Media
  name: string
  mime: string
  title: string
  url: string
  size: number
  duration?: number
  width?: number
  height?: number
  generated?: boolean
}
export type Info = {
  kind: Kind
  title: string
  assetId?: string
  prompt?: string
  text?: string
  duration?: number
  steps?: number
  ratio?: string
  seed?: number
  extracted?: { assetId: string; index: number; time: number }
  frame?: { id: string; name: string }
  scene?: { id: string; index: number; name: string; x: number; y: number; canvas: string; project: string }
  shot?: {
    code: string
    start: number
    end: number
    line: string
    staging: string
    direction: string
    sourceModel: string
    mode: string
    sourcePics: string[]
  }
  owner?: string
  runId?: string
  finalized?: boolean
  takeNotes?: Record<string, { favorite?: boolean; note?: string }>
  caption?: string
  cuts?: Array<{ assetId: string; start: number; end: number }>
  keepUntilNext?: { selected: string; latest: string }
}
export type Card = Node<Info, 'studio'>
export type Graph = { id: string; name: string; nodes: Card[]; edges: Edge[]; revision?: number }
export type Project = { id: string; name: string; count: number; updated: number }
export type Input = {
  files: { id: string; title: string; label: string }[]
  prompt: string
  ratio: string
  duration: number
  steps: number
  seed: number
}
export type Run = {
  id: string
  nodeId: string
  created: number
  updated?: number
  queueId?: string
  variant?: boolean
  endpoint?: string
  videoId?: string
  assetId?: string
  error?: string
  status: string
  progress: number
  input: Input
  model?: string
}
export type BatchItem = {
  seed?: number
  nodeId: string
  title: string
  duration: number
  dependsOn: string[]
  status: 'waiting' | 'running' | 'completed' | 'failed' | 'skipped'
  jobId?: string
  jobStatus?: string
  error?: string
  progress?: number
  retryable?: boolean
}
export type Variants = { seeds: number[]; parallel: number }
export type Batch = {
  created: number
  variants?: Variants
  id: string
  projectId: string
  projectName: string
  revision: number
  endpoint: string
  model: string
  status: 'running' | 'paused' | 'stopping' | 'stopped' | 'completed'
  items: BatchItem[]
  error?: string
}
export type BatchRequest = {
  variants?: Variants
  id: string
  items: { nodeId: string; expected: Input }[]
  endpoint: string
  model: string
}
export const batchActive = (q?: Batch | null) => !!q && ['running', 'paused', 'stopping'].includes(q.status)
export type Activity = { queue?: Batch | null; assets: Asset[]; runs: Run[]; busy?: string }
export type CatalogEntry = {
  id: string
  name: string
  category: string
  revision: number
  items: Array<{ id: string; label: string }>
}
export type Initial = Activity & {
  catalog?: CatalogEntry[]
  projects: Project[]
  graph: Graph
  notice?: string
}
export type Health = { ok: boolean; error?: string; model?: string; endpoint?: string }
export type Panel =
  | 'catalog'
  | 'snapshots'
  | 'frame'
  | 'variants'
  | 'storage'
  | 'repeat'
  | 'clips'
  | 'queue'
  | 'timeline'
  | 'compare'
  | 'review'
  | 'shot'
  | 'script'
  | 'assets'
  | 'history'
  | 'templates'
  | 'help'
  | 'settings'
  | 'params'
  | 'context'
  | 'media'
  | 'rename'
  | 'prompt'
  | 'new'
export type Overlay = {
  ids?: string[]
  previewId?: string
  mention?: { start: number; end: number; text: string }
  entryId?: string
  query?: string
  type: Panel
  owner?: string
  time?: number
  id?: string
  point?: XYPosition
  reviewed?: boolean
}
export type RepeatChoice = { version: string; seed?: number }
export type Menu = {
  type: 'tools' | 'project' | 'export' | 'add' | 'node' | 'edge'
  x: number
  y: number
  id?: string
  point?: XYPosition
}
export { isPending } from '../shared/generation.mjs'
export function nodeRun(runs: Run[], nodeId: string, attempt?: Run) {
  if (attempt?.nodeId === nodeId) return attempt
  return runs.find((r) => r.nodeId === nodeId && isPending(r)) || runs.find((r) => r.nodeId === nodeId)
}
export const getAsset = (assets: Asset[], id?: string) => assets.find((a) => a.id === id)
export const sizeText = (a: Asset) =>
  a.width ? a.width + ' × ' + a.height : Math.round(a.size / 1024) + ' KB'
export const timeText = (s = 0) =>
  Math.floor(Math.round(s) / 60) + ':' + String(Math.round(s) % 60).padStart(2, '0')
export const shortName = (a: Asset) => (a.generated ? '生成视频 · ' + a.id.slice(0, 5) : a.title)
export const kindName = {
  image: '图片',
  video: '视频',
  audio: '音频',
  text: '文本',
  generate: '视频生成',
  result: '生成结果',
}
export async function api<T>(path: string, body?: unknown, keepalive = false): Promise<T> {
  const file = body instanceof Blob
  const request = await fetch(
    '/api/' + path,
    body === undefined
      ? path.startsWith('jobs?')
        ? { signal: AbortSignal.timeout(10000) }
        : {}
      : {
          method: 'POST',
          signal: path === 'jobs' ? AbortSignal.timeout(15000) : undefined,
          headers: {
            'X-Canvas': '1',
            'Content-Type': file ? 'application/octet-stream' : 'application/json',
          },
          body: file ? body : JSON.stringify(body),
          keepalive,
        },
  )
  if (!request.ok)
    throw Object.assign(
      Error((await request.json().catch(() => null))?.error || '服务错误 ' + request.status),
      { status: request.status },
    )
  return request.json()
}
export const upload = (file: File) => api<Asset>('assets?name=' + encodeURIComponent(file.name), file)
export const clean = (g: Graph) => ({
  id: g.id,
  name: g.name,
  nodes: g.nodes.map(({ id, position, data }) => ({ id, position, data })),
  edges: g.edges.map(({ id, source, target }) => ({ id, source, target })),
})
export function download(url: string, name: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
}
export function downloadTake(title: string, take: import('../shared/graph.mjs').ShotVersion) {
  download(
    take.asset.url,
    title + '_' + take.label + (take.asset.mime === 'video/quicktime' ? '.mov' : '.mp4'),
  )
}
export function withPairs(g: Graph, selected: string[]) {
  const ids = new Set(selected)
  g.nodes.forEach((n) => {
    if (n.data.owner && (ids.has(n.id) || ids.has(n.data.owner))) {
      ids.add(n.data.owner)
      ids.add(n.id)
    }
  })
  return ids
}
export function cloneSet(g: Graph, ids: string[], dx: number, dy: number) {
  const selected = withPairs(g, ids)
  const frames = new Map<string, string>()
  const next = new Map(Array.from(selected, (i) => [i, uid()]))
  const nodes = g.nodes
    .filter((n) => selected.has(n.id))
    .map((n) => {
      const data = { ...n.data }
      if (data.owner) {
        data.owner = next.get(data.owner)
        delete data.runId
        delete data.finalized
        delete data.takeNotes
        delete data.keepUntilNext
      }
      if (data.cuts) delete data.cuts
      if (data.frame) {
        if (!frames.has(data.frame.id)) frames.set(data.frame.id, uid())
        data.frame = { ...data.frame, id: frames.get(data.frame.id)! }
      }
      if (data.scene) data.scene = { ...data.scene, x: data.scene.x + dx, y: data.scene.y + dy }
      return {
        id: next.get(n.id)!,
        type: 'studio' as const,
        selected: true,
        position: { x: n.position.x + dx, y: n.position.y + dy },
        data,
      }
    })
  const edges = g.edges
    .filter((e) => selected.has(e.target))
    .map((e) => edge(next.get(e.source) || e.source, next.get(e.target)!))
  return { nodes, edges }
}
export function arrange(g: Graph) {
  const levels = new Map<string, number>()
  function level(id: string): number {
    if (!levels.has(id))
      levels.set(id, Math.max(0, ...g.edges.filter((e) => e.target === id).map((e) => level(e.source) + 1)))
    return levels.get(id)!
  }
  const columns: Card[][] = []
  for (const n of g.nodes) (columns[level(n.id)] ??= []).push(n)
  let x = 0
  const nodes: Card[] = []
  for (const items of columns) {
    const h = (n: Card) => (n.measured?.height ?? 260) + 56
    let y = -items.reduce((a, n) => a + h(n), 0) / 2
    for (const n of items.sort((a, b) => a.position.y - b.position.y)) {
      nodes.push({ ...n, position: { x, y: y + 28 } })
      y += h(n)
    }
    x += Math.max(...items.map((n) => n.measured?.width ?? 360)) + 120
  }
  return { ...g, nodes }
}

const orderStorageKey = (id: string) => 'h3-timeline-order-' + id
export function loadOrder(graph: Graph) {
  try {
    return timelineOrder(graph, JSON.parse(localStorage.getItem(orderStorageKey(graph.id)) || '[]'))
  } catch {
    return []
  }
}
export function saveOrder(projectId: string, ids: string[]) {
  try {
    if (ids.length) localStorage.setItem(orderStorageKey(projectId), JSON.stringify(ids))
    else localStorage.removeItem(orderStorageKey(projectId))
    return true
  } catch {
    return false
  }
}
type Progress = (n: number, total: number) => void
export async function pack(g: Graph, activity: Activity, progress: Progress) {
  const { writePackage } = await import('../shared/package.mjs')
  const doc = portableProject(clean(g), activity.assets, activity.runs, loadOrder(g))
  const blob = await writePackage(
    doc,
    async ({ id }: Asset) => {
      const asset = getAsset(activity.assets, id)!
      const response = await fetch(asset.url)
      if (!response.ok) throw Error('读取素材失败 ' + asset.name)
      return response.blob()
    },
    progress,
  )
  const url = URL.createObjectURL(blob)
  download(url, g.name + '.h3.zip')
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export async function unpack(file: File, assets: Asset[], progress: Progress) {
  const { readPackage } = await import('../shared/package.mjs')
  const doc = await readPackage(
    file,
    async (entry: Asset, read: () => Promise<Blob>) => {
      const existing = assets.find((a) => a.id === entry.id && /^[a-f0-9]{64}$/.test(a.id))
      if (existing) return existing.id
      const data = new File([await read()], entry.name)
      const asset = entry.generated
        ? await api<Asset>('import-result?name=' + encodeURIComponent(entry.name), data)
        : await upload(data)
      return asset.id
    },
    progress,
  )
  const { timelineOrder: order, ...project } = doc
  const imported = await api<Graph>('import-project', project)
  return { id: imported.id, orderSaved: !order.length || saveOrder(imported.id, order) }
}
