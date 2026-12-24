#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
if [[ ! -f .env.team ]]; then
  cp .env.team.example .env.team
  echo '已创建 .env.team。请先填写访问地址和模型地址，再运行本脚本。'
  exit 1
fi
if grep -q '^FRAMEISLET_ORIGINS=https://frames.example.org$' .env.team; then
  echo '请先在 .env.team 设置 FRAMEISLET_ORIGINS，参考 docs/TEAM.md。'
  exit 1
fi
compose=(docker compose --env-file .env.team -f compose.team.yaml)
"${compose[@]}" config --quiet
if [[ "${FRAMEISLET_SKIP_BUILD:-0}" != 1 ]]; then
  "${compose[@]}" build
fi
# Only a one-off process gets the bootstrap secret. The normal server can
# start without it afterwards and never overwrites an existing account file.
if "${compose[@]}" run --rm --no-deps -T frameislet node -e "process.exit(require('node:fs').existsSync('/app/data/team/.frameislet-accounts.json')?0:3)"; then
  echo '检测到已有团队账号，沿用原设置。'
else
  result=$?
  if [[ "$result" != 3 ]]; then exit "$result"; fi
  if [[ -z "${FRAMEISLET_ADMIN_PASSWORD:-}" ]]; then
    IFS= read -r -s -p '首次管理员密码（12–128 字符，字母、数字、符号至少两类）: ' FRAMEISLET_ADMIN_PASSWORD
    printf '\n'
    IFS= read -r -s -p '确认管理员密码: ' confirmation
    printf '\n'
    if [[ -z "$FRAMEISLET_ADMIN_PASSWORD" || "$FRAMEISLET_ADMIN_PASSWORD" != "$confirmation" ]]; then
      echo '密码为空或两次输入不一致。'
      exit 1
    fi
    unset confirmation
  fi
  export FRAMEISLET_ADMIN_PASSWORD
  "${compose[@]}" run --rm --no-deps -T frameislet node --input-type=module -e "import {createAccounts} from './server/accounts.mjs';createAccounts('/app/data/team')"
fi
export FRAMEISLET_ADMIN_PASSWORD=''
"${compose[@]}" up -d --no-build --wait --wait-timeout 120
"${compose[@]}" ps
