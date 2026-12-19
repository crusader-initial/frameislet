import { decisions, fps } from './finishing.mjs'

// A marker uses the currently visible source frame, relative to this cut.
export function previewFrame(item, seconds) {
  const local = Math.floor(seconds * fps + 1e-5) - item.source
  return item.record + Math.max(0, Math.min(item.frames - 1, local))
}

// Match the timeline exported to FFmpeg, including gaps and partial first shots.
export function previewSequence(range) {
  const clips = decisions(range)
  const assets = new Map(range.filter((s) => s.video).map((s) => [s.id, s.video]))
  const items = clips.map((clip) => ({ ...clip, video: assets.get(clip.id) }))
  const last = items.at(-1)
  return { items, frames: last ? last.record + last.frames : 0 }
}

/** @param {ReturnType<typeof previewSequence>} sequence @param {number} value */
export function mixFrame({ items, frames }, value) {
  if (!frames) return
  const frame = Math.min(frames - 1, Math.max(0, Math.round(value) || 0))
  const index = items.findIndex((item) => frame < item.record + item.frames)
  const item = items[index]
  const localFrame = frame - item.record
  return { index, item, frame, localFrame, sourceTime: (item.source + localFrame) / fps }
}

/** Return a file time, or null when the track should be silent. */
export function trackTime(seconds, duration, loop) {
  if (!Number.isFinite(duration) || duration <= 0 || seconds < 0 || !Number.isFinite(seconds)) return null
  if (!loop) return seconds >= duration ? null : seconds
  return seconds % duration
}
