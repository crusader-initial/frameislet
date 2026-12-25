import { isDeepStrictEqual } from 'node:util'
import { createXyqClient, decodeXyqId, xyqBalance } from './xyq.mjs'
import { syncReceipt } from './xyqBilling.mjs'
import { dispatchCost } from '../shared/videoPricing.mjs'
import { audioSeconds, providerFor } from '../shared/providers.mjs'
import { createCloudClient } from './cloudVideo.mjs'
import { createComfyClient } from './comfy.mjs'
import { videoAdapter } from './adapters.mjs'
import { applyTrial } from '../shared/trials.mjs'
import { videoProblem } from '../shared/protocols.mjs'
import { profileLimits } from '../shared/profileLimits.mjs'
import { discoverLimits } from '../shared/videoLimits.mjs'
import { assemble, validId } from '../shared/graph.mjs'
import { fail } from './store.mjs'
import { unresolvedRun } from '../shared/generation.mjs'
import { defaultBase, normalizeBase } from './settings.mjs'

export const pending = (job) =>
  ['submitting', 'queued', 'in_progress', 'downloading', 'retrying'].includes(job.status)

// Only retain known numeric diagnostics from a completed H3 response. Ignore
// implausible values without rejecting the render or persisting vendor payloads.
function h3Metrics(data) {
  const metrics = {}
  const add = (name, value, max) => {
    if (Number.isFinite(value) && value >= 0 && value <= max) metrics[name] = value
  }
  const day = 24 * 60 * 60
  add('inferenceSeconds', data.inference_time_s, day)
  add('peakMemoryMB', data.peak_memory_mb, 4 * 1024 * 1024)
  add('queueMs', data.stage_durations?.queue_wait_ms, day * 1000)
  add('generationMs', data.stage_durations?.stage_0_gen_ms, day * 1000)
  return Object.keys(metrics).length ? metrics : undefined
}

export function createClient({ base, key = '', model = '', protocol = 'h3', teamId, capabilities } = {}) {
  if (protocol === 'ltx-msr') return createComfyClient({ base, key, model, protocol, capabilities })
  if (base === undefined) base = defaultBase
  if (protocol === 'xyq') return createXyqClient({ base, key, model, protocol, teamId })
  if (providerFor(protocol)) return createCloudClient({ base, key, model, protocol })
  const adapter = videoAdapter(protocol)
  base = normalizeBase(base)
  const redact = (value) => (key ? value.replaceAll(key, '[已隐藏]') : value)
  async function request(path, init = {}, binary = false, ms = 15000) {
    const response = await fetch(base + path, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(ms),
      headers: { ...init.headers, ...(key ? { Authorization: 'Bearer ' + key } : {}) },
    }).catch((e) => {
      throw Error(
        e.name === 'TimeoutError' ? '模型连接超时' : '无法连接模型，请检查服务地址、网络和重定向设置',
      )
    })
    if (binary && response.ok) {
      const data = Buffer.from(await response.arrayBuffer())
      if (data.toString('ascii', 4, 8) !== 'ftyp') throw Error('模型未返回有效的 MP4')
      return data
    }
    const text = await response.text()
    let data
    try {
      data = JSON.parse(text)
    } catch {}
    if (adapter.normalize && (path === adapter.path || path.startsWith(adapter.path + '/')))
      data = adapter.normalize(data)
    if (!response.ok || data?.status === 'failed') {
      const detail = data?.error?.message || data?.detail || data?.message || text
      const creating = init.method === 'POST' && path === adapter.path
      const rejected = creating && [401, 403, 413, 429].includes(response.status) && !data?.id
      const after = response.status === 429 && response.headers.get('retry-after')?.trim()
      const delay = after
        ? /^\d+$/.test(after)
          ? Number(after)
          : Math.ceil((Date.parse(after) - Date.now()) / 1000)
        : 0
      throw Object.assign(
        Error(
          'HTTP ' +
            response.status +
            ' ' +
            redact(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500),
        ),
        {
          httpStatus: response.status,
          // A successful status lookup can report a terminal model failure.
          reportedFailure: response.ok && data?.status === 'failed',
          retryAfter: Number.isSafeInteger(delay) && delay > 0 ? delay : undefined,
          terminal:
            data?.status === 'failed' ||
            rejected ||
            ([400, 404, 422].includes(response.status) && (!creating || !data?.id)),
          // A gateway can take a few polls to publish an accepted job.
          missingJob: response.status === 404 && data?.status !== 'failed',
          videoId: validId(data?.id) ? redact(data.id) : undefined,
        },
      )
    }
    if (!data && path !== '/health') throw Error('模型未返回 JSON')
    return data
  }
  const localLimits = profileLimits({ protocol, model, base, capabilities })
  let limits = localLimits
  let checked = 0
  let invalid
  function updateLimits(models) {
    let next
    try {
      next = discoverLimits(localLimits, models, model)
      invalid = undefined
    } catch (error) {
      checked = 0
      invalid = error
      throw error
    }
    limits = next || localLimits
    checked = Date.now()
    return next
  }
  async function beforeSend() {
    await request('/health', {}, false, 5000)
    if (Date.now() - checked < 30000) return
    // Older services can omit discovery. Only validated, explicit capabilities
    // narrow the protocol's built-in limits. Ignore arbitrary model attributes.
    await inspectModels()
  }
  async function inspectModels() {
    let models
    try {
      models = await request('/v1/models', {}, false, 4000)
    } catch (error) {
      checked = 0
      if ([404, 405, 501].includes(error.httpStatus)) {
        updateLimits([])
        return
      }
      throw (!error.httpStatus && invalid) || error
    }
    const first = models.data?.[0]?.id
    if (!Array.isArray(models.data) || (first !== undefined && typeof first !== 'string')) {
      checked = 0
      throw Error('模型列表格式不正确')
    }
    return { models, discovered: updateLimits(models.data) }
  }
  async function health() {
    try {
      await request('/health', {}, false, 4000)
      const result = await inspectModels()
      if (!result)
        return {
          ok: true,
          endpoint: base,
          model: model || adapter.fallback,
          modelListUnsupported: true,
          ...(capabilities && { limits: localLimits }),
        }
      const { models, discovered } = result
      const ids = [
        ...new Set(
          models.data
            .map((item) => item?.id)
            .filter(
              (id) =>
                typeof id === 'string' &&
                id.length <= 256 &&
                id &&
                id.trim() === id &&
                !/[\x00-\x1f\x7f]/.test(id) &&
                id === redact(id),
            ),
        ),
      ]
      const marked = models.data.filter((m) => m?.default === true && ids.includes(m.id))
      const detected = (marked.length === 1 ? marked[0].id : ids[0])?.split('/').pop()
      return {
        ok: true,
        endpoint: base,
        model: model || detected || adapter.fallback,
        models: ids,
        ...(discovered || capabilities ? { limits: discovered || localLimits } : {}),
        ...(model ? { modelListed: ids.includes(model) } : {}),
      }
    } catch (e) {
      return { ok: false, endpoint: base, error: redact(e.message) }
    }
  }
  return { base, request, health, redact, limits: () => limits, beforeSend }
}
export function createH3(store, config = {}, lane, recover = store.jobs.rows) {
  const {
    base: address,
    key,
    model = '',
    interval = 5000,
    connection,
    protocol = 'h3',
    teamId,
    teamName,
    billingId,
  } = config
  const xyq = protocol === 'xyq'
  const adapter = videoAdapter(protocol)
  const { base, request, health, redact, limits, beforeSend } = createClient({
    base: address,
    capabilities: config.capabilities,
    teamId,
    key,
    model,
    protocol,
  })
  function checkConnection(stamp) {
    if (
      connection &&
      (stamp?.revision !== connection.revision ||
        stamp?.id !== connection.id ||
        (stamp.base !== undefined && stamp.base !== base) ||
        (stamp.protocol !== undefined && stamp.protocol !== protocol) ||
        (stamp.model !== undefined && stamp.model !== model) ||
        (xyq && stamp?.teamId !== teamId))
    )
      fail('模型连接已变化，未发送素材。请到模型连接核对接收方后再试。', 409)
  }
  function sameReceiver(job) {
    return (
      (job.protocol || 'h3') === protocol &&
      job.endpoint === base &&
      (!xyq || (job.teamId === teamId && job.billingId === billingId)) &&
      (!job.profileId || job.profileId === connection?.id)
    )
  }
  const { jobs } = store
  const active = () => jobs.rows.find(pending)
  const timers = new Map()
  let onSettled
  let closed = false

  // Accounting is read-only and independent of render success. Delayed
  // settlement can be refreshed manually from the existing local run.
  async function reconcile(job, retry = true) {
    let receipt
    try {
      receipt = await syncReceipt(config, job, jobs)
    } catch {}
    if (!closed && retry && !receipt?.settled) {
      const id = 'receipt:' + job.id
      clearTimeout(timers.get(id))
      const timer = setTimeout(() => {
        timers.delete(id)
        if (!closed && !job.credits?.settled) void reconcile(job, false)
      }, 30000)
      timer.unref()
      timers.set(id, timer)
    }
  }
  function update(job, patch) {
    if (closed) return
    Object.assign(job, patch, { updated: Date.now() })
    if (!pending(job)) {
      // Allow the batch to suspend its unissued siblings on failure before
      // returning the slot to the shared scheduler.
      queueMicrotask(() => onSettled?.(job))
      lane?.finish(job)
    }
    jobs.save(job)
    if (
      xyq &&
      job.videoId &&
      sameReceiver(job) &&
      !job.credits?.settled &&
      ['completed', 'download_failed', 'failed'].includes(patch.status)
    )
      void reconcile(job)
  }
  function schedule(job, delay = interval, errors = 0) {
    if (closed) return
    clearTimeout(timers.get(job.id))
    timers.set(
      job.id,
      setTimeout(() => poll(job, errors), delay),
    )
  }
  function observed(job, now = Date.now()) {
    // Legacy jobs have no trustworthy total. Never infer polls from elapsed time.
    const count = job.pollCount
    return {
      lastPollAt: now,
      ...(Number.isSafeInteger(count) && count >= 0 ? { pollCount: count + 1 } : {}),
    }
  }
  async function poll(job, errors) {
    timers.delete(job.id)
    if (closed || !pending(job)) return
    const path = adapter.path + '/' + job.videoId
    try {
      // Once the model has finished, retries (including after a restart)
      // only fetch the original bytes. Never turn a missing file into a new job.
      const data = job.remoteComplete ? { status: 'completed' } : await request(path)
      if (closed) return
      const now = Date.now()
      if (data.status === 'completed') {
        const metrics = protocol === 'h3' && !job.remoteComplete ? h3Metrics(data) : undefined
        update(job, {
          status: 'downloading',
          remoteComplete: true,
          ...(job.remoteComplete ? {} : { ...observed(job, now), remoteCompletedAt: now }),
          ...(metrics ? { metrics } : {}),
          progress: 100,
          error: '',
        })
        const buffer = await request(path + '/content', {}, true, 120000)
        if (closed) return
        const file = job.personal ? 'render-' + job.id : xyq ? 'xyq-' + job.id : job.videoId
        const asset = await store.addAsset(buffer, file + '.mp4', true)
        update(job, { status: 'completed', assetId: asset.id, error: '' })
      } else {
        if (!['queued', 'in_progress'].includes(data.status)) throw Error('未知任务状态 ' + data.status)
        update(job, {
          status: data.status,
          ...observed(job, now),
          startedAt: job.startedAt ?? (data.status === 'in_progress' ? now : undefined),
          progress: Number(data.progress) || 0,
          error: '',
        })
        schedule(job)
      }
    } catch (e) {
      const terminal = e.terminal && (job.remoteComplete || !e.missingJob)
      const retry = !terminal && errors < 4 && !(e.retryAfter > 60)
      const status = job.remoteComplete
        ? retry
          ? 'downloading'
          : 'download_failed'
        : retry
          ? 'retrying'
          : terminal
            ? 'failed'
            : 'paused'
      update(job, {
        status,
        ...(e.reportedFailure && !job.remoteComplete ? observed(job) : {}),
        error: redact(e.message),
      })
      if (retry) schedule(job, Math.max(interval * (errors + 1), (e.retryAfter || 0) * 1000), errors + 1)
    }
  }
  async function send(job, files) {
    let sent = false
    try {
      lane?.assertEnabled()
      await beforeSend()
      if (closed) return
      const problem = videoProblem(job.input, files, protocol, limits())
      if (problem) throw Error(problem)
      if (xyq) {
        let balance
        try {
          balance = await xyqBalance(config)
        } catch {
          throw Error('无法确认小云雀积分余额，请检查网络、密钥和空间权限。未提交生成。')
        }
        if (!(balance > 0)) throw Error('小云雀积分不足，请充值或切换模型。未提交生成。')
        if (closed) return
      }
      const init = await adapter.prepare({ input: job.input, files, model, pathFor: store.pathFor })
      if (closed) return
      lane?.assertEnabled()
      if (lane) store.checkQuota(1)
      if (providerFor(protocol) || protocol === 'ltx-msr') {
        // Uploading multiple files takes time. Check access again immediately
        // before the paid call, including when the user was disabled mid-upload.
        init.assertEnabled = () => {
          if (closed) throw Error('模型连接已关闭')
          lane?.assertEnabled()
          if (lane) store.checkQuota(1)
        }
      }
      sent = true
      const data = await request(adapter.path, init, false, 120000)
      if (!validId(data.id) || data.id !== redact(data.id)) throw Error('服务没有返回有效的任务 ID')
      update(job, { videoId: data.id, status: 'queued', acceptedAt: Date.now() })
      schedule(job, 0)
    } catch (e) {
      const unknown = sent && !e.terminal
      update(job, {
        status: unknown ? 'uncertain' : 'failed',
        ...(e.retryAfter ? { retryAfter: e.retryAfter } : {}),
        videoId: validId(e.videoId) ? e.videoId : job.videoId,
        error: redact(e.message) + (unknown ? '。提交结果未知，请先核对远端任务，勿重复生成。' : ''),
      })
    }
  }
  function enqueue(job) {
    lane.enqueue(job, () => {
      if (closed) return lane.remove(job)
      try {
        lane.assertEnabled()
        const files = job.videoId
          ? []
          : job.input.files.map((f) => store.allAssets().find((a) => a.id === f.id))
        if (files.some((f) => !f)) fail('排队期间参考素材已丢失，请重新检查镜头。')
        // Flush the boundary between safe local waiting and a possibly
        // submitted request before making any network call.
        lane.begin(job)
        if (job.videoId) {
          update(job, { status: job.remoteComplete ? 'downloading' : 'queued' })
          schedule(job, 0)
        } else {
          update(job, { status: 'submitting' })
          void send(job, files)
        }
      } catch (e) {
        update(job, { status: job.videoId ? 'paused' : 'failed', error: e.message })
      }
    })
  }
  function waiting(job, action) {
    if (!lane || !job?.teamWaiting) return
    if (action === 'stop') {
      update(job, { status: 'failed', teamCancelled: true, error: '已停止排队' })
    } else if (action === 'pause') {
      lane.remove(job)
      if (!job.teamPaused) update(job, { teamPaused: true })
    } else {
      if (job.teamPaused) update(job, { teamPaused: undefined })
      enqueue(job)
    }
  }
  function submit({ id, projectId, nodeId, revision, expected, connection: stamp, reviewed }, batch) {
    if (!validId(id)) fail('无效的运行 ID')
    const previous = jobs.rows.find((j) => j.id === id)
    if (previous) return previous
    lane?.assertEnabled()
    if (lane) store.checkQuota(1)
    if (!batch) checkConnection(stamp)
    const running = jobs.rows.filter(pending)
    if (
      running.length &&
      (!batch?.parallel || running.length >= batch.parallel || running.some((j) => j.queueId !== batch.id))
    )
      fail('另一个任务正在运行，请稍后再生成', 409)
    const graph = store.projects.rows.find((g) => g.id === projectId)
    if (!graph || graph.revision !== revision) fail('画布已变化，请保存后再试', 409)
    if (!graph.nodes.some((n) => n.id === nodeId && n.data.kind === 'generate')) fail('请选择生成节点')
    const assets = store.allAssets()
    // The optional second argument is internal. A request body cannot supply
    // run overrides or attach a manual generation to an existing queue.
    const source = batch
      ? {
          ...graph,
          nodes: graph.nodes.map((n) =>
            batch.versions.has(n.data.owner)
              ? { ...n, data: { ...n.data, runId: batch.versions.get(n.data.owner) } }
              : n,
          ),
        }
      : graph
    const runs = store.projectRuns(graph.id)
    if (!batch) {
      const unresolved = unresolvedRun(runs, nodeId)
      if ((unresolved || reviewed) && (!unresolved || reviewed !== unresolved.id))
        fail('请先核对上次任务，避免重复生成', 409)
    }
    let input = assemble(source, nodeId, assets, runs, protocol)
    const error = videoProblem(input, assets, protocol, limits())
    if (error) fail(error)
    if (expected && !isDeepStrictEqual(input, expected)) fail('参考素材发生变化，请再次确认', 409)
    // Overrides come only from a validated queue, after checking the base shot for drift.
    if (batch?.seed !== undefined) {
      input = applyTrial(input, assets, batch.seed, batch.cell)
      const issue = videoProblem(input, assets, protocol, limits())
      if (issue) fail(issue)
    }
    const job = jobs.save({
      id,
      nodeId,
      projectId,
      endpoint: base,
      protocol,
      profileId: connection?.id,
      ...(connection?.personal && { personal: true }),
      ...(xyq && { teamId, teamName, billingId }),
      estimatedCost: dispatchCost({ protocol, base, model }, input, assets),
      queueId: batch?.id,
      variant: batch?.seed !== undefined || undefined,
      cell: batch?.cell,
      model: model || undefined,
      created: Math.max(
        Date.now(),
        ...jobs.rows
          .filter((j) => j.projectId === projectId && j.nodeId === nodeId)
          .map((j) => j.created + 1),
      ),
      ...(lane ? { status: 'queued', teamWaiting: true } : { status: 'submitting' }),
      pollCount: 0,
      progress: 0,
      ...(providerFor(protocol)?.maxAudio ? { audioSeconds: audioSeconds(protocol, input, assets) } : {}),
      input,
    })
    if (lane) enqueue(job)
    else
      void send(
        job,
        input.files.map((f) => assets.find((a) => a.id === f.id)),
      )
    return job
  }
  function endTracking({ id, projectId, confirmed, confirmedVideoId } = {}) {
    const job = jobs.rows.find((j) => j.id === id && j.projectId === projectId)
    const unknown = job?.status === 'uncertain' && !job.videoId && !job.remoteComplete
    // A revoked personal key may make remote recovery impossible. Require
    // confirmation of this exact run before releasing the credential lock.
    const abandoned =
      job?.personal &&
      job.videoId &&
      confirmedVideoId === job.videoId &&
      ['paused', 'uncertain', 'download_failed'].includes(job.status)
    if (confirmed !== true || (!unknown && !abandoned)) fail('请先核对任务状态和编号，再结束本机跟踪', 409)
    update(job, { status: 'tracking_ended' })
    return job
  }
  function resume(id, videoId, stamp) {
    checkConnection(stamp)
    const job = jobs.rows.find((j) => j.id === id)
    // An unissued trial held by a paused batch must not prevent its failed
    // sibling from resuming a GET-only recovery.
    const occupied = jobs.rows.some((j) => pending(j) && !(lane && j.teamWaiting && j.teamPaused))
    if (!job || !['paused', 'uncertain', 'download_failed'].includes(job.status) || occupied)
      fail('任务当前无法恢复')
    if (!sameReceiver(job)) fail('请先切回原模型连接 ' + job.endpoint + ' 再恢复任务', 409)
    lane?.assertEnabled()
    if (lane && !job.videoId) fail('团队模式仅能恢复本账号已关联的远端任务。', 403)
    videoId = job.videoId || videoId
    if (!validId(videoId)) fail('请填写有效的任务 ID')
    if (xyq && !decodeXyqId(videoId)) fail('请填写正确的小云雀任务编号，格式为会话 ID 长度_会话 ID_运行 ID')
    if (lane) {
      update(job, { videoId, status: 'queued', teamWaiting: true, error: '' })
      enqueue(job)
    } else {
      update(job, { videoId, status: job.remoteComplete ? 'downloading' : 'queued', error: '' })
      schedule(job, 0)
    }
    return job
  }
  for (const job of recover) {
    if (!pending(job) && !['paused', 'uncertain', 'download_failed'].includes(job.status)) continue
    // Keep legacy resumable jobs bound to the service in use before any switch.
    if (!job.endpoint) update(job, { endpoint: base })
    if (!pending(job)) continue
    if (job.teamWaiting) {
      const q = job.queueId && store.queues.rows.find((q) => q.id === job.queueId)
      if (!lane || !sameReceiver(job) || (!job.videoId && (job.model || '') !== model)) {
        update(job, {
          status: job.videoId ? 'paused' : 'failed',
          error: '排队期间模型服务已变化，请核对后手动重试。',
        })
      } else if (job.videoId) {
        // A GET-only recovery may belong to a paused or closed batch.
        enqueue(job)
      } else if (
        job.queueId &&
        (!q ||
          !['running', 'paused'].includes(q.status) ||
          !q.items.some((i) => i.jobId === job.id && i.status === 'running'))
      ) {
        waiting(job, 'stop')
      } else waiting(job, q?.status === 'paused' ? 'pause' : 'resume')
      continue
    }
    if (job.status === 'downloading') job.remoteComplete = true
    if (!sameReceiver(job))
      update(job, {
        status: job.remoteComplete ? 'download_failed' : validId(job.videoId) ? 'paused' : 'uncertain',
        error: '模型服务已变更，请切回 ' + job.endpoint + ' 再恢复任务',
      })
    else if (validId(job.videoId)) {
      lane?.attach(job)
      schedule(job, 0)
    } else update(job, { status: 'uncertain', error: '服务在提交时中断，请核对远端任务 ID 后恢复。' })
  }
  return {
    base,
    model,
    protocol,
    profileId: connection?.id,
    ...(xyq && { teamId, teamName, billingId }),
    external: !!connection?.external,
    connection,
    checkConnection,
    limits,
    health,
    submit,
    waiting,
    teamPosition: lane?.position,
    endTracking,
    resume,
    active,
    onSettled: (fn) => {
      onSettled = fn
    },
    close: () => {
      closed = true
      onSettled = undefined
      timers.forEach(clearTimeout)
      if (lane) for (const job of jobs.rows.filter(pending)) if (sameReceiver(job)) lane.remove(job)
    },
  }
}
