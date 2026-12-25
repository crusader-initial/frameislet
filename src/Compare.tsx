import { usesVideoField } from '../shared/providers.mjs'
import { msr } from './ltx'
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type CSSProperties,
} from 'react'
import {
  ArrowLeftRight,
  Check,
  Columns2,
  SplitSquareHorizontal,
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
  comparisonDelta,
  comparisonVersions,
  promptChanges,
  reviewTime,
  stepTime,
} from '../shared/compare.mjs'
import { Button, Studio, Thumb } from './Nodes'
import { elapsedTime } from '../shared/generation.mjs'
import { roleName, modeName } from '../shared/videoRoles.mjs'
import { language, t, statusLabel } from './language'
import { selectVersion } from '../shared/graph.mjs'
import { sizeText } from './model'
import './compare.css'

type Version = ReturnType<typeof comparisonVersions>[number]
function optionName(version: Version) {
  return version.owner && !version.run
    ? version.title.replace(/ · V0 原版$/, t(' · V0 原版', ' · V0 Original'))
    : version.title
}
const sides = ['A', 'B']
const clock = (time: number) => {
  const f = Math.floor(time * 24 + 0.0001)
  return [Math.floor(f / 1440), Math.floor(f / 24) % 60, f % 24]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}

function Differences({ pair }: { pair: Version[] }) {
  const { assets } = useContext(Studio)
  const [a, b] = pair.map((v) => v?.run?.input)
  const text = useMemo(() => (a && b ? promptChanges(a.prompt, b.prompt) : null), [a?.prompt, b?.prompt])
  const [only, setOnly] = useState(false)
  const delta = comparisonDelta(pair)
  const labels = {
    videoMode: t('生成模式', 'Mode'),
    resolution: t('分辨率', 'Resolution'),
    ltxBackground: t('末图作背景', 'Last image as background'),
    ratio: t('画幅', 'Ratio'),
    duration: t('时长', 'Duration'),
    steps: t('步数', 'Steps'),
    seed: t('种子', 'Seed'),
  }
  const changes = [
    delta.model && t('模型', 'Model'),
    ...delta.fields.map((key) => labels[key as keyof typeof labels]),
    delta.references.length > 0 && t('参考素材', 'References'),
    delta.prompt && t('提示词', 'Prompt'),
  ].filter(Boolean)
  const filter = only && delta.available && changes.length > 0
  const slots = filter ? delta.references : delta.files
  return (
    <>
      <div className="compare-summary">
        <strong>{t('生成输入', 'Generation inputs')}</strong>
        <span>
          {!delta.available
            ? t('部分视频没有生成记录', 'Missing generation history')
            : changes.length
              ? t('差异项 · ', 'Differences · ') + changes.join(' / ')
              : t('已记录的输入相同', 'No differences in recorded inputs')}
        </span>
        {delta.available && changes.length > 0 && (
          <button aria-pressed={filter} onClick={() => setOnly(!only)}>
            {filter ? t('显示全部', 'Show all') : t('只看差异', 'Differences only')}
          </button>
        )}
      </div>
      <div className="compare-details">
        {pair.map((v, i) => {
          const run = v?.run,
            input = run?.input
          const elapsed = delta.elapsed[i]
          return (
            <section className="compare-data" key={i}>
              <strong>
                {sides[i]} · {run ? t('生成参数', 'Settings') : t('视频信息', 'Video')}
              </strong>
              {run && (
                <time>{new Date(run.created).toLocaleString(t('zh-CN', 'en-US'), { hour12: false })}</time>
              )}
              {input ? (
                <>
                  <div className="compare-values">
                    {(!filter || delta.model) && (
                      <span className={delta.model ? 'diff' : ''}>
                        {t('模型', 'Model')} {run.model || t('未记录', 'Unknown')}
                      </span>
                    )}
                    <span
                      title={t(
                        '从任务创建到完成，包含等待时间',
                        'From job creation to completion, including wait time',
                      )}
                    >
                      {t('用时', 'Elapsed')}{' '}
                      {elapsed !== undefined ? elapsedTime(elapsed) : t('未记录', 'Unknown')}
                    </span>
                    {(!filter || delta.fields.includes('videoMode')) && (
                      <span className={delta.fields.includes('videoMode') ? 'diff' : ''}>
                        {labels.videoMode} {modeName(input.videoMode || 'auto', language === 'en')}
                      </span>
                    )}
                    {run.protocol === msr && (!filter || delta.fields.includes('ltxBackground')) && (
                      <span className={delta.fields.includes('ltxBackground') ? 'diff' : ''}>
                        {labels.ltxBackground} {input.ltxBackground ? t('开', 'On') : t('关', 'Off')}
                      </span>
                    )}
                    {(['ratio', 'duration', 'resolution', 'steps', 'seed'] as const).map((key) => {
                      if (!usesVideoField(run.protocol, key)) return null
                      const diff = delta.fields.includes(key)
                      return (
                        (!filter || diff) && (
                          <span key={key} className={diff ? 'diff' : ''}>
                            {labels[key]} {input[key] ?? (key === 'resolution' ? '720p' : '')}
                            {key === 'duration' ? t(' 秒', ' s') : ''}
                          </span>
                        )
                      )
                    })}
                  </div>
                  {slots.length > 0 && (
                    <div className="compare-values compare-files">
                      {slots.map((j) => {
                        const f = input.files[j]
                        const asset = f && assets.find((a) => a.id === f.id)
                        return (
                          <span
                            title={f && f.title + ' · ' + f.id}
                            key={j}
                            className={delta.references.includes(j) ? 'diff' : ''}
                          >
                            {f ? (
                              <>
                                <Thumb asset={asset} />
                                <em>
                                  {f.label} · {f.title}
                                  {f.role ? ' · ' + roleName(f.role, language === 'en') : ''}
                                </em>
                              </>
                            ) : (
                              t('无对应参考', 'No reference')
                            )}
                          </span>
                        )
                      })}
                    </div>
                  )}
                  {(!filter || delta.prompt) && (
                    <>
                      <h4>
                        {t('提示词', 'Prompt')}{' '}
                        {text && (
                          <small>
                            {delta.prompt
                              ? t('不同处已高亮', 'Changes highlighted')
                              : t('内容相同', 'Identical')}
                          </small>
                        )}
                      </h4>
                      <p>
                        {text
                          ? text[i].map((s, j) => (s.changed ? <mark key={j}>{s.text}</mark> : s.text))
                          : input.prompt}
                      </p>
                    </>
                  )}
                </>
              ) : (
                <p>
                  {v
                    ? t('此视频没有生成参数和提示词记录。', 'No recorded settings or prompt for this video.')
                    : t('还没有可对比的视频。', 'No video to compare yet.')}
                </p>
              )}
            </section>
          )
        })}
      </div>
    </>
  )
}

// Both players use the same absolute time. For clips of unequal length, the
// longer player drives the clock and the shorter player holds its final frame.
function Players({
  pair,
  wipe,
  split,
  setSplit,
}: {
  pair: Version[]
  wipe: boolean
  split: number
  setSplit: (n: number) => void
}) {
  const { edit, busy, open, graph } = useContext(Studio)
  const videos = useRef<(HTMLVideoElement | null)[]>([])
  // The player can mount after an already-cached video's metadata event.
  // Start with ffprobe's values, then use the actual player durations.
  const [lengths, setLengths] = useState(() => pair.map((v) => v?.asset.duration || 0))
  const [ratios, setRatios] = useState(() =>
    pair.map((v) => (v?.asset.width && v.asset.height ? v.asset.width / v.asset.height : 16 / 9)),
  )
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
        fail(
          t(
            '无法同步播放，请重试或更换浏览器支持的视频。',
            'Synced playback failed. Retry or choose a supported video format.',
          ),
        )
      })
  }
  function step(direction: number) {
    seek(stepTime(playing ? (master()?.currentTime ?? time) : time, direction, end))
  }
  function keys(e: KeyboardEvent) {
    if (
      !ready ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.target instanceof HTMLSelectElement ||
      (e.target instanceof HTMLInputElement && e.target.classList.contains('compare-wipe-handle'))
    )
      return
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
      <div
        className={wipe ? 'compare-pair wipe' : 'compare-pair'}
        style={{ '--split': split + '%', '--ratio': Math.max(...ratios) } as CSSProperties}
      >
        {pair.map((v, i) => {
          const fixed = v?.resultId && graph.nodes.find((n) => n.id === v.resultId)?.data.finalized
          const resultId = v?.resultId,
            runId = v?.versionId
          const status = v?.pinned ? t('已固定', 'Pinned') : v?.current ? t('使用中', 'In use') : ''
          return (
            <div key={i} className="compare-clip">
              {v ? (
                <>
                  <div className="compare-screen" onClick={toggle}>
                    {broken.includes(i) ? (
                      <p>
                        {t('无法解码', 'Can’t decode')} {sides[i]}
                        {t('，请换用 H.264 视频。', '. Try H.264 video.')}
                      </p>
                    ) : (
                      <video
                        className="compare-video"
                        ref={(el) => {
                          videos.current[i] = el
                        }}
                        aria-label={sides[i] + t(' 预览', ' preview')}
                        src={v.asset.url}
                        playsInline
                        muted={sound !== i}
                        preload="auto"
                        onLoadedMetadata={(e) => {
                          const { videoWidth, videoHeight } = e.currentTarget
                          if (videoWidth && videoHeight)
                            setRatios((rs) => rs.map((r, k) => (i === k ? videoWidth / videoHeight : r)))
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
                      <span className="compare-hold">{t('停留在尾帧', 'Holding last frame')}</span>
                    )}
                  </div>
                  <div className="compare-clip-info">
                    <span>
                      {sizeText(v.asset)} · {(lengths[i] || v.asset.duration || 0).toFixed(2)} {t('秒', 's')}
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
                      {t('取帧', 'Capture frame')}
                    </button>
                    {resultId && runId && (
                      <button
                        className="compare-pin"
                        disabled={!!busy || broken.includes(i)}
                        title={
                          busy
                            ? t('任务结束后可选用版本', 'Choose a version when rendering finishes')
                            : v.pinned
                              ? t(
                                  '取消固定，跟随最近成功的版本',
                                  'Unpin and follow the latest successful render',
                                )
                              : t(
                                  '用于对应镜头的结果卡和下游引用',
                                  'Use this version for the output and all downstream references',
                                )
                        }
                        onClick={() =>
                          fixed
                            ? open({ type: 'shot', id: v.owner, previewId: runId })
                            : edit(resultId, selectVersion(v.pinned ? undefined : runId))
                        }
                      >
                        {v.pinned ? <RotateCcw /> : <Pin />}
                        {fixed
                          ? t('管理定稿', 'Manage final')
                          : v.pinned
                            ? t('跟随最新', 'Follow latest')
                            : v.current
                              ? t('固定此版', 'Pin version')
                              : t('采用此版', 'Use version')}
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <div className="compare-screen compare-placeholder">
                  <Film />
                  <strong>{t('还差一个版本', 'Add a second version')}</strong>
                  <p>
                    {t(
                      '生成同一镜头的另一版，或从素材库导入一段视频。',
                      'Render this shot again or import a video from your library.',
                    )}
                  </p>
                </div>
              )}
            </div>
          )
        })}
        {wipe && (
          <div className="compare-wipe">
            <b>A</b>
            <b>B</b>
            <input
              type="range"
              min={0}
              max={100}
              value={split}
              aria-label={t('分屏位置', 'Wipe position')}
              className="compare-wipe-handle"
              onChange={(e) => setSplit(Number(e.target.value))}
              onDoubleClick={() => setSplit(50)}
            />
            <div className="compare-divider">
              <ArrowLeftRight />
            </div>
          </div>
        )}
      </div>
      <div className="compare-transport">
        <div className="compare-buttons">
          <Button
            title={t('前一帧', 'Previous frame')}
            onClick={() => step(-1)}
            disabled={!ready || time <= 0}
          >
            <StepBack />
          </Button>
          <Button
            className="compare-play"
            title={playing ? t('同步暂停', 'Pause both') : t('同步播放', 'Play both')}
            onClick={toggle}
            disabled={!ready}
          >
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </Button>
          <Button title={t('后一帧', 'Next frame')} onClick={() => step(1)} disabled={!ready || time >= end}>
            <StepForward />
          </Button>
        </div>
        <div className="compare-progress">
          <time>{clock(time)}</time>
          <input
            className="compare-seek"
            type="range"
            aria-label={t('对比进度', 'Compare position')}
            min={0}
            max={end || 1}
            step="any"
            value={time}
            disabled={!ready}
            onChange={(e) => seek(Number(e.target.value))}
          />
          <time>{clock(end)}</time>
        </div>
        <div className="compare-sound" role="group" aria-label={t('监听声道', 'Audio source')}>
          {[-1, 0, 1].map((i) => (
            <button
              key={i}
              title={i < 0 ? t('静音', 'Mute') : t('监听 ', 'Listen to ') + sides[i]}
              aria-label={i < 0 ? t('静音', 'Mute') : t('监听 ', 'Listen to ') + sides[i]}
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
        {wipe && t('拖动分隔线，双击回中 · ', 'Drag the divider, double-click to center · ')}
        {t(
          '按 24 fps 对齐 · 空格播放或暂停 · ← → 逐帧查看',
          '24 fps · Space plays or pauses · ← → step by frame',
        )}
        {ready && pair[1] && Math.abs(lengths[0] - lengths[1]) > 0.01
          ? t(' · 较短视频在结尾保持最后一帧', ' · Shorter videos hold their last frame')
          : ''}
      </div>
    </div>
  )
}

export { Players as ComparePlayers, Differences as CompareDifferences }

export function Compare({ id, close }: { id?: string; close: () => void }) {
  const { graph, assets, runs } = useContext(Studio)
  const versions = useMemo(() => comparisonVersions(graph, assets, runs, id), [graph, assets, runs, id])
  const [chosen, choose] = useState(() => comparisonPair(versions).map((v) => v?.key))
  const pair = comparisonPair(versions, chosen)
  const [wipe, setWipe] = useState(false)
  const [split, setSplit] = useState(50)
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
      <section
        className="dialog compare-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('双版本对比', 'Compare versions')}
      >
        <header>
          <div className="row">
            <Columns2 />
            <strong>{t('双版本对比', 'Compare versions')}</strong>
            {pair[1] && (
              <small>
                {pair[0].asset.id === pair[1].asset.id
                  ? t('视频文件相同', 'Identical files')
                  : pair[0].owner && pair[0].owner === pair[1].owner
                    ? t('同镜版本', 'Same shot')
                    : pair.every((v) => v.run)
                      ? t('跨镜对比', 'Different shots')
                      : t('视频对比', 'Video comparison')}
              </small>
            )}
          </div>
          <Button title={t('关闭', 'Close')} onClick={close}>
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
                    aria-label={sides[i] + t(' 版本', ' version')}
                    title={v && optionName(v)}
                    value={v?.key || ''}
                    disabled={versions.length < 2}
                    onChange={(e) => change(i, e.target.value)}
                  >
                    {!v && <option value="">{t('等待另一段视频', 'Waiting for a second video')}</option>}
                    {groups.map((group) => (
                      <optgroup key={group} label={statusLabel(group)}>
                        {versions
                          .filter((x) => x.group === group)
                          .map((x) => (
                            <option key={x.key} value={x.key}>
                              {optionName(x)}
                              {x.current ? t(' · 当前', ' · Current') : ''}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
              ))}
              <Button
                className="compare-swap"
                title={t('交换 A / B', 'Swap A / B')}
                disabled={!pair[1]}
                onClick={() => choose(keys.slice().reverse())}
              >
                <ArrowLeftRight />
              </Button>
            </div>
            {pair[1] && (
              <div className="compare-layout" role="group" aria-label={t('对比布局', 'Compare layout')}>
                <button aria-pressed={!wipe} onClick={() => setWipe(false)}>
                  <Columns2 />
                  {t('并排', 'Side by side')}
                </button>
                <button aria-pressed={wipe} onClick={() => setWipe(true)}>
                  <SplitSquareHorizontal />
                  {t('滑动分屏', 'Wipe')}
                </button>
              </div>
            )}
            <Players
              key={keys.join('|')}
              pair={pair}
              wipe={wipe && !!pair[1]}
              split={split}
              setSplit={setSplit}
            />
            <Differences pair={pair} />
          </div>
        ) : (
          <div className="compare-empty">
            <Film />
            <strong>{t('暂无可对比的视频', 'No videos to compare')}</strong>
            <p>
              {t(
                '在画布中生成成片或添加视频素材后，再打开双版本对比。',
                'Render a shot or add a video to your canvas, then reopen Compare.',
              )}
            </p>
            <button autoFocus className="minor" onClick={close}>
              {t('返回画布', 'Back to canvas')}
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
