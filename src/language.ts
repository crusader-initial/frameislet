// The UI language is a local preference. Prompt text, assets and wire labels
// stay exactly as stored, including the numbered tokens sent to the model.
export const languageKey = 'frameislet-language'

export const language = (() => {
  try {
    return localStorage.getItem(languageKey) === 'en' ? 'en' : 'zh'
  } catch {
    return 'zh'
  }
})()

if (typeof document !== 'undefined') document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN'

export const t = (zh: string, en: string) => (language === 'en' ? en : zh)

export const takeLabel = (label?: string) => (label === 'V0 原版' ? t(label, 'V0 Original') : label)

// Shared state strings are also used by the server. Localize only their
// presentation and leave the state values used by comparisons untouched.
const en: Record<string, string> = {
  提示词: 'Prompt',
  参考素材: 'References',
  画幅: 'Aspect ratio',
  时长: 'Duration',
  步数: 'Steps',
  种子: 'Seed',
  请填写提示词或连接文本节点: 'Write a prompt or connect a text node.',
  '提示词有已断开的引用，请替换「【缺少…】」标记':
    'Replace missing references marked 【缺少…】 in the prompt.',
  请检查画幅比例: 'Check the aspect ratio.',
  '时长应为 4 到 15 秒的整数': 'Use a whole number from 4 to 15 seconds.',
  '推理步数至少为 2，且须为整数': 'Use at least two whole steps.',
  种子应为非负安全整数: 'Use a safe nonnegative integer for the seed.',
  '请连接 1 到 12 份参考素材': 'Connect 1–12 reference files.',
  音频需要搭配图片或视频: 'Add an image or video with audio references.',
  '最多 9 张图、3 段视频和 3 段音频': 'Use up to 9 images, 3 videos and 3 audio clips.',
  '视频、音频各自的总时长不能超过 15 秒': 'Use up to 15 seconds each of video and audio.',
  队列中: 'Queued',
  '队列暂停，请核对该镜头': 'Queue paused. Review this shot.',
  '找不到所选成片，请核对生成记录': 'Take missing. Check render history.',
  已保存: 'Saved',
  保存失败: 'Save failed',
  保存中: 'Saving',
  提交中: 'Sending',
  排队中: 'Queued',
  生成中: 'Rendering',
  保存成片: 'Downloading',
  正在重连: 'Reconnecting',
  查询暂停: 'Checks paused',
  请核对: 'Check job',
  待核对: 'Check job',
  未提交: 'Not sent',
  已完成: 'Complete',
  生成失败: 'Render failed',
  查询失败: 'Check failed',
  未能提交: 'Not sent',
  提交失败: 'Send failed',
  连接中断: 'Offline',
  暂时查不到进度: 'Progress unavailable',
  正在保存画布: 'Saving canvas',
  正在提交请求: 'Submitting request',
  正在提交给模型: 'Sending to model',
  '模型已接收 · 排队中': 'Accepted · Queued',
  '模型已接收 · 生成中': 'Accepted · Rendering',
  '生成完成 · 正在保存': 'Rendered · Saving',
  进度查询中断: 'Reconnecting to model',
  进度查询已暂停: 'Progress checks paused',
  模型是否接收尚未确认: 'Awaiting confirmation',
  尚未确认提交结果: 'Checking submission',
  本次没有提交: 'Request not sent',
  生成成功: 'Render complete',
  暂时无法确认任务状态: 'Unknown job status',
  模型服务显存不足: 'GPU out of memory',
  模型服务找不到原任务: 'Job not found',
  本次生成失败: 'Render failed',
  模型服务拒绝了请求: 'Access denied',
  模型未接受这组参数: 'Invalid settings',
  连接模型服务超时: 'Connection timed out',
  未能连接模型服务: 'Connection failed',
  请求未能提交: 'Could not send request',
  '正在重连本机画布。任务可能仍在运行，请勿重复提交。':
    'Reconnecting. The job may still be running. Avoid submitting twice.',
  '保存完成后会自动提交，请勿重复点击。': 'The request will be sent once the canvas is saved.',
  '等待本机画布确认，暂时不要关闭页面。': 'Keep the page open while the local server confirms.',
  '本机已收到请求，正在等待模型确认。': 'Saved locally. Waiting for the model to accept the job.',
  '已获得任务 ID，排到后会自动开始生成。': 'Job ID received. Rendering starts automatically.',
  '模型暂未提供进度，画布会自动查询。': 'Waiting for progress updates from the model.',
  '可以继续编辑，完成后会自动保存成片。': 'Keep editing. The video will be saved automatically.',
  '正在下载视频并写入本机，保存后即可播放。': 'Downloading your video for local playback.',
  '正在自动重连模型服务，只查询原任务，不会重新生成。':
    'Reconnecting to check the original job. No new request will be sent.',
  '任务可能仍在运行。恢复查询可继续跟踪原任务，不会再次生成。':
    'Resume tracking to check the original job without rendering again.',
  '请用已有任务 ID 恢复查询，避免重复生成。':
    'Resume tracking with the existing job ID to avoid duplicate renders.',
  '请先在模型服务核对任务，找到任务 ID 后可恢复查询。':
    'Find the job ID on the model service before resuming tracking.',
  '正在核对本机记录，请勿重复提交。': 'Checking local history. Avoid submitting twice.',
  '请检查画布并重试。': 'Check the canvas and retry.',
  '视频已保存到本机，可在成片卡切换版本。': 'Video saved locally. Switch versions on the output card.',
  '请先查看生成记录，避免重复提交。': 'Check history before submitting again.',
}

export function statusLabel(value = '') {
  if (language !== 'en') return value
  if (Object.hasOwn(en, value)) return en[value]
  const progress = value.match(/^生成中 (\d+%)$/)
  return progress ? 'Rendering ' + progress[1] : value
}

export const changeLabels = (changes: string[] = []) => changes.map(statusLabel).join(t('、', ', '))

export const shotUnit = (count: number, zh = '镜') => t(zh, count === 1 ? 'shot' : 'shots')
