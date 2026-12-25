import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Clapperboard,
  Download,
  Film,
  LocateFixed,
  Plus,
  Search,
  Table2,
  Upload,
  X,
} from 'lucide-react'
import { usesVideoField } from '../shared/providers.mjs'
import { assemble } from '../shared/graph.mjs'
import { Studio, Button, Thumb, renderDuration } from './Nodes'
import { t, statusLabel, takeLabel } from './language'
import { download } from './model'
import { episode } from '../shared/episode.mjs'
import { reorderEpisode } from '../shared/timeline.mjs'
import { reviewSheet, commitSheet, exportSheet, parseSheet, rowValues } from '../shared/storyboard.mjs'
import './storyboard.css'
type InputRow = Record<string, string>
type Drafts = Record<string, InputRow>
const labels: Record<string, string> = {
  scene: t('场次', 'Scene'),
  duration: t('时长', 'Seconds'),
  ratio: t('画幅', 'Ratio'),
  line: t('对白', 'Dialogue'),
  prompt: t('提示词', 'Prompt'),
  title: t('名称', 'Title'),
  code: t('镜号', 'Code'),
}
const actionLabels: Record<string, string> = {
  add: t('新增', 'New'),
  update: t('更新', 'Change'),
  same: t('不变', 'Same'),
  conflict: t('冲突', 'Conflict'),
}
const filters = [
  ['main', t('正片', 'Episode')],
  ['pending', t('待定稿', 'To review')],
  ['final', t('已定稿', 'Approved')],
  ['missing', t('缺片', 'Missing')],
  ['extra', t('试验与停用', 'Outside cut')],
] as const
function values(initial: string, items: (string | number)[]) {
  return [...new Set([initial, ...items.map(String)])].filter(Boolean).map((v) => (
    <option key={v} value={v}>
      {v}
    </option>
  ))
}
export default function Storyboard({ close, locate }: { close: () => void; locate: (id: string) => void }) {
  const { graph, assets, runs, takes, open, limits, saved, patchGraph, busy, protocol } = useContext(Studio)
  const [query, search] = useState('')
  const [scope, scopeTo] = useState<(typeof filters)[number][0]>('main')
  const [checked, select] = useState(new Set<string>())
  const [drafts, edit] = useState<Drafts>({})
  const [file, preview] = useState<{ name: string; records: InputRow[] }>()
  const [error, report] = useState('')
  const [bulk, showBulk] = useState(false)
  const [field, switchField] = useState('scene')
  const [value, change] = useState('')
  const [sort, sortBy] = useState('order')
  const [leaving, ask] = useState(false)
  const [creating, start] = useState(false)
  const [newRow, create] = useState<InputRow>({})
  const upload = useRef<HTMLInputElement>(null)

  const stats = useMemo(() => episode(graph, assets, runs, takes), [graph, assets, runs, takes])
  const cards = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes])
  const dirty = Object.keys(drafts).length
  const records = file?.records || (creating ? [newRow] : Object.values(drafts))
  const changes = reviewSheet(graph, records, limits)
  const conflicts = changes.filter((r) => r.error)
  const edits = changes.filter((r) => !r.error && r.op !== 'same')
  const locked = edits.filter((r) => takes.get(r.id)?.current?.finalized).length
  const [accept, confirm] = useState(false)
  const filtered = stats[scope].filter((s) =>
    [s.title, s.shot?.code, s.shot?.line, s.prompt, s.scene]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  const sorted =
    sort === 'order'
      ? filtered
      : [...filtered].sort((a, b) =>
          sort === 'duration'
            ? a.plan - b.plan
            : (sort === 'scene' ? a.scene || '' : a.shot?.code || a.title).localeCompare(
                sort === 'scene' ? b.scene || '' : b.shot?.code || b.title,
                'zh',
                { numeric: true },
              ),
        )
  const pick = sorted.filter((s) => checked.has(s.id))
  const selected = pick.map((s) => s.id)
  const chosen = pick.length ? pick : sorted
  const all = !!sorted.length && pick.length === sorted.length
  const staged = !!dirty || creating || !!file
  function reset() {
    edit({})
    report('')
    preview(undefined)
    confirm(false)
    ask(false)
    start(false)
    create({})
    showBulk(false)
    change('')
  }
  function leave() {
    if (file) {
      reset()
      return
    }
    if (dirty || creating) {
      ask(true)
      return
    }
    close()
  }
  function commit() {
    if (conflicts.length || !edits.length || (locked && !accept)) return
    try {
      patchGraph(
        commitSheet(graph, changes),
        t('已应用分镜修改，可撤销。', 'Storyboard updated. Undo is available.'),
      )
      if (changes.some((r) => r.op === 'add')) {
        scopeTo('main')
        search('')
        select(new Set())
        sortBy('order')
      }
      reset()
    } catch (e) {
      report(e instanceof Error ? e.message : String(e))
    }
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (leaving) ask(false)
        else if (bulk) showBulk(false)
        else leave()
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        e.stopPropagation()
        commit()
      }
    }
    function warn(e: BeforeUnloadEvent) {
      if (dirty || creating) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('keydown', keys, true)
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('keydown', keys, true)
      window.removeEventListener('beforeunload', warn)
    }
  })
  function setRows(ids: string[], key: string, text: string, append = false) {
    report('')
    confirm(false)
    ask(false)
    edit((old) => {
      const next = { ...old }
      for (const id of ids) {
        const current: InputRow = rowValues(cards.get(id)!.data)
        const patch: InputRow = { id, ...next[id] }
        const v = append ? [patch[key] ?? current[key], text].filter(Boolean).join('\n') : text
        if (v === current[key]) delete patch[key]
        else patch[key] = v
        if (Object.keys(patch).length === 1) delete next[id]
        else next[id] = patch
      }
      return next
    })
  }
  async function load(csv: File) {
    report('')
    try {
      if (csv.size > 4 * 1024 * 1024) throw Error(t('CSV 超过 4 MiB', 'CSV exceeds 4 MiB'))
      const records = parseSheet(new TextDecoder('utf-8', { fatal: true }).decode(await csv.arrayBuffer()))
      preview({ name: csv.name, records })
      confirm(false)
      showBulk(false)
    } catch (e) {
      report(e instanceof Error ? e.message : String(e))
    }
  }
  function saveCSV() {
    const text = exportSheet(chosen.map((s) => cards.get(s.id)!))
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
    download(url, graph.name + '-storyboard.csv')
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
  function arrange(ids: string[]) {
    patchGraph(
      { ...graph, shotOrder: reorderEpisode(graph, ids) },
      t('已调整正片顺序。', 'Episode reordered.'),
    )
    sortBy('order')
  }
  function move(i: number, d: number) {
    const order = sorted.map((s) => s.id)
    const [item] = order.splice(i, 1)
    order.splice(i + d, 0, item)
    arrange(order)
  }
  const options = (key: string, v: string, onChange: (v: string) => void, name: string, blank = false) => (
    <select aria-label={name} value={v} onChange={(e) => onChange(e.target.value)}>
      {blank && <option value="">{t('默认', 'Default')}</option>}
      {values(v, key === 'ratio' ? limits.ratios : limits.durations)}
    </select>
  )
  return (
    <div
      className="shade sb-layer"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) leave()
      }}
    >
      <section className="dialog sb" role="dialog" aria-modal="true" aria-label={t('分镜表', 'Storyboard')}>
        <header>
          <strong>
            <Table2 />
            {t('分镜表', 'Storyboard')}
          </strong>
          <span className="sb-summary">
            {stats.main.length} {t('镜', 'shots')} · {stats.final.length} {t('已定稿', 'approved')}
          </span>
          <span className="sb-space" />
          <button
            className="minor"
            disabled={staged}
            onClick={() => {
              reset()
              start(true)
            }}
          >
            <Plus />
            {t('加一镜', 'New shot')}
          </button>
          <button className="minor" disabled={staged} onClick={() => upload.current?.click()}>
            <Upload />
            {t('导入 CSV', 'Import CSV')}
          </button>
          <input
            hidden
            ref={upload}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void load(f)
            }}
          />
          <button
            className="minor"
            title={t(
              '优先导出选中行，否则导出筛选结果，包含提示词',
              'Export checked rows or the filtered view, including prompts',
            )}
            disabled={staged}
            onClick={saveCSV}
          >
            <Download />
            {t('导出 CSV', 'Export CSV')} · {chosen.length}
          </button>
          <Button title={t('关闭分镜表', 'Close storyboard')} onClick={leave}>
            <X />
          </Button>
        </header>
        {file ? (
          <>
            <div className="sb-actions">
              <b>{file.name}</b>
              {Object.keys(actionLabels).map((op) => (
                <span data-op={op} key={op}>
                  {actionLabels[op]} {changes.filter((r) => r.op === op).length}
                </span>
              ))}
            </div>
            <div className="sb-scroll">
              <p>
                {t(
                  '使用镜头 ID 更新。留空 ID 和基线可新增，不会删除原有镜头或改动顺序。冲突时整批不写入。',
                  'Existing IDs update shots. Leave ID and baseline empty to add. No deletes or reordering. Resolve conflicts before applying.',
                )}
              </p>
              {changes.map((r) => (
                <div className="sb-change" data-op={r.op} key={r.row}>
                  <b>
                    {r.row} · {actionLabels[r.op]}
                  </b>
                  <div>
                    <strong>
                      {r.values.code} {r.values.title}
                    </strong>
                    {r.error ? (
                      <p>{r.error}</p>
                    ) : (
                      r.changed.map((k) => (
                        <p key={k}>
                          {labels[k]}　{r.id && <del>{r.before[k] || '—'}</del>} {r.id && '→'}{' '}
                          {r.values[k] || '—'}
                        </p>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : creating ? (
          <div className="sb-scroll">
            <div className="sb-create">
              <h3>{t('新建分镜', 'New storyboard shot')}</h3>
              {Object.entries(labels).map(([key, label]) => (
                <label key={key}>
                  {label}
                  {['ratio', 'duration'].includes(key) ? (
                    options(key, newRow[key] || '', (v) => create({ ...newRow, [key]: v }), label, true)
                  ) : (
                    <textarea
                      aria-label={label}
                      rows={key === 'prompt' ? 4 : 1}
                      value={newRow[key] || ''}
                      onChange={(e) => create({ ...newRow, [key]: e.target.value })}
                    />
                  )}
                </label>
              ))}
              <p>
                {t(
                  '填写镜号或名称。创建后可从画布连接参考素材，不会自动生成。',
                  'Provide a code or name. Connect references on the canvas. No automatic render.',
                )}
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="sb-actions">
              <div className="sb-search">
                <Search />
                <input
                  type="search"
                  aria-label={t('搜索分镜', 'Find shots')}
                  placeholder={t('镜号、场次、对白、提示词', 'Find shots')}
                  value={query}
                  onChange={(e) => {
                    search(e.target.value)
                    select(new Set())
                    showBulk(false)
                  }}
                />
              </div>
              <select
                aria-label={t('镜头范围', 'Shot scope')}
                value={scope}
                onChange={(e) => {
                  scopeTo(e.target.value as typeof scope)
                  select(new Set())
                  showBulk(false)
                }}
              >
                {filters.map(([key, title]) => (
                  <option value={key} key={key}>
                    {title} · {stats[key].length}
                  </option>
                ))}
              </select>
              <select aria-label={t('排序', 'Sort by')} value={sort} onChange={(e) => sortBy(e.target.value)}>
                {['order', 'code', 'scene', 'duration'].map((k) => (
                  <option key={k} value={k}>
                    {k === 'order' ? t('时间线顺序', 'Timeline') : labels[k]}
                  </option>
                ))}
              </select>
              {sort !== 'order' && scope !== 'extra' && (
                <button
                  className="minor"
                  disabled={staged || sorted.length < 2}
                  onClick={() => arrange(sorted.map((s) => s.id))}
                >
                  {t('应用到时间线', 'Use order')}
                </button>
              )}
              <span className="sb-space" />
              <button className="minor" disabled={!pick.length} onClick={() => showBulk(!bulk)}>
                {t('批量编辑', 'Edit')} · {pick.length}
              </button>
              <button
                className="minor"
                disabled={!chosen.length || staged}
                onClick={() =>
                  open({ type: 'shot', id: chosen[0].id, desk: 'all', ids: chosen.map((s) => s.id) })
                }
              >
                <Film />
                {t('审片', 'Review')} · {chosen.length}
              </button>
              <button
                className="primary sb-queue"
                disabled={!!busy || !pick.length || staged}
                onClick={() => open({ type: 'queue', ids: selected })}
              >
                <Clapperboard />
                {t('批量预检', 'Preflight')} · {pick.length}
              </button>
            </div>
            {bulk && (
              <div className="sb-actions sb-bulk">
                <select
                  aria-label={t('编辑字段', 'Field')}
                  value={field}
                  onChange={(e) => {
                    switchField(e.target.value)
                    change('')
                  }}
                >
                  {['scene', 'duration', 'ratio', 'suffix', 'prompt', 'line']
                    .filter((k) => usesVideoField(protocol, k))
                    .map((key) => (
                      <option key={key} value={key}>
                        {key === 'suffix' ? t('追加提示词', 'Append prompt') : labels[key]}
                      </option>
                    ))}
                </select>
                {field === 'ratio' || field === 'duration' ? (
                  options(field, value, change, labels[field], true)
                ) : (
                  <textarea
                    aria-label={t('批量内容', 'Batch value')}
                    placeholder={t('填写要应用到所选镜头的内容', 'Enter a value for the selected shots')}
                    rows={1}
                    value={value}
                    onChange={(e) => change(e.target.value)}
                  />
                )}
                <button
                  disabled={!value.trim() || !selected.length}
                  className="minor"
                  onClick={() => {
                    setRows(selected, field === 'suffix' ? 'prompt' : field, value, field === 'suffix')
                    showBulk(false)
                    change('')
                  }}
                >
                  {t('预览修改', 'Preview edits')}
                </button>
              </div>
            )}
            <div className="sb-scroll">
              <table>
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label={t('选择筛选结果', 'Select filtered shots')}
                        checked={all}
                        onChange={() => select(all ? new Set() : new Set(sorted.map((s) => s.id)))}
                      />
                    </th>
                    <th>{t('镜号 / 名称', 'Code / Title')}</th>
                    <th>{labels.scene}</th>
                    <th>{labels.line}</th>
                    <th>{labels.prompt}</th>
                    <th>{t('计划 / 画幅', 'Plan / Ratio')}</th>
                    <th>{t('成片 / 版本', 'Take')}</th>
                    <th>{t('顺序与定位', 'Position')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((s, i) => {
                    const n = cards.get(s.id)!
                    const current = takes.get(s.id)?.current
                    const draft = drafts[s.id] || {}
                    const data: InputRow = { ...rowValues(n.data), ...draft }
                    const update = (k: string, v: string) => setRows([s.id], k, v)
                    const cell = (k: string, rows = 1) => (
                      <textarea
                        key={k}
                        data-field={k}
                        aria-label={s.title + ' ' + labels[k]}
                        data-edited={Object.hasOwn(draft, k) || undefined}
                        rows={rows}
                        value={data[k]}
                        placeholder={labels[k]}
                        onChange={(e) => update(k, e.target.value)}
                      />
                    )
                    return (
                      <tr key={s.id} data-picked={checked.has(s.id) || undefined}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={t('选择 ', 'Select ') + s.title}
                            checked={checked.has(s.id)}
                            onChange={() => {
                              const ids = new Set(checked)
                              if (!ids.delete(s.id)) ids.add(s.id)
                              select(ids)
                            }}
                          />
                          <small>{String(i + 1).padStart(2, '0')}</small>
                        </td>
                        <td>
                          {cell('code')}
                          {cell('title')}
                        </td>
                        <td>{cell('scene', 3)}</td>
                        <td>
                          {cell('line', 3)}
                          {(n.data.caption !== undefined || n.data.cues || n.data.cueVariants?.length) && (
                            <small>{t('另有逐版字幕', 'Take captions set')}</small>
                          )}
                        </td>
                        <td>{cell('prompt', 3)}</td>
                        <td>
                          {!usesVideoField(protocol, 'duration') ? (
                            <span>
                              {renderDuration(
                                { protocol, input: assemble(graph, n.id, assets, runs) },
                                assets,
                              )}
                            </span>
                          ) : (
                            options(
                              'duration',
                              data.duration,
                              (v) => update('duration', v),
                              s.title + ' ' + labels.duration,
                            )
                          )}
                          {!usesVideoField(protocol, 'ratio') ? (
                            <small>{t('跟随首帧', 'First frame')}</small>
                          ) : (
                            options(
                              'ratio',
                              data.ratio,
                              (v) => update('ratio', v),
                              s.title + ' ' + labels.ratio,
                            )
                          )}
                        </td>
                        <td>
                          <button
                            disabled={staged}
                            onClick={() => open({ type: 'shot', id: s.id })}
                            className="sb-take"
                            title={t('编辑镜头', 'Edit shot')}
                          >
                            <i>
                              <Thumb asset={s.video || s.image} />
                            </i>
                            <small data-final={s.final}>
                              {s.busy
                                ? t('生成中', 'Running')
                                : current
                                  ? takeLabel(current.label) +
                                    ' · ' +
                                    (s.final ? t('定稿', 'Final') : t('待审', 'Review'))
                                  : t('缺片', 'Missing')}
                            </small>
                          </button>
                        </td>
                        <td>
                          <div>
                            {sort === 'order' && scope !== 'extra' && (
                              <>
                                <Button
                                  title={t('镜头前移', 'Move earlier')}
                                  disabled={!i || staged}
                                  onClick={() => move(i, -1)}
                                >
                                  <ArrowUp />
                                </Button>
                                <Button
                                  title={t('镜头后移', 'Move later')}
                                  disabled={i === sorted.length - 1 || staged}
                                  onClick={() => move(i, 1)}
                                >
                                  <ArrowDown />
                                </Button>
                              </>
                            )}
                            <Button
                              title={t('定位到画布', 'Locate on canvas')}
                              disabled={staged}
                              onClick={() => locate(s.id)}
                            >
                              <LocateFixed />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {!sorted.length && (
                <p>
                  {t(
                    '没有匹配的镜头。可新建一镜或导入 CSV。',
                    'No matches. Add a shot or import a CSV file.',
                  )}
                </p>
              )}
            </div>
          </>
        )}
        <footer>
          <div className="sb-feedback" role="status" data-error={!!error || !!conflicts.length}>
            {error ||
              (leaving
                ? t('本页有未应用的分镜修改。', 'You have unapplied edits.')
                : conflicts.length
                  ? (file ? '' : conflicts[0].values.title + ' · ') + conflicts[0].error
                  : staged
                    ? t(
                        '应用后同步画布，可撤销。已有版本和手动字幕保留。',
                        'Apply to sync. Takes and explicit captions are preserved.',
                      )
                    : statusLabel(saved) +
                      (!usesVideoField(protocol, 'duration')
                        ? t(
                            ' · 时长跟随音频，草稿时长仍会保留。',
                            ' · Audio sets length. Draft duration is preserved.',
                          )
                        : t(
                            ' · 对白用于默认字幕，时长为生成参数。',
                            ' · Dialogue supplies default captions. Duration sets the render length.',
                          )))}
          </div>
          {staged && (
            <>
              {!!locked && (
                <label>
                  <input type="checkbox" checked={accept} onChange={() => confirm(!accept)} />
                  {t('确认修改已定稿镜头的输入', 'Update inputs of approved shots')} · {locked}
                </label>
              )}
              {leaving && (
                <button className="minor" onClick={() => ask(false)}>
                  {t('继续编辑', 'Keep editing')}
                </button>
              )}
              <button
                className="minor"
                onClick={() => {
                  reset()
                  if (leaving) close()
                }}
              >
                {file || creating ? t('取消', 'Cancel') : t('放弃修改', 'Discard edits')}
              </button>
              <button
                className="primary sb-apply"
                disabled={!!conflicts.length || !edits.length || (!!locked && !accept)}
                onClick={commit}
              >
                <Check />
                {t('应用', 'Apply')} · {edits.length}
              </button>
            </>
          )}
        </footer>
      </section>
    </div>
  )
}
