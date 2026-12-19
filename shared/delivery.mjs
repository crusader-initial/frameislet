// All sidecars use the same zero-based 24 fps clock as the encoded selection.
import { fps, frameRange, localTrack } from './finishing.mjs'

/** @param {ReturnType<import('./timeline.mjs').timeline>['shots']} shots */
export function rangeSignature(shots) {
  return shots.map((s) => {
    const start = s.cut?.start || 0
    const { source, frames } = frameRange(start, s.cut?.end ?? start + s.duration)
    return {
      id: s.id,
      assetId: s.video?.id || '',
      source: s.video ? source : 0,
      frames: s.video ? frames : 0,
    }
  })
}

export function validSignature(data) {
  if (!Array.isArray(data) || !data.length || new Set(data.map((s) => s?.id)).size !== data.length)
    return false
  return data.every(
    (s) =>
      typeof s?.id === 'string' &&
      typeof s?.assetId === 'string' &&
      Number.isSafeInteger(s.source) &&
      Number.isSafeInteger(s.frames) &&
      s.source >= 0 &&
      s.frames >= 0,
  )
}

// Keep the original shot IDs and order. A fresh timeline can also include
// shots outside a partial or approved-only export; never pull those in.
/** @param {ReturnType<import('./timeline.mjs').timeline>['shots']} range
 * @param {typeof range} latest */
export function liveSelection(range, latest) {
  const byId = new Map(latest.map((s) => [s.id, s]))
  const next = range.map((s) => byId.get(s.id) ?? { ...s, video: undefined, cut: undefined })
  const before = rangeSignature(range)
  const selection = rangeSignature(next)
  const changes = range.flatMap((shot, i) => {
    const old = before[i]
    const now = selection[i]
    if (old.assetId === now.assetId && old.source === now.source && old.frames === now.frames) return []
    const type = !old.assetId ? 'filled' : !now.assetId ? 'withdrawn' : 'changed'
    return [{ id: shot.id, title: shot.title, assetId: old.assetId, type }]
  })
  return { next, changes, selection, key: changes.length ? JSON.stringify([before, selection]) : '' }
}

/** @param {ReturnType<typeof rangeSignature>} old @param {typeof old} next */
export function compareRange(old, next) {
  const a = new Map(old.map((s) => [s.id, s]))
  const b = new Map(next.map((s) => [s.id, s]))
  const before = old.filter((s) => b.has(s.id))
  const after = next.filter((s) => a.has(s.id))
  const added = next.length - after.length
  const removed = old.length - before.length
  const reordered = after.some((s, i) => s.id !== before[i].id)
  const changed = after.filter((s) => {
    const prev = a.get(s.id)
    return !prev || prev.assetId !== s.assetId || prev.source !== s.source || prev.frames !== s.frames
  }).length
  if (added || removed || reordered || changed) return { added, removed, reordered, changed }
}
export function safeLook(source) {
  return {
    preset: ['white', 'gold', 'box'].includes(source?.preset) ? source.preset : 'white',
    size: ['sm', 'md', 'lg'].includes(source?.size) ? source.size : 'md',
    top: source?.top === true,
  }
}

export function preferences(shots, assets, data) {
  const clamp = (v, fallback) => (Number.isFinite(v) ? Math.round(Math.min(100, Math.max(0, v))) : fallback)
  function track(old, fallback) {
    const id = old?.assetId
    const ok = typeof id === 'string' && assets.some((a) => a.kind === 'audio' && a.id === id)
    return { assetId: ok ? id : id ? localTrack : '', volume: clamp(old?.volume, fallback) }
  }
  const first = shots.findIndex((s) => s.id === data?.first)
  const last = shots.findIndex((s) => s.id === data?.last)
  const valid = first >= 0 && last >= first && !data?.all
  const invalid = !!(data?.first || data?.last) && !data?.all && !valid
  const active = shots.slice(valid ? first : 0, valid ? last + 1 : shots.length)
  const previous = validSignature(data?.selection) ? data.selection : undefined
  const unverified = !!(data?.mix?.voice?.assetId || data?.mix?.music?.assetId) && !previous
  return {
    first: valid ? first : 0,
    last: valid ? last : shots.length - 1,
    invalid,
    unverified,
    selection: previous ?? rangeSignature(active),
    format: data?.format === 'zip' ? 'zip' : 'mp4',
    look: safeLook(data?.look),
    mix: {
      enabled: data?.mix?.enabled === true,
      source: clamp(data?.mix?.source, 100),
      voice: track(data?.mix?.voice, 85),
      music: track(data?.mix?.music, 20),
    },
  }
}

export function captionSize(size) {
  return size === 'lg' ? 0.08 : size === 'sm' ? 0.048 : 0.062
}

function stamp(frame) {
  const cs = Math.round((frame * 100) / fps)
  const two = (n) => String(Math.floor(n) % 60).padStart(2, '0')
  return (
    Math.floor(cs / 360000) +
    ':' +
    two(cs / 6000) +
    ':' +
    two(cs / 100) +
    '.' +
    String(cs % 100).padStart(2, '0')
  )
}
export function styledCaptions(cues, style, width, height) {
  const { size, preset, top } = safeLook(style)
  const y = 1080,
    x = Math.round((y * (width || 16)) / (height || 9)),
    font = Math.round(Math.min(x, y) * captionSize(size))
  const ink = preset === 'gold' ? '&H007DDEFF' : '&H00FFFFFF'
  const lines = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: ' + x,
    'PlayResY: ' + y,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding',
    [
      'Style: Default',
      'Arial',
      font,
      ink,
      ink,
      preset === 'box' ? '&H44000000' : '&H00101010',
      '&H66000000',
      -1,
      0,
      0,
      0,
      100,
      100,
      0,
      0,
      preset === 'box' ? 3 : 1,
      Math.max(2, Math.round(font * 0.055)),
      0,
      top ? 8 : 2,
      Math.round(x * 0.04),
      Math.round(x * 0.04),
      86,
      1,
    ].join(','),
    '',
    '[Events]',
    'Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text',
  ]
  for (const cue of cues) {
    // ASS override sequences must never be parsed out of user-supplied dialogue.
    const clean = cue.text
      .trim()
      .replaceAll('\\', '＼')
      .replaceAll('{', '｛')
      .replaceAll('}', '｝')
      .replace(/\r\n|[\r\n]/g, '\\N')
      .replace(/[\x00-\x1f\x7f\u2028\u2029]/g, ' ')
    if (clean)
      lines.push(
        ['Dialogue: 0', stamp(cue.start), stamp(cue.end), 'Default', '', 0, 0, 0, '', clean].join(','),
      )
  }
  return '\ufeff' + lines.join('\r\n') + '\r\n'
}
export async function deliveryZip(video, files, signal) {
  const { ZipWriter, BlobReader, BlobWriter } = await import('@zip.js/zip.js/index-native.js')
  const writer = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false, level: 0 })
  for (const [name, blob] of [
    ['episode.mp4', video],
    ...['srt', 'ass', 'edl'].map((ext) => ['episode.' + ext, new Blob([files[ext]])]),
  ]) {
    signal?.throwIfAborted()
    await writer.add(name, new BlobReader(blob), { signal })
  }
  signal?.throwIfAborted()
  return writer.close()
}
