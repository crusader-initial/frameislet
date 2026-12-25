import { providerFor, usesVideoField } from './providers.mjs'
/** @typedef {import('../src/model').Run} Run */

// Only compare runs with matching workloads. The reference labels carry the
// media type (图1, 视频1, 音频1), including for older H3 runs.
const kinds = (input) =>
  input.files
    .map((f) => String(f.label).replace(/\d+$/, ''))
    .sort()
    .join('|')
const day = 86400000
const duration = (from, to) =>
  Number.isFinite(from) && Number.isFinite(to) && to > from && to - from < day ? to - from : undefined
function median(values) {
  const sorted = values.slice().sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

// This summary stays in the owner's response. Never send other project IDs,
// media, prompts or individual timings to the client.
/** @param {Run} job @param {Run[]} history */
export function renderSamples(job, history) {
  const input = job.input
  if (!job.endpoint || !Array.isArray(input?.files) || job.sourceOnly) return
  const profile = kinds(input)
  const recent = history
    .filter(
      (r) =>
        r.status === 'completed' &&
        r.id !== job.id &&
        !r.sourceOnly &&
        r.endpoint === job.endpoint &&
        (r.model || '') === (job.model || '') &&
        (r.protocol || 'h3') === (job.protocol || 'h3') &&
        (!r.profileId || !job.profileId || r.profileId === job.profileId) &&
        r.input &&
        (providerFor(job.protocol) || r.input.steps === input.steps) &&
        (providerFor(job.protocol)?.maxAudio
          ? job.audioSeconds > 0 && r.audioSeconds === job.audioSeconds
          : r.input.duration === input.duration) &&
        (!usesVideoField(job.protocol, 'resolution') ||
          (r.input.resolution || '720p') === (input.resolution || '720p')) &&
        (!usesVideoField(job.protocol, 'ratio') || r.input.ratio === input.ratio) &&
        Array.isArray(r.input.files) &&
        r.input.files.length === input.files.length &&
        kinds(r.input) === profile &&
        duration(r.created, r.updated) &&
        r.updated <= job.created,
    )
    .sort((a, b) => b.updated - a.updated)
    .slice(0, 30)
  // The first in_progress response is an observation, not a GPU timer.
  const observed = recent
    .filter(
      (r) =>
        r.startedAt >= r.created &&
        r.remoteCompletedAt <= r.updated &&
        duration(r.startedAt, r.remoteCompletedAt),
    )
    .map((r) => r.remoteCompletedAt - r.startedAt)
  if (observed.length) return { basis: 'processing', count: observed.length, ms: median(observed) }
  // Old personal runs only recorded end-to-end time. Show that separately
  // as context, without turning queue or download time into a countdown.
  const legacy = recent.filter((r) => r.startedAt == null && r.remoteCompletedAt == null && r.teamMs == null)
  if (legacy.length)
    return { basis: 'legacy', count: legacy.length, ms: median(legacy.map((r) => r.updated - r.created)) }
}

/** @param {Run[]} rows @param {Run[]} history @param {number} interval @param {number} [at] */
export function withRenderTiming(rows, history, interval, at = Date.now()) {
  return rows.map((job) => {
    if (job.teamWaiting || !['queued', 'in_progress', 'retrying', 'downloading'].includes(job.status))
      return job
    const sample = job.status === 'in_progress' ? renderSamples(job, history) : undefined
    return { ...job, timing: { at, interval, sample } }
  })
}

/** @param {Run} job @param {number} now @param {boolean} offline */
export function timingStatus(job, now, offline) {
  const { sample, interval = 5000 } = job.timing || {}
  const last = job.lastPollAt
  const freshAt = last ?? job.acceptedAt
  const age = last == null ? undefined : Math.max(0, now - last)
  const stale = !!freshAt && now - freshAt > Math.max(30000, interval * 2 + 15000)
  const running = job.status === 'in_progress' && !job.teamWaiting
  const interrupted = offline || job.status === 'retrying' || stale
  const start = job.startedAt
  const show =
    running &&
    !interrupted &&
    !!start &&
    start >= job.created &&
    start <= now &&
    sample?.basis === 'processing' &&
    sample.count >= 3 &&
    sample.ms > 0
  const processing = show ? now - start : 0
  const total = show ? start - job.created + sample.ms : undefined
  const left = show ? sample.ms - processing : undefined
  const slow = show && processing >= sample.ms + Math.max(60000, sample.ms / 2)
  return { age, stale, total, left, slow }
}
