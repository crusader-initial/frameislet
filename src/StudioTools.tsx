import { providerFor } from '../shared/providers.mjs'
import { msr, msrQuality } from './ltx'
import { team, teamFetch } from './team'
import { t, statusLabel } from './language'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArchiveRestore,
  Camera,
  Download,
  HardDrive,
  History,
  LoaderCircle,
  Plus,
  RefreshCw,
  X,
  Layers,
  Image as Photo,
  Video,
  Music,
  ListVideo,
} from 'lucide-react'
import { Studio, Button, Thumb, renderDuration, renderRatio } from './Nodes'
import { TrialSetup } from './TrialSetup'
import { TrialMatrix } from './TrialMatrix'
import { assemble, inputs } from '../shared/graph.mjs'
import { inputChanges } from '../shared/takes.mjs'
import { timeline } from '../shared/timeline.mjs'
import {
  api,
  batchActive,
  download,
  loadOrder,
  upload,
  type Asset,
  type BatchRequest,
  type BatchItem,
  type Connection,
  type Health,
  type Info,
  type Overlay,
  type Run,
} from './model'
import './studio-tools.css'
import { SnapshotDiff } from './SnapshotDiff'
import RestoreShot from './RestoreShot'
import { RepairFiles, type MissingFile } from './StorageWarnings'
import { DiskSpace, diskBytes as bytes } from './DiskSpace'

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
        {statusLabel(err)}
      </p>
    ),
  }
}
type Snapshot = { id: string; name: string; created: number; shots: number; clips: number; source: string }
type RestoreImpact = {
  revision: number
  missing?: MissingFile[]
  images: { title: string; kind: '新增' | '移除' | '修改'; removed: number }[]
}
function Snapshots({ load }: Props) {
  const { graph, flush, busy } = useContext(Studio)
  const [rows, list] = useState<Snapshot[]>()
  const [name, set] = useState('')
  const [confirm, ask] = useState<Snapshot & RestoreImpact>()
  const [compare, show] = useState(false)
  const [single, selectSingle] = useState<Snapshot>()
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
  function preview(row: Snapshot) {
    void action.run(async () => {
      const impact = await api<RestoreImpact>('snapshots/preview', { ...(await body()), id: row.id })
      ask({ ...row, ...impact })
    })
  }
  function restore() {
    if (!confirm || confirm.missing?.length) return
    void action.run(async () => {
      const params = await body()
      if (params.revision !== confirm.revision) {
        ask(undefined)
        throw Error(
          t('画布已变化，请重新检查恢复范围。', 'The canvas has changed. Review the restore again.'),
        )
      }
      const res = await api<{ id: string; order: string[] }>('snapshots/restore', {
        ...params,
        id: confirm.id,
      })
      await load(
        res.id,
        t(
          '已恢复「' + confirm.name + '」，恢复前的进度也已保存',
          'Restored “' + confirm.name + '”. Earlier progress was saved.',
        ),
      )
    })
  }
  if (single) return <RestoreShot entry={single} load={load} back={() => selectSingle(undefined)} />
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
              '系统会先备份整个画布。恢复后，保留的镜头仍能切换视频版本。图像卡会回到快照当时的状态，之后生成的图片可从恢复前的备份找回。',
              'A backup is saved first. Retained shots keep their video takes. Image cards revert to the snapshot. Later images remain in the backup.',
            )}
          </p>
          {confirm.images.length > 0 && (
            <details open className="restore-images">
              <summary>
                {t(
                  '将影响 ' + confirm.images.length + ' 张图像卡',
                  'Affected image cards · ' + confirm.images.length,
                )}
              </summary>
              <ul>
                {confirm.images.map((card, i) => (
                  <li key={i}>
                    {t(card.kind, { 新增: 'Added', 移除: 'Removed', 修改: 'Modified' }[card.kind])} ·{' '}
                    {card.title}
                    {card.removed > 0 && (
                      <strong>
                        {t(
                          ' · ' + card.removed + ' 版将移至备份',
                          ' · ' + card.removed + ' versions moved to backup',
                        )}
                      </strong>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {!!confirm.missing?.length && (
            <RepairFiles missing={confirm.missing} recheck={() => preview(confirm)} />
          )}
          <div className="row">
            <button className="minor" disabled={action.working} onClick={() => ask(undefined)}>
              {t('取消', 'Cancel')}
            </button>
            <button
              className="primary"
              disabled={!!busy || action.working || !!confirm.missing?.length}
              onClick={restore}
            >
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
      <p className="studio-note">
        {t(
          '编辑时每 15 分钟至多备份一次，保留最近 10 份自动历史。手动快照和恢复前备份会单独保留。',
          'Before editing, up to one backup every 15 minutes. The last 10 automatic copies are kept separately from named and recovery snapshots.',
        )}
      </p>
      {rows?.length === 0 && (
        <div className="studio-empty">
          <History />
          {t(
            '尚无快照。批量生成和组合试片前会自动保存。',
            'No snapshots yet. One is saved automatically before batch renders and trials.',
          )}
        </div>
      )}
      {rows?.map((r) => (
        <div key={r.id} className="snapshot-row">
          <span className={'studio-icon ' + r.source}>
            <History />
          </span>
          <div>
            <strong>
              {r.source === 'periodic' ? r.name.replace('自动历史', t('自动历史', 'Edit history')) : r.name}
            </strong>
            <small>
              {when(r.created)} · {r.clips} / {r.shots} {t('镜有成片', 'ready')}
            </small>
          </div>
          <button
            className="minor"
            disabled={!r.shots || action.working || !!busy || !!confirm}
            onClick={(e) => {
              selectSingle(r)
              e.currentTarget.closest('.panel-body')?.scrollTo(0, 0)
            }}
          >
            {t('单镜恢复', 'One shot')}
          </button>
          <button
            className="minor"
            disabled={action.working || !!busy || !!confirm}
            onClick={(e) => {
              preview(r)
              e.currentTarget.closest('.panel-body')?.scrollTo(0, 0)
            }}
          >
            {t('恢复整集', 'Whole episode')}
          </button>
        </div>
      ))}
    </>
  )
}

type MediaReport = {
  exports: number
  quota: { availableBytes: number | null; limitBytes: number | null }
  items: { id: string; bytes: number; missing: boolean; refs: string[] }[]
}
function Storage({ add, refresh }: Props) {
  const { flush, assets, open } = useContext(Studio)
  const [report, set] = useState<MediaReport>()
  const [filter, select] = useState('all')
  const [search, query] = useState('')
  const [limit, more] = useState(40)
  const action = useAction()
  const scan = () =>
    action.run(async () => {
      await flush()
      await refresh()
      set(await api<MediaReport>('storage'))
    })
  useEffect(() => {
    void scan()
  }, [])
  const items = useMemo(
    () =>
      report?.items.map((item) => ({
        ...item,
        refs: item.refs.map((ref) => ref.replace(/^[^·]+(?= · )/, (name) => statusLabel(name))),
      })) || [],
    [report],
  )
  const index = new Map(assets.map((a) => [a.id, a]))
  const sum = (list: typeof items) => list.reduce((s, a) => s + a.bytes, 0)
  const total = sum(items)
  const unused = items.filter((a) => !a.refs.length && !a.missing)
  const kinds = [
    { key: 'video', label: t('视频', 'Video'), icon: Video },
    { key: 'image', label: t('图片', 'Images'), icon: Photo },
    { key: 'audio', label: t('音频', 'Audio'), icon: Music },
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
      <DiskSpace />
      <div className="disk-summary">
        <div className="studio-line">
          <strong>
            {t('我的素材 ·', 'My media ·')} {bytes(total)}
          </strong>
          <button className="minor" disabled={action.working} onClick={scan}>
            <RefreshCw />
            {t('重新扫描', 'Rescan')}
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
            {team.mode === 'team' && report.quota && (
              <>
                {t('个人素材配额', 'Personal media quota')}{' '}
                {report.quota.limitBytes
                  ? bytes(report.quota.availableBytes ?? 0) +
                    t(' 可用 / ', ' free / ') +
                    bytes(report.quota.limitBytes)
                  : t('不限额', 'Unlimited')}
                {' · '}
              </>
            )}
            {t('未引用', 'Unused')} {unused.length}{' '}
            {t('份，共', unused.length === 1 ? 'file totaling' : 'files totaling')} {bytes(sum(unused))}
          </p>
        )}
        {!!report?.exports && (
          <small>
            {t('另有导出文件', 'Exports use another')} {bytes(report.exports)}
            {t('，单独存放。', ', stored separately.')}
          </small>
        )}
      </div>
      <p>
        {t(
          '统计我的所有画布，同一份素材只计一次。已检查画布、生成记录、快照、模板和未结束的队列。未引用的素材仍留在库中。',
          'Each file is counted once across your canvases. References include renders, snapshots, templates and unfinished queues. Unused files stay in your library.',
        )}
      </p>
      {action.alert}
      <div className="disk-filters">
        <div className="studio-tabs">
          {[
            ['all', t('全部', 'All')],
            ['unused', t('未引用', 'Unused')],
            ...kinds.map((k) => [k.key, k.label]),
          ].map(([k, label]) => (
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
          ))}
        </div>
        <input
          type="search"
          placeholder={t('搜索名称或引用来源', 'Search names or references')}
          aria-label={t('搜索名称或引用来源', 'Search names or references')}
          value={search}
          onChange={(e) => {
            query(e.target.value)
            more(40)
          }}
        />
      </div>
      <small>
        {action.working
          ? t('正在扫描…', 'Scanning…')
          : visible.length +
            t(' 份 · ', visible.length === 1 ? ' file · ' : ' files · ') +
            bytes(sum(visible)) +
            t(' · 从大到小', ' · Largest first')}
      </small>
      {visible.slice(0, limit).map((item) => {
        const a = index.get(item.id)
        if (!a) return null
        return (
          <div className="disk-item" key={item.id}>
            <button
              title={t('预览素材', 'Preview media')}
              className="disk-thumb"
              disabled={item.missing}
              onClick={() => open({ type: 'media', id: a.id })}
            >
              {!item.missing && <Thumb asset={a} />}
            </button>
            <div>
              <strong title={a.name}>{a.name}</strong>
              {item.missing ? (
                <small>{t('文件缺失', 'File missing')}</small>
              ) : item.refs.length ? (
                <details>
                  <summary>
                    {item.refs.length}{' '}
                    {t('处引用 ·', item.refs.length === 1 ? 'reference ·' : 'references ·')} {item.refs[0]}
                  </summary>
                  {item.refs.map((r) => (
                    <small key={r}>{r}</small>
                  ))}
                </details>
              ) : (
                <small>{t('未引用', 'Unused')}</small>
              )}
            </div>
            <b>{bytes(item.bytes)}</b>
            <Button
              title={t('下载素材', 'Download media')}
              disabled={item.missing}
              onClick={() => download(a.url, a.name)}
            >
              <Download />
            </Button>
            <Button
              title={t('加入当前画布', 'Add to this canvas')}
              disabled={item.missing}
              onClick={() => add(a)}
            >
              <Plus />
            </Button>
          </div>
        )
      })}
      {visible.length > limit && (
        <button className="minor block" onClick={() => more(limit + 40)}>
          {t('显示更多', 'Show more')}
        </button>
      )}
      {!action.working && !visible.length && report && (
        <div className="studio-empty">{t('没有符合条件的素材', 'No matching media')}</div>
      )}
    </>
  )
}

type Frame = { file: File; url: string; index: number; count: number; time: number; name: string }
function Frames({ panel, add }: Props) {
  const { graph, assets, runs, shotRoute } = useContext(Studio)
  const video = useRef<HTMLVideoElement>(null)
  const asset = assets.find((a) => a.id === panel.id && a.kind === 'video')
  const shots = useMemo(
    () => timeline(graph, assets, runs, loadOrder(graph), 'all').shots,
    [graph, assets, runs],
  )
  const from = shots.findIndex((s) => s.id === panel.owner)
  const [target, choose] = useState(from >= 0 ? shots[from + 1]?.id || '' : '')
  const [frame, show] = useState<Frame>()
  const [position, select] = useState(panel.time === undefined ? 'last' : 'time')
  const [time, seek] = useState(panel.time || 0)
  const action = useAction()
  const { limits } = shotRoute(target)
  const refs = inputs(graph, target, assets, runs)
  const pictures = refs.filter((r) => r.kind === 'image').length
  const full =
    pictures >= limits.maxImages || refs.filter((r) => r.kind !== 'text').length >= limits.maxReferences
  const source = shots[from]?.title || asset?.title || t('视频', 'Video')
  useEffect(
    () => () => {
      if (frame) URL.revokeObjectURL(frame.url)
    },
    [frame],
  )
  function extract(pos: string, at = 0) {
    if (!asset) return
    video.current?.pause()
    select(pos)
    show(undefined)
    void action.run(async () => {
      const res = await teamFetch('/api/frame', {
        method: 'POST',
        headers: { 'X-Canvas': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetId: asset.id, position: pos, time: at }),
      })
      if (!res.ok) throw Error((await res.json()).error || t('取帧失败', 'Frame capture failed'))
      const index = Number(res.headers.get('x-frame-index')),
        count = Number(res.headers.get('x-frame-count')),
        time = Number(res.headers.get('x-frame-time'))
      const name =
        source.slice(0, 45) +
        ' · ' +
        (pos === 'first'
          ? t('首帧', 'First frame')
          : pos === 'last'
            ? t('尾帧', 'Last frame')
            : time.toFixed(3) + t(' 秒', ' s'))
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
  if (!asset) return <p>{t('找不到当前视频。', 'This video is unavailable.')}</p>
  const current = () => extract('time', video.current?.currentTime ?? time)
  return (
    <>
      <div className="studio-line">
        <strong>{source}</strong>
        <small>
          {asset.width} × {asset.height} · {asset.duration?.toFixed(2)} {t('秒', 's')}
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
          <small>
            {t('拖动视频进度条定位 ·', 'Drag the video seek bar to choose a frame ·')} {time.toFixed(3)}{' '}
            {t('秒', 's')}
          </small>
        </div>
        <div>
          <div className="frame-preview">
            {frame ? (
              <img alt={t('取帧预览', 'Frame preview')} src={frame.url} />
            ) : action.working ? (
              <LoaderCircle className="spin" />
            ) : (
              t('等待取帧', 'Waiting for frame')
            )}
          </div>
          <small>
            {frame
              ? t('第 ', 'Frame ') +
                (frame.index + 1) +
                ' / ' +
                frame.count +
                t(' 帧 · ', ' · ') +
                frame.time.toFixed(3) +
                t(' 秒 · PNG', ' s · PNG')
              : t('取帧预览', 'Frame preview')}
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
              {[t('首帧', 'First frame'), t('尾帧', 'Last frame'), t('截取当前帧', 'Current frame')][i]}
            </button>
          ))}
        </div>
        <button
          className="minor"
          disabled={!frame}
          onClick={() => frame && download(frame.url, frame.name + '.png')}
        >
          <Download />
          {t('下载 PNG', 'Download PNG')}
        </button>
      </div>
      <label className="studio-label">
        {t('添加到', 'Add to')}
        <select
          aria-label={t('取帧目标', 'Frame destination')}
          value={target}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">{t('仅添加图片到画布', 'Add image to canvas only')}</option>
          {shots.map((s, i) => (
            <option value={s.id} key={s.id}>
              {s.title}
              {from >= 0 && i === from + 1 ? t(' · 下一镜', ' · Next shot') : ''}
            </option>
          ))}
        </select>
      </label>
      {full ? (
        <p className="studio-error">
          {t(
            '目标镜头已达到参考数量上限，请换一镜或仅添加图片。',
            'This shot has reached its reference limit. Choose another shot or add the image to the canvas.',
          )}
        </p>
      ) : (
        <p>
          {target
            ? t('作为图', 'Connect as 图') +
              (pictures + 1) +
              t(' 接入，保留原有提示词和参考顺序。', '. Keep the prompt and existing reference order. ')
            : ''}
          {t(
            '生成时作为普通图片参考。工程包会包含来源视频。',
            'This frame works like any image reference. Project exports include the source video.',
          )}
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
        {target ? t('添加并连接镜头', 'Add and connect') : t('添加到画布', 'Add to canvas')}
      </button>
    </>
  )
}

function Variants({ panel, start, adopt, refresh }: Props) {
  const {
    graph,
    assets,
    runs,
    takes,
    busy,
    queue,
    open,
    videoRevision,
    shotRoute,
    videoConnection: workspace,
  } = useContext(Studio)
  const shots = timeline(graph, assets, runs, loadOrder(graph), 'all').shots
  const last = queue?.projectId === graph.id && queue.variants ? queue : undefined
  const [id, pick] = useState(
    () => shots.find((s) => s.id === (panel.id || last?.items[0].nodeId))?.id || shots[0]?.id || '',
  )
  const shot = shots.find((s) => s.id === id)
  const take = takes.get(id)
  const { videoConnection, protocol, health } = shotRoute(id)
  const input = shot && assemble(graph, id, assets, runs, protocol)
  const config = videoConnection
    ? { base: videoConnection.base || '', model: videoConnection.model || '', connection: videoConnection }
    : undefined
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
    review(undefined)
  }, [videoRevision, videoConnection?.id])
  const profile = providerFor(config?.connection.protocol)
  const hasSeed =
    providerFor(
      current?.items[0]?.connection?.protocol ??
        current?.protocol ??
        runs.find((r) => r.queueId === group)?.protocol,
    )?.seed !== false
  const historyItems = new Map<number, BatchItem>()
  for (const run of runs.filter((r) => r.nodeId === id && r.queueId === group && r.variant).reverse()) {
    const status = run.status === 'completed' ? 'completed' : 'failed'
    historyItems.set(run.cell?.index ?? run.input.seed, {
      cell: run.cell,
      nodeId: id,
      title: shot?.title || '',
      duration: run.audioSeconds ?? run.input.duration,
      dependsOn: [],
      seed: run.input.seed,
      jobId: run.id,
      status,
      jobStatus: run.status,
      progress: run.progress,
      error: run.error,
    })
  }
  const candidates =
    current?.items ||
    Array.from(historyItems.values()).sort((a, b) => (a.cell?.index || 0) - (b.cell?.index || 0))
  if (!input || !shot)
    return <p>{t('请先在画布添加视频生成镜头。', 'Add a video shot to the canvas first.')}</p>
  function changeOwner(next: string) {
    pick(next)
    review(undefined)
    select(next === last?.items[0].nodeId ? last.id : '')
  }
  function submit() {
    if (!preview || !workspace) return
    if (inputChanges(preview.items[0].expected, input!, preview.connection.protocol).length) {
      review(undefined)
      action.error(t('镜头输入有变化，请重新预检', 'Shot inputs changed. Run preflight again.'))
      return
    }
    void action.run(async () => {
      await start({
        ...preview,
        connection: workspace,
        endpoint: workspace.base || '',
        model: workspace.model || '',
      })
      select(preview.id)
      review(undefined)
    })
  }
  const waiting = !!group && !candidates.length
  return (
    <>
      <div className="variant-toolbar">
        <select
          aria-label={t('试片镜头', 'Trial shot')}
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
            aria-label={t('试片批次', 'Trial batch')}
            disabled={action.working}
            value={group}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">{t('新建试片', 'New trials')}</option>
            {groups.map((k) => (
              <option key={k} value={k}>
                {last?.id === k && batchActive(last) ? t('进行中 · ', 'Running · ') : ''}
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
                  ? t('试片已暂停', 'Trials paused')
                  : t('试片进行中', 'Rendering trials')
                : waiting
                  ? t('正在核对提交结果', 'Checking submission')
                  : t('候选成片', 'Candidates')}{' '}
              · {candidates.filter((c) => c.status === 'completed').length} / {candidates.length}
            </strong>
            <div className="row">
              {current && active && (
                <button className="minor" onClick={() => open({ type: 'queue' })}>
                  <ListVideo />
                  {t('管理队列', 'Manage queue')}
                </button>
              )}
              {!active && (
                <button
                  className="minor"
                  onClick={() => {
                    select('')
                  }}
                >
                  <Plus />
                  {t('新建试片', 'New trials')}
                </button>
              )}
            </div>
          </div>
          {waiting && (
            <button className="minor" onClick={() => void action.run(refresh)}>
              {t('刷新状态', 'Refresh')}
            </button>
          )}
          <TrialMatrix
            key={id + '-' + group}
            items={candidates}
            variants={current?.variants}
            nodeId={id}
            adopt={adopt}
          />
          <div className="studio-line">
            <p>
              {!hasSeed
                ? t(
                    '采用后更新当前成片，保留其他输入和所有版本。',
                    'Choosing a candidate updates the selected take. All inputs and versions stay intact.',
                  )
                : t(
                    '采用后更新当前成片和种子，保留其他输入和所有版本。',
                    'Choosing a candidate updates the selected take and seed. Other inputs and all versions stay intact.',
                  )}
            </p>
            <button
              className="minor"
              disabled={(take?.versions.length || 0) < 2}
              onClick={() => open({ type: 'compare', id })}
            >
              {t('双版本对比', 'Compare versions')}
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
                {renderRatio(config?.connection.protocol, input.ratio)} ·{' '}
                {renderDuration({ protocol: config?.connection.protocol, input }, assets)} ·{' '}
                {config?.connection.protocol === msr
                  ? msrQuality(input.resolution) + ' · '
                  : !profile && (
                      <>
                        {input.steps} {t('步', 'steps')} ·{' '}
                      </>
                    )}
                {input.files.length} {t('份参考', input.files.length === 1 ? 'reference' : 'references')}
              </strong>
              <details>
                <summary>{t('核对提示词和参考素材', 'Check prompt and references')}</summary>
                <p>{input.prompt}</p>
                {input.files.map((f) => (
                  <small key={f.label}>
                    {f.label} · {f.title}
                  </small>
                ))}
              </details>
            </section>
          </div>
          <TrialSetup
            key={id + videoConnection?.id}
            id={id}
            input={input}
            config={config}
            health={health}
            preview={preview}
            review={review}
            working={action.working}
            submit={submit}
          />
        </>
      )}
    </>
  )
}

const tools = {
  snapshots: { title: t('整集快照', 'Snapshots'), icon: History, component: Snapshots },
  storage: { title: t('素材空间', 'Storage'), icon: HardDrive, component: Storage },
  frame: { title: t('视频取帧', 'Capture frame'), icon: Camera, component: Frames },
  variants: { title: t('组合试片', 'Trial matrix'), icon: Layers, component: Variants },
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
