import { workspaceKey } from './team'
import { t, statusLabel, takeLabel } from './language'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { ViewportPortal, useReactFlow, type Edge, type NodeChange, type NodeProps } from '@xyflow/react'
import {
  Bookmark,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  ChevronsUp,
  Focus,
  Group,
  LockKeyhole,
  LockKeyholeOpen,
  Magnet,
  PanelsTopLeft,
  Trash2,
  X,
} from 'lucide-react'
import {
  boardChanges,
  boardPreferences,
  groupKeys,
  hiddenCards,
  preservePositions,
} from '../shared/board.mjs'
import { describeRun } from '../shared/generation.mjs'
import { getAsset, nodeRun, type Graph, type Card } from './model'
import { Button, Studio, StudioNode, Thumb, icons } from './Nodes'
import './board.css'

const nodeCount = (n: number) => n + t(' 个节点', n === 1 ? ' node' : ' nodes')
type Preferences = ReturnType<typeof boardPreferences>
type Mark = Preferences['marks'][number]
type Guides = ReturnType<typeof boardChanges>['guides']
export function useBoardTools(
  graph: Graph,
  zoom: number,
  pick: (ids: string[]) => void,
  notify: (msg: string) => void,
  current: string,
  setCurrent: (id: string) => void,
  room?: string,
) {
  const flow = useReactFlow<Card>()
  const storage = workspaceKey('frameislet-views-' + graph.id)
  const [prefs, setPrefs] = useState(() => {
    try {
      return boardPreferences(graph.nodes, JSON.parse(localStorage.getItem(storage) || 'null'))
    } catch {
      return boardPreferences(graph.nodes, null)
    }
  })
  const [guides, setGuides] = useState<Guides>([])
  const bypass = useRef(false)
  const latest = useRef({ prefs, graph })
  latest.current = { prefs, graph }
  const compact = zoom < 43 && prefs.compact
  const references = useMemo(() => {
    const result = new Map<string, string>()
    if (!compact) return result
    const images = new Map(
      graph.nodes.filter((n) => n.data.kind === 'image').map((n) => [n.id, n.data.assetId]),
    )
    for (const e of graph.edges) {
      const asset = images.get(e.source)
      if (asset && !result.has(e.target)) result.set(e.target, asset)
    }
    return result
  }, [graph.nodes, graph.edges, compact])
  const locked = useMemo(() => new Set(prefs.locked), [prefs.locked])
  const folded = useMemo(() => new Set(prefs.folded), [prefs.folded])
  const hidden = useMemo(
    () =>
      room
        ? new Set(graph.nodes.filter((n) => n.data.frame?.id !== room).map((n) => n.id))
        : hiddenCards(graph.nodes, folded),
    [graph.nodes, folded, room],
  )
  const fixed = (id: string) => locked.has(id) || hidden.has(id)
  const nodes = useMemo(
    () =>
      graph.nodes.map((n) =>
        hidden.has(n.id)
          ? { ...n, hidden: true, selected: false }
          : locked.has(n.id)
            ? { ...n, draggable: false }
            : n,
      ),
    [graph.nodes, hidden, locked],
  )
  const visibleEdges = (edges: Edge[]) =>
    hidden.size
      ? edges.map((e) =>
          hidden.has(e.source) || hidden.has(e.target) ? { ...e, hidden: true, selected: false } : e,
        )
      : edges
  function change(patch: Partial<Preferences>) {
    const next = { ...latest.current.prefs, ...patch }
    latest.current.prefs = next
    setPrefs(next)
    try {
      localStorage.setItem(storage, JSON.stringify(next))
    } catch {
      notify(
        t(
          '浏览器存储不可用，视图设置仅本次有效',
          'Browser storage unavailable. View settings will last for this session only.',
        ),
      )
    }
  }
  function toggleLock(ids: string[]) {
    if (!ids.length) return
    const release = ids.every((id) => locked.has(id))
    const next = new Set(locked)
    for (const id of ids)
      if (release) next.delete(id)
      else next.add(id)
    notify(
      t(
        (release ? '已解锁 ' : '已锁定 ') + ids.length + ' 个节点的位置',
        nodeCount(ids.length) + (release ? ' unlocked' : ' locked'),
      ),
    )
    change({ locked: [...next] })
  }
  function toggleFold(key: string) {
    const next = new Set(folded)
    if (!next.delete(key)) {
      pick([])
      next.add(key)
    }
    change({ folded: [...next] })
  }
  function reveal(id: string) {
    const { graph, prefs } = latest.current
    if (!prefs.folded.length) return
    const target = graph.nodes.find((n) => n.id === id)
    if (!target) return
    const keys = groupKeys(target)
    if (prefs.folded.some((k) => keys.includes(k)))
      change({ folded: prefs.folded.filter((k) => !keys.includes(k)) })
  }
  function expandScene(id: string) {
    if (id && folded.has('scene:' + id)) toggleFold('scene:' + id)
  }
  function keepPositions(next: Graph) {
    return preservePositions(next, graph.nodes, new Set([...locked, ...hidden]))
  }
  useEffect(() => {
    const modifier = (e: KeyboardEvent) => {
      bypass.current = e.altKey
    }
    const clear = () => {
      bypass.current = false
      setGuides([])
    }
    window.addEventListener('keydown', modifier, true)
    window.addEventListener('keyup', modifier, true)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', modifier, true)
      window.removeEventListener('keyup', modifier, true)
      window.removeEventListener('blur', clear)
    }
  }, [])
  function mapChanges(changes: NodeChange<Card>[]) {
    const mapped = boardChanges(
      graph.nodes,
      changes,
      locked,
      hidden,
      flow.getZoom(),
      prefs.snap && !bypass.current,
    )
    if (mapped.guides.length || (guides.length && changes.some((c) => c.type === 'position')))
      setGuides(mapped.guides)
    return mapped.changes
  }
  function addMark(name: string) {
    const main = document.querySelector('main')!.getBoundingClientRect()
    const position = flow.screenToFlowPosition({
      x: main.left + main.width / 2,
      y: main.top + main.height / 2,
    })
    const mark = { name: name.trim(), ...position, scene: current, zoom: flow.getZoom() }
    if (!mark.name || prefs.marks.some((m) => m.name === mark.name)) return false
    change({ marks: [mark, ...prefs.marks] })
    return true
  }
  function jump(mark: Mark) {
    pick([])
    setCurrent(mark.scene)
    void flow.setCenter(mark.x, mark.y, { zoom: mark.zoom, duration: 270 })
  }
  return {
    nodes,
    locked,
    folded,
    hidden,
    fixed,
    visibleEdges,
    reveal,
    expandScene,
    mapChanges,
    keepPositions,
    guides,
    clearGuides: () => setGuides([]),
    toggleLock,
    toggleFold,
    compact,
    references,
    prefs,
    change,
    addMark,
    jump,
    zoom,
  }
}
export const BoardContext = createContext<ReturnType<typeof useBoardTools>>(null!)

export function BoardGuides() {
  const { guides, zoom } = useContext(BoardContext)
  if (!guides.length) return null
  const weight = 100 / Math.max(zoom, 1)
  return (
    <ViewportPortal>
      {guides.map((g) => (
        <div
          key={g.axis}
          aria-hidden
          className={'board-guide guide-' + g.axis}
          style={
            g.axis === 'x'
              ? { left: g.value, top: g.start, width: weight, height: g.end - g.start }
              : { left: g.start, top: g.value, height: weight, width: g.end - g.start }
          }
        />
      ))}
    </ViewportPortal>
  )
}

export function BoardViews() {
  const board = useContext(BoardContext)
  const { prefs, change, hidden, locked, nodes, addMark, jump } = board
  const [shown, show] = useState(false)
  const [name, write] = useState('')
  const [error, fail] = useState('')
  const target = useRef<HTMLDivElement>(null)
  const [confirm, ask] = useState('')
  const activeLocked = nodes.filter((n) => locked.has(n.id)).length
  const foldedGroups = new Map<string, string>()
  for (const n of nodes)
    for (const key of groupKeys(n)) {
      if (board.folded.has(key))
        foldedGroups.set(key, key.startsWith('scene:') ? n.data.scene!.name : n.data.frame!.name)
    }
  const close = () => {
    show(false)
    ask('')
    fail('')
  }
  useEffect(() => {
    if (!shown) return
    const outside = (e: PointerEvent) => {
      if (
        e.target instanceof Element &&
        !target.current?.contains(e.target) &&
        !e.target.closest('.board-views-trigger')
      )
        close()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close()
        e.preventDefault()
      }
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', escape, true)
    }
  }, [shown])
  return (
    <>
      <button
        className={'icon board-views-trigger' + (shown ? ' active' : '')}
        title={t('画布视图与书签', 'Canvas view and bookmarks')}
        aria-label={t('画布视图与书签', 'Canvas view and bookmarks')}
        aria-expanded={shown}
        onClick={() => (shown ? close() : show(true))}
      >
        <Bookmark />
        {hidden.size > 0 && <i />}
      </button>
      {shown && (
        <div
          className="board-views"
          role="dialog"
          aria-label={t('画布视图与书签', 'Canvas view and bookmarks')}
          ref={target}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <header>
            <strong>{t('画布视图', 'Canvas view')}</strong>
            <Button title={t('关闭视图', 'Close view settings')} onClick={close}>
              <X />
            </Button>
          </header>
          <button
            className="board-toggle"
            aria-pressed={prefs.snap}
            onClick={() => change({ snap: !prefs.snap })}
          >
            <Magnet />
            {t('对齐吸附', 'Snap to guides')}
            <small>{t('按住 Alt 暂停', 'Hold Alt to pause')}</small>
            <i />
          </button>
          <button
            className="board-toggle"
            aria-pressed={prefs.compact}
            onClick={() => change({ compact: !prefs.compact })}
          >
            <PanelsTopLeft />
            {t('远景简化卡片', 'Compact cards')}
            <small>{t('低于 43%', 'Below 43%')}</small>
            <i />
          </button>
          {activeLocked > 0 && (
            <button className="board-reset" onClick={() => change({ locked: [] })}>
              <LockKeyholeOpen />
              {t('解锁全部位置', 'Unlock all positions')}
              <small>{nodeCount(activeLocked)}</small>
            </button>
          )}
          {foldedGroups.size > 0 && (
            <details className="board-folded">
              <summary>
                {t(
                  `已折叠 ${foldedGroups.size} 组 · 隐藏 ${hidden.size} 个节点`,
                  `${foldedGroups.size} collapsed · ${nodeCount(hidden.size)} hidden`,
                )}
              </summary>
              {[...foldedGroups].map(([key, title]) => (
                <button key={key} title={title} onClick={() => board.toggleFold(key)}>
                  <ChevronRight />
                  <span>{title}</span>
                  <small>{t('展开', 'Expand')}</small>
                </button>
              ))}
              <button className="board-reset" onClick={() => change({ folded: [] })}>
                {t('全部展开', 'Expand all')}
              </button>
            </details>
          )}
          <h4>
            {t('位置书签', 'Bookmarks')} <small>{prefs.marks.length}</small>
          </h4>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!name.trim()) return
              if (!addMark(name))
                return fail(t('书签已存在，请换个名称', 'This bookmark name is taken. Choose another.'))
              write('')
              fail('')
            }}
          >
            <input
              placeholder={t('给当前位置命名', 'Name this view')}
              aria-label={t('书签名称', 'Bookmark name')}
              value={name}
              onChange={(e) => {
                write(e.target.value)
                fail('')
              }}
              maxLength={48}
            />
            <button
              className="primary"
              disabled={!name.trim()}
              type="submit"
              title={t('保存当前位置', 'Bookmark this view')}
              aria-label={t('保存当前位置', 'Bookmark this view')}
            >
              <BookmarkPlus />
            </button>
          </form>
          {error && <p role="status">{error}</p>}
          {prefs.marks.map((mark) => (
            <div key={mark.name} className="board-bookmark">
              <button
                title={t('跳转至 ', 'Go to ') + mark.name}
                onClick={() => {
                  jump(mark)
                  close()
                }}
              >
                <Focus />
                <span>{mark.name}</span>
                <small>{Math.round(100 * mark.zoom)}%</small>
              </button>
              {confirm === mark.name ? (
                <>
                  <button
                    className="danger"
                    onClick={() => {
                      change({ marks: prefs.marks.filter((m) => m !== mark) })
                      ask('')
                    }}
                  >
                    {t('确认删除', 'Delete')}
                  </button>
                  <Button title={t('取消删除', 'Cancel deletion')} onClick={() => ask('')}>
                    <X />
                  </Button>
                </>
              ) : (
                <Button title={t('删除书签 ', 'Delete bookmark ') + mark.name} onClick={() => ask(mark.name)}>
                  <Trash2 />
                </Button>
              )}
            </div>
          ))}
          <footer>
            {t('位置、缩放和视图设置保存在此浏览器。', 'Position, zoom and settings stay in this browser.')}
          </footer>
        </div>
      )}
    </>
  )
}

export function GroupActions({ group, ids }: { group: string; ids: string[] }) {
  const { locked, toggleFold, toggleLock } = useContext(BoardContext)
  const release = ids.every((id) => locked.has(id))
  return (
    <>
      <Button
        title={
          release ? t('解锁整组位置', 'Unlock group positions') : t('锁定整组位置', 'Lock group positions')
        }
        className={'board-group-action' + (release ? ' pinned' : '')}
        onClick={() => toggleLock(ids)}
      >
        {release ? <LockKeyhole /> : <LockKeyholeOpen />}
      </Button>
      <Button
        title={group.startsWith('scene:') ? t('折叠场次', 'Collapse scene') : t('折叠分组', 'Collapse group')}
        className="board-group-action"
        onClick={() => toggleFold(group)}
      >
        <ChevronsUp />
      </Button>
    </>
  )
}

export function FoldedGroup({
  group,
  name,
  members,
  x,
  y,
  width,
}: {
  group: string
  name: string
  members: Card[]
  x: number
  y: number
  width: number
}) {
  const { zoom, toggleFold } = useContext(BoardContext)
  const { graph, assets, takes, runs } = useContext(Studio)
  const ids = new Set(members.map((n) => n.id))
  const external = graph.edges.filter((e) => ids.has(e.source) !== ids.has(e.target)).length
  const shots = new Set(
    members.flatMap((n) => (n.data.kind === 'generate' ? [n.id] : n.data.owner ? [n.data.owner] : [])),
  )
  let complete = 0,
    changed = 0,
    processing = 0,
    failed = 0,
    final = 0
  let cover
  for (const id of shots) {
    const take = takes.get(id)
    if (take?.current) {
      complete++
      if (!cover) cover = take.current.asset
      if (take.current.finalized) final++
    }
    if (take?.changes.length) changed++
    const job = nodeRun(runs, id)
    if (job) {
      const info = describeRun(job, false)
      if (info.running) processing++
      else if (info.tone === 'bad' || info.tone === 'warn') failed++
    }
  }
  if (!cover) cover = getAsset(assets, members.find((n) => n.data.kind === 'image')?.data.assetId)
  const metrics = [
    nodeCount(members.length),
    shots.size ? complete + '/' + shots.size + t(' 有片', ' ready') : '',
    external ? t('跨组连线 ', 'External links ') + external : '',
  ].filter(Boolean)
  const status = [
    final ? t('定稿 ', 'Final ') + final : '',
    changed ? t('输入已改 ', 'Changed ') + changed : '',
    processing ? t('生成中 ', 'Rendering ') + processing : '',
    failed ? t('待检查 ', 'Review ') + failed : '',
  ].filter(Boolean)
  const scene = group.startsWith('scene:')
  const scale = Math.min(width / 360, Math.max(0.82, Math.min(2.7, 80 / zoom)))
  return (
    <button
      className={'board-folded-card nodrag nopan' + (scene ? ' episode' : '')}
      style={{ left: x, top: y, transform: 'scale(' + scale + ')' }}
      title={t('展开 ', 'Expand ') + name}
      aria-label={t('展开 ', 'Expand ') + name}
      onClick={() => toggleFold(group)}
    >
      <div className="board-cover">{cover ? <Thumb asset={cover} /> : <Group />}</div>
      <div>
        <strong>{name}</strong>
        <small>{metrics.join(' · ')}</small>
        {status.length > 0 && <span>{status.join(' · ')}</span>}
      </div>
      <ChevronDown />
    </button>
  )
}

function Overview({ id, data }: Pick<Card, 'id' | 'data'>) {
  const { assets, runs, takes, open, offline, attempt, images } = useContext(Studio)
  const { references } = useContext(BoardContext)
  const owner = data.owner || id
  const take = takes.get(owner)
  const job = nodeRun(runs, owner, attempt)
  const state = job && describeRun(job, offline)
  const Icon = icons[data.kind]
  const asset = take?.current?.asset || getAsset(assets, data.assetId || references.get(id))
  const shot = data.kind === 'generate' || data.kind === 'result'
  const label =
    state && state.tone !== 'ok'
      ? statusLabel(state.label)
      : take?.changes.length
        ? t('输入已改', 'Changed')
        : take?.current?.finalized
          ? t('已定稿', 'Final')
          : takeLabel(take?.current?.label) || (shot ? t('待生成', 'Pending') : '')
  return (
    <div className="board-overview">
      <div className="board-cover">{asset ? <Thumb asset={asset} /> : <Icon />}</div>
      <div className="board-overview-name">
        <strong>{data.title}</strong>
        {data.paint ? (
          <small>{images.labels[id] || t('图像生成', 'Image generator')}</small>
        ) : (
          label && <small data-tone={state?.tone}>{label}</small>
        )}
      </div>
      {data.paint ? (
        <button
          className="nodrag"
          title={t('编辑图像生成', 'Edit image generator')}
          onClick={() => open({ type: 'paint', id })}
        >
          <Focus />
        </button>
      ) : shot ? (
        <button
          className="nodrag"
          title={t('编辑 ', 'Edit ') + data.title}
          onClick={() => open({ type: 'shot', id: owner })}
        >
          <Focus />
        </button>
      ) : asset ? (
        <button
          className="nodrag"
          title={t('预览 ', 'Preview ') + data.title}
          onClick={() => open({ type: 'media', id: asset.id })}
        >
          <Focus />
        </button>
      ) : null}
    </div>
  )
}
export function BoardCard(props: NodeProps<Card>) {
  const { compact, locked } = useContext(BoardContext)
  return (
    <>
      <StudioNode {...props} />
      {compact && !props.selected && <Overview id={props.id} data={props.data} />}
      {locked.has(props.id) && (
        <span
          className="board-lock"
          title={t('位置已锁定，按 L 解锁', 'Position locked. Press L to unlock.')}
        >
          <LockKeyhole />
        </span>
      )}
    </>
  )
}
