import { team, teamFetch } from './team'
import type { Node, Edge, XYPosition } from '@xyflow/react'
import { edge, uid } from '../shared/graph.mjs'
import { portableProject } from '../shared/archive.mjs'
import { isPending } from '../shared/generation.mjs'
import { timelineOrder } from '../shared/timeline.mjs'
import { reusableCards } from '../shared/workspace.mjs'

export type Media = 'video' | 'image' | 'audio'
export type Kind = Media | 'text' | 'generate' | 'result'
export type Asset = {
  seedanceVideo?: string
  happywanVideo?: string
  mappingId?: string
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
/** Field fingerprints for local change detection, never submitted to the model. */
export type OriginalReference = {
  source: 'import' | 'confirmed'
  prompt: string
  files: { id: string; label: string }[]
  ratio: string
  duration: string
  steps: string
  seed: string
}
export type Cue = { start: number; end: number; text: string }
export type FrameNote = { id: string; frame: number; text: string; done: boolean }
export type CueTrack = { assetId: string; source: number; frames: number; items: Cue[] }
export type CueVariant = { assetId: string; caption?: string; cues?: CueTrack }
export type ImageJob = { id: string; prompt: string; size: string; model: string }
export type ImageVersion = Omit<ImageJob, 'id'> & { assetId: string }
export type Painting = { prompt: string; size: string; versions: ImageVersion[]; job?: ImageJob }
export type Info = {
  videoProfileId?: string
  videoMode?: string
  videoRoles?: Record<string, string>
  resolution?: string
  ltxResolution?: string
  ltxBackground?: boolean
  usage?: 'trial' | 'off'
  branchOf?: string
  paint?: Painting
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
  marker?: { label: string; color: string }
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
  timeNotes?: Record<string, FrameNote[]>
  originalReference?: OriginalReference
  caption?: string
  cues?: CueTrack
  cueVariants?: CueVariant[]
  cuts?: Array<{ assetId: string; start: number; end: number }>
  keepUntilNext?: { selected: string; latest: string }
}
export type Card = Node<Info, 'studio'>
export type Graph = {
  id: string
  name: string
  nodes: Card[]
  edges: Edge[]
  revision?: number
  shotOrder?: string[]
}
export type Project = { id: string; name: string; count: number; updated: number }
export type Input = {
  videoMode?: string
  resolution?: string
  ltxBackground?: boolean
  files: { id: string; title: string; label: string; mappingId?: string; role?: string }[]
  prompt: string
  ratio: string
  duration: number
  steps: number
  seed: number
}
export type TrialCell = {
  index: number
  promptIndex: number
  imageIndex: number
  seedIndex: number
  prompt: string
  imageId?: string
  imageLabel?: string
}
export type CreditReceipt = {
  checkedAt: number
  settled: boolean
  deducted: number
  preDeducted: number
  returned: number
}
export type Run = {
  personal?: boolean
  teamId?: string
  teamName?: string
  credits?: CreditReceipt
  estimatedCost?: ReturnType<typeof import('../shared/videoPricing.mjs').videoCost>
  audioSeconds?: number
  sourceOnly?: boolean
  teamWaiting?: boolean
  teamPosition?: number
  cell?: TrialCell
  acceptedAt?: number
  lastPollAt?: number
  pollCount?: number
  metrics?: { inferenceSeconds?: number; peakMemoryMB?: number; queueMs?: number; generationMs?: number }
  teamMs?: number
  timing?: { at: number; interval: number; sample?: { basis: string; count: number; ms: number } }
  startedAt?: number
  remoteComplete?: boolean
  remoteCompletedAt?: number
  id: string
  nodeId: string
  created: number
  updated?: number
  queueId?: string
  variant?: boolean
  endpoint?: string
  profileId?: string
  protocol?: string
  videoId?: string
  retryAfter?: number
  assetId?: string
  error?: string
  status: string
  progress: number
  input: Input
  model?: string
}
export type BatchItem = {
  connection?: Connection
  estimatedCost?: ReturnType<typeof import('../shared/videoPricing.mjs').videoCost>
  billableSeconds?: number
  teamWaiting?: boolean
  teamPosition?: number
  cell?: TrialCell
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
export type Variants = {
  seeds: number[]
  parallel: number
  prompts?: string[]
  images?: string[]
  imageLabel?: string
}
export type Batch = {
  teamId?: string
  teamName?: string
  profileId?: string
  external?: boolean
  created: number
  protocol?: string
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
  connection: Connection
  variants?: Variants
  id: string
  items: { nodeId: string; connection?: Connection; expected: Input; dependsOn?: string[] }[]
  endpoint: string
  model: string
}
export const batchActive = (q?: Batch | null) => !!q && ['running', 'paused', 'stopping'].includes(q.status)
export type Activity = { queue?: Batch | null; assets: Asset[]; runs: Run[]; busy?: string }
export type CatalogVersion = {
  name: string
  category: string
  revision: number
  versionName?: string
  items: Array<{ id: string; label: string }>
}
export type CatalogEntry = CatalogVersion & { id: string; history?: CatalogVersion[] }
export type Initial = Activity & {
  videoChoices?: VideoChoices
  storageIssues?: string[]
  videoAdapters?: unknown[]
  imageSettings?: import('./imageSettings').ImageSettings
  connection: Connection
  catalog?: CatalogEntry[]
  projects: Project[]
  graph: Graph
  notice?: string
}
export type Capabilities = Partial<
  Pick<
    VideoLimits,
    | 'maxImages'
    | 'maxVideos'
    | 'maxAudio'
    | 'maxReferences'
    | 'maxPrompt'
    | 'ratios'
    | 'durations'
    | 'maxSteps'
    | 'minSteps'
    | 'resolutions'
  >
> & { modes?: string[] }
export function usesStartupName(entry: { id: string; name: string }) {
  return entry.id === 'default' && (entry.name === '启动默认' || entry.name === '本机配置')
}
export type Connection = {
  platformId?: string
  platformName?: string
  personal?: boolean
  accountId?: string
  accountName?: string
  source?: 'account' | 'catalog'
  teamVisible?: boolean
  capabilities?: Capabilities
  teamId?: string
  teamName?: string
  external?: boolean
  base?: string
  id: string
  revision: string
  name: string
  protocol?: string
  model?: string
}
export type VideoChoices = {
  items: Connection[]
  defaultId: string
  selectedId: string
  unavailable?: boolean
}
export type VideoChoiceState = {
  videoAdapters?: unknown[]
  videoChoices: VideoChoices
  connection: Connection
}
export type VideoLimits = ReturnType<typeof import('../shared/protocols.mjs').videoLimits>
export type Health = {
  configuredOnly?: boolean
  modelListUnsupported?: boolean
  limits?: VideoLimits
  models?: string[]
  modelListed?: boolean
  ok: boolean
  error?: string
  model?: string
  endpoint?: string
  connection?: Connection
  changed?: boolean
}
export type Panel =
  | 'import'
  | 'marker'
  | 'presets'
  | 'impact'
  | 'storyboard'
  | 'episode'
  | 'paint'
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
  files?: File[]
  preset?: { prompt: string; start: number; end: number }
  imageSetup?: boolean
  initialProtocol?: string
  initialProfileId?: string
  desk?: 'unknown' | 'all' | 'pending' | 'gap' | 'final' | 'changed' | 'issue'
  advanceTo?: string
  ids?: string[]
  previewId?: string
  frameNoteId?: string
  mention?: { start: number; end: number; text: string }
  entryId?: string
  replaceCardId?: string
  query?: string
  type: Panel
  owner?: string
  time?: number
  id?: string
  point?: XYPosition
  reviewed?: string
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
export async function api<T>(
  path: string,
  body?: unknown,
  keepalive = false,
  transferSignal?: AbortSignal,
): Promise<T> {
  const file = body instanceof Blob
  const request = await teamFetch(
    '/api/' + path,
    body === undefined
      ? transferSignal
        ? { signal: transferSignal }
        : path.startsWith('jobs?') || path.startsWith('images/')
          ? { signal: AbortSignal.timeout(10000) }
          : {}
      : {
          method: 'POST',
          signal:
            path === 'jobs'
              ? AbortSignal.timeout(15000)
              : path === 'images'
                ? AbortSignal.timeout(170000)
                : transferSignal,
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
  shotOrder: loadOrder(g),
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
export function cloneSet(g: Graph, ids: string[], dx: number, dy: number, runs: Run[] = [], trial = false) {
  const selected = withPairs(g, ids)
  const frames = new Map<string, string>()
  const next = new Map(Array.from(selected, (i) => [i, uid()]))
  const nodes = reusableCards(
    g.nodes.filter((n) => selected.has(n.id)),
    runs,
  ).map((n) => {
    const data = n.data
    if (data.owner) data.owner = next.get(data.owner)
    if (data.kind === 'generate') {
      if (data.videoRoles)
        data.videoRoles = Object.fromEntries(
          Object.entries(data.videoRoles).map(([id, role]) => [next.get(id) ?? id, role]),
        )
      if (trial) {
        data.branchOf = data.branchOf ?? n.id
        data.usage = 'trial'
      } else if (data.branchOf) data.branchOf = next.get(data.branchOf)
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
  // The default timeline uses insertion order for shots without time codes.
  const positions = new Map(nodes.map((n) => [n.id, n.position]))
  return { ...g, nodes: g.nodes.map((n) => ({ ...n, position: positions.get(n.id) ?? n.position })) }
}

export function loadOrder(graph: Graph) {
  return timelineOrder(graph, graph.shotOrder)
}

// Legacy browser order is an optional import, never implicit project state.
// Keep the original record even after migration so another window can recover it.
export function legacyOrder(graph: Graph) {
  if (team.mode === 'team') return
  const legacyName = 'h3-timeline-order-' + graph.id
  try {
    const raw = localStorage.getItem(legacyName)
    if (!raw || localStorage.getItem(legacyName + '-migrated') === raw) return
    const ids = timelineOrder(graph, JSON.parse(raw))
    if (!ids.length) return
    return {
      ids,
      acknowledge: () => {
        try {
          localStorage.setItem(legacyName + '-migrated', raw)
        } catch {
          // Order is stored by the project. This only dismisses the local prompt.
        }
      },
    }
  } catch {
    return undefined
  }
}
type Progress = (n: number, total: number) => void
export async function pack(g: Graph, activity: Activity, progress: Progress) {
  const doc = portableProject(clean(g), activity.assets, activity.runs, loadOrder(g))
  return downloadBundle(doc, activity.assets, g.name + '.h3.zip', progress)
}

export async function downloadBundle(doc: unknown, assets: Asset[], filename: string, progress: Progress) {
  const { writePackage } = await import('../shared/package.mjs')
  const blob = await writePackage(
    doc,
    async ({ id }: Asset) => {
      const asset = getAsset(assets, id)
      if (!asset) throw Error('缺少素材，请刷新画布再试')
      const response = await fetch(asset.url)
      if (!response.ok) throw Error('读取素材失败 ' + asset.name)
      return response.blob()
    },
    progress,
  )
  const url = URL.createObjectURL(blob)
  download(url, filename)
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export async function unpack(file: File, assets: Asset[], progress: Progress) {
  const { doc, repaired } = await uploadBundle(file, assets, progress)
  return { ...(await api<Graph>('import-project', doc)), repaired }
}

export async function uploadBundle(
  file: File,
  assets: Asset[],
  progress: Progress,
  template = false,
  only?: Set<string>,
) {
  const { readPackage } = await import('../shared/package.mjs')
  const indexed = new Set(assets.map((a) => a.id))
  let repaired = 0
  const doc = await readPackage(
    file,
    async (entry: Asset, read: () => Promise<Blob>) => {
      if (only && !only.has(entry.id)) return entry.id
      const data = new File([await read()], entry.name)
      const hash = /^[a-f0-9]{64}$/.test(entry.id)
      const path = entry.generated ? 'import-result' : 'assets'
      const asset = await api<Asset>(
        path + '?name=' + encodeURIComponent(entry.name) + (hash ? '&expected=' + entry.id : ''),
        data,
      )
      if (hash && indexed.has(entry.id)) repaired++
      return asset.id
    },
    progress,
    async (ids: string[]) => {
      const requested = only ? ids.filter((id) => only.has(id)) : ids
      if (only && !requested.length) throw Error('该工程包不包含待补回的素材，请选择其他工程包。')
      return requested.length ? api<string[]>('assets/verify', { ids: requested }) : []
    },
    template,
  )
  return { doc, repaired }
}
