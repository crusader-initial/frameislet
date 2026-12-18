import { t, language, statusLabel, shotUnit } from './language'
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowLeftRight, Check, ChevronRight, LoaderCircle } from 'lucide-react'
import type { snapshotDiff } from '../shared/snapshotDiff.mjs'
import { promptChanges } from '../shared/compare.mjs'
import { api } from './model'
import { Button } from './Nodes'
import './snapshot-diff.css'

type Report = ReturnType<typeof snapshotDiff>
type Row = Report['rows'][number]
type Entry = { id: string; name: string; created: number }
const filters = [
  '全部',
  '新增',
  '移除',
  '修改',
  '提示词',
  '参考',
  '参数',
  '选版',
  '顺序',
  '定稿',
  '裁切',
  '字幕',
  '选版备注',
] as const
type Filter = (typeof filters)[number]

const english: Record<string, string> = {
  全部: 'All',
  新增: 'Added',
  移除: 'Removed',
  修改: 'Edited',
  参考: 'References',
  参数: 'Settings',
  选版: 'Take',
  顺序: 'Order',
  定稿: 'Final',
  裁切: 'Trim',
  字幕: 'Captions',
  选版备注: 'Take note',
  镜头: 'Shot',
  镜头名称: 'Title',
}
const fieldLabel = (label: string) => t(label, english[label] || statusLabel(label))
// Limit translation to generated metadata. Never rewrite user text or reference tokens.
function fieldValue(label: string, value: string) {
  if (language !== 'en') return value
  if (label === '顺序')
    return value
      .replace(/^共同镜头中第 (\d+) 镜$/, 'Shot $1 among shared shots')
      .replace(/^第 (\d+) 镜$/, 'Shot $1')
  if (label === '定稿') return value === '已定稿' ? 'Final' : 'Draft'
  if (['时长', '裁切', '选版', '镜头'].includes(label))
    return value
      .replace('V0 原版', 'V0 Original')
      .replace('无成片', 'No take')
      .replace('版本不可用', 'Unavailable')
      .replace('无文件', 'Missing file')
      .replace('原长', 'Full length')
      .replace(' 秒', ' s')
      .replace(' 步', ' steps')
      .replace('种子 ', 'Seed ')
  return value
}
function matches(row: Row, filter: Filter) {
  if (filter === '全部' || row.kind === filter) return true
  if (row.kind !== '修改') return false
  return row.fields.some((f) =>
    filter === '参数' ? ['时长', '画幅', '步数', '种子'].includes(f.label) : f.label === filter,
  )
}
function Field({ item }: { item: Row['fields'][number] }) {
  const { label, before, after } = item
  const diff = useMemo(
    () =>
      (label === '提示词' || label === '字幕') && before && after ? promptChanges(before, after) : undefined,
    [before, after, label],
  )
  return (
    <div className="snap-diff-field">
      <b>{fieldLabel(label)}</b>
      {[before, after].map((value, i) => (
        <div key={i} className="snap-diff-value">
          <small>{i ? 'B' : 'A'}</small>
          <span>
            {diff
              ? diff[i].map((part, j) => (part.changed ? <mark key={j}>{part.text}</mark> : part.text))
              : fieldValue(label, value) || '—'}
          </span>
        </div>
      ))}
    </div>
  )
}
function Details({ item, initial }: { item: Row; initial: boolean }) {
  const [expanded, expand] = useState(initial)
  return (
    <article className="snap-diff-row">
      <button onClick={() => expand(!expanded)} aria-expanded={expanded}>
        <ChevronRight />
        <span className="snap-diff-position">
          {item.kind === '移除' ? 'A' : 'B'} · {item.position}
        </span>
        <strong title={item.title}>{item.title}</strong>
        <small data-kind={item.kind}>
          {item.kind === '修改'
            ? item.fields.map((f, i) => (
                <span key={f.label}>
                  {fieldLabel(f.label)}
                  {i < item.fields.length - 1 ? t('、', ', ') : ''}
                </span>
              ))
            : fieldLabel(item.kind)}
        </small>
      </button>
      {expanded && item.fields.map((f) => <Field key={f.label} item={f} />)}
    </article>
  )
}
export function SnapshotDiff({
  project,
  history,
  back,
}: {
  project: string
  history: Entry[]
  back: () => void
}) {
  const [before, setBefore] = useState(history[1].id)
  const [after, setAfter] = useState(history[0].id)
  const [report, setReport] = useState<Report>()
  const [failure, setError] = useState('')
  const [filter, choose] = useState<Filter>('全部')
  const [reload, refresh] = useState(0)
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      back()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [back])
  useEffect(() => {
    let active = true
    setReport(undefined)
    setError('')
    choose('全部')
    const params = new URLSearchParams({ project, before, after })
    void api<Report>('snapshots/compare?' + params)
      .then((result) => {
        if (active) setReport(result)
      })
      .catch((err) => {
        if (active)
          setError(
            err instanceof Error ? err.message : t('对比失败，请重试', 'Comparison failed. Try again.'),
          )
      })
    return () => {
      active = false
    }
  }, [project, before, after, reload])
  const rows = report?.rows || []
  const visible = rows.filter((r) => matches(r, filter))
  function picker(label: string, value: string, set: (s: string) => void, peer: string) {
    return (
      <label>
        {label}
        <select value={value} aria-label={label} onChange={(e) => set(e.target.value)}>
          {history.map((r) => (
            <option key={r.id} disabled={r.id === peer} value={r.id}>
              {r.name} · {new Date(r.created).toLocaleString(t('zh-CN', 'en-GB'), { hour12: false })}
            </option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <section className="snap-diff" aria-label={t('快照对比', 'Snapshot comparison')}>
      <div className="snap-diff-head">
        <button className="minor" onClick={back}>
          <ArrowLeft />
          {t('返回快照', 'Back to snapshots')}
        </button>
        <span>{t('只读对比，不会更改当前画布', 'Read-only. The current canvas stays unchanged.')}</span>
      </div>
      <div className="snap-pickers">
        {picker(t('A · 基准快照', 'A · Baseline'), before, setBefore, after)}
        <Button
          title={t('交换两份快照', 'Swap snapshots')}
          onClick={() => {
            setBefore(after)
            setAfter(before)
          }}
        >
          <ArrowLeftRight />
        </Button>
        {picker(t('B · 对比快照', 'B · Comparison'), after, setAfter, before)}
      </div>
      {failure ? (
        <p role="alert" className="studio-error">
          {failure}{' '}
          <button className="minor" onClick={() => refresh(reload + 1)}>
            {t('重试', 'Retry')}
          </button>
        </p>
      ) : !report ? (
        <p className="studio-empty" role="status">
          <LoaderCircle className="spin" />
          {t('正在比对镜头…', 'Comparing shots…')}
        </p>
      ) : (
        <>
          <div className="snap-diff-info" role="status">
            <strong>
              {rows.length} {t('镜有变化', shotUnit(rows.length) + ' changed')}
            </strong>
            <span>
              {t(
                `A 共 ${report.before} 镜 · B 共 ${report.after} 镜 · ${report.unchanged} 镜不变`,
                `A · ${report.before} ${shotUnit(report.before)} · B · ${report.after} ${shotUnit(report.after)} · ${report.unchanged} unchanged`,
              )}
            </span>
          </div>
          {rows.length === 0 ? (
            <p className="studio-empty">
              <Check />
              {t('镜头内容、选版和顺序一致', 'Shots, selected takes and order match')}
            </p>
          ) : (
            <>
              <div
                className="snap-diff-filters"
                role="group"
                aria-label={t('筛选快照变化', 'Filter snapshot changes')}
              >
                {filters.map((f) => {
                  const count = rows.filter((r) => matches(r, f)).length
                  return (
                    count > 0 && (
                      <button aria-pressed={f === filter} key={f} onClick={() => choose(f)}>
                        {fieldLabel(f)} {count}
                      </button>
                    )
                  )
                })}
              </div>
              <div key={before + after + filter}>
                {visible.map((item, i) => (
                  <Details key={item.id} item={item} initial={i === 0} />
                ))}
              </div>
            </>
          )}
          <p className="snap-diff-note">
            {t(
              '按 B 的时间线排列，已移除的镜头列在末尾。提示词包含上游文本。仅比较镜头与所选版本，不比较画布排版。',
              'Shots follow timeline B, with removed shots last. Prompts include connected text. The comparison covers shots and selected takes only, excluding canvas layout.',
            )}
          </p>
        </>
      )}
    </section>
  )
}
