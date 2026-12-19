import { fps, frameCount } from './finishing.mjs'

/** @typedef {import('../src/model').FrameNote} FrameNote */
/** @typedef {import('../src/model').Info} Info */
export const noteLimit = 500
export const textLimit = 500

/** @param {Info} data @param {(value:unknown)=>boolean} validId @param {string} original */
export function validFrameNotes(data, validId, original) {
  const notes = data.timeNotes
  if (notes === undefined) return true
  if (!notes || data.kind !== 'result' || typeof notes !== 'object' || Array.isArray(notes)) return false
  const ids = new Set()
  for (const [key, items] of Object.entries(notes)) {
    if (key === original ? !data.assetId : !validId(key)) return false
    if (!Array.isArray(items) || !items.length || items.length + ids.size > noteLimit) return false
    for (const n of items) {
      if (
        !validId(n?.id) ||
        ids.has(n.id) ||
        Object.keys(n).length !== 4 ||
        !Number.isSafeInteger(n.frame) ||
        n.frame < 0 ||
        n.frame > fps * 86400 ||
        typeof n.text !== 'string' ||
        !n.text.trim() ||
        n.text.length > textLimit ||
        typeof n.done !== 'boolean'
      )
        return false
      ids.add(n.id)
    }
  }
  return true
}

/** @param {Info} data @param {string} version @returns {FrameNote[]} */
export function notesFor(data, version) {
  return data.timeNotes && Object.hasOwn(data.timeNotes, version) ? data.timeNotes[version] : []
}

/** @param {Info} data @param {string} version @param {string} id @param {FrameNote=} change */
export function updateNote(data, version, id, change) {
  const next = { ...data.timeNotes }
  const items = notesFor(data, version).filter((n) => n.id !== id)
  if (change) items.push(change)
  if (items.length) next[version] = items.sort((a, b) => a.frame - b.frame)
  else delete next[version]
  return { timeNotes: Object.keys(next).length ? next : undefined }
}

export function noteFrame(seconds, duration) {
  return Math.max(0, Math.min(frameCount(duration) - 1, Math.floor(seconds * fps + 1e-5)))
}
export function frameLabel(frame) {
  const seconds = Math.floor(frame / fps)
  const pad = (n) => String(n).padStart(2, '0')
  return [Math.floor(seconds / 60), seconds % 60, frame % fps].map(pad).join(':')
}

/** @param {FrameNote} note @param {boolean} english */
export function promptRevision(note, english) {
  const seconds = Number((note.frame / fps).toFixed(2))
  return english
    ? 'Around ' + seconds + ' s, adjust the shot as follows. ' + note.text.trim()
    : '在第 ' + seconds + ' 秒附近调整画面。' + note.text.trim()
}
/** @param {string} prompt @param {string} revision */
export function appendRevision(prompt, revision) {
  const line = revision.trim()
  if (!line || prompt.includes(line)) return prompt
  return prompt + (prompt.trim() ? '\n\n' : '') + line
}
