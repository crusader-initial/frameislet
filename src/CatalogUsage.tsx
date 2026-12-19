import { useContext, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, History, LoaderCircle, Lock, RefreshCw, Replace } from 'lucide-react'
import { api, shortName, type CatalogEntry } from './model'
import { Button, Studio, Thumb } from './Nodes'
import { t, statusLabel } from './language'
import './catalog-usage.css'

type Props = {
  entry: CatalogEntry
  source: string
  revision: number
  load: (id: string, notice?: string) => Promise<void>
  back: () => void
}
type Shot = {
  id: string
  code: string
  title: string
  scene?: string
  usage?: 'trial' | 'off'
  labels: string[]
  fixedImage: boolean
  reason?: string
}
type Project = { id: string; name: string; revision: number; token: string; shots: Shot[] }
type Plan = {
  projects: Project[]
  sameFile: number[]
  history: { id: string; name: string; created: number; from: number; to: number; codes: string[] }[]
}
type Result = { projects: string[]; shots: number; backups: string[] }
const key = (p: Project, s: Shot) => p.id + ':' + s.id
const message = (e: unknown) =>
  e instanceof Error ? e.message : t('无法读取引用，请重试。', 'Unable to read usage. Try again.')
function reason(code?: string) {
  if (code === 'final') return t('已定稿', 'Final')
  if (code === 'pending') return t('图像任务进行中', 'Image job pending')
  if (code === 'upstream') return t('跟随上游成片', 'Linked to upstream take')
  return code ? statusLabel(code) : ''
}
export default function CatalogUsage({ entry, source, revision, load, back }: Props) {
  const { graph, assets, flush, busy } = useContext(Studio)
  const files = new Map(assets.map((a) => [a.id, a]))
  const options = [entry, ...(entry.history || [])].flatMap((v) =>
    v.items.map((m, i) => {
      const asset = files.get(m.id)
      return {
        key: v.revision + ':' + m.id,
        asset,
        choice: { assetId: m.id, revision: v.revision },
        label:
          'V' +
          v.revision +
          ' · ' +
          (v.versionName || v.name) +
          ' · ' +
          (m.label || (asset ? shortName(asset) : '#' + (i + 1))),
      }
    }),
  )
  const [original, setOriginal] = useState(revision + ':' + source)
  const [target, setTarget] = useState('')
  const from = options.find((o) => o.key === original)!
  const choices = options.filter(
    (o) => o.asset && o.asset.kind === from.asset?.kind && o.asset.id !== from.asset?.id,
  )
  const to = choices.find((o) => o.key === target)
  const [plan, preview] = useState<Plan>()
  const [error, report] = useState('')
  const [search, query] = useState('')
  const [picked, pick] = useState<string[]>([])
  const [review, confirm] = useState(false)
  const [loading, wait] = useState(true)
  const [saving, setSaving] = useState(false)
  const [success, finish] = useState('')
  const [attempt, retry] = useState(0)
  const lock = useRef(false)
  const body = { entryId: entry.id, revision: entry.revision, from: from.choice, to: to?.choice }
  const selected = (plan?.projects || [])
    .map((p) => ({ ...p, shots: p.shots.filter((s) => picked.includes(key(p, s))) }))
    .filter((p) => p.shots.length)
  const q = search.trim().toLowerCase()
  const visible = (review ? selected : plan?.projects || [])
    .map((p) => ({
      ...p,
      shots: p.shots.filter(
        (s) => review || [p.name, s.code, s.title, s.scene].join(' ').toLowerCase().includes(q),
      ),
    }))
    .filter((p) => p.shots.length)
  function leave() {
    if (lock.current) return
    if (review) confirm(false)
    else back()
  }
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
      e.preventDefault()
      e.stopPropagation()
      leave()
    }
    window.addEventListener('keydown', esc, true)
    return () => window.removeEventListener('keydown', esc, true)
  }, [review, back])
  useEffect(() => {
    let canceled = false
    wait(true)
    report('')
    preview(undefined)
    pick([])
    confirm(false)
    void flush()
      .then(async (revision) => {
        if (canceled) return
        const next = await api<Plan>('catalog/usage', body)
        if (canceled) return
        const here = next.projects.find((p) => p.id === graph.id)
        if (here && here.revision !== revision)
          throw Error(
            t(
              '当前画布已在另一窗口更改，请刷新后再试。',
              'This canvas changed in another window. Reload before editing.',
            ),
          )
        // Separate same-named copies even when both have a K01. Show the
        // open canvas first while keeping the project token unchanged.
        const names = new Set<string>(),
          duplicates = new Set<string>()
        for (const project of next.projects) {
          if (names.has(project.name)) duplicates.add(project.name)
          names.add(project.name)
        }
        const projects = next.projects
          .map((p) => (duplicates.has(p.name) ? { ...p, name: p.name + ' · ' + p.id.slice(-8) } : p))
          .sort((a, b) => Number(b.id === graph.id) - Number(a.id === graph.id))
        preview({ ...next, projects })
      })
      .catch((e) => {
        if (!canceled) report(message(e))
      })
      .finally(() => {
        if (!canceled) wait(false)
      })
    return () => {
      canceled = true
    }
  }, [original, target, attempt])
  async function apply() {
    if (!review || !to || !selected.length || busy || lock.current) return
    lock.current = true
    setSaving(true)
    report('')
    let saved = false
    try {
      const revision = await flush()
      const here = selected.find((p) => p.id === graph.id)
      if (here && revision !== here.revision)
        throw Error(t('画布已变化，请重新预览。', 'The canvas changed. Preview again.'))
      const result = await api<Result>('catalog/replace', {
        ...body,
        projects: selected.map((p) => ({
          id: p.id,
          revision: p.revision,
          token: p.token,
          shots: p.shots.map((s) => s.id),
        })),
      })
      saved = true
      const note = t(
        '已更新 ' + result.projects.length + ' 个画布的 ' + result.shots + ' 镜，替换前快照已保存。',
        'Updated ' +
          result.shots +
          ' shots in ' +
          result.projects.length +
          ' canvases. Restore points saved.',
      )
      confirm(false)
      pick([])
      preview(undefined)
      if (here) {
        // An edit completed during the request must never be discarded by reload.
        if ((await flush()) !== revision) throw Error(t('本页有新编辑', 'New edits on this page'))
        await load(graph.id, note)
      } else {
        finish(note)
        retry((n) => n + 1)
      }
    } catch (e) {
      confirm(false)
      pick([])
      preview(undefined)
      report(
        saved
          ? t(
              '替换已完成。请保留未保存内容，再刷新画布。',
              'Updates saved. Preserve outstanding edits before reloading.',
            )
          : message(e),
      )
    } finally {
      lock.current = false
      setSaving(false)
    }
  }
  const selector = (dest: boolean) => {
    const value = dest ? to : from
    return (
      <label>
        <div>{value ? <Thumb asset={value.asset} /> : <Replace />}</div>
        <span>
          {dest ? t('替换为', 'Replace with') : t('原版本与素材', 'Source version and file')}
          <select
            aria-label={dest ? t('替换为', 'Replace with') : t('原版本与素材', 'Source version and file')}
            disabled={saving || review || (dest && !choices.length)}
            value={dest ? target : original}
            onChange={(e) => {
              finish('')
              query('')
              setTarget(dest ? e.target.value : '')
              if (!dest) setOriginal(e.target.value)
            }}
          >
            {dest && (
              <option value="">
                {choices.length
                  ? t('选择同类素材', 'Choose a matching file')
                  : t('暂无其他同类素材', 'No alternatives')}
              </option>
            )}
            {(dest ? choices : options).map((o) => (
              <option key={o.key} value={o.key} disabled={!o.asset}>
                {o.label}
              </option>
            ))}
          </select>
        </span>
      </label>
    )
  }
  const total = plan?.projects.reduce((n, p) => n + p.shots.length, 0) || 0
  return (
    <div className="shade">
      <section
        className="dialog catalog cat-usage"
        role="dialog"
        aria-modal="true"
        aria-label={t('跨集引用', 'Across projects')}
      >
        <header>
          <div className="row">
            <Button title={t('返回', 'Back')} onClick={leave} disabled={saving}>
              <ArrowLeft />
            </Button>
            <strong>
              {review ? t('确认跨集替换', 'Review replacements') : t('跨集引用', 'Across projects')} ·{' '}
              {entry.name}
            </strong>
          </div>
          {!review && (
            <Button
              title={t('重新预览', 'Refresh preview')}
              disabled={loading || saving}
              onClick={() => retry((v) => v + 1)}
            >
              <RefreshCw />
            </Button>
          )}
        </header>
        <div className="cat-body" key={review ? 'review' : 'browse'}>
          <div className="usage-selectors">
            {selector(false)}
            <ArrowRight />
            {selector(true)}
          </div>
          {!review && (
            <p>
              {t(
                '按文件匹配本机所有画布。定稿和跟随上游成片的引用只读。选择目标版本后，可逐镜勾选。',
                'Matched by file on all local canvases. Final shots and linked upstream clips are read-only. Choose a replacement before selecting shots.',
              )}
            </p>
          )}
          {success && (
            <p className="usage-success" role="status">
              {success}
            </p>
          )}
          {loading && (
            <p role="status">
              <LoaderCircle className="spin" />
              {t('正在核对引用…', 'Checking references…')}
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {plan && (
            <>
              {plan.sameFile.length > 1 && (
                <p className="usage-common">
                  {t(
                    '以下版本共用此文件，无法仅凭文件区分出处。',
                    'The same file appears in these versions. Its original version cannot be inferred.',
                  )}{' '}
                  {plan.sameFile.map((n) => 'V' + n).join(' / ')}
                </p>
              )}
              {!review && (
                <div className="cat-tools">
                  <strong>
                    {plan.projects.length} {t('个画布', 'canvases')} · {total} {t('镜', 'shots')}
                  </strong>
                  <input
                    type="search"
                    value={search}
                    placeholder={t('筛选画布、场次、镜号', 'Find project, scene or shot')}
                    aria-label={t('筛选引用', 'Filter references')}
                    onChange={(e) => query(e.target.value)}
                  />
                </div>
              )}
              {review && (
                <div className="usage-warning">
                  {t(
                    '仅改下列镜头的参考，保留素材卡、原编号、提示词、成片及生成历史。跟随图卡的引用会改为固定文件。每个受影响画布先保存「资产替换前」快照。不会发起生成。',
                    'Only the listed references change. Original cards, slot numbers, prompts, clips and history stay intact. Linked images become fixed files. A snapshot is saved per affected canvas. No render requests are sent.',
                  )}
                </div>
              )}
              {!visible.length && (
                <p>
                  {q
                    ? t('没有匹配的镜头。', 'No matching shots.')
                    : t('没有镜头引用此文件。', 'No shots reference this file.')}
                </p>
              )}
              {visible.map((p) => (
                <section className="usage-project" key={p.id}>
                  <strong>
                    {p.name} {p.id === graph.id && <small>{t('当前', 'Current')}</small>}
                  </strong>
                  {p.shots.map((s) => {
                    const code = key(p, s),
                      blocked = reason(s.reason)
                    return (
                      <label key={s.id} data-locked={!!blocked}>
                        {!review &&
                          (blocked ? (
                            <Lock />
                          ) : (
                            <input
                              type="checkbox"
                              checked={picked.includes(code)}
                              aria-label={p.name + ' · ' + s.code}
                              disabled={!to || saving}
                              onChange={() =>
                                pick((prev) =>
                                  prev.includes(code) ? prev.filter((v) => v !== code) : [...prev, code],
                                )
                              }
                            />
                          ))}
                        <span>
                          <b>{s.code}</b> {s.title}
                          <small>
                            {[
                              s.scene,
                              s.labels.join(' / '),
                              s.usage === 'trial'
                                ? t('试验', 'Trial')
                                : s.usage === 'off'
                                  ? t('停用', 'Muted')
                                  : '',
                              s.fixedImage ? t('图像生成卡', 'Generated image') : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </small>
                        </span>
                        {blocked && <small>{blocked}</small>}
                      </label>
                    )
                  })}
                </section>
              ))}
              {!review && plan.history.length > 0 && (
                <details className="usage-history">
                  <summary>
                    <History />
                    {t('替换前快照', 'Restore points')} · {plan.history.length}
                  </summary>
                  {plan.history.map((h) => (
                    <p key={h.id}>
                      {h.name} · V{h.from} → V{h.to} · {h.codes.join('、')} ·{' '}
                      {new Date(h.created).toLocaleString()}
                    </p>
                  ))}
                </details>
              )}
            </>
          )}
        </div>
        <footer>
          <small>
            {busy
              ? t('等待生成任务结束', 'Wait for renders')
              : t(
                  '已选 ' + selected.length + ' 个画布 · ' + picked.length + ' 镜',
                  picked.length + ' shots · ' + selected.length + ' canvases',
                )}
          </small>
          {review && (
            <button className="minor" disabled={saving} onClick={() => confirm(false)}>
              {t('调整', 'Adjust')}
            </button>
          )}
          <button
            className="primary"
            disabled={!to || !picked.length || loading || saving || !!busy}
            onClick={() => (review ? void apply() : confirm(true))}
          >
            {saving ? <LoaderCircle className="spin" /> : review ? <Check /> : <Replace />}
            {review
              ? t('确认替换 ' + picked.length + ' 镜', 'Replace ' + picked.length + ' shots')
              : t('检查替换范围', 'Review changes')}
          </button>
        </footer>
      </section>
    </div>
  )
}
