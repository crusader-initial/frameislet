import { t } from './language'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArchiveRestore,
  Camera,
  Check,
  Dices,
  Download,
  HardDrive,
  History,
  LoaderCircle,
  Plus,
  RefreshCw,
  X,
  Layers,
  ArrowRight,
  Image as Photo,
  Video,
  Music,
  ListVideo,
} from 'lucide-react'
import { Studio, Button, Thumb } from './Nodes'
import { assemble, check, uid, inputs } from '../shared/graph.mjs'
import { needsReview } from '../shared/generation.mjs'
import { inputChanges } from '../shared/takes.mjs'
import { timeline } from '../shared/timeline.mjs'
import {
  api,
  batchActive,
  download,
  loadOrder,
  saveOrder,
  upload,
  type Asset,
  type BatchRequest,
  type Health,
  type Info,
  type Overlay,
  type Run,
} from './model'
import './studio-tools.css'
import { SnapshotDiff } from './SnapshotDiff'

type Props = {
  panel: Overlay
  close: () => void
  notify: (value: string) => void
  start: (request: BatchRequest) => Promise<void>
  load: (id: string, msg?: string) => Promise<void>
  refresh: () => Promise<void>
  health?: Health
  add: (asset: Asset, target?: string, extracted?: Info['extracted'], title?: string) => void
  adopt: (id: string, run: Run) => void
}
function message(error: unknown) {
  return error instanceof Error
    ? error.message
    : t('操作未完成，请重试', 'Could not complete the action. Try again.')
}
function when(time: number) {
  return new Date(time).toLocaleString(t('zh-CN', 'en-GB'), { hour12: false })
}
function useAction() {
  const [err, error] = useState('')
  const [working, set] = useState(false)
  const lock = useRef(false)
  async function run(fn: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    set(true)
    error('')
    try {
      await fn()
    } catch (e) {
      error(message(e))
    } finally {
      set(false)
      lock.current = false
    }
  }
  return {
    working,
    run,
    error,
    alert: err && (
      <p role="alert" className="studio-error">
        {err}
      </p>
    ),
  }
}
type Snapshot = { id: string; name: string; created: number; shots: number; clips: number; source: string }
function Snapshots({ load }: Props) {
  const { graph, flush, busy } = useContext(Studio)
  const [rows, list] = useState<Snapshot[]>()
  const [name, set] = useState('')
  const [confirm, ask] = useState<Snapshot>()
  const [compare, show] = useState(false)
  const action = useAction()
  const fetchRows = () => action.run(async () => list(await api<Snapshot[]>('snapshots?project=' + graph.id)))
  useEffect(() => {
    void fetchRows()
  }, [])
  async function body() {
    return { projectId: graph.id, revision: await flush(), order: loadOrder(graph) }
  }
  function capture() {
    void action.run(async () => {
      const row = await api<Snapshot>('snapshots', {
        ...(await body()),
        name: name.trim() || t('手动快照 · ', 'Snapshot · ') + when(Date.now()),
      })
      list((prev) => [row, ...(prev || [])])
      set('')
    })
  }
  function restore() {
    if (!confirm) return
    void action.run(async () => {
      const res = await api<{ id: string; order: string[] }>('snapshots/restore', {
        ...(await body()),
        id: confirm.id,
      })
      const ok = saveOrder(res.id, res.order)
      await load(
        res.id,
        ok
          ? t(
              '已恢复「' + confirm.name + '」，恢复前的进度也已保存',
              'Restored “' + confirm.name + '”. Earlier progress was saved.',
            )
          : t(
              '已恢复画布，但浏览器未能保存时间线顺序',
              'Canvas restored. This browser could not save the timeline order.',
            ),
      )
    })
  }
  if (compare && rows && rows.length >= 2)
    return <SnapshotDiff history={rows} project={graph.id} back={() => show(false)} />
  return (
    <>
      <p>
        {t(
          '保存整集的提示词、引用、布局、成片选版和时间线顺序。快照留在本机，不会复制视频。',
          'Local snapshots save prompts, references, layout, selected takes and timeline order for the whole episode. Video files are shared across snapshots.',
        )}
      </p>
      {confirm ? (
        <div className="studio-card restore-confirm">
          <strong>{t('恢复「' + confirm.name + '」？', 'Restore “' + confirm.name + '”?')}</strong>
          <p>
            {t(
              '当前画布会先自动保存一份快照。恢复后仍能切换到后来生成的版本，所有媒体都会保留。',
              'The current canvas will be saved first. All media and newer takes will remain available.',
            )}
          </p>
          <div className="row">
            <button className="minor" disabled={action.working} onClick={() => ask(undefined)}>
              {t('取消', 'Cancel')}
            </button>
            <button className="primary" disabled={!!busy || action.working} onClick={restore}>
              <ArchiveRestore />
              {t('确认恢复', 'Restore snapshot')}
            </button>
          </div>
        </div>
      ) : (
        <form
          className="snap-form"
          onSubmit={(e) => {
            e.preventDefault()
            capture()
          }}
        >
          <input
            aria-label={t('快照名称', 'Snapshot name')}
            maxLength={80}
            value={name}
            onChange={(e) => set(e.target.value)}
            placeholder={t('快照名称，例如 第一版粗剪', 'Name, e.g. Rough cut')}
          />
          <button className="primary" disabled={action.working}>
            <Plus />
            {t('保存快照', 'Save snapshot')}
          </button>
        </form>
      )}
      {action.alert}
      <div className="studio-line">
        <strong>
          {t('本机历史', 'Local history')} · {rows?.length ?? '…'}
        </strong>
        <div className="snap-list-tools">
          <button
            className="minor"
            title={
              rows && rows.length >= 2
                ? t('对比两份快照', 'Compare two snapshots')
                : t('至少需要两份快照', 'At least two snapshots are required')
            }
            disabled={!rows || rows.length < 2 || action.working || !!confirm}
            onClick={() => show(true)}
          >
            <Layers />
            {t('对比快照', 'Compare')}
          </button>
          <Button title={t('刷新快照', 'Refresh snapshots')} onClick={() => void fetchRows()}>
            <RefreshCw />
          </Button>
        </div>
      </div>
      {busy && (
        <p className="studio-note">
          {t('生成任务结束后可恢复快照。', 'Restore snapshots once rendering finishes.')}
        </p>
      )}
      {rows?.length === 0 && (
        <div className="studio-empty">
          <History />
          {t(
            '尚无快照。批量生成和多种子试片前会自动保存。',
            'No snapshots yet. One is saved automatically before batch renders and seed trials.',
          )}
        </div>
      )}
      {rows?.map((r) => (
        <div key={r.id} className="snapshot-row">
          <span className={'studio-icon ' + r.source}>
            <History />
          </span>
          <div>
            <strong>{r.name}</strong>
            <small>
              {when(r.created)} · {r.clips} / {r.shots} {t('镜有成片', 'ready')}
            </small>
          </div>
          <button
            className="minor"
            disabled={action.working || !!busy || !!confirm}
            onClick={(e) => {
              ask(r)
              e.currentTarget.closest('.panel-body')?.scrollTo(0, 0)
            }}
          >
            {t('恢复', 'Restore')}
          </button>
        </div>
      ))}
    </>
  )
}

const bytes = (n: number) =>
  n >= 1024 ** 3
    ? (n / 1024 ** 3).toFixed(1) + ' GiB'
    : n >= 1024 ** 2
      ? (n / 1024 ** 2).toFixed(1) + ' MiB'
      : Math.ceil(n / 1024) + ' KiB'
type Disk = {
  exports: number
  available: number
  total: number
  items: { id: string; bytes: number; missing: boolean; refs: string[] }[]
}
function Storage({ add, refresh }: Props) {
  const { flush, assets, open } = useContext(Studio)
  const [report, set] = useState<Disk>()
  const [filter, select] = useState('all')
  const [search, query] = useState('')
  const [limit, more] = useState(40)
  const action = useAction()
  const scan = () =>
    action.run(async () => {
      await flush()
      await refresh()
      set(await api<Disk>('storage'))
    })
  useEffect(() => {
    void scan()
  }, [])
  const items = report?.items || []
  const index = new Map(assets.map((a) => [a.id, a]))
  const sum = (list: typeof items) => list.reduce((s, a) => s + a.bytes, 0)
  const total = sum(items)
  const unused = items.filter((a) => !a.refs.length && !a.missing)
  const kinds = [
    { key: 'video', label: '视频', icon: Video },
    { key: 'image', label: '图片', icon: Photo },
    { key: 'audio', label: '音频', icon: Music },
  ].map((item) => ({ ...item, size: sum(items.filter((a) => index.get(a.id)?.kind === item.key)) }))
  const visible = (filter === 'unused' ? unused : items).filter((a) => {
    const file = index.get(a.id)
    return (
      (['unused', 'all'].includes(filter) || file?.kind === filter) &&
      [file?.title, file?.name, ...a.refs].join(' ').toLowerCase().includes(search.trim().toLowerCase())
    )
  })
  return (
    <>
      <div className="disk-summary">
        <div className="studio-line">
          <strong>本机媒体 · {bytes(total)}</strong>
          <button className="minor" disabled={action.working} onClick={scan}>
            <RefreshCw />
            重新扫描
          </button>
        </div>
        <div className="disk-track">
          {kinds.map((k) => (
            <span key={k.key} className={k.key} style={{ width: (100 * k.size) / (total || 1) + '%' }} />
          ))}
        </div>
        <div className="disk-legend">
          {kinds.map((k) => (
            <span className={k.key} key={k.key}>
              <k.icon />
              {k.label} {bytes(k.size)}
            </span>
          ))}
        </div>
        {report && (
          <p>
            磁盘可用 {bytes(report.available)} / {bytes(report.total)}　·　未引用 {unused.length} 份，共{' '}
            {bytes(sum(unused))}
          </p>
        )}
        {!!report?.exports && (
          <small>另有本机导出文件 {bytes(report.exports)}，单独存放在 data/exports 中。</small>
        )}
      </div>
      <p>
        统计所有画布的本地媒体，同一文件只计一次。已检查画布、生成记录、快照、模板和未结束的队列。未引用的素材仍留在库中。
      </p>
      {action.alert}
      <div className="disk-filters">
        <div className="studio-tabs">
          {[['all', '全部'], ['unused', '未引用'], ...kinds.map((k) => [k.key, k.label])].map(
            ([k, label]) => (
              <button
                key={k}
                aria-pressed={filter === k}
                onClick={() => {
                  select(k)
                  more(40)
                }}
              >
                {label}
              </button>
            ),
          )}
        </div>
        <input
          type="search"
          placeholder="搜索名称或引用来源"
          aria-label="搜索名称或引用来源"
          value={search}
          onChange={(e) => {
            query(e.target.value)
            more(40)
          }}
        />
      </div>
      <small>
        {action.working ? '正在扫描…' : visible.length + ' 份 · ' + bytes(sum(visible)) + ' · 从大到小'}
      </small>
      {visible.slice(0, limit).map((item) => {
        const a = index.get(item.id)
        if (!a) return null
        return (
          <div className="disk-item" key={item.id}>
            <button
              title="预览素材"
              className="disk-thumb"
              disabled={item.missing}
              onClick={() => open({ type: 'media', id: a.id })}
            >
              {!item.missing && <Thumb asset={a} />}
            </button>
            <div>
              <strong title={a.name}>{a.name}</strong>
              {item.missing ? (
                <small>文件缺失</small>
              ) : item.refs.length ? (
                <details>
                  <summary>
                    {item.refs.length} 处引用 · {item.refs[0]}
                  </summary>
                  {item.refs.map((r) => (
                    <small key={r}>{r}</small>
                  ))}
                </details>
              ) : (
                <small>未引用</small>
              )}
            </div>
            <b>{bytes(item.bytes)}</b>
            <Button title="下载素材" disabled={item.missing} onClick={() => download(a.url, a.name)}>
              <Download />
            </Button>
            <Button title="加入当前画布" disabled={item.missing} onClick={() => add(a)}>
              <Plus />
            </Button>
          </div>
        )
      })}
      {visible.length > limit && (
        <button className="minor block" onClick={() => more(limit + 40)}>
          显示更多
        </button>
      )}
      {!action.working && !visible.length && report && <div className="studio-empty">没有符合条件的素材</div>}
    </>
  )
}

type Frame = { file: File; url: string; index: number; count: number; time: number; name: string }
function Frames({ panel, add }: Props) {
  const { graph, assets, runs } = useContext(Studio)
  const video = useRef<HTMLVideoElement>(null)
  const asset = assets.find((a) => a.id === panel.id && a.kind === 'video')
  const shots = useMemo(() => timeline(graph, assets, runs, loadOrder(graph)).shots, [graph, assets, runs])
  const from = shots.findIndex((s) => s.id === panel.owner)
  const [target, choose] = useState(from >= 0 ? shots[from + 1]?.id || '' : '')
  const [frame, show] = useState<Frame>()
  const [position, select] = useState(panel.time === undefined ? 'last' : 'time')
  const [time, seek] = useState(panel.time || 0)
  const action = useAction()
  const refs = inputs(graph, target, assets, runs)
  const pictures = refs.filter((r) => r.kind === 'image').length
  const full = pictures >= 9 || refs.filter((r) => r.kind !== 'text').length >= 12
  const source = shots[from]?.title || asset?.title || '视频'
  useEffect(
    () => () => {
      if (frame) URL.revokeObjectURL(frame.url)
    },
    [frame],
  )
  function extract(pos: string, t = 0) {
    if (!asset) return
    video.current?.pause()
    select(pos)
    show(undefined)
    void action.run(async () => {
      const res = await fetch('/api/frame', {
        method: 'POST',
        headers: { 'X-Canvas': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetId: asset.id, position: pos, time: t }),
      })
      if (!res.ok) throw Error((await res.json()).error || '取帧失败')
      const index = Number(res.headers.get('x-frame-index')),
        count = Number(res.headers.get('x-frame-count')),
        time = Number(res.headers.get('x-frame-time'))
      const name =
        source.slice(0, 45) +
        ' · ' +
        (pos === 'first' ? '首帧' : pos === 'last' ? '尾帧' : time.toFixed(3) + ' 秒')
      const file = new File(
        [await res.blob()],
        'frame-' + asset.id.slice(0, 12) + '-' + (index + 1) + '.png',
        { type: 'image/png' },
      )
      show({ file, url: URL.createObjectURL(file), index, count, time, name })
      if (video.current) video.current.currentTime = time
    })
  }
  useEffect(() => {
    extract(position, time)
  }, [])
  if (!asset) return <p>找不到当前视频。</p>
  const current = () => extract('time', video.current?.currentTime ?? time)
  return (
    <>
      <div className="studio-line">
        <strong>{source}</strong>
        <small>
          {asset.width} × {asset.height} · {asset.duration?.toFixed(2)} 秒
        </small>
      </div>
      <div className="frame-grid">
        <div>
          <video
            ref={video}
            playsInline
            controls
            muted
            src={asset.url}
            onTimeUpdate={(e) => seek(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => {
              e.currentTarget.currentTime = frame?.time ?? panel.time ?? 0
            }}
          />
          <small>拖动视频进度条定位 · {time.toFixed(3)} 秒</small>
        </div>
        <div>
          <div className="frame-preview">
            {frame ? (
              <img alt="取帧预览" src={frame.url} />
            ) : action.working ? (
              <LoaderCircle className="spin" />
            ) : (
              '等待取帧'
            )}
          </div>
          <small>
            {frame
              ? '第 ' +
                (frame.index + 1) +
                ' / ' +
                frame.count +
                ' 帧 · ' +
                frame.time.toFixed(3) +
                ' 秒 · PNG'
              : '取帧预览'}
          </small>
        </div>
      </div>
      <div className="studio-line">
        <div className="studio-tabs">
          {['first', 'last', 'time'].map((pos, i) => (
            <button
              key={pos}
              disabled={action.working}
              aria-pressed={pos === position}
              onClick={() => (pos === 'time' ? current() : extract(pos))}
            >
              {['首帧', '尾帧', '截取当前帧'][i]}
            </button>
          ))}
        </div>
        <button
          className="minor"
          disabled={!frame}
          onClick={() => frame && download(frame.url, frame.name + '.png')}
        >
          <Download />
          下载 PNG
        </button>
      </div>
      <label className="studio-label">
        添加到
        <select aria-label="取帧目标" value={target} onChange={(e) => choose(e.target.value)}>
          <option value="">仅添加图片到画布</option>
          {shots.map((s, i) => (
            <option value={s.id} key={s.id}>
              {s.title}
              {from >= 0 && i === from + 1 ? ' · 下一镜' : ''}
            </option>
          ))}
        </select>
      </label>
      {full ? (
        <p className="studio-error">目标镜头已达到参考数量上限，请换一镜或仅添加图片。</p>
      ) : (
        <p>
          {target ? '作为图' + (pictures + 1) + ' 接入，保留原有提示词和参考顺序。' : ''}
          生成时作为普通图片参考。工程包会包含来源视频。
        </p>
      )}
      {action.alert}
      <button
        className="primary block"
        disabled={action.working || !frame || full}
        onClick={() =>
          frame &&
          action.run(async () =>
            add(
              await upload(frame.file),
              target || undefined,
              { assetId: asset.id, index: frame.index, time: frame.time },
              frame.name,
            ),
          )
        }
      >
        <Camera />
        {target ? '添加并连接镜头' : '添加到画布'}
      </button>
    </>
  )
}

function randomSeeds(count: number, used: Set<number>) {
  const seeds: string[] = []
  for (let i = 0; i < count; i++) {
    let n = Math.floor(Math.random() * 2147483647)
    while (used.has(n)) n = (n + 1) % 2147483647
    seeds.push(String(n))
    used.add(n)
  }
  return seeds
}
function Variants({ panel, start, adopt, health, refresh }: Props) {
  const { graph, assets, runs, takes, busy, queue, open } = useContext(Studio)
  const shots = timeline(graph, assets, runs, loadOrder(graph)).shots
  const last = queue?.projectId === graph.id && queue.variants ? queue : undefined
  const [id, pick] = useState(
    () => shots.find((s) => s.id === (panel.id || last?.items[0].nodeId))?.id || shots[0]?.id || '',
  )
  const shot = shots.find((s) => s.id === id)
  const take = takes.get(id)
  const input = shot && assemble(graph, id, assets, runs)
  const used = () =>
    new Set([input?.seed ?? 0, ...runs.filter((r) => r.nodeId === id).map((r) => r.input.seed)])
  const [seeds, setSeeds] = useState(() => randomSeeds(3, used()))
  const [parallel, limit] = useState(1)
  const [config, connection] = useState<{ base: string; model: string }>()
  const [group, select] = useState(last?.items[0].nodeId === id ? last.id : '')
  const [preview, review] = useState<BatchRequest>()
  const action = useAction()
  const current = last?.id === group ? last : undefined
  const active = batchActive(current)
  const history = Array.from(
    new Set(runs.filter((r) => r.nodeId === id && r.queueId && r.variant).map((r) => r.queueId!)),
  )
  const groups = Array.from(new Set([...(last?.items[0].nodeId === id ? [last.id] : []), ...history]))
  useEffect(() => {
    api<{ base: string; model: string }>('settings')
      .then(connection)
      .catch((e) => action.error(message(e)))
  }, [])
  const candidates =
    current?.items ||
    runs
      .filter((r) => r.nodeId === id && r.queueId === group && r.variant)
      .reverse()
      .map((r) => ({
        seed: r.input.seed,
        jobId: r.id,
        status: r.status,
        progress: r.progress,
        error: r.error,
      }))
  if (!input || !shot) return <p>请先在画布添加视频生成镜头。</p>
  const numbers = seeds.map(Number)
  const issue =
    check(input, assets) ||
    (!seeds.every((v, i) => /^\d+$/.test(v) && Number.isSafeInteger(numbers[i]))
      ? '种子需为非负安全整数'
      : new Set(numbers).size !== numbers.length
        ? '请为每条候选填写不同的种子'
        : '')
  const repeated = numbers.filter((seed) =>
    take?.versions.some((v) => v.run && !inputChanges(v.run.input, { ...input, seed }).length),
  )
  const unresolved = needsReview(runs.find((r) => r.nodeId === id))
  const ready = config && health?.ok && config.base === health.endpoint
  function resize(n: number) {
    setSeeds([
      ...seeds.slice(0, n),
      ...randomSeeds(Math.max(0, n - seeds.length), new Set([...used(), ...numbers])),
    ])
    limit(Math.min(n, parallel))
  }
  function changeOwner(next: string) {
    pick(next)
    review(undefined)
    select(next === last?.items[0].nodeId ? last.id : '')
    setSeeds(
      randomSeeds(seeds.length, new Set(runs.filter((r) => r.nodeId === next).map((r) => r.input.seed))),
    )
  }
  function submit() {
    if (!preview || !ready || issue) return
    if (inputChanges(preview.items[0].expected, input!).length) {
      review(undefined)
      action.error('镜头输入有变化，请重新预检')
      return
    }
    void action.run(async () => {
      await start(preview)
      select(preview.id)
      review(undefined)
    })
  }
  const waiting = !!group && !candidates.length
  return (
    <>
      <div className="variant-toolbar">
        <select
          aria-label="试片镜头"
          value={id}
          disabled={!!preview || action.working}
          onChange={(e) => changeOwner(e.target.value)}
        >
          {shots.map((s) => (
            <option value={s.id} key={s.id}>
              {s.title}
            </option>
          ))}
        </select>
        {!!groups.length && !preview && (
          <select
            aria-label="试片批次"
            disabled={action.working}
            value={group}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">新建试片</option>
            {groups.map((k) => (
              <option key={k} value={k}>
                {last?.id === k && batchActive(last) ? '进行中 · ' : ''}
                {when(last?.id === k ? last.created : runs.find((r) => r.queueId === k)?.created || 0)}
              </option>
            ))}
          </select>
        )}
      </div>
      {action.alert}
      {group ? (
        <>
          <div className="studio-line">
            <strong>
              {active
                ? current?.status === 'paused'
                  ? '试片已暂停'
                  : '试片进行中'
                : waiting
                  ? '正在核对提交结果'
                  : '候选成片'}{' '}
              · {candidates.filter((c) => c.status === 'completed').length} / {candidates.length}
            </strong>
            <div className="row">
              {current && active && (
                <button className="minor" onClick={() => open({ type: 'queue' })}>
                  <ListVideo />
                  管理队列
                </button>
              )}
              {!active && (
                <button
                  className="minor"
                  onClick={() => {
                    select('')
                    setSeeds(randomSeeds(seeds.length, used()))
                  }}
                >
                  <Plus />
                  新建试片
                </button>
              )}
            </div>
          </div>
          {waiting && (
            <button className="minor" onClick={() => void action.run(refresh)}>
              刷新状态
            </button>
          )}
          <div className="candidate-grid">
            {candidates.map((c, i) => {
              const v = take?.versions.find((v) => v.id === c.jobId)
              const same =
                v &&
                candidates
                  .slice(0, i)
                  .findIndex((t) => take?.versions.find((x) => x.id === t.jobId)?.asset.id === v.asset.id)
              const label =
                c.status === 'waiting'
                  ? '等待提交'
                  : c.status === 'skipped'
                    ? '已跳过'
                    : c.status === 'failed'
                      ? '未完成'
                      : c.status === 'completed'
                        ? '正在加载成片'
                        : c.status === 'running'
                          ? '正在生成'
                          : c.status === 'paused' || c.status === 'uncertain'
                            ? '请核对任务'
                            : '正在提交'
              return (
                <section className="studio-card candidate" key={i}>
                  <div className="studio-line">
                    <strong>候选 {i + 1}</strong>
                    <small>
                      {v?.label}
                      {v?.current ? ' · 使用中' : ''}
                    </small>
                  </div>
                  {v ? (
                    <video controls playsInline muted preload="metadata" src={v.asset.url + '#t=0.1'} />
                  ) : (
                    <div className="candidate-pending">
                      {c.status === 'running' && <LoaderCircle className="spin" />}
                      {label}
                      {c.status === 'running' && c.progress ? ' ' + c.progress + '%' : ''}
                    </div>
                  )}
                  <small>种子 {c.seed}</small>
                  {same !== undefined && same >= 0 && (
                    <small className="studio-note">与候选 {same + 1} 文件相同</small>
                  )}
                  {c.error && <p className="studio-error">{c.error}</p>}
                  {v?.run && (
                    <button className="minor block" disabled={!!busy} onClick={() => adopt(id, v.run!)}>
                      <Check />
                      采用画面和种子
                    </button>
                  )}
                </section>
              )
            })}
          </div>
          <div className="studio-line">
            <p>采用后更新当前成片和种子，保留其他输入和所有版本。</p>
            <button
              className="minor"
              disabled={(take?.versions.length || 0) < 2}
              onClick={() => open({ type: 'compare', id })}
            >
              双版本对比
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="variant-source">
            {(take?.current?.asset || shot.image) && (
              <div>
                <Thumb asset={take?.current?.asset || shot.image} />
              </div>
            )}
            <section>
              <strong>
                {input.ratio}　·　{input.duration} 秒　·　{input.steps} 步　·　{input.files.length} 份参考
              </strong>
              <details>
                <summary>核对提示词和参考素材</summary>
                <p>{input.prompt}</p>
                {input.files.map((f) => (
                  <small key={f.label}>
                    {f.label} · {f.title}
                  </small>
                ))}
              </details>
            </section>
          </div>
          {!preview ? (
            <>
              <div className="variant-settings">
                <label>
                  候选数量
                  <select
                    aria-label="候选数量"
                    value={seeds.length}
                    onChange={(e) => resize(Number(e.target.value))}
                  >
                    {[2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>
                        {n} 条
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  同时提交
                  <select
                    aria-label="同时提交"
                    value={parallel}
                    onChange={(e) => limit(Number(e.target.value))}
                  >
                    {[1, 2, 3].slice(0, seeds.length).map((n) => (
                      <option key={n} value={n}>
                        {n === 1 ? '1 条 · 串行' : n + ' 条 · 并发'}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="minor"
                  onClick={() => setSeeds(randomSeeds(seeds.length, new Set([...used(), ...numbers])))}
                >
                  <Dices />
                  随机换一组
                </button>
              </div>
              <div className="seed-grid">
                {seeds.map((s, i) => (
                  <label key={i}>
                    候选 {i + 1}
                    <input
                      aria-label={'种子 ' + (i + 1)}
                      value={s}
                      inputMode="numeric"
                      maxLength={16}
                      onChange={(e) => setSeeds(seeds.map((v, j) => (j === i ? e.target.value : v)))}
                    />
                  </label>
                ))}
              </div>
              <p>仅改变种子。建议单卡使用串行。并发会同时提交多条任务，模型服务决定实际并行数量。</p>
            </>
          ) : (
            <div className="studio-card variant-confirm">
              <strong>
                将向 {config?.model || health?.model || '默认模型'} 提交 {seeds.length} 条任务
              </strong>
              <p>
                {config?.base}　·　{parallel === 1 ? '逐条生成' : parallel + ' 路并发'}　·　合计{' '}
                {seeds.length * input.duration} 秒视频
              </p>
              <p>种子　{seeds.join(' · ')}</p>
              <p>每条都会占用算力。提交前自动保存整集快照。已有成片会保持选中，完成后可在这里选版。</p>
            </div>
          )}
          {!!repeated.length && (
            <p className="studio-note">种子 {repeated.join('、')} 已用相同输入生成过，可返回换种子。</p>
          )}
          {issue && <p className="studio-error">{issue}</p>}
          {unresolved && (
            <button className="minor" onClick={() => open({ type: 'history', id })}>
              有未确认的任务，先查看生成记录
            </button>
          )}
          {busy && !action.working && (
            <p className="studio-note">工作区有进行中的任务，请等队列结束后再试。</p>
          )}
          {!ready && (
            <button className="minor" onClick={() => open({ type: 'settings' })}>
              请先检查模型连接
            </button>
          )}
          <div className="studio-line">
            <small>
              {action.working
                ? '正在提交，请稍候…'
                : seeds.length + ' 条候选 · 共 ' + seeds.length * input.duration + ' 秒'}
            </small>
            <div className="row">
              {preview && (
                <button className="minor" disabled={action.working} onClick={() => review(undefined)}>
                  返回调整
                </button>
              )}
              <button
                disabled={
                  !!issue || !!busy || action.working || !!unresolved || !config || (!!preview && !ready)
                }
                className="primary"
                onClick={() =>
                  preview
                    ? submit()
                    : config &&
                      review({
                        id: uid(),
                        endpoint: config.base,
                        model: config.model,
                        items: [{ nodeId: id, expected: input }],
                        variants: { seeds: numbers, parallel },
                      })
                }
              >
                {preview ? '确认生成 ' + seeds.length + ' 条' : '预检试片'}
                <ArrowRight />
              </button>
            </div>
          </div>
        </>
      )}
    </>
  )
}

const tools = {
  snapshots: { title: t('整集快照', 'Snapshots'), icon: History, component: Snapshots },
  storage: { title: '素材空间', icon: HardDrive, component: Storage },
  frame: { title: '视频取帧', icon: Camera, component: Frames },
  variants: { title: '多种子试片', icon: Layers, component: Variants },
}
export default function StudioTools(props: Props) {
  const type = props.panel.type as keyof typeof tools
  const { title, icon: Icon, component: Component } = tools[type]
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.close()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={'dialog studio-tool studio-' + type}
      >
        <header>
          <div className="row">
            <Icon />
            {title}
          </div>
          <Button title={t('关闭', 'Close')} onClick={props.close}>
            <X />
          </Button>
        </header>
        <div className="panel-body">
          <Component {...props} />
        </div>
      </section>
    </div>
  )
}
