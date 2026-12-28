# 视频与图像服务接入

[English quick start](#english-quick-start)

视频保留 H3 · Ref2VA 默认连接。FrameIslet JSON 是本项目定义的示例协议，需要配套网关。图像由独立的 Images JSON 连接提供，默认停用。启用或停用图像不会切换视频连接，也不会中断已有视频任务。

## 单卡模式和能力配置

在视频卡上选择接收方、模式和素材用途。默认自动匹配当前参考组合。空提示词可先选模型，生成前仍需补齐。可用模式取决于当前适配器和已配置的能力。

| 连接 | 支持的模式和用途 |
| --- | --- |
| 自部署 H3、FrameIslet JSON | 全参考。JSON 仅支持图片 |
| 自部署 LTX MSR | 多主体参考、多人对白。可绑定主体、声音、背景 |
| 火山方舟 Seedance、百炼 HappyWan | 文生、首帧、首尾帧、全参考。百炼另支持编辑和延长。单图自动作首帧，可手选全参考 |
| 小云雀积分 | 文生、全参考。单图默认作参考图 |
| 硅基 H3、LTX Fast I2V | 单图首帧、双图首尾帧。硅基 H3 还可纯文本 |
| LTX Fast A2V、WaveSpeed | 音频驱动。双人预设可分配左右对白 |
| 海螺 2.3 | 一张首帧 |

方舟与百炼的首尾帧、MSR 的主体和声音、WaveSpeed 的左右对白使用协议原生输入位置。通用参考模型没有独立的角色绑定参数时，帧屿将角色、场景、风格和声音关系按素材编号写入发送的提示词，原文保留。模型实际遵循程度取决于服务。编辑和延长需要绑定或上传原始视频，编辑沿用原片时长。服务可另有权限、审核、计费和上传限制。

在「模型连接 → 视频平台」打开自部署服务或自定义网关，展开「模型能力」。可分别收紧图片、视频、音频与合计数量，选择时长和画幅，按协议限制模式、步数、分辨率和提示词字数。留空使用协议默认值。H3 和自定义网关还可通过 `/v1/models` 声明更严格的上限。帧屿取交集，配置冲突会阻止提交。恢复协议默认值后需保存连接。自定义能力不会改变线上的请求格式，其他接口仍需匹配的适配器。

## 自部署 LTX-2.5 · MSR V2

打开「模型连接 → 视频平台」，从自部署入口选择 LTX-2.5 · MSR V2。使用 [ComfyUI](https://github.com/Comfy-Org/ComfyUI/tree/v0.50.0) 和 [Licon MSR 插件](https://github.com/liconstudio/ComfyUI-LTX2.5-MSR/tree/03061c18f8a79d26f3c63931dd8e28f5e5d872a6)。服务器需要 LTX-2.5 22B Distilled BF16、Gemma 4 12B 投影文本编码器、音视频 VAE、两倍空间放大器及 Licon MSR V2 LoRA。精确文件名见 [工作流](../shared/ltxWorkflow.mjs)。

- 在个人版服务器上运行 SSH 端口转发时可填写 `http://127.0.0.1:18188`，直连 ComfyUI 时按实际监听端口填写。根地址不要附加 `/prompt`。团队版和 Docker 需要填后端进程可达的地址。管理员可配置网关的 Bearer 密钥，按需开放给成员。
- 连接检查会请求 `GET /system_stats` 和 `GET /object_info`，核对 CUDA、节点和权重文件名。它不会上传素材或运行推理。提交时使用 `POST /upload/image` 上传图像和声音，`POST /prompt` 提交工作流，再从 `GET /history/{id}`、`GET /queue` 和 `GET /view` 跟踪并取回 MP4。限制访问来源，跨不可信网络请使用 HTTPS 或加密隧道。仅向信任的用户开放模型。
- 至少连接一张主体图，前四张可作主体。连接 2–4 张图时可设末图作背景，第 5 张图固定作为背景。可选 WAV 或 MP3，按连线顺序配给前两张主体图，每路使用前 5 秒。提示词里写动作和对白。模型不接收参考视频，切换已有镜头时先检查上下文。
- 480p 使用 8 步，960p 在同一阶段后增加 3 步放大精修，支持 4–15 秒、24 fps。竖屏尺寸分别为 480×832 和 960×1664。画布提交缩放到模型适用尺寸的工作流，参考文件原样上传。已生成的版本会保留。服务端可能保留输入、输出和提示词元数据，导出前请核对隐私要求。
- 若收到提交超时，请先按已有任务编号恢复跟踪。不要重复提交。服务重启、队列或历史被清理之后可能无法找回原结果。

## 个人视频账号

1. 点顶栏或视频卡的模型名 → **接入平台**。已有云平台时入口显示 **管理平台**。个人版用户和团队管理员也可打开「模型连接 → 视频平台」。
2. 选择平台，填写密钥本身，省略 `Bearer`。按提示填写空间或地域。可先点「预览模型」核对，再点「接入并同步模型」。同一账号下的型号和模式一起同步，无需逐个创建连接。预览和同步不会提交生成。
3. 返回模型列表，按平台找到账号，在视频卡上选择兼容的型号。相同型号可能经多个平台结算，例如小云雀积分和即梦 · 火山方舟都有 Seedance。提交前请核对平台、账号及计费空间。

| 提供方与来源 | 同步范围 | 使用说明 |
| --- | --- | --- |
| [小云雀积分](https://github.com/Pippit-dev/cli/blob/main/skills/xyq-nest-skill/commands/model.md) | 实时查询 Seedance 2.0、Fast、Mini、Mini Lite 和 2.5 | [获取 Access Key](https://www.xiaoyunque.com/cli)，选个人或已加入的团队空间，核对余额 |
| [阿里云百炼](https://help.aliyun.com/zh/model-studio/list-models) | 实时查询 HappyWan、Prime、Prime US | 填业务空间 ID、地域及对应 Key。Prime US 仅限弗吉尼亚 |
| [即梦 · 火山方舟](https://docs.volcengine.com/docs/ark/models-api?lang=zh) | 实时查询 Seedance 2.0 标准、Fast 和 Mini | 使用方舟 API Key，费用按方舟结算。即梦会员额度不适用 |
| [硅基流动](https://docs.siliconflow.cn/docs/api/models-get) | 实时查询托管的 MiniMax H3 | 使用中国站的 API Key |
| [WaveSpeed](https://wavespeed.ai/docs/list-models) | 实时查询 InfiniteTalk Fast 与 LongCat Avatar 1.6 | 每种模型分别列出单人、双人模式 |
| [MiniMax 海螺](https://platform.minimax.cn/docs/api-reference/video-generation-i2v) | 内置 Hailuo 2.3 标准和 Fast | 中国站开放平台的 API Key，当前适配首帧图生视频 |
| [LTX 云服务](https://docs.ltx.io/authentication) | 内置 LTX-2.5 Fast | 同一模型分音频驱动和图生视频两种模式。自部署 MSR V2 另配 ComfyUI |

实时查询只保留[画布已适配的型号和模式](../shared/videoAccounts.mjs)。平台可能列出公共目录，实际调用还取决于账号、地域、权限、余额和素材审核。查询失败时请检查密钥与网络，排除问题后点「同步模型」。内置目录仅校验配置格式，未向平台验证密钥或权限。

### 修改账号与保留镜头绑定

- 个人账号只在自己的工作区可用。两个空间需要同时使用时，点「添加账号」分别接入，取容易辨认的名称。[团队共用账号](TEAM.md#开放视频模型)由管理员管理。
- 点「编辑账号」可改名或更换密钥。只改名时无需访问云平台。更换密钥会更新该账号下的模型。切换小云雀扣费空间或百炼业务空间、地域，需要重填密钥并确认。更换平台请单独接入。
- 修改前先处理未完成和待恢复的任务。更换小云雀密钥或扣费空间前，请先同步旧账单。新计费配置无法查询原任务的扣费明细。
- 同步后仍可用的型号会保留原编号，已绑定的镜头沿用该账号的新配置。暂不可用的型号会从候选中隐藏。移除账号会移除该账号的所有候选模型，保留已有成片。受影响的镜头需重新选择模型。

## 云端视频模型

启动连接与已有单模型连接仍可编辑。个人版用户或团队管理员可对符合条件的官方平台命名连接选择 **升级为平台账号**。先核对模型清单和共享范围，再保存。原型号保留连接编号，其他旧连接保持独立，即使共用密钥也不会自动合并。启动连接、自部署和自定义网关继续按独立连接管理。旧连接的「检查配置」通常只检查地址、型号和密钥格式。

| 内置预设和接口文档 | 本版接入的模式 | 参数 |
| --- | --- | --- |
| [阿里云百炼 HappyWan](https://help.aliyun.com/zh/model-studio/happywan-video-generation-api-reference) | 标准、Prime、Prime US。纯文本、单图首帧或多素材参考 | 4–15 秒，480p、720p、1080p，SDR，不发送种子 |
| [火山方舟 Seedance 2.0](https://docs.volcengine.com/docs/ark/seedance-2-0?lang=zh) · [创建任务](https://docs.volcengine.com/docs/ark/create-video-generation-task-api?lang=zh) | 标准、Fast、Mini。纯文本、单图首帧或多素材参考 | 4–15 秒，480p、720p，标准版另支持 1080p。图片或视频宽高各 300–6000 像素，宽高比 2:5 至 5:2。请勿提交含真人人脸的素材 |
| [MiniMax 海螺 2.3](https://platform.minimax.cn/docs/api-reference/video-generation-i2v) · [任务状态](https://platform.minimax.cn/docs/api-reference/video-generation-query) · [文件下载](https://platform.minimax.cn/docs/api-reference/file-management-retrieve) | 标准、Fast。一张首帧，短边大于 300 像素，宽高比 2:5 至 5:2 | 6 或 10 秒，768P。画幅跟随首帧，试片可变更图片或提示词，不发送种子 |
| [硅基流动视频](https://docs.siliconflow.cn/docs/userguide/capabilities/video) · [提交](https://api-docs.siliconflow.cn/docs/api/video-submit-post) · [查询](https://api-docs.siliconflow.cn/docs/api/video-status-post) | 托管的 `MiniMaxAI/MiniMax-H3`。纯文本，或按连线顺序传入首帧及可选尾帧 | 5–15 秒，768p。本地图片用 Data URL 提交，平台对这一输入形式的支持待真机核验。若拒绝图片，可先用纯文本或自部署 H3 |
| [InfiniteTalk Fast](https://wavespeed.ai/docs/docs-api/wavespeed-ai/infinitetalk-fast) · [Multi](https://wavespeed.ai/docs/docs-api/wavespeed-ai/infinitetalk-fast/multi) | 单人图和一段对白，或双人合照和两段对白 | 画幅跟随首图，时长跟随对白。预估每秒 US$0.015 |
| [LongCat Avatar 1.6](https://wavespeed.ai/docs/docs-api/wavespeed-ai/longcat-avatar-1.6) · [Multi](https://wavespeed.ai/docs/docs-api/wavespeed-ai/longcat-avatar-1.6/multi) | 单人图和一段对白，或双人合照和两段对白 | 480p，画幅跟随首图，时长跟随对白。预估每秒 US$0.04 |
| [LTX-2.5 Fast A2V](https://docs.ltx.io/api-documentation/api-reference/async-video-generation/submit-audio-to-video/) · [I2V](https://docs.ltx.io/api-documentation/api-reference/async-video-generation/submit-image-to-video/) | 首帧，可再加尾帧。A2V 使用一段原声驱动，I2V 按提示生成声音 | 720p，24 fps，16:9、9:16 或 1:1。I2V 可选 6、8、10、12、14 秒。[参考价](https://docs.ltx.io/pricing)每秒 US$0.09 |

### HappyWan 与 Seedance 混合参考

1. 在视频平台中选择阿里云百炼或即梦 · 火山方舟。使用 [百炼控制台](https://bailian.console.aliyun.com/) 的业务空间 ID 和同地域密钥，或填写 [火山方舟](https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey) 的密钥。百炼自动生成 `https://{WorkspaceId}.{region}.maas.aliyuncs.com`，不要粘贴整个域名。更换地域或业务空间需要重新填写密钥。仅弗吉尼亚可选择 `happywan-prime-us`。请按控制台实际授权选择模型。
2. 保存后回到顶栏选模型。可不接素材，或把图像、视频、音频连到生成卡。两种协议在画布中最多使用 12 份参考，其中最多 9 张图、3 段视频和 3 段音频。视频用 MP4 或 MOV，单段最多 15 MiB，音频用 WAV 或 MP3，单段最多 15 MB。音视频单段 2–15 秒，每类合计最多 15 秒。音频须搭配图像或视频。连接音频参考时启用有声输出，其余默认无声。单独一张图用作首帧，与其他媒体一起使用时改作参考图。
3. 点「查看上下文」。方舟视频需要绑定同一视频的 `asset://` 素材 ID 或公开 HTTPS 直链。若使用刚生成的上游视频，请先完成上游生成和绑定，再提交下游。百炼优先用已绑定的直链，北京与新加坡也可在确认外发后[临时上传](https://help.aliyun.com/zh/model-studio/get-temporary-file-url)，临时地址有效 48 小时，提交失败也可能已上传。其他地域需绑定直链。生产或高并发场景应按服务商建议使用自有存储。
4. 绑定地址按用户、素材、平台保存，影响该用户所有画布。只接受无账号、无查询参数和片段的公开 HTTPS 直链。帧屿不会访问该链接，服务商会读取它。请核对内容和时长，勿使用敏感素材。绑定不随工程包或共享视图移交。可以点「解绑」移除。
5. 点生成卡上的分辨率，在参数面板选择档位。旧画布默认 720p。切到不支持当前档位的模型时需手动重选。队列中可在「批量改参数」统一修改。预估采用[百炼公开价](https://help.aliyun.com/zh/model-studio/model-pricing)或[方舟公开价](https://docs.volcengine.com/docs/ark/model-pricing?lang=zh)，未包含套餐、折扣、失败和其他服务费用。百炼按参考视频秒数和输出秒数分开计算。方舟按画幅、输出分辨率、时长和有无参考视频计算，含视频时参考[最低用量表](https://docs.toapis.com/docs/zh/api-reference/videos/seedance/pricing)。绑定视频按本地副本时长估算。队列中的未来参考暂按计划时长计算，试片按组合数累计。无法确定时会提示暂无法估价。以实际账单为准。

以上流程使用模拟服务验证。实际账号权限、额度、素材审核及成片下载域名请以服务商为准。若结果域名不在允许列表，请到相应平台取回成片，避免重复提交。

### 对白镜头的快速配置

1. 从 [WaveSpeed](https://wavespeed.ai/accesskey) 或 [LTX Console](https://console.ltx.io/) 创建密钥。两个平台分别结算。在视频平台中选择对应的云服务。
2. 填好账号名称和密钥，点「接入并同步模型」后返回模型列表。选择单人、双人、音频驱动或图生视频等适合该镜头的模式。原有独立连接继续使用各自保存的密钥，轮换时需分别更新。[安全说明](../SECURITY.md#个人视频账号)
3. 单人连接一张图和一段音频。Multi 连接一张左右两人同框的图，第一段音频驱动左侧，第二段驱动右侧，先左后右。按画布连线顺序为音频编号，可在「核对上下文」里复核。双音轨不会合成两个独立人像。
4. 音频支持 WAV、MP3，每段 2–15 秒，合计不超过 15 秒。音频驱动时保留草稿时长，只用音频长度预估。WaveSpeed 对每轨分别向上取整后相加，每次至少计 3 秒。比如 3.45 秒和 2.10 秒两段音频，合计 5.55 秒，预估按 7 秒计。价格为预设参考值，实际扣款、余额和可用模型以平台为准。

WaveSpeed 先将图片和声音上传到其[素材服务](https://wavespeed.ai/docs/upload-files)，再提交任务。平台说明上传的素材保留 7 天，提交未成功时也可能已经上传。LTX 使用 [Data URI](https://docs.ltx.io/input-formats)，编码后每张图最多 7 MB，每段音频最多 15 MB。两个平台的预设经过模拟验证。真实账号、媒体地址和额度需要通过实际任务确认。

### 提交限制与团队使用

参考图支持 PNG、JPEG、WebP，每张小于 20 MiB。音频每段最多 15 MiB，总素材每次合计不超过 32 MiB。LTX 另有内嵌大小限制。提示词上限通常为 2000 字符，LTX 为 5000 字符，HappyWan 为 25000 字符。云端预设不发送本地推理步数，支持种子时限定在 0 至 2147483647。切换模型保留草稿，原来不受支持的引用或时长请在预检中调整。帧屿不会将内网素材放到公开图床。

管理员可在「模型连接 → 视频平台」接入团队账号，确认扣费空间后向成员开放该账号下的全部模型。成员在顶栏或生成卡上选择并确认模型。先用允许外发的素材测试一条，再批量生成。提交时会提示接收方、数量和可能产生的费用。共用连接会使用同一供应商账户，建议在平台侧设置消费额度。

云端提交、轮询与成片下载由[服务端](../server/cloudVideo.mjs)完成。API 和成片域名均需能从应用服务器访问。只接受指定域名直接返回的 MP4，大小上限 512 MiB。若服务商更换下载域名、返回重定向或签名失效，保留原任务编号，优先尝试重新下载或到服务商控制台取回，避免重复计费。请勿把临时签名链接贴进工单。

### 接入其他托管的开源模型

在「模型连接 → 视频平台」添加自定义网关，按托管方协议填写名称、根地址、模型 ID 和独立密钥。需要外发或按量计费的服务请勾选「外部或计费服务」。先核对创建、状态查询和下载接口是否符合下文的 H3 或 FrameIslet JSON 协议。只有路径、顶层字段或能力限制不同的网关可尝试本地适配器。使用不同鉴权、嵌套请求或异步状态格式的厂商需编写对应适配器或增加兼容网关。模型权重相同并不保证 HTTP 接口兼容。

## 用本机模拟服务跑一遍

在项目目录安装依赖后执行以下命令。

```sh
npm run demo
node scripts/mock-video.mjs
```

在第二个终端运行 `npm run dev`。打开画布，在「模型连接 → 视频平台」添加自定义网关，保留原连接供稍后切回。已有视频任务时，请先等待完成。

| 项目    | 视频服务                            | 图像服务                |
| ------- | ----------------------------------- | ----------------------- |
| 地址    | `http://127.0.0.1:4389`             | `http://127.0.0.1:4389` |
| 协议    | FrameIslet JSON                     | Images JSON             |
| 模型 ID | `demo-video`                        | `demo-image`            |
| 密钥    | 留空                                | 留空                    |
| 设置    | 轮询间隔可选 1 秒，测试后保存并启用 | 勾选启用，保存图像设置  |

1. 新建空白画布，生成一张图像，或导入一张 PNG。
2. 把图片接到视频生成节点，填写镜头提示词，打开上下文检查请求预览。预览用文件名占位，实际上传使用图片的 Base64 内容。
3. 开始生成，观察提交、进度检查和成片回填。再连入一个视频参考，检查预检是否提示图像限制。
4. 完成后切回原视频连接，按需停用图像连接。按 Ctrl+C 停止模拟服务。

模拟服务只监听本机，端口可通过 `MOCK_VIDEO_PORT` 指定。它在内存中保存最近 256 个任务的 ID 和时间，固定返回演示素材，忽略提示词和输出尺寸。无推理、无远端调用。测试连接只请求健康检查和模型列表，完整验收需提交一次样例。

## H3 与 FrameIslet JSON 网关

视频设置填写根地址，可含网关前缀。服务端统一发送可选的 `Authorization: Bearer …`，拒绝重定向。测试时访问 `GET /health` 与 `GET /v1/models`，后者返回 `{"data":[{"id":"demo-video"}]}`。提交任务前需通过 `GET /health`。

| 阶段 | H3 · Ref2VA                            | FrameIslet JSON                      |
| ---- | -------------------------------------- | ------------------------------------ |
| 创建 | `POST /v1/videos`，multipart/form-data | `POST /video/jobs`，application/json |
| 进度 | `GET /v1/videos/{id}`                  | `GET /video/jobs/{id}`               |
| 下载 | `GET /v1/videos/{id}/content`          | `GET /video/jobs/{id}/content`       |

H3 的字段组装沿用 [shared/graph.mjs](../shared/graph.mjs) 中的 `fields` 和 `fileKey`。单张图片使用 `input_reference`，其他参考组合使用 `input_references`。

FrameIslet JSON 支持 1 到 4 张 PNG、JPEG 或 WebP 图片，原文件合计最多 16 MiB。视频和音频参考、依赖上游待生成视频的批量任务会在提交前被拦截。时长为 4 到 15 整秒，步数至少 2，种子为非负安全整数。未指定模型时省略 `model`。示例中省略了 Base64 的实际内容。

```json
{
  "prompt": "图1中的纸船沿河漂流",
  "model": "demo-video",
  "aspect_ratio": "16:9",
  "duration": 5,
  "fps": 24,
  "short_edge": 768,
  "steps": 12,
  "seed": 3100,
  "references": [{ "label": "图1", "mime": "image/png", "b64_json": "..." }]
}
```

两个协议共用相同的任务生命周期。

- 创建成功返回 2xx 和 `{"id":"task_123","status":"queued"}`。远端 ID 为 1 至 160 位字母、数字、下划线或短横线。
- 进度可返回 `{"status":"in_progress","progress":55}`，状态值为 `queued`、`in_progress`、`completed` 或 `failed`。失败时可附 `error.message`，避免回显请求头和原始输入。
- 完成后从同一服务的固定路径取回 MP4 文件。客户端不会请求响应中给出的其他链接。下载失败时只重下原成片。
- 发出创建请求后若未确认远端是否接收，先核对网关日志。切回原协议、原连接后可用任务 ID 恢复跟踪。

## 导入本地视频适配器

如果网关只更改了任务路径、顶层字段名或参数范围，可以在「模型连接 → 视频平台」中添加自定义网关，展开「本地协议适配器」导入 JSON。保留原来的服务和密钥。点「示例 JSON」下载以下声明，或将它另存为 `local-storyboard.json`。

```json
{
  "id": "local-storyboard",
  "name": "Storyboard demo",
  "codec": "frameislet-json",
  "path": "/storyboard/jobs",
  "request": { "prompt": "description", "references": "images" },
  "response": { "id": "task_id", "status": "state", "progress": "percent" },
  "limits": { "ratios": ["16:9", "9:16", "1:1"], "durations": [4, 5, 8], "maxImages": 2, "maxSteps": 40 }
}
```

1. 启动上面的本机模拟服务。点「导入适配器」，核对声明并确认安装。安装只会登记协议，不会向网关发送请求。
2. 点「选用」，填写连接名称、服务地址 `http://127.0.0.1:4389` 和模型 ID `storyboard-mini`。密钥留空，点「测试连接」。
3. 展开「模型报告的能力」，确认只支持横屏和竖屏、5 秒或 8 秒、4–24 步、最多 2 张图片。保存并启用。
4. 新建一镜，连接演示图片，填写提示词，打开「查看上下文」。预览里的字段应为 `description` 和 `images`。提交后会轮询 `/storyboard/jobs/{id}`，再从 `/storyboard/jobs/{id}/content` 下载模拟成片。
5. 「导出」仅分享适配器声明。卸载前先处理依赖该协议的未完成任务，再修改或移除引用它的所有连接。只切换当前连接仍会保留其他连接的引用。

### 声明约束

- 仅安装可信声明。浏览器接受 16 KiB 以内的 JSON 文件，单个工作区最多安装 32 个。声明和视频连接保存在服务端的 `.h3-settings.json` 中，工程包不携带适配器和密钥。换机器时需另行安装相同 ID 和定义的适配器，已有画布、素材与历史成片仍可打开。
- `id` 使用 `local-` 加 1–41 位小写字母、数字或短横线，首位为字母或数字。`name` 是 1–42 个字符的显示名。ID 和名称都应唯一。
- `codec` 可选 `h3` 或 `frameislet-json`。`path` 是追加到连接根地址的任务路径，最长 120 字符，每段只能含英文字母、数字、短横线和下划线。不能设置其他主机、查询参数、重定向、请求头、脚本或密钥。测试仍使用 `/health` 和 `/v1/models`。
- `request` 把内置请求的顶层字段名映射为网关名称，`response` 为内置的 `id`、`status`、`progress` 指定网关字段名。字段名需以英文字母开头，最多 64 位，只用英文字母、数字和下划线。不能与其他字段重名。省略的字段原样传输。状态值、文件格式、嵌套结构和进度、下载路径的后缀沿用上文约定。
- `request`、`response`、`limits` 可省略。未知字段、越界值和互相冲突的约束会被拒绝。协议不同或连接地址改变时，请按需重新填写密钥。

### 网关报告模型能力

模型列表可以为每个模型提供可选的 `frameislet` 对象。以下响应可与上面的适配器一起使用。

```json
{
  "data": [
    { "id": "demo-video", "default": true },
    {
      "id": "storyboard-mini",
      "frameislet": {
        "ratios": ["16:9", "9:16"],
        "durations": [5, 8],
        "minSteps": 4,
        "maxSteps": 24,
        "maxImages": 2,
        "maxVideos": 0,
        "maxAudio": 0,
        "maxPrompt": 500
      }
    }
  ]
}
```

`limits` 和 `frameislet` 支持相同的字段。画布取内置协议、适配器和模型能力三者的交集，已有镜头的参数保持原值。切换服务后如旧值不兼容，请在生成卡或「生成参数」选择支持的值。

| 字段                                 | 格式与范围                                                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `ratios`                             | 16:9、9:16、1:1、4:3、3:4 中的非空子集                                                                  |
| `durations`                          | 4–15 整秒中的非空子集                                                                                   |
| `minSteps`、`maxSteps`               | 整数，最小步数至少 2，最大步数不能小于最小步数                                                          |
| `maxImages`、`maxVideos`、`maxAudio` | 按类型计数，可以为 0。H3 上限分别为 9、3、3，FrameIslet JSON 分别为 4、0、0。至少应允许一张图或一段视频 |
| `maxReferences`                      | 所有媒体参考合计最多 12 份，仍受各类型上限约束                                                          |
| `maxPrompt`                          | 正整数，限制组装后提示词的长度，按 JavaScript 字符串长度计                                              |

配置了模型 ID 时需唯一精确匹配。留空时使用唯一模型或唯一标记 `default: true` 的模型。旧服务未声明能力、模型别名不在列表或默认模型不明确时，沿用协议及适配器的限制。连接检查会刷新能力，发起任务前本机服务还会按需读取模型列表，缓存有效期 30 秒。声明无效或交集为空时，会在上传素材前停止并提示检查服务配置。

## 独立图像连接

图像连接可指定根地址、以 `/v1` 结尾的地址或完整的 `/v1/images/generations`。保存仅更新本机配置。生成时向该路径发送 `POST`，请求类型为 `application/json`，使用单独的可选 Bearer 密钥。

```json
{ "model": "demo-image", "prompt": "雨后河面上的小船", "size": "1024x1024", "n": 1 }
```

- 模型 ID 必填。提示词最多 4000 个字符。支持 `1024x1024`、`1024x1536`、`1536x1024`、`1024x1792`、`1792x1024`、`512x512`、`256x256`，实际可用尺寸取决于模型。
- 响应为 `{"data":[{"b64_json":"..."}]}`，只接受一张标准 Base64 编码的 PNG 或 JPEG，最大 16 MiB，宽高上限各 4096 像素。拒绝链接、数据 URL、重定向和无法解码的文件。验证后保存为本机媒体，可再次引用并随工程导出。
- 同一工作区同时只运行一个图像任务。请求超时为 150 秒。网络中断时先查询本机记录，必要时核对服务日志，避免重复计费。

画布的本机接口与网关接口分开。读 `GET /api/settings/image` 取得 `revision`，使用 `POST /api/images` 发送 `{id, revision, prompt, size}`。本机写入请求需带 `X-Canvas: 1`。同一 ID 和相同内容会复用已有任务。通过 `GET /api/images/{id}` 可查询 `pending`、`completed`、`failed` 或 `uncertain`。已完成的任务返回本机 `asset` 元数据，画布图结构引用素材 ID。更换设置时，旧窗口发起的新请求会被拒绝。

## 扩展协议与保护密钥

需要增加编解码格式、嵌套字段转换或不同任务生命周期时，可从源码扩展。

1. 在 [shared/protocols.mjs](../shared/protocols.mjs) 登记稳定的协议 ID、显示名、创建路径、请求类型和能力预检。前端与服务端共用这些限制。
2. 在 [server/adapters.mjs](../server/adapters.mjs) 使用相同 ID 注册构建请求的方法。凭据、超时、轮询和下载由 [server/h3.mjs](../server/h3.mjs) 处理。不同状态结构或下载路径需要在服务端增加相应的归一化逻辑。
3. 同一描述对象上的 `help`、`badge` 和 `preview` 分别提供设置说明、节点标签和请求预览。为 [tests/adapters.test.mjs](../tests/adapters.test.mjs) 添加端到端模拟，运行 `npm test` 和 `npm run build`。新增源码还需加入 [scripts/release.mjs](../scripts/release.mjs) 的公开文件清单。

只连接可信服务。跨主机请使用 HTTPS。不要在地址中填写密钥。本机与团队管理的平台账号及独立连接保存在服务端的 `.h3-settings.json`，工作区个人账号保存在 `.frameislet-video-accounts.json`，图像连接保存在 `.image-settings.json`。文件权限为 `0600`，密钥为明文。图像任务记录位于 `image-jobs/`，仅保存输入摘要、状态及素材引用。请保护整个数据目录，不要提交到仓库。图像连接从不继承视频密钥。变更地址或视频协议时请按需重新配置密钥。

## English quick start

Open the model picker on the top bar or a shot and choose **Connect** or **Platforms**. Select a provider, enter one key per account and choose the billing space or region if needed. Save and sync, then return to the shot and choose a model. Personal accounts remain in the owner’s workspace. Admins can opt in to sharing a team account. Use HTTPS and protect the workspace and backups. Personal keys are stored in plain text with file mode `0600`.

You can rename a personal account without contacting the provider. Re-enter the key and confirm when changing billing spaces or regions. Reconcile outstanding Xiaoyunque bills before changing the key or space. Matching models keep their IDs. Removing an account preserves completed takes and requires selecting another model for affected shots.

FrameIslet filters live catalogs from [Xiaoyunque](https://github.com/Pippit-dev/cli/blob/main/skills/xyq-nest-skill/commands/model.md), [Alibaba Cloud](https://help.aliyun.com/zh/model-studio/list-models), [Volcengine Ark](https://docs.volcengine.com/docs/ark/models-api?lang=en), [SiliconFlow](https://docs.siliconflow.cn/docs/api/models-get) and [WaveSpeed](https://wavespeed.ai/docs/list-models) to the supported modes. Hailuo and LTX use built-in lists without validating the key online. Check provider access and credit limits before rendering.

One WaveSpeed account can offer four presets. Multi uses a photo of two people and two voice clips in left-to-right speaking order. LTX Fast offers image-to-video and audio-to-video. WaveSpeed retains uploads for seven days. See the pricing and input links above.

Under **Model connection → Video platforms**, you can upgrade an eligible named connection to a platform account. The original model retains its ID and other connections stay separate. Startup profiles, self-hosted services and custom gateways remain independently editable. Mark paid or external gateways and enable team sharing if needed. Rendering can send prompts and media to a provider and incur charges. SiliconFlow support for inline images needs live verification.

Run `npm run demo` followed by `node scripts/mock-video.mjs`. In a second terminal, start the app with `npm run dev`. Add a video connection using **FrameIslet JSON**, base `http://127.0.0.1:4389`, model `demo-video` and a blank key. In the image tab enable the same base with model `demo-image` and no key. Test image generation, connect the result to a video node, enter a prompt and render. The local mock always returns sample media. Switch back to your own connections after the test.

To try a local adapter, add a custom gateway under **Model connection → Video platforms**. In **Local protocol adapters**, download **Sample JSON**, import the same file, review it and choose **Install**. Select **Storyboard demo** for a new connection on the same local mock server. Enter `storyboard-mini`, test and expand **Discovered limits**. The model narrows the adapter to two ratios, 5 or 8 seconds and 4–24 steps. Save, attach an image to a shot and check the mapped request in **Inputs** before generating. Existing shots keep their settings.

Adapters are JSON declarations for paths, top-level field names and optional limits. They share a built-in codec and the connection’s origin. They cannot inject scripts, credentials or headers. Keep adapter IDs stable and install them separately on each machine. Gateways may publish the optional `frameislet` object shown above in `GET /v1/models`. The selected model can narrow the protocol limits. Existing services without that metadata remain compatible.

FrameIslet JSON is a project-specific gateway protocol. It accepts 1–4 PNG, JPEG or WebP images up to 16 MiB combined. The image endpoint accepts one inline PNG or JPEG up to 16 MiB and 4096 pixels per side. Neither service follows redirects. Use trusted HTTPS endpoints for remote deployments. Local credentials are stored in separate plaintext files with restricted permissions and are excluded from project exports.
