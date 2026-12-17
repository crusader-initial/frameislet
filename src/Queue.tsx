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
import { planQueue } from '../shared/queue.mjs'
import { describeRun } from '../shared/generation.mjs'
import {
  api,
  batchActive,
  getAsset,
  type Batch,
  type BatchItem,
  type BatchRequest,
  type Health,
  type Input,
} from './model'
import { Button, Studio, Thumb } from './Nodes'
import { clock } from './Scenes'
import './queue.css'

type Props = {
  close: () => void
  start: (body: BatchRequest) => Promise<void>
  refresh: () => Promise<void>
  health?: Health
  changeProject: (id: string) => void
}
type Plan = {
  match?: string
  nodeId: string
  title: string
  duration: number
  dependsOn: string[]
  expected: Input
  error: string
}
type Settings = { base: string; model: string }
type Control = 'pause' | 'resume' | 'skip' | 'stop' | 'retry'
const queueState = {
  running: '正在生成',
  paused: '已暂停',
  stopping: '等待当前镜头完成',
  stopped: '已停止',
  completed: '队列结束',
}
const stepState = {
  waiting: '待执行',
  running: '生成中',
  completed: '已完成',
  failed: '需处理',
  skipped: '已跳过',
}
const errorText = (e: unknown) => (e instanceof Error ? e.message : '操作失败，请检查画布服务')
const confirmation = {
  stop: '将清空后续待执行镜头。当前已提交任务会继续查询，已生成的视频会保留。',
  skip: '跳过此镜头和队列中依赖它的后续镜头？',
  retry: '将重新提交这个镜头并继续剩余队列，可能再次消耗模型算力。',
}

export function Queue({ close, start, refresh, health, changeProject }: Props) {
  const { graph, runs, assets, busy, queue, open, offline, takes } = useContext(Studio)
  const [config, setConfig] = useState<Settings>()
  const [err, setError] = useState('')
  const [working, wait] = useState(false)
  const locked = useRef(false)
  const [last, showLast] = useState(false)
  const [confirm, ask] = useState<{ action: 'skip' | 'retry' | 'stop'; item?: BatchItem }>()
  const [preview, setPreview] = useState<{ plan: Plan[]; config: Settings; id: string }>()
  const [picked, pick] = useState(
    () => new Set(graph.nodes.filter((n) => n.data.kind === 'generate' && n.selected).map((n) => n.id)),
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
        const title = n.data.title || '未命名镜头'
        return {
          id: n.id,
          number: i + 1,
          scene: n.data.scene,
          title,
          cover: getAsset(assets, cover?.assetId) || done,
          done: !!done,
          changed: !!takes.get(n.id)?.changes.length,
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
  const ready = health?.ok && health.endpoint === config?.base
  function init() {
    setError('')
    void api<Settings>('settings')
      .then(setConfig)
      .catch((e) => setError(errorText(e)))
    void refresh().catch((e) => setError(errorText(e)))
  }
  useEffect(init, [])
  function preflight() {
    if (!config || !chosen.length) return
    try {
      const plan = planQueue(
        graph,
        chosen.map((n) => n.id),
        assets,
        runs,
      ) as Plan[]
      // A dependency uses a future clip, so its current bytes cannot establish a match.
      setPreview({
        plan: plan.map((s) => ({
          ...s,
          match: s.dependsOn.length ? undefined : takes.get(s.nodeId)?.matches.at(-1)?.label,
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
    if (!preview || selectedErrors || !ready) return
    void execute(async () => {
      await start({
        id: preview.id,
        items: preview.plan.map(({ nodeId, expected }) => ({ nodeId, expected })),
        endpoint: preview.config.base,
        model: preview.config.model,
      })
      setPreview(undefined)
      showLast(true)
      pick(new Set())
    })
  }
  function control(action: Control, item?: BatchItem) {
    if (!queue) return
    void execute(async () => {
      await api<Batch>('queue/control', {
        id: queue.id,
        action,
        nodeId: item?.nodeId,
        jobId: item?.jobId,
        seed: item?.seed,
      })
      showLast(true)
      await refresh()
    })
  }
  function choose(mode: 'pending' | 'all' | 'clear' | 'changed') {
    const next = new Set(picked)
    for (const s of visible)
      if (mode === 'all' || (mode === 'pending' && !s.done) || (mode === 'changed' && s.changed))
        next.add(s.id)
      else next.delete(s.id)
    pick(next)
  }
  const completed = queue?.items.filter((i) => i.status === 'completed').length || 0
  const skipped = queue?.items.filter((i) => i.status === 'skipped').length || 0
  const runningItem = queue?.items.find((i) => i.status === 'running')
  const failure = queue?.items.find((i) => i.status === 'failed')
  const needsQuery = failure && ['uncertain', 'paused'].includes(failure.jobStatus || '')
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
      <section role="dialog" aria-modal="true" aria-label="批量生成" className="dialog queue-dialog">
        <header>
          <div className="row">
            <ListVideo />
            <strong>批量生成</strong>
            <small>{tracking ? '队列进度' : preview ? '02　确认输入' : '01　选择镜头'}</small>
          </div>
          <div className="row">
            {!tracking && !preview && (
              <button
                className="q-link"
                onClick={() => open({ type: 'variants', id: chosen.length === 1 ? chosen[0].id : undefined })}
              >
                <Dices />
                多种子试片
              </button>
            )}
            {tracking && same && queue?.variants && (
              <button
                className="q-link"
                onClick={() => open({ type: 'variants', id: queue.items[0].nodeId })}
              >
                查看候选 <ChevronRight />
              </button>
            )}
            {!tracking && queue && !preview && (
              <button className="q-link" onClick={() => showLast(true)}>
                上次队列
                <ChevronRight />
              </button>
            )}
            <Button title="关闭" onClick={leave}>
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
                  {completed} / {queue.items.length} 完成
                </strong>
              </div>
              <progress max={queue.items.length} value={completed + skipped} />
              <div className="row">
                <small>
                  {queue.model || '服务默认模型'} · {queue.endpoint}
                </small>
                {skipped > 0 && <small>跳过 {skipped} 镜</small>}
              </div>
              {!same && (
                <button className="q-link" onClick={() => changeProject(queue.projectId)}>
                  切换到该项目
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
                        {item.seed !== undefined ? '种子 ' + item.seed + ' · ' : ''}
                        {item.duration} 秒{' '}
                        {item.dependsOn.length > 0 ? '· 依赖 ' + item.dependsOn.length + ' 镜' : ''}
                      </small>
                      {info && (
                        <small>
                          {info.title} · {info.hint}
                        </small>
                      )}
                      {item.error &&
                        (info ? (
                          <details className="q-warning">
                            <summary>查看原因</summary>
                            {item.error}
                          </details>
                        ) : (
                          <p className="q-warning">{item.error}</p>
                        ))}
                    </div>
                    <span className="q-state">
                      {item.status === 'running' && <LoaderCircle className="spin" />}
                      {item.status === 'completed' && <CheckCircle2 />}
                      {item.status === 'failed' && <CircleAlert />}
                      {info?.label || stepState[item.status]}
                      {info?.progress !== undefined && ' ' + info.progress + '%'}
                    </span>
                    {same && item.jobId && (
                      <button className="q-link" onClick={() => open({ type: 'history', id: item.nodeId })}>
                        记录
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
            <footer>
              {queue.error && queue.error !== failure?.error && (
                <div className="q-warning">{queue.error}</div>
              )}
              {needsQuery && (
                <div className="q-warning">
                  请在对应镜头的生成记录中核对任务 ID 并恢复查询，避免重复提交。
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
                    返回
                  </button>
                  <button
                    disabled={working}
                    className="primary"
                    onClick={() => control(confirm.action, confirm.item)}
                  >
                    确认{confirm.action === 'stop' ? '停止' : confirm.action === 'skip' ? '跳过' : '重试'}
                  </button>
                </div>
              ) : (
                <div className="q-actions">
                  {running ? (
                    <small>
                      {queue.status === 'paused'
                        ? runningItem
                          ? '当前镜头会继续完成，后续暂停。'
                          : '检查完毕后可继续执行。'
                        : '关闭面板不影响后台执行。'}
                    </small>
                  ) : (
                    <small>成片与参数保留在对应镜头的生成记录中。</small>
                  )}
                  {running && queue.status !== 'stopping' && (
                    <button disabled={working} className="minor" onClick={() => ask({ action: 'stop' })}>
                      <Square />
                      停止队列
                    </button>
                  )}
                  {queue.status === 'running' && (
                    <button className="primary" disabled={working} onClick={() => control('pause')}>
                      <Pause />
                      暂停队列
                    </button>
                  )}
                  {queue.status === 'paused' && failure && (
                    <button
                      disabled={working}
                      className="minor"
                      onClick={() => ask({ action: 'skip', item: failure })}
                    >
                      跳过
                    </button>
                  )}
                  {queue.status === 'paused' && failure && failure.retryable && !needsQuery && (
                    <button
                      className="primary"
                      disabled={working}
                      onClick={() => ask({ action: 'retry', item: failure })}
                    >
                      重试此镜
                    </button>
                  )}
                  {queue.status === 'paused' && !failure && (
                    <button className="primary" disabled={working} onClick={() => control('resume')}>
                      <Play />
                      继续队列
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
                      新建队列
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
                    <select aria-label="筛选场次" value={scope} onChange={(e) => filter(e.target.value)}>
                      <option value="">全部场次</option>
                      {scenes.map(([id, name]) => (
                        <option value={id} key={id}>
                          {name}
                        </option>
                      ))}
                      {shots.some((s) => !s.scene) && <option value="-">未分场</option>}
                    </select>
                  ) : (
                    <b>{shots.length} 个镜头</b>
                  )}
                  <div className="spacer" />
                  {visible.some((s) => s.changed) && (
                    <button onClick={() => choose('changed')}>选已改动</button>
                  )}
                  <button onClick={() => choose('pending')}>选未完成</button>
                  <button onClick={() => choose('all')}>全选</button>
                  <button onClick={() => choose('clear')}>清空</button>
                </div>
              ) : (
                <div className="q-tools">
                  <button onClick={() => setPreview(undefined)} disabled={working}>
                    <ArrowLeft />
                    调整选择
                  </button>
                  <div className="spacer" />
                  <small>按依赖顺序执行</small>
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
                              {item.expected.ratio} · {item.duration} 秒 · {item.expected.steps} 步 ·{' '}
                              {item.expected.files.length} 份参考
                            </small>
                            {!!item.dependsOn.length && (
                              <small className="q-dep">
                                <Link2 />
                                等待 {item.dependsOn.map((id) => labels.get(id)).join('、')}
                              </small>
                            )}
                            {item.error && <p className="q-warning">{item.error}</p>}
                            {item.match && (
                              <p className="q-warning">
                                与 {item.match} 输入相同 · 种子 {item.expected.seed}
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
                          <b>种子 {item.expected.seed}</b>
                          {item.expected.files.map((f) => (
                            <p key={f.label}>
                              {f.label} · {f.title}
                              {!f.id ? '（本批成片）' : ''}
                            </p>
                          ))}
                          <p>{item.expected.prompt || '没有提示词'}</p>
                        </div>
                      </details>
                    ))
                  : visible.map((s, i) => (
                      <div key={s.id}>
                        {s.scene && visible[i - 1]?.scene?.id !== s.scene.id && <h4>{s.scene.name}</h4>}
                        <label className={'q-row ' + (picked.has(s.id) ? 'picked' : '')}>
                          <input
                            type="checkbox"
                            aria-label={'选择 ' + s.title}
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
                              {s.ratio} · {s.duration} 秒
                            </small>
                          </span>
                          <small className={s.changed ? 'q-warning' : s.done ? 'q-done' : ''}>
                            {s.changed ? '输入已改' : s.done ? '有成片' : '未完成'}
                          </small>
                        </label>
                      </div>
                    ))}
                {shots.length === 0 && <div className="review-empty">请先在画布添加生成节点</div>}
              </div>
            </div>
            <aside className="q-summary">
              <strong>
                <Timer />
                本批计划
              </strong>
              <div className="q-numbers">
                <div>
                  <b>{chosen.length}</b>
                  <small>个镜头</small>
                </div>
                <div>
                  <b>{clock(currentDuration)}</b>
                  <small>目标片长</small>
                </div>
              </div>
              <div className="q-provider">
                <strong>
                  <i className={'dot ' + (ready ? '' : 'off')} />
                  {config?.model || health?.model || '服务默认模型'}
                </strong>
                <small>{config?.base || '读取配置中…'}</small>
              </div>
              {!!reruns && <p className="q-warning">{reruns} 镜已有成片。重跑后跟随新版本，历史版本保留。</p>}
              {!!repeated && (
                <p className="q-warning">{repeated} 镜与历史版本输入相同，可能重复生成。可返回调整选择。</p>
              )}
              {preview ? (
                <p>
                  {selectedErrors
                    ? '请返回画布修复 ' + selectedErrors + ' 个镜头的输入后再预检。'
                    : '确认后将向上方服务发送所选素材和提示词，并占用推理资源。选中的上游镜头使用本批新成片。'}
                </p>
              ) : (
                <p>按场次与依赖顺序逐镜生成。失败时暂停，关闭网页后本机服务仍会继续。</p>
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
                    刷新
                  </button>
                </div>
              )}
              {!ready && config && (
                <button className="q-link" onClick={() => open({ type: 'settings' })}>
                  检查模型连接
                  <ChevronRight />
                </button>
              )}
              {busy && !working && <small>请等待当前任务完成。</small>}
              {preview ? (
                <button
                  className="primary q-submit"
                  disabled={!!busy || working || !!selectedErrors || !ready}
                  onClick={submit}
                >
                  {working ? <LoaderCircle className="spin" /> : <Play />}确认生成 {chosen.length} 镜
                </button>
              ) : (
                <button
                  className="primary q-preflight"
                  disabled={!chosen.length || !config || working}
                  onClick={preflight}
                >
                  预检所选镜头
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
