import { t, shotUnit, statusLabel } from './language'
import { useContext, useEffect, useMemo, useState, useRef } from 'react'
import {
  ArrowLeft,
  Dices,
  CheckCircle2,
  CircleAlert,
  ListVideo,
  Pause,
  Play,
  RefreshCw,
  Square,
  X,
  LoaderCircle,
  ChevronRight,
  Layers3,
  Timer,
  Link2,
} from 'lucide-react'
import { output, uid } from '../shared/graph.mjs'
import { providerFor } from '../shared/providers.mjs'
import { confirmExternal, externalVideo } from './VideoChoice'
import { planQueue } from '../shared/queue.mjs'
import { describeRun, unresolvedRun } from '../shared/generation.mjs'
import {
  api,
  batchActive,
  getAsset,
  type Batch,
  type BatchItem,
  type BatchRequest,
  type Health,
  type Connection,
  type Input,
} from './model'
import { Button, Studio, Thumb } from './Nodes'
import { clock } from './Scenes'
import './queue.css'
import { BatchEdit } from './BatchEdit'
import { trialEstimate } from '../shared/trials.mjs'
import { batchEstimate } from '../shared/batch-edit.mjs'
import type { Graph } from './model'

type Props = {
  ids?: string[]
  apply: (next: Graph, msg: string) => void
  close: () => void
  start: (body: BatchRequest) => Promise<void>
  refresh: () => Promise<void>
  health?: Health
  changeProject: (id: string) => void
}
type Plan = {
  match?: string
  other?: string
  nodeId: string
  title: string
  duration: number
  dependsOn: string[]
  expected: Input
  error: string
}
type Settings = { base: string; model: string; connection: Connection }
type Control = 'pause' | 'resume' | 'skip' | 'stop' | 'retry'
const queueState = {
  running: t('正在生成', 'Rendering'),
  paused: t('已暂停', 'Paused'),
  stopping: t('等待当前镜头完成', 'Finishing current shot'),
  stopped: t('已停止', 'Stopped'),
  completed: t('队列结束', 'Queue complete'),
}
const stepState = {
  waiting: t('待执行', 'Waiting'),
  running: t('生成中', 'Rendering'),
  completed: t('已完成', 'Done'),
  failed: t('需处理', 'Check'),
  skipped: t('已跳过', 'Skipped'),
}
const errorText = (e: unknown) =>
  e instanceof Error
    ? statusLabel(e.message)
    : t('操作失败，请检查画布服务', 'Action failed. Check the canvas service.')
const confirmation = {
  stop: t(
    '将清空后续待执行镜头。当前已提交任务会继续查询，已生成的视频会保留。',
    'Clear all waiting shots? The submitted job will still be tracked. Completed videos will be kept.',
  ),
  skip: t('跳过此镜头和队列中依赖它的后续镜头？', 'Skip this shot and all queued shots that depend on it?'),
  retry: t(
    '将重新提交这个镜头并继续剩余队列，可能再次消耗模型算力。',
    'Resubmit this shot and resume the queue? This may use additional compute.',
  ),
}

export function Queue({ ids, apply, close, start, refresh, health, changeProject }: Props) {
  const { graph, runs, assets, busy, queue, open, offline, takes, chooseVideo, videoRevision } =
    useContext(Studio)
  const [config, setConfig] = useState<Settings>()
  const [err, setError] = useState('')
  const [working, wait] = useState(false)
  const locked = useRef(false)
  const [last, showLast] = useState(false)
  const [confirm, ask] = useState<{ action: 'skip' | 'retry' | 'stop'; item?: BatchItem }>()
  const [preview, setPreview] = useState<{ plan: Plan[]; config: Settings; id: string }>()
  const [picked, pick] = useState(
    () =>
      new Set(
        ids ??
          graph.nodes
            .filter((n) => n.data.kind === 'generate' && n.selected && !n.data.usage)
            .map((n) => n.id),
      ),
  )
  const [scope, filter] = useState('')
  const running = batchActive(queue)
  const tracking = !!queue && (running || last)
  const same = queue?.projectId === graph.id
  const shots = useMemo(() => {
    const results = new Map(graph.nodes.filter((n) => n.data.owner).map((n) => [n.data.owner, n.data]))
    return graph.nodes
      .filter((n) => n.data.kind === 'generate')
      .sort(
        (a, b) =>
          (a.data.scene?.index ?? Infinity) - (b.data.scene?.index ?? Infinity) ||
          (a.data.shot?.start ?? Infinity) - (b.data.shot?.start ?? Infinity),
      )
      .map((n, i) => {
        const result = results.get(n.id)
        const done = result && getAsset(assets, output(result, runs)?.assetId || result.assetId)
        const media = graph.edges
          .filter((e) => e.target === n.id)
          .map((e) => graph.nodes.find((k) => k.id === e.source)?.data)
        const cover = media.find((r) => r?.kind === 'image')
        const title = n.data.title || t('未命名镜头', 'Untitled shot')
        return {
          id: n.id,
          number: i + 1,
          scene: n.data.scene,
          title:
            (n.data.usage === 'trial'
              ? t('【试验】', '[Trial] ')
              : n.data.usage === 'off'
                ? t('【停用】', '[Muted] ')
                : '') + title,
          usage: n.data.usage,
          cover: getAsset(assets, cover?.assetId) || done,
          done: !!done,
          fixed: !!result?.finalized,
          unresolved: unresolvedRun(runs, n.id),
          changed: !!takes.get(n.id)?.changes.length,
          steps: n.data.steps,
          duration: n.data.duration || 0,
          ratio: n.data.ratio,
        }
      })
  }, [graph, runs, assets, takes])
  const scenes = [...new Map(shots.filter((s) => s.scene).map((s) => [s.scene!.id, s.scene!.name])).entries()]
  const visible = shots.filter((s) => !scope || (s.scene?.id || '-') === scope)
  const chosen = shots.filter((s) => picked.has(s.id))
  const currentDuration = chosen.reduce((s, n) => s + n.duration, 0)
  const reruns = chosen.filter((s) => s.done).length
  const repeated = preview?.plan.filter((s) => s.match).length || 0
  const labels = new Map(shots.map((s) => [s.id, s.title]))
  const selectedErrors = preview?.plan.filter((p) => p.error).length || 0
  const pendingReview = chosen.filter((s) => s.unresolved)
  const provider = providerFor(config?.connection.protocol)
  const hasSeed = provider?.seed !== false
  const ready =
    config &&
    config.connection.revision === videoRevision &&
    health?.ok &&
    !health.changed &&
    health.endpoint === config.base &&
    health.connection?.revision === config.connection?.revision
  function excludeUnresolved() {
    const next = new Set(picked)
    for (const shot of pendingReview) next.delete(shot.id)
    pick(next)
    setPreview(undefined)
    setError('')
  }
  const configSeq = useRef(0)
  function init() {
    setError('')
    const seq = ++configSeq.current
    const onError = (e: unknown) => {
      if (seq === configSeq.current) setError(errorText(e))
    }
    void api<Settings>('settings')
      .then((next) => {
        if (seq === configSeq.current) setConfig(next)
      })
      .catch(onError)
    void refresh().catch(onError)
  }
  useEffect(() => {
    setPreview(undefined)
    setConfig(undefined)
    init()
    return () => {
      ++configSeq.current
    }
  }, [videoRevision])
  const firstPreview = useRef(!!ids?.length)
  useEffect(() => {
    if (!firstPreview.current || !config || tracking) return
    firstPreview.current = false
    preflight()
  }, [config, tracking])
  const estimate = batchEstimate(runs, config, chosen)
  const remaining =
    same && queue && !queue.variants && queue.status === 'running'
      ? batchEstimate(
          runs,
          { base: queue.endpoint, model: queue.model, protocol: queue.protocol },
          queue.items
            .filter((i) => i.status === 'waiting')
            .map((i) => shots.find((s) => s.id === i.nodeId) || {}),
        )
      : undefined
  const trialInput =
    same && queue?.variants && queue.status === 'running'
      ? runs.find((r) => r.queueId === queue.id)?.input
      : undefined
  const trialWait =
    trialInput && queue?.variants && config?.base === queue.endpoint && config.model === queue.model
      ? trialEstimate(
          runs,
          config.connection,
          trialInput,
          queue.items.filter((i) => i.status === 'waiting').length,
          queue.variants.parallel,
        )
      : undefined
  function preflight() {
    if (!config || !chosen.length) return
    try {
      const plan = planQueue(
        graph,
        chosen.map((n) => n.id),
        assets,
        runs,
        config.connection.protocol,
        config.connection.revision === health?.connection?.revision ? health?.limits : undefined,
      ) as Plan[]
      // A dependency uses a future clip, so its current bytes cannot establish a match.
      setPreview({
        plan: plan.map((s) => ({
          ...s,
          match: s.dependsOn.length ? undefined : takes.get(s.nodeId)?.matches.at(-1)?.label,
          other:
            !s.dependsOn.length && takes.get(s.nodeId)?.otherModel
              ? takes.get(s.nodeId)?.repeat?.label
              : undefined,
        })),
        config,
        id: uid(),
      })
      setError('')
    } catch (e) {
      setError(errorText(e))
    }
  }
  async function execute(fn: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    wait(true)
    setError('')
    ask(undefined)
    try {
      await fn()
    } catch (e) {
      setError(errorText(e))
    } finally {
      locked.current = false
      wait(false)
    }
  }
  function submit() {
    if (!preview || selectedErrors || pendingReview.length || !ready) return
    void execute(async () => {
      await start({
        id: preview.id,
        items: preview.plan.map(({ nodeId, expected }) => ({ nodeId, expected })),
        endpoint: preview.config.base,
        connection: preview.config.connection,
        model: preview.config.model,
      })
      setPreview(undefined)
      showLast(true)
      pick(new Set())
    })
  }
  function control(action: Control, item?: BatchItem) {
    if (!queue) return
    if (
      action === 'retry' &&
      !confirmExternal(
        {
          protocol: queue.protocol,
          external: queue.external ?? (queue.endpoint === config?.base && config.connection.external),
          model: queue.model,
          base: queue.endpoint,
        },
        1,
        item?.duration || 0,
      )
    )
      return
    void execute(async () => {
      await api<Batch>('queue/control', {
        id: queue.id,
        action,
        nodeId: item?.nodeId,
        jobId: item?.jobId,
        seed: item?.seed,
        cellIndex: item?.cell?.index,
      })
      showLast(true)
      await refresh()
    })
  }
  function choose(mode: 'pending' | 'all' | 'clear' | 'changed') {
    const next = new Set(picked)
    for (const s of visible)
      if (
        !s.usage &&
        (mode === 'all' || (mode === 'pending' && !s.done) || (mode === 'changed' && s.changed))
      )
        next.add(s.id)
      else next.delete(s.id)
    pick(next)
  }
  const completed = queue?.items.filter((i) => i.status === 'completed').length || 0
  const skipped = queue?.items.filter((i) => i.status === 'skipped').length || 0
  const runningItem = queue?.items.find((i) => i.status === 'running')
  const failure = queue?.items.find((i) => i.status === 'failed')
  const needsQuery = failure && ['uncertain', 'paused'].includes(failure.jobStatus || '')
  const needsDownload = failure?.jobStatus === 'download_failed'
  const leave = () => {
    if (!working) close()
  }
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) leave()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={t('批量生成', 'Batch')}
        className="dialog queue-dialog"
      >
        <header>
          <div className="row">
            <ListVideo />
            <strong>{t('批量生成', 'Batch')}</strong>
            <small>
              {tracking
                ? t('队列进度', 'Queue progress')
                : preview
                  ? t('02　确认输入', '02　Confirm inputs')
                  : t('01　选择镜头', '01　Choose shots')}
            </small>
          </div>
          <div className="row">
            {!tracking && !preview && (
              <button
                className="q-link"
                onClick={() => open({ type: 'variants', id: chosen.length === 1 ? chosen[0].id : undefined })}
              >
                <Dices />
                {t('组合试片', 'Trial matrix')}
              </button>
            )}
            {tracking && same && queue?.variants && (
              <button
                className="q-link"
                onClick={() => open({ type: 'variants', id: queue.items[0].nodeId })}
              >
                {t('查看候选', 'Candidates')} <ChevronRight />
              </button>
            )}
            {!tracking && queue && !preview && (
              <button className="q-link" onClick={() => showLast(true)}>
                {t('上次队列', 'Last queue')}
                <ChevronRight />
              </button>
            )}
            <Button title={t('关闭', 'Close')} onClick={leave}>
              <X />
            </Button>
          </div>
        </header>
        {tracking && queue ? (
          <div className="q-tracking">
            <div className="q-progress">
              <div className="row">
                <b>{queueState[queue.status]}</b>
                <span>{queue.projectName}</span>
                <strong>
                  {completed} / {queue.items.length} {t('完成', 'Done')}
                </strong>
              </div>
              <progress max={queue.items.length} value={completed + skipped} />
              <div className="row">
                <small>
                  {queue.model || t('服务默认模型', 'Default model')} · {queue.endpoint}
                </small>
                {skipped > 0 && (
                  <small>
                    {t('跳过', 'Skipped')} {skipped} {shotUnit(skipped)}
                  </small>
                )}
              </div>
              {remaining && (
                <small>
                  {t('排队中镜头预计还需', 'Estimated wait')} {clock(remaining.seconds)}
                  {t('，不含正在执行的镜头', ' excluding the current shot')}
                </small>
              )}
              {!!trialWait?.waitSeconds && !!trialWait.serialSeconds && (
                <small>
                  {t('待提交试片预计还需 ', 'Estimated time for waiting trials ')}
                  {clock(trialWait.waitSeconds)}
                  {trialWait.waitSeconds !== trialWait.serialSeconds &&
                    ' – ' + clock(trialWait.serialSeconds)}
                  {t('，不含执行中的任务', ' excluding running jobs')}
                </small>
              )}
              {!same && (
                <button className="q-link" onClick={() => changeProject(queue.projectId)}>
                  {t('切换到该项目', 'Switch to this project')}
                  <ChevronRight />
                </button>
              )}
            </div>
            <div className="q-list" key="track">
              {queue.items.map((item, i) => {
                const info =
                  item.jobStatus && ['running', 'failed'].includes(item.status)
                    ? describeRun(
                        runs.find((r) => r.id === item.jobId) || {
                          status: item.jobStatus,
                          teamWaiting: item.teamWaiting,
                          teamPosition: item.teamPosition,
                          progress: item.progress,
                          error: item.error,
                        },
                        offline,
                      )
                    : undefined
                return (
                  <div key={item.nodeId + '-' + i} className={'q-row track ' + item.status}>
                    <span className="q-index">{String(i + 1).padStart(2, '0')}</span>
                    <div className="q-description">
                      <strong>{item.title}</strong>
                      <small>
                        {item.cell && `P${item.cell.promptIndex + 1} · I${item.cell.imageIndex + 1} · `}
                        {item.seed !== undefined && providerFor(queue.protocol)?.seed !== false
                          ? t('种子 ', 'Seed ') + item.seed + ' · '
                          : ''}
                        {item.duration} {t('秒', 's')}{' '}
                        {item.dependsOn.length > 0
                          ? t('· 依赖 ', '· Depends on ') +
                            item.dependsOn.length +
                            ' ' +
                            shotUnit(item.dependsOn.length)
                          : ''}
                      </small>
                      {info && (
                        <small>
                          {statusLabel(info.title)} · {statusLabel(info.hint)}
                        </small>
                      )}
                      {item.error &&
                        (info ? (
                          <details className="q-warning">
                            <summary>{t('查看原因', 'Details')}</summary>
                            {statusLabel(item.error)}
                          </details>
                        ) : (
                          <p className="q-warning">{statusLabel(item.error)}</p>
                        ))}
                    </div>
                    <span className="q-state">
                      {item.status === 'running' && <LoaderCircle className="spin" />}
                      {item.status === 'completed' && <CheckCircle2 />}
                      {item.status === 'failed' && <CircleAlert />}
                      {statusLabel(info?.label) || stepState[item.status]}
                      {info?.progress !== undefined && ' ' + info.progress + '%'}
                    </span>
                    {same && item.jobId && (
                      <button className="q-link" onClick={() => open({ type: 'history', id: item.nodeId })}>
                        {t('记录', 'History')}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
            <footer>
              {queue.error && queue.error !== failure?.error && (
                <div className="q-warning">{statusLabel(queue.error)}</div>
              )}
              {needsQuery && (
                <div className="q-warning">
                  {t(
                    '请在对应镜头的生成记录中核对任务 ID 并恢复查询，避免重复提交。',
                    'Check the job ID in the shot history and resume tracking before submitting again.',
                  )}
                </div>
              )}
              {err && (
                <div className="q-warning" role="alert">
                  {err}
                </div>
              )}
              {confirm && running ? (
                <div className="q-actions">
                  <small>{confirmation[confirm.action]}</small>
                  <button className="minor" onClick={() => ask(undefined)}>
                    {t('返回', 'Back')}
                  </button>
                  <button
                    disabled={working}
                    className="primary"
                    onClick={() => control(confirm.action, confirm.item)}
                  >
                    {t('确认', 'Confirm ')}
                    {confirm.action === 'stop'
                      ? t('停止', 'Stop')
                      : confirm.action === 'skip'
                        ? t('跳过', 'Skip')
                        : t('重试', 'Retry')}
                  </button>
                </div>
              ) : (
                <div className="q-actions">
                  {running ? (
                    <small>
                      {queue.status === 'paused'
                        ? runningItem
                          ? t('当前镜头会继续完成，后续暂停。', 'The queue will pause after this shot.')
                          : t('检查完毕后可继续执行。', 'Resume when ready.')
                        : t('关闭面板不影响后台执行。', 'The queue keeps running when you close this panel.')}
                    </small>
                  ) : (
                    <small>
                      {t(
                        '成片与参数保留在对应镜头的生成记录中。',
                        'Videos and settings are saved in each shot’s history.',
                      )}
                    </small>
                  )}
                  {running && queue.status !== 'stopping' && (
                    <button disabled={working} className="minor" onClick={() => ask({ action: 'stop' })}>
                      <Square />
                      {t('停止队列', 'Stop queue')}
                    </button>
                  )}
                  {queue.status === 'running' && (
                    <button className="primary" disabled={working} onClick={() => control('pause')}>
                      <Pause />
                      {t('暂停队列', 'Pause')}
                    </button>
                  )}
                  {queue.status === 'paused' && failure && (
                    <button
                      disabled={working}
                      className="minor"
                      onClick={() => ask({ action: 'skip', item: failure })}
                    >
                      {t('跳过', 'Skip')}
                    </button>
                  )}
                  {queue.status === 'paused' && needsDownload && failure && (
                    <button
                      className="primary"
                      disabled={working || !!runningItem || !health?.connection}
                      onClick={() => {
                        if (health?.changed) return chooseVideo()
                        void execute(async () => {
                          await api('resume', { id: failure.jobId, connection: health?.connection })
                          await refresh()
                        })
                      }}
                    >
                      {health?.changed
                        ? t('检查模型连接', 'Check connection')
                        : t('重新下载成片', 'Retry download')}
                    </button>
                  )}
                  {queue.status === 'paused' && failure && failure.retryable && !needsQuery && (
                    <button
                      className="primary"
                      disabled={working}
                      onClick={() => ask({ action: 'retry', item: failure })}
                    >
                      {t('重试此镜', 'Retry shot')}
                    </button>
                  )}
                  {queue.status === 'paused' && !failure && (
                    <button className="primary" disabled={working} onClick={() => control('resume')}>
                      <Play />
                      {t('继续队列', 'Resume')}
                    </button>
                  )}
                  {!running && (
                    <button
                      className="primary"
                      onClick={() => {
                        showLast(false)
                        setPreview(undefined)
                        ask(undefined)
                        init()
                      }}
                    >
                      {t('新建队列', 'New queue')}
                    </button>
                  )}
                </div>
              )}
            </footer>
          </div>
        ) : (
          <div className="q-compose">
            <div className="q-left">
              {!preview ? (
                <div className="q-tools">
                  {scenes.length > 0 ? (
                    <select
                      aria-label={t('筛选场次', 'Filter scenes')}
                      value={scope}
                      onChange={(e) => filter(e.target.value)}
                    >
                      <option value="">{t('全部场次', 'All scenes')}</option>
                      {scenes.map(([id, name]) => (
                        <option value={id} key={id}>
                          {name}
                        </option>
                      ))}
                      {shots.some((s) => !s.scene) && <option value="-">{t('未分场', 'Unassigned')}</option>}
                    </select>
                  ) : (
                    <b>
                      {shots.length} {shotUnit(shots.length, '个镜头')}
                    </b>
                  )}
                  <div className="spacer" />
                  {visible.some((s) => s.changed) && (
                    <button onClick={() => choose('changed')}>{t('选已改动', 'Changed')}</button>
                  )}
                  <button onClick={() => choose('pending')}>{t('选未完成', 'Unfinished')}</button>
                  <button onClick={() => choose('all')}>{t('全选', 'Select all')}</button>
                  <button onClick={() => choose('clear')}>{t('清空', 'Clear')}</button>
                </div>
              ) : (
                <div className="q-tools">
                  <button onClick={() => setPreview(undefined)} disabled={working}>
                    <ArrowLeft />
                    {t('调整选择', 'Edit selection')}
                  </button>
                  <div className="spacer" />
                  <small>{t('按依赖顺序执行', 'In dependency order')}</small>
                </div>
              )}
              <div className="q-list" key={preview ? 'preview' : 'choose'}>
                {preview
                  ? preview.plan.map((item, i) => (
                      <details className="q-inspect" key={item.nodeId}>
                        <summary>
                          <span className="q-index">{String(i + 1).padStart(2, '0')}</span>
                          <div className="q-description">
                            <strong>{item.title}</strong>
                            <small>
                              {hasSeed ? item.expected.ratio : t('跟随首帧', 'First frame')} · {item.duration}{' '}
                              {t('秒 ·', 's ·')}{' '}
                              {!provider && (
                                <>
                                  {item.expected.steps} {t('步 ·', 'steps ·')}{' '}
                                </>
                              )}
                              {item.expected.files.length}{' '}
                              {t('份参考', item.expected.files.length === 1 ? 'ref' : 'refs')}
                            </small>
                            {!!item.dependsOn.length && (
                              <small className="q-dep">
                                <Link2 />
                                {t('等待', 'Waiting for')}{' '}
                                {item.dependsOn.map((id) => labels.get(id)).join(t('、', ', '))}
                              </small>
                            )}
                            {item.error && <p className="q-warning">{statusLabel(item.error)}</p>}
                            {item.other && (
                              <small>
                                {t(
                                  '与 ' + item.other + ' 输入相同，模型或连接有变化或未记录。',
                                  'Inputs match ' +
                                    item.other +
                                    '. Model or connection differs or is unknown.',
                                )}
                              </small>
                            )}
                            {item.match && (
                              <p className="q-warning">
                                {t(`与 ${item.match} 输入相同`, `Same inputs as ${item.match}`)}
                                {hasSeed && (
                                  <>
                                    {' '}
                                    · {t('种子', 'Seed')} {item.expected.seed}
                                  </>
                                )}
                              </p>
                            )}
                          </div>
                          {item.error ? (
                            <CircleAlert className="q-warning" />
                          ) : (
                            <CheckCircle2 className="q-done" />
                          )}
                          <ChevronRight />
                        </summary>
                        <div className="q-full">
                          {hasSeed && (
                            <b>
                              {t('种子', 'Seed')} {item.expected.seed}
                            </b>
                          )}
                          {item.expected.files.map((f) => (
                            <p key={f.label}>
                              {f.label} · {f.title}
                              {!f.id ? t('（本批成片）', ' (new take)') : ''}
                            </p>
                          ))}
                          <p>{item.expected.prompt || t('没有提示词', 'No prompt')}</p>
                        </div>
                      </details>
                    ))
                  : visible.map((s, i) => (
                      <div key={s.id}>
                        {s.scene && visible[i - 1]?.scene?.id !== s.scene.id && <h4>{s.scene.name}</h4>}
                        <label className={'q-row ' + (picked.has(s.id) ? 'picked' : '')}>
                          <input
                            type="checkbox"
                            aria-label={t('选择 ', 'Select ') + s.title}
                            checked={picked.has(s.id)}
                            onChange={(e) => {
                              const next = new Set(picked)
                              if (e.target.checked) next.add(s.id)
                              else next.delete(s.id)
                              pick(next)
                            }}
                          />
                          <span className="q-cover">{s.cover ? <Thumb asset={s.cover} /> : <Layers3 />}</span>
                          <span className="q-description">
                            <strong>{s.title}</strong>
                            <small>
                              {hasSeed ? s.ratio : t('跟随首帧', 'First frame')} · {s.duration} {t('秒', 's')}
                              {!provider && (
                                <>
                                  {' '}
                                  · {s.steps} {t('步', 'steps')}
                                </>
                              )}
                            </small>
                          </span>
                          <small className={s.changed || s.unresolved ? 'q-warning' : s.done ? 'q-done' : ''}>
                            {s.unresolved
                              ? t('待核对', 'Check job')
                              : s.fixed
                                ? t('已定稿', 'Final')
                                : s.changed
                                  ? t('输入已改', 'Changed')
                                  : s.done
                                    ? t('有成片', 'Rendered')
                                    : t('未完成', 'Pending')}
                          </small>
                        </label>
                      </div>
                    ))}
                {shots.length === 0 && (
                  <div className="review-empty">
                    {t('请先在画布添加生成节点', 'Add a generator to the canvas first')}
                  </div>
                )}
              </div>
            </div>
            <aside className="q-summary">
              <strong>
                <Timer />
                {t('本批计划', 'Batch summary')}
              </strong>
              <div className="q-numbers">
                <div>
                  <b>{chosen.length}</b>
                  <small>{shotUnit(chosen.length, '个镜头')}</small>
                </div>
                <div>
                  <b>{clock(currentDuration)}</b>
                  <small>{t('目标片长', 'Duration')}</small>
                </div>
              </div>
              {estimate && (
                <small className="q-estimate">
                  {t('预计生成耗时', 'Est.')} {clock(estimate.seconds)} {t('· 参考同服务最近', '· Based on')}{' '}
                  {estimate.samples}{' '}
                  {t(
                    '次成功记录，实际耗时受负载影响',
                    (estimate.samples === 1 ? 'recent render.' : 'recent renders.') +
                      ' Time varies with load.',
                  )}
                </small>
              )}
              {!preview && (
                <BatchEdit key={videoRevision} ids={chosen.map((n) => n.id)} graph={graph} apply={apply} />
              )}
              <div className="q-provider">
                <strong>
                  <i className={'dot ' + (!ready ? 'off' : health?.configuredOnly ? 'vc-configured' : '')} />
                  {config?.model || health?.model || t('服务默认模型', 'Default model')}
                </strong>
                <small>
                  {config?.connection?.name} {config?.base || t('读取配置中…', 'Loading settings…')}
                </small>
                {externalVideo(config?.connection) && (
                  <small className="q-warning">
                    {ready && health?.configuredOnly && t('仅检查了配置 · ', 'Configuration checked only · ')}
                    {t('外部模型，可能按任务计费', 'External provider. Each job may incur charges.')}
                  </small>
                )}
                {!preview && ready && (
                  <button className="q-link" onClick={chooseVideo} disabled={working}>
                    {t('切换视频模型', 'Switch video model')}
                    <ChevronRight />
                  </button>
                )}
              </div>
              {!!pendingReview.length && (
                <div className="q-warning" role="alert">
                  {pendingReview.length}{' '}
                  {t(
                    '镜有待核对的任务，请恢复查询或下载，或将这些镜头移出本批。',
                    'shot(s) have unresolved jobs. Resume tracking or downloads, or exclude them.',
                  )}
                  <div className="q-actions">
                    <button
                      className="q-link"
                      onClick={() => open({ type: 'history', id: pendingReview[0].id })}
                    >
                      {t('核对旧任务', 'Review job')}
                    </button>
                    <button className="q-link" onClick={excludeUnresolved}>
                      {t('排除待核对', 'Exclude unresolved')}
                    </button>
                  </div>
                </div>
              )}
              {!!reruns && (
                <p className="q-warning">
                  {reruns} {t('镜已有成片。', 'already rendered. ')}
                  {chosen.some((s) => s.fixed)
                    ? chosen.filter((s) => s.fixed).length +
                      t(
                        ' 镜已定稿，只生成候选。其余镜头将采用新版本。',
                        ' finalized. Those get candidates only. Other shots use new takes.',
                      )
                    : t(
                        '重跑后跟随新版本，历史版本保留。',
                        'New takes become active. Earlier versions are kept.',
                      )}
                </p>
              )}
              {health?.modelListed === false && (
                <p className="q-warning">
                  {t(
                    '模型 ID 未在服务列表中，提交前请核对模型别名。',
                    'This model ID is not listed. Check the alias before submitting.',
                  )}
                </p>
              )}
              {!!repeated && (
                <p className="q-warning">
                  {t(
                    `${repeated} 镜与历史版本输入相同，可能重复生成。可返回调整选择。`,
                    `Repeated inputs for ${repeated} ${shotUnit(repeated)}. Review to avoid duplicate renders.`,
                  )}
                </p>
              )}
              {preview ? (
                <p>
                  {pendingReview.length
                    ? t('核对后请重新预检。', 'Check the batch again after review.')
                    : selectedErrors
                      ? t(
                          `请返回画布修复 ${selectedErrors} 个镜头的输入后再预检。`,
                          `Fix inputs on ${selectedErrors} ${shotUnit(selectedErrors)} before checking again.`,
                        )
                      : t(
                          '确认后将向上方服务发送所选素材和提示词，并占用推理资源。已定稿的上游仍用定稿，其他选中的上游使用本批新成片。',
                          'Rendering sends media and prompts to this service and uses compute. Linked shots use final takes where set and new takes otherwise.',
                        )}
                </p>
              ) : (
                <p>
                  {t(
                    '按场次与依赖顺序逐镜生成。失败时暂停，关闭网页后本机服务仍会继续。',
                    'Renders follow scene and dependency order. The queue pauses on errors and keeps running if you close this page.',
                  )}
                </p>
              )}
              <div className="spacer" />
              {err && (
                <div className="q-warning" role="alert">
                  {err}
                  <button
                    className="q-link"
                    onClick={() => {
                      setPreview(undefined)
                      init()
                    }}
                  >
                    <RefreshCw />
                    {t('刷新', 'Refresh')}
                  </button>
                </div>
              )}
              {!ready && config && (
                <button className="q-link" onClick={chooseVideo}>
                  {t('检查模型连接', 'Check connection')}
                  <ChevronRight />
                </button>
              )}
              {busy && !working && (
                <small>{t('请等待当前任务完成。', 'Wait for the current job to finish.')}</small>
              )}
              {preview ? (
                <button
                  className="primary q-submit"
                  disabled={!!busy || working || !!selectedErrors || !!pendingReview.length || !ready}
                  onClick={submit}
                >
                  {working ? <LoaderCircle className="spin" /> : <Play />}
                  {t('确认生成', 'Render')} {chosen.length} {shotUnit(chosen.length)}
                </button>
              ) : (
                <button
                  className="primary q-preflight"
                  disabled={!chosen.length || !config || working}
                  onClick={preflight}
                >
                  {t('预检所选镜头', 'Check selected shots')}
                  <ChevronRight />
                </button>
              )}
            </aside>
          </div>
        )}
      </section>
    </div>
  )
}
