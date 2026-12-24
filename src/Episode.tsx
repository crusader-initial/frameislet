import { useContext, useMemo, useState } from 'react'
import { Table2, CheckCircle2, Clapperboard, Film, ListVideo, MessageSquareText, Play, X } from 'lucide-react'
import { Studio, Thumb, Button } from './Nodes'
import { t } from './language'
import { episode, promote, setUse } from '../shared/episode.mjs'
import { deskKey } from './Desk'
import ReworkList from './ReworkList'
import './episode.css'
type Scope = 'main' | 'done' | 'pending' | 'final' | 'missing' | 'issues' | 'extra'
export default function Episode({ close, focus }: { close: () => void; focus?: string }) {
  const { graph, assets, takes, runs, patchGraph, open, busy } = useContext(Studio)
  const stats = useMemo(() => episode(graph, assets, runs, takes), [graph, assets, runs, takes])
  const [scope, filter] = useState<Scope>(() =>
    focus && stats.extra.some((s) => s.id === focus) ? 'extra' : 'main',
  )
  const [tab, pick] = useState<'list' | 'notes'>('list')
  const [swap, setSwap] = useState<{ id: string; target: string }>()
  const [q, search] = useState('')
  const labels: Record<Scope, string> = {
    main: t('正片镜头', 'Episode'),
    done: t('已有成片', 'Rendered'),
    pending: t('待定稿', 'In review'),
    final: t('已定稿', 'Approved'),
    missing: t('缺片', 'Missing'),
    issues: t('任务异常', 'Job issues'),
    extra: t('试验与停用', 'Outside cut'),
  }
  const rows = stats[scope].filter((s) =>
    [s.title, s.scene, s.shot?.line].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  )
  const issues = stats.issues.length
  const last = (() => {
    try {
      return localStorage.getItem(deskKey(graph.id))
    } catch {
      return null
    }
  })()
  const next = stats.main.find((s) => s.id === last) ?? stats.pending[0] ?? stats.missing[0] ?? stats.main[0]
  const gaps = stats.missing.filter((s) => !s.busy && !s.issue)
  const percent = stats.main.length ? stats.final.length / stats.main.length : 0
  const duration = Math.round(stats.seconds * 10) / 10
  return (
    <div className="shade" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <section
        className="dialog episode"
        role="dialog"
        aria-modal="true"
        aria-label={t('制作进度', 'Production')}
      >
        <header>
          <strong>{t('制作进度', 'Production')}</strong>
          <nav>
            <button aria-pressed={tab === 'list'} onClick={() => pick('list')}>
              <Film />
              {t('镜头清单', 'Shots')}
            </button>
            <button aria-pressed={tab === 'notes'} onClick={() => pick('notes')}>
              <MessageSquareText />
              {t('返工清单', 'Revisions')}
            </button>
            <button className="sb-open" onClick={() => open({ type: 'storyboard' })}>
              <Table2 />
              {t('分镜表', 'Storyboard')}
            </button>
          </nav>
          <Button title={t('关闭', 'Close')} onClick={close}>
            <X />
          </Button>
        </header>
        {tab === 'notes' ? (
          <div className="panel-body">
            <ReworkList />
          </div>
        ) : (
          <div className="panel-body">
            <div className="ep-name">
              <b>{graph.name}</b>
              <small>
                {t('成片', 'Rendered')} {Math.floor(duration / 60)}:
                {(duration % 60).toFixed(1).padStart(4, '0')} · {t('定稿', 'Approved')}{' '}
                {Math.round(percent * 100)}%
              </small>
            </div>
            <div className="ep-meter" aria-hidden>
              <i style={{ width: (100 * stats.done.length) / Math.max(stats.main.length, 1) + '%' }} />
              <b style={{ width: 100 * percent + '%' }} />
            </div>
            <div className="ep-counts">
              {(Object.keys(labels) as Scope[]).map((k) => (
                <button
                  key={k}
                  aria-pressed={scope === k}
                  onClick={() => {
                    search('')
                    filter(k)
                    setSwap(undefined)
                  }}
                >
                  <b>{stats[k].length}</b>
                  {labels[k]}
                </button>
              ))}
            </div>
            <div className="ep-acts">
              <button
                className="primary"
                disabled={!next}
                onClick={() => open({ type: 'shot', desk: 'all', id: next.id })}
              >
                <Play />
                {t('继续审片', 'Resume')}
              </button>
              <button
                className="minor tm-private"
                disabled={!gaps.length || !!busy}
                onClick={() => open({ type: 'queue', ids: gaps.map((s) => s.id) })}
              >
                <Clapperboard />
                {t('预检待补镜头', 'Check missing')} · {gaps.length}
              </button>
              {!!issues && (
                <button
                  className="minor"
                  onClick={() => {
                    filter('issues')
                    search('')
                  }}
                >
                  {t('处理异常', 'Check issues')} · {issues}
                </button>
              )}
              <button className="minor tm-private" onClick={() => open({ type: 'timeline' })}>
                <ListVideo />
                {t('时间线', 'Timeline')}
              </button>
            </div>
            <div className="ep-search">
              <input
                type="search"
                placeholder={t('搜索镜头、场次或对白', 'Search shots, scenes or dialogue')}
                aria-label={t('搜索进度', 'Search shots')}
                value={q}
                onChange={(e) => search(e.target.value)}
              />
              <button
                className="minor"
                disabled={!rows.length}
                onClick={() =>
                  open({ type: 'shot', id: rows[0]?.id, desk: 'all', ids: rows.map((s) => s.id) })
                }
              >
                {t('审片', 'Review')} · {rows.length}
              </button>
            </div>
            {!rows.length && <p>{t('此分类暂无匹配的镜头。', 'No matching shots.')}</p>}
            {rows.map((s) => (
              <div className="ep-row" key={s.id}>
                <button className="ep-info" onClick={() => open({ type: 'shot', id: s.id })}>
                  <i>{s.video || s.image ? <Thumb asset={s.video || s.image} /> : <Film />}</i>
                  <span>
                    <strong>{s.title}</strong>
                    <small>
                      {s.scene} · {+s.duration.toFixed(2)}s {s.changed && t(' · 输入已改', ' · Changed')}
                    </small>
                  </span>
                </button>
                <button
                  className="ep-state"
                  data-final={s.final}
                  onClick={() =>
                    open(s.issue || s.busy ? { type: 'history', id: s.id } : { type: 'shot', id: s.id })
                  }
                >
                  {s.final && <CheckCircle2 />}
                  {s.issue
                    ? t('查看异常', 'Review job')
                    : s.busy
                      ? t('生成中', 'Rendering')
                      : s.final
                        ? labels.final
                        : s.pending
                          ? labels.pending
                          : labels.missing}
                </button>
                <select
                  disabled={s.busy}
                  value={s.usage || ''}
                  aria-label={t('镜头用途 ', 'Shot role ') + s.title}
                  onChange={(e) => {
                    const role = e.target.value
                    if (role === 'swap')
                      return setSwap({
                        id: s.id,
                        target: stats.main.find((v) => v.id === s.branchOf)?.id || stats.main[0]?.id || '',
                      })
                    setSwap(undefined)
                    patchGraph(
                      setUse(graph, s.id, role === 'trial' || role === 'off' ? role : undefined),
                      t('镜头用途已更新，可撤销。', 'Role updated. You can undo.'),
                    )
                  }}
                >
                  <option value="">{t('纳入正片', 'Episode')}</option>
                  <option value="trial">{t('仅供试验', 'Trial')}</option>
                  <option value="off">{t('暂时停用', 'Muted')}</option>
                  {s.usage === 'trial' && (
                    <option value="swap" disabled={!stats.main.length || !s.ready}>
                      {t('替换正片…', 'Replace shot…')}
                    </option>
                  )}
                </select>
                {swap?.id === s.id && (
                  <div className="ep-swap">
                    <select
                      aria-label={t('替换哪一镜', 'Shot to replace')}
                      value={swap.target}
                      onChange={(e) => setSwap({ ...swap, target: e.target.value })}
                    >
                      {stats.main.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.title}
                          {x.final ? t(' · 已定稿', ' · Approved') : ''}
                        </option>
                      ))}
                    </select>
                    <p>
                      {t(
                        '试验镜将占用这个正片位置，原镜保留为试验。两镜各自的成片、定稿状态和下游连线保持不变。',
                        'Swap positions. The original moves to trials. Each shot keeps its takes, approval and existing links.',
                      )}
                    </p>
                    <button className="minor" onClick={() => setSwap(undefined)}>
                      {t('取消', 'Cancel')}
                    </button>
                    <button
                      className="primary"
                      disabled={!!busy || !stats.main.some((m) => m.id === swap.target)}
                      onClick={() => {
                        patchGraph(
                          promote(graph, s.id, swap.target),
                          t('已替换正片，可撤销。', 'Shot replaced. You can undo.'),
                        )
                        setSwap(undefined)
                        filter('main')
                        search('')
                      }}
                    >
                      {t('确认替换', 'Confirm')}
                    </button>
                  </div>
                )}
              </div>
            ))}
            <p>
              {t(
                '复制镜头默认作为试验。试验和停用镜头保留在画布中，不计入正片时长、时间线和导出。',
                'Duplicates start as trials. Trials and muted shots stay on the board, outside the runtime, timeline and export.',
              )}
            </p>
          </div>
        )}
      </section>
    </div>
  )
}
