import { describeRun, isPending } from './generation.mjs'
import { EMPTY, output, pinned } from './graph.mjs'
import { editedCaption } from './cues.mjs'

const fold = (value) => value.normalize('NFKC').toLowerCase()
const compact = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '')

/**
 * Match terms across fields, keeping the original shot order. Only show an
 * excerpt when the title and scene alone don't explain the search result.
 * @param {import('../src/model').Info} data
 * @param {import('../src/model').Input} input
 * @param {string} query
 */
export function reviewMatch(data, input, query) {
  const terms = fold(query).trim().split(/\s+/).filter(Boolean)
  if (!terms.length) return {}
  const { shot, scene } = data
  const code = fold(shot?.code || data.title.match(/^[a-z]+\d+[a-z]?/i)?.[0] || '')
  const names = [code, code.replace(/(^|\D)0+(?=\d)/g, '$1'), fold(data.title), fold(scene?.name || '')]
  const detail = terms.filter((term) => !names.some((name) => name.includes(term)))
  if (!detail.length) return {}
  const fields = [
    ['对白', shot?.line],
    ['字幕', editedCaption(data)],
    ['提示词', input.prompt],
    ['调度', shot?.staging],
    ['方向', shot?.direction],
    ['分组', data.frame?.name],
    ['标签', data.marker?.label],
    ...input.files.map((f) => [f.label, f.title]),
  ]
  const needed = new Set(detail)
  let snippet
  for (const [label, raw] of fields) {
    const text = compact(raw)
    if (!text) continue
    const body = fold(text)
    for (const term of needed) {
      const i = body.indexOf(term)
      if (i < 0) continue
      needed.delete(term)
      if (!snippet) {
        const start = Math.max(0, i - 6)
        snippet = {
          label,
          before: (start ? '…' : '') + text.slice(start, i),
          match: text.slice(i, i + term.length),
          after: text.slice(i + term.length, i + term.length + 45),
        }
      }
    }
    if (!needed.size) return { snippet }
  }
  return null
}

/**
 * A usable older video can coexist with a failed attempt. A restored empty
 * snapshot, on the other hand, intentionally has no active take.
 * @param {{
 *  result?: import('../src/model').Info,
 *  video?: import('../src/model').Asset,
 *  runs: import('../src/model').Run[],
 *  latest?: import('../src/model').Run,
 *  items: import('../src/model').BatchItem[],
 *  offline: boolean, error: string
 * }} shot
 */
export function reviewStatus({ result, video, latest, runs, items, offline, error }) {
  const done = !!video
  const info = latest && describeRun(latest, offline)
  const active = isPending(latest)
  const waiting = items.some((i) => i.status === 'waiting' || i.status === 'running')
  const failure = items.find((i) => i.status === 'failed')
  const running = !!(active || waiting)
  const failed = latest && !active && latest.status !== 'completed'
  const missing =
    result &&
    !done &&
    pinned(result, runs) !== EMPTY &&
    !!(result.assetId || pinned(result, runs) || output(result, runs))
  const problem = failure
    ? failure.error || '队列暂停，请核对该镜头'
    : failed && !waiting
      ? info?.hint
      : missing
        ? '找不到所选成片，请核对生成记录'
        : ''
  const issue = !!(error || problem)
  const ready = !issue && !running && !done
  const task =
    active && info
      ? info.label + (info.progress ? ' ' + info.progress + '%' : '')
      : waiting
        ? '队列中'
        : failed
          ? info?.label
          : ''
  return {
    done,
    ready,
    issue,
    running,
    task,
    problem,
    queued: !!(waiting || failure),
    action: failure ? 'queue' : failed ? info?.action : 'history',
  }
}
