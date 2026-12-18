import { t, shotUnit, takeLabel, changeLabels } from './language'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  PencilLine,
  ChevronLeft,
  ChevronRight,
  Scissors,
  Columns2,
  Repeat2,
  CheckCircle2,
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
import { selectVersion } from '../shared/graph.mjs'
import { timeline, exportProblem, saveRange, timelineClips, nextShot } from '../shared/timeline.mjs'
import { Button, Studio, Thumb } from './Nodes'
import { download, loadOrder, saveOrder } from './model'
import Finishing, { exportOptions, initialMix, mixProblem } from './Finishing'
import { frameCount } from '../shared/finishing.mjs'
import './timeline.css'

type Sheet = ReturnType<typeof timeline>
type Shot = Sheet['shots'][number]
type Props = { close: () => void; focus: (id: string) => void }
const pad = (n: number) => String(n).padStart(2, '0')
const seconds = (n: number) => Number(n.toFixed(2)) + t(' 秒', 's')
const time = (value: number, precise = false) => {
  const n = Math.floor(Math.max(0, value) * 10 + 0.0001)
  return pad(Math.floor(n / 600)) + ':' + pad(Math.floor(n / 10) % 60) + (precise ? '.' + (n % 10) : '')
}

function Export({ shots, back }: { shots: Shot[]; back: () => void }) {
  const { flush, graph, takes } = useContext(Studio)
  const [first, setFirst] = useState(0)
  const [last, setLast] = useState(shots.length - 1)
  const [running, start] = useState(false)
  const [mix, setMix] = useState(initialMix)
  const [error, report] = useState('')
  const request = useRef<AbortController | null>(null)
  const range = shots.slice(first, last + 1)
  const clips = timelineClips(range)
  const cuts = range.filter((s) => s.cut).length
  const changed = range.filter((s) => s.video && takes.get(s.id)?.changes.length)
  const duration = range.reduce((sum, s) => sum + (s.video ? frameCount(s.duration) : 0), 0) / 24
  const problem = exportProblem(clips.length, duration) || mixProblem(mix)
  useEffect(() => () => request.current?.abort(), [])
  async function run() {
    if (problem || request.current) return
    const ctl = new AbortController()
    request.current = ctl
    start(true)
    report('')
    try {
      const revision = await flush()
      const res = await fetch(cuts || mix.enabled ? '/api/timeline/export-cut' : '/api/timeline/export', {
        method: 'POST',
        signal: ctl.signal,
        ...exportOptions({ projectId: graph.id, revision, clips }, mix),
      })
      if (!res.ok)
        throw Error(
          (await res.json().catch(() => null))?.error ||
            ((cuts || mix.enabled) && res.status === 404
              ? t(
                  '请重启本机画布服务以支持裁切和混音',
                  'Restart the local server to use trimming and audio mixing.',
                )
              : t('导出失败，请重试', 'Export failed. Try again.')),
        )
      const blob = await res.blob()
      if (blob.type !== 'video/mp4' || !blob.size)
        throw Error(t('导出未完成，请检查画布服务', 'Export interrupted. Check the local server.'))
      if (ctl.signal.aborted) return
      const url = URL.createObjectURL(blob)
      download(url, graph.name + t(' · 粗剪.mp4', ' - Rough cut.mp4'))
      setTimeout(() => URL.revokeObjectURL(url), 60000)
      back()
    } catch (e) {
      if (!ctl.signal.aborted) report(e instanceof Error ? e.message : t('导出未完成', 'Export interrupted'))
    } finally {
      request.current = null
      start(false)
    }
  }
  return (
    <section
      className="timeline-options post-export"
      aria-label={t('导出粗剪', 'Export cut')}
      role="dialog"
      aria-modal="true"
    >
      <h3>{t('导出粗剪', 'Export cut')}</h3>
      <div className="timeline-range">
        <label>
          {t('起始镜头', 'First shot')}
          <select autoFocus value={first} disabled={running} onChange={(e) => setFirst(+e.target.value)}>
            {shots.map((s, i) => (
              <option key={s.id} value={i} disabled={i > last}>
                {pad(i + 1)} · {s.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('结束镜头', 'Last shot')}
          <select value={last} disabled={running} onChange={(e) => setLast(+e.target.value)}>
            {shots.map((s, i) => (
              <option key={s.id} value={i} disabled={i < first}>
                {pad(i + 1)} · {s.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      <strong className="post-summary">
        <span>
          {t('导出', 'Export')} {clips.length} {shotUnit(clips.length)} · {seconds(duration)}
        </span>
        {!!cuts && (
          <span className="timeline-cut-count">{t('含 ' + cuts + ' 镜裁切', cuts + ' trimmed')}</span>
        )}
        {range.length > clips.length && (
          <span className="warning">
            {t('跳过 ' + (range.length - clips.length) + ' 个缺片', range.length - clips.length + ' skipped')}
          </span>
        )}
      </strong>
      {!!changed.length && (
        <p className="warning timeline-changes">
          {t(
            changed.length + ' 镜输入已改。导出将使用当前成片，包含',
            'Inputs changed for ' +
              changed.length +
              ' ' +
              shotUnit(changed.length) +
              '. Export uses the chosen takes for ',
          )}
          {changed
            .slice(0, 3)
            .map((s) => s.title)
            .join(t('、', ', '))}
          {changed.length > 3 ? t('等镜头。', ' and others.') : t('。', '.')}
        </p>
      )}
      <p>
        {t(
          '按当前顺序拼接已选版本。导出 MP4，24 fps，最长边 1280 像素。沿用首个成片的画幅，其他画幅留黑边。无声片段默认静音。',
          'Export the chosen takes in order as a 24 fps MP4, up to 1280 px on the long edge. Other aspect ratios get black bars to match the first clip.',
        )}
      </p>
      <Finishing range={range} mix={mix} change={setMix} running={running} />
      {(error || problem) && (
        <p role="alert" className="warning">
          {error || problem}
        </p>
      )}
      {running && (
        <p role="status">
          {t('正在本机转码，请保持时间线打开。', 'Encoding locally. Keep the timeline open.')}
        </p>
      )}
      <div className="row">
        <button className="minor" onClick={back}>
          {running ? t('取消导出', 'Cancel export') : t('返回预览', 'Back to preview')}
        </button>
        <button
          className="primary timeline-confirm"
          disabled={!!problem || running}
          onClick={() => void run()}
        >
          {running ? <LoaderCircle className="spin" /> : <Download />}
          {running ? t('正在导出', 'Exporting') : t('确认导出', 'Export MP4')}
        </button>
      </div>
    </section>
  )
}

type BoundaryProps = { shot: Shot; out: boolean; onEdit: () => void }
function Boundary({ shot, out, onEdit }: BoundaryProps) {
  const [image, show] = useState('')
  const [error, report] = useState('')
  const source = shot.video?.id
  const sec = out ? shot.cut?.end : shot.cut?.start
  useEffect(() => {
    if (!source) return
    const controller = new AbortController()
    let url = ''
    show('')
    report('')
    async function fetchFrame() {
      try {
        const position = out
          ? sec === undefined || sec === shot.video?.duration
            ? 'last'
            : 'time'
          : sec
            ? 'time'
            : 'first'
        const res = await fetch('/api/frame', {
          method: 'POST',
          signal: controller.signal,
          headers: { 'X-Canvas': '1', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            assetId: source,
            position,
            time: out && sec ? Math.max(0, sec - 0.001) : sec,
          }),
        })
        if (!res.ok)
          throw Error(
            (await res.json().catch(() => null))?.error || t('无法读取画面', 'Could not read frame'),
          )
        const blob = await res.blob()
        if (controller.signal.aborted) return
        url = URL.createObjectURL(blob)
        show(url)
      } catch (e) {
        if (!controller.signal.aborted)
          report(e instanceof Error ? e.message : t('无法读取画面', 'Could not read frame'))
      }
    }
    void fetchFrame()
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [source, sec, out, shot.video?.duration])
  const name = out ? t('尾帧', 'Last') : t('首帧', 'First')
  return (
    <figure className="cut-frame">
      <figcaption>
        <strong>{name}</strong>
        <span title={shot.title}>{shot.title}</span>
      </figcaption>
      <div>
        {image ? (
          <img alt={shot.title + ' · ' + name} src={image} />
        ) : !source ? (
          <span>{t('还没有成片', 'No video yet')}</span>
        ) : error ? (
          <span role="alert">{error}</span>
        ) : (
          <LoaderCircle className="spin" aria-label={t('正在读取画面', 'Loading frame')} />
        )}
      </div>
      <button onClick={onEdit} aria-label={t('编辑 ', 'Edit ') + shot.title}>
        <PencilLine />
        {t('编辑镜头', 'Edit shot')}
      </button>
    </figure>
  )
}

function Trim({
  shot,
  back,
  save,
}: {
  shot: Shot
  back: () => void
  save: (start: number, end: number) => void
}) {
  const max = shot.video!.duration!
  const video = useRef<HTMLVideoElement>(null)
  const [start, setStart] = useState(shot.cut?.start ?? 0)
  const [end, setEnd] = useState(shot.cut?.end ?? max)
  const [pos, position] = useState(start)
  const [playing, play] = useState(false)
  const [error, report] = useState('')
  const frame = 1 / 24
  const seek = (sec: number) => {
    play(false)
    video.current?.pause()
    const value = Math.max(0, Math.min(max - 0.001, sec))
    if (video.current?.readyState) video.current.currentTime = value
    position(value)
  }
  const move = (out: boolean, value: number) => {
    if (out) {
      const v = Math.max(start + frame, Math.min(max, value))
      setEnd(v)
      seek(v - 0.001)
    } else {
      const v = Math.min(end - frame, Math.max(0, value))
      setStart(v)
      seek(v)
    }
  }
  const toggle = () => {
    const el = video.current
    if (!el) return
    if (playing) {
      el.pause()
      play(false)
      return
    }
    el.currentTime = start
    play(true)
    void el.play().catch(() => {
      play(false)
      report(t('播放中断，请重试', 'Playback interrupted. Try again.'))
    })
  }
  useEffect(() => {
    if (!playing) return
    const el = video.current!
    let request = 0
    const tick = () => {
      if (el.currentTime >= end || el.ended) {
        seek(end - 0.001)
        return
      }
      position(el.currentTime)
      request = requestAnimationFrame(tick)
    }
    request = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(request)
      el.pause()
    }
  }, [playing, end])
  return (
    <section
      className="timeline-options timeline-trim"
      aria-label={t('裁切镜头', 'Trim shot')}
      role="dialog"
      aria-modal="true"
    >
      <header>
        <h3>
          <Scissors />
          {t('裁切镜头', 'Trim shot')}
        </h3>
        <Button title={t('取消裁切', 'Cancel trim')} onClick={back}>
          <X />
        </Button>
      </header>
      <video
        src={shot.video!.url}
        ref={video}
        playsInline
        preload="auto"
        onLoadedMetadata={(e) => (e.currentTarget.currentTime = pos)}
        onError={() =>
          report(
            t(
              '无法读取视频，请先确认原片可播放',
              'Could not load video. Check that the original file plays.',
            ),
          )
        }
      />
      <div className="trim-scrub">
        <Button
          title={playing ? t('暂停选段', 'Pause selection') : t('播放选段', 'Play selection')}
          onClick={toggle}
        >
          {playing ? <Pause /> : <Play />}
        </Button>
        <input
          autoFocus
          type="range"
          aria-label={t('原片位置', 'Source position')}
          min={0}
          max={max}
          step="any"
          value={pos}
          onChange={(e) => seek(+e.target.value)}
          style={{
            background:
              'linear-gradient(to right,#494850 ' +
              (100 * start) / max +
              '%,var(--purple) ' +
              (100 * start) / max +
              '% ' +
              (100 * end) / max +
              '%,#494850 ' +
              (100 * end) / max +
              '%)',
          }}
        />
        <span>
          {pos.toFixed(2)} / {max.toFixed(2)}
          {t(' 秒', 's')}
        </span>
      </div>
      {[false, true].map((out) => {
        const label = out ? t('出点', 'Out') : t('入点', 'In')
        const value = out ? end : start
        return (
          <div className="trim-handle" key={label}>
            <span>
              {label} <b>{value.toFixed(2)}s</b>
            </span>
            <Button
              title={label + t('前移一帧', ' one frame earlier')}
              onClick={() => move(out, value - frame)}
            >
              <ChevronLeft />
            </Button>
            <input
              type="range"
              aria-label={label}
              value={value}
              min={0}
              max={max}
              step="any"
              onChange={(e) => move(out, +e.target.value)}
            />
            <Button
              title={label + t('后移一帧', ' one frame later')}
              onClick={() => move(out, value + frame)}
            >
              <ChevronRight />
            </Button>
            <button
              className="minor"
              onClick={() => move(out, pos)}
              title={t('设当前位置为', 'Set playhead as ') + label}
            >
              {t('设为', 'Set ')}
              {label}
            </button>
          </div>
        )
      })}
      <p>
        {t('保留', 'Keep')} <b>{seconds(end - start)}</b>
        {t(
          '，仅影响当前文件在本镜的预览和粗剪。原片和其他镜头的参考素材保持不变。',
          ' for preview and export of this shot only. The original and references stay unchanged.',
        )}
      </p>
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
      <div className="row">
        <button
          className="trim-reset"
          onClick={() => {
            setStart(0)
            setEnd(max)
            seek(0)
          }}
        >
          <RotateCcw />
          {t('恢复原长', 'Reset trim')}
        </button>
        <button className="minor" onClick={back}>
          {t('取消', 'Cancel')}
        </button>
        <button
          className="primary"
          onClick={() => {
            try {
              save(start, Math.min(end, max))
            } catch (e) {
              report(e instanceof Error ? e.message : t('无法裁切', 'Could not trim'))
            }
          }}
        >
          {t('应用裁切', 'Apply trim')}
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
  const { takes, open, graph, edit } = useContext(Studio)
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
  const [pairView, showPair] = useState(false)
  const [loop, setLoop] = useState<[number, number]>()
  const [trimming, trim] = useState('')
  const [cycle, replay] = useState(0)
  const sourceKey = JSON.stringify([item.id, item.video?.id, item.cut?.start, item.cut?.end])
  const trimOpen = trimming === sourceKey && !!item.video
  const blocked = !!exporting || trimOpen
  const from = item.cut?.start || 0
  const pairIndex =
    loop && loop[1] - loop[0] === 1 && loop[1] < shots.length ? loop[0] : Math.min(index, shots.length - 2)
  const pairAvailable = pairIndex >= 0 && !!shots[pairIndex].video && !!shots[pairIndex + 1].video
  const checking = pairView && pairIndex >= 0
  const loopMode = !loop ? 'sequence' : loop[0] === loop[1] ? 'one' : 'pair'
  function setPosition(sec: number) {
    offset.current = sec
    position(sec)
  }
  function pause() {
    play(false)
    const el = video.current
    if (!el) return
    el.pause()
    if (!el.seeking && el.readyState >= 1)
      setPosition(Math.max(0, Math.min(item.duration, el.currentTime - from)))
  }
  function editShot(id: string) {
    pause()
    open({ type: 'shot', id })
  }
  function jump(i: number, at = 0) {
    const next = shots[i]
    if (!next) return
    const time = Math.min(at, Math.max(0, next.duration - 0.01))
    if (i === index && video.current?.readyState) {
      video.current.currentTime = from + time
      if (playing && video.current.paused) replay((n) => n + 1)
    }
    setPosition(time)
    select(next.id)
    finish(false)
    report('')
  }
  function navigate(i: number, at = 0) {
    if (!shots[i]) return
    if (loopMode === 'one') setLoop(shots[i].video ? [i, i] : undefined)
    if (loop && loopMode === 'pair' && (i < loop[0] || i > loop[1])) setLoop(undefined)
    jump(i, at)
  }
  function next() {
    const to = nextShot(shots, index, loop, skipGaps)
    if (to < 0) {
      play(false)
      finish(true)
      setPosition(item.duration)
    } else jump(to)
  }
  function playPair() {
    if (!pairAvailable) return
    showPair(false)
    setLoop([pairIndex, pairIndex + 1])
    jump(pairIndex)
    play(true)
  }
  function toggle() {
    if (playing) {
      pause()
      return
    }
    if (checking) showPair(false)
    const playable = nextShot(shots, index - 1, loop, skipGaps)
    if (end || playable < 0) jump(nextShot(shots, -1, loop, skipGaps))
    else if (playable !== index) jump(playable)
    report('')
    play(true)
  }
  function seek(sec: number) {
    const i = shots.findIndex((s) => s.start + s.duration > sec)
    const to = i === -1 ? shots.length - 1 : i
    showPair(false)
    navigate(to, sec - shots[to].start)
  }
  function shift(delta: number) {
    const ids = shots.map((s) => s.id)
    ids.splice(index, 1)
    ids.splice(index + delta, 0, item.id)
    pause()
    finish(false)
    setLoop(undefined)
    move(ids)
  }
  function restore(el: HTMLVideoElement) {
    const sec = Math.max(0, Math.min(offset.current, item.duration - 0.01))
    if (sec !== offset.current && !end) setPosition(sec)
    el.currentTime = Math.min(from + sec, el.duration)
  }
  useEffect(() => {
    const el = video.current
    if (el && el.readyState >= 1) restore(el)
    report('')
  }, [sourceKey, checking])
  const advance = useRef(next)
  advance.current = next
  useEffect(() => {
    active.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [selected, index])
  useEffect(() => {
    if (!blocked) dialog.current?.focus({ preventScroll: true })
  }, [blocked])
  useEffect(() => {
    if (!playing || blocked || checking) return
    const el = video.current
    if (el) {
      let mounted = true
      let request = 0
      function done() {
        if (!mounted) return
        mounted = false
        el!.pause()
        advance.current()
      }
      const watch = () => {
        if (!mounted) return
        if (!el.seeking && item.cut && el.currentTime >= item.cut.end) {
          done()
          return
        }
        request = requestAnimationFrame(watch)
      }
      el.addEventListener('ended', done)
      if (item.cut) request = requestAnimationFrame(watch)
      void el.play().catch(() => {
        if (mounted) {
          play(false)
          report(
            t(
              '播放中断，请检查视频格式或重新点击播放',
              'Playback interrupted. Check the file format or try again.',
            ),
          )
        }
      })
      return () => {
        mounted = false
        cancelAnimationFrame(request)
        el.removeEventListener('ended', done)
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
      const sec = offset.current + (now - last) / 1000
      last = now
      if (sec >= item.duration) {
        clearInterval(timer)
        advance.current()
      } else setPosition(sec)
    }, 50)
    return () => clearInterval(timer)
  }, [sourceKey, playing, skipGaps, item.duration, cycle, blocked, checking])
  const current = item.start + Math.min(item.duration, pos)
  return (
    <section
      ref={dialog}
      className="dialog timeline-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={t('整集时间线', 'Episode timeline')}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          if (trimOpen || (checking && !exporting)) {
            e.stopPropagation()
            if (trimOpen) trim('')
            else showPair(false)
            return
          }
          if (exporting) {
            e.stopPropagation()
            chooseExport(undefined)
          }
          return
        }
        e.stopPropagation()
        if (
          blocked ||
          e.metaKey ||
          e.ctrlKey ||
          e.altKey ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLSelectElement
        )
          return
        if (e.key === 'ArrowLeft') navigate(index - 1)
        else if (e.key === 'ArrowRight') navigate(index + 1)
        else if (e.key.toLowerCase() === 'e' && !e.repeat && !e.nativeEvent.isComposing) editShot(item.id)
        else if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) toggle()
        else return
        e.preventDefault()
      }}
    >
      <header inert={blocked}>
        <strong>
          <Film />
          {t('整集时间线', 'Episode timeline')}
        </strong>
        <div className="timeline-summary">
          <span>
            {shots.length} {shotUnit(shots.length)}
          </span>
          <span>
            {t('计划', 'Plan')} {time(planned)}
          </span>
          <span>
            {t('成片 ' + clips.length + ' 镜', clips.length + ' ready')} · {time(actual, true)}
          </span>
          <span>{gaps ? t('缺片 ' + gaps + ' 镜', gaps + ' missing') : t('全部就绪', 'All ready')}</span>
        </div>
        <Button title={t('关闭时间线', 'Close timeline')} className="timeline-close" onClick={close}>
          <X />
        </Button>
      </header>
      <div className="timeline-body" inert={blocked}>
        <div className="timeline-main">
          <div className={'timeline-stage' + (checking ? ' junction-open' : '')}>
            {checking ? (
              <div className="cut-junction">
                {[shots[pairIndex], shots[pairIndex + 1]].map((s, j) => (
                  <Boundary key={s.id + '-' + j} shot={s} out={!j} onEdit={() => editShot(s.id)} />
                ))}
                <button className="minor" disabled={!pairAvailable} onClick={playPair}>
                  <Repeat2 />
                  {pairAvailable
                    ? t('循环播放这两镜', 'Loop these shots')
                    : t('两镜都有成片后可循环播放', 'Both shots need video to loop')}
                </button>
              </div>
            ) : (
              <>
                {item.video ? (
                  <video
                    key={sourceKey}
                    ref={video}
                    src={item.video.url}
                    muted={muted}
                    playsInline
                    preload="auto"
                    onLoadedMetadata={(e) => restore(e.currentTarget)}
                    onTimeUpdate={(e) => {
                      const el = e.currentTarget
                      if (playing && !el.paused && !el.ended && !el.seeking)
                        setPosition(Math.min(item.duration, Math.max(0, el.currentTime - from)))
                    }}
                    onError={() => {
                      play(false)
                      report(t('当前浏览器无法播放这段视频', 'Your browser cannot play this clip.'))
                    }}
                  />
                ) : (
                  <div className="timeline-gap">
                    {item.image ? (
                      <img src={item.image.url} alt={t('占位参考图', 'Reference still')} />
                    ) : (
                      <Clapperboard size={58} />
                    )}
                    <span>
                      {t('缺片占位', 'Gap')} · {seconds(item.plan)}
                      {item.image ? t(' · 参考图', ' · Reference') : ''}
                    </span>
                  </div>
                )}
                <button
                  className="timeline-stage-action"
                  title={playing ? t('暂停预览', 'Pause preview') : t('播放预览', 'Play preview')}
                  onClick={toggle}
                  aria-label={playing ? t('暂停预览', 'Pause preview') : t('播放预览', 'Play preview')}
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
              </>
            )}
          </div>
          <aside className="timeline-details">
            <div className="timeline-description">
              <small>{item.scene || t('未分场镜头', 'No scene')}</small>
              <h3 title={item.title}>{item.title}</h3>
              {take?.current && (
                <div className="timeline-version">
                  {take.current.finalized ? (
                    <span>
                      <CheckCircle2 />
                      {takeLabel(take.current.label)} · {t('已定稿', 'Final')}
                    </span>
                  ) : take.versions.length < 2 ? (
                    <span>{takeLabel(take.current.label)}</span>
                  ) : (
                    <select
                      aria-label={t('时间线切换成片版本', 'Switch timeline take')}
                      value={take.current.id}
                      onChange={(e) => {
                        pause()
                        finish(false)
                        edit(take.resultId, selectVersion(e.target.value))
                      }}
                    >
                      {take.versions.map((v) => (
                        <option key={v.id} value={v.id}>
                          {takeLabel(v.label)}
                          {v.run ? t(' · 种子 ', ' · Seed ') + v.run.input.seed : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
              {!!take?.changes.length && (
                <div className="warning timeline-changes">
                  {changeLabels(take.changes)}
                  {t('已改，正在预览已有成片。', ' changed. Showing the existing video.')}
                </div>
              )}
              <div className="timeline-durations">
                <span>
                  {t('计划', 'Plan')} {seconds(item.plan)}
                </span>
                <b>
                  {item.video
                    ? (item.cut ? t('裁切后 ', 'Trimmed ') : t('实长 ', 'Actual ')) + seconds(item.duration)
                    : t('待生成', 'No video yet')}
                </b>
              </div>
              <p>{item.shot?.line || item.prompt || t('尚未填写镜头描述', 'No shot description yet')}</p>
            </div>
            <div className="timeline-cut-tools">
              <button
                className="minor"
                aria-pressed={checking}
                disabled={shots.length < 2}
                onClick={() => {
                  pause()
                  showPair(!checking)
                }}
              >
                <Columns2 />
                {checking ? t('返回预览', 'Back to preview') : t('衔接检查', 'Continuity')}
              </button>
              <button
                className="minor"
                title={t('调整当前镜头的入点和出点', 'Set in and out points for this shot')}
                disabled={!item.video || item.duration < 1 / 24 - 1e-6}
                onClick={() => {
                  pause()
                  trim(sourceKey)
                }}
              >
                <Scissors />
                {item.cut ? t('调整裁切', 'Edit trim') : t('裁切', 'Trim')}
              </button>
            </div>
            <div className="timeline-detail-actions">
              <Button title={t('镜头前移', 'Move earlier')} disabled={!index} onClick={() => shift(-1)}>
                <ArrowLeft />
              </Button>
              <Button
                title={t('镜头后移', 'Move later')}
                disabled={index === shots.length - 1}
                onClick={() => shift(1)}
              >
                <ArrowRight />
              </Button>
              <button
                className="icon timeline-focus"
                aria-label={t('定位画布', 'Locate on canvas')}
                title={t('定位画布', 'Locate on canvas')}
                onClick={() => {
                  focus(item.id)
                  close()
                }}
              >
                <Crosshair />
              </button>
              <button
                title={t('编辑此镜 E', 'Edit shot · E')}
                className="minor timeline-edit"
                onClick={() => editShot(item.id)}
              >
                <PencilLine />
                {t('编辑此镜', 'Edit shot')}
              </button>
            </div>
          </aside>
        </div>
        <div className="timeline-controls">
          <Button
            title={t('上一镜', 'Previous shot')}
            className="timeline-previous"
            disabled={!index}
            onClick={() => navigate(index - 1)}
          >
            <SkipBack />
          </Button>
          <Button
            title={playing ? t('暂停', 'Pause') : t('播放', 'Play')}
            className="timeline-play"
            onClick={toggle}
          >
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </Button>
          <Button
            title={t('下一镜', 'Next shot')}
            className="timeline-next"
            disabled={index === shots.length - 1}
            onClick={() => navigate(index + 1)}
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
            aria-label={t('时间线位置', 'Timeline position')}
            className="timeline-seek"
            onChange={(e) => seek(+e.target.value)}
          />
          <Button title={muted ? t('取消静音', 'Unmute') : t('静音', 'Mute')} onClick={() => mute(!muted)}>
            {muted ? <VolumeX /> : <Volume2 />}
          </Button>
          <label className="timeline-loop">
            <Repeat2 />
            <select
              aria-label={t('播放模式', 'Playback mode')}
              value={loopMode}
              onChange={(e) => {
                if (e.target.value === 'sequence') setLoop(undefined)
                else if (e.target.value === 'one') {
                  showPair(false)
                  setLoop([index, index])
                } else {
                  showPair(false)
                  setLoop([pairIndex, pairIndex + 1])
                }
              }}
            >
              <option value="sequence">{t('顺序播放', 'Sequence')}</option>
              <option value="one" disabled={!item.video}>
                {t('单镜循环', 'Loop shot')}
              </option>
              <option value="pair" disabled={!pairAvailable && loopMode !== 'pair'}>
                {t('双镜循环', 'Loop pair')}
              </option>
            </select>
          </label>
          {!!gaps && (
            <label>
              <input
                type="checkbox"
                className="timeline-skip"
                checked={skipGaps}
                disabled={!clips.length}
                onChange={(e) => toggleSkip(e.target.checked)}
              />
              {t('跳过缺片', 'Skip gaps')}
            </label>
          )}
        </div>
        <div className="timeline-track" aria-label={t('镜头序列', 'Shot list')}>
          {shots.map((s, i) => (
            <button
              key={s.id}
              data-node-id={s.id}
              ref={i === index ? active : null}
              title={s.title + ' · ' + seconds(s.duration)}
              aria-pressed={i === index}
              className={
                'timeline-clip ' +
                (s.video ? 'ready' : 'missing') +
                (loop && i >= loop[0] && i <= loop[1] ? ' loop-member' : '')
              }
              style={{ width: Math.min(260, Math.max(110, s.duration * 20)) }}
              onClick={() => navigate(i)}
            >
              <span>{time(s.start, true)}</span>
              <div className="timeline-film">
                {s.video ? (
                  <Thumb asset={s.video} />
                ) : s.image ? (
                  <img loading="lazy" src={s.image.url} alt="" />
                ) : (
                  <Clapperboard />
                )}
                <strong>{s.title}</strong>
                <small>
                  {s.video
                    ? (takes.get(s.id)?.changes.length ? t('输入已改 · ', 'Changed · ') : '') +
                      (s.cut ? t('裁切 · ', 'Trim · ') : '') +
                      seconds(s.duration)
                    : t('缺片', 'Gap')}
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
              ? t(
                  '无法保存排序，当前调整仅本次有效。',
                  'Order could not be saved. Changes last for this session only.',
                )
              : order.length
                ? t('顺序已保存，也会随工程包导出。', 'Order saved and included in project exports.')
                : t('按场次与镜头时间排序。', 'Ordered by scene and shot time.')}
            {gaps > 0 && t('时码含缺片占位。', ' Timecode includes gaps.')}
          </p>
          {order.length > 0 && (
            <button
              onClick={() => {
                play(false)
                setLoop(undefined)
                reset()
              }}
            >
              <RotateCcw />
              {t('恢复顺序', 'Reset order')}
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
            {t('导出粗剪', 'Export cut')}
          </button>
        </footer>
      </div>
      {trimOpen && (
        <div className="timeline-confirm-mask">
          <Trim
            shot={item}
            back={() => trim('')}
            save={(start, end) => {
              const data = graph.nodes.find((n) => n.id === item.id)!.data
              const cuts = saveRange(
                data.cuts,
                { assetId: item.video!.id, start, end },
                item.video!.duration!,
              )
              edit(item.id, { cuts })
              setPosition(0)
              finish(false)
              trim('')
              if (video.current?.readyState) video.current.currentTime = start
            }}
          />
        </div>
      )}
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
        <section
          role="dialog"
          aria-label={t('整集时间线', 'Episode timeline')}
          className="dialog timeline-dialog timeline-empty"
        >
          <header>
            <strong>
              <Film />
              {t('整集时间线', 'Episode timeline')}
            </strong>
            <Button
              title={t('关闭时间线', 'Close timeline')}
              className="timeline-close"
              onClick={props.close}
            >
              <X />
            </Button>
          </header>
          <p>
            {t(
              '添加视频生成节点后，即可在时间线中预览镜头。',
              'Add a video generation node to preview shots here.',
            )}
          </p>
        </section>
      )}
    </div>
  )
}
