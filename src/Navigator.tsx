import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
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
  Search,
  SearchX,
  Trash2,
  X,
} from 'lucide-react'
import { arrangeSelection, findNodes } from '../shared/navigator.mjs'
import { Button, icons } from './Nodes'
import { kindName, type Graph, type Kind } from './model'
import './navigator.css'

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
  const [cursor, setCursor] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const current = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const results = useMemo(() => findNodes(graph.nodes, query, kind), [graph.nodes, query, kind])
  const index = Math.min(cursor, results.length - 1)
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' })
  }, [index, query, kind])

  function choose(id: string) {
    focus(id)
    close()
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
    else if (e.key === 'Enter') choose(results[index].node.id)
    else return
    e.preventDefault()
  }
  function search(value: string) {
    setCursor(0)
    setQuery(value)
  }

  return (
    <aside className="node-navigator floating" aria-label="搜索画布" onKeyDown={keys}>
      <div className="nav-heading">
        <strong>搜索画布</strong>
        <span role="status">{results.length} 个节点</span>
        <Button title="关闭搜索 Esc" onClick={close}>
          <X />
        </Button>
      </div>
      <div className="nav-query">
        <Search size={16} />
        <input
          ref={input}
          autoFocus
          role="combobox"
          aria-label="搜索节点"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={index >= 0 ? listId + '-' + index : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder="节点名称、分镜号、剧本或提示词"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {query && (
          <Button
            title="清空搜索"
            onClick={() => {
              search('')
              input.current?.focus()
            }}
          >
            <X />
          </Button>
        )}
      </div>
      <div className="nav-filters">
        <select
          aria-label="筛选节点类型"
          value={kind}
          onChange={(e) => {
            setCursor(0)
            setKind(e.target.value as Kind | '')
          }}
        >
          <option value="">全部类型</option>
          {Object.entries(kindName).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <span>↑ ↓ 选择　↵ 定位</span>
      </div>
      <div className="nav-results" role="listbox" id={listId} aria-label="匹配的节点">
        {results.map(({ node, preview }, i) => {
          const Icon = icons[node.data.kind]
          return (
            <button
              key={node.id}
              type="button"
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
                <b>{node.data.title || kindName[node.data.kind]}</b>
                <small>
                  {kindName[node.data.kind]}
                  {preview && ' · ' + preview}
                </small>
              </span>
              {i === index && <CornerDownLeft />}
            </button>
          )
        })}
      </div>
      {!results.length && (
        <div className="nav-empty">
          <SearchX size={23} />
          {graph.nodes.length ? '没有匹配的节点，换个关键词或类型试试' : '当前画布还没有节点'}
        </div>
      )}
    </aside>
  )
}

const tools = [
  ['x', 'start', '左对齐', AlignStartVertical],
  ['x', 'center', '水平居中', AlignCenterVertical],
  ['x', 'end', '右对齐', AlignEndVertical],
  ['y', 'start', '顶部对齐', AlignStartHorizontal],
  ['y', 'center', '垂直居中', AlignCenterHorizontal],
  ['y', 'end', '底部对齐', AlignEndHorizontal],
  ['x', 'space', '水平等间距分布', AlignHorizontalSpaceBetween],
  ['y', 'space', '垂直等间距分布', AlignVerticalSpaceBetween],
] as const

export function SelectionBar({
  graph,
  apply,
  duplicate,
  remove,
  group,
  save,
}: {
  graph: Graph
  apply: (g: Graph) => void
  duplicate: () => void
  remove: () => void
  group: () => void
  save: () => void
}) {
  const selected = graph.nodes.filter((node) => node.selected)
  const count = selected.length
  if (count < 2) return null
  const pending = selected.some(
    (node) => !(node.measured?.width ?? node.width) || !(node.measured?.height ?? node.height),
  )
  return (
    <div className="selection-bar floating" role="group" aria-label="多选操作">
      <span className="selection-count">已选 {count}</span>
      <div className="selection-align">
        {tools.map(([axis, mode, label, Icon]) => {
          const needMore = mode === 'space' && count < 3
          return (
            <Button
              key={label}
              title={label + (needMore ? '（至少选择 3 个节点）' : '')}
              disabled={pending || needMore}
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
      <Button title="成组" onClick={() => group()}>
        <Group />
      </Button>
      <Button title="保存为模板" onClick={() => save()}>
        <BookmarkPlus />
      </Button>
      <Button title="复制选中节点" onClick={() => duplicate()}>
        <CopyPlus />
      </Button>
      <Button className="selection-remove" title="删除选中节点" onClick={() => remove()}>
        <Trash2 />
      </Button>
    </div>
  )
}
