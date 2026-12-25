#!/usr/bin/env bash
# Called by update.sh only after it locks the deployment and verifies the kit.
set -euo pipefail
umask 077
fail_update() { echo "未完成 · $*" >&2; exit 1; }
case "${1:-}" in ""|--check) ;; *) fail_update '请使用 bash scripts/update.sh [--check]' ;; esac
target=${FRAMEISLET_UPGRADE_DIR:?}
version=${FRAMEISLET_UPDATE_VERSION:?}
running=${FRAMEISLET_CONTAINER:?}
deployment=${FRAMEISLET_DEPLOY_DIR:?}
image=frameislet-pilot:1.18.0-amd64
layer='linux/amd64 1 sha256:5c57186e5d77161377d4155969c36f973347d915f1e9982d8428ea74211e55d0'
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $running =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]] || fail_update '版本或容器名无效'
cd -P "$deployment"
[[ $PWD == "$deployment" && $deployment != *,* && -f .env.team ]] || fail_update '请核对原始部署路径和 .env.team'
[[ $target == "$deployment/.frameislet-updates/frameislet-$version-upgrade-from-1.18.0" &&
   -f $target/compose.upgrade.yaml ]] || fail_update '未找到已校验的升级目录'
unset FRAMEISLET_ADMIN_PASSWORD FRAMEISLET_CONTAINER
if command -v sha256sum >/dev/null; then checksum=(sha256sum); else checksum=(shasum -a 256); fi

# Use only the configuration actually applied to this container. Do not infer
# network mode from the presence of a host.yaml or a separate launch script.
inspect_service() { docker inspect -f "$1" "$running"; }
project=$(inspect_service '{{index .Config.Labels "com.docker.compose.project"}}')
files=$(inspect_service '{{index .Config.Labels "com.docker.compose.project.config_files"}}')
original=$(inspect_service '{{.Id}}')
volume=$(inspect_service '{{range .Mounts}}{{if and (eq .Type "volume") (eq .Destination "/app/data") .RW}}{{.Name}}{{end}}{{end}}')
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ && $volume =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]+$ && -n $original ]] ||
  fail_update '未识别原 Compose 项目或 /app/data 可写卷'
[[ $(docker volume inspect -f '{{.Name}}' "$volume") == "$volume" ]] || fail_update '原数据卷不可访问'
network=$(inspect_service '{{.HostConfig.NetworkMode}}')
bindings=$(inspect_service '{{json .HostConfig.PortBindings}}')
[[ $(inspect_service '{{index .Config.Labels "com.docker.compose.service"}}') == frameislet ]] ||
  fail_update '选中的容器不属于 frameislet 服务'
[[ $(docker image inspect -f '{{.Os}}/{{.Architecture}} {{len .RootFS.Layers}} {{index .RootFS.Layers 0}}' "$image") == "$layer" ]] ||
  fail_update '离线镜像不匹配，请核对 1.18.0 Linux amd64 镜像'
image_id=$(docker image inspect -f '{{.Id}}' "$image")
[[ -n $image_id && $(inspect_service '{{.Config.Image}}') == "$image" && $(inspect_service '{{.Image}}') == "$image_id" ]] ||
  fail_update '当前运行镜像与本机离线镜像不同'

IFS=, read -r -a config_files <<< "$files"
[[ ${config_files[0]:-} == "$deployment/compose.team.yaml" && $files != *$'\n'* ]] ||
  fail_update '原 Compose 文件与部署目录不符'
compose=(docker compose --project-name "$project" --env-file "$deployment/.env.team")
old_dir=''
for file in "${config_files[@]}"; do
  [[ -z $old_dir && -f $file ]] || fail_update '原配置缺失或升级覆盖文件不在最后'
  if [[ $file == */compose.upgrade.yaml ]]; then
    old_dir=${file%/*}
    package=${old_dir##*/}
    [[ $package =~ ^frameislet-([0-9]+\.[0-9]+\.[0-9]+)-upgrade-from-1\.18\.0$ ]] ||
      fail_update '无法识别现有升级版本'
    previous=${BASH_REMATCH[1]}
    [[ $old_dir == "$deployment/$package" || $old_dir == "$deployment/.frameislet-updates/$package" ]] ||
      fail_update '现有升级路径不在部署目录内'
    [[ $(printf '%s\n' "$version" "$previous" | sort -V | tail -n 1) == "$version" ]] ||
      fail_update '禁止直接降级，请参考 docs/UPGRADE.md 恢复旧备份'
  else
    [[ ${file%/*} == "$deployment" && $file == *.y*ml ]] || fail_update '不支持部署目录外的 Compose 配置'
    compose+=(-f "$file")
  fi
done
old=("${compose[@]}")
if [[ -n $old_dir ]]; then old+=(-f "$old_dir/compose.upgrade.yaml"); fi
next=("${compose[@]}" -f "$target/compose.upgrade.yaml")
old_compose() { FRAMEISLET_UPGRADE_DIR="$old_dir" "${old[@]}" "$@"; }
next_compose() { FRAMEISLET_UPGRADE_DIR="$target" "${next[@]}" "$@"; }

mounts=(server shared dist/assets dist/index.html dist/mark.svg dist/frameislet-import.zip)
# Probe the actual bind address. The API requires a loopback Host for /readyz
# even if the host network listener is bound to a specific LAN address.
ready_service() {
  local id=$1 dir=$2 observed path
  [[ -n $id && $(docker inspect -f '{{.Image}} {{.State.Health.Status}}' "$id") == "$image_id healthy" ]] || return 1
  observed=$(docker inspect -f '{{range .Mounts}}{{if eq .Type "volume"}}{{println .Name .Destination .RW}}{{else}}{{println .Source .Destination .RW}}{{end}}{{end}}' "$id") || return 1
  grep -Fxq "$volume /app/data true" <<< "$observed" || return 1
  if [[ -n $dir ]]; then
    for path in "${mounts[@]}"; do
      grep -Fxq "$dir/$path /app/$path false" <<< "$observed" || return 1
    done
  fi
  docker exec "$id" node -e '
    const env=process.env, port=Number(env.PORT || 4318)
    const hostname=env.FRAMEISLET_CONTAINER==="1" ? "127.0.0.1" : env.FRAMEISLET_BIND || "127.0.0.1"
    require("node:http").get({hostname, port, path:"/readyz", headers:{Host:"127.0.0.1:"+port},
      signal:AbortSignal.timeout(8000)}, r=>process.exit(r.statusCode===200 ? 0 : 1))
      .on("error",()=>process.exit(1))'
}

[[ $(old_compose ps -q frameislet) == "$original" ]] || fail_update '现有项目未唯一对应目标容器'
ready_service "$original" "$old_dir" || fail_update '原服务未通过健康或挂载检查，未停机'
if [[ $old_dir == "$target" ]]; then
  echo "当前已运行 ${version}，健康和挂载检查通过，无需重启。"
  exit 0
fi
echo "正在校验项目 $project 及卷 ${volume}，配置顺序来自运行中的容器。"
# Process the resolved Compose JSON without logging credentials or requiring
# Node, jq or Python on the host. Compare both plans with the running service.
verify_plan() {
  local command=$1 dir=$2
  "$command" config --format json | docker exec -i "$original" node -e '
    process.on("uncaughtException",()=>process.exit(1))
    const config=JSON.parse(require("node:fs").readFileSync(0,"utf8"))
    const [name, image, network, ports, dir, ...mounts]=process.argv.slice(1)
    const service=config.services.frameislet, entries=service.volumes
    const data=entries.find(v=>v.type==="volume" && v.target==="/app/data" && !v.read_only)
    if (!data || config.volumes[data.source].name!==name || service.image!==image) process.exit(1)
    if (service.pull_policy!=="never") process.exit(1)
    if (entries.length!==(dir ? mounts.length+1 : 1)) process.exit(1)
    if ((service.network_mode || config.networks?.default?.name)!==network) process.exit(1)
    const planned=(service.ports||[]).map(v=>
      [v.target+"/"+(v.protocol||"tcp"),v.host_ip||"0.0.0.0",String(v.published)].join("|"))
    const actual=Object.entries(JSON.parse(ports)||{}).flatMap(([port,addresses])=>
      (addresses||[]).map(v=>[port,v.HostIp||"0.0.0.0",v.HostPort].join("|")))
    if (JSON.stringify(planned.sort())!==JSON.stringify(actual.sort())) process.exit(1)
    if (Object.entries(service.environment).some(([k,v])=>String(v)!==process.env[k])) process.exit(1)
    if (dir && !mounts.every(path=>entries.some(v=>v.type==="bind" && v.read_only &&
      v.source===dir+"/"+path && v.target==="/app/"+path))) process.exit(1)
  ' "$volume" "$image" "$network" "$bindings" "$dir" "${mounts[@]}"
}
verify_plan old_compose "$old_dir" && verify_plan next_compose "$target" ||
  fail_update '请核对原 .env.team 及 Compose 的网络、端口、卷、镜像和只读挂载，离线服务须设置 pull_policy: never'
# Fail before stopping if target code is unreadable by the service user.
# Compose 2.27.1 lacks run --pull. Both resolved plans require pull_policy: never.
next_compose run --rm --no-deps -T frameislet node -e '
  const fs=require("node:fs")
  for (const file of ["server/index.mjs","shared/cases.json","dist/index.html","dist/mark.svg","dist/frameislet-import.zip"])
    fs.accessSync(file, fs.constants.R_OK)
  if (!fs.readdirSync("dist/assets").length) process.exit(1)
' || fail_update '升级容器预检失败，未停机。请先查看上方 Compose 错误，若提示文件不可读再检查目录权限和 SELinux'

# Check saved jobs without reading prompts or printing users and project IDs.
docker exec "$original" node -e '
  process.on("uncaughtException",()=>process.exit(1))
  const fs=require("node:fs"), root="/app/data/team/workspaces/"
  const active={jobs:["queued","submitting","in_progress","retrying","downloading"],
    queues:["running","stopping","paused"], "image-jobs":["pending"]}
  for(const uid of fs.readdirSync(root)) for(const [kind,states] of Object.entries(active)){
    const dir=root+uid+"/"+kind+"/"
    if(!fs.existsSync(dir)) continue
    for(const file of fs.readdirSync(dir)) if(file.endsWith(".json")){
      const task=JSON.parse(fs.readFileSync(dir+file,"utf8"))
      if(states.includes(task.status)) process.exit(1)
    }
  }
' || fail_update '请先结束生成任务、处理队列或核对任务记录后再升级'
data_kb=$(docker exec "$original" du -sk /app/data/team | awk 'NR==1 {print $1}')
free_kb=$(df -Pk . | awk 'NR==2 {print $4}')
docker_root=$(docker info --format '{{.DockerRootDir}}')
if [[ -d $docker_root ]]; then
  docker_free=$(df -Pk "$docker_root" | awk 'NR==2 {print $4}')
else
  docker_free=$(docker exec "$original" df -Pk / | awk 'NR==2 {print $4}')
fi
[[ $data_kb =~ ^[1-9][0-9]*$ && $free_kb =~ ^[0-9]+$ && $docker_free =~ ^[0-9]+$ ]] &&
  (( free_kb > data_kb + data_kb / 10 + 1048576 && docker_free > 1048576 )) ||
  fail_update '备份盘需要完整团队数据大小加 10% 和 1 GiB 余量，Docker 盘需预留 1 GiB'
if [[ ${1:-} == --check ]]; then
  echo "预检通过，团队数据约 $((data_kb / 1024)) MiB，未停机。升级前请通知成员保存并等待上传、导出结束。"
  exit 0
fi

# Archive the specific inspected volume read-only. Never use compose down,
# never extract a backup over the sole copy of a workspace.
read_volume() {
  docker run --rm --pull=never --network none --cap-drop ALL --security-opt no-new-privileges:true \
    --mount "type=volume,source=$volume,target=/app/data,readonly,volume-nocopy" \
    "$image" "$@"
}
volume_digest() {
  # Tar traversal order can vary. Hash sorted names and framed metadata,
  # streaming each file with bounded memory, without exposing names to logs.
  read_volume node -e '
    process.on("uncaughtException",()=>process.exit(1))
    const fs=require("node:fs"), h=require("node:crypto").createHash("sha256")
    const buf=Buffer.alloc(1024*1024)
    function walk(path) {
      const s=fs.lstatSync(path)
      h.update(JSON.stringify([path,s.mode,s.uid,s.gid,s.size,s.mtimeMs])+"\n")
      if(s.isDirectory()) {
        for(const name of fs.readdirSync(path).sort()) walk(path+"/"+name)
      } else if(s.isFile()) {
        const fd=fs.openSync(path,"r")
        let n
        while((n=fs.readSync(fd,buf,0,buf.length,null))) h.update(buf.subarray(0,n))
        fs.closeSync(fd)
      } else process.exit(1)
    }
    walk("/app/data/team")
    console.log(h.digest("hex"))'
}
backup_root=$deployment/.frameislet-backups
[[ ! -L $backup_root ]] || fail_update '备份目录不能是符号链接'
mkdir -p "$backup_root"
backup=$(mktemp -d "$backup_root/$version.XXXXXXXX")
mkdir "$backup/config"
for file in .env.team "${config_files[@]}" start*.sh; do
  if [[ -f $file ]]; then cp "$file" "$backup/config/"; fi
done
printf '%s\n' "$project" "$volume" "$files" "$old_dir" > "$backup/deployment.txt"
up_args=(up -d --no-build --pull never --no-deps --wait --wait-timeout 120 frameislet)
phase=before_switch
recover_update() {
  local result=$? current
  trap - EXIT
  trap '' HUP INT TERM
  echo "升级中断，备份目录 $backup" >&2
  if [[ $phase == switched ]]; then
    # An unsuccessful health check may still leave the new version serving
    # traffic. Stop it and verify no data changed before running old code.
    if ! next_compose stop frameislet ||
       ! current=$(volume_digest) || [[ $current != "$before" ]]; then
      echo '无法确认团队卷仍与备份一致，已阻止自动降级。请核对服务状态，按 docs/UPGRADE.md 从备份恢复到新卷。' >&2
      exit 1
    fi
  fi
  if old_compose "${up_args[@]}" && ready_service "$(old_compose ps -q frameislet)" "$old_dir"; then
    echo '已恢复原服务并通过健康检查。' >&2
  else
    echo '原服务未能恢复，请根据备份中的 deployment.txt 检查原配置和容器日志。' >&2
  fi
  exit "$result"
}
[[ $(old_compose ps -q frameislet) == "$original" ]] || fail_update '运行容器已变化，请重试'
trap recover_update EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
echo "停止旧服务并备份数据到 $backup"
old_compose stop frameislet
read_volume tar -C /app/data -cf - team | gzip -1 > "$backup/team.tar.gz.part"
gzip -dc "$backup/team.tar.gz.part" | tar -tf - > "$backup/files.txt"
grep -Fxq 'team/.frameislet-accounts.json' "$backup/files.txt" &&
  grep -Fxq 'team/workspaces/' "$backup/files.txt" || fail_update '备份缺少账号或工作区'
before=$(volume_digest)
[[ $before =~ ^[a-f0-9]{64}$ ]] || fail_update '未能核对团队卷数据'
mv "$backup/team.tar.gz.part" "$backup/team.tar.gz"
(cd "$backup" && "${checksum[@]}" team.tar.gz > team.tar.gz.sha256 && "${checksum[@]}" -c team.tar.gz.sha256)
phase=switched
echo "备份校验通过，正在启动帧屿 $version"
next_compose "${up_args[@]}"
ready_service "$(next_compose ps -q frameislet)" "$target" || fail_update '新服务健康或挂载检查失败'
trap - EXIT HUP INT TERM
echo "已更新至 ${version}，原数据卷保持不变。请重新登录，保留升级目录，妥善转存备份。"
