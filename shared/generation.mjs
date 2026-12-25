// "submitting" only means the local studio has a record. The provider
// acknowledges a request with a remote ID before the job enters the queue.
const active = new Set([
  'saving',
  'sending',
  'submitting',
  'queued',
  'in_progress',
  'retrying',
  'downloading',
])
const checkFirst = new Set(['uncertain', 'paused', 'unconfirmed', 'download_failed'])
/** @typedef {{status:string, teamWaiting?:boolean, teamMs?:number, teamPaused?:boolean, teamPosition?:number, teamCancelled?:boolean, progress?:number, videoId?:string, error?:string, retryAfter?:number}} State */
/** @param {State} [run] */
export const isPending = (run) => !!run && active.has(run.status)
/** @param {State} [run] */
export const needsReview = (run) => !!run && checkFirst.has(run.status)

// Runs are newest first. A sibling that finished successfully must not hide
// an unresolved variant in the latest group.
/** @param {import('../src/model').Run[]} runs @param {string} nodeId */
export function unresolvedRun(runs, nodeId) {
  const latest = runs.find((r) => r.nodeId === nodeId)
  if (!latest) return
  if (needsReview(latest)) return latest
  if (latest.variant && latest.queueId) {
    return runs.find((r) => r.nodeId === nodeId && r.queueId === latest.queueId && needsReview(r))
  }
}

// Imported versions have no local update time. Opening an archive should
// never present an old render as a newly finished task.
/** @param {State & {id:string, updated?:number}|undefined} last
 * @param {string|null} watched @param {string|null} dismissed */
export function unreadTask(last, watched, dismissed, now = Date.now()) {
  if (!last || !last.updated || dismissed === last.id + '@' + last.updated) return
  if (needsReview(last) || watched === last.id || now - last.updated < 3600000) return last.id
}

/** @param {State} run */
export function progressOf(run) {
  const n = run.progress
  if (run.status !== 'in_progress' || typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > 100)
    return undefined
  return Math.min(100, Math.max(1, Math.round(n)))
}

/** @param {State} run */
function failure(run) {
  const error = run.error || ''
  if (/小云雀.*积分不足/.test(error))
    return [
      run.videoId ? '生成失败' : '积分不足',
      '小云雀积分不足',
      '请核对所选空间和积分余额，充值或切换模型后再试。',
      'settings',
    ]
  if (/无法确认小云雀积分余额/.test(error))
    return ['未能提交', '积分余额待核对', '请在模型连接里检查密钥与空间权限，本次未提交生成。', 'settings']
  if (/out of memory|CUDA OOM|显存不足/i.test(error))
    return ['生成失败', '模型服务显存不足', '缩短视频时长或减少参考素材，等显存空闲后再试。', 'context']
  if (run.videoId && /HTTP 404\b/.test(error))
    return [
      '查询失败',
      '模型服务找不到原任务',
      '请核对任务 ID 和服务地址，确认原任务状态后再试。',
      'settings',
    ]
  if (run.videoId)
    return ['生成失败', '本次生成失败', '模型报告任务失败。查看错误详情，调整设置后再试。', 'history']
  if (/HTTP (401|403)\b/.test(error))
    return ['未能提交', '模型服务拒绝了请求', '检查模型连接中的 API 密钥和访问权限。', 'settings']
  if (/HTTP 413\b/.test(error))
    return ['未能提交', '请求体过大', '请减少或压缩参考素材，再检查网关上传大小限制。', 'context']
  if (/HTTP 429\b/.test(error))
    return [
      '未能提交',
      '模型服务触发限流',
      run.retryAfter ? '服务建议等待 ' + run.retryAfter + ' 秒后手动重试。' : '请等待限流解除后手动重试。',
      'history',
    ]
  if (/HTTP (400|422)\b/.test(error))
    return ['未能提交', '模型未接受这组参数', '请检查参考文件、时长和画幅，再提交一次。', 'context']
  if (/连接超时/.test(error))
    return ['未能提交', '连接模型服务超时', '尚未发出生成请求。请测试模型连接，恢复后再试。', 'settings']
  if (/无法连接|HTTP 404\b/.test(error))
    return ['未能提交', '未能连接模型服务', '请检查服务地址和网络，测试连接后再试。', 'settings']
  return ['提交失败', '请求未能提交', '请查看错误详情，检查模型连接和生成参数。', 'history']
}

/** @param {State} run @param {boolean} [offline] */
export function describeRun(run, offline = false) {
  const progress = progressOf(run)
  const running = isPending(run)
  if (offline && running && !['saving', 'sending'].includes(run.status))
    return {
      label: '连接中断',
      title: '暂时查不到进度',
      hint: '正在重连本机画布。任务可能仍在运行，请勿重复提交。',
      tone: 'warn',
      action: 'history',
      running,
      progress: undefined,
    }
  const info = () => {
    if (run.teamWaiting)
      return run.teamPaused
        ? ['团队排队中', '团队队列已暂停', '恢复队列后再等待生成名额。']
        : [
            '团队排队中',
            run.teamPosition ? '等待团队生成名额 · 第 ' + run.teamPosition + ' 位' : '等待团队生成名额',
            run.videoId
              ? '正在自动重连模型服务，只查询原任务，不会重新生成。'
              : '还未发送给模型，排到后会自动提交。',
          ]
    if (run.teamCancelled) return ['已停止排队', '已停止排队', '本次未向模型发送生成请求。']
    switch (run.status) {
      case 'saving':
        return ['保存中', '正在保存画布', '保存完成后会自动提交，请勿重复点击。']
      case 'sending':
        return ['提交中', '正在提交请求', '等待本机画布确认，暂时不要关闭页面。']
      case 'submitting':
        return ['提交中', '正在提交给模型', '本机已收到请求，正在等待模型确认。']
      case 'queued':
        return ['排队中', '模型已接收 · 排队中', '已获得任务 ID，排到后会自动开始生成。']
      case 'in_progress':
        return [
          '生成中',
          '模型已接收 · 生成中',
          progress === undefined
            ? '模型暂未提供进度，画布会自动查询。'
            : '可以继续编辑，完成后会自动保存成片。',
        ]
      case 'downloading':
        return ['保存成片', '生成完成 · 正在保存', '正在下载视频并写入本机，保存后即可播放。']
      case 'retrying':
        return ['正在重连', '进度查询中断', '正在自动重连模型服务，只查询原任务，不会重新生成。']
      case 'download_failed':
        return [
          '下载待恢复',
          '生成完成 · 成片未保存',
          '模型已完成生成。请重新下载成片，仅获取原任务的视频，不会再次占用推理资源。',
        ]
      case 'paused':
        return ['查询暂停', '进度查询已暂停', '任务可能仍在运行。恢复查询可继续跟踪原任务，不会再次生成。']
      case 'uncertain':
        return [
          '请核对',
          '模型是否接收尚未确认',
          run.videoId
            ? '请用已有任务 ID 恢复查询，避免重复生成。'
            : run.teamMs !== undefined
              ? '团队模式仅能恢复本账号已关联的远端任务。'
              : '请先在模型服务核对任务，找到任务 ID 后可恢复查询。',
        ]
      case 'tracking_ended':
        return [
          '已结束跟踪',
          '已结束本机跟踪',
          '记录已保留。此操作不会取消远端任务，也不会再次提交。',
          'history',
        ]
      case 'unconfirmed':
        return ['请核对', '尚未确认提交结果', '正在核对本机记录，请勿重复提交。']
      case 'blocked':
        return ['未提交', '本次没有提交', run.error || '请检查画布并重试。', 'context']
      case 'failed':
        return failure(run)
      case 'completed':
        return ['已完成', '生成成功', '视频已保存到本机，可在成片卡切换版本。', 'play']
      default:
        return ['待核对', '暂时无法确认任务状态', '请先查看生成记录，避免重复提交。']
    }
  }
  const [label, title, hint, action = 'history'] = info()
  const tone =
    run.status === 'completed'
      ? 'ok'
      : ['blocked', 'failed'].includes(run.status)
        ? 'bad'
        : running && run.status !== 'retrying'
          ? 'live'
          : 'warn'
  return { label, title, hint, tone, action, running, progress }
}

/** @param {number} ms */
export function elapsedTime(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const pair = (/** @type {number} */ n) => String(n).padStart(2, '0')
  return (
    (seconds >= 3600 ? pair(Math.floor(seconds / 3600)) + ':' : '') +
    pair(Math.floor(seconds / 60) % 60) +
    ':' +
    pair(seconds % 60)
  )
}
