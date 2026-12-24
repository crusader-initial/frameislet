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
  团队排队中: 'Team queue',
  等待团队生成名额: 'Waiting for a team slot',
  '还未发送给模型，排到后会自动提交。':
    'Waiting for a slot. The job will be sent to the model automatically.',
  团队队列已暂停: 'Team queue paused',
  '恢复队列后再等待生成名额。': 'Resume the queue to wait for a slot.',
  已停止排队: 'Removed from the queue',
  '本次未向模型发送生成请求。': 'No request was sent to the model.',
  '团队模式仅能恢复本账号已关联的远端任务。': 'You can only resume remote jobs linked to this account.',
  账号或密码错误: 'Incorrect username or password.',
  账号已存在: 'Username taken.',
  '账号须为 2 到 48 个字符，使用文字、数字和 ._-，含至少一个文字或数字':
    'Use 2–48 letters, numbers and ._- with at least one letter or number.',
  '密码须为 12 到 128 个字符，至少包含字母、数字和符号中的两类':
    'Use 12–128 characters including at least two of letters, numbers and symbols.',
  '登录尝试过多，请在 5 分钟后重试': 'Too many attempts. Try again in five minutes.',
  请先登录团队账号: 'Sign in to your team workspace.',
  需要团队管理员权限: 'Team administrator privileges required.',
  '登录账号已切换，请刷新页面': 'Account changed. Reload the page.',
  '账号服务繁忙，请稍后重试': 'Account service busy. Try again in a moment.',
  新密码应与原密码不同: 'Choose a password different from your current password.',
  '账号已变化，请重新登录': 'Account changed. Sign in again.',
  '账号已变化，请刷新后重试': 'Account changed. Reload and try again.',
  请选择有效的成员和共享权限: 'Select an active member and a valid permission.',
  只能共享自己的项目: 'You can only share canvases you own.',
  '共享已失效，请返回我的画布': 'Access expired. Return to your canvases.',
  这张画布仅可查看: 'This canvas is view-only.',
  此授权仅限指定的画布: 'This invitation only grants access to the selected canvas.',
  已结束跟踪: 'Tracking ended',
  已结束本机跟踪: 'Local tracking ended',
  '记录已保留。此操作不会取消远端任务，也不会再次提交。':
    'History kept. No remote job was cancelled or resubmitted.',
  '仅可在核对后结束没有远端 ID 的待核对任务':
    'Only unconfirmed jobs with no remote ID can be closed after review.',
  请求体过大: 'Request too large',
  '请减少或压缩参考素材，再检查网关上传大小限制。':
    'Compress or remove references and check the gateway upload limit.',
  模型服务触发限流: 'Rate limit reached',
  '请等待限流解除后手动重试。': 'Wait for the service rate limit to reset before retrying manually.',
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
  'FrameIslet JSON 仅支持 1 到 4 张 PNG、JPEG 或 WebP 图片':
    'FrameIslet JSON accepts 1–4 PNG, JPEG or WebP images.',
  'FrameIslet JSON 参考图总大小不能超过 16 MiB': 'FrameIslet JSON accepts up to 16 MiB of images in total.',
  未识别的视频协议: 'Unknown video protocol.',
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
  下载待恢复: 'Download paused',
  '生成完成 · 成片未保存': 'Rendered · Download failed',
  '模型已完成生成。请重新下载成片，仅获取原任务的视频，不会再次占用推理资源。':
    'The video is ready on the model service. Retry the download without starting a new render.',
  '成片尚未保存，请先重新下载': 'Retry downloading the finished video first.',
  '请先核对上次任务，避免重复生成': 'Check the previous job before rendering again.',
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
  '上游依赖已变化，请恢复原引用或重新建队':
    'Upstream dependencies changed. Restore the references or build a new queue.',
  上游镜头已跳过: 'Upstream shot skipped.',
  '仅接受 data[0].b64_json 中的一张 PNG 或 JPEG。不会访问返回的图片链接。':
    'The service must return one PNG or JPEG in data[0].b64_json. Image URLs are ignored.',
  '任务可能已提交，请先到生成记录核对并恢复查询':
    'This job may already be submitted. Check History and resume tracking.',
  任务当前无法恢复: 'This job cannot be resumed right now.',
  '参考素材发生变化，请再次确认': 'References changed. Check them again.',
  '另一个任务正在运行，请稍后再生成': 'Another job is running. Wait for it to finish.',
  '只允许站内路径，例如 /video/jobs': 'Use a path on the configured service, such as /video/jobs.',
  '只支持 h3 或 frameislet-json 请求格式': 'Choose h3 or frameislet-json.',
  '启动配置不能移除，请使用恢复默认': 'Use Restore defaults for the startup profile.',
  启动默认: 'Startup defaults',
  '图像任务 ID 已使用，输入有变化': 'This image job ID is already in use with different inputs.',
  '图像任务中断，无法确认服务是否已生成。请先检查服务记录，避免重复提交。':
    'Image request interrupted. Check the service before sending another request.',
  '图像响应过大，请调低尺寸后重试': 'Image response too large. Try a smaller size.',
  '图像数据无效或大于 16 MiB': 'Invalid image data or file larger than 16 MiB.',
  '图像服务未返回有效 JSON': 'The image service did not return valid JSON.',
  图像服务返回空响应: 'Empty image response.',
  '图像生成中，请在完成后更改图像连接': 'Wait for image generation to finish before changing connections.',
  '图像编码无效或大于 16 MiB': 'Invalid image encoding or file larger than 16 MiB.',
  '图像连接已变化，请确认新的接收方。提示词未发送。':
    'Image connection changed. Confirm the new destination. No prompt sent.',
  '图像连接已变化，请重新读取后再保存': 'Image connection changed. Reload it before saving.',
  图像连接选项无效: 'Invalid image connection settings.',
  '图像配置文件无法读取，图像生成已停用。请检查 .image-settings.json，保存将覆盖原配置。':
    'Could not read .image-settings.json. Image generation is off. Saving will replace the file.',
  '图片内容无效，仅支持 PNG 或 JPEG': 'Only valid PNG or JPEG images are supported.',
  '图片宽高必须在 1 到 4096 像素内': 'Image width and height must each be 1–4096 pixels.',
  '图片文件已移除，请检查本地素材库': 'Image file removed. Check the local library.',
  '图片无法解码，请检查图像服务': 'Could not decode the image. Check your image service.',
  '图片未能保存，请检查本机素材目录或 FFmpeg': 'Could not save the image. Check the media folder or FFmpeg.',
  '已停止后续任务，正在等待当前镜头完成': 'Remaining jobs stopped. Waiting for the current shot to finish.',
  已启用的模型连接不存在: 'Active connection missing.',
  已有任务或队列运行中: 'A job or queue is already running.',
  '已有图片生成中，请等待当前任务完成': 'Wait for the current image request to finish.',
  '已有连接使用该适配器，请先切换这些连接的协议':
    'A saved connection uses this adapter. Change its protocol before removing the adapter.',
  '已有队列，请先结束当前队列': 'Finish the current queue first.',
  '并发数应为 1 到 3，且不能超过候选数': 'Choose 1–3 concurrent jobs, up to the number of candidates.',
  '找不到图像任务，请核对本机记录': 'Image job not found. Check local history.',
  '无效的图像任务 ID': 'Invalid image job ID.',
  '无效的运行 ID': 'Invalid run ID.',
  无效的适配器操作: 'Unknown adapter action.',
  无效的队列操作: 'Invalid queue action.',
  '无法读取本地模型配置，请检查 .h3-settings.json': 'Could not read .h3-settings.json.',
  '无法连接模型，请检查服务地址、网络和重定向设置':
    'Could not connect to the model. Check the URL, network and redirect settings.',
  '最多安装 32 个本地视频适配器': 'You can install up to 32 local video adapters.',
  '有镜头已移除，请重新选择': 'A shot was removed. Select your shots again.',
  '服务在提交时中断，请核对远端任务 ID 后恢复。':
    'Submission interrupted. Verify the remote job ID before resuming.',
  服务地址中不能包含账号或密钥: 'Keep credentials out of the service URL.',
  服务地址无效: 'Invalid service URL.',
  '服务声明的模型能力无效或与协议冲突，请核对 /v1/models':
    'The advertised limits are invalid or incompatible with this protocol. Check /v1/models.',
  '服务没有返回有效的任务 ID': 'The service did not return a valid job ID.',
  未知的适配器类型: 'Unknown adapter format.',
  '本地连接 ID 无效': 'Invalid connection ID.',
  本地连接列表无效: 'Invalid connection list.',
  本机配置: 'Local settings',
  模型列表格式不正确: 'Invalid model list.',
  '模型名最多 256 个字符，不能包含控制字符':
    'Model IDs allow up to 256 characters and no control characters.',
  '模型服务已变化，请停止剩余队列并检查连接':
    'Model service changed. Stop the remaining jobs and check your connection.',
  '模型服务已变更，请停止剩余队列并检查连接':
    'Model service changed. Stop the remaining jobs and check your connection.',
  '模型未返回 JSON': 'The model did not return JSON.',
  '模型未返回有效的 MP4': 'The model did not return a valid MP4.',
  模型能力设置互相冲突: 'Incompatible model limits.',
  '模型连接已变化，未发送素材。请到模型连接核对接收方后再试。':
    'Model connection changed. No media sent. Verify the destination before retrying.',
  '模型连接已变化，请重新确认': 'Model connection changed. Confirm it again.',
  模型连接超时: 'Model connection timed out.',
  '步数须为至少 2 的整数': 'Use an integer of 2 or more for steps.',
  没有找到适配器: 'Adapter not found.',
  '生成中断，请检查记录': 'Render interrupted. Check History.',
  '生成或结果节点已移除，请恢复或重新建队': 'Render or output card removed. Restore it or rebuild the queue.',
  '画布已变化，请保存后再试': 'Canvas changed. Save it before retrying.',
  '画布已变化，请重新确认队列': 'Canvas changed. Check the queue again.',
  画幅无效: 'Invalid aspect ratio.',
  种子策略无效: 'Invalid seed strategy.',
  '缺少本批次的上游成片，请检查生成记录': 'Upstream video missing from this batch. Check History.',
  工程包的试片分组或坐标无效: 'Invalid trial group or matrix coordinates in the project archive.',
  试片只支持单个镜头: 'Select one shot for a trial batch.',
  '请填写 1 到 6 个不同的非负整数种子': 'Enter 1–6 distinct nonnegative integer seeds.',
  '请填写 1 到 4 条不同的完整提示词，每条最多 20000 个字符':
    'Use 1–4 distinct, nonempty prompts of up to 20,000 characters each.',
  首条提示词必须与当前镜头一致: 'The first prompt must match the shot.',
  '请选择 1 到 4 张不同且可用的参考图': 'Choose 1–4 distinct, available reference images.',
  '参考图槽位或原图已变化，请重新预检': 'The reference slot or original image changed. Run preflight again.',
  '试片需要 2 到 24 个组合，请调整提示词、图片或种子数量':
    'Adjust prompts, images or seeds for a total of 2–24 combinations.',
  '试片需要单个镜头和 2 到 6 个不同的非负整数种子':
    'Select one shot and 2–6 distinct nonnegative integer seeds.',
  '请仅填写密钥本身，不含 Bearer 前缀、空格或换行':
    'Enter just the key, without Bearer, spaces or line breaks.',
  请先在模型连接中启用图像服务: 'Enable the image service in Connections first.',
  请先处理依赖该适配器的生成任务: 'Resolve jobs that need this adapter first.',
  请先处理失败的镜头: 'Resolve the failed shot first.',
  请先核对图像连接: 'Confirm the image connection first.',
  请先选择镜头: 'Select a shot first.',
  '请填写 1 到 40 个字符的连接名称': 'Use 1–40 characters for the connection name.',
  '请填写 HTTP(S) 服务根地址，不含查询参数或片段': 'Enter the HTTP(S) base URL without a query or fragment.',
  '请填写不超过 4000 字的图像提示词': 'Enter an image prompt of up to 4,000 characters.',
  '请填写有效的任务 ID': 'Enter a valid job ID.',
  '请填写有效的图像模型 ID，最多 256 个字符': 'Enter an image model ID of up to 256 characters.',
  请填写有效的非负整数种子: 'Enter a nonnegative integer seed.',
  '请安装 FFmpeg 或配置 FFMPEG 路径': 'Install FFmpeg or set the FFMPEG path.',
  '请检查图像密钥和服务地址。密钥不应包含 Bearer 前缀、空格或换行。':
    'Check the image API key and URL. Omit Bearer, spaces and line breaks from the key.',
  请输入模型配置: 'Enter model settings.',
  '请选择保留、替换或清除密钥': 'Choose whether to keep, replace or remove the key.',
  请选择待生成的镜头: 'Select shots to render.',
  请选择支持的图片尺寸: 'Select a supported image size.',
  请选择生成节点: 'Select a render card.',
  '轮询间隔应为 1 到 60 的整数秒': 'Use a whole polling interval from 1 to 60 seconds.',
  '运行记录缺失，请先核对模型服务中的任务，避免重复提交':
    'Local job missing. Check the model service before submitting again.',
  '连接列表已更新，请重新打开后再操作': 'Connections changed. Reopen settings before retrying.',
  '连接列表已更新，请重新打开模型连接后再操作': 'Connections changed. Reopen settings before retrying.',
  '连接名称已存在，请换个名称': 'That connection name is already in use.',
  '连接已移除，请重新打开模型连接': 'Connection removed. Reopen settings.',
  '适配器 ID 应为 local- 开头的小写英文、数字或短横线':
    'Use local- followed by lowercase letters, digits or hyphens.',
  '适配器名称或 ID 已被使用': 'This adapter name or ID is already in use.',
  适配器名称无效: 'Invalid adapter name.',
  适配器字段名无效或重复: 'Invalid or duplicate adapter field.',
  配置含未知字段或格式错误: 'Unknown field or invalid adapter format.',
  '镜头 ID 无效或重复': 'Invalid or duplicate shot ID.',
  镜头之间存在循环引用: 'Circular shot references.',
  镜头状态已变化: 'Shot status changed.',
  '队列 ID 已使用，请重新确认': 'Queue ID already used. Review the queue again.',
  队列中存在重复镜头: 'The queue includes duplicate shots.',
  队列只能包含现有生成节点: 'Only existing render cards can be queued.',
  队列已更新或结束: 'Queue changed or finished.',
  '缩短视频时长或减少参考素材，等显存空闲后再试。':
    'Try a shorter video or fewer references when GPU memory is available.',
  '请核对任务 ID 和服务地址，确认原任务状态后再试。':
    'Check the job ID, service URL and original job status before retrying.',
  '模型报告任务失败。查看错误详情，调整设置后再试。':
    'The model reported a failure. Review the error and adjust the settings.',
  '检查模型连接中的 API 密钥和访问权限。': 'Check the API key and access permissions in Connections.',
  '请检查参考文件、时长和画幅，再提交一次。':
    'Review the reference files, duration and aspect ratio before retrying.',
  '尚未发出生成请求。请测试模型连接，恢复后再试。':
    'No render request sent. Test the connection before retrying.',
  '请检查服务地址和网络，测试连接后再试。': 'Check the URL and network, then test the connection.',
  '请查看错误详情，检查模型连接和生成参数。': 'Review the error details, connection and render settings.',
  '任务执行中，请等任务结束后再更改模型配置':
    'Wait for the current job to finish before changing the model settings.',
  缺少结果节点: 'Output card missing.',
  '参考素材或参数已变化，请重新确认': 'References or settings changed. Review them again.',
  请选择本机视频: 'Choose a local video.',
  取帧位置无效: 'Invalid frame position.',
  无法读取视频时间码: 'Could not read video timecodes.',
  '当前帧不可用，请换一个位置': 'Frame unavailable. Choose another position.',
  '请安装 FFmpeg 和 ffprobe': 'Install FFmpeg and ffprobe.',
  '取帧失败，请检查视频文件、编码或 FFmpeg 配置':
    'Frame capture failed. Check the video, codec and FFmpeg settings.',
  文件过大: 'File too large.',
  'JSON 格式错误': 'Invalid JSON.',
  本镜头: 'This shot',
  画布成片: 'Canvas renders',
  画布视频: 'Canvas videos',
  本机视频素材: 'Local videos',
  项目资产: 'Project assets',
  画布: 'Canvas',
  生成记录: 'History',
  快照: 'Snapshot',
  模板: 'Template',
  队列: 'Queue',
  当前模型不支持图片参考: 'This model does not support image references.',
  当前模型不支持视频参考: 'This model does not support video references.',
  当前模型不支持音频参考: 'This model does not support audio references.',
}

// Only translate known system messages. Keep prompts, filenames and server
// diagnostics untouched, even when they contain words that match UI labels.
const patterns: [RegExp, string][] = [
  [/^等待团队生成名额 · 第 (\d+) 位$/, 'Team queue · #$1'],
  [/^服务建议等待 (\d+) 秒后手动重试。$/, 'The service recommends waiting $1 s before retrying manually.'],
  [/^生成中 (\d+%)$/, 'Rendering $1'],
  [/^当前模型支持画幅 ([\d:、]+)$/, 'Supported aspect ratios · $1'],
  [/^当前模型支持时长 ([\d、]+) 秒$/, 'Supported durations · $1 s'],
  [/^当前模型至少需要 (\d+) 步$/, 'Minimum steps · $1'],
  [/^当前模型最多支持 (\d+) 步$/, 'Maximum steps · $1'],
  [/^当前模型提示词最多 (\d+) 字$/, 'Prompt limit · $1 characters'],
  [/^当前模型最多支持 (\d+) 份参考素材$/, 'Maximum references · $1'],
  [/^当前模型最多支持 (\d+) 张图片$/, 'Maximum image references · $1'],
  [/^当前模型最多支持 (\d+) 段视频$/, 'Maximum video references · $1'],
  [/^当前模型最多支持 (\d+) 段音频$/, 'Maximum audio references · $1'],
  [/^((?:图|视频|音频)\d+) 尚无可用素材$/, '$1 has no media yet.'],
  [/^((?:图|视频|音频)\d+) 超过大小限制，请先压缩$/, '$1 is too large. Compress it before retrying.'],
  [/^((?:图|视频|音频)\d+) 需要 2 到 15 秒$/, '$1 must be 2–15 s long.'],
  [/^([a-zA-Z]+) 超出当前协议支持的选项$/, 'Unsupported protocol options for $1.'],
  [/^([a-zA-Z]+) 超出有效范围$/, '$1 is out of range.'],
  [
    /^图像服务返回 HTTP (\d+)，请核对服务地址、模型、密钥及尺寸$/,
    'Image service returned HTTP $1. Check the URL, model, credentials and size.',
  ],
  [
    /^此连接仍有 (\d+) 个任务待核对或下载。请先在生成记录中恢复，或保留连接并清除密钥。$/,
    'Pending jobs · $1. Resume in History or keep this connection and clear its key.',
  ],
  [/^请先切回原模型连接 (.*)$/, 'Switch back to the original model connection $1 first.'],
  [/^模型服务已变更，请切回 (.*) 再恢复任务$/, 'Switch back to $1 before resuming.'],
  [/^未知任务状态 (.*)$/, 'Unknown job status · $1'],
  [/^服务错误 (\d+)$/, 'Service error $1'],
]
function translate(value: string) {
  if (Object.hasOwn(en, value)) return en[value]
  for (const [pattern, result] of patterns) {
    if (pattern.test(value)) {
      const translated = value.replace(pattern, result)
      return value.startsWith('当前模型') ? translated.replaceAll('、', ', ') : translated
    }
  }
}
export function statusLabel(value = '') {
  if (language !== 'en' || !value) return value
  const exact = translate(value)
  if (exact) return exact
  const unknown = '。提交结果未知，请先核对远端任务，勿重复生成。'
  if (value.endsWith(unknown)) {
    const detail = value.slice(0, -unknown.length)
    return (translate(detail) || detail) + ' · Submission unconfirmed. Check the remote job before retrying.'
  }
  // Queue errors may be prefixed with the author's shot title.
  const at = value.lastIndexOf(' · ')
  if (at >= 0) {
    const message = translate(value.slice(at + 3))
    if (message) return value.slice(0, at + 3) + message
  }
  return value
}

export const changeLabels = (changes: string[] = []) => changes.map(statusLabel).join(t('、', ', '))

export const shotUnit = (count: number, zh = '镜') => t(zh, count === 1 ? 'shot' : 'shots')
