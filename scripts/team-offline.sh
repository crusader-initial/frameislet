#!/usr/bin/env bash
# Download the pinned, self-contained Linux x86_64 Docker release.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
case "${1:-}" in ""|--check|--download-only) ;; *) echo '用法 bash scripts/team-offline.sh [--check|--download-only]' >&2; exit 2 ;; esac
version=1.18.0
expected=6fc4cb25264cf6174a17cc6aaeb710254b4bc8a1b3ee109dafa8c58ca59a8019
name=frameislet-$version-linux-amd64
archive=$name.tar.gz
url="https://github.com/crusader-initial/frameislet/releases/download/v$version/$archive"
mkdir -p output/team-offline
cd output/team-offline
verify() {
  local got
  if command -v sha256sum >/dev/null; then got=$(sha256sum "$1")
  else got=$(shasum -a 256 "$1"); fi
  [[ "${got%% *}" == "$expected" ]] || { echo "SHA-256 校验失败，未执行 $1。请检查下载来源和文件完整性。" >&2; return 1; }
}
if [[ ! -f "$archive" ]]; then
  part=$(mktemp "./$archive.XXXXXX")
  trap 'rm -f -- "$part"' EXIT
  echo "正在获取 $url"
  curl -qfsSL --proto '=https' --proto-redir '=https' --connect-timeout 15 --retry 2 -o "$part" "$url"
  verify "$part"
  mv "$part" "$archive"
  trap - EXIT
fi
verify "$archive"
echo "已校验 output/team-offline/$archive"
if [[ "${1:-}" == --download-only ]]; then exit 0; fi
# Keep the local .env.team across restarts. The release only ships an example.
tar -xzf "$archive"
cd "$name"
echo "部署目录为 $PWD"
exec bash start.sh "$@"
