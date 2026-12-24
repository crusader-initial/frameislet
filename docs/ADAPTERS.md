# 视频与图像服务接入

[English quick start](#english-quick-start)

视频保留 H3 · Ref2VA 默认连接。FrameIslet JSON 是本项目定义的示例协议，需要配套网关。图像由独立的 Images JSON 连接提供，默认停用。启用或停用图像不会切换视频连接，也不会中断已有视频任务。

## 云端视频模型

从画布顶栏的模型名称进入「管理连接」。团队模式下由管理员配置。每个预设已填写官方服务地址、模型 ID 和轮询间隔，选择所需档位后粘贴对应平台的 API Key，不带 Bearer 前缀。先点「检查配置」，再保存。检查只验证固定地址、支持的模型和密钥格式，不验证权限、余额或网络。可为多个档位分别命名，例如「方舟标准」和「方舟快速」。

| 内置预设和接口文档 | 本版接入的模式 | 参数 |
| --- | --- | --- |
| [火山方舟 Seedance 2.0](https://docs.volcengine.com/docs/ark/seedance-2-0?lang=zh) · [创建任务](https://docs.volcengine.com/docs/ark/create-video-generation-task-api?lang=zh) | 标准、Fast、Mini。无图走文生视频，一张作首帧，2–9 张作为参考图 | 4–15 秒，720p，关闭生成音频。宽高各 300–6000 像素，宽高比 2:5 至 5:2。请勿提交含真人人脸的图片 |
| [MiniMax 海螺 2.3](https://platform.minimax.cn/docs/api-reference/video-generation-i2v) · [任务状态](https://platform.minimax.cn/docs/api-reference/video-generation-query) · [文件下载](https://platform.minimax.cn/docs/api-reference/file-management-retrieve) | 标准、Fast。一张首帧，短边大于 300 像素，宽高比 2:5 至 5:2 | 6 或 10 秒，768P。画幅跟随首帧，试片可变更图片或提示词，不发送种子 |
| [硅基流动视频](https://docs.siliconflow.cn/docs/userguide/capabilities/video) · [提交](https://api-docs.siliconflow.cn/docs/api/video-submit-post) · [查询](https://api-docs.siliconflow.cn/docs/api/video-status-post) | 托管的 `MiniMaxAI/MiniMax-H3`。纯文本，或按连线顺序传入首帧及可选尾帧 | 5–15 秒，768p。本地图片用 Data URL 提交，平台对这一输入形式的支持待真机核验。若拒绝图片，可先用纯文本或自部署 H3 |

这些是帧屿当前接入的子集。只上传 PNG、JPEG、WebP 原图，每张小于 20 MiB，每次合计不超过 32 MiB。提示词上限 2000 字符。云端预设不发送本地推理步数，支持种子时限定在 0 至 2147483647。切换模型保留草稿，原来不受支持的引用或时长请在预检中调整。帧屿不会将内网素材放到公开图床。

向团队开放时勾选「允许团队成员选择此模型」，可保留原默认模型。返回画布，点击顶栏或生成卡上的模型名称，选择并确认。先用允许外发的素材测试一条，再批量生成。提交时会提示接收方、数量和可能产生的费用。团队共享配置的供应商账户，建议在平台侧设置消费额度。

云端提交、轮询与成片下载由[服务端](../server/cloudVideo.mjs)完成。API 和成片域名均需能从应用服务器访问。只接受指定域名直接返回的 MP4，大小上限 512 MiB。若服务商更换下载域名、返回重定向或签名失效，保留原任务编号，优先尝试重新下载或到服务商控制台取回，避免重复计费。请勿把临时签名链接贴进工单。

### 接入其他托管的开源模型

选择「自定义」，按托管方协议填写名称、根地址、模型 ID 和独立密钥。需要外发或按量计费的服务请勾选「外部或计费服务」。先核对创建、状态查询和下载接口是否符合下文的 H3 或 FrameIslet JSON 协议。只有路径、顶层字段或能力限制不同的网关可尝试本地适配器。使用不同鉴权、嵌套请求或异步状态格式的厂商需编写对应适配器或增加兼容网关。模型权重相同并不保证 HTTP 接口兼容。

## 用本机模拟服务跑一遍

在项目目录安装依赖后执行以下命令。

```sh
npm run demo
node scripts/mock-video.mjs
```

在第二个终端运行 `npm run dev`。打开画布，在「模型连接」里新建一个视频连接，保留原连接供稍后切回。已有视频任务时，请先等待完成。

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

如果网关只更改了任务路径、顶层字段名或参数范围，可以在「模型连接 → 视频服务 → 本地协议适配器」导入 JSON。先新建连接，保留原来的服务和密钥。点「示例 JSON」下载以下声明，或将它另存为 `local-storyboard.json`。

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

只连接可信服务。跨主机请使用 HTTPS。不要在地址中填写密钥。视频和图像密钥分别保存在本机数据目录的 `.h3-settings.json`、`.image-settings.json`，权限为 0600，本机文件未加密。图像任务记录位于 `image-jobs/`，仅保存输入摘要、状态及素材引用。请保护整个数据目录，不要提交到仓库。图像连接从不继承视频密钥。变更地址或视频协议时需按需重新配置密钥。

## English quick start

Open **Choose a video model → Manage**. Seedance 2.0, Hailuo 2.3 and SiliconFlow H3 use separate API keys and fixed HTTPS origins. Checks are local. Rendering sends prompts and selected media to the provider and can incur charges. SiliconFlow support for inline images needs live verification. For other hosted models choose a compatible gateway, mark paid or external connections and enable team availability if needed. Each user selects a model for their own workspace.

Run `npm run demo` followed by `node scripts/mock-video.mjs`. In a second terminal, start the app with `npm run dev`. Add a video connection using **FrameIslet JSON**, base `http://127.0.0.1:4389`, model `demo-video` and a blank key. In the image tab enable the same base with model `demo-image` and no key. Test image generation, connect the result to a video node, enter a prompt and render. The local mock always returns sample media. Switch back to your own connections after the test.

To try a local adapter, open **Model connection → Video service → Local protocol adapters**, download **Sample JSON**, import the same file, review it and choose **Install**. Select **Storyboard demo** for a new connection on the same local mock server. Enter `storyboard-mini`, test and expand **Discovered limits**. The model narrows the adapter to two ratios, 5 or 8 seconds and 4–24 steps. Save, attach an image to a shot and check the mapped request in **Inputs** before generating. Existing shots keep their settings.

Adapters are JSON declarations for paths, top-level field names and optional limits. They share a built-in codec and the connection’s origin. They cannot inject scripts, credentials or headers. Keep adapter IDs stable and install them separately on each machine. Gateways may publish the optional `frameislet` object shown above in `GET /v1/models`. The selected model can narrow the protocol limits. Existing services without that metadata remain compatible.

FrameIslet JSON is a project-specific gateway protocol. It accepts 1–4 PNG, JPEG or WebP images up to 16 MiB combined. The image endpoint accepts one inline PNG or JPEG up to 16 MiB and 4096 pixels per side. Neither service follows redirects. Use trusted HTTPS endpoints for remote deployments. Local credentials are stored in separate plaintext files with restricted permissions and are excluded from project exports.
