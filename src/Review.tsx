import { useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  Clapperboard,
  Layers3,
  Play,
  ListVideo,
  GalleryHorizontalEnd,
  Search,
  SearchX,
  X,
  Crosshair,
  PencilLine,
  ChevronRight,
  CircleAlert,
} from 'lucide-react'
import { assemble, check } from '../shared/graph.mjs'
import { reviewMatch, reviewStatus } from '../shared/review.mjs'
import { batchActive, getAsset, nodeRun } from './model'
import { Studio, Thumb } from './Nodes'
import { clock } from './Scenes'
import './review.css'

const filters = {
  all: '全部',
  issue: '需修复',
  changed: '输入已改',
  ready: '可生成',
  running: '运行中',
  done: '有成片',
}
type Filter = keyof typeof filters

export function Review({ focus, close }: { focus: (id: string) => void; close: () => void }) {
  const { graph, assets, runs, open, offline, takes, queue, attempt } = useContext(Studio)
  const [filter, select] = useState<Filter>('all')
  const [query, search] = useState('')
  const [cursor, setCursor] = useState(-1)
  const inputRef = useRef<HTMLInputElement>(null)
  const activeRef = useRef<HTMLButtonElement>(null)
  const resultsId = useId()
  const shots = useMemo(() => {
    const results = new Map(
      graph.nodes.filter((n) => n.data.kind === 'result').map((n) => [n.data.owner, n.data]),
    )
    const items = batchActive(queue) && queue?.projectId === graph.id ? queue.items : []
    return graph.nodes
      .filter((n) => n.data.kind === 'generate')
      .sort(
        (a, b) =>
          (a.data.scene?.index ?? Infinity) - (b.data.scene?.index ?? Infinity) ||
          (a.data.shot?.start ?? Infinity) - (b.data.shot?.start ?? Infinity),
      )
      .map(({ id, data }) => {
        const take = takes.get(id)
        const input = assemble(graph, id, assets, runs)
        const error = check(input, assets)
        const video = take?.current?.asset
        const latest = nodeRun(runs, id, attempt)
        const status = reviewStatus({
          result: results.get(id),
          video,
          latest,
          runs,
          items: items.filter((i) => i.nodeId === id),
          offline,
          error,
        })
        const refs = input.files.map((f) => getAsset(assets, f.id))
        const image = refs.find((a) => a?.kind === 'image')
        const cover = video || image || refs.find((a) => a?.kind === 'video')
        const title = data.title || '未命名镜头'
        const code = data.shot?.code
        const name = code && !title.includes(code) ? code + ' · ' + title : title
        return {
          id,
          data,
          input,
          name,
          cover,
          image,
          video,
          error,
          changed: !!take?.changes.length,
          take,
          all: true,
          ...status,
        }
      })
  }, [graph, assets, runs, offline, takes, queue, attempt])
  const matched = useMemo(
    () =>
      shots.flatMap((s) => {
        const match = reviewMatch(s.data, s.input, query)
        return match ? [{ ...s, snippet: match.snippet }] : []
      }),
    [shots, query],
  )
  const visible = matched.filter((s) => s[filter])
  const index = Math.min(cursor, visible.length - 1)
  const active = visible[index]
  const hasScenes = shots.some((s) => s.data.scene)
  const completed = shots.filter((s) => s.done).length
  const duration = shots.reduce((sum, s) => sum + s.input.duration, 0)
  useEffect(() => {
    if (window.matchMedia('(pointer:fine)').matches) inputRef.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    if (document.activeElement === inputRef.current) activeRef.current?.scrollIntoView({ block: 'nearest' })
  }, [active?.id])
  function locate(id: string) {
    focus(id)
    close()
  }
  function update(value: string, next = filter) {
    search(value)
    select(next)
    setCursor(value.trim() ? 0 : -1)
    inputRef.current?.closest('.panel-body')?.scrollTo({ top: 0 })
  }
  function keys(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || e.altKey || e.metaKey || e.ctrlKey)
      return
    if (e.key === 'Escape' && query) update('')
    else if (!visible.length) return
    else if (e.key === 'ArrowDown') setCursor((index + 1) % visible.length)
    else if (e.key === 'ArrowUp') setCursor(index <= 0 ? visible.length - 1 : index - 1)
    else if (e.key === 'Enter' && active) {
      if (e.shiftKey) open({ type: 'shot', id: active.id })
      else locate(active.id)
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  if (!shots.length)
    return (
      <div className="review-empty">
        <Clapperboard />
        <strong>画布上还没有镜头</strong>回到画布，按 G 新建视频生成节点。
        <button className="minor" onClick={close}>
          回到画布
        </button>
      </div>
    )
  return (
    <>
      <div className="review-summary">
        <div>
          <strong>
            有成片 {completed} / {shots.length} 镜
          </strong>
          <span>计划 {clock(duration)}</span>
        </div>
        <progress aria-label="有成片的镜头" max={shots.length} value={completed} />
      </div>
      <div className="review-shortcuts">
        <button className="minor" onClick={() => open({ type: 'queue' })}>
          <ListVideo />
          批量生成
        </button>
        <button className="minor" onClick={() => open({ type: 'timeline' })}>
          <GalleryHorizontalEnd />
          整集时间线
        </button>
      </div>
      <div className="review-tools">
        <div className="review-search">
          <Search aria-hidden />
          <input
            ref={inputRef}
            type="search"
            aria-label="搜索镜头"
            autoComplete="off"
            spellCheck={false}
            placeholder="镜号、场次、对白或提示词"
            value={query}
            onChange={(e) => update(e.target.value)}
            onKeyDown={keys}
            aria-controls={resultsId}
          />
          {query && (
            <button
              aria-label="清空搜索"
              title="清空搜索"
              onClick={() => {
                update('')
                inputRef.current?.focus()
              }}
            >
              <X />
            </button>
          )}
        </div>
        <div className="review-filters" role="group" aria-label="筛选镜头">
          {(Object.keys(filters) as Filter[]).map((key) => (
            <button
              key={key}
              aria-pressed={filter === key}
              onClick={() => {
                update(query, key)
                if (window.matchMedia('(pointer:fine)').matches)
                  inputRef.current?.focus({ preventScroll: true })
              }}
            >
              {filters[key]} <b>{matched.filter((s) => s[key]).length}</b>
            </button>
          ))}
        </div>
        {(query.trim() || active) && (
          <div className="review-match-count">
            <span role="status">
              {active ? index + 1 + ' / ' + visible.length + ' 镜' : '匹配 ' + visible.length + ' 镜'}
              {active && <span className="review-sr">，{active.name}</span>}
            </span>
            {!!visible.length && <kbd>↑ ↓ 选择　↵ 定位　⇧ ↵ 编辑</kbd>}
          </div>
        )}
      </div>
      <div id={resultsId}>
        {!visible.length && (
          <div className="review-empty">
            <SearchX />
            <strong>{!matched.length ? '未找到匹配的镜头' : '暂无「' + filters[filter] + '」镜头'}</strong>
            <button
              className="minor"
              onClick={() => {
                update(!matched.length ? '' : query, 'all')
                inputRef.current?.focus()
              }}
            >
              {!matched.length ? '查看全部镜头' : '清除状态筛选'}
            </button>
          </div>
        )}
        {visible.map(
          (
            {
              id,
              data,
              name,
              input,
              video,
              cover,
              image,
              issue,
              error,
              problem,
              task,
              running,
              take,
              changed,
              snippet,
              action,
              queued,
              ready,
            },
            i,
          ) => {
            const current = take?.current
            const count = take?.versions.length || 0
            const scene = data.scene
            const problemTarget =
              action === 'queue' || action === 'settings' || action === 'context' ? action : 'history'
            const version = current
              ? current.label + (count > 1 ? ' · 共' + count + '版' : '')
              : count
                ? count + ' 个历史版本'
                : ''
            return (
              <section className="review-shot" key={id} data-node-id={id} data-active={active?.id === id}>
                {(!i || visible[i - 1].data.scene?.id !== scene?.id) && hasScenes && (
                  <h4>{scene?.name || '未分场镜头'}</h4>
                )}
                <div className="review-line">
                  <button
                    className="review-cover"
                    title={video ? '预览成片' : '定位镜头'}
                    aria-label={(video ? '预览成片' : '定位镜头') + ' · ' + name}
                    onClick={video ? () => open({ type: 'media', id: video.id }) : () => locate(id)}
                  >
                    {video ? (
                      <video
                        preload="metadata"
                        muted
                        playsInline
                        src={video.url + '#t=0.1'}
                        poster={image?.url}
                      />
                    ) : cover?.kind === 'image' ? (
                      <img src={cover.url} alt="" loading="lazy" decoding="async" />
                    ) : cover ? (
                      <Thumb asset={cover} />
                    ) : (
                      <Clapperboard />
                    )}
                    {video && <Play fill="currentColor" />}
                  </button>
                  <div className="review-info">
                    <button
                      ref={active?.id === id ? activeRef : null}
                      className="review-locate"
                      onClick={() => locate(id)}
                      title={'定位镜头 · ' + name}
                    >
                      <strong>{name}</strong>
                      <Crosshair />
                    </button>
                    <small>
                      {version && (
                        <button
                          className={'review-history' + (current ? ' done' : '')}
                          title="查看版本记录"
                          onClick={() => open({ type: 'history', id })}
                        >
                          {version}
                        </button>
                      )}
                      {ready && <b>可生成</b>}
                      {!version && issue && <b className="issue">需修复</b>}
                      {!version && running && <b className="running">{task}</b>}
                      <span>{input.duration} 秒</span>
                    </small>
                  </div>
                  <button
                    className="review-edit"
                    onClick={() => open({ type: 'shot', id })}
                    title={'编辑镜头 · ' + name}
                  >
                    <PencilLine />
                    编辑
                  </button>
                  <button
                    className="review-context"
                    title="查看生成上下文"
                    aria-label={'查看生成上下文 · ' + name}
                    onClick={() => open({ type: 'context', id })}
                  >
                    <Layers3 />
                  </button>
                </div>
                {snippet && (
                  <div className="review-snippet">
                    <span>{snippet.label}</span>
                    {snippet.before}
                    <mark>{snippet.match}</mark>
                    {snippet.after}
                  </div>
                )}
                {running && (
                  <button
                    className="review-task"
                    onClick={() => open(queued ? { type: 'queue' } : { type: 'history', id })}
                  >
                    {version ? task + ' · ' : ''}
                    {queued ? '查看队列' : '查看生成进度'}
                    <ChevronRight />
                  </button>
                )}
                {error && (
                  <button className="review-problem" onClick={() => open({ type: 'context', id })}>
                    <CircleAlert />
                    {error}
                    <ChevronRight />
                  </button>
                )}
                {problem && problem !== error && (
                  <button
                    className="review-problem"
                    title="查看处理方式"
                    onClick={() => open({ type: problemTarget, id })}
                  >
                    <CircleAlert />
                    {task && !running ? task + ' · ' : ''}
                    {problem}
                    <ChevronRight />
                  </button>
                )}
                {changed && (
                  <button className="review-change" onClick={() => open({ type: 'context', id })}>
                    {take?.changes.join('、')}已变化 · 核对输入
                    <ChevronRight />
                  </button>
                )}
              </section>
            )
          },
        )}
      </div>
    </>
  )
}
