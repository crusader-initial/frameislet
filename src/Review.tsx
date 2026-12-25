import { t, shotUnit, statusLabel, takeLabel, changeLabels } from './language'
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
import { videoProblem } from '../shared/protocols.mjs'
import { audioSeconds } from '../shared/providers.mjs'
import { assemble } from '../shared/graph.mjs'
import { reviewMatch, reviewStatus } from '../shared/review.mjs'
import { batchActive, getAsset, nodeRun } from './model'
import { Studio, Thumb } from './Nodes'
import { clock } from './Scenes'
import { OriginalReference } from './OriginalReference'
import './review.css'

const filters = {
  all: t('全部', 'All'),
  issue: t('需修复', 'Issues'),
  changed: t('输入已改', 'Changed'),
  ready: t('可生成', 'Ready'),
  running: t('运行中', 'Running'),
  done: t('有成片', 'Rendered'),
  final: t('已定稿', 'Final'),
  pending: t('待定稿', 'In review'),
  favorites: t('已收藏', 'Favorites'),
}
type Filter = keyof typeof filters

export function Review({ focus, close }: { focus: (id: string) => void; close: () => void }) {
  const { graph, assets, runs, open, offline, takes, queue, attempt, shotRoute } = useContext(Studio)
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
      .filter((n) => n.data.kind === 'generate' && !n.data.usage)
      .sort(
        (a, b) =>
          (a.data.scene?.index ?? Infinity) - (b.data.scene?.index ?? Infinity) ||
          (a.data.shot?.start ?? Infinity) - (b.data.shot?.start ?? Infinity),
      )
      .map(({ id, data }) => {
        const { protocol, limits, error: routeError } = shotRoute(id)
        const take = takes.get(id)
        const input = assemble(graph, id, assets, runs, protocol)
        const error = routeError || videoProblem(input, assets, protocol, limits)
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
        const title = data.title || t('未命名镜头', 'Untitled shot')
        const code = data.shot?.code
        const name = code && !title.includes(code) ? code + ' · ' + title : title
        return {
          id,
          data,
          input,
          plannedSeconds: audioSeconds(protocol, input, assets) ?? input.duration,
          name,
          cover,
          image,
          video,
          error,
          changed: !!take?.changes.length,
          final: !!take?.current?.finalized,
          pending: !!video && !take?.current?.finalized,
          favorites: !!take?.versions.some((v) => v.favorite),
          take,
          all: true,
          ...status,
        }
      })
  }, [graph, assets, runs, offline, takes, queue, attempt, shotRoute])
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
  const duration = shots.reduce((sum, s) => sum + s.plannedSeconds, 0)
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
        <strong>{t('画布上还没有镜头', 'No shots on this canvas')}</strong>
        {t('回到画布，按 G 新建视频生成节点。', 'Return to the canvas and press G to add a generator.')}
        <button className="minor" onClick={close}>
          {t('回到画布', 'Back to canvas')}
        </button>
      </div>
    )
  return (
    <>
      <div className="review-summary">
        <div>
          <strong>
            {t('有成片', 'Rendered')} {completed} / {shots.length} {shotUnit(shots.length)}
          </strong>
          <span>
            {t('计划', 'Planned')} {clock(duration)}
          </span>
        </div>
        <progress aria-label={t('有成片的镜头', 'Rendered shots')} max={shots.length} value={completed} />
        <OriginalReference />
      </div>
      <div className="review-shortcuts">
        {!!visible.length && (
          <button
            className="minor"
            onClick={() =>
              open({
                type: 'shot',
                id: active?.id || visible[0].id,
                ids: query.trim() || filter !== 'all' ? visible.map((s) => s.id) : undefined,
                desk: filter === 'pending' || filter === 'final' || filter === 'changed' ? filter : 'all',
              })
            }
          >
            {t('连续审片', 'Review desk')}
          </button>
        )}
        <button
          className="minor tm-private"
          disabled={!visible.length && !batchActive(queue)}
          onClick={() =>
            open({
              type: 'queue',
              ids:
                !batchActive(queue) && (query.trim() || filter !== 'all')
                  ? visible.map((s) => s.id)
                  : undefined,
            })
          }
        >
          <ListVideo />
          {batchActive(queue)
            ? t('查看队列', 'View queue')
            : query.trim() || filter !== 'all'
              ? t('预检这 ', 'Check ') + visible.length + ' ' + shotUnit(visible.length)
              : t('批量生成', 'Batch')}
        </button>
        <button className="minor tm-private" onClick={() => open({ type: 'timeline' })}>
          <GalleryHorizontalEnd />
          {t('整集时间线', 'Episode timeline')}
        </button>
      </div>
      <div className="review-tools">
        <div className="review-search">
          <Search aria-hidden />
          <input
            ref={inputRef}
            type="search"
            aria-label={t('搜索镜头', 'Find shots')}
            autoComplete="off"
            spellCheck={false}
            placeholder={t('镜号、场次、对白、字幕或提示词', 'Shot, scene, dialogue, caption or prompt')}
            value={query}
            onChange={(e) => update(e.target.value)}
            onKeyDown={keys}
            aria-controls={resultsId}
          />
          {query && (
            <button
              aria-label={t('清空搜索', 'Clear search')}
              title={t('清空搜索', 'Clear search')}
              onClick={() => {
                update('')
                inputRef.current?.focus()
              }}
            >
              <X />
            </button>
          )}
        </div>
        <div className="review-filters" role="group" aria-label={t('筛选镜头', 'Filter shots')}>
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
              {active
                ? index + 1 + ' / ' + visible.length + ' ' + shotUnit(visible.length)
                : t('匹配 ', 'Matched ') + visible.length + ' ' + shotUnit(visible.length)}
              {active && (
                <span className="review-sr">
                  {t('，', ', ')}
                  {active.name}
                </span>
              )}
            </span>
            {!!visible.length && (
              <kbd>{t('↑ ↓ 选择　↵ 定位　⇧ ↵ 编辑', '↑ ↓ Select　↵ Locate　⇧ ↵ Edit')}</kbd>
            )}
          </div>
        )}
      </div>
      <div id={resultsId}>
        {!visible.length && (
          <div className="review-empty">
            <SearchX />
            <strong>
              {!matched.length
                ? t('未找到匹配的镜头', 'No matching shots')
                : t('暂无「', 'No shots under “') + filters[filter] + t('」镜头', '”')}
            </strong>
            <button
              className="minor"
              onClick={() => {
                update(!matched.length ? '' : query, 'all')
                inputRef.current?.focus()
              }}
            >
              {!matched.length
                ? t('查看全部镜头', 'Show all shots')
                : t('清除状态筛选', 'Clear status filter')}
            </button>
          </div>
        )}
        {visible.map(
          (
            {
              id,
              data,
              name,
              plannedSeconds,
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
              ? (current.finalized ? t('定稿 ', 'Final ') : '') +
                takeLabel(current.label) +
                (count > 1 ? t(` · 共${count}版`, ` · ${count} takes`) : '')
              : count
                ? count + t(' 个历史版本', count === 1 ? ' previous take' : ' previous takes')
                : ''
            return (
              <section className="review-shot" key={id} data-node-id={id} data-active={active?.id === id}>
                {(!i || visible[i - 1].data.scene?.id !== scene?.id) && hasScenes && (
                  <h4>{scene?.name || t('未分场镜头', 'Unassigned')}</h4>
                )}
                <div className="review-line">
                  <button
                    className="review-cover"
                    title={video ? t('预览成片', 'Preview take') : t('定位镜头', 'Locate shot')}
                    aria-label={
                      (video ? t('预览成片', 'Preview take') : t('定位镜头', 'Locate shot')) + ' · ' + name
                    }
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
                      title={t('定位镜头 · ', 'Locate shot · ') + name}
                    >
                      <strong>{name}</strong>
                      <Crosshair />
                    </button>
                    <small>
                      {version && (
                        <button
                          className={'review-history' + (current ? ' done' : '')}
                          title={t('查看版本记录', 'View take history')}
                          onClick={() => open({ type: 'history', id })}
                        >
                          {version}
                        </button>
                      )}
                      {ready && <b>{t('可生成', 'Ready')}</b>}
                      {!version && issue && <b className="issue">{t('需修复', 'Issues')}</b>}
                      {!version && running && <b className="running">{statusLabel(task)}</b>}
                      <span>
                        {plannedSeconds} {t('秒', 's')}
                      </span>
                    </small>
                  </div>
                  <button
                    className="review-edit"
                    onClick={() => open({ type: 'shot', id })}
                    title={t('编辑镜头 · ', 'Edit shot · ') + name}
                  >
                    <PencilLine />
                    {t('编辑', 'Edit')}
                  </button>
                  <button
                    className="review-context"
                    title={t('查看生成上下文', 'Inspect inputs')}
                    aria-label={t('查看生成上下文 · ', 'Inspect inputs · ') + name}
                    onClick={() => open({ type: 'context', id })}
                  >
                    <Layers3 />
                  </button>
                </div>
                {take?.originalStatus === 'unknown' && (
                  <small className="review-baseline">{t('V0 原片未设参照', 'V0 has no baseline')}</small>
                )}
                {snippet && (
                  <div className="review-snippet">
                    <span>{snippet.label === '字幕' ? t('字幕', 'Caption') : snippet.label}</span>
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
                    {version ? statusLabel(task) + ' · ' : ''}
                    {queued ? t('查看队列', 'View queue') : t('查看生成进度', 'Check progress')}
                    <ChevronRight />
                  </button>
                )}
                {error && (
                  <button className="review-problem" onClick={() => open({ type: 'context', id })}>
                    <CircleAlert />
                    {statusLabel(error)}
                    <ChevronRight />
                  </button>
                )}
                {problem && problem !== error && (
                  <button
                    className="review-problem"
                    title={t('查看处理方式', 'How to resolve')}
                    onClick={() => open({ type: problemTarget, id })}
                  >
                    <CircleAlert />
                    {task && !running ? statusLabel(task) + ' · ' : ''}
                    {statusLabel(problem)}
                    <ChevronRight />
                  </button>
                )}
                {changed && (
                  <button className="review-change" onClick={() => open({ type: 'context', id })}>
                    {changeLabels(take?.changes)}
                    {t('已变化 · 核对输入', ' changed · Review inputs')}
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
