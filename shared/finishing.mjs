// All edit decisions use the normalized MP4 timebase, including per-clip
// rounding. Rounding only the accumulated seconds causes drift on long cuts.
export const fps = 24
export const frameCount = (seconds) => Math.max(1, Math.round(fps * seconds))
export const sourceFrame = (seconds) => Math.floor(seconds * fps + 1e-6)
export const audioBudget = 96 * 1024 * 1024
export const localTrack = '@file'

const two = (n) => String(n).padStart(2, '0')
const clock = (s) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60].map(two).join(':')
function stamp(frames) {
  const ms = Math.round((frames * 1000) / fps)
  return clock(ms / 1000) + ',' + String(ms % 1000).padStart(3, '0')
}
function code(frame) {
  return clock(frame / fps) + ':' + two(frame % fps)
}
const oneLine = (value) =>
  String(value || '')
    .replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]+/g, ' ')
    .trim()
/** @param {ReturnType<import('./timeline.mjs').timeline>['shots']} shots */
export function decisions(shots) {
  let cursor = 0
  return shots.flatMap((shot) => {
    if (!shot.video) return []
    const frames = frameCount(shot.duration)
    const source = sourceFrame(shot.cut?.start || 0)
    const record = cursor
    cursor += frames
    return [{ id: shot.id, title: shot.title, name: shot.video.name, source, record, frames }]
  })
}
/** @param {ReturnType<typeof decisions>} items @param {Map<string,string>} captions */
export function subtitles(items, captions) {
  const cues = []
  for (const item of items) {
    const text = (captions.get(item.id) || '')
      .split(/\r\n|[\r\n]/)
      .map(oneLine)
      .filter(Boolean)
      .join('\r\n')
    if (!text) continue
    cues.push(
      [
        String(cues.length + 1),
        stamp(item.record) + ' --> ' + stamp(item.record + item.frames),
        text,
        '',
      ].join('\r\n'),
    )
  }
  return cues.join('\r\n')
}
/** @param {ReturnType<typeof decisions>} items @param {string} name */
export function editList(items, name) {
  const lines = ['TITLE: ' + (oneLine(name) || 'FrameIslet'), 'FCM: NON-DROP FRAME', '']
  items.forEach((item, i) => {
    const n = String(i + 1).padStart(3, '0')
    const stamps = [item.source, item.source + item.frames, item.record, item.record + item.frames].map(code)
    const filename = oneLine(item.name).split(/[\\/]/).pop() || 'clip-' + n + '.mp4'
    lines.push(
      n + '  AX       V     C        ' + stamps.join(' '),
      '* FROM CLIP NAME: ' + filename,
      '* ' + oneLine(item.title),
      '',
    )
  })
  return lines.join('\r\n')
}
