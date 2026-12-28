import { connectionLimits, useShotRouting } from './shotRouting'
import { refreshXyqBalance } from './XyqCredits'
import { t, statusLabel } from './language'
import { initTeam, team, workspaceKey } from './team'
import type { TeamTab } from './TeamPanel'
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
  UsersRound,
  ArrowLeft,
  Camera,
  ChevronLeft,
  ChevronRight,
  PencilLine,
  Dices,
  HardDrive,
  History as SnapshotIcon,
  GalleryHorizontalEnd,
  MonitorPlay,
  Columns2,
  ListVideo,
  Ellipsis,
  ListChecks,
  BookmarkPlus,
  Group,
  Tag,
  Maximize2,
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
import { videoProblem, videoDescriptor, configureAdapters, videoLimits } from '../shared/protocols.mjs'
import { assemble, canLink, edge, generator, node, output, template, uid } from '../shared/graph.mjs'
import { portableProject } from '../shared/archive.mjs'
import { StorageWarnings } from './StorageWarnings'
import { SaveWarning } from './SaveWarning'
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
  withPairs,
  batchActive,
  type BatchRequest,
  type Connection,
  type Batch,
  type Activity,
  type Asset,
  type Card,
  type Graph,
  type Info,
  type Health,
  type Initial,
  type VideoChoiceState,
  type Menu,
  type Overlay,
  type Run,
} from './model'
import { Studio, Button, ShotScope } from './Nodes'
import { VideoChoice, readChoices, confirmExternal, externalVideo, shortModelName } from './VideoChoice'
import { totalVideoCost, videoCost } from '../shared/videoPricing.mjs'
import { audioSeconds, billableSeconds, providerFor } from '../shared/providers.mjs'
import { GenerationNotice } from './Generation'
import { isPending, unresolvedRun, describeRun, unreadTask } from '../shared/generation.mjs'
import { useGraph } from './useGraph'
import { Chapters, SceneFrames, collectScenes } from './Scenes'
import '@xyflow/react/dist/style.css'
import './style.css'
import './scenes.css'
import { Navigator, SelectionBar } from './Navigator'
import { Frames, WorkspaceDialog, type WorkspaceAction } from './Workspace'
import { pairing, prepareResults, changeReferences, setFrame, snapshot } from '../shared/workspace.mjs'
import './workspace.css'
import './team.css'
import { timeline } from '../shared/timeline.mjs'
import { renderSelection, activeShot, focusGroup, openTool, afterSubmission } from '../shared/experience.mjs'
import './experience.css'
import './language.css'
import { useImages } from './useImages'
import { dependencies } from '../shared/dependencies.mjs'
import { selectVersion } from '../shared/graph.mjs'
import { trialMetadata } from '../shared/episode.mjs'
import './impact.css'
import './rooms.css'
import './image-studio.css'
import { Table2, ImagePlay, LockKeyhole, LockKeyholeOpen } from 'lucide-react'
import { BoardContext, BoardCard, BoardGuides, BoardViews, useBoardTools } from './BoardTools'

import { attachEntry } from '../shared/catalog.mjs'
import type { CatalogEntry } from './model'
const TeamPanel = lazy(() => import('./TeamPanel').then((m) => ({ default: m.TeamPanel })))
const Login = lazy(() => import('./TeamPanel').then((m) => ({ default: m.Login })))
const SharedViewer = lazy(() => import('./SharedViewer'))
const ImportCenter = lazy(() => import('./ImportCenter'))
const Storyboard = lazy(() => import('./Storyboard'))
const Episode = lazy(() => import('./Episode'))
const Catalog = lazy(() => import('./Catalog'))
const ShotEditor = lazy(() => import('./ShotEditor'))

const StudioTools = lazy(() => import('./StudioTools'))
const Panel = lazy(() => import('./Panels').then((m) => ({ default: m.Panel })))
const Timeline = lazy(() => import('./Timeline').then((m) => ({ default: m.Timeline })))
const Compare = lazy(() => import('./Compare').then((m) => ({ default: m.Compare })))
const Queue = lazy(() => import('./Queue').then((m) => ({ default: m.Queue })))
const nodeTypes = { studio: BoardCard }
const savedKey = 'h3-current'
const viewKey = (id: string) => workspaceKey('h3-view-' + id)
const sceneKey = (id: string) => workspaceKey('scene-' + id)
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
const message = (e: unknown) =>
  e instanceof Error ? e.message : t('操作未完成', 'Could not complete the action.')
function Editor({ init, load }: { init: Initial; load: (id: string, notice?: string) => Promise<void> }) {
  const [tab, showTeam] = useState<TeamTab>()
  const [toast, say] = useState('')
  const shared = !!team.share
  const teamMode = team.mode === 'team'
  function restricted() {
    notify(
      t(
        '共享编辑可修改画布并上传素材。生成、模型和私有库由所有者管理。',
        'Shared editors can edit and upload. Renders, models and private libraries are managed by the owner.',
      ),
    )
  }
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
  const {
    graph,
    live,
    flush,
    apply: applyGraph,
    edit,
    saved,
    failure,
    travel,
    canUndo,
    canRedo,
    changeNumber,
    reconcile,
  } = useGraph(init.graph, notify)
  const [room, setRoom] = useState('')
  const frame = useMemo(
    () => (room ? graph.nodes.find((n) => n.data.frame?.id === room)?.data.frame : undefined),
    [room, graph.nodes],
  )
  const returnView = useRef<Viewport | undefined>(undefined)
  const apply: typeof applyGraph = (next, mode = 'edit', key, trackView) => {
    if (frame && mode === 'edit' && next.nodes.length > live.current.nodes.length) {
      const previous = new Set(live.current.nodes.map((n) => n.id))
      next = setFrame(
        next,
        next.nodes.filter((n) => !previous.has(n.id)).map((n) => n.id),
        frame,
      )
    }
    applyGraph(next, mode, key, trackView)
  }
  const [catalog, setCatalog] = useState(init.catalog || [])
  const [activity, setActivity] = useState<Activity>(init)
  const { assets, runs, busy, queue } = activity
  const acceptedConnection = useRef(init.connection)
  const [videoChoices, setVideoChoices] = useState(init.videoChoices)
  const [choosingVideo, setChoosingVideo] = useState<boolean | string>(false)
  const [syncingChoice, syncChoice] = useState(false)
  const choiceRequest = useRef(0)
  const receiver = acceptedConnection.current
  const [health, setHealth] = useState<Health>()
  const {
    route: shotRoute,
    resolve,
    healthById,
  } = useShotRouting(graph, receiver, videoChoices, health, shared)
  const takes = useMemo(
    () => inspectTakes(graph, assets, runs, receiver, resolve),
    [graph, assets, runs, receiver, resolve],
  )
  const queued = batchActive(queue)
  const queueDot = queued && <i className={'queue-badge ' + queue?.status} />
  const [submitting, setSubmitting] = useState(false)
  const pendingSubmission = useRef(false)
  const [attempt, setAttempt] = useState<Run>()
  const [offline, setOffline] = useState(false)
  const trackKey = workspaceKey('frameislet-task-' + graph.id)
  const readKey = workspaceKey('frameislet-read-' + graph.id)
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
  const [hand, setHand] = useState(false)
  const [map, setMap] = useState(false)
  const [hoverDrop, setHoverDrop] = useState(false)
  const [panels, setPanels] = useState<Overlay[]>([])
  const [advance, setAdvance] = useState<{ source: Overlay; job: string; next: string }>()
  const panel = panels.at(-1),
    parent = panels.at(-2)
  function chooseVideo() {
    chooseShot()
  }
  function chooseShot(nodeId?: string) {
    if (shared) return restricted()
    if (syncingChoice) return
    showTeam(undefined)
    navigate(false)
    pop(undefined)
    setChoosingVideo(nodeId || true)
  }
  function open(next?: Overlay) {
    if (
      shared &&
      next &&
      ![
        'marker',
        'impact',
        'storyboard',
        'episode',
        'compare',
        'review',
        'shot',
        'script',
        'assets',
        'params',
        'context',
        'media',
        'rename',
        'prompt',
        'clips',
      ].includes(next.type)
    )
      return restricted()
    if (next?.type === 'settings' && teamMode && team.user?.role !== 'admin')
      return next.imageSetup ? showTeam('model') : chooseVideo()
    setPanels((path) => openTool(path, next))
  }
  function back() {
    if (panel?.type === 'settings') {
      const editor = document.querySelector<HTMLElement>('.platform-embed .pv-layout')
      if (
        editor?.dataset.pending === 'true' ||
        (editor?.dataset.dirty === 'true' &&
          !window.confirm(t('放弃还没保存的修改？', 'Discard unsaved changes?')))
      )
        return
    }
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
  const uploadTo = useRef<{ id?: string; point?: XYPosition }>({})
  const clipboard = useRef<{ g: Graph; ids: string[]; runs: Run[]; offset: number } | undefined>(undefined)
  const gesture = useRef<string>('')
  const view = useMemo<Viewport | undefined>(() => {
    const stored = JSON.parse(localStorage.getItem(viewKey(init.graph.id)) || 'null')
    if (stored?.width === innerWidth && stored.height === innerHeight) return stored.view
  }, [])
  const scenes = useMemo(() => collectScenes(graph.nodes), [graph.nodes])
  const [current, setCurrent] = useState<string>(() =>
    scenes.length ? (sessionStorage.getItem(sceneKey(graph.id)) ?? scenes[0].id) : '',
  )
  const shots = useMemo(
    () => timeline(graph, assets, runs, loadOrder(graph), 'all').shots,
    [graph, assets, runs, panel?.type],
  )
  const included = shots.filter((s) => !s.usage)
  const approved = included.filter((s) => takes.get(s.id)?.current?.finalized)
  function reviewDesk() {
    const shots = included
    if (!shots.length) return notify(t('请先添加镜头', 'Add a shot first.'))
    let last: string | null = null
    try {
      last = localStorage.getItem(workspaceKey('frameislet-review-' + graph.id))
    } catch {}
    const start =
      shots.find((s) => s.id === last) ?? shots.find((s) => !takes.get(s.id)?.current?.finalized) ?? shots[0]
    open({ type: 'shot', id: start.id, desk: 'all' })
  }
  useEffect(() => {
    if (!advance) return
    const job = runs.find((r) => r.id === advance.job)
    if (panel !== advance.source || !job || (!isPending(job) && job.status !== 'completed')) {
      setAdvance(undefined)
      return
    }
    if (!job.videoId && job.status !== 'completed') return
    setAdvance(undefined)
    if (shots.some((s) => s.id === advance.next))
      open({ type: 'shot', id: advance.next, desk: panel.desk, ids: panel.ids })
  }, [advance, panel, runs, shots])
  const dockShots = frame
    ? shots.filter((s) => graph.nodes.some((n) => n.id === s.id && n.data.frame?.id === frame.id))
    : shots
  const shotIndex = activeShot(graph.nodes, dockShots, current)
  const chosenShot = dockShots[shotIndex]
  const [allWires, setAllWires] = useState(false)
  const activeScene = useRef(current)
  const board = useBoardTools(
    graph,
    zoom,
    pick,
    notify,
    current,
    (id) => {
      activeScene.current = id
      setCurrent(id)
      sessionStorage.setItem(sceneKey(graph.id), id)
    },
    frame?.id,
  )
  function enterRoom(id: string) {
    if (!room) returnView.current = flow.getViewport()
    pick([])
    setRoom(id)
  }
  function exitRoom() {
    setRoom('')
    pick([])
    if (returnView.current) void flow.setViewport(returnView.current, { duration: 240 })
    returnView.current = undefined
  }
  useEffect(() => {
    if (!room) return
    if (!frame) {
      exitRoom()
      return
    }
    const timer = window.setTimeout(() => void fit(), 80)
    return () => clearTimeout(timer)
  }, [room, frame?.id])
  function visit(id: string, duration = 280) {
    if (frame) {
      void fit(duration)
      return
    }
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
        sessionStorage.setItem(sceneKey(graph.id), id)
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
    sessionStorage.setItem(sceneKey(graph.id), activeScene.current)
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
  const fit = (duration = 260) =>
    flow.fitView({
      ...fitOptions(),
      duration,
      includeHiddenNodes: !frame,
      nodes: frame ? live.current.nodes.filter((n) => n.data.frame?.id === frame.id) : undefined,
    })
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
    if (frame && live.current.nodes.find((n) => n.id === id)?.data.frame?.id !== frame.id) {
      setRoom('')
      returnView.current = undefined
    }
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
    sessionStorage.setItem(sceneKey(graph.id), activeScene.current)
    locate(id)
  }
  function group(ids = selected(live.current), enter = false) {
    if (room) ids = live.current.nodes.filter((n) => n.data.frame?.id === room).map((n) => n.id)
    const members = live.current.nodes.filter((n) => ids.includes(n.id))
    const frame = members[0]?.data.frame
    const existing =
      frame &&
      members.every((n) => n.data.frame?.id === frame.id) &&
      live.current.nodes.filter((n) => n.data.frame?.id === frame.id).length === members.length
    if (!existing && members.length < 2)
      return notify(t('请先选中至少两个节点', 'Select at least two cards first.'))
    if (enter && existing) return enterRoom(frame.id)
    const more = existing ? [] : pairing(live.current.nodes, ids)
    setAction({ type: 'group', ids, frame: existing ? frame : undefined, enter, more })
  }
  function saveTemplate(ids = selected(live.current)) {
    if (shared) return restricted()
    const first = live.current.nodes.find((n) => ids.includes(n.id))
    if (first)
      setAction({
        type: 'save',
        ids,
        name:
          first.data.frame?.name ||
          (ids.length === 1 ? first.data.title : graph.name + t(' · 片段', ' · Selection')),
      })
  }
  async function finish(value: string, more = false) {
    if (!action) return
    const g = live.current
    if (action.type === 'outside') {
      setRoom('')
      returnView.current = undefined
      for (const id of action.ids) board.reveal(id)
      pick(action.ids)
      setTimeout(
        () =>
          void flow.fitView({
            ...fitOptions(),
            duration: 240,
            maxZoom: 1.1,
            nodes: live.current.nodes.filter((n) => action.ids.includes(n.id)),
          }),
        80,
      )
      notify(t('已选中关联卡片，未删除任何内容。', 'Linked cards selected. Nothing was removed.'))
      return
    }
    if (action.type === 'save') {
      await api('templates', snapshot(g, action.ids, runs, value))
      notify(t('已保存到「模板库 → 我的模板」', 'Saved to Templates → My templates.'))
    } else {
      const id = action.frame?.id || uid()
      const ids = more ? [...action.ids, ...(action.more || []).map((n) => n.id)] : action.ids
      apply(setFrame(g, ids, value ? { id, name: value } : undefined))
      if (action.enter && value) return enterRoom(id)
      notify(
        value
          ? t('已分组，点击组名选中全部成员', 'Grouped. Select the group name to select all its cards.')
          : t('已取消分组', 'Ungrouped'),
      )
    }
  }
  function placeTemplate(source: Graph) {
    const g = live.current
    if (source.nodes.some((n) => n.data.assetId && !getAsset(assets, n.data.assetId)))
      throw Error(t('素材列表已更新，请刷新画布再试', 'The media library changed. Reload the canvas.'))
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
    notify(
      t('已插入 ', 'Inserted ') +
        copy.nodes.length +
        t(
          ' 个节点，可撤销',
          copy.nodes.length === 1 ? ' card. Undo is available.' : ' cards. Undo is available.',
        ),
    )
  }
  const healthRequest = useRef(0)
  function refreshHealth(reset = false) {
    if (reset) setHealth(undefined)
    const version = ++healthRequest.current
    const update = (h: Health) => {
      if (healthRequest.current === version)
        setHealth({
          ...h,
          changed: !!h.connection && h.connection.revision !== acceptedConnection.current?.revision,
        })
    }

    api<Health>('health')
      .then(update)
      .catch(() =>
        update({ ok: false, error: t('无法访问本地画布服务', 'Can’t reach the local canvas service.') }),
      )
  }
  function acceptVideoChoice(state: VideoChoiceState) {
    if (state.videoAdapters) configureAdapters(state.videoAdapters)
    acceptedConnection.current = state.connection
    setVideoChoices(state.videoChoices)
    refreshHealth(true)
  }
  // An administrator can update a profile without selecting it. Follow the
  // server's current personal choice, never the global profile list's active ID.
  async function refreshChoice() {
    const seq = ++choiceRequest.current
    syncChoice(true)
    try {
      const state = await readChoices()
      if (seq === choiceRequest.current) acceptVideoChoice(state)
    } catch (e) {
      if (seq !== choiceRequest.current) return
      setHealth({ ok: false, changed: true, error: message(e) })
      notify(t('配置已更新，请重新核对视频模型', 'Settings changed. Verify your video model.'))
    } finally {
      if (seq === choiceRequest.current) syncChoice(false)
    }
  }
  const xyqActivity = useRef('')
  const jobRequest = useRef(0)
  const images = useImages({ graph, live, flush, reconcile }, init.imageSettings, notify, (asset) => {
    ++jobRequest.current
    setActivity((prev) =>
      prev.assets.some((a) => a.id === asset.id) ? prev : { ...prev, assets: [asset, ...prev.assets] },
    )
  })
  async function jobs() {
    const seq = ++jobRequest.current
    try {
      const a = await api<Activity>('jobs?project=' + graph.id)
      if (seq !== jobRequest.current) return
      setActivity(a)
      if (a.runs.some((r) => r.protocol === 'xyq')) {
        const latest = a.runs.find((r) => r.protocol === 'xyq' && r.videoId)
        const stamp = latest && [latest.id, latest.status, latest.credits?.checkedAt].join('/')
        if (stamp && xyqActivity.current !== stamp) {
          xyqActivity.current = stamp
          void refreshXyqBalance()
        }
      }
      setOffline(false)
      setAttempt((prev) => {
        if (prev?.status !== 'unconfirmed') return prev
        if (a.runs.some((r) => r.id === prev.id)) return undefined
        // A lost POST response is reconciled by its original ID, never a new POST.
        return {
          ...prev,
          status: 'blocked',
          error: t(
            '本机没有查到这次请求，请核对生成记录后再试。',
            'This request was not found locally. Check render history before retrying.',
          ),
        }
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
  async function keepCopy() {
    if (processing) return
    showProcessing(t('正在保留本页副本…', 'Saving this tab as a copy…'))
    try {
      const latest = await api<Activity>('jobs?project=' + graph.id)
      const current = live.current
      const doc = portableProject(clean(current), latest.assets, latest.runs, loadOrder(current))
      doc.graph.name = current.name.slice(0, 78) + t(' · 冲突副本', ' · Recovered')
      const saved = await api<Graph>('import-project', doc)
      if (live.current !== current)
        return notify(
          t('副本已创建。本页又有改动，请先检查再切换。', 'Copy created. This tab has newer changes.'),
        )
      await load(saved.id, t('已打开本页副本，原画布未被覆盖。', 'Opened a copy. The original is unchanged.'))
    } catch (error) {
      notify(message(error))
    } finally {
      showProcessing('')
    }
  }
  async function archive() {
    showProcessing(t('正在整理素材…', 'Preparing media…'))
    try {
      const progress = (n: number, total: number) =>
        showProcessing(t('正在打包全部版本', 'Packaging all versions') + ' · ' + n + ' / ' + total)
      // A conflicted tab must still be able to export its unsaved edits.
      const latest = await api<Activity>('jobs?project=' + graph.id)
      await pack(live.current, latest, progress)
      notify(
        t(
          '已开始下载。分享前请检查自定义标题、原素材名和历史提示词。',
          'Download started. Review titles, original media names and prompt history before sharing.',
        ),
      )
    } catch (e) {
      notify(message(e))
    } finally {
      showProcessing('')
    }
  }
  async function startQueue(request: BatchRequest) {
    if (busy || pendingSubmission.current || uncertainLocal || syncingChoice || choosingVideo)
      throw Error(t('已有任务或队列，请先处理当前任务', 'Finish the current job or queue first.'))
    const target = acceptedConnection.current
    if (
      health?.changed ||
      videoChoices?.unavailable ||
      request.connection?.revision !== target.revision ||
      request.connection.id !== target.id
    )
      throw Error(
        t(
          '模型连接已变化，请检查接收方并重新预检。',
          'Model connection changed. Verify the destination and run preflight again.',
        ),
      )
    const variants = request.variants
    const multiplier = variants
      ? variants.seeds.length * (variants.images?.length || 1) * (variants.prompts?.length || 1)
      : 1
    // Check the preview's route against the current graph before requesting any
    // confirmation. Never transfer a confirmation from one account to another.
    const groups = new Map<string, { connection: Connection; items: BatchRequest['items'] }>()
    for (const item of request.items) {
      const active = resolve(item.nodeId)
      if (!active || item.connection?.id !== active.id || item.connection.revision !== active.revision)
        throw Error(t('镜头的接收方已变更，请重新预检。', 'Shot destination changed. Run preflight again.'))
      if (!groups.has(active.id)) groups.set(active.id, { connection: active, items: [] })
      groups.get(active.id)!.items.push(item)
    }
    for (const { connection: destination, items } of groups.values()) {
      const seconds =
        items.reduce(
          (sum, { expected }) =>
            sum + (audioSeconds(destination.protocol, expected, assets) ?? expected.duration),
          0,
        ) * multiplier
      const billed =
        items.reduce(
          (sum, { expected }) => sum + billableSeconds(destination.protocol, expected, assets),
          0,
        ) * multiplier
      if (
        !confirmExternal(
          destination,
          items.length * multiplier,
          seconds,
          billed,
          totalVideoCost(destination, items, assets, multiplier, request.items),
        )
      )
        throw Error(t('已取消，未提交任何任务。', 'Cancelled. No jobs submitted.'))
    }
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
  async function generate(id: string, reviewed?: string, choice?: RepeatChoice, advanceTo?: string) {
    if (shared) return restricted()
    if (busy || pendingSubmission.current || uncertainLocal || syncingChoice || choosingVideo)
      return notify(
        t(
          '已有任务在处理，请查看生成动态，无需重复提交',
          'A job is already running. See render activity before submitting again.',
        ),
      )
    const route = shotRoute(id)
    const connection = route.videoConnection
    if (!connection || route.error || route.health?.ok === false) {
      refreshHealth()
      return chooseShot(id)
    }
    if (reviewed !== unresolvedRun(runs, id)?.id) {
      open({ type: 'history', id })
      return
    }
    const input = assemble(live.current, id, assets, runs, connection.protocol)
    const error = videoProblem(input, assets, connection.protocol, route.limits)
    const match = takes.get(id)?.repeat
    if (
      !error &&
      match?.run &&
      !inputChanges(match.run.input, input, connection.protocol).length &&
      !choice
    ) {
      open({ type: 'repeat', id, reviewed, advanceTo })
      return
    }
    if (
      choice &&
      (choice.version !== match?.id ||
        !match.run ||
        inputChanges(match.run.input, input, connection.protocol).length)
    ) {
      open({ type: 'context', id })
      return notify(
        t('镜头输入已变化，请重新核对后生成', 'Shot inputs changed. Review them before rendering.'),
      )
    }
    if (choice?.seed !== undefined) input.seed = choice.seed
    const voiceDuration = audioSeconds(connection.protocol, input, assets)
    if (
      !error &&
      !confirmExternal(
        connection,
        1,
        voiceDuration ?? input.duration,
        billableSeconds(connection.protocol, input, assets),
        videoCost(connection, input, assets),
      )
    )
      return
    const draft: Run = {
      id: uid(),
      nodeId: id,
      created: Date.now(),
      status: 'saving',
      progress: 0,
      audioSeconds: voiceDuration,
      input,
      protocol: connection.protocol,
      model: connection.model,
    }
    track(undefined)
    if (error) {
      setAttempt({ ...draft, status: 'blocked', error })
      open({ type: 'context', id })
      return
    }
    setAttempt(draft)
    // Show saving/sending feedback as soon as the user confirms a render.
    // The new seed also invalidates the old duplicate preview immediately.
    const remaining = afterSubmission(panels, id)
    setPanels(remaining)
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
        if (scene && !remaining.length) setTimeout(() => visit(scene.id), 100)
      }
      const revision = await flush()
      sending = true
      setAttempt({ ...draft, status: 'sending' })
      const job = await api<Run>('jobs', {
        id: draft.id,
        connection,
        reviewed,
        projectId: graph.id,
        nodeId: id,
        revision,
        expected: input,
      })
      ++jobRequest.current
      setOffline(false)
      setAttempt(undefined)
      track(job.id)
      const sourcePanel = remaining.at(-1)
      if (advanceTo && sourcePanel?.desk) setAdvance({ source: sourcePanel, job: job.id, next: advanceTo })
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
        error:
          e instanceof TypeError
            ? t(
                '无法连接本机画布，请检查本机服务。',
                'Can’t reach the local canvas. Check the local service.',
              )
            : message(e),
      })
      if (unknown) track(draft.id)
      if (refused && message(e).includes('模型连接已变化')) refreshHealth()
      void jobs().catch(() => {})
    } finally {
      pendingSubmission.current = false
      setSubmitting(false)
    }
  }
  function resume(run: Run, id?: string) {
    runAsync(async () => {
      const original = run.profileId
        ? videoChoices?.items.find((c) => c.id === run.profileId)
        : acceptedConnection.current
      if (health?.changed || !original) return chooseShot(run.nodeId)
      const resumed = await api<Run>('resume', {
        id: run.id,
        videoId: id,
        connection: original,
      })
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
  function addImage(p?: XYPosition) {
    if (shared) return restricted()
    const c = center()
    const pos = p || free(c.x - 155, c.y - 134)
    const id = uid()
    const n = node(id, pos.x, pos.y, {
      kind: 'image',
      title: t('参考图', 'Reference image'),
      paint: { prompt: '', size: '1024x1024', versions: [] },
    })
    insert([{ ...n, selected: true } as Card], [], !p)
    open({ type: 'paint', id })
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
  function forkTake(id: string, version: string) {
    const g = live.current
    const take = takes.get(id)?.versions.find((v) => v.id === version)
    if (!take) return
    if (take.run && !take.run.sourceOnly) return restoreShot(take.run, true)
    const copy = cloneSet(
      {
        ...g,
        nodes: g.nodes.map((n) =>
          n.data.owner === id
            ? { ...n, data: { ...n.data, ...selectVersion(version), finalized: undefined } }
            : n,
        ),
      },
      [id],
      82,
      82,
      runs,
      true,
    )
    const source = copy.nodes.find((n) => n.data.kind === 'generate')
    if (!source) return
    source.data.title = source.data.title + ' · ' + take.label
    insert(copy.nodes, copy.edges, true, true)
    open(undefined)
    notify(t('已用原片和当前输入创建试验分支。', 'Trial created with the original and current inputs.'))
  }
  function restoreShot(run: Run, trial = false) {
    if (run.sourceOnly) return notify(t('导入成片没有原始生成参数', 'No render settings were imported.'))
    const { files, ...params } = run.input
    const reference = files.map((f) => getAsset(assets, f.id))
    if (reference.some((a) => !a))
      return notify(
        t('有参考素材缺失，无法还原此镜头', 'Restore missing references before restoring this shot.'),
      )
    const g = live.current
    const y = Math.max(0, ...g.nodes.map((n) => n.position.y + (n.measured?.height || 260))) + 100
    const gen = uid(),
      result = uid()
    const pair = generator(gen, result, 424, y + Math.max(0, (files.length - 2) * 138))
    const { resolution, ...savedParams } = params
    pair[0].data = {
      ...pair[0].data,
      ...savedParams,
      ...(resolution && (run.protocol === 'ltx-msr' ? { ltxResolution: resolution } : { resolution })),
      ...(run.profileId && { videoProfileId: run.profileId }),
    }
    const owner = trial ? g.nodes.find((n) => n.id === run.nodeId)?.data : undefined
    if (trial && run.assetId) {
      Object.assign(pair[0].data, {
        title:
          (owner?.title || pair[0].data.title) +
          ' · ' +
          (takes.get(run.nodeId)?.versions.find((v) => v.id === run.id)?.label || 'V'),
        usage: 'trial',
        branchOf: owner?.branchOf || run.nodeId,
      })
      pair[1].data.assetId = run.assetId
    }
    pair[0].selected = true
    const refs = files.map((f, i) =>
      node(uid(), 0, y + i * 276, { title: f.title, kind: reference[i]!.kind, assetId: f.id }),
    )
    if (files.some((f) => f.role))
      pair[0].data.videoRoles = Object.fromEntries(
        files.flatMap((f, i) => (f.role ? [[refs[i].id, f.role]] : [])),
      )
    const cards = [...refs, ...pair]
    insert(
      trial && run.assetId ? trialMetadata(cards, owner, run.assetId) : cards,
      [...refs.map((n) => edge(n.id, gen)), edge(gen, result)],
      true,
      true,
    )
    open(undefined)
    notify(
      trial
        ? t(
            '已按历史输入与成片创建试验分支，未提交生成。',
            'Trial created from the historical inputs and video.',
          )
        : t('已还原为独立镜头，未提交生成', 'Restored as a new shot.'),
    )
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
    if (target && !gen)
      return notify(
        t(
          '镜头已移除，刚上传的文件仍在素材库',
          'Shot removed. The uploaded files are still in your library.',
        ),
      )
    if (gen?.data.paint)
      return notify(
        t('请从图像生成卡选版，或添加一张独立素材卡。', 'Choose a version or add a separate image card.'),
      )
    if (gen && ['image', 'audio', 'video'].includes(gen.data.kind)) {
      const a = media[0]
      if (!a || a.kind !== gen.data.kind || media.length !== 1) {
        notify(t('请选择一份同类型素材进行替换', 'Choose one replacement file of the same type.'))
        return
      }
      edit(gen.id, { assetId: a.id, title: shortName(a), extracted: undefined })
      notify(
        t('已更换素材，原有连线和编号保留', 'Media replaced. Links and reference numbers are unchanged.'),
      )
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
    notify(
      t('已将 ', 'Connected ') +
        nodes.length +
        t(' 份参考素材连接到「', nodes.length === 1 ? ' reference to “' : ' references to “') +
        gen.data.title +
        t('」', '”'),
      changeNumber.current,
    )
  }
  function insertEntry(entry: CatalogEntry, selected: string[], target: string, follow: Map<string, string>) {
    const g = live.current
    const c = center()
    if (!target) {
      const media = entry.items.filter((i) => selected.includes(i.id)).map((i) => getAsset(assets, i.id))
      if (media.some((a) => !a)) throw Error(t('请检查资产文件', 'Check the asset file.'))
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
        follow,
      )
      if (next.nodes.find((n) => n.id === target)?.data.prompt !== shot?.data.prompt || added)
        applyEdit(
          next,
          t('已引用「', 'Added “') +
            entry.name +
            t('」 · 新增 ', '” · Linked ') +
            added +
            t(
              ' 份参考，编号已写入提示词',
              added === 1
                ? ' reference and inserted its number in the prompt.'
                : ' references and inserted their numbers in the prompt.',
            ),
        )
      else
        notify(
          t(
            '这组参考已连接，保留原有编号',
            'These references were already linked. Their numbers stayed the same.',
          ),
        )
    }
    back()
  }
  function addReference(asset: Asset, target?: string, extracted?: Info['extracted'], title?: string) {
    const g = live.current
    const gen = g.nodes.find((n) => n.id === target && n.data.kind === 'generate')
    if (target && !gen)
      throw Error(t('目标镜头已移除，请重新选择', 'The destination shot was removed. Choose another.'))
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
    notify(
      gen
        ? t('已连接到「', 'Linked to “') +
            gen.data.title +
            t('」，可在生成上下文查看编号', '”. See the context panel for reference numbers.')
        : t('已将素材加入画布', 'Media added to the canvas.'),
    )
  }
  function adopt(id: string, run: Run) {
    const g = live.current
    if (g.nodes.some((n) => n.data.owner === id && n.data.finalized && n.data.runId !== run.id))
      throw Error(
        t(
          '该镜已定稿，先在镜头编辑器解除定稿再采用其他试片',
          'Unset Final in the shot editor before choosing a trial.',
        ),
      )
    const hasSeed = providerFor(run.protocol)?.seed !== false
    if (!g.nodes.some((n) => n.data.owner === id) || run.nodeId !== id || run.status !== 'completed')
      throw Error(t('成片已变化，请先刷新', 'This take changed. Refresh first.'))
    apply({
      ...g,
      nodes: g.nodes.map((n) =>
        n.id === id && hasSeed
          ? { ...n, data: { ...n.data, seed: run.input.seed } }
          : n.data.owner === id
            ? { ...n, data: { ...n.data, runId: run.id, keepUntilNext: undefined } }
            : n,
      ),
    })
    open(undefined)
    notify(
      hasSeed
        ? t('已采用候选成片和种子 ', 'Selected candidate and seed ') +
            run.input.seed +
            t('，其他版本均保留', '. All other versions are still available.')
        : t(
            '已采用候选成片，保留本地种子和其他版本。',
            'Selected candidate. The local seed and other takes are unchanged.',
          ),
    )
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
    showProcessing(t('正在检查素材…', 'Checking media…'))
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
      ? t('已断开的引用已标记，请修改提示词', 'Broken references marked. Update your prompt.')
      : result.changed
        ? t('提示词编号已同步更新', 'Reference numbers updated')
        : msg
    notify(
      note + (result.shared ? t('，请核对上游文本中的编号', '. Check numbers in connected text cards.') : ''),
      changeNumber.current,
    )
  }
  function order(id: string, from: number, to: number) {
    if (from === to) return
    const g = live.current
    const items = g.edges.filter((e) => e.target === id)
    items.splice(to, 0, ...items.splice(from, 1))
    updateRefs(
      { ...g, edges: [...g.edges.filter((e) => e.target !== id), ...items] },
      t('已调整引用顺序', 'Reference order updated.'),
    )
  }
  function disconnect(source: string, target: string) {
    const g = live.current
    if (!g.nodes.some((n) => n.id === target && n.data.kind === 'generate')) return
    updateRefs(
      { ...g, edges: g.edges.filter((e) => e.source !== source || e.target !== target) },
      t('已断开，可撤销', 'Disconnected. Undo is available.'),
    )
  }
  function remove(ids = selected(live.current), wires = true) {
    const g = live.current
    const deleted = withPairs(g, ids)
    if (g.nodes.some((n) => deleted.has(n.id) && n.data.paint?.job))
      return notify(
        t(
          '图像任务尚未结束，请先打开图像生成卡核对结果。',
          'Check the pending image job before removing this card.',
        ),
      )
    if ([...deleted].some((id) => board.hidden.has(id))) {
      const outside = g.nodes.filter((n) => deleted.has(n.id) && board.hidden.has(n.id))
      return setAction({ type: 'outside', ids: [...deleted], outside, room: !!frame })
    }
    const edges = g.edges.filter(
      (e) =>
        !deleted.has(e.source) &&
        !deleted.has(e.target) &&
        !(wires && e.selected && g.nodes.some((n) => n.id === e.target && n.data.kind === 'generate')),
    )
    if (deleted.size || edges.length !== g.edges.length) {
      updateRefs(
        { ...g, nodes: g.nodes.filter((n) => !deleted.has(n.id)), edges },
        t('已移除，可撤销', 'Removed. Undo is available.'),
      )
    }
  }
  function duplicate(ids = selected(live.current), source = live.current, offset = 1, sourceRuns = runs) {
    if (!ids.length) return
    const copy = cloneSet(source, ids, 50 * offset, 54 * offset, sourceRuns, true)
    if (copy.nodes.some((n) => n.data.usage))
      notify(t('副本已放入试验区，不参与正片导出。', 'Duplicate saved as a trial outside the episode.'))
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
    // Capture first. React Flow handles Enter on a focused node by changing
    // selection before window-level keyboard shortcuts run.
    function renderKey(e: KeyboardEvent) {
      if (tab || choosingVideo || panel?.type === 'import') return
      if (
        e.key !== 'Enter' ||
        !(e.metaKey || e.ctrlKey) ||
        e.isComposing ||
        e.defaultPrevented ||
        panel ||
        menu ||
        processing ||
        action ||
        navigation
      )
        return
      const field = isField(e.target)
      const id =
        e.target instanceof Element
          ? e.target.closest('.react-flow__node')?.getAttribute('data-id')
          : undefined
      const nodes = live.current.nodes
      if (field && !nodes.some((n) => n.id === id && n.data.kind === 'generate')) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      const choice = renderSelection(nodes)
      if (choice.action === 'preflight') open({ type: 'queue', ids: choice.ids })
      else if (field && id) void generate(id)
      else if (choice.action === 'render') void generate(choice.ids[0])
      else notify(t('先选中一个生成节点', 'Select a render card first.'))
    }
    function keys(e: KeyboardEvent) {
      if (tab || choosingVideo || panel?.type === 'import') return
      if (e.isComposing || e.defaultPrevented) return
      if (e.key === 'Escape') {
        if (frame && !panel && !menu && !action && !navigation && !isField(e.target)) exitRoom()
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
      if (isField(e.target)) return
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
          clipboard.current = { g: graph, ids, runs, offset: 0 }
          notify(t('已复制 ', 'Copied ') + ids.length + t(' 个节点', ids.length === 1 ? ' card.' : ' cards.'))
        } else if (k === 'a')
          apply(
            { ...graph, nodes: graph.nodes.map((n) => ({ ...n, selected: !board.hidden.has(n.id) })) },
            'ui',
          )
        else return
      } else if (!e.altKey) {
        if (['delete', 'backspace'].includes(k)) remove()
        else if (
          k === 'enter' &&
          ids.length === 1 &&
          graph.nodes.some((n) => n.id === ids[0] && n.data.paint) &&
          !(e.target instanceof Element && e.target.closest('button,video,a,[contenteditable]'))
        )
          open({ type: 'paint', id: ids[0] })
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
        else if (k === 'i' && !e.repeat) addImage()
        else if (k === 'g') addGen()
        else if (k === '?') open({ type: 'help' })
        else return
      } else return
      e.preventDefault()
    }
    function paste(e: ClipboardEvent) {
      if (tab || choosingVideo || panel?.type === 'import') return
      if (panel?.type === 'shot' && e.clipboardData?.files.length) {
        e.preventDefault()
        void importFiles(Array.from(e.clipboardData.files), panel.id)
        return
      }
      if (panel || navigation || action || isField(e.target)) return
      if (e.clipboardData?.files.length) void importFiles(Array.from(e.clipboardData.files))
      else if (clipboard.current) {
        const c = clipboard.current
        duplicate(c.ids, c.g, ++c.offset, c.runs)
      }
    }
    window.addEventListener('keydown', renderKey, true)
    window.addEventListener('keydown', keys)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('keydown', renderKey, true)
      window.removeEventListener('keydown', keys)
      window.removeEventListener('paste', paste)
    }
  })
  const related = useMemo(() => {
    const ids = selected(graph)
    if (ids.length !== 1 || board.hidden.has(ids[0])) return
    const path = dependencies(graph, ids[0])
    return path.active.size > 1 ? path : undefined
  }, [graph.nodes, graph.edges, board.hidden])
  const displayNodes = useMemo(
    () =>
      related
        ? board.nodes.map((n) => ({
            ...n,
            className: [n.className, related.active.has(n.id) ? 'link-path' : 'link-muted']
              .filter(Boolean)
              .join(' '),
          }))
        : board.nodes,
    [board.nodes, related],
  )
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
    const height = { project: 613, tools: 358, export: 201, add: 337, node: 580, edge: 70 }[m.type]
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
              {item(<Table2 />, t('分镜表', 'Storyboard'), () => open({ type: 'storyboard' }))}
              {item(<ListChecks />, t('制作进度', 'Production'), () => open({ type: 'episode' }))}
              {teamMode &&
                !shared &&
                item(<UsersRound />, t('共享画布', 'Sharing'), () => showTeam('shares'))}
              {!shared && (
                <>
                  {item(<SnapshotIcon />, t('整集快照', 'Snapshots'), () => open({ type: 'snapshots' }))}
                  {item(<FolderHeart />, t('项目资产', 'Project assets'), () => open({ type: 'catalog' }))}
                  {item(<HardDrive />, t('素材空间', 'Media storage'), () => open({ type: 'storage' }))}
                  <hr />
                  {item(<FilePlus2 />, t('新建画布', 'New canvas'), () => open({ type: 'new' }))}
                  {item(<Pencil />, t('重命名画布', 'Rename canvas'), () => open({ type: 'rename' }))}
                  {item(<LayoutGrid />, t('从模板新建', 'From template'), () => open({ type: 'templates' }))}
                  {item(
                    <FolderOpen />,
                    t('导入中心', 'Import center'),
                    () => open({ type: 'import' }),
                    t('工程包 / CSV', 'ZIP / CSV'),
                  )}
                  <hr />
                  <div className="menu-caption">
                    {teamMode ? t('我的画布', 'My canvases') : t('本机画布', 'Local canvases')}
                  </div>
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
            </>
          )}
          {m.type === 'add' && (
            <>
              {item(<Upload />, t('上传素材', 'Upload media'), () => chooseFiles(undefined, m.point))}
              {item(<Type />, t('文本节点', 'Text'), () => addText(m.point), 'T')}
              {!shared && item(<ImagePlay />, t('图像生成', 'Image generator'), () => addImage(m.point), 'I')}
              {item(<Clapperboard />, t('视频生成', 'Video generator'), () => addGen(m.point), 'G')}
              <hr />
              {item(<Images />, t('素材库', 'Media library'), () => open({ type: 'assets', point: m.point }))}
              {!shared && item(<LayoutGrid />, t('模板库', 'Templates'), () => open({ type: 'templates' }))}
              {item(<Workflow />, t('整理布局', 'Auto layout'), arrangeAll)}
            </>
          )}
          {m.type === 'tools' && (
            <>
              {!shared && (
                <>
                  {item(<SnapshotIcon />, t('整集快照', 'Snapshots'), () => open({ type: 'snapshots' }))}
                  {item(<Dices />, t('组合试片', 'Trial matrix'), () =>
                    open({ type: 'variants', id: downloadOwner(graph) }),
                  )}
                  {item(<HardDrive />, t('素材空间', 'Media storage'), () => open({ type: 'storage' }))}
                </>
              )}
              {item(<ListChecks />, t('制作进度', 'Production'), () => open({ type: 'episode' }))}
              {item(<MonitorPlay />, t('整集审片', 'Review desk'), reviewDesk)}
              {item(<ListChecks />, t('镜头检查', 'Review'), () => open({ type: 'review' }))}
              {!shared && item(<ListVideo />, t('批量生成', 'Batch'), () => open({ type: 'queue' }))}
              {!shared &&
                item(<GalleryHorizontalEnd />, t('整集时间线', 'Episode timeline'), () =>
                  open({ type: 'timeline' }),
                )}
              {item(<Columns2 />, t('双版本对比', 'Compare takes'), () => open({ type: 'compare' }))}
              {!shared && item(<History />, t('生成记录', 'History'), () => open({ type: 'history' }))}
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
              {item(<FolderOpen />, t('导入工程包', 'Import project'), () => open({ type: 'import' }))}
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
              {!shared &&
                ['result', 'generate'].includes(n.data.kind) &&
                item(<Dices />, t('组合试片', 'Trial matrix'), () =>
                  open({ type: 'variants', id: n.data.owner || n.id }),
                )}
              {!shared &&
                media?.kind === 'video' &&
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
              {item(<Tag />, t('颜色标签', 'Color label'), () =>
                open({ type: 'marker', id: n.id, ids: n.selected ? selected(graph) : [n.id] }),
              )}
              {!frame &&
                n.data.frame &&
                item(<Maximize2 />, t('进入子画布', 'Enter subcanvas'), () => enterRoom(n.data.frame!.id))}
              {item(<Workflow />, t('引用与影响', 'Dependencies'), () => open({ type: 'impact', id: n.id }))}
              {item(<Pencil />, t('重命名', 'Rename'), () => open({ type: 'rename', id: n.id }))}
              {n.data.frame &&
                item(<Group />, t('管理分组', 'Manage group'), () =>
                  group(graph.nodes.filter((x) => x.data.frame?.id === n.data.frame!.id).map((x) => x.id)),
                )}
              {!shared &&
                item(<BookmarkPlus />, t('保存为模板', 'Save as template'), () =>
                  saveTemplate(n.selected ? selected(graph) : [n.id]),
                )}
              {item(<Copy />, t('创建副本', 'Duplicate'), () => duplicate([n.id]), '⌘ D')}
              {['generate', 'result'].includes(n.data.kind) &&
                item(<ListChecks />, t('正片与试验', 'Shot roles'), () =>
                  open({ type: 'episode', id: n.data.owner || n.id }),
                )}
              {!shared &&
                n.data.paint &&
                item(<ImagePlay />, t('图像生成与选版', 'Generate & choose'), () =>
                  open({ type: 'paint', id: n.id }),
                )}
              {n.data.assetId &&
                !(shared && graph.edges.some((e) => e.source === n.id)) &&
                (!n.data.paint || graph.edges.some((e) => e.source === n.id)) &&
                n.data.kind !== 'result' &&
                item(<ImagePlus />, t('替换素材', 'Replace media'), () =>
                  open(
                    graph.edges.some((e) => e.source === n.id)
                      ? { type: 'catalog', replaceCardId: n.id }
                      : { type: 'assets', id: n.id },
                  ),
                )}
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
      <ShotScope id={panel.id} key={panel.type + panel.id}>
        <Panel
          {...{ panel, parent, health, notify, resume, locate: locateAndClose, newProject }}
          connect={() => void refreshChoice()}
          connectShot={(id) => open({ type: 'shot', id: addGen(undefined, [id]) })}
          placeTemplate={placeTemplate}
          refreshAssets={jobs}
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
      </ShotScope>
    )
  }
  const limits = useMemo(
    () => (receiver ? connectionLimits(receiver, health) : videoLimits()),
    [health, receiver],
  )
  const displayModel = videoChoices?.unavailable
    ? t('请重新选择模型', 'Choose a new model')
    : (!health?.changed && health?.model) || receiver?.model || videoDescriptor(receiver?.protocol).fallback
  const selectionLabel = health?.changed
    ? t('核对连接', 'Check connection')
    : !receiver || videoChoices?.unavailable
      ? displayModel
      : shortModelName(receiver, displayModel)
  const manageVideo = (!teamMode || team.user?.role === 'admin') && !shared
  const selectionTitle =
    t('选择默认视频模型', 'Choose default video model') +
    ' · ' +
    selectionLabel +
    (selectionLabel !== displayModel ? ' · ' + displayModel : '') +
    (receiver?.name && receiver.name !== selectionLabel && !videoChoices?.unavailable
      ? ' · ' + receiver.name
      : '') +
    (externalVideo(receiver) && !videoChoices?.unavailable
      ? t(' · 外部模型，可能计费', ' · External provider. Charges may apply.')
      : '') +
    (health?.configuredOnly
      ? t(' · 仅验证了配置', ' · Settings checked only')
      : health && !health.ok
        ? t(' · 未连接', ' · Offline')
        : '')
  return (
    <Studio.Provider
      value={{
        ...activity,
        images,
        catalog,
        patchGraph: applyEdit,
        shotRoute,
        chooseShot,
        takes,
        flush,
        limits,
        protocol: acceptedConnection.current?.protocol,
        videoModel: acceptedConnection.current?.model,
        videoConnection: receiver,
        videoBase: receiver?.base,
        model: selectionLabel,
        chooseVideo,
        selectionTitle,
        videoRevision: receiver?.revision,
        videoExternal: externalVideo(receiver),
        busy: busy || (submitting || uncertainLocal || syncingChoice ? 'sending' : undefined),
        attempt,
        notice,
        offline,
        graph,
        edit: (id, patch, typing) => {
          const prev = live.current.nodes.find((n) => n.id === id)?.data
          if (prev?.finalized && 'runId' in patch && prev.runId !== patch.runId && !('finalized' in patch))
            return notify(
              t(
                '此镜已定稿，请在镜头编辑器中更换或解除定稿',
                'This shot is final. Open the shot editor to change or unset it.',
              ),
            )
          edit(id, patch, typing)
        },
        open,
        options,
        generate,
        disconnect,
        order,
        reorderShots: (ids) => apply({ ...live.current, shotOrder: ids }),
        travel,
        saved,
        restoreShot,
        forkTake,
      }}
    >
      <div
        className="app"
        data-shared={shared || undefined}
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
          if (!e.dataTransfer.files.length || panel?.type === 'import') return
          if (
            !shared &&
            !panel &&
            Array.from(e.dataTransfer.files).some((f) => /\.(zip|csv|json)$/i.test(f.name))
          ) {
            open({ type: 'import', files: Array.from(e.dataTransfer.files) })
            return
          }
          const target = (e.target as Element).closest('.react-flow__node')?.getAttribute('data-id')
          const dropped = graph.nodes.find((n) => n.id === target)
          if (
            !panel &&
            dropped?.data.assetId &&
            ['image', 'video', 'audio'].includes(dropped.data.kind) &&
            e.dataTransfer.files.length === 1
          ) {
            const file = e.dataTransfer.files[0]
            if (!graph.edges.some((e) => e.source === dropped.id)) {
              if (dropped.data.paint)
                return notify(
                  t(
                    '生成卡请用选版功能，或将文件拖到空白处。',
                    'Use a generated version or drop on the empty canvas.',
                  ),
                )
              if (
                window.confirm(
                  t(
                    '用「' + file.name + '」替换「' + dropped.data.title + '」？旧文件仍保留在素材库。',
                    'Replace this card with ' + file.name + '? The original file stays in the library.',
                  ),
                )
              )
                void importFiles([file], dropped.id)
              return
            }
            if (shared) return restricted()
            runAsync(async () => {
              const uploaded = await upload(file)
              ++jobRequest.current
              setActivity((a) => ({
                ...a,
                assets: [uploaded, ...a.assets.filter((v) => v.id !== uploaded.id)],
              }))
              if (uploaded.kind !== dropped.data.kind || uploaded.id === dropped.data.assetId)
                return notify(
                  t(
                    '同类型的不同文件才可替换。已保留原引用。',
                    'Use another file of the same type. References unchanged.',
                  ),
                )
              if (live.current.nodes.find((n) => n.id === dropped.id)?.data.assetId !== dropped.data.assetId)
                return notify(
                  t('原卡已变化，文件保存在素材库。', 'The card changed. File saved in the library.'),
                )
              open({ type: 'catalog', replaceCardId: dropped.id, previewId: uploaded.id })
            })
            return
          }
          const gen = graph.nodes.find((n) => n.id === target && n.data.kind === 'generate')
          if (panel && !['assets', 'shot', 'context', 'prompt'].includes(panel.type))
            return notify(
              t('请先回到画布或镜头编辑器再拖入素材', 'Return to the canvas or shot editor to drop media.'),
            )
          const dest = panel ? panel.id : gen?.id
          void importFiles(
            Array.from(e.dataTransfer.files),
            dest,
            panel || dest ? undefined : flow.screenToFlowPosition(point(e.clientX, e.clientY)),
          )
        }}
      >
        <header className="topbar" inert={!!panel || !!action}>
          {team.share && (
            <>
              <button
                className="tm-home"
                onClick={() =>
                  runAsync(async () => {
                    await flush()
                    location.assign('/')
                  })
                }
              >
                <ArrowLeft />
                {t('我的画布', 'My canvases')}
              </button>
              <span className="tm-permission" title={team.share.owner}>
                {t('共享编辑', 'Shared edit')}
              </span>
            </>
          )}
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
            title={teamMode ? t('保存到团队服务', 'Save to team server') : t('保存到本机', 'Save locally')}
            onClick={() => runAsync(flush)}
          >
            <CloudCheck size={16} />
            {statusLabel(saved)}
          </button>
          <div className="spacer" />
          <button
            className="ep-open"
            title={t('制作进度 · 已定稿', 'Production · Approved')}
            aria-label={t('制作进度', 'Production')}
            onClick={() => open({ type: 'episode' })}
          >
            <ListChecks />
            {approved.length}/{included.length}
          </button>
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
            onClick={chooseVideo}
            disabled={syncingChoice}
            aria-label={selectionTitle}
            title={selectionTitle}
            aria-haspopup="dialog"
          >
            <i
              className={
                'dot ' +
                (!health?.ok || health.changed ? 'off' : health.configuredOnly ? 'vc-configured' : '')
              }
            />
            <span>{selectionLabel}</span>
            <ChevronDown size={14} />
          </button>
          <span className="divider" />
          <button
            className="desk-toggle"
            title={t('整集审片', 'Review desk')}
            aria-label={t('整集审片', 'Review desk')}
            onClick={reviewDesk}
          >
            <MonitorPlay />
            <span>{t('审片', 'Review desk')}</span>
          </button>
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
          {team.user && !shared && (
            <button
              className="tm-entry"
              aria-label={t('团队工作区', 'Team workspace')}
              title={team.user.username + t(' · 共享画布、队列与账号', ' · Sharing, queue and account')}
              onClick={() => showTeam('shares')}
            >
              <UsersRound />
              <span>{team.user.username}</span>
            </button>
          )}
          <button className="export" onClick={(e) => popup('export', e)} title={t('导出', 'Export')}>
            <ArrowDownToLine size={16} />
            <span>{t('导出', 'Export')}</span>
            <ChevronDown size={14} />
          </button>
        </header>
        <BoardContext.Provider value={board}>
          <main inert={!!panel || !!action} className={hand ? 'hand-mode' : ''}>
            {!shared &&
              init.projects.length === 1 &&
              init.graph.revision === 1 &&
              init.graph.name === cases.find((c) => c.key === 'pair')?.title &&
              !navigation &&
              !panel &&
              !notice &&
              !menu && <Welcome />}
            {frame ? (
              <div className="room-heading floating">
                <button onClick={exitRoom} title="Esc">
                  <ChevronLeft />
                  {t('主画布', 'Canvas')}
                </button>
                <span>/</span>
                <strong title={frame.name}>{frame.name}</strong>
                <small>
                  {graph.nodes.length - board.hidden.size} {t('个节点', 'nodes')}
                </small>
                <Button title={t('适应子画布', 'Fit subcanvas')} onClick={() => void fit()}>
                  <Maximize2 />
                </Button>
                <Button title={t('管理分组', 'Manage group')} onClick={() => group()}>
                  <Pencil />
                </Button>
              </div>
            ) : (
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
            )}
            <ReactFlow<Card>
              nodes={displayNodes}
              edges={board.visibleEdges(
                related
                  ? edges.map((e) =>
                      related.edges.has(e.id)
                        ? { ...e, hidden: false, className: 'link-path' }
                        : { ...e, className: 'link-muted' },
                    )
                  : edges,
              )}
              nodeTypes={nodeTypes}
              colorMode="dark"
              proOptions={{ hideAttribution: true }}
              defaultViewport={view}
              onInit={(rf) => showZoom(Math.round(rf.getZoom() * 100))}
              onMove={(_, v) => showZoom(Math.round(v.zoom * 100))}
              onMoveEnd={(_, v) =>
                !frame &&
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
              {!frame && !!scenes.length && (
                <SceneFrames scenes={scenes} select={selectScene} edit={(id) => open({ type: 'shot', id })} />
              )}
              {!frame && (
                <Frames
                  enter={enterRoom}
                  nodes={graph.nodes}
                  pick={pick}
                  manage={(ids, frame) => setAction({ type: 'group', ids, frame })}
                />
              )}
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
                  label={() => open({ type: 'marker', ids: selected(graph) })}
                  enter={frame ? undefined : () => group(selected(graph), true)}
                  save={() => saveTemplate()}
                />
              )
            )}
            {!navigation && !panel && !menu && !action && chosenShot && (
              <div role="group" aria-label={t('逐镜编辑', 'Shot navigation')} className="shot-dock floating">
                <Button
                  title={t('上一镜', 'Previous shot')}
                  disabled={shotIndex === 0}
                  onClick={() => focusNode(dockShots[shotIndex - 1].id)}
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
                    {shotIndex + 1}/{dockShots.length}
                  </small>
                  <span>{chosenShot.title}</span>
                </button>
                <Button
                  title={t('下一镜', 'Next shot')}
                  disabled={shotIndex === dockShots.length - 1}
                  onClick={() => focusNode(dockShots[shotIndex + 1].id)}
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
                  {!shared && (
                    <button className="minor" onClick={() => open({ type: 'import' })}>
                      <FolderOpen />
                      {t('导入中心', 'Import center')}
                    </button>
                  )}
                  <button className="minor tm-private" onClick={() => open({ type: 'templates' })}>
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
              <Button
                className="new-image"
                title={t('图像生成 I', 'Image generator I')}
                onClick={() => addImage()}
              >
                <ImagePlay />
              </Button>
              <Button title={t('视频生成 G', 'Video generator G')} onClick={() => addGen()}>
                <Clapperboard />
              </Button>
              <hr />
              <Button title={t('素材库', 'Media library')} onClick={() => open({ type: 'assets' })}>
                <Images />
              </Button>
              <Button
                className="tm-private"
                title={t('模板库', 'Templates')}
                onClick={() => open({ type: 'templates' })}
              >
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
              {!frame && <BoardViews />}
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
                    <Timeline close={back} focus={locateAndClose} initialId={item.id} />
                  </ToolView>
                )
              if (item.type === 'storyboard')
                return (
                  <ToolView key="storyboard" mode={panel === item ? 'visible' : 'hidden'}>
                    <Storyboard close={back} locate={locateAndClose} />
                  </ToolView>
                )
              if (item.type === 'episode')
                return (
                  <ToolView key="episode" mode={panel === item ? 'visible' : 'hidden'}>
                    <Episode close={back} focus={item.id} />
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
                    key={'shot-' + item.id + '-' + (item.previewId || '') + (item.frameNoteId || '')}
                    mode={panel === item ? 'visible' : 'hidden'}
                  >
                    <ShotEditor
                      desk={item.desk}
                      reviewIds={item.ids}
                      id={item.id}
                      initialPreview={item.previewId}
                      initialNoteId={item.frameNoteId}
                      shots={item.desk && !item.ids ? included : shots}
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
            {panel.type === 'import' ? (
              <ImportCenter initial={panel.files} close={back} target={{ flush, load, request: api }} />
            ) : panel.type === 'storyboard' ||
              panel.type === 'episode' ||
              panel.type === 'review' ||
              panel.type === 'shot' ||
              panel.type === 'timeline' ? null : ['frame', 'variants', 'snapshots', 'storage'].includes(
                panel.type,
              ) ? (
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
                load={load}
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
        {choosingVideo && !shared && (
          <VideoChoice
            receiver={receiver}
            health={health}
            busy={!!busy || queued || submitting || uncertainLocal || syncingChoice}
            cancel={() => setChoosingVideo(false)}
            refresh={() => void refreshChoice()}
            workspace={{ graph, assets, runs, healthById }}
            shot={
              typeof choosingVideo === 'string'
                ? {
                    graph,
                    nodeId: choosingVideo,
                    assets,
                    runs,
                    healthById,
                    save: (next, focusId) => {
                      if (live.current !== graph) {
                        notify(t('画布已变化，请重新核对。', 'Canvas changed. Check your inputs again.'))
                        return
                      }
                      setChoosingVideo(false)
                      const copy = focusId !== choosingVideo
                      if (next !== graph)
                        applyEdit(
                          next,
                          copy
                            ? t('已创建适配副本，原镜头保留', 'Adapted copy created. Original kept.')
                            : t('已更新本镜模型与素材用途', 'Shot settings updated'),
                        )
                      if (copy) {
                        open(undefined)
                        setTimeout(() => focusNode(focusId), 80)
                      } else if (panel?.type === 'params') back()
                    },
                  }
                : undefined
            }
            manage={
              manageVideo
                ? (target) => {
                    setChoosingVideo(false)
                    open({ type: 'settings', ...target })
                  }
                : undefined
            }
            apply={(state) => {
              acceptVideoChoice(state)
              setChoosingVideo(false)
              notify(
                t('已更新默认模型，固定镜头保持原选择 · ', 'Default changed. Pinned shots unchanged · ') +
                  shortModelName(state.connection, state.connection.model || state.connection.name),
              )
            }}
          />
        )}
        {tab && team.user && !shared && (
          <Suspense
            fallback={
              <div className="processing">
                <LoaderCircle className="spin" />
              </div>
            }
          >
            <TeamPanel
              initial={tab}
              chooseVideo={chooseVideo}
              projects={init.projects.map((p) => (p.id === graph.id ? { ...p, name: graph.name } : p))}
              projectId={graph.id}
              flush={flush}
              close={() => showTeam(undefined)}
              health={health}
              settings={() => {
                showTeam(undefined)
                open({ type: 'settings' })
              }}
            />
          </Suspense>
        )}
        {hoverDrop && <div className="drop">{t('松开以添加素材', 'Drop to add media')}</div>}
        {processing && (
          <div className="processing">
            <LoaderCircle className="spin" />
            {processing}
          </div>
        )}
        {!panel && !action && <StorageWarnings issues={init.storageIssues} />}
        {failure && !processing && (
          <SaveWarning
            failure={failure}
            retry={() => runAsync(flush)}
            backup={() => void archive()}
            copy={shared ? undefined : () => void keepCopy()}
          />
        )}
        {toast && (
          <div role="status" className="toast">
            {statusLabel(toast)}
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
      </div>
    </Studio.Provider>
  )
}
function App() {
  const [init, ready] = useState<Initial>()
  const [error, fail] = useState('')
  async function load(id?: string, notice?: string) {
    const state = await api<Initial>('state' + (id ? '?project=' + encodeURIComponent(id) : ''))
    configureAdapters(state.videoAdapters)
    if (!team.share) {
      localStorage.setItem(workspaceKey(savedKey), state.graph.id)
      history.replaceState(null, '', '?project=' + encodeURIComponent(state.graph.id))
    }
    ready({ ...state, notice })
  }
  useEffect(() => {
    void load(
      team.share?.projectId ||
        new URLSearchParams(location.search).get('project') ||
        localStorage.getItem(workspaceKey(savedKey)) ||
        undefined,
    )
      .catch(() => load())
      .catch((e) => fail(message(e)))
  }, [])
  if (!init)
    return (
      <div className="processing">
        {error ? (
          <>
            {statusLabel(error)}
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
const root = createRoot(document.getElementById('root')!)
void initTeam()
  .then(() => {
    root.render(
      <Suspense
        fallback={
          <div className="processing">
            <LoaderCircle className="spin" />
          </div>
        }
      >
        {team.mode === 'team' && !team.user ? (
          <Login />
        ) : team.share?.permission === 'view' ? (
          <SharedViewer />
        ) : (
          <App />
        )}
      </Suspense>,
    )
  })
  .catch((e) =>
    root.render(
      <div className="processing" role="alert">
        {message(e)}
        <button onClick={() => location.reload()}>{t('重试', 'Retry')}</button>
      </div>,
    ),
  )
