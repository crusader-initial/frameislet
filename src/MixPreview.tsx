import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Play, Pause, RotateCcw } from 'lucide-react'
import { fps } from '../shared/finishing.mjs'
import { mixFrame, previewFrame, previewSequence, trackTime } from '../shared/mixPreview.mjs'
import type { timeline } from '../shared/timeline.mjs'
import type { Mix } from './Finishing'
import { Studio } from './Nodes'
import { t } from './language'
import './mix-preview.css'

export type PreviewPosition = { shotId: string; frame: number; localFrame: number }
// Only the caption marker and its controls subscribe to the live clock.
// The full export dialog does not rerender on every frame.
export function createPlayhead() {
  let position = 0
  let stop = () => position
  const listeners = new Set<() => void>()
  return {
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    read: () => position,
    capture: () => stop(),
    update(frame: number, pause: () => number) {
      stop = pause
      if (position === frame) return
      position = frame
      listeners.forEach((fn) => fn())
    },
  }
}
export type Playhead = ReturnType<typeof createPlayhead>
type Props = {
  range: ReturnType<typeof timeline>['shots']
  mix: Mix
  running: boolean
  overlay?: (position: PreviewPosition) => ReactNode
  seek?: { frame: number }
  playhead: Playhead
}
type Sequence = ReturnType<typeof previewSequence>
function clock(position: number) {
  const seconds = Math.floor(position / fps)
  return (
    Math.floor(seconds / 60) +
    ':' +
    String(seconds % 60).padStart(2, '0') +
    '.' +
    Math.floor(((position % fps) * 10) / fps)
  )
}

function useTrackUrl(track?: Mix['voice']) {
  const { assets } = useContext(Studio)
  const file = track?.file
  const [local, set] = useState<{ file: File; url: string }>()
  useEffect(() => {
    if (!file) {
      set(undefined)
      return
    }
    const url = URL.createObjectURL(file)
    set({ file, url })
    return () => URL.revokeObjectURL(url)
  }, [file])
  if (!track?.assetId) return
  if (file) return local?.file === file ? local.url : undefined
  return assets.find((a) => a.kind === 'audio' && a.id === track.assetId)?.url
}

// Reset only when the exported cut itself changes. Text, gain and track changes
// must not return the playhead to the beginning.
export default function MixPreview({ range, ...props }: Props) {
  const sequence = previewSequence(range)
  if (!sequence.frames) return null
  const key = JSON.stringify(sequence.items.map((s) => [s.id, s.video.id, s.source, s.frames]))
  return <Player key={key} sequence={sequence} {...props} />
}

function Player({
  sequence,
  mix,
  running,
  overlay,
  seek,
  playhead,
}: Omit<Props, 'range'> & { sequence: Sequence }) {
  const [position, setPosition] = useState(0)
  const [playing, play] = useState(false)
  const [ended, finish] = useState(false)
  const [jump, markJump] = useState(0)
  const [error, report] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const voice = useRef<HTMLAudioElement>(null)
  const music = useRef<HTMLAudioElement>(null)
  const srcVoice = useTrackUrl(mix.enabled ? mix.voice : undefined)
  const srcMusic = useTrackUrl(mix.enabled ? mix.music : undefined)
  const { item, index, frame, localFrame, sourceTime } = mixFrame(sequence, position)!
  const next = sequence.items[index + 1]
  const first = sequence.items[0].video
  const ratio = (first.width || 16) / (first.height || 9)
  const active = playing && !running
  useLayoutEffect(() => {
    playhead.update(frame, () => {
      const main = video.current
      if (!main || !active) return frame
      main.pause()
      const visible = main.seeking || main.readyState < 2 ? frame : previewFrame(item, main.currentTime)
      play(false)
      go(visible)
      return visible
    })
  }, [playhead, frame, active, item.id])
  function go(value: number) {
    finish(false)
    setPosition(mixFrame(sequence, value)!.frame)
    markJump((n) => n + 1)
  }
  function toggle() {
    report('')
    if (ended) go(0)
    play(!active)
  }
  useEffect(() => {
    if (seek) go(seek.frame)
  }, [seek])
  useEffect(() => {
    if (running) play(false)
  }, [running])
  useEffect(() => {
    function hide() {
      if (document.hidden) play(false)
    }
    function solo(e: Event) {
      const node = e.target
      if (
        node instanceof HTMLAudioElement &&
        node.closest('.post-track') &&
        node.closest('.post-export') === video.current?.closest('.post-export')
      )
        play(false)
    }
    document.addEventListener('visibilitychange', hide)
    document.addEventListener('play', solo, true)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      document.removeEventListener('play', solo, true)
    }
  }, [])
  // These are the same linear gains as the export filters. Keep this effect
  // independent of the media clock so a slider never restarts playback.
  useLayoutEffect(() => {
    if (video.current) video.current.volume = (mix.enabled ? mix.source : 100) / 100
    if (voice.current) voice.current.volume = mix.voice.volume / 100
    if (music.current) music.current.volume = mix.music.volume / 100
  }, [mix.enabled, mix.source, mix.voice.volume, mix.music.volume, item.id, srcMusic, srcVoice])
  // A failed play() also switches to paused. Keep the message until the
  // user retries playback or selects a different source.
  useLayoutEffect(() => report(''), [item.id, srcVoice, srcMusic])

  // The active source video is the master clock. Pause side tracks while
  // buffering or seeking. Use elapsed output time, not the source trim offset.
  useLayoutEffect(() => {
    const main = video.current!
    const tracks = [voice.current, music.current].filter((a): a is HTMLAudioElement => !!a)
    let closed = false
    let animation = 0
    let waiting = false
    function hush() {
      tracks.forEach((a) => a.pause())
    }
    function stop() {
      main.pause()
      hush()
      cancelAnimationFrame(animation)
    }
    function fail() {
      if (closed) return
      stop()
      play(false)
      report(
        t('试听中断，请检查视频和音频后重试。', 'Preview stopped. Check the selected media and try again.'),
      )
    }
    function start(el: HTMLMediaElement) {
      void el.play().catch((e) => {
        if (e.name !== 'AbortError') fail()
      })
    }
    function sync(time: number, run: boolean, force = false) {
      for (const a of tracks) {
        const at = trackTime(time, a.duration, a.loop)
        if (at === null) {
          a.pause()
          continue
        }
        if (!run) a.pause()
        if (!a.seeking && (force || Math.abs(a.currentTime - at) > 0.08)) a.currentTime = at
        if (run && a.paused && !a.ended) start(a)
      }
    }
    function complete() {
      if (closed) return
      closed = true
      stop()
      if (next) setPosition(next.record)
      else {
        play(false)
        finish(true)
        setPosition(sequence.frames - 1)
      }
    }
    function tick() {
      if (closed) return
      if (!main.seeking && !waiting && main.readyState >= 2) {
        const seconds = Math.max(0, main.currentTime - item.source / fps)
        const local = Math.floor(seconds * fps + 1e-5)
        if (main.ended || local >= item.frames) return complete()
        setPosition(item.record + local)
        sync(item.record / fps + seconds, !main.paused)
      } else hush()
      animation = requestAnimationFrame(tick)
    }
    function onWaiting() {
      waiting = true
      hush()
    }
    function onPlaying() {
      waiting = false
    }
    function prepare() {
      if (closed) return
      if (Math.abs(main.currentTime - sourceTime) > 0.001) main.currentTime = sourceTime
      sync(frame / fps, false, true)
      if (!active) return
      main
        .closest('.post-export')
        ?.querySelectorAll<HTMLAudioElement>('.post-track audio')
        .forEach((a) => a.pause())
      start(main)
      animation = requestAnimationFrame(tick)
    }
    function alignTrack() {
      if (closed) return
      const time =
        active && !main.seeking
          ? item.record / fps + Math.max(0, main.currentTime - item.source / fps)
          : frame / fps
      sync(time, active && !main.paused && !waiting && !main.seeking, true)
    }
    main.addEventListener('error', fail)
    if (active) {
      main.addEventListener('ended', complete)
      main.addEventListener('waiting', onWaiting)
      main.addEventListener('playing', onPlaying)
    }
    tracks.forEach((a) => {
      a.addEventListener('loadedmetadata', alignTrack)
      a.addEventListener('error', fail)
    })
    if (main.error || tracks.some((a) => a.error)) fail()
    else if (main.readyState >= 1) prepare()
    else main.addEventListener('loadedmetadata', prepare, { once: true })
    return () => {
      closed = true
      stop()
      main.removeEventListener('error', fail)
      main.removeEventListener('ended', complete)
      main.removeEventListener('waiting', onWaiting)
      main.removeEventListener('playing', onPlaying)
      main.removeEventListener('loadedmetadata', prepare)
      tracks.forEach((a) => {
        a.removeEventListener('loadedmetadata', alignTrack)
        a.removeEventListener('error', fail)
      })
    }
  }, [item.id, active, jump, srcVoice, srcMusic])
  const action = active
    ? t('暂停试听', 'Pause preview')
    : ended
      ? t('重新试听', 'Replay')
      : t('播放预览', 'Play preview')
  return (
    <section className="mix-preview" aria-label={t('选段预览', 'Selection preview')}>
      <div className="mix-preview-screen">
        <div
          className="mix-preview-stage"
          style={{ aspectRatio: ratio, width: 'min(100%, ' + ratio * 332 + 'px)' }}
        >
          {[item, next].filter(Boolean).map((clip, i) => (
            <video
              key={clip.id}
              ref={i === 0 ? video : undefined}
              preload="auto"
              playsInline
              hidden={i !== 0}
              src={clip.video.url}
              onLoadedMetadata={
                i === 0
                  ? undefined
                  : (e) => {
                      e.currentTarget.currentTime = clip.source / fps
                    }
              }
            />
          ))}
          {overlay?.({ shotId: item.id, frame, localFrame })}
        </div>
      </div>
      {srcVoice && (
        <audio
          ref={voice}
          aria-label={t('预览旁白', 'Narration preview')}
          src={srcVoice}
          hidden
          preload="auto"
        />
      )}
      {srcMusic && (
        <audio
          ref={music}
          aria-label={t('预览配乐', 'Music preview')}
          src={srcMusic}
          loop
          hidden
          preload="auto"
        />
      )}
      <div className="mix-preview-controls">
        <button type="button" title={action} aria-label={action} disabled={running} onClick={toggle}>
          {active ? <Pause /> : ended ? <RotateCcw /> : <Play />}
        </button>
        <input
          type="range"
          aria-label={t('预览位置', 'Preview position')}
          min={0}
          max={sequence.frames - 1}
          step={1}
          value={frame}
          disabled={running}
          onChange={(e) => go(+e.target.value)}
        />
        <small>
          {clock(ended ? sequence.frames : frame)} / {clock(sequence.frames)}
        </small>
      </div>
      <div className="mix-preview-shot">
        <span>
          {index + 1} / {sequence.items.length}
        </span>
        <strong title={item.title}>{item.title}</strong>
        <small>{mix.enabled ? t('混音试听', 'Mixed') : t('原声', 'Original')}</small>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
