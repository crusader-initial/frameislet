#!/bin/zsh
unsetopt BG_NICE
set -e
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
  source "$HOME/.nvm/nvm.sh"
fi
if ! command -v npm >/dev/null || ! command -v node >/dev/null; then
  echo '请先安装 Node.js 20.19 或更新版本'
  exit 1
fi
if ! node --env-file-if-exists=.env -e 'process.exit(Number(process.versions.node.split(".")[0])>=20?0:1)' 2>/dev/null; then
  echo '需要支持 --env-file-if-exists 的 Node.js 20.19 或更新版本'
  exit 1
fi
port=$(node --env-file-if-exists=.env -p 'Number(process.env.PORT || 4318)' 2>/dev/null)
url="http://127.0.0.1:$port"
if curl -q --noproxy '*' -fsS --max-time 2 "$url/api/state" 2>/dev/null | grep -q '"projects"'; then
  open "$url"
  exit 0
fi
if [[ ! -d node_modules ]]; then
  npm ci
fi
if [[ ! -f dist/index.html ]]; then
  npm run build
fi
echo "画布将打开在 $url"
echo "保留当前终端窗口即可使用。按 Control+C 停止本地服务。"
(
  for attempt in {1..45}; do
    if curl -q --noproxy '*' -fsS --max-time 2 "$url/api/state" 2>/dev/null | grep -q '"projects"'; then
      open "$url"
      break
    fi
    sleep 1
  done
) &
exec npm start
