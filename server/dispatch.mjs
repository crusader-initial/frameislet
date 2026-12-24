import { fail } from './store.mjs'

// One scheduler per server process. Only the authenticated workspace selects
// a lane. Client-generated request IDs are local to that lane and media kind.
// Jobs themselves live in the existing video/image stores, never in a second
// database that could replay a POST after a crash.
export function createDispatch(env = process.env, enabled = () => true) {
  const slots = Number(env.FRAMEISLET_GPU_SLOTS || 1)
  if (!Number.isInteger(slots) || slots < 1 || slots > 64) fail('FRAMEISLET_GPU_SLOTS 应为 1 到 64 的整数')
  const lanes = new Map()
  const ready = new Map()
  const running = new Set()
  let last
  let scheduled = false

  // Round robin across accounts, FIFO inside each account. In particular a
  // batch of 24 trials cannot jump ahead of another person's first request.
  function next(waiting, previous) {
    const choices = waiting.keys()
    let id = choices.next().value
    if (id === previous && waiting.size > 1) {
      const existing = waiting.get(id)
      waiting.delete(id)
      waiting.set(id, existing)
      id = choices.next().value
    }
    const list = waiting.get(id)
    const entry = list.shift()
    waiting.delete(id)
    if (list.length) waiting.set(id, list)
    return entry
  }

  function positions() {
    const list = new Map(Array.from(ready, ([id, entries]) => [id, [...entries]]))
    const result = new Map()
    let previous = last
    while (list.size) {
      const entry = next(list, previous)
      previous = entry.id
      result.set(entry, result.size + 1)
    }
    return result
  }

  // Defer admission until all workspaces have attached their already issued
  // remote jobs after a restart, and the caller has persisted the local job.
  function wake() {
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      while (ready.size && running.size < slots) {
        const entry = next(ready, last)
        last = entry.id
        running.add(entry)
        entry.launch()
      }
    })
  }

  function workspace(id, store) {
    const existing = lanes.get(id)
    if (existing) {
      if (existing.store !== store) fail('同一用户只能打开一个工作区')
      return existing.lane
    }
    const entries = new Map()
    const images = new Map()
    const key = (jobId, kind = 'video') => kind + ':' + jobId
    function assertEnabled() {
      if (!enabled(id)) fail('账号已停用，未向模型提交新任务。', 403)
    }
    function enqueue(job, launch, kind) {
      const ref = key(job.id, kind)
      if (entries.has(ref)) return
      const entry = { id, launch }
      entries.set(ref, entry)
      if (!ready.has(id)) ready.set(id, [])
      ready.get(id).push(entry)
      wake()
    }
    function remove(job, kind) {
      const ref = key(job.id, kind)
      const entry = entries.get(ref)
      if (!entry) return
      entries.delete(ref)
      if (running.delete(entry)) wake()
      else {
        const rest = ready.get(id)?.filter((ticket) => ticket !== entry)
        if (rest?.length) ready.set(id, rest)
        else ready.delete(id)
      }
    }
    function attach(job) {
      const ref = key(job.id)
      if (entries.has(ref)) return
      const entry = { id }
      entries.set(ref, entry)
      running.add(entry)
    }
    function position(jobId, kind) {
      const entry = entries.get(key(jobId, kind))
      if (entry && !running.has(entry)) return positions().get(entry)
    }
    function begin(job) {
      job.teamWaiting = undefined
      job.teamPaused = undefined
      job.teamStartedAt = Date.now()
    }
    function finish(job, kind) {
      if (job.teamStartedAt) {
        job.teamMs = (job.teamMs || 0) + Math.max(0, Date.now() - job.teamStartedAt)
        job.teamStartedAt = undefined
      }
      job.teamWaiting = undefined
      job.teamPaused = undefined
      remove(job, kind)
    }
    const lane = {
      enqueue,
      remove,
      attach,
      position,
      begin,
      finish,
      assertEnabled,
      image(row) {
        images.set(row.id, row)
      },
      runs(rows) {
        return rows.map((r) => (r.teamWaiting ? { ...r, teamPosition: position(r.id) } : r))
      },
    }
    lanes.set(id, { store, images, lane })
    return lane
  }

  function usage(users) {
    const order = positions()
    const active = new Map()
    for (const item of running) active.set(item.id, (active.get(item.id) || 0) + 1)
    const now = Date.now()
    return {
      slots,
      active: running.size,
      waiting: order.size,
      users: users.map(({ id, username }) => {
        const here = lanes.get(id)
        const waiting = ready.get(id)
        const stats = {
          id,
          username,
          total: 0,
          completed: 0,
          failed: 0,
          seconds: 0,
          active: active.get(id) || 0,
          waiting: waiting?.length || 0,
          ...(waiting?.length ? { position: order.get(waiting[0]) } : {}),
        }
        if (!here) return stats
        let ms = 0
        // Count actual admissions once. Imports, requests awaiting a slot and
        // batches stopped before admission do not spend anyone's budget.
        for (const job of [...here.store.jobs.rows, ...here.images.values()]) {
          if (!job.teamStartedAt && job.teamMs === undefined) continue
          stats.total++
          if (job.status === 'completed') stats.completed++
          else if (['failed', 'tracking_ended', 'download_failed'].includes(job.status)) stats.failed++
          ms += (job.teamMs || 0) + (job.teamStartedAt ? Math.max(0, now - job.teamStartedAt) : 0)
        }
        stats.seconds = Math.round(ms / 1000)
        return stats
      }),
    }
  }
  // A simulated or orderly shutdown discards the in-memory ready list.
  // Durable jobs keep their waiting flags and are reconsidered at startup.
  return { workspace, usage, close: () => ready.clear() }
}
