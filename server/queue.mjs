import { planCosts } from '../shared/videoPricing.mjs'
import { isDeepStrictEqual } from 'node:util'
import { uid, validId } from '../shared/graph.mjs'
import { trialPlan } from '../shared/trials.mjs'
import { planQueue } from '../shared/queue.mjs'
import { pending } from './h3.mjs'
import { fail } from './store.mjs'

const active = (q) => q && ['running', 'paused', 'stopping'].includes(q.status)
const retryableJob = (job) =>
  job?.status === 'failed' || (job?.status === 'tracking_ended' && !job.videoId && !job.remoteComplete)
const finished = (item) => ['completed', 'skipped'].includes(item.status)

// One persistent queue per studio. Independent trials can share a bounded pool.
// The queue file holds confirmed inputs,
// while jobs remain the durable source of truth for remote IDs and media.
export function createQueue(store, h3, pool) {
  const { queues, jobs } = store
  let current = queues.rows.find(active) || [...queues.rows].sort((a, b) => b.created - a.created)[0]
  const project = (id) => store.projects.rows.find((g) => g.id === id)
  const task = (item) => item.jobId && jobs.rows.find((j) => j.id === item.jobId)
  const busy = () => h3.active()?.id || (active(current) ? current.id : undefined)
  const matches = (q, creating = false) =>
    (q.protocol || q.connection?.protocol || 'h3') === (h3.protocol || 'h3') &&
    q.endpoint === h3.base &&
    q.model === h3.model &&
    (h3.protocol !== 'xyq' || creating || (q.teamId === h3.teamId && q.billingId === h3.billingId)) &&
    (!q.profileId || q.profileId === h3.profileId)
  const events = pool || h3
  const renderer = (id) => {
    if (pool) return pool.rendererFor(id)
    if (id !== undefined && id !== h3.profileId) fail('模型连接已变化，请重新选择模型', 409)
    return h3
  }
  const binding = (graph, id) => graph?.nodes.find((node) => node.id === id)?.data.videoProfileId
  function forDispatch(graph, item) {
    const pinned = binding(graph, item.nodeId)
    const target = renderer(pinned)
    // Old queues never had per-item receivers. Never let a new card binding
    // redirect an item queued against an earlier workspace-wide connection.
    const saved = item.connection
    if (
      saved
        ? pinned !== item.videoProfileId ||
          target.profileId !== saved.id ||
          saved.protocol !== target.protocol ||
          saved.base !== target.base ||
          saved.model !== target.model ||
          !!saved.external !== !!target.external ||
          (target.protocol === 'xyq' &&
            (target.teamId !== saved.teamId || target.billingId !== item.billingId))
        : pinned !== undefined
    )
      fail('镜头模型连接或扣费空间已变更，请停止队列并重新确认', 409)
    return target
  }
  function view(q = current) {
    if (!q) return null
    const { billingId, ...summary } = q
    return {
      ...summary,
      items: q.items.map(({ expected, billingId, videoProfileId, ...item }) => {
        const job = task(item)
        return {
          ...item,
          jobStatus: job?.status,
          ...(job?.teamWaiting && { teamWaiting: true, teamPosition: h3.teamPosition(job.id) }),
          progress: job?.progress,
          retryable: item.status === 'failed' && (!item.jobId || retryableJob(job)),
        }
      }),
    }
  }
  function save() {
    current.updated = Date.now()
    queues.save(current)
  }
  function reject(item, error) {
    current.error = item.error = error
    if (current.status !== 'stopping') current.status = 'paused'
    item.status = 'failed'
  }
  function dispatch(item) {
    if (!matches(current)) fail('模型服务已变更，请停止剩余队列并检查连接', 409)
    const g = project(current.projectId)
    const target = forDispatch(g, item)
    const owners = new Set(current.items.map((i) => i.nodeId))
    if (!g?.nodes.some((n) => n.data.owner === item.nodeId)) fail('生成或结果节点已移除，请恢复或重新建队')
    const dependencies = g.edges
      .filter((e) => e.target === item.nodeId)
      .map((e) => g.nodes.find((n) => n.id === e.source)?.data)
      .filter((data) => data?.owner && !data.finalized)
      .map((data) => data.owner)
      .filter((owner) => owners.has(owner))
    if (!isDeepStrictEqual(dependencies, item.dependsOn)) fail('上游依赖已变化，请恢复原引用或重新建队')
    const versions = new Map()
    const results = dependencies.map((id) => {
      const parent = current.items.find((i) => i.nodeId === id)
      const job = task(parent)
      if (
        parent.status !== 'completed' ||
        job?.status !== 'completed' ||
        !job.assetId ||
        job.queueId !== current.id
      )
        fail('缺少本批次的上游成片，请检查生成记录')
      versions.set(id, job.id)
      return job.assetId
    })
    let index = 0
    const expected = {
      ...item.expected,
      files: item.expected.files.map((f) => (f.id ? f : { ...f, id: results[index++] })),
    }
    // Reserve the run ID before sending. A crash between this write and job
    // creation requires an explicit decision, never a blind second POST.
    item.status = 'running'
    item.jobId = uid()
    save()
    // Reassemble from the latest saved revision and compare every prompt,
    // parameter and file in submit(). Moving cards alone needn't abort a batch.
    target.submit(
      { id: item.jobId, nodeId: item.nodeId, projectId: g.id, revision: g.revision, expected },
      { id: current.id, versions, seed: item.seed, cell: item.cell, parallel: current.variants?.parallel },
    )
  }
  function advance() {
    if (!active(current)) return
    for (const running of current.items.filter((i) => i.status === 'running')) {
      const job = task(running)
      if (current.status === 'stopping' && job?.teamWaiting && !job.videoId) {
        events.waiting(job, 'stop')
        running.status = 'skipped'
        continue
      }
      if (job && pending(job)) continue
      if (job?.status === 'completed' && job.assetId) running.status = 'completed'
      else if (!job) reject(running, '运行记录缺失，请先核对模型服务中的任务，避免重复提交')
      else reject(running, job.error || '生成中断，请检查记录')
    }
    let count = current.items.filter((i) => i.status === 'running').length
    if (current.status === 'stopping') {
      if (!count) current.status = 'stopped'
    } else if (current.items.every(finished)) current.status = 'completed'
    else
      while (current.status === 'running' && count < (current.variants?.parallel || 1)) {
        const next = current.items.find((i) => i.status === 'waiting')
        if (!next) break
        try {
          dispatch(next)
          count++
        } catch (e) {
          if (!task(next)) delete next.jobId
          reject(next, e.message)
        }
      }
    save()
    if (h3.teamPosition) {
      for (const item of current.items.filter((i) => i.status === 'running')) {
        const job = task(item)
        if (job?.teamWaiting && !job.videoId)
          events.waiting(job, current.status === 'paused' ? 'pause' : 'resume')
      }
    }
  }
  function start(body = {}) {
    const { id, projectId, revision, endpoint, model, items } = body
    if (!validId(id) || !validId(projectId) || !Array.isArray(items) || !items.length)
      fail('请选择待生成的镜头')
    const ids = items.map((i) => i?.nodeId)
    if (new Set(ids).size !== ids.length || !ids.every(validId)) fail('镜头 ID 无效或重复')
    let variants
    if (body.variants !== undefined) {
      if (ids.length !== 1 || !body.variants || typeof body.variants !== 'object') fail('试片只支持单个镜头')
      const { seeds, parallel, prompts, images, imageLabel } = body.variants
      variants = {
        seeds,
        parallel,
        ...(prompts === undefined ? {} : { prompts }),
        ...(images === undefined ? {} : { images }),
        ...(imageLabel === undefined ? {} : { imageLabel }),
      }
    }
    const existing = queues.rows.find((q) => q.id === id)
    if (existing) {
      if (
        existing.projectId !== projectId ||
        existing.revision !== revision ||
        existing.endpoint !== endpoint ||
        existing.model !== model ||
        !isDeepStrictEqual(existing.variants, variants) ||
        (!variants && existing.items.length !== items.length) ||
        !items.every((i) =>
          isDeepStrictEqual(existing.items.find((item) => item.nodeId === i.nodeId)?.expected, i.expected),
        )
      )
        fail('队列 ID 已使用，请重新确认', 409)
      return view(existing)
    }
    if (busy()) fail('已有任务或队列运行中', 409)
    h3.checkConnection(body.connection)
    if (!matches(body, true)) fail('模型连接已变化，请重新确认', 409)
    const g = project(projectId)
    if (!g || g.revision !== revision) fail('画布已变化，请重新确认队列', 409)
    const targets = new Map()
    for (const item of items) {
      const pinned = binding(g, item.nodeId)
      const target = renderer(pinned)
      // A pinned card always needs explicit per-item confirmation, even
      // when it currently points at the workspace default.
      if (pinned !== undefined || item.connection !== undefined) target.checkConnection(item.connection)
      targets.set(item.nodeId, target)
    }
    const assets = store.allAssets()
    const plan = planQueue(
      g,
      ids,
      assets,
      store.projectRuns(projectId),
      h3.protocol,
      h3.limits?.(),
      (nodeId) => {
        const target = targets.get(nodeId)
        return { protocol: target.protocol, limits: target.limits?.() }
      },
    )
    for (const item of plan) {
      if (item.error) fail(item.title + ' · ' + item.error)
      if (!g.nodes.some((n) => n.data.owner === item.nodeId)) fail(item.title + ' · 缺少结果节点')
      if (!isDeepStrictEqual(item.expected, items.find((i) => i.nodeId === item.nodeId).expected))
        fail(item.title + ' · 参考素材或参数已变化，请重新确认', 409)
    }
    let entries = plan
    if (variants) {
      const target = targets.get(plan[0].nodeId)
      const { error, trials } = trialPlan(
        plan[0].expected,
        variants,
        assets,
        target.protocol,
        target.limits?.(),
      )
      if (error) fail(error)
      entries = trials.map(({ seed, cell }, i) => ({
        ...plan[0],
        seed,
        cell,
        title: plan[0].title + ' · 候选 ' + (i + 1),
      }))
    }
    const quotes = new Map()
    for (const target of new Set(targets.values())) {
      quotes.set(target, planCosts(target, entries, assets))
    }
    const snapshot = store.snapshots.capture(
      {
        projectId,
        revision,
        order: body.order,
        name: variants ? '组合试片前 · ' + entries.length + ' 条' : '批量生成前 · ' + plan.length + ' 镜',
      },
      'queue',
    )
    current = {
      variants,
      snapshotId: snapshot.id,
      id,
      projectId,
      projectName: g.name,
      revision,
      endpoint,
      model,
      protocol: h3.protocol,
      external: !!h3.external,
      profileId: h3.profileId,
      ...(h3.protocol === 'xyq' && { teamId: h3.teamId, teamName: h3.teamName, billingId: h3.billingId }),
      status: 'running',
      error: '',
      created: Date.now(),
      items: entries.map((item, i) => {
        const target = targets.get(item.nodeId)
        const cost = quotes.get(target)[i]
        const pinned = binding(g, item.nodeId)
        return {
          ...item,
          ...(pool && {
            connection: target.connection,
            ...(pinned && { videoProfileId: pinned }),
            ...(target.protocol === 'xyq' && { billingId: target.billingId }),
          }),
          ...(cost && { estimatedCost: cost }),
          status: 'waiting',
        }
      }),
    }
    save()
    advance()
    return view()
  }
  function control({ id, action, nodeId, jobId, seed, cellIndex } = {}) {
    if (!active(current) || current.id !== id) fail('队列已更新或结束', 409)
    const q = current
    if (action === 'stop') {
      q.status = 'stopping'
      for (const item of q.items) if (item.status === 'waiting') item.status = 'skipped'
    } else if (q.status === 'stopping') fail('已停止后续任务，正在等待当前镜头完成', 409)
    else if (action === 'pause') q.status = 'paused'
    else if (action === 'resume') {
      if (q.items.some((i) => i.status === 'failed')) fail('请先处理失败的镜头', 409)
      if (!matches(q)) fail('模型服务已变化，请停止剩余队列并检查连接', 409)
      q.status = 'running'
    } else if (action === 'skip' || action === 'retry') {
      const item = q.items.find(
        (i) =>
          i.nodeId === nodeId &&
          i.status === 'failed' &&
          (!q.variants || (i.seed === seed && i.cell?.index === cellIndex)),
      )
      if (!item || (jobId !== undefined && item.jobId !== jobId)) fail('镜头状态已变化', 409)
      if (action === 'retry') {
        if (item.jobId && !retryableJob(task(item))) fail('任务可能已提交，请先到生成记录核对并恢复查询', 409)
        delete item.jobId
        item.status = 'waiting'
        item.error = ''
        if (!q.items.some((i) => i.status === 'failed')) q.status = 'running'
      } else {
        // Topological order lets us skip the entire affected branch in one pass.
        const skipped = new Set([nodeId])
        item.status = 'skipped'
        for (const child of q.items) {
          if (child.status === 'waiting' && child.dependsOn.some((id) => skipped.has(id))) {
            skipped.add(child.nodeId)
            child.status = 'skipped'
            child.error = '上游镜头已跳过'
          }
        }
      }
      q.error = q.items.find((i) => i.status === 'failed')?.error || ''
    } else fail('无效的队列操作')
    save()
    advance()
    return view()
  }

  function resumeJob(id, videoId, connection) {
    const target = renderer(jobs.rows.find((job) => job.id === id)?.profileId)
    if (!active(current)) return target.resume(id, videoId, connection)
    const item = current.items.find((i) => i.status === 'failed' && i.jobId === id)
    if (!item) fail('已有队列，请先结束当前队列', 409)
    const job = target.resume(id, videoId, connection)
    item.status = 'running'
    item.error = current.error = ''
    save()
    return job
  }
  function manual(body) {
    if (active(current)) fail('已有队列，请先结束当前队列', 409)
    return renderer(binding(project(body.projectId), body.nodeId)).submit(body)
  }
  events.onSettled((job) => {
    if (active(current) && job.queueId === current.id) advance()
  })
  if (active(current)) {
    // A recovered GET can finish between job persistence and queue persistence.
    for (const item of current.items) {
      const job = task(item)
      if (item.status === 'failed' && job && (pending(job) || job.status === 'completed')) {
        item.status = 'running'
        item.error = current.error = ''
      }
    }
    advance()
  }
  return { current: () => view(), busy, start, control, manual, resumeJob }
}
