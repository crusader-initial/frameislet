import { statusLabel, t, takeLabel } from './language'
import { useEffect, useState } from 'react'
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
function TimeSpent({ run }: { run: Run }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <span className="task-time">
      {t('已用', 'Elapsed')} {elapsedTime(now - run.created)}
    </span>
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
          : t('多种子试片中', 'Rendering seed trials')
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
