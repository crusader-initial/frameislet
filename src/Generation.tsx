import { statusLabel, t, takeLabel } from './language'
import { useEffect, useMemo, useState } from 'react'
import { timingStatus } from '../shared/renderTiming.mjs'
import {
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Crosshair,
  History,
  ListVideo,
  LoaderCircle,
  Play,
  X,
} from 'lucide-react'
import { describeRun, elapsedTime } from '../shared/generation.mjs'
import type { Graph, Run, Overlay, Batch } from './model'
import type { ShotVersion } from '../shared/graph.mjs'
import './generation.css'

type Status = ReturnType<typeof describeRun>
export function TaskIcon({ info }: { info: Status }) {
  if (info.tone === 'ok') return <Check aria-hidden />
  if (info.tone === 'live') return <LoaderCircle className="spin" aria-hidden />
  return <CircleAlert aria-hidden />
}
export function TaskProgress({ info }: { info: Status }) {
  if (!info.running) return null
  return (
    <div
      className="task-track"
      role="progressbar"
      aria-label={statusLabel(info.title)}
      aria-valuenow={info.progress}
    >
      <i style={{ width: info.progress === undefined ? undefined : info.progress + '%' }} />
    </div>
  )
}

// Keep the clock separate from the editor so that hundreds of nodes do not
// re-render every second on an episode canvas.
// Anchor the display to the server response. Team users' device clocks may differ.
function useJobClock(run: Run) {
  const at = run.timing?.at
  const offset = useMemo(() => (at == null ? 0 : at - Date.now()), [at])
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return Math.max(at ?? run.created, now + offset)
}

function TimeSpent({ run }: { run: Run }) {
  const now = useJobClock(run)
  return (
    <span className="task-time">
      {t('已用', 'Elapsed')} {elapsedTime(now - run.created)}
    </span>
  )
}

const localTime = (n: number) => new Date(n).toLocaleTimeString('zh-CN', { hour12: false })
function RenderDetails({
  run,
  offline = false,
  detail = false,
}: {
  run: Run
  offline?: boolean
  detail?: boolean
}) {
  const now = useJobClock(run)
  const { total, left, age, slow, stale } = timingStatus(run, now, offline)
  const sample = run.timing?.sample
  const start = run.startedAt
  const active = run.status === 'in_progress'
  const queued = run.status === 'queued'
  const error = offline || run.status === 'retrying'
  const delayed = stale && !error && (active || queued)
  const canEstimate = active && !error && !delayed
  const observed = sample?.basis === 'processing'
  const label =
    sample &&
    t('同配置 ' + sample.count + ' 条', sample.count + ' similar ' + (sample.count === 1 ? 'run' : 'runs'))
  const ago =
    age == null
      ? ''
      : age < 60000
        ? t(Math.floor(age / 1000) + ' 秒前', Math.floor(age / 1000) + 's ago')
        : t(Math.floor(age / 60000) + ' 分钟前', Math.floor(age / 60000) + ' min ago')
  const warning = delayed
    ? t(
        '最近未收到新状态，请打开生成记录核对任务，避免重复提交。',
        'No recent reply. Check the job in History before resubmitting.',
      )
    : slow
      ? t(
          '已明显超过同类耗时。请用任务 ID 核对模型日志，避免重复提交。',
          'Longer than usual. Check the job ID in the model logs before retrying.',
        )
      : null
  const reference =
    sample &&
    t(
      '按相同服务、模型、时长、画幅、步数和参考类型的最近 ' + sample.count + ' 条成功记录取中位数。',
      'Median of ' +
        sample.count +
        ' successful jobs matching service, model, duration, aspect, steps and reference types.',
    )
  return (
    <div className="render-details">
      {canEstimate && (
        <div className="render-forecast" title={reference}>
          {total != null && left != null ? (
            <>
              <b>
                {left > 0
                  ? t('预计剩余 ', 'About ') + elapsedTime(Math.ceil(left / 1000) * 1000) + t('', ' left')
                  : t('已超过预估时间', 'Past estimate')}
              </b>
              <span>
                {t('预计总用时 ', 'Est. total ')}
                {elapsedTime(total)}
              </span>
              <span>{label}</span>
            </>
          ) : sample ? (
            <>
              <b>
                {observed ? t('同类处理用时 ', 'Typical processing ') : t('历史总用时 ', 'Past total ')}
                {elapsedTime(sample.ms)}
              </b>
              <span>
                {label} · {t('仅供参考', 'reference only')}
              </span>
            </>
          ) : (
            <span>{t('暂无同配置记录，暂不估时', 'No matching history for an estimate')}</span>
          )}
        </div>
      )}
      <div className="render-signal" data-muted={error || delayed || age == null}>
        <span>
          {age != null ? (
            <>
              {error || delayed ? t('上次响应 ', 'Last reply ') : t('状态响应 ', 'Status reply ')}
              {ago}
            </>
          ) : run.acceptedAt ? (
            t('等待首次状态响应', 'Waiting for first status')
          ) : (
            t('等待状态更新', 'Awaiting update')
          )}
        </span>
        {run.pollCount != null && (
          <span>{t('已收到状态 ' + run.pollCount + ' 次', run.pollCount + ' status replies')}</span>
        )}
      </div>
      {warning && (
        <div className="render-delay" role="status">
          {warning}
        </div>
      )}
      {detail && (
        <>
          {start != null && start >= run.created && (
            <div>
              {t('生成前等待 ', 'Before processing ')}
              {elapsedTime(start - run.created)} · {t('已处理 ', 'Processing ')}
              {elapsedTime(now - start)}
            </div>
          )}
          {run.lastPollAt != null && (
            <div>
              {t('最近一次状态响应 ', 'Latest status ')}
              {localTime(run.lastPollAt)}
            </div>
          )}
          <small>
            {reference}{' '}
            {t(
              '至少 3 条完整计时才估算剩余时间。总计包含已知等待，不含下载。响应只表示状态接口可用。',
              'At least 3 timed runs are needed for a countdown. Total includes observed wait, excluding download. Replies show status connectivity only.',
            )}
          </small>
        </>
      )}
    </div>
  )
}

function hasTiming(run: Run) {
  return (
    !run.teamWaiting &&
    ['queued', 'in_progress', 'retrying'].includes(run.status) &&
    !!(run.videoId || run.acceptedAt || run.lastPollAt || run.timing)
  )
}

function stage(ms: number) {
  if (ms < 1) return '<1 ms'
  if (ms < 1000) return Math.round(ms) + ' ms'
  if (ms < 60000) return (ms / 1000).toFixed(1) + ' s'
  return elapsedTime(ms)
}

export function FinishedTiming({ run }: { run: Run }) {
  const { created, startedAt: start, remoteCompletedAt: end, updated, metrics: m } = run
  if (run.status !== 'completed' || run.sourceOnly || !updated || updated < created) return null
  const split = start != null && end != null && start >= created && end >= start && updated >= end
  if (!split && !m) return null
  return (
    <details className="render-breakdown">
      <summary>
        {t('生成耗时 ', 'Render time ')}
        {elapsedTime(updated - created)}
        {m?.peakMemoryMB != null && (
          <span>
            {' '}
            · {t('峰值显存 ', 'Peak VRAM ')}
            {(m.peakMemoryMB / 1024).toFixed(1)} GiB
          </span>
        )}
      </summary>
      {split && (
        <>
          <div>
            <span>{t('生成前等待', 'Before processing')}</span>
            <b>{stage(start - created)}</b>
          </div>
          <div>
            <span>{t('模型处理', 'Processing')}</span>
            <b>{stage(end - start)}</b>
          </div>
          <div>
            <span>{t('下载保存', 'Saving')}</span>
            <b>{stage(updated - end)}</b>
          </div>
        </>
      )}
      {run.pollCount != null && (
        <div>
          <span>{t('成功查询', 'Status replies')}</span>
          <b>{run.pollCount}</b>
        </div>
      )}
      {split && (
        <small>
          {t(
            '按画布首次查到生成中和完成的时间划分。等待含提交和排队，查询间隔或中断也可能拉长统计时间。',
            'Observed at the first running and completed responses. Wait includes submission and queues. Polling intervals and outages affect these timings.',
          )}
        </small>
      )}
      {m && (
        <>
          <h5>{t('H3 服务上报', 'Reported by H3')}</h5>
          {m.inferenceSeconds != null && (
            <div>
              <span>{t('推理耗时', 'Inference')}</span>
              <b>{stage(m.inferenceSeconds * 1000)}</b>
            </div>
          )}
          {m.queueMs != null && (
            <div>
              <span>{t('服务内排队', 'Provider queue')}</span>
              <b>{stage(m.queueMs)}</b>
            </div>
          )}
          {m.generationMs != null && (
            <div>
              <span>{t('生成阶段', 'Generation stage')}</span>
              <b>{stage(m.generationMs)}</b>
            </div>
          )}
          {m.peakMemoryMB != null && (
            <div>
              <span>{t('峰值显存', 'Peak VRAM')}</span>
              <b>{(m.peakMemoryMB / 1024).toFixed(1)} GiB</b>
            </div>
          )}
          <small>
            {t(
              '服务计时与画布计时有重叠，不能相加。',
              'These times overlap with the app timings. Do not add them together.',
            )}
            {m.peakMemoryMB != null &&
              t(
                ' 显存为服务上报的峰值，不代表所有卡的总占用或实时可用空间。',
                ' Peak VRAM does not measure total usage across GPUs or current free memory.',
              )}
          </small>
        </>
      )}
    </details>
  )
}

export function RunHelp({ run, offline }: { run: Run; offline?: boolean }) {
  const info = describeRun(run, offline)
  return (
    <div className="task-help" data-tone={info.tone}>
      <div className="task-line">
        <TaskIcon info={info} />
        <strong>{statusLabel(info.title)}</strong>
        {info.progress !== undefined && <b>{info.progress}%</b>}
        {info.running && <TimeSpent run={run} />}
      </div>
      <TaskProgress info={info} />
      <div className="task-hint">{statusLabel(info.hint)}</div>
      {hasTiming(run) && <RenderDetails run={run} offline={offline} detail />}
      {run.error && (
        <details>
          <summary>{t('错误详情', 'Error details')}</summary>
          <div>{statusLabel(run.error)}</div>
        </details>
      )}
    </div>
  )
}

type NoticeProps = {
  graph: Graph
  run?: Run
  versions?: ShotVersion[]
  batch?: Batch
  finishedTrials?: Batch
  other?: boolean
  offline: boolean
  open: (panel: Overlay) => void
  focus: (id: string) => void
  dismiss: () => void
  refresh: () => void
}

export function GenerationNotice({
  graph,
  run,
  versions = [],
  batch,
  finishedTrials,
  other,
  offline,
  open,
  focus,
  dismiss,
  refresh,
}: NoticeProps) {
  const [fold, setFold] = useState(false)
  const owner = graph.nodes.find((n) => n.id === run?.nodeId)
  const result = run && graph.nodes.find((n) => n.data.owner === run.nodeId)
  const item =
    batch?.items.find((i) => i.status === 'running') || batch?.items.find((i) => i.status === 'failed')
  const count = batch?.items.filter((i) => i.status === 'completed').length || 0
  const prefix = batch
    ? (batch.variants ? t('试片 ', 'Trials ') : t('批量 ', 'Batch ')) +
      count +
      '/' +
      batch.items.length +
      ' · '
    : ''
  const name =
    prefix +
    (owner?.data.title ||
      item?.title ||
      batch?.projectName ||
      (other ? t('其他画布', 'Another canvas') : t('视频生成', 'Video render')))
  const info = run
    ? describeRun(run, offline)
    : {
        label: other ? t('工作中', 'Working') : t('批量生成', 'Batch render'),
        running: true,
        progress: undefined,
        tone: batch?.status === 'paused' || offline ? 'warn' : 'live',
        title: offline
          ? t('暂时查不到进度', 'Progress unavailable')
          : other
            ? t('其他画布有生成任务', 'Rendering on another canvas')
            : batch?.status === 'paused'
              ? t('批量生成已暂停', 'Batch paused')
              : batch?.status === 'stopping'
                ? t('正在停止队列', 'Stopping queue')
                : t('批量生成中', 'Batch rendering'),
        hint: offline
          ? t(
              '正在重连本机画布，请勿重复提交。',
              'Reconnecting to the local workspace. Avoid submitting twice.',
            )
          : other
            ? t(
                '当前工作区同时处理一个任务，结束后即可生成。',
                'Wait for the current render to finish before starting another.',
              )
            : batch?.status === 'paused'
              ? t(
                  '请在队列中检查任务，选择继续或处理失败的镜头。',
                  'Review the failed shot in the queue or resume the batch.',
                )
              : t('打开队列可查看每个镜头的状态。', 'Open the queue to see each shot’s status.'),
        action: 'queue',
      }
  const done = run?.status === 'completed'
  const index = done ? versions.findIndex((v) => v.id === run.id) : -1
  const version = takeLabel(versions[index]?.label)
  const fixed = versions.find((v) => v.finalized && v.current)
  const same =
    index > 0 &&
    versions
      .slice(0, index)
      .reverse()
      .find((v) => v.asset.id === run?.assetId)
  const successful = finishedTrials?.items.filter((i) => i.status === 'completed').length || 0
  const summary = finishedTrials
    ? t('试片结束 · ', 'Trials finished · ') +
      successful +
      ' / ' +
      finishedTrials.items.length +
      t(' 完成', ' complete')
    : batch?.variants
      ? batch.status === 'paused'
        ? t('试片已暂停', 'Trials paused')
        : batch.status === 'stopping'
          ? t('正在停止试片', 'Stopping trials')
          : t('组合试片中', 'Rendering trials')
      : version
        ? version +
          (fixed && fixed.id !== run?.id
            ? t(' 候选已生成 · 保留定稿 ', ' candidate saved · Final kept at ') + takeLabel(fixed.label)
            : t(' 生成成功', ' saved'))
        : statusLabel(info.title)
  const hint = finishedTrials
    ? successful
      ? t(
          '候选成片已保存，可以集中预览并选择画面和种子。',
          'Candidates saved. Preview them together and choose a take and seed.',
        )
      : t('本批没有新成片，请核对生成记录。', 'No new videos in this batch. Check render history.')
    : batch?.variants
      ? batch.status === 'paused'
        ? t('请打开队列查看原因和处理选项。', 'Open the queue to see the error and recovery options.')
        : batch.items.filter((i) => i.status === 'running').length +
          t(' 条正在处理，已完成 ', ' in progress · Completed ') +
          count +
          ' / ' +
          batch.items.length +
          t('。', '.')
      : same
        ? t('与 ', 'Same file as ') +
          takeLabel(same.label) +
          t(' 的视频文件相同，两个版本均已保留。', '. Both versions were kept.')
        : statusLabel(info.hint)
  const transient = run && ['saving', 'sending', 'blocked', 'unconfirmed'].includes(run.status)
  const canClose = !batch && !info.running && run?.status !== 'unconfirmed'
  const compact = fold && !canClose
  const canLocate = !!(result || owner)
  const canPlay = !!(done && run.assetId)
  const toHistory = () => open({ type: 'history', id: run?.nodeId })
  const updated =
    run?.updated && info.running && !offline
      ? new Date(run.updated).toLocaleTimeString('zh-CN', { hour12: false })
      : ''
  return (
    <aside
      className={
        'task-notice' +
        (compact ? ' compact' : '') +
        (graph.nodes.some((n) => n.data.scene) && graph.nodes.filter((n) => n.selected).length < 2
          ? ' docked'
          : '')
      }
      data-tone={info.tone}
      aria-label={t('生成动态', 'Render activity')}
    >
      <div className="task-line">
        <div className="task-symbol">
          <TaskIcon info={info} />
        </div>
        <strong role="status" aria-atomic="true">
          {summary}
          <span className="task-sr">
            {t('，', ', ')}
            {name}
            {t('。', '. ')}
            {hint}
          </span>
        </strong>
        {info.progress !== undefined && <b>{info.progress}%</b>}
        {run && info.running && <TimeSpent run={run} />}
        {run?.updated && !info.running && (
          <span className="task-time">
            {t('用时', 'Duration')} {elapsedTime(run.updated - run.created)}
          </span>
        )}
        {canClose ? (
          <button
            className="task-fold"
            aria-label={t('关闭生成提示', 'Dismiss render update')}
            onClick={dismiss}
          >
            <X />
          </button>
        ) : (
          <button
            className="task-fold"
            title={
              compact
                ? t('展开生成动态', 'Expand render activity')
                : t('收起生成动态', 'Collapse render activity')
            }
            aria-expanded={!compact}
            onClick={() => setFold(!compact)}
          >
            {compact ? <ChevronUp /> : <ChevronDown />}
          </button>
        )}
      </div>
      {!compact && (
        <>
          <div className="task-shot">
            <strong title={name}>{name}</strong>
            {updated && (
              <small>
                {updated} {t('更新', 'updated')}
              </small>
            )}
          </div>
          <TaskProgress info={info} />
          <div className="task-hint">{hint}</div>
          {run && hasTiming(run) && !batch?.variants && <RenderDetails run={run} offline={offline} />}
          {(canLocate || batch || run) && (
            <div className="task-actions">
              {canLocate && (
                <button onClick={() => focus((result || owner)!.id)}>
                  <Crosshair />
                  {t('定位镜头', 'Locate shot')}
                </button>
              )}
              {run && !transient && (
                <button onClick={toHistory}>
                  <History />
                  {run.status === 'download_failed'
                    ? t('去重新下载', 'Retry download')
                    : info.tone === 'bad'
                      ? t('查看原因', 'See error')
                      : info.tone === 'warn'
                        ? t('核对任务', 'Check job')
                        : t('生成记录', 'History')}
                </button>
              )}
              {((batch?.variants && batch.projectId === graph.id) || finishedTrials) && (
                <button
                  className="task-link"
                  onClick={() => open({ type: 'variants', id: (batch || finishedTrials)?.items[0].nodeId })}
                >
                  {t('查看候选', 'View candidates')}
                </button>
              )}
              {batch ? (
                <button className="task-link" onClick={() => open({ type: 'queue' })}>
                  <ListVideo />
                  {t('查看队列', 'View queue')}
                </button>
              ) : finishedTrials ? null : canPlay ? (
                <button className="task-link" onClick={() => open({ type: 'media', id: run.assetId })}>
                  <Play />
                  {t('播放', 'Play')}
                  {version ? ' ' + version : t('成片', ' video')}
                </button>
              ) : info.action === 'settings' ? (
                <button className="task-link" onClick={() => open({ type: 'settings' })}>
                  {t('检查连接', 'Check connection')}
                </button>
              ) : info.action === 'context' && owner ? (
                <button className="task-link" onClick={() => open({ type: 'context', id: owner.id })}>
                  {t('检查输入', 'Check inputs')}
                </button>
              ) : offline || run?.status === 'unconfirmed' ? (
                <button className="task-link" onClick={refresh}>
                  {t('刷新状态', 'Refresh')}
                </button>
              ) : null}
            </div>
          )}
        </>
      )}
    </aside>
  )
}
