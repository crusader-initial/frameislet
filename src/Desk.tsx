import { workspaceKey } from './team'
import { useContext, useEffect, useRef } from 'react'
import { ChevronRight, Film, Check, RotateCcw, ListVideo, Play, Radio, LockKeyhole } from 'lucide-react'
import { Studio, Thumb } from './Nodes'
import { t, statusLabel } from './language'
import { describeRun, isPending } from '../shared/generation.mjs'
import { finalizeVersion } from '../shared/graph.mjs'
import { clock } from './Scenes'
import type { timeline } from '../shared/timeline.mjs'
import type { Overlay } from './model'
import './desk.css'

type Shot = ReturnType<typeof timeline>['shots'][number]
type Filter = NonNullable<Overlay['desk']>
type View = {
  id: string
  review: NonNullable<ReturnType<typeof useDesk>>
  go: (id: string, filter?: Filter, whole?: boolean) => void
}
export const deskKey = (project: string) => workspaceKey('frameislet-review-' + project)

export function useDesk(shots: Shot[], filter?: Filter, scoped = false) {
  const { takes, runs, attempt, offline } = useContext(Studio)
  if (!filter) return
  const list = shots.map((s) => {
    const take = takes.get(s.id),
      final = !!take?.current?.finalized,
      changed = !!take?.changes.length
    const job = attempt?.nodeId === s.id ? attempt : runs.find((r) => r.nodeId === s.id)
    const running = isPending(job)
    const issue = job && !running && job.status !== 'completed'
    const pending = !!s.video && !final
    const unknown = take?.originalStatus === 'unknown'
    const matches = { all: true, pending, changed, gap: !s.video, final, issue: !!issue, unknown }
    const label =
      job && (running || issue)
        ? statusLabel(describeRun(job, offline).label)
        : changed
          ? t('输入已改', 'Changed')
          : final
            ? t('已定稿', 'Final')
            : pending
              ? t('待定稿', 'In review')
              : t('缺片', 'No take')
    return {
      ...s,
      final,
      pending,
      unknown,
      changed,
      running,
      issue,
      matches,
      label,
      version: take?.current?.label.split(' ')[0],
    }
  })
  return { list, filter, scoped, visible: list.filter((s) => s.matches[filter]) }
}

function useReveal(id: string, filter: Filter, index: number) {
  const current = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const button = current.current
    if (!button?.parentElement) return
    const reveal = () => button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(button.parentElement)
    return () => observer.disconnect()
  }, [filter, id, index])
  return current
}

export function DeskList({ id, review, go }: View) {
  const { list, visible, filter } = review
  const current = useReveal(
    id,
    filter,
    visible.findIndex((s) => s.id === id),
  )
  const fields = [
    ['all', review.scoped ? t('所选镜头', 'Selected shots') : t('全部镜头', 'All shots'), list.length],
    ['pending', t('待定稿', 'In review'), list.filter((x) => x.pending).length],
    ['changed', t('输入已改', 'Changed'), list.filter((x) => x.changed).length],
    ['gap', t('缺片', 'No take'), list.filter((x) => !x.video).length],
    ['final', t('已定稿', 'Final'), list.filter((x) => x.final).length],
    ['issue', t('待核对', 'Check jobs'), list.filter((x) => x.issue).length],
    ['unknown', t('原片未设参照', 'Untracked originals'), list.filter((x) => x.unknown).length],
  ] as const
  function select(value: Filter) {
    const matches = list.filter((s) => s.matches[value])
    go(matches.some((s) => s.id === id) ? id : (matches[0]?.id ?? id), value)
  }
  return (
    <aside className="desk-list" aria-label={t('整集镜头', 'Episode shots')}>
      <header>
        <b>{review.scoped ? t('选段审片', 'Selection') : t('整集审片', 'Review desk')}</b>
        <span>
          {fields[4][2]} / {list.length} {t('定稿', 'final')}
        </span>
      </header>
      <select
        aria-label={t('审片筛选', 'Filter shots')}
        value={filter}
        onChange={(e) =>
          e.target.value === 'episode' ? go(id, 'all', true) : select(e.target.value as Filter)
        }
      >
        {review.scoped && (
          <option value="episode">{t('退出筛选范围 · 查看整集', 'Clear selection · Full episode')}</option>
        )}
        {fields.map(([key, label, n]) => (
          <option key={key} value={key}>
            {label} · {n}
          </option>
        ))}
      </select>
      <div>
        {visible.map((s) => (
          <button
            key={s.id}
            ref={s.id === id ? current : null}
            aria-pressed={s.id === id}
            onClick={() => go(s.id)}
          >
            <i>{s.video || s.image ? <Thumb asset={s.video || s.image} /> : <Film />}</i>
            <span>
              <b>{s.title}</b>
              <small
                data-tone={
                  s.issue ? 'warn' : s.running ? 'running' : s.changed ? 'changed' : s.final ? 'ok' : ''
                }
              >
                {s.final && <Check />}
                {s.version && s.version + ' · '}
                {s.label}
              </small>
            </span>
          </button>
        ))}
      </div>
    </aside>
  )
}
export function DeskEmpty({ id, review, go }: View) {
  const { visible, list } = review
  const current = list.findIndex((s) => s.id === id)
  const next = list.slice(current + 1).find((s) => s.matches[review.filter]) ?? visible[0]
  return (
    <div className="desk-empty">
      <p role="status">
        {next
          ? t('当前镜头已不符合筛选条件', 'This shot no longer matches your filter.')
          : t('没有匹配的镜头', 'No matching shots')}
      </p>
      {next && (
        <button className="primary" onClick={() => go(next.id)}>
          {t('查看下一镜', 'Next match')}
        </button>
      )}
      <button className="minor" onClick={() => go(id, 'all')}>
        {review.scoped ? t('查看所选镜头', 'Show selection') : t('查看全部', 'Show all')}
      </button>
    </div>
  )
}

export function DeskRail({ id, review, go, preview }: View & { preview: boolean }) {
  const { open, edit, generate, takes, notice, offline, busy, flush } = useContext(Studio)
  const { list, visible, filter } = review
  const index = visible.findIndex((x) => x.id === id)
  const active = useReveal(id, filter, index)
  const rail = useRef<HTMLElement>(null)
  const next = visible[index + 1] ?? (filter !== 'all' && index > 0 ? visible[0] : undefined)
  const take = takes.get(id)
  const other = notice && notice.nodeId !== id && list.find((s) => s.id === notice.nodeId)
  const decision = async () => {
    if (index < 0 || !take?.current || preview || take.current.finalized) return
    // Approving removes the active button from the pending list before
    // flush resolves. Follow the next shot only in this same view.
    const source = rail.current
    edit(take.resultId, finalizeVersion(take.current.id))
    try {
      await flush()
    } catch {
      return
    }
    if (next && source?.isConnected && source.parentElement?.getClientRects().length) go(next.id)
  }
  return (
    <footer className="desk-rail" key={filter} ref={rail} hidden={index < 0} inert={index < 0}>
      <div className="desk-actions">
        <button className="tm-private" onClick={() => open({ type: 'timeline', id })}>
          <ListVideo />
          {t('时间线', 'Timeline')}
        </button>
        {other && notice && (
          <button
            className="desk-task"
            onClick={() => go(other.id, other.matches[filter] ? filter : 'all')}
            title={other.title}
          >
            <Radio />
            {other.title} · {statusLabel(describeRun(notice, offline).label)}
          </button>
        )}
        <span className="spacer" />
        {next && (
          <button
            className="minor tm-private"
            disabled={!!busy}
            onClick={() => generate(id, undefined, undefined, next.id)}
          >
            <RotateCcw />
            {t('生成并下一镜', 'Render & next')}
          </button>
        )}
        {take?.current?.finalized ? (
          <button className="primary" disabled={!next} onClick={() => next && go(next.id)}>
            <LockKeyhole />
            {next ? t('下一镜', 'Next shot') : t('已定稿', 'Final')}
          </button>
        ) : (
          <button
            className="primary"
            disabled={index < 0 || !take?.current || preview}
            onClick={() => void decision()}
          >
            <Check />
            {next ? t('定稿并下一镜', 'Approve & next') : t('设为定稿', 'Approve')}
          </button>
        )}
      </div>
      <div className="desk-strip" aria-label={t('审片顺序', 'Review order')}>
        {visible.map((s) => (
          <button
            key={s.id}
            ref={s.id === id ? active : null}
            aria-pressed={s.id === id}
            title={s.title}
            style={{ width: Math.min(214, Math.max(105, s.duration * 13)) }}
            onClick={() => go(s.id)}
          >
            <small>
              {clock(Math.floor(Math.round(s.start * 10) / 10))}.{Math.round(s.start * 10) % 10}
              {s.final ? <Check /> : s.video ? <Play /> : <ChevronRight />} {+s.duration.toFixed(1)}s
            </small>
            <b>{s.title}</b>
          </button>
        ))}
      </div>
    </footer>
  )
}
