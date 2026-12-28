# 帧屿团队版离线增量升级

仅适用于已经运行官方 Linux amd64 离线镜像 `frameislet-pilot:1.18.0-amd64` 的部署。升级包以只读挂载替换服务代码、共享模块、网页入口和静态资源。继续使用原镜像里的 Node、FFmpeg、依赖与练习素材。升级脚本会操作指定的 Docker 服务，无需下载新镜像。

## 升级到 1.27.0

视频模型选择器中的「接入平台 / 管理平台」统一管理个人和团队账号。现有单模型连接继续生效。管理员可以选择「升级为平台账号」，核对模型和成员权限再确认。请勿在多个连接之间复制密钥。已有自部署服务保持不变。首次部署仅在设置了 `FRAMEISLET_LTX_URL` 时预置 LTX。

**回退前请备份。** 团队平台账号及其默认模型保存在新版 `.h3-settings.json` 中。旧版本无法识别这些账号，读取新默认模型时可能启动失败，再次保存也可能丢失账号配置。回退前先切换到旧版可用的自部署服务或原有单模型连接，停止生成并备份。按文末步骤从升级前的备份恢复到新卷，保留原卷与当前配置。

### 从 1.26.0 或更早的部署升级

升级会保留已有连接和成员选择。**共享范围有一处变化**。旧团队的启动连接若为自部署 H3 或 LTX MSR，且未明确设置权限，切换默认模型后也会向全员开放。外部计费服务、另建的命名连接及已主动限制的连接保留原有权限。升级后请管理员先点顶栏模型名，检查每个自部署模型的标识，必要时点「编辑」调整权限，再让成员登录。

成员可从「工作区视频模型 → 接入平台 / 管理平台」连接自己的服务。个人密钥以明文保存在各自工作区的 `.frameislet-video-accounts.json`，请限制数据卷和备份访问权限。回滚至 1.26.0 或更早版本可能丢失启动连接的别名和共享偏好，1.26.0 之前的版本也不会读取个人账号。回滚前请先切回团队连接并确认没有未完成任务。

## 从 GitHub 更新运行中的团队版

请先确认目标版本已发布对应 GitHub 标签和增量包。已有 1.19 至 1.26.1 覆盖层的部署仍然以原版 1.18.0 镜像为基础，使用同一增量包。在原仓库根目录、使用原部署账号和 Docker 上下文执行。仅在受信任的 Linux 主机和仓库中运行。需要 Bash、Docker Compose v2、curl、tar、gzip、sha256sum、flock、diff 等常用工具。先确认可恢复的独立备份、服务器可用空间和版本标签。若最初按标签浅克隆，以下命令也可用。遇到本地文件冲突时先检查变更，勿强制覆盖。

```bash
git fetch --depth 1 origin refs/tags/v1.27.0 &&
git checkout --detach FETCH_HEAD &&
bash scripts/update.sh --check
```

预检会下载、校验和解压约 0.7 MiB 的升级包，按现有容器读取配置，检查镜像、卷、挂载、可用空间与活动任务。会启动临时检查容器，原服务不停机，不向模型提交生成。确认所有人已保存并退出，等生成、队列、上传、导出都结束，保留当前终端环境再执行。

```bash
bash scripts/update.sh
```

- 默认目录为仓库下的 `output/team-offline/frameislet-1.18.0-linux-amd64`，默认容器名为 `frameislet-team-frameislet-1`。自定义部署需在预检前导出 `FRAMEISLET_DEPLOY_DIR` 和 `FRAMEISLET_CONTAINER`。原容器必须正在运行且健康。脚本沿用其 Compose 项目名、配置文件顺序、host/LAN 设置、原环境文件及团队数据卷。
- 网络中断后可重跑，分片保留在 `output/team-offline/`。隔离网络可在有外网的 Linux 机器同版本仓库执行 `bash scripts/update.sh --download-only`，把下载的 `.tar.gz` 放到部署机相同的缓存目录。脚本内置官方发布包摘要，损坏文件会被隔离。
- 正式更新短暂停机。配置备份、卷备份和校验文件位于部署目录 `.frameislet-backups/`，含账号和模型配置，请妥善保管并转存。每次更新都需要备份空间。健康或挂载检查失败时，只有确认数据未变才会自动回退。若数据已变或核对失败，脚本会停止自动降级，按文末步骤使用备份恢复到新卷。主机断电或进程被强制终止也可能需要人工恢复。
- 更新后镜像标签保持 1.18.0，实际代码来自 `.frameislet-updates/` 下的只读挂载。保留该目录，重复运行脚本会核验状态，已是目标版本时跳过重启。浏览器刷新后验证旧画布和导入中心。不要重跑原启动脚本或从原始配置重建服务。日常重启已存在的容器可使用 `docker restart frameislet-team-frameislet-1`，自定义名称相应替换。

以下为维护者构建及手动操作参考。使用上面脚本完成升级后无需再执行。

## 在构建机制作

从已审核的公开源码根目录执行。使用安装锁文件对应依赖的 Node.js 环境。

```bash
npm ci
npm run build
node --test scripts/upgrade-kit.test.mjs
npm run upgrade:kit
node scripts/upgrade-kit.mjs --verify
```

产物为 `output/release/frameislet-1.27.0-upgrade-from-1.18.0.tar.gz` 及旁边的 `.sha256`。打包前会检查发布白名单，并用临时目录中的公开源码重建前端，核对已构建的文件。不会打入本地工作区、素材样本、私有配置或整个依赖目录。代码改变后须重新构建。

发布时将脚本中的 `version` 和 `expected` 与最终官方升级包的版本和 SHA-256 同步，重新检查源码包。为同一标签上传该升级包、导入工具包和各自校验文件。不同构建环境的压缩结果可能不同，自构建包请走下方手工流程。

## 在部署机手工预检

把上述两个文件放在原部署目录，使用原来的 Linux 主机与 Docker 上下文。全程使用同一个 Bash 会话。任一步报错都先停下。通过可信渠道核对构建机打印的摘要，先检查现有容器所属项目、配置列表与数据卷。下列命令只查指定字段，不要公开粘贴完整配置。

```bash
set -euo pipefail
kit=frameislet-1.27.0-upgrade-from-1.18.0
sha256sum -c "$kit.tar.gz.sha256"
test ! -e "$kit"
(umask 022 && tar --no-same-owner -xzf "$kit.tar.gz")
export FRAMEISLET_UPGRADE_DIR="$PWD/$kit"
(cd "$kit" && sha256sum -c SHA256SUMS)
docker compose version
docker ps --filter label=com.docker.compose.service=frameislet --format '{{.Names}}  {{.Image}}'
df -h .
```

将 `running` 改为刚才确认的容器名。镜像名、平台、镜像层和正在运行的镜像 ID 都应符合预期。

```bash
running=frameislet-team-frameislet-1
image=frameislet-pilot:1.18.0-amd64
test "$(docker inspect -f '{{.Config.Image}}' "$running")" = "$image"
test "$(docker inspect -f '{{.Image}}' "$running")" = "$(docker image inspect -f '{{.Id}}' "$image")"
test "$(docker image inspect -f '{{.Os}}/{{.Architecture}} {{len .RootFS.Layers}} {{index .RootFS.Layers 0}}' "$image")" = 'linux/amd64 1 sha256:5c57186e5d77161377d4155969c36f973347d915f1e9982d8428ea74211e55d0'
docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.project.config_files"}}' "$running"
docker inspect -f '{{range .Mounts}}{{println .Name .Destination .RW}}{{end}}' "$running"
```

从**当前实际使用**的启动脚本核对 Compose 参数，保留原项目名、环境文件及每个 `-f` 的顺序。不要依据文件是否存在来猜测。下面第一行是原版单文件配置。若原命令还带 `-f host.yaml -f lan.yaml`，就在括号结尾前原样补上这两项。只带其中一项时也按原命令填写。确认原服务使用的仍是同一份配置和持久卷。

```bash
base=(docker compose --env-file .env.team -f compose.team.yaml)
next=("${base[@]}" -f "$FRAMEISLET_UPGRADE_DIR/compose.upgrade.yaml")
check_offline_plan() {
  "$@" config --format json | docker exec -i "$running" node -e '
    const config = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
    if (config.services.frameislet.pull_policy !== "never") throw Error("请设置 pull_policy: never")'
}
check_offline_plan "${base[@]}"
check_offline_plan "${next[@]}"
test "$("${base[@]}" ps -q frameislet)" = "$(docker inspect -f '{{.Id}}' "$running")"
test "$("${next[@]}" config --images)" = "$image"
"${next[@]}" config --volumes
```

确认 Docker 数据盘和备份盘均有足够空间，确保 UID 1000 能读取解压目录。宿主机若启用了 SELinux，先按当地策略核准新增绑定目录。预检核对两份配置都有 `pull_policy: never`，以兼容不支持 `docker compose run --pull` 的 Compose 版本，确保备份只使用本地镜像。

## 停机、备份、启动

通知成员保存并退出。等所有生成、上传、导出和队列完成。另行备份原环境文件、Compose 配置和启动脚本。先停止旧服务，备份全部团队数据，验证后将备份转存至不受本次操作影响的受控位置。

```bash
umask 077
backup=$(mktemp -d ./team-before-upgrade.XXXXXXXX)
"${base[@]}" stop frameislet
"${base[@]}" run --rm -T --no-deps frameislet tar -C /app/data -czf - team > "$backup/team.tar.gz"
tar -tzf "$backup/team.tar.gz" > "$backup/files.txt"
grep -Fx 'team/.frameislet-accounts.json' "$backup/files.txt"
grep -Fx 'team/workspaces/' "$backup/files.txt"
(cd "$backup" && sha256sum team.tar.gz > team.tar.gz.sha256)
printf '请妥善保管备份 %s\n' "$backup"
```

在隔离空卷确认备份可恢复，再运行下一段。若备份未通过且尚未升级，使用原命令 `"${base[@]}" start frameislet` 恢复服务。

```bash
"${next[@]}" up -d --no-build --pull never --no-deps --wait --wait-timeout 120 frameislet
"${next[@]}" ps
test "$(docker inspect -f '{{.State.Health.Status}}' "$("${next[@]}" ps -q frameislet)")" = healthy
docker inspect -f '{{range .Mounts}}{{println .Name .Destination .RW}}{{end}}' "$("${next[@]}" ps -q frameislet)"
```

检查数据卷名保持不变，新增的六个挂载均为只读。浏览器刷新后重新登录，确认旧画布、素材及「导入中心」可打开，先用演示资料检查预览。原镜像标签仍为 1.18.0。后续维护保留解压目录、导出的绝对路径和最后的覆盖文件，沿用 `next` 命令。旧启动脚本没有此覆盖项，直接执行可能回退服务。

## 回退

自动更新的备份目录内有 `deployment.txt`，按行记录旧项目名、卷名、逗号分隔的原 Compose 文件列表及旧升级目录。先检查实际状态、核对文件和备份摘要。按原顺序将所有配置文件以 `-f` 传入旧命令，保留原来的项目名和 `.env.team`。若旧版本已有覆盖文件，运行旧命令时将 `FRAMEISLET_UPGRADE_DIR` 指回记录中的旧路径。以下数组示例假设从最初 1.18.0 升级，`next` 使用新版本的实际挂载路径，自动升级时位于 `.frameislet-updates/` 下。

先停止新服务并单独留存升级后的数据。仅在确认没有写入任何新格式内容时，可省略升级覆盖项，使用原参数重建服务。

```bash
"${next[@]}" stop frameislet
"${base[@]}" up -d --no-build --pull never --no-deps --wait --wait-timeout 120 frameislet
```

若已写入新数据或无法确认，请勿直接用旧版打开该卷。1.18.0 无法完整解释 `sourceOnly` 外部历史版本，也不会执行新配额。先校验并恢复升级前的备份到**另一块空卷**的 `/app/data`，确认存在 `team/.frameislet-accounts.json` 和 `team/workspaces/`。通过独立的 Compose 覆盖文件把原服务的 `/app/data` 指向该恢复卷，再以原版启动并复核。升级后的新增工作只保留在新数据中。切勿执行 `down -v`，也不要让两个进程同时写同一数据卷。
