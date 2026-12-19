import { stamp } from './finishing.mjs'

/** @typedef {import('../src/model').Cue} Cue */
/** @typedef {import('../src/model').CueTrack} CueTrack */
/** @typedef {import('../src/model').CueVariant} CueVariant */
/** @typedef {import('../src/model').Info} Info */
/** @typedef {ReturnType<import('./finishing.mjs').decisions>[number]} Item */

export const cueLimit = 240
export const charLimit = 4000
export const variantLimit = 500

/** @param {CueTrack} track */
export function validCues(track) {
  if (
    !track ||
    typeof track !== 'object' ||
    Object.keys(track).length !== 4 ||
    !Number.isSafeInteger(track.source) ||
    track.source < 0 ||
    !Number.isSafeInteger(track.frames) ||
    track.frames < 1 ||
    !Number.isSafeInteger(track.source + track.frames) ||
    !Array.isArray(track.items) ||
    track.items.length > cueLimit
  )
    return false
  let cursor = 0,
    chars = 0
  for (const cue of track.items) {
    if (
      !cue ||
      Object.keys(cue).length !== 3 ||
      typeof cue.text !== 'string' ||
      !Number.isSafeInteger(cue.start) ||
      !Number.isSafeInteger(cue.end) ||
      cue.start < cursor ||
      cue.end <= cue.start ||
      cue.end > track.frames
    )
      return false
    cursor = cue.end
    chars += cue.text.length
  }
  return chars <= charLimit
}

/** @param {CueVariant[] | undefined} variants @param {(s:unknown)=>boolean} validId */
export function validCueVariants(variants, validId) {
  if (!Array.isArray(variants) || variants.length > variantLimit) return false
  const seen = new Set()
  for (const v of variants) {
    if (
      !validId(v?.assetId) ||
      seen.has(v.assetId) ||
      Object.keys(v).some((k) => !['assetId', 'caption', 'cues'].includes(k))
    )
      return false
    if (v.caption !== undefined && (typeof v.caption !== 'string' || v.caption.length > 1000)) return false
    if (v.cues !== undefined && (v.cues?.assetId !== v.assetId || !validCues(v.cues))) return false
    seen.add(v.assetId)
  }
  return true
}

// Legacy projects stored one shared caption and track. Keep those untouched
// as a fallback until the user edits this particular output file.
/** @param {Info} data @param {string=} assetId */
export function captionFor(data, assetId) {
  return data.cueVariants?.find((v) => v.assetId === assetId) ?? data
}

/** @param {Info} data @param {string} assetId @param {Pick<CueVariant,'caption'|'cues'>} change */
export function editCaption(data, assetId, change) {
  const before = captionFor(data, assetId)
  const variants = (data.cueVariants || []).filter((v) => v.assetId !== assetId)
  if (variants.length >= variantLimit) throw Error('每个镜头最多保存 500 个版本的字幕')
  const caption = 'caption' in change ? change.caption : before.caption
  const cues = 'cues' in change ? change.cues : before.cues
  const next = { assetId, ...(caption !== undefined ? { caption } : {}), ...(cues ? { cues } : {}) }
  if (cues && cues.assetId !== assetId) throw Error('字幕打点与当前成片不匹配')
  return { cueVariants: [...variants, next] }
}

// Templates and duplicate shots carry only the selected take's captions.
/** @param {Info} data @param {string=} assetId */
export function reusableCaptions(data, assetId) {
  const { caption, cues } = captionFor(data, assetId)
  const next = { ...data }
  delete next.cueVariants
  if (caption === undefined) delete next.caption
  else next.caption = caption
  if (cues) next.cues = structuredClone(cues)
  else delete next.cues
  return next
}

/** @param {Info} data @param {string=} assetId */
export function baseCaption(data, assetId) {
  return captionFor(data, assetId).caption ?? (typeof data.shot?.line === 'string' ? data.shot.line : '')
}

/** @param {Info} data */
export function editedCaption(data) {
  const text = (v) => (v.cues ? v.cues.items.map((c) => c.text).join('\n') : v.caption)
  if (!data.cueVariants?.length) return text(data)
  return [...new Set([...data.cueVariants.map(text), text(data)].filter(Boolean))].join('\n')
}

const clean = (text) =>
  text
    .split(/\r\n|[\r\n]/)
    .map((s) => s.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')

/** @param {CueTrack} track @param {number} frames @returns {Cue[]} */
function scale(track, frames) {
  if (frames === track.frames) return track.items
  // A very short take may have fewer frames than sentences. Preserve all
  // words on screen without ever exporting overlapping or zero-length cues.
  if (frames < track.items.length) {
    const at = (i) => Math.round((i * track.items.length) / frames)
    return Array.from({ length: frames }, (_, i) => ({
      start: i,
      end: i + 1,
      text: track.items
        .slice(at(i), at(i + 1))
        .map((c) => c.text)
        .join('\n'),
    }))
  }
  const scaled = (frame) => Math.round((frame / track.frames) * frames)
  let cursor = 0
  return track.items.map((cue, i) => {
    const limit = frames - (track.items.length - 1 - i)
    const start = Math.min(limit - 1, Math.max(cursor, scaled(cue.start)))
    const end = Math.min(limit, Math.max(start + 1, scaled(cue.end)))
    cursor = end
    return { start, end, text: cue.text }
  })
}

/** @param {Item} item @param {Info} data @returns {Cue[]} */
export function shotCues(item, data) {
  const track = captionFor(data, item.assetId).cues
  if (!track) return [{ start: 0, end: item.frames, text: baseCaption(data, item.assetId) }]
  if (track.assetId !== item.assetId) return scale(track, item.frames)
  const offset = track.source - item.source
  return track.items.flatMap((cue) => {
    const start = Math.max(0, cue.start + offset)
    const end = Math.min(item.frames, cue.end + offset)
    return start < end ? [{ start, end, text: cue.text }] : []
  })
}

// Editing one visible line must not delete other sentences hidden by a trim.
// For a partially hidden line, keep its original endpoint unless moved.
/** @param {Item} item @param {Cue[]} visible @param {CueTrack} [prior]
 * @returns {CueTrack} */
export function cueTrack(item, visible, prior) {
  const { assetId, source, frames } = item
  if (!prior || prior.assetId !== assetId) return { assetId, source, frames, items: visible }
  const left = source - prior.source
  const right = left + frames
  const anchor = Math.min(0, left)
  const before = prior.items.filter((c) => c.end <= left)
  const after = prior.items.filter((c) => c.start >= right)
  const first = prior.items[before.length]
  const last = prior.items[prior.items.length - after.length - 1]
  const body = visible.map((c) => ({
    start: c.start === 0 && first?.start < left && first.end > left ? first.start : c.start + left,
    end: c.end === frames && last?.end > right && last.start < right ? last.end : c.end + left,
    text: c.text,
  }))
  return {
    assetId,
    source: prior.source + anchor,
    frames: Math.max(prior.frames, right) - anchor,
    items: [...before, ...body, ...after].map((c) => ({
      start: c.start - anchor,
      end: c.end - anchor,
      text: c.text,
    })),
  }
}

/** @param {Item[]} items @param {import('../src/model').Card[]} nodes
 * @returns {Array<Cue & {id:string}>} */
export function cueList(items, nodes) {
  const byId = new Map(nodes.map((n) => [n.id, n.data]))
  return items.flatMap((item) => {
    const data = byId.get(item.id)
    if (!data) return []
    return shotCues(item, data).flatMap((cue) => {
      const text = clean(cue.text)
      if (!text) return []
      return [{ id: item.id, text, start: item.record + cue.start, end: item.record + cue.end }]
    })
  })
}

/** @param {Cue[]} cues */
export function cueSrt(cues) {
  const lines = []
  for (const cue of cues) {
    const text = clean(cue.text)
    if (text)
      lines.push(
        String(lines.length + 1) +
          '\r\n' +
          stamp(cue.start) +
          ' --> ' +
          stamp(cue.end) +
          '\r\n' +
          text.replaceAll('\n', '\r\n') +
          '\r\n',
      )
  }
  return lines.join('\r\n')
}

const sentence = new Intl.Segmenter('zh', { granularity: 'sentence' })
const grapheme = new Intl.Segmenter('zh', { granularity: 'grapheme' })

// Prefer clauses or whitespace on long lines, never splice a grapheme.
function wrapLine(text) {
  const width = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text)
    ? 22
    : 42
  const chars = Array.from(grapheme.segment(text), (s) => s.segment)
  const chunks = []
  let start = 0
  while (chars.length - start > width) {
    const remain = chars.length - start
    const ideal = Math.round(remain / Math.ceil(remain / width))
    let count = ideal,
      best = Infinity
    for (let i = Math.floor(ideal / 2); i <= Math.min(width, remain - 3); i++) {
      if (!/[,，、\s—…]/u.test(chars[start + i - 1])) continue
      if (Math.abs(ideal - i) <= best) {
        best = Math.abs(ideal - i)
        count = i
      }
    }
    while (/[、，。？！；,.;!?…”’）]/u.test(chars[start + count] || '')) count++
    chunks.push(
      chars
        .slice(start, start + count)
        .join('')
        .trim(),
    )
    start += count
  }
  chunks.push(chars.slice(start).join('').trim())
  return chunks.filter(Boolean)
}

/** @param {string} text @param {number} frames @returns {Cue[]} */
export function splitCaption(text, frames) {
  if (!Number.isSafeInteger(frames) || frames < 1 || text.length > charLimit) return []
  const parts = clean(text)
    .split(/\n|(?<=[；;])\s*/u)
    .flatMap((line) => Array.from(sentence.segment(line), (s) => s.segment.trim()))
    .flatMap(wrapLine)
  const count = Math.min(frames, parts.length, cueLimit)
  if (!count) return []
  const at = (i) => Math.round((i * parts.length) / count)
  const lines = Array.from({ length: count }, (_, i) => parts.slice(at(i), at(i + 1)).join(' '))
  const weights = lines.map((s) => Math.max(3, Array.from(grapheme.segment(s)).length))
  const total = weights.reduce((a, b) => a + b, 0)
  let cursor = 0,
    spoken = 0
  return lines.map((line, i) => {
    const start = cursor
    spoken += weights[i]
    cursor = i + 1 + Math.round((frames - count) * (spoken / total))
    return { start, end: cursor, text: line }
  })
}

/** @param {Item[]} items @param {import('../src/model').Card[]} nodes */
export function splitDefaults(items, nodes) {
  const byId = new Map(nodes.map((n) => [n.id, n.data]))
  /** @type {Map<string,CueTrack>} */
  const tracks = new Map()
  for (const item of items) {
    const data = byId.get(item.id)
    if (!data) continue
    const current = captionFor(data, item.assetId)
    if (
      current.cues ||
      current.caption !== undefined ||
      (current === data && data.cueVariants?.length === variantLimit)
    )
      continue
    const lines = splitCaption(baseCaption(data, item.assetId), item.frames)
    if (lines.length < 2) continue
    const track = cueTrack(item, lines)
    if (validCues(track)) tracks.set(item.id, track)
  }
  return tracks
}
