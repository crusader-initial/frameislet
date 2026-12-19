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
  '原片参照',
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
  字幕来源: 'Caption source',
  字幕打点: 'Timed captions',
  选版备注: 'Take note',
  原片参照: 'V0 baseline',
  镜头: 'Shot',
  镜头名称: 'Title',
  颜色标签: 'Color label',
  成片标签: 'Output label',
  用途: 'Role',
  分支来源: 'Branched from',
  图卡名称: 'Image card',
}
const fieldLabel = (label: string) => t(label, english[label] || statusLabel(label))
// Limit translation to generated metadata. Never rewrite user text or reference tokens.
function fieldValue(label: string, value: string) {
  if (language !== 'en') return value
  if (label === '用途') return value === '试验' ? 'Trial' : value === '停用' ? 'Muted' : 'Episode'
  if (label === '顺序')
    return value
      .replace(/^共同镜头中第 (\d+) 镜$/, 'Shot $1 among shared shots')
      .replace(/^第 (\d+) 镜$/, 'Shot $1')
  if (label === '定稿') return value === '已定稿' ? 'Final' : 'Draft'
  if (label === '原片参照') {
    const [source, changes] = value.split(' · ')
    const origin = source === '导入时' ? 'At import' : source === '手动确认' ? 'Confirmed' : 'Not set'
    return changes ? origin + ' · ' + changes.split('、').map(statusLabel).join(', ') : origin
  }
  if (label === '字幕来源')
    return value === '默认对白' ? 'From dialogue' : value === '留空跳过' ? 'Intentionally blank' : 'Custom'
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
    filter === '参数'
      ? ['时长', '画幅', '步数', '种子'].includes(f.label)
      : f.label === filter || (filter === '字幕' && f.label.startsWith('字幕')),
  )
}
function Field({ item }: { item: Row['fields'][number] }) {
  const { label, before, after } = item
  const diff = useMemo(
    () =>
      (label === '提示词' || label === '字幕' || label === '字幕打点') && before && after
        ? promptChanges(before, after)
        : undefined,
    [before, after, label],
  )
  return (
    <div className="snap-diff-field">
      <b>
        {fieldLabel(label)}
        {item.version && (
          <>
            <br />
            {fieldValue('选版', item.version)}
          </>
        )}
      </b>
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
export function Details({ item, initial }: { item: Row; initial: boolean }) {
  const [expanded, expand] = useState(initial)
  const labels = [...new Set(item.fields.map((f) => (f.label.startsWith('字幕') ? '字幕' : f.label)))]
  return (
    <article className="snap-diff-row">
      <button onClick={() => expand(!expanded)} aria-expanded={expanded}>
        <ChevronRight />
        <span className="snap-diff-position">
          {item.image ? t('图卡', 'Image') : item.kind === '移除' ? 'A' : 'B'} · {item.position}
        </span>
        <strong title={item.title}>{item.title}</strong>
        <small data-kind={item.kind}>
          {item.kind === '修改'
            ? labels.map((label, i) => (
                <span key={label}>
                  {fieldLabel(label)}
                  {i < labels.length - 1 ? t('、', ', ') : ''}
                </span>
              ))
            : fieldLabel(item.kind)}
        </small>
      </button>
      {expanded && item.fields.map((f, i) => <Field key={f.label + i} item={f} />)}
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
  const images = report?.images || []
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
          {images.length > 0 && (
            <section key={before + ':' + after}>
              <h4>
                {t(
                  '独立图像卡 · ' + images.length + ' 张有变化',
                  'Standalone image cards · ' + images.length + ' changed',
                )}
              </h4>
              {images.map((item, i) => (
                <Details key={item.id} item={item} initial={!rows.length && i === 0} />
              ))}
            </section>
          )}
          {rows.length === 0 ? (
            images.length ? null : (
              <p className="studio-empty">
                <Check />
                {t('镜头内容、选版、各版备注与裁切及顺序一致', 'Shots, takes, notes, trims and order match')}
              </p>
            )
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
              '按 B 的时间线排列，已移除的镜头列在末尾。对比包含上游文本、各版收藏与备注、裁切和字幕。使用同一文件的版本共用裁切。画布排版除外。',
              'Shots follow timeline B, with removed shots last. Includes connected text, favorites, notes, trims and captions. Takes of the same file share a trim. Layout is excluded.',
            )}
          </p>
        </>
      )}
    </section>
  )
}
