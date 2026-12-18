import { t, statusLabel } from './language'
import {
  Activity as ToolView,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { createRoot } from 'react-dom/client'
import {
  Background,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
  useNodesInitialized,
  type Edge,
  type XYPosition,
  type Viewport,
  type FitViewOptions,
} from '@xyflow/react'
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  PencilLine,
  Dices,
  HardDrive,
  History as SnapshotIcon,
  GalleryHorizontalEnd,
  Columns2,
  ListVideo,
  Ellipsis,
  ListChecks,
  BookmarkPlus,
  Group,
  Search,
  ArrowDownToLine,
  Check,
  ChevronDown,
  CircleHelp,
  Clapperboard,
  CloudCheck,
  Copy,
  Download,
  FileArchive,
  FilePlus2,
  FolderOpen,
  FolderHeart,
  Hand,
  History,
  Images,
  LayoutGrid,
  Map as MapIcon,
  Maximize,
  Minus,
  MousePointer2,
  Pencil,
  Plus,
  Redo2,
  Settings2,
  Trash2,
  Type,
  Undo2,
  Upload,
  Workflow,
  LoaderCircle,
  Link2Off,
  Video,
  ImagePlus,
} from 'lucide-react'
import { assemble, canLink, check, edge, generator, node, output, template, uid } from '../shared/graph.mjs'
import { Welcome } from './Guide'
import cases from '../shared/cases.json'
import { downloadOwner, inspectTakes, inputChanges } from '../shared/takes.mjs'
import {
  api,
  arrange,
  loadOrder,
  clean,
  cloneSet,
  download,
  downloadTake,
  type RepeatChoice,
  getAsset,
  pack,
  shortName,
  upload,
  unpack,
  withPairs,
  batchActive,
  type BatchRequest,
  type Batch,
  type Activity,
  type Asset,
  type Card,
  type Graph,
  type Info,
  type Health,
  type Initial,
  type Menu,
  type Overlay,
  type Run,
} from './model'
import { Studio, Button } from './Nodes'
import { GenerationNotice } from './Generation'
import { isPending, needsReview, describeRun, unreadTask } from '../shared/generation.mjs'
import { useGraph } from './useGraph'
import { Chapters, SceneFrames, collectScenes } from './Scenes'
import '@xyflow/react/dist/style.css'
import './style.css'
import './scenes.css'
import { Navigator, SelectionBar } from './Navigator'
import { Frames, WorkspaceDialog, type WorkspaceAction } from './Workspace'
import { prepareResults, changeReferences, setFrame, snapshot } from '../shared/workspace.mjs'
import './workspace.css'
import { timeline } from '../shared/timeline.mjs'
import { activeShot, focusGroup, openTool } from '../shared/experience.mjs'
import './experience.css'
import './language.css'
import { LockKeyhole, LockKeyholeOpen } from 'lucide-react'
import { BoardContext, BoardCard, BoardGuides, BoardViews, useBoardTools } from './BoardTools'

import { attachEntry } from '../shared/catalog.mjs'
import type { CatalogEntry } from './model'
const Catalog = lazy(() => import('./Catalog'))
const ShotEditor = lazy(() => import('./ShotEditor'))

const StudioTools = lazy(() => import('./StudioTools'))
const Panel = lazy(() => import('./Panels').then((m) => ({ default: m.Panel })))
const Timeline = lazy(() => import('./Timeline').then((m) => ({ default: m.Timeline })))
const Compare = lazy(() => import('./Compare').then((m) => ({ default: m.Compare })))
const Queue = lazy(() => import('./Queue').then((m) => ({ default: m.Queue })))
const nodeTypes = { studio: BoardCard }
const savedKey = 'h3-current'
const viewKey = (id: string) => 'h3-view-' + id
function fitOptions(): FitViewOptions<Card> {
  const small = innerWidth <= 760 || innerHeight <= 590
  return {
    padding: {
      left: small ? '24px' : '112px',
      right: small ? '24px' : '58px',
      top: small ? '72px' : '45px',
      bottom: '74px',
    },
    maxZoom: 1.16,
    minZoom: 0.15,
  }
}
const selected = (g: Graph) => g.nodes.filter((n) => n.selected).map((n) => n.id)
const unselect = <T extends { selected?: boolean }>(n: T): T => (n.selected ? { ...n, selected: false } : n)
const point = (x: number, y: number) => ({ x, y })
const isField = (el: EventTarget | null) =>
  el instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
const message = (e: unknown) => (e instanceof Error ? e.message : '操作未完成')
function Editor({ init, load }: { init: Initial; load: (id: string, notice?: string) => Promise<void> }) {
  const [toast, say] = useState('')
  const toastTime = useRef<number>(0)
  const [undoAt, offerUndo] = useState<number>()
  function notify(msg: string, undo?: number) {
    offerUndo(undo)
    say(msg)
    clearTimeout(toastTime.current)
    toastTime.current = window.setTimeout(() => say(''), 3600)
  }
  useEffect(() => {
    if (init.notice) notify(init.notice)
    return () => clearTimeout(toastTime.current)
  }, [])
  const { graph, live, flush, apply, edit, saved, travel, canUndo, canRedo, changeNumber } = useGraph(
    init.graph,
    notify,
  )
  const [catalog, setCatalog] = useState(init.catalog || [])
  const [activity, setActivity] = useState<Activity>(init)
  const { assets, runs, busy, queue } = activity
  const takes = useMemo(() => inspectTakes(graph, assets, runs), [graph, assets, runs])
  const queued = batchActive(queue)
  const queueDot = queued && <i className={'queue-badge ' + queue?.status} />
  const [submitting, setSubmitting] = useState(false)
  const pendingSubmission = useRef(false)
  const [attempt, setAttempt] = useState<Run>()
  const [offline, setOffline] = useState(false)
  const trackKey = 'frameislet-task-' + graph.id
  const readKey = 'frameislet-read-' + graph.id
  const [tracked, track] = useState<string | undefined>(() =>
    unreadTask(init.runs[0], sessionStorage.getItem(trackKey), localStorage.getItem(readKey)),
  )
  const active = runs.find(isPending)
  const batch = queued && queue ? queue : undefined
  const currentItem =
    batch?.items.find((i) => i.status === 'running') || batch?.items.find((i) => i.status === 'failed')
  const notice =
    active ||
    (batch
      ? runs.find((r) => r.id === currentItem?.jobId)
      : busy
        ? undefined
        : attempt || runs.find((r) => r.id === tracked))
  const noticeInfo = notice && describeRun(notice, offline)
  const uncertainLocal = attempt?.status === 'unconfirmed'
  useEffect(() => {
    if (active) track(active.id)
  }, [active?.id])
  useEffect(() => {
    if (tracked) sessionStorage.setItem(trackKey, tracked)
    else sessionStorage.removeItem(trackKey)
  }, [tracked])
  const [health, setHealth] = useState<Health>()
  const [hand, setHand] = useState(false)
  const [map, setMap] = useState(false)
  const [hoverDrop, setHoverDrop] = useState(false)
  const [panels, setPanels] = useState<Overlay[]>([])
  const panel = panels.at(-1),
    parent = panels.at(-2)
  function open(next?: Overlay) {
    setPanels((path) => openTool(path, next))
  }
  function back() {
    setPanels((path) => path.slice(0, -1))
  }
  function locateAndClose(id: string) {
    open(undefined)
    focusNode(id)
  }
  const [menu, pop] = useState<Menu>()
  const [navigation, navigate] = useState(false)
  const [action, setAction] = useState<WorkspaceAction>()
  useEffect(() => {
    if (menu || panel || action) navigate(false)
  }, [menu, panel, action])
  const [zoom, showZoom] = useState(100)
  const [processing, showProcessing] = useState('')
  const flow = useReactFlow<Card>()
  const files = useRef<HTMLInputElement>(null)
  const projectFile = useRef<HTMLInputElement>(null)
  const uploadTo = useRef<{ id?: string; point?: XYPosition }>({})
  const clipboard = useRef<{ g: Graph; ids: string[]; offset: number } | undefined>(undefined)
  const gesture = useRef<string>('')
  const view = useMemo<Viewport | undefined>(() => {
    const stored = JSON.parse(localStorage.getItem(viewKey(init.graph.id)) || 'null')
    if (stored?.width === innerWidth && stored.height === innerHeight) return stored.view
  }, [])
  const scenes = useMemo(() => collectScenes(graph.nodes), [graph.nodes])
  const [current, setCurrent] = useState<string>(() =>
    scenes.length ? (sessionStorage.getItem('scene-' + graph.id) ?? scenes[0].id) : '',
  )
  const shots = useMemo(
    () => timeline(graph, assets, runs, loadOrder(graph)).shots,
    [graph, assets, runs, panel?.type],
  )
  const shotIndex = activeShot(graph.nodes, shots, current)
  const chosenShot = shots[shotIndex]
  const [allWires, setAllWires] = useState(false)
  const activeScene = useRef(current)
  const board = useBoardTools(graph, zoom, pick, notify, current, (id) => {
    activeScene.current = id
    setCurrent(id)
    sessionStorage.setItem('scene-' + graph.id, id)
  })
  function visit(id: string, duration = 280) {
    const groups = collectScenes(live.current.nodes)
    if (!groups.length) {
      void fit(duration)
      return
    }
    const chapter = groups.find((g) => g.id === id)
    const narrow = innerWidth <= 600
    const story = chapter && narrow && shots.find((s) => chapter.shots.some((n) => n.id === s.id))
    if (story) {
      const node = live.current.nodes.find((n) => n.id === story.id)
      if (node) {
        activeScene.current = id
        setCurrent(id)
        sessionStorage.setItem('scene-' + graph.id, id)
        locate(node.id, duration)
        return
      }
    }
    const target = chapter ? [chapter] : groups
    const x = Math.min(...target.map((g) => g.box.x)),
      y = Math.min(...target.map((g) => g.box.y))
    const right = Math.max(...target.map((g) => g.box.x + g.box.width)),
      bottom = Math.max(...target.map((g) => g.box.y + g.box.height))
    const leftPad = innerWidth <= 760 || innerHeight <= 590 ? 14 : 102
    const bar = innerWidth <= 920 ? 57 : 64
    const topPad = leftPad === 14 ? 116 : 75
    const width = innerWidth - leftPad - 28,
      height = innerHeight - bar - topPad - 78
    const scale = Math.max(0.035, Math.min(width / (right - x), height / (bottom - y), 1.1))
    activeScene.current = chapter?.id || ''
    setCurrent(activeScene.current)
    sessionStorage.setItem('scene-' + graph.id, activeScene.current)
    void flow.setViewport(
      {
        zoom: scale,
        x: leftPad + (width - (right - x) * scale) / 2 - x * scale,
        y: topPad + (height - (bottom - y) * scale) / 2 - y * scale,
      },
      { duration },
    )
  }
  function selectScene(id: string) {
    const g = live.current
    apply(
      {
        ...g,
        nodes: g.nodes.map((n) => ({ ...n, selected: n.data.scene?.id === id && !board.hidden.has(n.id) })),
        edges: g.edges.map(unselect),
      },
      'ui',
    )
  }
  const measured = useNodesInitialized()
  const fitted = useRef(Boolean(view) || !init.graph.nodes.length)
  useEffect(() => {
    if (measured && !fitted.current) {
      fitted.current = true
      visit(activeScene.current, 0)
    }
  }, [measured])
  const fit = (duration = 260) => flow.fitView({ ...fitOptions(), duration, includeHiddenNodes: true })
  useEffect(() => {
    let delay = 0
    const resize = () => {
      clearTimeout(delay)
      delay = window.setTimeout(() => {
        if (live.current.nodes.length) visit(activeScene.current, 0)
      }, 130)
    }
    window.addEventListener('resize', resize)
    return () => {
      clearTimeout(delay)
      window.removeEventListener('resize', resize)
    }
  }, [])
  const center = () => flow.screenToFlowPosition(point(innerWidth / 2 + 18, innerHeight / 2 + 18))
  function locate(id: string, duration = 300) {
    if (duration > 0) board.reveal(id)
    const n = live.current.nodes.find((n) => n.id === id)
    if (n)
      void flow.setCenter(
        n.position.x + (n.measured?.width || 340) / 2,
        n.position.y + (n.measured?.height || 280) / 2,
        {
          zoom: Math.max(
            0.1,
            Math.min(
              1,
              (innerHeight - (innerWidth <= 760 ? 310 : 220)) / (n.measured?.height || 500),
              (innerWidth - 44) / (n.measured?.width || 410),
            ),
          ),
          duration,
        },
      )
  }
  function pick(ids: string[]) {
    const g = live.current
    const list = new Set(ids)
    apply(
      { ...g, nodes: g.nodes.map((n) => ({ ...n, selected: list.has(n.id) })), edges: g.edges.map(unselect) },
      'ui',
    )
  }
  function focusNode(id: string) {
    const n = live.current.nodes.find((n) => n.id === id)
    if (!n) return
    pick([id])
    activeScene.current = n.data.scene?.id || ''
    setCurrent(activeScene.current)
    sessionStorage.setItem('scene-' + graph.id, activeScene.current)
    locate(id)
  }
  function group(ids = selected(live.current)) {
    const members = live.current.nodes.filter((n) => ids.includes(n.id))
    const frame = members[0]?.data.frame
    const existing =
      frame &&
      members.every((n) => n.data.frame?.id === frame.id) &&
      live.current.nodes.filter((n) => n.data.frame?.id === frame.id).length === members.length
    if (!existing && members.length < 2) return notify('请先选中至少两个节点')
    setAction({ type: 'group', ids, frame: existing ? frame : undefined })
  }
  function saveTemplate(ids = selected(live.current)) {
    const first = live.current.nodes.find((n) => ids.includes(n.id))
    if (first)
      setAction({
        type: 'save',
        ids,
        name: first.data.frame?.name || (ids.length === 1 ? first.data.title : graph.name + ' · 片段'),
      })
  }
  async function finish(value: string) {
    if (!action) return
    const g = live.current
    if (action.type === 'save') {
      await api('templates', snapshot(g, action.ids, runs, value))
      notify('已保存到「模板库 → 我的模板」')
    } else {
      apply(setFrame(g, action.ids, value ? { id: action.frame?.id || uid(), name: value } : undefined))
      notify(value ? '已分组，点击组名选中全部成员' : '已取消分组')
    }
  }
  function placeTemplate(source: Graph) {
    const g = live.current
    if (source.nodes.some((n) => n.data.assetId && !getAsset(assets, n.data.assetId)))
      throw Error('素材列表已更新，请刷新画布再试')
    const c = center()
    const left = Math.min(...source.nodes.map((n) => n.position.x))
    const top = Math.min(...source.nodes.map((n) => n.position.y))
    const x = g.nodes.length
      ? Math.max(...g.nodes.map((n) => n.position.x + (n.measured?.width || 400))) + 135
      : c.x - 250
    const copy = cloneSet(
      source,
      source.nodes.map((n) => n.id),
      x - left,
      c.y - 160 - top,
    )
    insert(copy.nodes, copy.edges, false, true)
    open(undefined)
    setTimeout(() => {
      if (live.current.nodes.some((n) => n.id === copy.nodes[0].id))
        void flow.fitView({ ...fitOptions(), nodes: copy.nodes, duration: 300 })
    }, 90)
    notify('已插入 ' + copy.nodes.length + ' 个节点，可撤销')
  }
  const healthRequest = useRef(0)
  function refreshHealth(reset = false) {
    if (reset) setHealth(undefined)
    const version = ++healthRequest.current
    const update = (h: Health) => {
      if (healthRequest.current === version) setHealth(h)
    }

    api<Health>('health')
      .then(update)
      .catch(() => update({ ok: false, error: '无法访问本地画布服务' }))
  }
  const jobRequest = useRef(0)
  async function jobs() {
    const seq = ++jobRequest.current
    try {
      const a = await api<Activity>('jobs?project=' + graph.id)
      if (seq !== jobRequest.current) return
      setActivity(a)
      setOffline(false)
      setAttempt((prev) => {
        if (prev?.status !== 'unconfirmed') return prev
        if (a.runs.some((r) => r.id === prev.id)) return undefined
        // A lost POST response is reconciled by its original ID, never a new POST.
        return { ...prev, status: 'blocked', error: '本机没有查到这次请求，请核对生成记录后再试。' }
      })
    } catch (e) {
      if (seq === jobRequest.current) setOffline(true)
      throw e
    }
  }
  useEffect(() => {
    refreshHealth()
    const timer = setInterval(refreshHealth, 30000)
    const focus = () => {
      void jobs().catch(() => {})
      refreshHealth()
    }
    window.addEventListener('focus', focus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', focus)
    }
  }, [])
  useEffect(() => {
    const delay =
      active?.status === 'submitting'
        ? 900
        : panel?.type === 'queue' || panel?.type === 'variants'
          ? 1500
          : busy || offline || uncertainLocal
            ? 2400
            : 18000
    let cancelled = false
    async function poll() {
      await jobs().catch(() => {})
      if (!cancelled) t = window.setTimeout(poll, delay)
    }
    let t = window.setTimeout(poll, delay)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [busy, active?.status, panel?.type, offline, uncertainLocal])
  useEffect(() => {
    document.title = graph.name + ' · FrameIslet 帧屿'
  }, [graph.name])
  function runAsync(fn: () => Promise<unknown>) {
    void fn().catch((e) => notify(message(e)))
  }
  function changeProject(id: string) {
    runAsync(async () => {
      await flush()
      await load(id)
    })
  }
  async function create(g: Graph) {
    await flush()
    await api('projects', { graph: clean(g), revision: 0 })
    await load(g.id)
  }
  function newProject(key?: string, name?: string) {
    if (key === 'walkthrough') {
      const demo = template(
        cases.find((c) => c.key === 'pair'),
        uid(),
        name || '纸船 · 双镜练习',
      )
      const first = demo.nodes.find((n) => n.data.kind === 'generate')!
      const output = demo.nodes.find((n) => n.data.kind === 'result')!
      first.data.title = 'K01 · 出发'
      output.data.assetId = 'motion'
      const [second, final] = generator(uid(), uid(), 424, 622, '图1 纸船离开桥下，跟随船头拉远。')
      second.data.title = 'K02 · 远去'
      final.data.assetId = 'motion'
      first.data.cuts = [{ assetId: 'motion', start: 0, end: 2.5 }]
      second.data.cuts = [{ assetId: 'motion', start: 2.5, end: 5 }]
      demo.nodes.push(second, final)
      demo.edges.push(edge(demo.nodes[0].id, second.id), edge(second.id, final.id))
      runAsync(() => create(demo))
      return
    }
    runAsync(() =>
      create(
        template(
          cases.find((c) => c.key === key),
          uid(),
          name,
        ) as Graph,
      ),
    )
  }
  async function archive(file?: File) {
    showProcessing(file ? '正在导入工程…' : '正在整理素材…')
    try {
      const progress = (n: number, total: number) =>
        showProcessing((file ? '正在导入' : '正在打包全部版本') + ' · ' + n + ' / ' + total)
      if (file) {
        await flush()
        const imported = await unpack(file, assets, progress)
        await load(imported.id, imported.orderSaved ? undefined : '工程已导入，但浏览器未能保存时间线顺序。')
      } else {
        // A conflicted tab must still be able to export its unsaved edits.
        const latest = await api<Activity>('jobs?project=' + graph.id)
        await pack(live.current, latest, progress)
      }
    } catch (e) {
      notify(message(e))
    } finally {
      showProcessing('')
    }
  }
  async function startQueue(request: BatchRequest) {
    if (busy || pendingSubmission.current || uncertainLocal) throw Error('已有任务或队列，请先处理当前任务')
    pendingSubmission.current = true
    setSubmitting(true)
    try {
      const current = live.current
      const chosen = request.variants && takes.get(request.items[0].nodeId)?.current
      const prepared = chosen
        ? {
            ...current,
            nodes: current.nodes.map((n) =>
              n.data.owner === request.items[0].nodeId
                ? { ...n, data: { ...n.data, runId: chosen.id, keepUntilNext: undefined } }
                : n,
            ),
          }
        : prepareResults(
            current,
            request.items.map((i) => i.nodeId),
            runs,
          )
      if (prepared !== current) apply(prepared)
      const revision = await flush()
      const queue = await api<Batch>('queue', {
        ...request,
        projectId: graph.id,
        revision,
        order: loadOrder(current),
      })
      ++jobRequest.current
      setAttempt(undefined)
      track(queue.items.find((i) => i.jobId)?.jobId)
      setActivity((a) => ({ ...a, queue, busy: batchActive(queue) ? queue.id : undefined }))
    } finally {
      pendingSubmission.current = false
      setSubmitting(false)
      void jobs().catch(() => {})
    }
  }
  async function generate(id: string, reviewed = false, choice?: RepeatChoice) {
    if (busy || pendingSubmission.current || uncertainLocal)
      return notify('已有任务在处理，请查看生成动态，无需重复提交')
    if (!reviewed && needsReview(runs.find((r) => r.nodeId === id))) {
      open({ type: 'history', id })
      return
    }
    const input = assemble(live.current, id, assets, runs)
    const error = check(input, assets)
    const match = takes.get(id)?.matches.at(-1)
    if (!error && match?.run && !inputChanges(match.run.input, input).length && !choice) {
      open({ type: 'repeat', id, reviewed })
      return
    }
    if (
      choice &&
      (choice.version !== match?.id || !match.run || inputChanges(match.run.input, input).length)
    ) {
      open({ type: 'context', id })
      return notify('镜头输入已变化，请重新核对后生成')
    }
    if (choice?.seed !== undefined) input.seed = choice.seed
    const draft: Run = { id: uid(), nodeId: id, created: Date.now(), status: 'saving', progress: 0, input }
    track(undefined)
    if (error) {
      setAttempt({ ...draft, status: 'blocked', error })
      open({ type: 'context', id })
      return
    }
    setAttempt(draft)
    // Show saving/sending feedback as soon as the user confirms a render.
    // The new seed also invalidates the old duplicate preview immediately.
    open(undefined)
    pendingSubmission.current = true
    setSubmitting(true)
    let sending = false
    try {
      const current = live.current
      const source =
        choice?.seed === undefined
          ? current
          : {
              ...current,
              nodes: current.nodes.map((n) =>
                n.id === id ? { ...n, data: { ...n.data, seed: input.seed } } : n,
              ),
            }
      const prepared = prepareResults(source, [id], runs)
      if (prepared !== current) {
        apply(prepared)
        const scene = current.nodes.find((n) => n.id === id)?.data.scene
        if (scene) setTimeout(() => visit(scene.id), 100)
      }
      const revision = await flush()
      sending = true
      setAttempt({ ...draft, status: 'sending' })
      const job = await api<Run>('jobs', {
        id: draft.id,
        projectId: graph.id,
        nodeId: id,
        revision,
        expected: input,
      })
      ++jobRequest.current
      setOffline(false)
      setAttempt(undefined)
      track(job.id)
      setActivity((a) => ({
        ...a,
        runs: [job, ...a.runs.filter((r) => r.id !== job.id)],
        busy: isPending(job) ? job.id : undefined,
      }))
    } catch (e) {
      const refused = e instanceof Error && 'status' in e && Number(e.status) >= 400 && Number(e.status) < 500
      const unknown = sending && !refused
      setAttempt({
        ...draft,
        status: unknown ? 'unconfirmed' : 'blocked',
        error: e instanceof TypeError ? '无法连接本机画布，请检查本机服务。' : message(e),
      })
      if (unknown) track(draft.id)
      void jobs().catch(() => {})
    } finally {
      pendingSubmission.current = false
      setSubmitting(false)
    }
  }
  function resume(run: Run, id?: string) {
    runAsync(async () => {
      const resumed = await api<Run>('resume', { id: run.id, videoId: id })
      ++jobRequest.current
      track(resumed.id)
      setAttempt(undefined)
      setActivity((a) => ({
        ...a,
        runs: a.runs.map((r) => (r.id === resumed.id ? resumed : r)),
        busy: resumed.id,
      }))
      open(undefined)
      void jobs().catch(() => {})
    })
  }
  function insert(nodes: Card[], edges: Edge[] = [], reframe = false, trackView = false) {
    const g = live.current
    apply(
      { ...g, nodes: [...g.nodes.map(unselect), ...nodes], edges: [...g.edges.map(unselect), ...edges] },
      'edit',
      '',
      trackView,
    )
    if (reframe)
      setTimeout(() => {
        const group = focusGroup(
          live.current.nodes,
          nodes.map((n) => n.id),
        )
        if (group.length) void flow.fitView({ ...fitOptions(), nodes: group, duration: 220, maxZoom: 1.05 })
      }, 80)
  }
  function free(x: number, y: number, extra: Card[] = []) {
    const list = [...live.current.nodes, ...extra]
    while (
      list.some(
        (n) =>
          Math.abs(n.position.x - x) < 285 &&
          Math.abs(n.position.y - y) < (n.data.kind === 'generate' ? 490 : 222),
      )
    )
      y += 274
    return { x, y }
  }
  function addText(p?: XYPosition) {
    const c = p || center()
    const pos = p || free(c.x - 151, c.y - 115)
    const n = node(uid(), pos.x, pos.y, { kind: 'text', title: '文本', text: '' })
    insert([{ ...n, selected: true } as Card], [], !p)
    setTimeout(
      () => document.querySelector<HTMLTextAreaElement>('[data-id="' + n.id + '"] .note')?.focus(),
      120,
    )
  }
  function addGen(p?: XYPosition, sources = selected(live.current)) {
    const refs = live.current.nodes.filter((n) => sources.includes(n.id) && n.data.kind !== 'generate')
    const c = center()
    const x = refs.length
      ? Math.max(...refs.map((n) => n.position.x + (n.measured?.width || 325))) + 130
      : c.x - 410
    const y = refs.length ? refs[0].position.y - 120 : c.y - 245
    const pos = p || free(x, y)
    const gen = uid(),
      result = uid()
    const pair = generator(gen, result, pos.x, pos.y) as Card[]
    pair[0].selected = true
    insert(pair, [...refs.map((n) => edge(n.id, gen)), edge(gen, result)], true)
    return gen
  }
  function restoreShot(run: Run) {
    const { files, ...params } = run.input
    const reference = files.map((f) => getAsset(assets, f.id))
    if (reference.some((a) => !a)) return notify('有参考素材缺失，无法还原此镜头')
    const g = live.current
    const y = Math.max(0, ...g.nodes.map((n) => n.position.y + (n.measured?.height || 260))) + 100
    const gen = uid(),
      result = uid()
    const pair = generator(gen, result, 424, y + Math.max(0, (files.length - 2) * 138))
    pair[0].data = { ...pair[0].data, ...params }
    pair[0].selected = true
    const refs = files.map((f, i) =>
      node(uid(), 0, y + i * 276, { title: f.title, kind: reference[i]!.kind, assetId: f.id }),
    )
    insert([...refs, ...pair], [...refs.map((n) => edge(n.id, gen)), edge(gen, result)], true, true)
    open(undefined)
    notify('已还原为独立镜头，未提交生成')
  }
  function linkToNew(id: string) {
    addGen(undefined, [id])
  }
  function referencePosition(gen: Card | undefined, extra: Card[], c: XYPosition) {
    const all = [...live.current.nodes, ...extra]
    const scene = gen?.data.scene
    const pos = free(gen ? gen.position.x - 410 : c.x - 165, gen ? gen.position.y + 88 : c.y - 110, extra)
    if (scene && gen) {
      const row = all.filter((n) => n.data.scene?.id === scene.id && n.data.kind === 'image')
      pos.x = gen.position.x - 410
      pos.y = gen.position.y + 80
      // Prefer the gap next to the shot, otherwise append to its reference row.
      if (
        all.some(
          (n) =>
            n.position.x < pos.x + 340 &&
            n.position.x + (n.measured?.width || 360) > pos.x - 20 &&
            n.position.y < pos.y + 370 &&
            n.position.y + (n.measured?.height || 460) > pos.y - 20,
        )
      ) {
        pos.x = Math.max(gen.position.x, ...row.map((n) => n.position.x + 350))
        pos.y = row[0]?.position.y ?? gen.position.y + 648
        while (all.some((n) => Math.abs(n.position.x - pos.x) < 340 && Math.abs(n.position.y - pos.y) < 390))
          pos.x += 350
      }
    }

    return pos
  }
  function placeMedia(media: Asset[], target?: string, p?: XYPosition) {
    const gen = live.current.nodes.find((n) => n.id === target)
    if (target && !gen) return notify('镜头已移除，刚上传的文件仍在素材库')
    if (gen && ['image', 'audio', 'video'].includes(gen.data.kind)) {
      const a = media[0]
      if (!a || a.kind !== gen.data.kind || media.length !== 1) {
        notify('请选择一份同类型素材进行替换')
        return
      }
      edit(gen.id, { assetId: a.id, title: shortName(a), extracted: undefined })
      notify('已更换素材，原有连线和编号保留')
      return
    }
    const c = center()
    const nodes: Card[] = [],
      edges: Edge[] = []
    for (const [i, a] of media.entries()) {
      const x = p ? p.x : c.x - 155
      const y = p ? p.y : c.y - 110
      const pos = gen ? referencePosition(gen, nodes, c) : free(x, y + i * 270, nodes)
      const n = node(uid(), pos.x, pos.y, {
        kind: a.kind,
        title: shortName(a),
        assetId: a.id,
        scene: gen?.data.scene ? { ...gen.data.scene, ...pos } : undefined,
      })
      nodes.push({ ...n, selected: true } as Card)
      if (gen) edges.push(edge(n.id, gen.id))
    }
    if (!nodes.length) return
    if (!gen) return insert(nodes, edges, !p || media.length > 1, true)
    const g = live.current
    apply({ ...g, nodes: [...g.nodes, ...nodes.map(unselect)], edges: [...g.edges, ...edges] })
    notify('已将 ' + nodes.length + ' 份参考素材连接到「' + gen.data.title + '」', changeNumber.current)
  }
  function insertEntry(entry: CatalogEntry, selected: string[], target: string) {
    const g = live.current
    const c = center()
    if (!target) {
      const media = entry.items.filter((i) => selected.includes(i.id)).map((i) => getAsset(assets, i.id))
      if (media.some((a) => !a)) throw Error('请检查资产文件')
      placeMedia(media as Asset[])
    } else {
      const shot = g.nodes.find((n) => n.id === target)
      const { next, added } = attachEntry(
        g,
        target,
        entry,
        selected,
        assets,
        runs,
        (a, label, extra) => {
          const pos = referencePosition(shot, extra, c)
          const scene = shot?.data.scene
          return node(uid(), pos.x, pos.y, {
            title: label,
            assetId: a.id,
            kind: a.kind,
            scene: scene ? { ...scene, ...pos } : undefined,
          })
        },
        panel?.mention,
      )
      if (next.nodes.find((n) => n.id === target)?.data.prompt !== shot?.data.prompt || added)
        applyEdit(next, '已引用「' + entry.name + '」 · 新增 ' + added + ' 份参考，编号已写入提示词')
      else notify('这组参考已连接，保留原有编号')
    }
    back()
  }
  function addReference(asset: Asset, target?: string, extracted?: Info['extracted'], title?: string) {
    const g = live.current
    const gen = g.nodes.find((n) => n.id === target && n.data.kind === 'generate')
    if (target && !gen) throw Error('目标镜头已移除，请重新选择')
    const c = center()
    const pos = referencePosition(gen, [], c)
    const scene = gen?.data.scene
    const n = node(uid(), pos.x, pos.y, {
      kind: asset.kind,
      title: title || shortName(asset),
      assetId: asset.id,
      extracted,
      scene: scene ? { ...scene, ...pos } : undefined,
    })
    ++jobRequest.current
    setActivity((prev) => ({ ...prev, assets: [asset, ...prev.assets.filter((a) => a.id !== asset.id)] }))
    insert([{ ...n, selected: true }], gen ? [edge(n.id, gen.id)] : [], false, true)
    open(undefined)
    setTimeout(
      () => void flow.fitView({ nodes: gen ? [n, gen] : [n], padding: 0.25, maxZoom: 1, duration: 280 }),
      100,
    )
    notify(gen ? '已连接到「' + gen.data.title + '」，可在生成上下文查看编号' : '已将素材加入画布')
  }
  function adopt(id: string, run: Run) {
    const g = live.current
    if (g.nodes.some((n) => n.data.owner === id && n.data.finalized && n.data.runId !== run.id))
      throw Error('该镜已定稿，先在镜头编辑器解除定稿再采用其他试片')
    if (!g.nodes.some((n) => n.data.owner === id) || run.nodeId !== id || run.status !== 'completed')
      throw Error('成片已变化，请先刷新')
    apply({
      ...g,
      nodes: g.nodes.map((n) =>
        n.id === id
          ? { ...n, data: { ...n.data, seed: run.input.seed } }
          : n.data.owner === id
            ? { ...n, data: { ...n.data, runId: run.id, keepUntilNext: undefined } }
            : n,
      ),
    })
    open(undefined)
    notify('已采用候选成片和种子 ' + run.input.seed + '，其他版本均保留')
  }
  function chooseFiles(id?: string, p?: XYPosition) {
    uploadTo.current = { id, point: p }
    const target = live.current.nodes.find((n) => n.id === id)
    const picker = files.current
    if (picker) {
      const formats: Record<string, string> = {
        image: '.png,.jpg,.jpeg,.webp',
        video: '.mov,.mp4',
        audio: '.wav,.mp3',
      }
      const replace = target && formats[target.data.kind]
      picker.accept = replace || Object.values(formats).join(',')
      picker.multiple = !replace
      picker.click()
    }
  }
  async function importFiles(blobs: File[], target?: string, p?: XYPosition) {
    if (!blobs.length) return
    const media: Asset[] = []
    const errors: string[] = []
    showProcessing('正在检查素材…')
    for (const file of blobs) {
      try {
        media.push(await upload(file))
      } catch (e) {
        errors.push(file.name + ' · ' + message(e))
      }
    }
    setActivity((a) => ({
      ...a,
      assets: [...new Map([...media, ...a.assets].map((m) => [m.id, m])).values()],
    }))
    showProcessing('')
    if (media.length) {
      if (panel?.type === 'assets') back()
      placeMedia(media, target, p)
    }
    if (errors.length) notify(errors.join(' / '))
  }
  function applyEdit(next: Graph, msg: string) {
    apply(next)
    notify(msg, changeNumber.current)
  }
  function updateRefs(next: Graph, msg: string) {
    const result = changeReferences(live.current, next)
    apply(result.graph)
    const note = result.missing
      ? '已断开的引用已标记，请修改提示词'
      : result.changed
        ? '提示词编号已同步更新'
        : msg
    notify(note + (result.shared ? '，请核对上游文本中的编号' : ''), changeNumber.current)
  }
  function order(id: string, from: number, to: number) {
    if (from === to) return
    const g = live.current
    const items = g.edges.filter((e) => e.target === id)
    items.splice(to, 0, ...items.splice(from, 1))
    updateRefs({ ...g, edges: [...g.edges.filter((e) => e.target !== id), ...items] }, '已调整引用顺序')
  }
  function disconnect(source: string, target: string) {
    const g = live.current
    if (!g.nodes.some((n) => n.id === target && n.data.kind === 'generate')) return
    updateRefs(
      { ...g, edges: g.edges.filter((e) => e.source !== source || e.target !== target) },
      '已断开，可撤销',
    )
  }
  function remove(ids = selected(live.current), wires = true) {
    const g = live.current
    const deleted = withPairs(g, ids)
    if ([...deleted].some((id) => board.hidden.has(id)))
      return notify(t('部分关联节点已折叠，请先展开再移除', 'Expand linked cards before deleting them.'))
    const edges = g.edges.filter(
      (e) =>
        !deleted.has(e.source) &&
        !deleted.has(e.target) &&
        !(wires && e.selected && g.nodes.some((n) => n.id === e.target && n.data.kind === 'generate')),
    )
    if (deleted.size || edges.length !== g.edges.length) {
      updateRefs({ ...g, nodes: g.nodes.filter((n) => !deleted.has(n.id)), edges }, '已移除，可撤销')
    }
  }
  function duplicate(ids = selected(live.current), source = live.current, offset = 1) {
    if (!ids.length) return
    const copy = cloneSet(source, ids, 50 * offset, 54 * offset)
    const existing = new Set([...live.current.nodes, ...copy.nodes].map((n) => n.id))
    insert(
      copy.nodes,
      copy.edges.filter((e) => existing.has(e.source)),
    )
  }
  function options(e: MouseEvent, id: string) {
    e.preventDefault()
    pop({ type: 'node', id, x: e.clientX, y: e.clientY })
  }
  function popup(type: Menu['type'], e: MouseEvent<HTMLButtonElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    pop({
      type,
      x: type === 'add' ? box.right + 12 : ['export', 'tools'].includes(type) ? box.right - 215 : box.left,
      y: type === 'add' ? box.top : box.bottom + 10,
    })
  }
  function arrangeAll() {
    if (scenes.length) {
      const g = live.current
      apply({
        ...g,
        nodes: g.nodes.map((n) =>
          n.data.scene && !board.fixed(n.id)
            ? { ...n, position: { x: n.data.scene.x, y: n.data.scene.y } }
            : n,
        ),
      })
      setTimeout(() => visit(current), 80)
      return
    }
    apply(board.keepPositions(arrange(live.current)))
    setTimeout(() => void fit(), 80)
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.isComposing || e.defaultPrevented) return
      if (e.key === 'Escape') {
        pop(undefined)
        back()
        navigate(false)
        setAction(undefined)
        return
      }
      if (panel || menu || processing || action) return
      if (
        (e.metaKey || e.ctrlKey) &&
        ['k', 'f'].includes(e.key.toLowerCase()) &&
        (navigation || !isField(e.target) || e.key.toLowerCase() === 'k')
      ) {
        e.preventDefault()
        navigate(!navigation)
        return
      }
      if (navigation) return
      if (isField(e.target)) {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && e.target instanceof Element) {
          const id = e.target.closest('.react-flow__node')?.getAttribute('data-id')
          if (id && graph.nodes.some((n) => n.id === id && n.data.kind === 'generate')) {
            e.preventDefault()
            void generate(id)
          }
        }
        return
      }
      const cmd = e.metaKey || e.ctrlKey,
        k = e.key.toLowerCase()
      const ids = selected(graph)
      if (cmd) {
        if (k === 'z') travel(!e.shiftKey)
        else if (k === 'y') travel(false)
        else if (k === 'g') group()
        else if (k === 'd') duplicate()
        else if (k === 's') runAsync(flush)
        else if (k === 'c' && ids.length) {
          clipboard.current = { g: graph, ids, offset: 0 }
          notify('已复制 ' + ids.length + ' 个节点')
        } else if (k === 'a')
          apply(
            { ...graph, nodes: graph.nodes.map((n) => ({ ...n, selected: !board.hidden.has(n.id) })) },
            'ui',
          )
        else if (k === 'enter') {
          const n = graph.nodes.find((n) => n.selected && n.data.kind === 'generate')
          if (n) void generate(n.id)
          else notify('先选中一个生成节点')
        } else return
      } else if (!e.altKey) {
        if (['delete', 'backspace'].includes(k)) remove()
        else if (
          k === 'enter' &&
          chosenShot &&
          !(e.target instanceof Element && e.target.closest('button,video,a,[contenteditable]'))
        )
          open({ type: 'shot', id: chosenShot.id })
        else if (k === 'l' && ids.length && !e.repeat) board.toggleLock(ids)
        else if (k === 'v') setHand(false)
        else if (k === 'h') setHand(true)
        else if (k === 'f') void fit()
        else if (k === '1') void flow.zoomTo(1)
        else if (k === 't') addText()
        else if (k === 'g') addGen()
        else if (k === '?') open({ type: 'help' })
        else return
      } else return
      e.preventDefault()
    }
    function paste(e: ClipboardEvent) {
      if (panel?.type === 'shot' && e.clipboardData?.files.length) {
        e.preventDefault()
        void importFiles(Array.from(e.clipboardData.files), panel.id)
        return
      }
      if (panel || navigation || action || isField(e.target)) return
      if (e.clipboardData?.files.length) void importFiles(Array.from(e.clipboardData.files))
      else if (clipboard.current) {
        const c = clipboard.current
        duplicate(c.ids, c.g, ++c.offset)
      }
    }
    window.addEventListener('keydown', keys)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('keydown', keys)
      window.removeEventListener('paste', paste)
    }
  })
  const edges = useMemo(() => {
    const counters = new Map<string, number>()
    const results = new Set(graph.nodes.filter((n) => n.data.kind === 'result').map((n) => n.id))
    const picked = new Set(selected(graph))
    const shots = new Set(graph.nodes.filter((n) => n.data.shot).map((n) => n.id))
    return graph.edges.map((e) => {
      const i = counters.get(e.target) || 0
      counters.set(e.target, i + 1)
      return results.has(e.target)
        ? { ...e, selectable: false, deletable: false }
        : {
            ...e,
            targetHandle: 'in' + i,
            hidden: shots.has(e.target) && !allWires && !picked.has(e.source) && !picked.has(e.target),
          }
    })
  }, [graph.edges, graph.nodes, allWires])
  function renderMenu(m: Menu) {
    const n = graph.nodes.find((n) => n.id === m.id)
    const wire = graph.edges.find((e) => e.id === m.id)
    const media =
      n &&
      getAsset(
        assets,
        n.data.kind === 'result' ? output(n.data, runs)?.assetId || n.data.assetId : n.data.assetId,
      )
    const item = (icon: ReactNode, label: string, fn: () => void, key = '', danger = false) => (
      <button
        key={label}
        className={danger ? 'danger' : ''}
        onClick={() => {
          pop(undefined)
          fn()
        }}
      >
        {icon}
        <span>{label}</span>
        {key && <kbd>{key}</kbd>}
      </button>
    )
    const projects = m.type === 'project'
    const width = projects ? 268 : 215
    const height = { project: 576, tools: 358, export: 201, add: 290, node: 540, edge: 70 }[m.type]
    return (
      <div
        className="menu-mask"
        onPointerDown={() => pop(undefined)}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          className="menu"
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            width,
            left: Math.max(8, Math.min(innerWidth - width - 9, m.x)),
            top: Math.max(10, Math.min(innerHeight - height, m.y)),
          }}
        >
          {projects && (
            <>
              {item(<SnapshotIcon />, t('整集快照', 'Snapshots'), () => open({ type: 'snapshots' }))}
              {item(<FolderHeart />, t('项目资产', 'Project assets'), () => open({ type: 'catalog' }))}
              {item(<HardDrive />, t('素材空间', 'Media storage'), () => open({ type: 'storage' }))}
              <hr />
              {item(<FilePlus2 />, t('新建画布', 'New canvas'), () => open({ type: 'new' }))}
              {item(<Pencil />, t('重命名画布', 'Rename canvas'), () => open({ type: 'rename' }))}
              {item(<LayoutGrid />, t('从模板新建', 'From template'), () => open({ type: 'templates' }))}
              {item(<FolderOpen />, t('导入工程包', 'Import project'), () => projectFile.current?.click())}
              <hr />
              <div className="menu-caption">{t('本机画布', 'Local canvases')}</div>
              <div className="project-list">
                {init.projects.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => {
                      pop(undefined)
                      if (graph.id !== p.id) changeProject(p.id)
                    }}
                  >
                    <Workflow />
                    <span>{p.id === graph.id ? graph.name : p.name}</span>
                    {p.id === graph.id && <Check />}
                  </button>
                ))}
              </div>
            </>
          )}
          {m.type === 'add' && (
            <>
              {item(<Upload />, t('上传素材', 'Upload media'), () => chooseFiles(undefined, m.point))}
              {item(<Type />, t('文本节点', 'Text'), () => addText(m.point), 'T')}
              {item(<Clapperboard />, t('视频生成', 'Video generator'), () => addGen(m.point), 'G')}
              <hr />
              {item(<Images />, t('素材库', 'Media library'), () => open({ type: 'assets', point: m.point }))}
              {item(<LayoutGrid />, t('模板库', 'Templates'), () => open({ type: 'templates' }))}
              {item(<Workflow />, t('整理布局', 'Auto layout'), arrangeAll)}
            </>
          )}
          {m.type === 'tools' && (
            <>
              {item(<SnapshotIcon />, t('整集快照', 'Snapshots'), () => open({ type: 'snapshots' }))}
              {item(<Dices />, t('多种子试片', 'Seed trials'), () =>
                open({ type: 'variants', id: downloadOwner(graph) }),
              )}
              {item(<HardDrive />, t('素材空间', 'Media storage'), () => open({ type: 'storage' }))}
              {item(<ListChecks />, t('镜头检查', 'Review'), () => open({ type: 'review' }))}
              {item(<ListVideo />, t('批量生成', 'Batch'), () => open({ type: 'queue' }))}
              {item(<GalleryHorizontalEnd />, t('整集时间线', 'Episode timeline'), () =>
                open({ type: 'timeline' }),
              )}
              {item(<Columns2 />, t('双版本对比', 'Compare takes'), () => open({ type: 'compare' }))}
              {item(<History />, t('生成记录', 'History'), () => open({ type: 'history' }))}
            </>
          )}
          {m.type === 'export' && (
            <>
              {item(<GalleryHorizontalEnd />, t('时间线与粗剪导出', 'Export rough cut'), () =>
                open({ type: 'timeline' }),
              )}
              {item(
                <FileArchive />,
                t('导出工程包', 'Export project'),
                () => void archive(),
                t('含历史版本', 'All takes'),
              )}
              {item(<FolderOpen />, t('导入工程包', 'Import project'), () => projectFile.current?.click())}
              {item(<Video />, t('下载单镜成片', 'Download shot'), () => {
                const id = downloadOwner(graph)
                const take = id && takes.get(id)?.current
                const shot = id && graph.nodes.find((n) => n.id === id)
                if (take && shot) downloadTake(shot.data.title, take)
                else open({ type: 'clips', id })
              })}
            </>
          )}
          {n && (
            <>
              {['result', 'generate'].includes(n.data.kind) &&
                item(<Dices />, t('多种子试片', 'Seed trials'), () =>
                  open({ type: 'variants', id: n.data.owner || n.id }),
                )}
              {media?.kind === 'video' &&
                item(<Camera />, t('视频取帧', 'Extract frame'), () =>
                  open({ type: 'frame', id: media.id, owner: n.data.owner }),
                )}
              {board.locked.has(n.id)
                ? item(
                    <LockKeyholeOpen />,
                    t('解锁位置', 'Unlock position'),
                    () => board.toggleLock([n.id]),
                    'L',
                  )
                : item(<LockKeyhole />, t('锁定位置', 'Lock position'), () => board.toggleLock([n.id]), 'L')}
              {item(<Pencil />, t('重命名', 'Rename'), () => open({ type: 'rename', id: n.id }))}
              {n.data.frame &&
                item(<Group />, t('管理分组', 'Manage group'), () =>
                  group(graph.nodes.filter((x) => x.data.frame?.id === n.data.frame!.id).map((x) => x.id)),
                )}
              {item(<BookmarkPlus />, t('保存为模板', 'Save as template'), () =>
                saveTemplate(n.selected ? selected(graph) : [n.id]),
              )}
              {item(<Copy />, t('创建副本', 'Duplicate'), () => duplicate([n.id]), '⌘ D')}
              {n.data.assetId &&
                n.data.kind !== 'result' &&
                item(<ImagePlus />, t('替换素材', 'Replace media'), () => open({ type: 'assets', id: n.id }))}
              {media &&
                item(<Maximize />, t('预览素材', 'Preview media'), () =>
                  open({ type: 'media', id: media.id }),
                )}
              {media &&
                item(<Download />, t('下载素材', 'Download media'), () => download(media.url, media.name))}
              {n.data.kind !== 'generate'
                ? item(<Clapperboard />, t('接入新镜头', 'Connect new shot'), () => linkToNew(n.id))
                : item(<Settings2 />, t('生成参数', 'Render settings'), () =>
                    open({ type: 'params', id: n.id }),
                  )}
              <hr />
              {item(
                <Trash2 />,
                ['result', 'generate'].includes(n.data.kind)
                  ? t('移除生成与结果', 'Remove shot & output')
                  : t('移除节点', 'Remove node'),
                () => remove([n.id], false),
                '⌫',
                true,
              )}
            </>
          )}
          {wire &&
            item(<Link2Off />, t('断开连接', 'Disconnect'), () => disconnect(wire.source, wire.target))}
        </div>
      </div>
    )
  }
  function renderPanel(panel: Overlay, parent?: Overlay) {
    return (
      <Panel
        key={panel.type + panel.id}
        {...{ panel, parent, health, notify, resume, locate: locateAndClose, newProject }}
        connect={() => refreshHealth(true)}
        placeTemplate={placeTemplate}
        close={back}
        setName={(name) => {
          if (panel.id) edit(panel.id, { title: name })
          else apply({ ...graph, name })
          open(undefined)
        }}
        addFiles={() => chooseFiles(panel.id, panel.point)}
        addAsset={(a) => {
          placeMedia([a], panel.id, panel.point)
          back()
        }}
      />
    )
  }
  return (
    <Studio.Provider
      value={{
        ...activity,
        catalog,
        takes,
        flush,
        model: health?.model || 'MiniMax-H3',
        busy: busy || (submitting || uncertainLocal ? 'sending' : undefined),
        attempt,
        offline,
        graph,
        edit: (id, patch, typing) => {
          const prev = live.current.nodes.find((n) => n.id === id)?.data
          if (prev?.finalized && 'runId' in patch && prev.runId !== patch.runId && !('finalized' in patch))
            return notify('此镜已定稿，请在镜头编辑器中更换或解除定稿')
          edit(id, patch, typing)
        },
        open,
        options,
        generate,
        disconnect,
        order,
        restoreShot,
      }}
    >
      <div
        className="app"
        onPointerDownCapture={(e) => {
          if (navigation && !(e.target as Element).closest('.node-navigator,.search-toggle')) navigate(false)
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            setHoverDrop(true)
          }
        }}
        onDragLeave={(e) => {
          if (!e.relatedTarget) setHoverDrop(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setHoverDrop(false)
          if (!e.dataTransfer.files.length) return
          const target = (e.target as Element).closest('.react-flow__node')?.getAttribute('data-id')
          const gen = graph.nodes.find((n) => n.id === target && n.data.kind === 'generate')
          if (panel && !['assets', 'shot', 'context', 'prompt'].includes(panel.type))
            return notify('请先回到画布或镜头编辑器再拖入素材')
          const dest = panel ? panel.id : gen?.id
          void importFiles(
            Array.from(e.dataTransfer.files),
            dest,
            panel || dest ? undefined : flow.screenToFlowPosition(point(e.clientX, e.clientY)),
          )
        }}
      >
        <header className="topbar" inert={!!panel || !!action}>
          <div className="brand" title="FrameIslet · 帧屿">
            <img src="/mark.svg" alt="" />
            {t('帧屿', 'FrameIslet')}
          </div>
          <span className="divider" />
          <button
            className="project"
            onClick={(e) => popup('project', e)}
            title={graph.name + t(' · 切换或管理画布', ' · Switch or manage canvases')}
          >
            <strong>{graph.name}</strong>
            <ChevronDown size={16} />
          </button>
          <button
            className={'saved ' + (saved === '保存失败' ? 'warning' : '')}
            title={t('保存到本机', 'Save locally')}
            onClick={() => runAsync(flush)}
          >
            <CloudCheck size={16} />
            {statusLabel(saved)}
          </button>
          <div className="spacer" />
          <button
            className="search-toggle"
            aria-pressed={navigation}
            title={t('搜索画布 ⌘ K / Ctrl K', 'Search canvas ⌘ K / Ctrl K')}
            aria-label={t('搜索画布', 'Search canvas')}
            onClick={() => navigate(!navigation)}
          >
            <Search />
            <kbd>{/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
          </button>
          <button
            className="connection"
            onClick={() => open({ type: 'settings' })}
            title={t('模型连接', 'Model connection')}
          >
            <i className={'dot ' + (health?.ok ? '' : 'off')} />
            <span>{health && !health.ok ? t('未连接', 'Offline') : health?.model || 'MiniMax-H3'}</span>
            <ChevronDown size={14} />
          </button>
          <span className="divider" />
          <button
            className="review-toggle"
            onClick={() => open({ type: 'review' })}
            title={t('镜头检查', 'Review')}
            aria-label={t('镜头检查', 'Review')}
          >
            <ListChecks />
            <span>{t('镜头检查', 'Review')}</span>
          </button>
          <button
            className="queue-toggle"
            title={t('批量生成', 'Batch')}
            aria-label={t('批量生成', 'Batch')}
            onClick={() => open({ type: 'queue' })}
          >
            <ListVideo />
            <span>{t('批量生成', 'Batch')}</span>
            {queueDot}
          </button>
          <button
            className="timeline-toggle"
            title={t('整集时间线', 'Episode timeline')}
            aria-label={t('整集时间线', 'Episode timeline')}
            onClick={() => open({ type: 'timeline' })}
          >
            <GalleryHorizontalEnd />
            <span>{t('时间线', 'Timeline')}</span>
          </button>
          <button
            className="compare-toggle"
            title={t('双版本对比', 'Compare takes')}
            aria-label={t('双版本对比', 'Compare takes')}
            onClick={() => open({ type: 'compare' })}
          >
            <Columns2 />
          </button>
          <button
            className="more-tools"
            title={t('制作工具', 'More tools')}
            aria-label={t('制作工具', 'More tools')}
            onClick={(e) => popup('tools', e)}
          >
            <Ellipsis />
            {queueDot}
          </button>
          <button
            className="history"
            onClick={() => open({ type: 'history' })}
            title={t('生成记录', 'History')}
            aria-label={t('生成记录', 'History')}
          >
            <History size={17} />
            <span>
              {noticeInfo && (noticeInfo.running || noticeInfo.tone === 'warn' || noticeInfo.tone === 'bad')
                ? statusLabel(noticeInfo.label)
                : t('生成记录', 'History')}
            </span>
            {(busy || noticeInfo) && <i className="dot" data-tone={noticeInfo?.tone || 'live'} />}
          </button>
          <button className="export" onClick={(e) => popup('export', e)} title={t('导出', 'Export')}>
            <ArrowDownToLine size={16} />
            <span>{t('导出', 'Export')}</span>
            <ChevronDown size={14} />
          </button>
        </header>
        <BoardContext.Provider value={board}>
          <main inert={!!panel || !!action} className={hand ? 'hand-mode' : ''}>
            {init.projects.length === 1 &&
              init.graph.revision === 1 &&
              init.graph.name === cases.find((c) => c.key === 'pair')?.title &&
              !navigation &&
              !panel &&
              !notice &&
              !menu && <Welcome />}
            <Chapters
              scenes={scenes}
              current={current}
              visit={(id) => {
                pick([])
                board.expandScene(id)
                visit(id)
              }}
              all={allWires}
              toggle={() => setAllWires(!allWires)}
            />
            <ReactFlow<Card>
              nodes={board.nodes}
              edges={board.visibleEdges(edges)}
              nodeTypes={nodeTypes}
              colorMode="dark"
              proOptions={{ hideAttribution: true }}
              defaultViewport={view}
              onInit={(rf) => showZoom(Math.round(rf.getZoom() * 100))}
              onMove={(_, v) => showZoom(Math.round(v.zoom * 100))}
              onMoveEnd={(_, v) =>
                localStorage.setItem(
                  viewKey(graph.id),
                  JSON.stringify({ width: innerWidth, height: innerHeight, view: v }),
                )
              }
              minZoom={scenes.length ? 0.035 : 0.12}
              maxZoom={2.5}
              deleteKeyCode={null}
              selectionKeyCode="Shift"
              multiSelectionKeyCode={['Meta', 'Shift', 'Control']}
              selectionOnDrag={!hand}
              panOnDrag={hand ? true : [1, 2]}
              selectionMode={SelectionMode.Partial}
              panActivationKeyCode="Space"
              nodesDraggable={!hand}
              zoomOnDoubleClick={false}
              elevateNodesOnSelect
              onNodeDragStart={() => {
                gesture.current = uid()
              }}
              onNodeDragStop={board.clearGuides}
              onSelectionDragStart={() => {
                gesture.current = uid()
              }}
              onSelectionDragStop={board.clearGuides}
              onNodesChange={(raw) => {
                const changes = board.mapChanges(raw)
                if (!changes.length) return
                const g = live.current
                const moving = changes.some((c) => c.type === 'position' && c.position)
                apply(
                  { ...g, nodes: applyNodeChanges(changes, g.nodes) },
                  moving ? 'edit' : 'ui',
                  gesture.current || 'movement',
                )
              }}
              onEdgesChange={(changes) => {
                const g = live.current
                apply({ ...g, edges: applyEdgeChanges(changes, g.edges) }, 'ui')
              }}
              isValidConnection={(c) => canLink(live.current, c.source, c.target)}
              onConnect={(c) => {
                const g = live.current
                if (canLink(g, c.source, c.target))
                  apply({ ...g, edges: [...g.edges, edge(c.source, c.target)] })
              }}
              onConnectEnd={(e, state) => {
                if (
                  !state.isValid &&
                  state.fromHandle?.type === 'source' &&
                  !state.toNode &&
                  (e.target as Element)?.classList?.contains('react-flow__pane')
                ) {
                  const p = 'changedTouches' in e ? e.changedTouches[0] : e
                  addGen(flow.screenToFlowPosition({ x: p.clientX, y: p.clientY }), [state.fromNode!.id])
                }
              }}
              onNodeContextMenu={(e, n) => options(e, n.id)}
              onPaneContextMenu={(e) => {
                e.preventDefault()
                pop({
                  type: 'add',
                  x: e.clientX,
                  y: e.clientY,
                  point: flow.screenToFlowPosition(point(e.clientX, e.clientY)),
                })
              }}
              onEdgeDoubleClick={(_, e) => disconnect(e.source, e.target)}
              onEdgeContextMenu={(e, edge) => {
                e.preventDefault()
                if (edge.selectable !== false) pop({ type: 'edge', x: e.clientX, y: e.clientY, id: edge.id })
              }}
              onDoubleClick={(e) => {
                if ((e.target as Element).classList.contains('react-flow__pane'))
                  pop({
                    type: 'add',
                    x: e.clientX,
                    y: e.clientY,
                    point: flow.screenToFlowPosition(point(e.clientX, e.clientY)),
                  })
              }}
              defaultEdgeOptions={{ type: 'default', interactionWidth: 22 }}
              connectionLineStyle={{ stroke: '#b499ff', strokeWidth: 2 }}
            >
              {!!scenes.length && (
                <SceneFrames scenes={scenes} select={selectScene} edit={(id) => open({ type: 'shot', id })} />
              )}
              <Frames
                nodes={graph.nodes}
                pick={pick}
                manage={(ids, frame) => setAction({ type: 'group', ids, frame })}
              />
              <BoardGuides />
              <Background gap={24} size={1.05} color="#333339" />
              {map && (
                <MiniMap
                  nodeColor="#8d80c1"
                  maskColor="#0008"
                  pannable
                  zoomable
                  style={{ bottom: 55, background: '#232329', height: 112, width: 172 }}
                />
              )}
            </ReactFlow>
            {navigation ? (
              <Navigator graph={graph} close={() => navigate(false)} focus={focusNode} />
            ) : (
              !panel &&
              !action &&
              !menu && (
                <SelectionBar
                  graph={graph}
                  apply={apply}
                  duplicate={duplicate}
                  remove={remove}
                  group={() => group()}
                  save={() => saveTemplate()}
                />
              )
            )}
            {!navigation && !panel && !menu && !action && chosenShot && (
              <div role="group" aria-label={t('逐镜编辑', 'Shot navigation')} className="shot-dock floating">
                <Button
                  title={t('上一镜', 'Previous shot')}
                  disabled={shotIndex === 0}
                  onClick={() => focusNode(shots[shotIndex - 1].id)}
                >
                  <ChevronLeft />
                </Button>
                <button
                  className="edit-shot"
                  title={chosenShot.title + t(' · 回车编辑', ' · Press Enter to edit')}
                  onClick={() => open({ type: 'shot', id: chosenShot.id })}
                >
                  <PencilLine />
                  <b>{t('编辑镜头', 'Edit shot')}</b>
                  <small>
                    {shotIndex + 1}/{shots.length}
                  </small>
                  <span>{chosenShot.title}</span>
                </button>
                <Button
                  title={t('下一镜', 'Next shot')}
                  disabled={shotIndex === shots.length - 1}
                  onClick={() => focusNode(shots[shotIndex + 1].id)}
                >
                  <ChevronRight />
                </Button>
              </div>
            )}
            {!graph.nodes.length && (
              <div className="blank">
                <img src="/mark.svg" alt="" />
                <h2>{t('从一个镜头开始', 'Start with a shot')}</h2>
                <p>
                  {t(
                    '可以先写提示词，或拖入图片、视频和音频。',
                    'Write a prompt or drop in images, video or audio.',
                  )}
                </p>
                <div className="row">
                  <button className="primary" onClick={() => open({ type: 'shot', id: addGen() })}>
                    <PencilLine />
                    {t('新建镜头', 'New shot')}
                  </button>
                  <button className="minor" onClick={() => chooseFiles()}>
                    <Upload />
                    {t('上传素材', 'Upload media')}
                  </button>
                  <button className="minor" onClick={() => open({ type: 'templates' })}>
                    <LayoutGrid />
                    {t('浏览模板', 'Browse templates')}
                  </button>
                </div>
              </div>
            )}
            <aside className="rail floating">
              <Button title={t('添加节点', 'Add node')} className="new" onClick={(e) => popup('add', e)}>
                <Plus />
              </Button>
              <hr />
              <Button
                title={t('选择 V', 'Select V')}
                className={!hand ? 'active' : ''}
                onClick={() => setHand(false)}
              >
                <MousePointer2 fill={!hand ? 'currentColor' : 'none'} />
              </Button>
              <Button
                title={t('平移 H', 'Pan H')}
                className={hand ? 'active' : ''}
                onClick={() => setHand(true)}
              >
                <Hand />
              </Button>
              <hr />
              <Button title={t('添加文本 T', 'Add text T')} onClick={() => addText()}>
                <Type />
              </Button>
              <Button title={t('上传素材', 'Upload media')} onClick={() => chooseFiles()}>
                <ImagePlus />
              </Button>
              <Button title={t('视频生成 G', 'Video generator G')} onClick={() => addGen()}>
                <Clapperboard />
              </Button>
              <hr />
              <Button title={t('素材库', 'Media library')} onClick={() => open({ type: 'assets' })}>
                <Images />
              </Button>
              <Button title={t('模板库', 'Templates')} onClick={() => open({ type: 'templates' })}>
                <LayoutGrid />
              </Button>
            </aside>
            <div className="view-tools">
              <div className="floating">
                <Button title={t('撤销', 'Undo')} disabled={!canUndo} onClick={() => travel(true)}>
                  <Undo2 />
                </Button>
                <Button title={t('重做', 'Redo')} disabled={!canRedo} onClick={() => travel(false)}>
                  <Redo2 />
                </Button>
              </div>
              <div className="floating">
                <Button title={t('缩小', 'Zoom out')} onClick={() => void flow.zoomOut({ duration: 160 })}>
                  <Minus />
                </Button>
                <button
                  className="zoom"
                  title={t('重置为 100%', 'Reset to 100%')}
                  onClick={() => void flow.zoomTo(1, { duration: 220 })}
                >
                  {zoom}%
                </button>
                <Button title={t('放大', 'Zoom in')} onClick={() => void flow.zoomIn({ duration: 160 })}>
                  <Plus />
                </Button>
                <span className="divider" />
                <Button title={t('适应画布 F', 'Fit canvas F')} onClick={() => void fit()}>
                  <Maximize />
                </Button>
              </div>
            </div>
            <div className="extra-tools floating">
              <Button
                title={
                  scenes.length ? t('恢复场次排版', 'Restore scene layout') : t('整理布局', 'Auto layout')
                }
                onClick={arrangeAll}
              >
                <Workflow />
              </Button>
              <Button
                title={t('缩略地图', 'Minimap')}
                className={map ? 'active' : ''}
                onClick={() => setMap(!map)}
              >
                <MapIcon />
              </Button>
              <BoardViews />
              <span className="divider" />
              <Button
                title={t('画布指南与快捷键', 'Guide and shortcuts')}
                onClick={() => open({ type: 'help' })}
              >
                <CircleHelp />
              </Button>
            </div>
            {(notice || busy || batch) && (
              <GenerationNotice
                key={notice?.id || batch?.id || busy}
                run={notice}
                batch={batch}
                other={!notice && !batch}
                versions={notice && takes.get(notice.nodeId)?.versions}
                finishedTrials={!batch && queue?.variants && notice?.queueId === queue.id ? queue : undefined}
                {...{ graph, offline, open }}
                focus={focusNode}
                refresh={() => runAsync(jobs)}
                dismiss={() => {
                  if (notice?.updated) localStorage.setItem(readKey, notice.id + '@' + notice.updated)
                  track(undefined)
                  setAttempt(undefined)
                }}
              />
            )}
          </main>
        </BoardContext.Provider>
        {action && <WorkspaceDialog action={action} close={() => setAction(undefined)} done={finish} />}
        {menu && renderMenu(menu)}
        {panel && (
          <Suspense
            fallback={
              <div role="status" className="processing">
                <LoaderCircle className="spin" />
                {t('正在加载工具…', 'Loading tools…')}
              </div>
            }
          >
            {panels.map((item, i) => {
              if (item.type === 'timeline')
                return (
                  <ToolView key="timeline" mode={panel === item ? 'visible' : 'hidden'}>
                    <Timeline close={back} focus={locateAndClose} />
                  </ToolView>
                )
              if (item.type === 'review')
                return (
                  <div key="review" hidden={panel !== item}>
                    {renderPanel(item)}
                  </div>
                )
              if (item.type === 'shot' && item.id)
                return (
                  <ToolView
                    key={'shot-' + item.id + '-' + (item.previewId || '')}
                    mode={panel === item ? 'visible' : 'hidden'}
                  >
                    <ShotEditor
                      id={item.id}
                      initialPreview={item.previewId}
                      shots={shots}
                      parent={panels[i - 1]}
                      saved={saved}
                      close={back}
                      locate={locateAndClose}
                      move={focusNode}
                    />
                  </ToolView>
                )
              return null
            })}
            {panel.type === 'review' || panel.type === 'shot' || panel.type === 'timeline' ? null : [
                'frame',
                'variants',
                'snapshots',
                'storage',
              ].includes(panel.type) ? (
              <StudioTools
                key={panel.type + panel.id}
                {...{ panel, health, notify, load, adopt }}
                refresh={jobs}
                start={startQueue}
                add={addReference}
                close={back}
              />
            ) : panel.type === 'catalog' ? (
              <Catalog
                panel={panel}
                close={back}
                refresh={jobs}
                sync={setCatalog}
                use={insertEntry}
                replace={applyEdit}
              />
            ) : panel.type === 'compare' ? (
              <Compare id={panel.id} close={back} />
            ) : panel.type === 'queue' ? (
              <Queue
                ids={panel.ids}
                apply={applyEdit}
                close={back}
                start={startQueue}
                refresh={jobs}
                health={health}
                changeProject={changeProject}
              />
            ) : (
              renderPanel(panel, parent)
            )}
          </Suspense>
        )}
        {hoverDrop && <div className="drop">{t('松开以添加素材', 'Drop to add media')}</div>}
        {processing && (
          <div className="processing">
            <LoaderCircle className="spin" />
            {processing}
          </div>
        )}
        {toast && (
          <div role="status" className="toast">
            {toast}
            {canUndo && undoAt === changeNumber.current && (
              <button
                onClick={() => {
                  if (undoAt === changeNumber.current) {
                    travel(true)
                    notify(t('已撤销上一步操作', 'Undone'))
                  }
                }}
              >
                {t('撤销', 'Undo')}
              </button>
            )}
          </div>
        )}
        <input
          ref={files}
          type="file"
          hidden
          multiple
          accept=".png,.jpg,.jpeg,.webp,.mov,.mp4,.wav,.mp3"
          onChange={(e) => {
            void importFiles(Array.from(e.target.files || []), uploadTo.current.id, uploadTo.current.point)
            e.target.value = ''
          }}
        />
        <input
          ref={projectFile}
          type="file"
          accept=".zip"
          hidden
          onChange={(e) => {
            if (e.target.files?.[0]) void archive(e.target.files[0])
            e.target.value = ''
          }}
        />
      </div>
    </Studio.Provider>
  )
}
function App() {
  const [init, ready] = useState<Initial>()
  const [error, fail] = useState('')
  async function load(id?: string, notice?: string) {
    const state = await api<Initial>('state' + (id ? '?project=' + encodeURIComponent(id) : ''))
    localStorage.setItem(savedKey, state.graph.id)
    history.replaceState(null, '', '?project=' + encodeURIComponent(state.graph.id))
    ready({ ...state, notice })
  }
  useEffect(() => {
    void load(
      new URLSearchParams(location.search).get('project') || localStorage.getItem(savedKey) || undefined,
    )
      .catch(() => load())
      .catch((e) => fail(message(e)))
  }, [])
  if (!init)
    return (
      <div className="processing">
        {error ? (
          <>
            {error}
            <button onClick={() => location.reload()}>{t('重试', 'Retry')}</button>
          </>
        ) : (
          <LoaderCircle className="spin" />
        )}
      </div>
    )
  return (
    <ReactFlowProvider key={init.graph.id + ':' + init.graph.revision}>
      <Editor init={init} load={load} />
    </ReactFlowProvider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
