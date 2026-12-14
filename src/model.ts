import type { Node, Edge, XYPosition } from '@xyflow/react'
import { edge, uid, validateGraph, output } from '../shared/graph.mjs'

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
  videoId?: string
  assetId?: string
  error?: string
  status: string
  progress: number
  input: Input
}
export type BatchItem = {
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
export type Batch = {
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
  id: string
  items: { nodeId: string; expected: Input }[]
  endpoint: string
  model: string
}
export const batchActive = (q?: Batch | null) => !!q && ['running', 'paused', 'stopping'].includes(q.status)
export type Activity = { queue?: Batch | null; assets: Asset[]; runs: Run[]; busy?: string }
export type Initial = Activity & { projects: Project[]; graph: Graph }
export type Health = { ok: boolean; error?: string; model?: string; endpoint?: string }
export type Panel =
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
export type Overlay = { type: Panel; id?: string; point?: XYPosition }
export type Menu = {
  type: 'tools' | 'project' | 'export' | 'add' | 'node' | 'edge'
  x: number
  y: number
  id?: string
  point?: XYPosition
}
export const statuses: Record<string, string> = {
  completed: '已完成',
  failed: '生成失败',
  uncertain: '待核对',
  paused: '暂停查询',
  submitting: '提交中',
  queued: '排队中',
  in_progress: '生成中',
  downloading: '保存中',
  retrying: '正在重连',
}
export const isPending = (r?: Run) =>
  r && ['submitting', 'queued', 'in_progress', 'downloading', 'retrying'].includes(r.status)
export const getAsset = (assets: Asset[], id?: string) => assets.find((a) => a.id === id)
export const sizeText = (a: Asset) =>
  a.width ? a.width + ' × ' + a.height : Math.round(a.size / 1024) + ' KB'
export const timeText = (s = 0) => '0:' + String(Math.round(s)).padStart(2, '0')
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
      ? {}
      : {
          method: 'POST',
          headers: {
            'X-Canvas': '1',
            'Content-Type': file ? 'application/octet-stream' : 'application/json',
          },
          body: file ? body : JSON.stringify(body),
          keepalive,
        },
  )
  if (!request.ok)
    throw Error((await request.json().catch(() => null))?.error || '服务错误 ' + request.status)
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
      }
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

// A portable project contains the editable graph and the actual media used by it.
// Published results travel as pinned local versions, without any remote job handles.
export async function pack(g: Graph, activity: Activity) {
  const { zipSync, strToU8 } = await import('fflate')
  const graph = structuredClone(clean(g))
  const media = new Map<string, Asset>()
  for (const n of graph.nodes) {
    const d = n.data
    if (d.kind === 'result') {
      d.assetId = output(d, activity.runs)?.assetId || d.assetId
      delete d.runId
    }
    if (d.assetId) {
      const asset = getAsset(activity.assets, d.assetId)
      if (!asset) throw Error('找不到素材 ' + d.title)
      media.set(asset.id, asset)
    }
  }
  const files: Record<string, Uint8Array> = {}
  if ([...media.values()].reduce((count, a) => count + a.size, 0) > 510 * 1024 * 1024)
    throw Error('工程较大，请备份本机 data 文件夹，或减少画布中的素材后再导出')
  for (const a of media.values()) {
    const resp = await fetch(a.url)
    if (!resp.ok) throw Error('读取素材失败 ' + a.name)
    files['media/' + a.id] = new Uint8Array(await resp.arrayBuffer())
  }
  files['canvas.json'] = strToU8(
    JSON.stringify(
      {
        version: 1,
        graph,
        media: Array.from(media.values(), (a) => ({ id: a.id, name: a.name, generated: a.generated })),
      },
      null,
      2,
    ),
  )
  const url = URL.createObjectURL(
    new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' }),
  )
  download(url, g.name + '.h3.zip')
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
export async function unpack(file: File, assets: Asset[]) {
  const { unzipSync, strFromU8 } = await import('fflate')
  if (file.size > 512 * 1024 * 1024) throw Error('工程包超过 512 MiB')
  let total = 0
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (f) => {
      total += f.originalSize
      if (f.compression !== 0 || total > 512 * 1024 * 1024) throw Error('仅支持 512 MiB 以内的帧屿工程包')
      return true
    },
  })
  if (!files['canvas.json']) throw Error('工程包中缺少 canvas.json')
  const { version, graph, media } = JSON.parse(strFromU8(files['canvas.json']))
  if (version !== 1 || !Array.isArray(media)) throw Error('目前无法读取这个版本的工程')
  validateGraph(graph)
  const ids = new Map<string, string>()
  for (const entry of media) {
    const data = files['media/' + entry.id]
    if (!data) throw Error('工程包缺少素材')
    const mediaFile = new File([data as BlobPart], entry.name)
    const asset =
      // Built-in sample names are installation-specific. Always import the actual bytes.
      assets.find((a) => a.id === entry.id && /^[a-f0-9]{64}$/.test(a.id)) ||
      (entry.generated
        ? await api<Asset>('import-result?name=' + encodeURIComponent(mediaFile.name), mediaFile)
        : await upload(mediaFile))
    ids.set(entry.id, asset.id)
  }
  for (const { data } of graph.nodes) {
    if (data.assetId) {
      if (!ids.has(data.assetId)) throw Error('找不到工程引用的素材')
      data.assetId = ids.get(data.assetId)
    }
  }
  return { ...graph, id: uid(), name: graph.name + ' · 导入' } as Graph
}
