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
    <div className="task-track" role="progressbar" aria-label={info.title} aria-valuenow={info.progress}>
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
  return <span className="task-time">已用 {elapsedTime(now - run.created)}</span>
}
export function RunHelp({ run, offline }: { run: Run; offline?: boolean }) {
  const info = describeRun(run, offline)
  return (
    <div className="task-help" data-tone={info.tone}>
      <div className="task-line">
        <TaskIcon info={info} />
        <strong>{info.title}</strong>
        {info.progress !== undefined && <b>{info.progress}%</b>}
        {info.running && <TimeSpent run={run} />}
      </div>
      <TaskProgress info={info} />
      <div className="task-hint">{info.hint}</div>
      {run.error && (
        <details>
          <summary>错误详情</summary>
          <div>{run.error}</div>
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
  const prefix = batch ? (batch.variants ? '试片 ' : '批量 ') + count + '/' + batch.items.length + ' · ' : ''
  const name =
    prefix + (owner?.data.title || item?.title || batch?.projectName || (other ? '其他画布' : '视频生成'))
  const info = run
    ? describeRun(run, offline)
    : {
        label: other ? '工作中' : '批量生成',
        running: true,
        progress: undefined,
        tone: batch?.status === 'paused' || offline ? 'warn' : 'live',
        title: offline
          ? '暂时查不到进度'
          : other
            ? '其他画布有生成任务'
            : batch?.status === 'paused'
              ? '批量生成已暂停'
              : batch?.status === 'stopping'
                ? '正在停止队列'
                : '批量生成中',
        hint: offline
          ? '正在重连本机画布，请勿重复提交。'
          : other
            ? '当前工作区同时处理一个任务，结束后即可生成。'
            : batch?.status === 'paused'
              ? '请在队列中检查任务，选择继续或处理失败的镜头。'
              : '打开队列可查看每个镜头的状态。',
        action: 'queue',
      }
  const done = run?.status === 'completed'
  const index = done ? versions.findIndex((v) => v.id === run.id) : -1
  const version = versions[index]?.label
  const fixed = versions.find((v) => v.finalized && v.current)
  const same =
    index > 0 &&
    versions
      .slice(0, index)
      .reverse()
      .find((v) => v.asset.id === run?.assetId)
  const successful = finishedTrials?.items.filter((i) => i.status === 'completed').length || 0
  const summary = finishedTrials
    ? '试片结束 · ' + successful + ' / ' + finishedTrials.items.length + ' 完成'
    : batch?.variants
      ? batch.status === 'paused'
        ? '试片已暂停'
        : batch.status === 'stopping'
          ? '正在停止试片'
          : '多种子试片中'
      : version
        ? version + (fixed && fixed.id !== run?.id ? ' 候选已生成 · 保留定稿 ' + fixed.label : ' 生成成功')
        : info.title
  const hint = finishedTrials
    ? successful
      ? '候选成片已保存，可以集中预览并选择画面和种子。'
      : '本批没有新成片，请核对生成记录。'
    : batch?.variants
      ? batch.status === 'paused'
        ? '请打开队列查看原因和处理选项。'
        : batch.items.filter((i) => i.status === 'running').length +
          ' 条正在处理，已完成 ' +
          count +
          ' / ' +
          batch.items.length +
          '。'
      : same
        ? '与 ' + same.label + ' 的视频文件相同，两个版本均已保留。'
        : info.hint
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
      aria-label="生成动态"
    >
      <div className="task-line">
        <div className="task-symbol">
          <TaskIcon info={info} />
        </div>
        <strong role="status" aria-atomic="true">
          {summary}
          <span className="task-sr">
            ，{name}。{hint}
          </span>
        </strong>
        {info.progress !== undefined && <b>{info.progress}%</b>}
        {run && info.running && <TimeSpent run={run} />}
        {run?.updated && !info.running && (
          <span className="task-time">用时 {elapsedTime(run.updated - run.created)}</span>
        )}
        {canClose ? (
          <button className="task-fold" aria-label="关闭生成提示" onClick={dismiss}>
            <X />
          </button>
        ) : (
          <button
            className="task-fold"
            title={compact ? '展开生成动态' : '收起生成动态'}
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
            {updated && <small>{updated} 更新</small>}
          </div>
          <TaskProgress info={info} />
          <div className="task-hint">{hint}</div>
          {(canLocate || batch || run) && (
            <div className="task-actions">
              {canLocate && (
                <button onClick={() => focus((result || owner)!.id)}>
                  <Crosshair />
                  定位镜头
                </button>
              )}
              {run && !transient && (
                <button onClick={toHistory}>
                  <History />
                  {info.tone === 'bad' ? '查看原因' : info.tone === 'warn' ? '核对任务' : '生成记录'}
                </button>
              )}
              {((batch?.variants && batch.projectId === graph.id) || finishedTrials) && (
                <button
                  className="task-link"
                  onClick={() => open({ type: 'variants', id: (batch || finishedTrials)?.items[0].nodeId })}
                >
                  查看候选
                </button>
              )}
              {batch ? (
                <button className="task-link" onClick={() => open({ type: 'queue' })}>
                  <ListVideo />
                  查看队列
                </button>
              ) : finishedTrials ? null : canPlay ? (
                <button className="task-link" onClick={() => open({ type: 'media', id: run.assetId })}>
                  <Play />
                  播放{version ? ' ' + version : '成片'}
                </button>
              ) : info.action === 'settings' ? (
                <button className="task-link" onClick={() => open({ type: 'settings' })}>
                  检查连接
                </button>
              ) : info.action === 'context' && owner ? (
                <button className="task-link" onClick={() => open({ type: 'context', id: owner.id })}>
                  检查输入
                </button>
              ) : offline || run?.status === 'unconfirmed' ? (
                <button className="task-link" onClick={refresh}>
                  刷新状态
                </button>
              ) : null}
            </div>
          )}
        </>
      )}
    </aside>
  )
}
