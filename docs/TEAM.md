# 帧屿团队模式 · 公司内网部署

适用于一台 Linux 服务器、一个应用进程、多位独立创作者。页面、接口和媒体同源，生成请求由这台服务器发给公司模型服务。GPU 可以在另一台机器上。个人模式保持默认，无需升级已有工作区。

使用原生 Node.js 运行包时，请直接查看[第 5 节](#5-原生启动与常见问题)。

## 选择部署版本

下方固定的 1.18 离线安装包不含 1.19 导入中心。使用 1.19 可从本版源码构建；已有 1.18 离线镜像时，参阅[增量升级](UPGRADE.md)。暂不升级可用[离线工程转换](IMPORT.md)。

在「团队工作区 → 成员」创建成员或调整素材配额，单位为 MiB。0 表示不限额，旧账号默认不限。个人上传和生成结果按工作区内唯一内容计量，共享画布上传计入画布所有者。调低配额不会删除已有文件，达到上限后不能添加新内容。配额不覆盖临时分片、导出、索引和备份。用量页可查看成员占用。

## 从 GitHub 直接部署团队版

Linux x86_64 服务器安装 Docker Engine、Docker Compose v2、Bash、curl、tar 和 sha256sum 后，可以直接使用 [v1.18.0 离线包](https://github.com/crusader-initial/frameislet/releases/tag/v1.18.0)。首次下载需能访问 GitHub 及其 Release 附件域名。服务器无需从 Docker Hub 拉镜像，也无需安装 Node.js 或 FFmpeg。

```sh
git clone --depth 1 --branch v1.18.0 https://github.com/crusader-initial/frameislet.git
cd frameislet
bash scripts/team-offline.sh --check
bash scripts/team-offline.sh
```

首次运行按提示输入模型根地址，或预先设置 `FRAMEISLET_MODEL_URL`。脚本核对版本固定的 SHA-256 摘要，将压缩包缓存在 `output/team-offline/`。预检会导入镜像，创建项目网络与数据卷，检查编解码、存储及容器访问模型 `/health` 的能力。预检不会创建账号或启动常驻服务。正式启动时按提示设置管理员密码。

部署目录为 `output/team-offline/frameislet-1.18.0-linux-amd64/`。配置保存在该目录的 `.env.team`。备份配置并在该目录执行下文的 Compose 状态、日志及备份命令。默认只绑定 127.0.0.1:4318，可配合 SSH 转发试用。为团队开放访问时按第 2 节设置 HTTPS 反向代理、来源和安全 Cookie，保持回环绑定。Docker 28 之前还需通过网络策略限制同网段直连。

无外网的机器可以先在其他机器运行 `bash scripts/team-offline.sh --download-only`，把压缩包放入相同的缓存目录，再运行预检。也可以独立解压 Release 中的 `frameislet-1.18.0-linux-amd64.tar.gz`，阅读其中的 README.md 并执行 `bash start.sh --check`。压缩包内的第三方软件沿用各自许可。其他架构或自定义适配器没有兼容的健康检查时，可参考下文从源码部署。

## 1. 准备地址和数据盘

- 准备 Docker Engine 和带 `--wait` 的 Docker Compose v2。首次构建需要获取 Node 基础镜像、Debian 软件包和 npm 依赖。受限网络可在同架构的构建机预制镜像，参见下文。
- 正式使用建议配内网域名、受信任的 TLS 证书和反向代理。以下示例使用 `https://frames.example.org`，请换成实际地址。页面部署在域名根路径。
- 确认容器能访问模型服务根地址。容器内的 `127.0.0.1` 指容器本身。模型和画布同机时可用 `model-host`，前提是模型监听的接口允许容器访问。
- 服务器保管所有项目和原始媒体。不要让第二个进程挂载同一数据卷，账号、任务调度和登录会话由单个服务进程管理。首次启动团队模式会创建独立空间，不读取已有个人画布。

## 2. 配置与启动

解压源码包后，进入包含 `compose.team.yaml` 的目录。首次部署执行下面两条命令。升级时沿用原来的配置。

```sh
umask 077
cp -n .env.team.example .env.team
```

用编辑器修改 `.env.team`。这里是同机 Nginx 反向代理方案。

```ini
FRAMEISLET_ORIGINS=https://frames.example.org
FRAMEISLET_PUBLISH=127.0.0.1:4318
FRAMEISLET_SECURE_COOKIE=1
FRAMEISLET_ALLOW_HTTP=0
FRAMEISLET_ADMIN_USER=admin
FRAMEISLET_GPU_SLOTS=1
FRAMEISLET_MODEL_URL=http://model-host:18802
```

`FRAMEISLET_ORIGINS` 指浏览器实际访问的地址，包含协议和非默认端口。可填多个逗号分隔的精确来源。不要加路径、通配符或查询参数。不同主机各自登录。模型地址填服务根路径，不加 `/v1/videos`。可以另填 `H3_MODEL`、`H3_POLL_SECONDS` 和 `H3_API_KEY`。留空的初始密码会由启动脚本在终端中询问。

```sh
bash scripts/team-start.sh
```

脚本验证 Compose 配置、构建镜像，用一次性容器创建首个管理员，随后启动长期服务并等待健康检查。初始密码须为 12 到 128 个字符，字母、数字、符号至少两类。脚本不会把交互输入的密码写入配置文件。管理员已存在时不会重设密码。建议再设置一位受信任的管理员，以便互相重置账号。

配置 [Nginx 示例](nginx.team.conf) 中的域名与证书路径，接入公司现有 HTTPS 入口。代理须保留浏览器的 Host（含端口）和 Origin，支持大文件、Range 请求和长时间导出。限制访问来源为公司允许的网段。允许的 Host 和 Origin 并不能替代防火墙。

```sh
curl -fsS http://127.0.0.1:4318/readyz
docker compose --env-file .env.team -f compose.team.yaml ps
docker compose --env-file .env.team -f compose.team.yaml logs --tail 80
```

`/readyz` 只在本机检查应用是否启动，不做模型推理。用浏览器访问配置的域名，登录后在「团队工作区 → 模型」测试连接并保存。建议先用练习素材确认端到端生成，再邀请其他人。网页中保存的模型配置优先于启动默认值。

### 没有域名时的内网试用

仅在允许明文传输的隔离测试网使用。HTTP 下账号、会话和素材可能被同网段人员截获，正式使用请配 HTTPS。以下使用文档示例地址，需逐处替换为公司服务器实际内网 IP，并限制端口访问范围。切回 HTTPS 时同时恢复上面的四个选项。

```ini
FRAMEISLET_ORIGINS=http://192.0.2.15:4318
FRAMEISLET_PUBLISH=192.0.2.15:4318
FRAMEISLET_SECURE_COOKIE=0
FRAMEISLET_ALLOW_HTTP=1
```

### 无法联网的部署机

在可联网、CPU 架构与部署机一致的机器上构建并导出。导出的是应用镜像，不含项目数据。

```sh
docker build -t frameislet-team-frameislet:latest .
docker save -o frameislet-team.tar frameislet-team-frameislet:latest
```

在部署机导入 `docker load -i frameislet-team.tar`。保留默认 Compose 项目名 `frameislet-team`，并用 `FRAMEISLET_SKIP_BUILD=1 bash scripts/team-start.sh` 启动。部署机还需要本项目的启动脚本、Compose 文件和自己的 `.env.team`。

## 3. 使用与权限

| 操作 | 成员 | 管理员 |
| --- | --- | --- |
| 私人画布、生成、素材库、历史和自己的用量 | 有 | 有 |
| 邀请其他成员查看或编辑自己的画布 | 有 | 有 |
| 打开别人的画布 | 仅经授权 | 同样需要授权 |
| 创建、停用、恢复、重置账号和强制退出 | 无 | 有 |
| 选择个人工作区视频模型 | 默认或已开放 | 所有已保存连接 |
| 统一配置视频和图片连接，查看每人用量 | 无 | 有 |

### 开放视频模型

管理员从顶栏模型名称进入「管理连接」，按[接入指南](ADAPTERS.md)分别添加模型。可以给同一服务的不同档位各建一条连接。勾选「允许团队成员选择此模型」即可加入成员的选择列表。默认模型始终对所有成员开放。升级后已有的非默认命名连接仍仅管理员可见。撤回默认模型前，需先更换默认值，再取消其开放选项。

成员在顶栏或生成卡选择模型，选择会应用于自己账号的全部画布，跨重启保留。可取消「默认连接变化时自动跟随」以固定当前模型。有进行中的任务或暂停队列时请先处理。若管理员撤回权限，成员需重新选择后才能继续生成。历史成片留在原画布。其他服务上的未完成任务应使用原连接恢复。

云端和自定义外部模型使用管理员配置的账户额度。费用提醒仅帮助操作者核对，实际预算、限额与报警需在服务商侧设置。素材配额和本地任务统计不能限制 API 账单。模型服务器需要访问 API 与成片下载域名，浏览器不需要持有已保存的密钥。建议先启用 HTTPS，再在内网管理页中录入密钥。

- **成员管理**　在「团队工作区 → 成员」创建账号，私下分发初始密码。成员可在「我的账号」改密或退出。改密、重置、权限变更和停用会撤销旧会话。登录会话最长 12 小时，重启后需要重新登录。停用账号保留工作区，停止未提交的等待任务。已发到模型的请求可能继续完成。
- **共享画布**　所有者在「共享画布」选择项目、成员和权限。查看者可以缩放、搜索、查看素材和提示词。编辑者可以改画布、调整镜头、上传素材，改动写回原工程。生成、模型和私有资产管理由所有者或管理员在各自权限内执行。请先确认允许分享的内容，包括关联的历史版本和参考文件。撤销权限阻止后续读取和保存，无法收回已下载或已显示的数据。
- **协作方式**　按整张画布的修订号保存。建议轮流编辑。两个窗口同时修改时，后保存的一方收到冲突提示，不自动合并。只读视图用刷新按钮重新加载。账号停用或会话过期前请先保存。
- **队列与用量**　默认 1 个并发名额，视频和图片共享。管理员可在部署配置中调整 `FRAMEISLET_GPU_SLOTS`，取值 1 至 64，修改后重启。按账号轮转，各账号内部按入队顺序执行。前端显示正在使用名额和等待调度的任务，批次内尚未排到的镜头不计入等待人数。用量累计本机生成记录的次数与名额占用时间，含传输、轮询和下载，排队时间不计。不能用作精确 GPU 计费。生成结果未知时先核对服务端，避免重复提交。名额只限制此实例跟踪的任务，失联后的远端任务可能仍在运行。GPU 的硬并发上限应在推理服务侧设置。
- **隐私**　授权检查覆盖接口与素材链接。服务所在主机、数据盘及备份的管理员仍能读取磁盘文件。模型密钥和原始媒体需单独保护。请勿共享服务数据目录或在公开工单中粘贴环境变量。

## 4. 迁移、更新和备份

**已有离线部署请先读[更新命令与回退](UPGRADE.md)。** 在新版仓库根目录运行 `bash scripts/update.sh --check`，预检通过后再运行 `bash scripts/update.sh`。下方单文件示例仅适用于原始单文件 Compose 部署。含 host、LAN 或升级覆盖文件的部署必须保留全部参数及原顺序。

个人版迁移时，在原画布导出完整工程包，用目标团队账号导入。逐项核对成片、选版、字幕和引用。工程包不搬迁个人登录状态、模型密钥、整个工作区的快照目录或运行中的队列。保留旧工作区备份，按需迁移项目。

团队 Compose 项目名固定为 `frameislet-team`，默认卷为 `frameislet-team_team-data`，容器目录为 `/app/data`。备份时等待生成和导出结束，通知成员保存并停止服务。以下命令在部署目录执行，备份应再转存到受控存储。

```sh
umask 077
docker compose --env-file .env.team -f compose.team.yaml stop
docker compose --env-file .env.team -f compose.team.yaml run --rm --no-deps -T frameislet tar -C /app/data -czf - team > team-backup-$(date +%Y%m%d-%H%M%S).tar.gz
docker compose --env-file .env.team -f compose.team.yaml start
```

在隔离的空卷演练恢复。先停应用，使用相同版本镜像把可信备份还原到空卷的 `/app/data`，恢复后应存在 `team/.frameislet-accounts.json` 和 `team/workspaces/`。同时保管 `.env.team`、代理配置与证书。单独备份加密保管，避免把数据放进源码仓库。切勿用 `down -v` 清理生产环境。升级时在新版本目录复用原配置和项目名，再运行启动脚本。回退前先备份当前状态。

## 5. 原生启动与常见问题

使用专门的系统账号和干净的新目录。服务器需安装 Bash、Node.js 22.12+ 与含 ffprobe、libx264 的 FFmpeg。源码包先执行 `npm ci`、`npm run build`。**如果拿到的是 team-node.tar.gz 运行包，已包含前端、练习素材与运行依赖，可跳过 npm 安装和构建。** 不要直接从含私人文件或旧练习素材的个人目录提供团队服务。

```sh
umask 077
cp -n .env.team.example .env.team
```

在 `.env.team` 中按第 2 节设置浏览器地址和模型地址。原生启动使用下面三项控制监听与持久化，`FRAMEISLET_PUBLISH` 仅用于 Docker。数据目录建议使用运行账号可写的独立绝对路径。下面的路径以应用目录为基准，升级时在同一父目录解压新版本可沿用此路径。

```ini
FRAMEISLET_BIND=127.0.0.1
PORT=4318
H3_DATA=../frameislet-data
```

```sh
bash scripts/team-node.sh
```

脚本使用 `FRAMEISLET_MODEL_URL` 设置模型连接，首次运行在终端中询问管理员密码。已有账号时可直接通过服务管理器以前台单进程运行该命令。首次无人值守部署可通过 `FRAMEISLET_ADMIN_PASSWORD_FILE` 指定仅运行账号可读的密码文件，使用后移除。团队服务不支持开发模式。HTTPS 代理、管理员建号和项目授权同上。如果在隔离测试网临时使用 HTTP，还需按第 2 节设置来源与 Cookie 并将 `FRAMEISLET_BIND` 改为服务器的实际内网 IP。

备份时停止服务，复制完整的 `H3_DATA/team/` 目录，包括隐藏文件，另行保管配置和证书。更新时复用原数据路径和配置。切换 Docker 与原生启动时应先停机，同步整个团队目录并核对文件权限。

- **页面返回 403**　核对浏览器地址、代理 Host、端口和 `FRAMEISLET_ORIGINS`。访问模型的地址与登录页面的地址应分别配置。
- **登录后又回到登录页**　核对 HTTPS 和安全 Cookie 设置。服务重启后请重新登录。同一浏览器切换账号会使其他标签页的旧会话失效。
- **看不到原工程**　先确认账号、数据卷与模式。团队和个人工作区彼此分离。不要用个人版的启动命令连接团队卷。
- **模型不可达**　从应用容器所在网络检查模型根路径和连通性。变更模型连接前请先结束进行中或暂停的队列。
