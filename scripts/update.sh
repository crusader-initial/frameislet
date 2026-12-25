#!/usr/bin/env bash
# Release-pinned updater for the official 1.18.0 linux/amd64 offline team image.
set -euo pipefail
umask 077
die() { echo "未完成 · $*" >&2; exit 1; }
version=1.25.0
expected=d89903a88e152b4485752f5f6bc1838b85ec0b7357048d76de8a26bf773cd261
kit=frameislet-$version-upgrade-from-1.18.0
archive=$kit.tar.gz
url="https://github.com/crusader-initial/frameislet/releases/download/v$version/$archive"
usage='用法 bash scripts/update.sh [--check | --download-only | --help]'
[[ $# -le 1 ]] || die "$usage"
mode=${1:-}
case "$mode" in
  --help|-h) echo "$usage"; echo '默认停机备份后升级。--check 预检不停机。--download-only 仅缓存升级包。'; exit 0 ;;
  --download-only|--check|'') ;;
  *) die "$usage" ;;
esac
base=$(cd "$(dirname "$0")/.." && pwd -P)
cache=$base/output/team-offline
export FRAMEISLET_UPDATE_VERSION=$version
export FRAMEISLET_CONTAINER=${FRAMEISLET_CONTAINER:-frameislet-team-frameislet-1}
[[ "$FRAMEISLET_CONTAINER" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || die '容器名无效'
unset FRAMEISLET_ADMIN_PASSWORD
for util in tar sha256sum flock mktemp diff; do
  command -v "$util" >/dev/null || die "缺少命令 $util"
done
if [[ "$mode" != --download-only ]]; then
  deploy=${FRAMEISLET_DEPLOY_DIR:-$cache/frameislet-1.18.0-linux-amd64}
  [[ -f "$deploy/.env.team" && -f "$deploy/compose.team.yaml" ]] ||
    die '找不到离线部署。请设置 FRAMEISLET_DEPLOY_DIR 指向原部署目录。'
  FRAMEISLET_DEPLOY_DIR=$(cd "$deploy" && pwd -P)
  export FRAMEISLET_DEPLOY_DIR
  command -v docker >/dev/null && docker inspect -f '{{.State.Running}}' "$FRAMEISLET_CONTAINER" | grep -qx true ||
    die '请用原部署的 Docker 权限执行，并确认原容器正在运行。自定义容器名请设置 FRAMEISLET_CONTAINER。'
  [[ -f "$base/scripts/update-service.sh" ]] || die '缺少更新脚本，请先获取完整版本。'
  exec 8<"$FRAMEISLET_DEPLOY_DIR"
  flock -n 8 || die '另一个更新进程正在使用此部署。'
fi

mkdir -p "$cache"
cd "$cache"
exec 9<.
flock -n 9 || die '下载目录正在被其他更新进程使用。'
partial=$archive.part
for file in "$archive" "$partial"; do
  [[ ! -L "$file" && ( ! -e "$file" || -f "$file" ) ]] || die "缓存路径异常 $file"
done
valid() {
  local hash
  [[ -f "$1" ]] && hash=$(sha256sum "$1") && [[ ${hash%% *} == "$expected" ]]
}
# Retain rejected downloads separately. Never append to an unverified final file.
reject() {
  local saved
  saved=$(mktemp "$archive.invalid.XXXXXX")
  mv "$1" "$saved"
  echo "校验不符，已留存 $saved" >&2
}
download() {
  local attempt code
  if valid "$archive"; then return 0; fi
  if [[ -f "$archive" ]]; then reject "$archive"; fi
  if valid "$partial"; then mv "$partial" "$archive"; return 0; fi
  command -v curl >/dev/null || die '缺少 curl。也可将官方升级包放到 output/team-offline/ 后重试。'
  for attempt in 1 2 3 4 5; do
    echo "正在下载 v$version · 第 $attempt 次，支持断点续传"
    code=0
    curl -qfL --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 300 \
      --speed-time 45 --speed-limit 256 --max-filesize 16777216 -C - -o "$partial" "$url" || code=$?
    if valid "$partial"; then mv "$partial" "$archive"; return 0; fi
    # curl 7.29 may see HTTP 416 or a server ignoring Range. Restart once
    # a completed transfer fails verification, or the range is unusable.
    if [[ -s "$partial" && ( $code == 0 || $code == 22 || $code == 33 || $code == 36 ) ]]; then
      reject "$partial"
    fi
    if [[ $attempt != 5 ]]; then sleep "$attempt"; fi
  done
  die "下载或校验未完成，原服务未变。重新执行可续传，也可手动下载 $url 到 $cache"
}
download
valid "$archive" || die '升级包 SHA-256 校验未通过。'
echo "通过 · 目标 v$version · $cache/$archive"
if [[ "$mode" == --download-only ]]; then exit 0; fi

# Check the pinned archive before extraction, then verify every entry.
root=$FRAMEISLET_DEPLOY_DIR/.frameislet-updates
[[ ! -L "$root" ]] || die '升级根目录不能为符号链接'
mkdir -p "$root"
temp=$(mktemp -d "$root/.stage.XXXXXXXX")
trap 'rm -rf -- "$temp"' EXIT
(umask 022 && tar --no-same-owner -xzf "$archive" -C "$temp")
candidate=$temp/$kit
[[ -f "$candidate/compose.upgrade.yaml" && -f "$candidate/SHA256SUMS" ]] || die '升级包结构不完整'
(cd "$candidate" && sha256sum -c SHA256SUMS >/dev/null) || die '包内文件校验失败'
target=$root/$kit
if [[ -e "$target" || -L "$target" ]]; then
  [[ -d "$target" && ! -L "$target" ]] &&
    [[ -z "$(find "$target" ! -type d ! -type f -print -quit)" ]] &&
    diff -qr "$candidate" "$target" >/dev/null ||
    die '已解压的同版本目录内容不符，为保护正在运行的服务已停止。'
else
  mv "$candidate" "$target"
fi
export FRAMEISLET_UPGRADE_DIR=$target
flock -u 9
exec 9<&-
cd "$FRAMEISLET_DEPLOY_DIR"
bash "$base/scripts/update-service.sh" "$@"
