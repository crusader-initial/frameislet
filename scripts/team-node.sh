#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
if [[ ! -f .env.team ]]; then
  cp .env.team.example .env.team
  echo '已创建 .env.team，请按 docs/TEAM.md 填写访问地址、模型地址和数据目录后再启动。'
  exit 1
fi
if [[ ! -f dist/index.html || ! -d node_modules/express ]]; then
  echo '缺少运行依赖或前端。请解压完整运行包，或在干净的源码目录中执行 npm ci 和 npm run build。'
  exit 1
fi
for tool in node ffmpeg ffprobe; do
  command -v "$tool" >/dev/null || { echo "请先安装 $tool"; exit 1; }
done
export FRAMEISLET_MODE=team FRAMEISLET_CONTAINER=0
# Initialize in a short-lived process so no interactive password is inherited
# by the HTTP server, FFmpeg or other long-running children.
if node --env-file=.env.team --input-type=module -e '
  import {existsSync} from "node:fs"
  import {resolve} from "node:path"
  const env = process.env
  if (!env.FRAMEISLET_ORIGINS || env.FRAMEISLET_ORIGINS.includes("https://frames.example.org")) {
    console.error("请先在 .env.team 中设置实际的 FRAMEISLET_ORIGINS")
    process.exit(1)
  }
  if (!env.FRAMEISLET_ADMIN_PASSWORD && !env.FRAMEISLET_ADMIN_PASSWORD_FILE &&
      !existsSync(resolve(env.H3_DATA || "data", "team", ".frameislet-accounts.json"))) process.exit(3)
'; then
  :
else
  result=$?
  if [[ "$result" != 3 ]]; then exit "$result"; fi
  IFS= read -r -s -p '首次管理员密码（12–128 字符，字母、数字、符号至少两类）: ' FRAMEISLET_ADMIN_PASSWORD
  printf '\n'
  IFS= read -r -s -p '确认管理员密码: ' confirmation
  printf '\n'
  if [[ -z "$FRAMEISLET_ADMIN_PASSWORD" || "$FRAMEISLET_ADMIN_PASSWORD" != "$confirmation" ]]; then
    echo '密码为空或两次输入不一致。'
    exit 1
  fi
  unset confirmation
  export FRAMEISLET_ADMIN_PASSWORD
fi
node --env-file=.env.team --input-type=module -e '
  import {resolve} from "node:path"
  import {createAccounts} from "./server/accounts.mjs"
  createAccounts(resolve(process.env.H3_DATA || "data", "team"))
'
export FRAMEISLET_ADMIN_PASSWORD='' FRAMEISLET_ADMIN_PASSWORD_FILE=''
exec node --env-file=.env.team --input-type=module -e '
  const env = process.env
  if (env.FRAMEISLET_MODEL_URL) env.H3_BASE = env.FRAMEISLET_MODEL_URL
  await import("./server/index.mjs")
'
