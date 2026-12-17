import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Clapperboard,
  Crosshair,
  Download,
  Film,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { timeline, exportProblem } from '../shared/timeline.mjs'
import { Button, Studio, Thumb } from './Nodes'
import { download, loadOrder, saveOrder } from './model'
import './timeline.css'

type Sheet = ReturnType<typeof timeline>
type Shot = Sheet['shots'][number]
type Props = { close: () => void; focus: (id: string) => void }
const pad = (n: number) => String(n).padStart(2, '0')
const seconds = (n: number) => Number(n.toFixed(2)) + ' 秒'
const time = (value: number, precise = false) => {
  const n = Math.floor(Math.max(0, value) * 10 + 0.0001)
  return pad(Math.floor(n / 600)) + ':' + pad(Math.floor(n / 10) % 60) + (precise ? '.' + (n % 10) : '')
}

function Export({ shots, back }: { shots: Shot[]; back: () => void }) {
  const { flush, graph, takes } = useContext(Studio)
  const [first, setFirst] = useState(0)
  const [last, setLast] = useState(shots.length - 1)
  const [running, start] = useState(false)
  const [error, report] = useState('')
  const request = useRef<AbortController | null>(null)
  const range = shots.slice(first, last + 1)
  const clips = range.flatMap((s) => (s.video ? [{ nodeId: s.id, assetId: s.video.id }] : []))
  const changed = range.filter((s) => s.video && takes.get(s.id)?.changes.length)
  const duration = range.reduce((sum, s) => sum + (s.video?.duration || 0), 0)
  const problem = exportProblem(clips.length, duration)
  useEffect(() => () => request.current?.abort(), [])
  async function run() {
    if (problem || request.current) return
    const ctl = new AbortController()
    request.current = ctl
    start(true)
    report('')
    try {
      const revision = await flush()
      const res = await fetch('/api/timeline/export', {
        method: 'POST',
        signal: ctl.signal,
        headers: { 'X-Canvas': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: graph.id, revision, clips }),
      })
      if (!res.ok) throw Error((await res.json().catch(() => null))?.error || '导出失败，请重试')
      const blob = await res.blob()
      if (blob.type !== 'video/mp4' || !blob.size) throw Error('导出未完成，请检查画布服务')
      if (ctl.signal.aborted) return
      const url = URL.createObjectURL(blob)
      download(url, graph.name + ' · 粗剪.mp4')
      setTimeout(() => URL.revokeObjectURL(url), 60000)
      back()
    } catch (e) {
      if (!ctl.signal.aborted) report(e instanceof Error ? e.message : '导出未完成')
    } finally {
      request.current = null
      start(false)
    }
  }
  return (
    <section className="timeline-options" aria-label="导出粗剪" role="dialog" aria-modal="true">
      <h3>导出粗剪</h3>
      <div className="timeline-range">
        <label>
          起始镜头
          <select autoFocus value={first} disabled={running} onChange={(e) => setFirst(+e.target.value)}>
            {shots.map((s, i) => (
              <option key={s.id} value={i} disabled={i > last}>
                {pad(i + 1)} · {s.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          结束镜头
          <select value={last} disabled={running} onChange={(e) => setLast(+e.target.value)}>
            {shots.map((s, i) => (
              <option key={s.id} value={i} disabled={i < first}>
                {pad(i + 1)} · {s.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      <strong>
        导出 {clips.length} 镜 · {time(duration, true)}　
        {range.length > clips.length && (
          <span className="warning">跳过 {range.length - clips.length} 个缺片</span>
        )}
      </strong>
      {!!changed.length && (
        <p className="warning timeline-changes">
          {changed.length} 镜输入已改。导出将使用当前成片，包含
          {changed
            .slice(0, 3)
            .map((s) => s.title)
            .join('、')}
          {changed.length > 3 ? '等镜头' : ''}。
        </p>
      )}
      <p>
        按当前顺序拼接已选版本。导出 MP4，24 fps，最长边 1280
        像素。沿用首个成片的画幅，其他画幅留黑边。无声片段保留静音。
      </p>
      {(error || problem) && (
        <p role="alert" className="warning">
          {error || problem}
        </p>
      )}
      {running && <p role="status">正在本机转码，请保持时间线打开。</p>}
      <div className="row">
        <button className="minor" onClick={back}>
          {running ? '取消导出' : '返回预览'}
        </button>
        <button
          className="primary timeline-confirm"
          disabled={!!problem || running}
          onClick={() => void run()}
        >
          {running ? <LoaderCircle className="spin" /> : <Download />}
          {running ? '正在导出' : '确认导出'}
        </button>
      </div>
    </section>
  )
}

function Player({
  sheet,
  order,
  stored,
  reset,
  move,
  focus,
  close,
}: {
  sheet: Sheet
  order: string[]
  stored: boolean
  reset: () => void
  move: (ids: string[]) => void
} & Props) {
  const { shots, gaps, actual, preview, planned, clips } = sheet
  const { takes } = useContext(Studio)
  const [selected, select] = useState(shots[0].id)
  const index = Math.max(
    0,
    shots.findIndex((s) => s.id === selected),
  )
  const item = shots[index]
  const take = takes.get(item.id)
  const [playing, play] = useState(false)
  const [muted, mute] = useState(false)
  const [skip, toggleSkip] = useState(clips.length > 0)
  const skipGaps = skip && clips.length > 0
  const [pos, position] = useState(0)
  const [end, finish] = useState(false)
  const [error, report] = useState('')
  const [exporting, chooseExport] = useState<Shot[]>()
  const video = useRef<HTMLVideoElement>(null)
  const offset = useRef(0)
  const active = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLElement>(null)
  const sourceKey = item.id + '-' + (item.video?.id || 'gap')
  function setPosition(t: number) {
    offset.current = t
    position(t)
  }
  function jump(i: number, at = 0) {
    const next = shots[i]
    if (!next) return
    const time = Math.min(at, Math.max(0, next.duration - 0.01))
    if (i === index && video.current?.readyState) video.current.currentTime = time
    setPosition(time)
    select(next.id)
    finish(false)
    report('')
  }
  function next() {
    const to = shots.findIndex((s, i) => i > index && (!skipGaps || s.video))
    if (to < 0) {
      play(false)
      finish(true)
      setPosition(item.duration)
    } else jump(to)
  }
  function toggle() {
    if (playing) {
      play(false)
      return
    }
    const playable = shots.findIndex((s, i) => i >= index && (!skipGaps || s.video))
    if (end || playable < 0) jump(shots.findIndex((s) => !skipGaps || s.video))
    else if (playable !== index) jump(playable)
    report('')
    play(true)
  }
  function seek(t: number) {
    const i = shots.findIndex((s) => s.start + s.duration > t)
    const to = i === -1 ? shots.length - 1 : i
    jump(to, t - shots[to].start)
  }
  function shift(delta: number) {
    const ids = shots.map((s) => s.id)
    ids.splice(index, 1)
    ids.splice(index + delta, 0, item.id)
    play(false)
    finish(false)
    move(ids)
  }
  useEffect(() => {
    const el = video.current
    if (el && el.readyState >= 1 && offset.current > 0) el.currentTime = Math.min(offset.current, el.duration)
  }, [sourceKey])
  const advance = useRef(next)
  advance.current = next
  useEffect(() => {
    active.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [selected, index])
  useEffect(() => {
    if (!exporting) dialog.current?.focus({ preventScroll: true })
  }, [exporting])
  useEffect(() => {
    if (!playing) return
    const el = video.current
    if (el) {
      let mounted = true
      void el.play().catch(() => {
        if (mounted) {
          play(false)
          report('播放中断，请检查视频格式或重新点击播放')
        }
      })
      return () => {
        mounted = false
        el.pause()
      }
    }
    if (skipGaps) {
      advance.current()
      return
    }
    // Hold an unrendered shot's reference still for its planned duration.
    let last = performance.now()
    const timer = window.setInterval(() => {
      const now = performance.now()
      const t = offset.current + (now - last) / 1000
      last = now
      if (t >= item.duration) {
        clearInterval(timer)
        advance.current()
      } else setPosition(t)
    }, 50)
    return () => clearInterval(timer)
  }, [sourceKey, playing, skipGaps, item.duration])
  const current = item.start + pos
  return (
    <section
      ref={dialog}
      className="dialog timeline-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="整集时间线"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          if (exporting) {
            e.stopPropagation()
            chooseExport(undefined)
          }
          return
        }
        e.stopPropagation()
        if (
          exporting ||
          e.metaKey ||
          e.ctrlKey ||
          e.altKey ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLSelectElement
        )
          return
        if (e.key === 'ArrowLeft') jump(index - 1)
        else if (e.key === 'ArrowRight') jump(index + 1)
        else if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) toggle()
        else return
        e.preventDefault()
      }}
    >
      <header inert={!!exporting}>
        <strong>
          <Film />
          整集时间线
        </strong>
        <div className="timeline-summary">
          <span>{shots.length} 镜</span>
          <span>计划 {time(planned)}</span>
          <span>
            成片 {clips.length} 镜 · {time(actual, true)}
          </span>
          <span>{gaps ? '缺片 ' + gaps + ' 镜' : '全部就绪'}</span>
        </div>
        <Button title="关闭时间线" className="timeline-close" onClick={close}>
          <X />
        </Button>
      </header>
      <div className="timeline-body" inert={!!exporting}>
        <div className="timeline-main">
          <div className="timeline-stage">
            {item.video ? (
              <video
                key={sourceKey}
                ref={video}
                src={item.video.url}
                muted={muted}
                playsInline
                preload="auto"
                onLoadedMetadata={(e) => {
                  if (offset.current > 0)
                    e.currentTarget.currentTime = Math.min(offset.current, e.currentTarget.duration)
                }}
                onTimeUpdate={(e) => {
                  if (!e.currentTarget.ended) setPosition(e.currentTarget.currentTime)
                }}
                onEnded={next}
                onError={() => {
                  play(false)
                  report('当前浏览器无法播放这段视频')
                }}
              />
            ) : (
              <div className="timeline-gap">
                {item.image ? <img src={item.image.url} alt="占位参考图" /> : <Clapperboard size={58} />}
                <span>
                  缺片占位 · {seconds(item.plan)}
                  {item.image ? ' · 参考图' : ''}
                </span>
              </div>
            )}
            <button
              className="timeline-stage-action"
              title={playing ? '暂停预览' : '播放预览'}
              onClick={toggle}
              aria-label={playing ? '暂停预览' : '播放预览'}
            >
              {!playing && <Play fill="currentColor" />}
            </button>
            {error && (
              <span className="timeline-error" role="alert">
                {error}
              </span>
            )}
            <span className="timeline-ordinal">
              {pad(index + 1)} / {pad(shots.length)}
            </span>
          </div>
          <aside className="timeline-details">
            <div>
              <small>
                {item.scene || '未分场镜头'}
                {take?.current && ' · ' + take.current.label}
              </small>
              <h3>{item.title}</h3>
              {!!take?.changes.length && (
                <div className="warning timeline-changes">
                  {take.changes.join('、')}已改，正在预览已有成片。
                </div>
              )}
              <div className="timeline-durations">
                <span>计划 {seconds(item.plan)}</span>
                <b>{item.video ? '实长 ' + seconds(item.duration) : '待生成'}</b>
              </div>
              <p>{item.shot?.line || item.prompt || '尚未填写镜头描述'}</p>
            </div>
            <div className="timeline-detail-actions">
              <Button title="镜头前移" disabled={!index} onClick={() => shift(-1)}>
                <ArrowLeft />
              </Button>
              <Button title="镜头后移" disabled={index === shots.length - 1} onClick={() => shift(1)}>
                <ArrowRight />
              </Button>
              <button
                className="minor timeline-focus"
                onClick={() => {
                  focus(item.id)
                  close()
                }}
              >
                <Crosshair />
                定位画布
              </button>
            </div>
          </aside>
        </div>
        <div className="timeline-controls">
          <Button
            title="上一镜"
            className="timeline-previous"
            disabled={!index}
            onClick={() => jump(index - 1)}
          >
            <SkipBack />
          </Button>
          <Button title={playing ? '暂停' : '播放'} className="timeline-play" onClick={toggle}>
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </Button>
          <Button
            title="下一镜"
            className="timeline-next"
            disabled={index === shots.length - 1}
            onClick={() => jump(index + 1)}
          >
            <SkipForward />
          </Button>
          <span className="timeline-clock">
            {time(current, true)} <small>/ {time(preview, true)}</small>
          </span>
          <input
            type="range"
            min="0"
            max={preview}
            step="0.01"
            value={Math.min(current, preview)}
            aria-label="时间线位置"
            className="timeline-seek"
            onChange={(e) => seek(+e.target.value)}
          />
          <Button title={muted ? '取消静音' : '静音'} onClick={() => mute(!muted)}>
            {muted ? <VolumeX /> : <Volume2 />}
          </Button>
          {!!gaps && (
            <label>
              <input
                type="checkbox"
                className="timeline-skip"
                checked={skipGaps}
                disabled={!clips.length}
                onChange={(e) => toggleSkip(e.target.checked)}
              />
              跳过缺片
            </label>
          )}
        </div>
        <div className="timeline-track" aria-label="镜头序列">
          {shots.map((s, i) => (
            <button
              key={s.id}
              data-node-id={s.id}
              ref={i === index ? active : null}
              title={s.title + ' · ' + seconds(s.duration)}
              aria-pressed={i === index}
              className={'timeline-clip ' + (s.video ? 'ready' : 'missing')}
              style={{ width: Math.min(260, Math.max(110, s.duration * 20)) }}
              onClick={() => jump(i)}
            >
              <span>{time(s.start, true)}</span>
              <div className="timeline-film">
                {s.image ? (
                  <img loading="lazy" src={s.image.url} alt="" />
                ) : s.video ? (
                  <Thumb asset={s.video} />
                ) : (
                  <Clapperboard />
                )}
                <strong>{s.title}</strong>
                <small>
                  {s.video
                    ? (takes.get(s.id)?.changes.length ? '输入已改 · ' : '') + seconds(s.duration)
                    : '缺片'}
                </small>
                {i === index && (
                  <i style={{ left: Math.min(99, (pos / Math.max(s.duration, 0.01)) * 100) + '%' }} />
                )}
              </div>
            </button>
          ))}
        </div>
        <footer>
          <p>
            {!stored
              ? '无法保存排序，当前调整仅本次有效。'
              : order.length
                ? '顺序已保存，也会随工程包导出。'
                : '按场次与镜头时间排序。'}
            {gaps > 0 && '时码含缺片占位。'}
          </p>
          {order.length > 0 && (
            <button
              onClick={() => {
                play(false)
                reset()
              }}
            >
              <RotateCcw />
              恢复顺序
            </button>
          )}
          <button
            className="primary timeline-export"
            disabled={!clips.length}
            onClick={() => {
              play(false)
              chooseExport(shots)
            }}
          >
            <Download />
            导出粗剪
          </button>
        </footer>
      </div>
      {exporting && (
        <div className="timeline-confirm-mask">
          <Export shots={exporting} back={() => chooseExport(undefined)} />
        </div>
      )}
    </section>
  )
}

export function Timeline(props: Props) {
  const { graph, assets, runs } = useContext(Studio)
  const [stored, status] = useState(true)
  const [order, setOrder] = useState<string[]>(() => loadOrder(graph))
  function move(ids: string[]) {
    setOrder(ids)
    status(saveOrder(graph.id, ids))
  }
  const sheet = useMemo(() => timeline(graph, assets, runs, order), [graph, assets, runs, order])
  return (
    <div className="shade timeline-shade">
      {sheet.shots.length ? (
        <Player stored={stored} sheet={sheet} order={order} reset={() => move([])} move={move} {...props} />
      ) : (
        <section role="dialog" aria-label="整集时间线" className="dialog timeline-dialog timeline-empty">
          <header>
            <strong>
              <Film />
              整集时间线
            </strong>
            <Button title="关闭时间线" className="timeline-close" onClick={props.close}>
              <X />
            </Button>
          </header>
          <p>添加视频生成节点后，即可在时间线中预览镜头。</p>
        </section>
      )}
    </div>
  )
}
