import { useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  ArrowLeftRight,
  Check,
  Columns2,
  Film,
  Pause,
  Pin,
  Play,
  RotateCcw,
  StepBack,
  StepForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import {
  comparisonPair,
  comparisonVersions,
  promptChanges,
  reviewTime,
  stepTime,
} from '../shared/compare.mjs'
import { Button, Studio } from './Nodes'
import { selectVersion } from '../shared/graph.mjs'
import { sizeText } from './model'
import './compare.css'

type Version = ReturnType<typeof comparisonVersions>[number]
const sides = ['A', 'B']
const clock = (time: number) => {
  const f = Math.floor(time * 24 + 0.0001)
  return [Math.floor(f / 1440), Math.floor(f / 24) % 60, f % 24]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}

function Differences({ pair }: { pair: Version[] }) {
  const [a, b] = pair.map((v) => v?.run?.input)
  const text = useMemo(() => (a && b ? promptChanges(a.prompt, b.prompt) : null), [a?.prompt, b?.prompt])
  const changed = Boolean(a && b && a.prompt !== b.prompt)
  return (
    <div className="compare-details">
      {pair.map((v, i) => {
        const run = v?.run,
          input = run?.input
        const other = pair[1 - i]?.run,
          peer = other?.input
        return (
          <section className="compare-data" key={i}>
            <strong>
              {sides[i]} · {run ? '生成参数' : '视频信息'}
            </strong>
            {run && <time>{new Date(run.created).toLocaleString('zh-CN', { hour12: false })}</time>}
            {input ? (
              <>
                <div className="compare-values">
                  {run?.model && (
                    <span className={other && run.model !== other.model ? 'diff' : ''}>{run.model}</span>
                  )}
                  {(['ratio', 'duration', 'steps', 'seed'] as const).map((key, j) => (
                    <span key={key} className={peer && peer[key] !== input[key] ? 'diff' : ''}>
                      {['画幅', '时长', '步数', '种子'][j]} {input[key]}
                      {key === 'duration' ? ' 秒' : ''}
                    </span>
                  ))}
                </div>
                {input.files.length > 0 && (
                  <div className="compare-values compare-files">
                    {input.files.map((f, j) => {
                      const ref = peer?.files[j]
                      return (
                        <span
                          title={f.title}
                          key={j}
                          className={peer && (f.id !== ref?.id || f.label !== ref?.label) ? 'diff' : ''}
                        >
                          {f.label} · {f.title}
                        </span>
                      )
                    })}
                  </div>
                )}
                <h4>提示词 {text && <small>{changed ? '不同处已高亮' : '内容相同'}</small>}</h4>
                <p>
                  {text
                    ? text[i].map((s, j) => (s.changed ? <mark key={j}>{s.text}</mark> : s.text))
                    : input.prompt}
                </p>
              </>
            ) : (
              <p>{v ? '此视频没有生成参数和提示词记录。' : '还没有可对比的视频。'}</p>
            )}
          </section>
        )
      })}
    </div>
  )
}

// Both players use the same absolute time. For clips of unequal length, the
// longer player drives the clock and the shorter player holds its final frame.
function Players({ pair }: { pair: Version[] }) {
  const { edit, busy, open, graph } = useContext(Studio)
  const videos = useRef<(HTMLVideoElement | null)[]>([])
  // The player can mount after an already-cached video's metadata event.
  // Start with ffprobe's values, then use the actual player durations.
  const [lengths, setLengths] = useState(() => pair.map((v) => v?.asset.duration || 0))
  const [sound, setSound] = useState(-1)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [error, fail] = useState('')
  const [broken, setBroken] = useState<number[]>([])
  const wrap = useRef<HTMLDivElement>(null)
  const frame = useRef(0)
  const token = useRef(0)
  const end = Math.max(...lengths)
  const ready = end > 0 && pair.every((v, i) => !v || lengths[i] > 0 || broken.includes(i))
  const leader = lengths.indexOf(end)
  const master = () => videos.current[leader]
  function stop() {
    ++token.current
    cancelAnimationFrame(frame.current)
    videos.current.forEach((v) => v?.pause())
    setPlaying(false)
  }
  useEffect(() => {
    const nodes = videos.current.slice()
    function visibility() {
      if (document.hidden) stop()
    }
    document.addEventListener('visibilitychange', visibility)
    return () => {
      ++token.current
      cancelAnimationFrame(frame.current)
      nodes.forEach((v) => v?.pause())
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [])
  function seek(t: number) {
    stop()
    const target = reviewTime(t, end)
    videos.current.forEach((v, i) => {
      if (v && lengths[i]) v.currentTime = Math.min(lengths[i], target)
    })
    setTime(target)
  }
  function toggle() {
    if (!ready) return
    if (playing) {
      seek(master()?.currentTime ?? time)
      return
    }
    fail('')
    const start = time >= end ? 0 : time
    const current = ++token.current
    function tick() {
      const main = master()
      if (!main || current !== token.current) return
      const at = main.currentTime
      setTime(at)
      if (main.ended || at >= end) {
        seek(end)
        return
      }
      const peer = videos.current[1 - leader]
      if (peer && !peer.seeking && lengths[1 - leader]) {
        const target = Math.min(lengths[1 - leader], at)
        if (Math.abs(peer.currentTime - target) > 0.075) peer.currentTime = target
      }
      frame.current = requestAnimationFrame(tick)
    }
    const tasks = videos.current.map((v, i) => {
      if (!v || !lengths[i]) return
      v.currentTime = Math.min(start, lengths[i])
      if (start < lengths[i]) return v.play()
    })
    setTime(start)
    setPlaying(true)
    Promise.all(tasks)
      .then(() => {
        if (token.current === current) frame.current = requestAnimationFrame(tick)
      })
      .catch(() => {
        if (token.current !== current) return
        stop()
        fail('无法同步播放，请重试或更换浏览器支持的视频。')
      })
  }
  function step(direction: number) {
    seek(stepTime(playing ? (master()?.currentTime ?? time) : time, direction, end))
  }
  function keys(e: KeyboardEvent) {
    if (!ready || e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLSelectElement) return
    if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) toggle()
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') step(e.key === 'ArrowLeft' ? -1 : 1)
    else return
    e.preventDefault()
  }
  useEffect(() => {
    wrap.current?.focus({ preventScroll: true })
  }, [])
  return (
    <div ref={wrap} tabIndex={-1} onKeyDown={keys} className="compare-players">
      <div className="compare-pair">
        {pair.map((v, i) => {
          const fixed = v?.resultId && graph.nodes.find((n) => n.id === v.resultId)?.data.finalized
          const resultId = v?.resultId,
            runId = v?.versionId
          const status = v?.pinned ? '已固定' : v?.current ? '使用中' : ''
          return (
            <div key={i} className="compare-clip">
              {v ? (
                <>
                  <div className="compare-screen" onClick={toggle}>
                    {broken.includes(i) ? (
                      <p>无法解码 {sides[i]}，请换用 H.264 视频。</p>
                    ) : (
                      <video
                        className="compare-video"
                        ref={(el) => {
                          videos.current[i] = el
                        }}
                        aria-label={sides[i] + ' 预览'}
                        src={v.asset.url}
                        playsInline
                        muted={sound !== i}
                        preload="auto"
                        onLoadedMetadata={(e) => {
                          const len = e.currentTarget.duration
                          setLengths((ls) =>
                            ls.map((value, k) =>
                              i === k
                                ? Number.isFinite(len) && len > 0
                                  ? len
                                  : v.asset.duration || 0
                                : value,
                            ),
                          )
                        }}
                        onError={() => {
                          stop()
                          setBroken((arr) => [...arr, i])
                          setLengths((ls) => ls.map((value, k) => (i === k ? 0 : value)))
                        }}
                      />
                    )}
                    {time >= lengths[i] && lengths[i] > 0 && lengths[i] < end && (
                      <span className="compare-hold">停留在尾帧</span>
                    )}
                  </div>
                  <div className="compare-clip-info">
                    <span>
                      {sizeText(v.asset)} · {(lengths[i] || v.asset.duration || 0).toFixed(2)} 秒
                    </span>
                    {status && (
                      <small>
                        <Check />
                        {status}
                      </small>
                    )}
                    <button
                      className="compare-pin"
                      disabled={broken.includes(i)}
                      onClick={() => {
                        stop()
                        open({
                          type: 'frame',
                          id: v.asset.id,
                          owner: v.owner,
                          time: Math.min(time, lengths[i]),
                        })
                      }}
                    >
                      取帧
                    </button>
                    {resultId && runId && (
                      <button
                        className="compare-pin"
                        disabled={!!busy || broken.includes(i)}
                        title={
                          busy
                            ? '任务结束后可选用版本'
                            : v.pinned
                              ? '取消固定，跟随最近成功的版本'
                              : '用于对应镜头的结果卡和下游引用'
                        }
                        onClick={() =>
                          fixed
                            ? open({ type: 'shot', id: v.owner, previewId: runId })
                            : edit(resultId, selectVersion(v.pinned ? undefined : runId))
                        }
                      >
                        {v.pinned ? <RotateCcw /> : <Pin />}
                        {fixed ? '管理定稿' : v.pinned ? '跟随最新' : v.current ? '固定此版' : '采用此版'}
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <div className="compare-screen compare-placeholder">
                  <Film />
                  <strong>还差一个版本</strong>
                  <p>生成同一镜头的另一版，或从素材库导入一段视频。</p>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="compare-transport">
        <div className="compare-buttons">
          <Button title="前一帧" onClick={() => step(-1)} disabled={!ready || time <= 0}>
            <StepBack />
          </Button>
          <Button
            className="compare-play"
            title={playing ? '同步暂停' : '同步播放'}
            onClick={toggle}
            disabled={!ready}
          >
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </Button>
          <Button title="后一帧" onClick={() => step(1)} disabled={!ready || time >= end}>
            <StepForward />
          </Button>
        </div>
        <div className="compare-progress">
          <time>{clock(time)}</time>
          <input
            className="compare-seek"
            type="range"
            aria-label="对比进度"
            min={0}
            max={end || 1}
            step="any"
            value={time}
            disabled={!ready}
            onChange={(e) => seek(Number(e.target.value))}
          />
          <time>{clock(end)}</time>
        </div>
        <div className="compare-sound" role="group" aria-label="监听声道">
          {[-1, 0, 1].map((i) => (
            <button
              key={i}
              title={i < 0 ? '静音' : '监听 ' + sides[i]}
              aria-label={i < 0 ? '静音' : '监听 ' + sides[i]}
              aria-pressed={sound === i}
              onClick={() => setSound(i)}
              disabled={i >= 0 && !lengths[i]}
            >
              {i < 0 ? (
                <VolumeX />
              ) : (
                <>
                  <Volume2 />
                  {sides[i]}
                </>
              )}
            </button>
          ))}
        </div>
      </div>
      {error && (
        <div role="alert" className="warning">
          {error}
        </div>
      )}
      <div className="compare-help">
        按 24 fps 对齐 · 空格播放或暂停 · ← → 逐帧查看
        {ready && pair[1] && Math.abs(lengths[0] - lengths[1]) > 0.01 ? ' · 较短视频在结尾保持最后一帧' : ''}
      </div>
    </div>
  )
}

export function Compare({ id, close }: { id?: string; close: () => void }) {
  const { graph, assets, runs } = useContext(Studio)
  const versions = useMemo(() => comparisonVersions(graph, assets, runs, id), [graph, assets, runs, id])
  const [chosen, choose] = useState(() => comparisonPair(versions).map((v) => v?.key))
  const pair = comparisonPair(versions, chosen)
  const groups = [...new Set(versions.map((v) => v.group))]
  const keys = pair.map((v) => v?.key)
  function change(i: number, key: string) {
    choose(key === keys[1 - i] ? keys.slice().reverse() : keys.map((k, j) => (i === j ? key : k)))
  }
  return (
    <div
      className="shade compare-shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section className="dialog compare-dialog" role="dialog" aria-modal="true" aria-label="双版本对比">
        <header>
          <div className="row">
            <Columns2 />
            <strong>双版本对比</strong>
            {pair[1] && (
              <small>
                {pair[0].asset.id === pair[1].asset.id
                  ? '视频文件相同'
                  : pair[0].owner && pair[0].owner === pair[1].owner
                    ? '同镜版本'
                    : pair.every((v) => v.run)
                      ? '跨镜对比'
                      : '视频对比'}
              </small>
            )}
          </div>
          <Button title="关闭" onClick={close}>
            <X />
          </Button>
        </header>
        {pair[0] ? (
          <div className="panel-body">
            <div className="compare-pickers">
              {pair.map((v, i) => (
                <label key={i}>
                  <b>{sides[i]}</b>
                  <select
                    aria-label={sides[i] + ' 版本'}
                    title={v?.title}
                    value={v?.key || ''}
                    disabled={versions.length < 2}
                    onChange={(e) => change(i, e.target.value)}
                  >
                    {!v && <option value="">等待另一段视频</option>}
                    {groups.map((group) => (
                      <optgroup key={group} label={group}>
                        {versions
                          .filter((x) => x.group === group)
                          .map((x) => (
                            <option key={x.key} value={x.key}>
                              {x.title}
                              {x.current ? ' · 当前' : ''}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
              ))}
              <Button
                className="compare-swap"
                title="交换 A / B"
                disabled={!pair[1]}
                onClick={() => choose(keys.slice().reverse())}
              >
                <ArrowLeftRight />
              </Button>
            </div>
            <Players key={keys.join('|')} pair={pair} />
            <Differences pair={pair} />
          </div>
        ) : (
          <div className="compare-empty">
            <Film />
            <strong>暂无可对比的视频</strong>
            <p>在画布中生成成片或添加视频素材后，再打开双版本对比。</p>
            <button autoFocus className="minor" onClick={close}>
              返回画布
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
