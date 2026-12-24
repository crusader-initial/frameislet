import { workspaceKey } from './team'
import { t } from './language'
import { BoardContext } from './BoardTools'
import { useContext, Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceBetween,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceBetween,
  BookmarkPlus,
  CopyPlus,
  CornerDownLeft,
  Group,
  Maximize2,
  Tag,
  LockKeyhole,
  LockKeyholeOpen,
  History,
  RotateCcw,
  Search,
  SearchX,
  Trash2,
  X,
} from 'lucide-react'
import { arrangeSelection, findNodes, recentNodeIds, highlightParts } from '../shared/navigator.mjs'
import { Button, icons } from './Nodes'
import { kindName, type Graph, type Kind } from './model'
import './navigator.css'

function Highlight({ text, terms }: { text: string; terms: string[] }) {
  if (!terms.length) return text
  return highlightParts(text, terms).map((part, i) =>
    part.hit ? <mark key={i}>{part.text}</mark> : part.text,
  )
}

export function Navigator({
  graph,
  close,
  focus,
}: {
  graph: Graph
  close: () => void
  focus: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<Kind | ''>('')
  const [scene, setScene] = useState('')
  const historyKey = workspaceKey('frameislet-recent-nodes-' + graph.id)
  const [history, setHistory] = useState<string[]>(() => {
    try {
      return recentNodeIds(graph.nodes, JSON.parse(localStorage.getItem(historyKey) || '[]'))
    } catch {
      return []
    }
  })
  const [cursor, setCursor] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const current = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const scenes = useMemo(() => {
    const unique = new Map<string, NonNullable<Graph['nodes'][number]['data']['scene']>>()
    for (const { data } of graph.nodes) if (data.scene) unique.set(data.scene.id, data.scene)
    return Array.from(unique.values()).sort((a, b) => a.index - b.index)
  }, [graph.nodes])
  const filtered = !!(kind || scene)
  const { results, recentCount } = useMemo(() => {
    const matches = findNodes(graph.nodes, query, kind, scene)
    if (!history.length || query.trim() || kind || scene) return { results: matches, recentCount: 0 }
    const items = new Map(matches.map((row) => [row.node.id, row]))
    const recent = history.flatMap((id) => (items.has(id) ? [items.get(id)!] : []))
    return {
      results: [...recent, ...matches.filter((m) => !history.includes(m.node.id))],
      recentCount: recent.length,
    }
  }, [graph.nodes, query, kind, scene, history])
  const index = Math.min(cursor, results.length - 1)
  useEffect(() => {
    const list = current.current?.closest('.nav-results')
    if (!index && list) list.scrollTop = 0
    else current.current?.scrollIntoView({ block: 'nearest' })
  }, [index, query, kind, scene, recentCount])

  function remember(id?: string) {
    const next = id ? recentNodeIds(graph.nodes, [id, ...history]) : []
    setHistory(next)
    try {
      if (next.length) localStorage.setItem(historyKey, JSON.stringify(next))
      else localStorage.removeItem(historyKey)
    } catch {
      /* Positioning works even if storage is unavailable. */
    }
  }
  function choose(id: string) {
    remember(id)
    focus(id)
    close()
  }
  function resetFilters() {
    setKind('')
    setScene('')
    setCursor(0)
    input.current?.focus()
  }
  function keys(e: KeyboardEvent<HTMLElement>) {
    if ((e.metaKey || e.ctrlKey) && ['f', 'k'].includes(e.key.toLowerCase())) return
    e.stopPropagation()
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
      return
    }
    if (e.target !== input.current || index < 0) return
    if (e.key === 'ArrowDown') setCursor((index + 1) % results.length)
    else if (e.key === 'ArrowUp') setCursor((index + results.length - 1) % results.length)
    else if (e.key === 'PageUp' || e.key === 'PageDown') {
      const item = current.current
      const page = Math.max(
        1,
        Math.floor((item?.parentElement?.clientHeight || 0) / (item?.offsetHeight || 1)),
      )
      setCursor(Math.max(0, Math.min(results.length - 1, index + (e.key === 'PageUp' ? -page : page))))
    } else if (e.key === 'Enter') choose(results[index].node.id)
    else return
    e.preventDefault()
  }
  function search(value: string) {
    setCursor(0)
    setQuery(value)
  }

  return (
    <aside className="node-navigator floating" aria-label={t('搜索画布', 'Search canvas')} onKeyDown={keys}>
      <div className="nav-heading">
        <strong>{t('搜索画布', 'Search canvas')}</strong>
        <span role="status">
          {results.length} {t('个节点', results.length === 1 ? 'node' : 'nodes')}
        </span>
        <Button title={t('关闭搜索 Esc', 'Close search Esc')} onClick={close}>
          <X />
        </Button>
      </div>
      <div className="nav-query">
        <Search size={16} />
        <input
          ref={input}
          autoFocus
          role="combobox"
          aria-label={t('搜索节点', 'Search nodes')}
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={index >= 0 ? listId + '-' + index : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={t('名称、镜号、剧本、字幕或提示词', 'Name, shot, script, caption or prompt')}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {query && (
          <Button
            title={t('清空搜索', 'Clear search')}
            onClick={() => {
              search('')
              input.current?.focus()
            }}
          >
            <X />
          </Button>
        )}
      </div>
      <div className="nav-scopes">
        <div className="nav-filters">
          <select
            aria-label={t('筛选节点类型', 'Filter by type')}
            value={kind}
            onChange={(e) => {
              setCursor(0)
              setKind(e.target.value as Kind | '')
              input.current?.focus()
            }}
          >
            <option value="">{t('全部类型', 'All types')}</option>
            {Object.entries(kindName).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {scenes.length > 0 && (
          <select
            aria-label={t('筛选场次', 'Filter by scene')}
            value={scene}
            onChange={(e) => {
              setCursor(0)
              setScene(e.target.value)
              input.current?.focus()
            }}
          >
            <option value="">{t('全部场次', 'All scenes')}</option>
            {scenes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        {filtered && (
          <Button title={t('清除筛选', 'Clear filters')} onClick={resetFilters}>
            <RotateCcw />
          </Button>
        )}
      </div>
      <div className="nav-results" role="listbox" id={listId} aria-label={t('匹配的节点', 'Matching nodes')}>
        {results.map(({ node, preview, source, scene: sceneLabel, title, terms }, i) => {
          const Icon = icons[node.data.kind]
          return (
            <Fragment key={node.id}>
              {recentCount > 0 && (i === 0 || i === recentCount) && (
                <div className="nav-group" role="presentation">
                  {!i && <History />}
                  {i === 0 ? t('最近定位', 'Recent') : t('其他节点', 'Other nodes')}
                </div>
              )}
              <button
                type="button"
                title={[node.data.title, node.data.scene?.name, preview].filter(Boolean).join(' · ')}
                role="option"
                data-kind={node.data.kind}
                tabIndex={-1}
                id={listId + '-' + i}
                ref={i === index ? current : null}
                aria-selected={i === index}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(node.id)}
              >
                <Icon />
                <span>
                  <b>
                    <Highlight text={title || kindName[node.data.kind]} terms={terms} />
                  </b>
                  <small>
                    {kindName[node.data.kind]}
                    {sceneLabel && (
                      <>
                        {' '}
                        · <Highlight text={sceneLabel} terms={terms} />
                      </>
                    )}
                  </small>
                  {preview && (
                    <small className="nav-hit">
                      {source === '字幕'
                        ? t('字幕', 'Caption')
                        : source === '图像提示词'
                          ? t('图像提示词', 'Image prompt')
                          : source}{' '}
                      · <Highlight text={preview} terms={terms} />
                    </small>
                  )}
                </span>
                {i === index && <CornerDownLeft />}
              </button>
            </Fragment>
          )
        })}
      </div>
      {!results.length && (
        <div className="nav-empty">
          <SearchX size={23} />
          {graph.nodes.length
            ? t('没有匹配的节点，换个关键词或类型试试', 'No matches. Try another keyword or type.')
            : t('当前画布还没有节点', 'This canvas is empty')}
          {graph.nodes.length > 0 && (
            <button
              onClick={() => {
                search('')
                resetFilters()
              }}
            >
              {t('查看全部节点', 'Show all nodes')}
            </button>
          )}
        </div>
      )}
      <div className="nav-hints">
        <span>{t('↑ ↓ 选择　↵ 定位　Esc 关闭', '↑ ↓ Select · ↵ Go to · Esc Close')}</span>
        {recentCount > 0 && (
          <button
            title={t('清除本画布的最近定位记录', 'Clear recent nodes on this canvas')}
            onClick={() => {
              remember()
              setCursor(0)
              input.current?.focus()
            }}
          >
            {t('清除记录', 'Clear')}
          </button>
        )}
      </div>
    </aside>
  )
}

const tools = [
  ['x', 'start', t('左对齐', 'Align left'), AlignStartVertical],
  ['x', 'center', t('水平居中', 'Center horizontally'), AlignCenterVertical],
  ['x', 'end', t('右对齐', 'Align right'), AlignEndVertical],
  ['y', 'start', t('顶部对齐', 'Align top'), AlignStartHorizontal],
  ['y', 'center', t('垂直居中', 'Center vertically'), AlignCenterHorizontal],
  ['y', 'end', t('底部对齐', 'Align bottom'), AlignEndHorizontal],
  ['x', 'space', t('水平等间距分布', 'Distribute horizontally'), AlignHorizontalSpaceBetween],
  ['y', 'space', t('垂直等间距分布', 'Distribute vertically'), AlignVerticalSpaceBetween],
] as const

export function SelectionBar({
  graph,
  apply,
  duplicate,
  remove,
  group,
  label,
  enter,
  save,
}: {
  graph: Graph
  apply: (g: Graph) => void
  duplicate: () => void
  remove: () => void
  group: () => void
  label: () => void
  enter?: () => void
  save: () => void
}) {
  const { locked, toggleLock } = useContext(BoardContext)
  const selected = graph.nodes.filter((node) => node.selected)
  const release = selected.every((n) => locked.has(n.id))
  const pinned = selected.some((n) => locked.has(n.id))
  const count = selected.length
  if (count < 2) return null
  const pending = selected.some(
    (node) => !(node.measured?.width ?? node.width) || !(node.measured?.height ?? node.height),
  )
  return (
    <div className="selection-bar floating" role="group" aria-label={t('多选操作', 'Selection actions')}>
      <span className="selection-count">
        {t('已选', 'Selected')} {count}
      </span>
      <div className="selection-align">
        {tools.map(([axis, mode, label, Icon]) => {
          const needMore = mode === 'space' && count < 3
          return (
            <Button
              key={label}
              title={
                label +
                (pinned
                  ? t('（请先解锁位置）', ' (unlock positions first)')
                  : needMore
                    ? t('（至少选择 3 个节点）', ' (select at least 3 nodes)')
                    : '')
              }
              disabled={pending || needMore || pinned}
              onClick={() => {
                const next = arrangeSelection(graph, axis, mode)
                if (next !== graph) apply(next)
              }}
            >
              <Icon />
            </Button>
          )
        })}
      </div>
      <span className="divider" />
      <Button
        title={
          release
            ? t('解锁选中位置 L', 'Unlock selected positions L')
            : t('锁定选中位置 L', 'Lock selected positions L')
        }
        className={release ? 'active' : ''}
        onClick={() => toggleLock(selected.map((n) => n.id))}
      >
        {release ? <LockKeyhole /> : <LockKeyholeOpen />}
      </Button>
      <Button title={t('颜色标签', 'Color label')} onClick={label}>
        <Tag />
      </Button>
      {enter && (
        <Button title={t('子画布', 'Subcanvas')} onClick={enter}>
          <Maximize2 />
        </Button>
      )}
      {enter && (
        <Button title={t('成组', 'Group')} onClick={() => group()}>
          <Group />
        </Button>
      )}
      <Button className="tm-private" title={t('保存为模板', 'Save as template')} onClick={() => save()}>
        <BookmarkPlus />
      </Button>
      <Button title={t('复制选中节点', 'Duplicate selection')} onClick={() => duplicate()}>
        <CopyPlus />
      </Button>
      <Button
        className="selection-remove"
        title={t('删除选中节点', 'Delete selection')}
        onClick={() => remove()}
      >
        <Trash2 />
      </Button>
    </div>
  )
}
