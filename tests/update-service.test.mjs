import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const script = resolve('scripts/update-service.sh')
const paths = [
  'server',
  'shared',
  'dist/assets',
  'dist/index.html',
  'dist/mark.svg',
  'dist/frameislet-import.zip',
]
const layer = 'linux/amd64 1 sha256:5c57186e5d77161377d4155969c36f973347d915f1e9982d8428ea74211e55d0'
const image = 'frameislet-pilot:1.18.0-amd64'

// Never contact a daemon. Compose emits synthetic JSON. Run the updater's
// actual Node validators against test data, including the rollback digest.
const mock = `#!/usr/bin/env bash
set -eu
state=$(cat state)
dir=$PRIOR
if [[ $state == new ]]; then dir=$DEST; fi
case "$1" in
 volume) echo existing;;
 image)
  if [[ $4 == *RootFS* ]]; then
    if [[ $FAULT == layer ]]; then echo unknown; else echo "$LAYER"; fi
  else echo image-id; fi ;;
 inspect)
  case "$3" in
    *config_files*) echo "$FILES";;
    *compose.project*) echo test-project;;
    *compose.service*) echo frameislet;;
    *NetworkMode*) echo "$NETWORK";;
    *PortBindings*) echo "$BINDINGS";;
    *Config.Image*) echo "$IMAGE";;
    *State.Health*) echo 'image-id healthy';;
    *Image*) echo image-id;;
    *Id*) echo "$state";;
    *println*)
      echo "existing /app/data true"
      if [[ -n $dir ]]; then
        for path in $PATHS; do
          if [[ $state == new && $FAULT == mount && $path == server ]]; then continue; fi
          echo "$dir/$path /app/$path false"
        done
      fi ;;
    *Mounts*) echo existing;;
    *) exit 90;;
  esac ;;
 info) echo "$PWD";;
 exec)
   shift
   if [[ $1 == -i ]]; then shift; fi
   shift
   if [[ $1 == du ]]; then echo '1024 team'; exit; fi
   if [[ $3 == *node:http* ]]; then
     if [[ $state == new && $FAULT == health ]]; then exit 1; fi
     exit
   fi
   if [[ $3 == *workspaces* ]]; then
     node -e "$(echo "$3" | sed 's|/app/data/team|team|g')"
   else
     "$@"
   fi ;;
 run)
   [[ "$*" == *readonly* && "$*" == *"source=existing,"* ]] || exit 94
   while [[ "$1" != "$IMAGE" ]]; do shift; done
   if [[ "$2" == node ]]; then
     node -e "$(echo "$4" | sed 's|/app/data/team|team|g')"
   elif [[ $FAULT == archive ]]; then exit 1
   else tar -cf - team
   fi ;;
 compose)
   echo "$* [$FRAMEISLET_UPGRADE_DIR]" >>log
   [[ "$*" == *"--project-name test-project --env-file $PWD/.env.team"* ]] || exit 95
   if [[ "$*" == *' ps -q '* ]]; then echo "$state"
   elif [[ "$*" == *' config --format json'* ]]; then
      if [[ "$FRAMEISLET_UPGRADE_DIR" == "$DEST" ]]; then cat new.json; else cat old.json; fi
   elif [[ "$*" == *' run '* ]]; then
      if [[ "$*" == *"--pull"* ]]; then echo "unknown flag: --pull" >&2; exit 1; fi
      [[ "$*" == *"node -e"* ]] || exit 96
   elif [[ "$*" == *' stop frameislet'* ]]; then :
   elif [[ "$*" == *' up -d '* ]]; then
     [[ "$*" == *"--no-build --pull never"* && "$*" == *"--wait"* ]] || exit 97
     if [[ "$FRAMEISLET_UPGRADE_DIR" == "$DEST" ]]; then
       echo new >state
       if [[ $FAULT == changed ]]; then echo new-data >team/change; exit 1; fi
       if [[ $FAULT == launch ]]; then exit 1; fi
     else echo old >state; fi
   else exit 98; fi ;;
 *) exit 99;;
esac
`
function scenario(t, fault = '', prior = '', host = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'frameislet-update-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const kit = (v) => join(root, '.frameislet-updates', 'frameislet-' + v + '-upgrade-from-1.18.0')
  const dest = kit('1.19.0')
  const previous = prior ? kit(prior) : ''
  const files = ['compose.team.yaml', ...(host ? ['host.yaml', 'lan.yaml'] : [])].map((f) => join(root, f))
  if (previous) files.push(join(previous, 'compose.upgrade.yaml'))
  function write(file, contents = '') {
    writeFileSync(join(root, file), contents)
  }
  mkdirSync(dest, { recursive: true })
  if (previous) mkdirSync(previous, { recursive: true })
  for (const file of [...files, join(dest, 'compose.upgrade.yaml')]) writeFileSync(file, '')
  if (!host) write('host.yaml')
  mkdirSync(join(root, 'team/workspaces/test/jobs'), { recursive: true })
  write('team/.frameislet-accounts.json', '{}')
  if (fault === 'busy') write('team/workspaces/test/jobs/run.json', JSON.stringify({ status: 'in_progress' }))
  write('.env.team', 'sample-private-setting')
  write('state', 'old')
  write('log')
  writeFileSync(join(root, 'docker'), mock, { mode: 0o700 })
  for (const [file, dir] of [
    ['old', previous],
    ['new', dest],
  ]) {
    const entries = [{ type: 'volume', source: 'team-data', target: '/app/data' }]
    if (dir)
      for (const p of paths)
        entries.push({ type: 'bind', source: dir + '/' + p, target: '/app/' + p, read_only: true })
    const name = fault === 'volume' && file === 'new' ? 'other' : 'existing'
    write(
      file + '.json',
      JSON.stringify({
        volumes: { 'team-data': { name } },
        networks: { default: { name: 'test-project_default' } },
        services: {
          frameislet: {
            image,
            pull_policy: fault === 'pull-' + file ? (file === 'old' ? undefined : 'always') : 'never',
            environment: {},
            volumes: entries,
            network_mode: host ? 'host' : undefined,
            ports: host ? [] : [{ target: 4318, published: '4318', host_ip: '127.0.0.1' }],
          },
        },
      }),
    )
  }
  return {
    root,
    dest,
    previous,
    run(...args) {
      const result = spawnSync('bash', [script, ...args], {
        cwd: root,
        encoding: 'utf8',
        timeout: 30000,
        env: {
          PATH: root + ':' + process.env.PATH,
          FAULT: fault,
          DEST: dest,
          PRIOR: previous,
          PATHS: paths.join(' '),
          NETWORK: host ? 'host' : 'test-project_default',
          BINDINGS:
            host && fault !== 'port'
              ? 'null'
              : JSON.stringify({ '4318/tcp': [{ HostIp: '127.0.0.1', HostPort: '4318' }] }),
          FILES: files.join(','),
          IMAGE: image,
          LAYER: layer,
          FRAMEISLET_CONTAINER: 'studio',
          FRAMEISLET_UPGRADE_DIR: dest,
          FRAMEISLET_DEPLOY_DIR: root,
          FRAMEISLET_UPDATE_VERSION: '1.19.0',
        },
      })
      if (result.error) throw result.error
      const output = result.stdout + result.stderr
      assert.doesNotMatch(output, /sample-private-setting/)
      return {
        status: result.status,
        output,
        log: readFileSync(join(root, 'log'), 'utf8'),
        state: readFileSync(join(root, 'state'), 'utf8').trim(),
      }
    },
  }
}
test('预检保留已启用的 host 和 LAN 顺序，无停机、无备份，忽略未使用的配置', (t) => {
  for (const host of [true, false]) {
    const { run } = scenario(t, '', '', host)
    const { status, output, log } = run('--check')
    assert.equal(status, 0, output)
    assert.match(log, / run --rm --no-deps -T frameislet node -e /)
    assert.doesNotMatch(log, / stop | up -d /)
    if (host) assert.match(log, /compose.team.yaml -f .*host.yaml -f .*lan.yaml -f .*compose.upgrade.yaml/)
    else assert.doesNotMatch(log, /host.yaml|lan.yaml/)
  }
})
test('离线升级在原配置或升级配置没有明确禁止拉取时跳过预检容器并保留原服务', (t) => {
  for (const fault of ['pull-old', 'pull-new']) {
    const { status, output, log } = scenario(t, fault).run()
    assert.notEqual(status, 0, output)
    assert.match(output, /pull_policy: never/)
    assert.doesNotMatch(log, / run | stop | up -d /)
  }
})
test('更新复用原卷，留下私有备份和校验文件，同版本不重启', (t) => {
  const { root, run } = scenario(t)
  const { status, output, log, state } = run()
  assert.equal(status, 0, output)
  assert.equal(state, 'new')
  assert.match(log, / stop frameislet[\s\S]* up -d /)
  const base = join(root, '.frameislet-backups')
  const backup = join(base, readdirSync(base)[0])
  assert.equal(statSync(backup).mode & 0o077, 0)
  assert.ok(statSync(join(backup, 'team.tar.gz')).size)
  assert.match(readFileSync(join(backup, 'team.tar.gz.sha256'), 'utf8'), /team.tar.gz/)
  assert.ok(statSync(join(backup, 'config', '.env.team')).size)
  const repeated = scenario(t, '', '1.19.0').run()
  assert.equal(repeated.status, 0, repeated.output)
  assert.doesNotMatch(repeated.log, / stop | up -d /)
})
test('镜像、卷或端口不符，存在活动任务或尝试降级时都不停止旧服务', (t) => {
  for (const fault of ['layer', 'volume', 'port', 'busy', 'downgrade']) {
    const { status, log, output } = scenario(t, fault, fault === 'downgrade' ? '1.20.0' : '').run()
    assert.notEqual(status, 0, output)
    assert.doesNotMatch(log, / stop | up -d /)
  }
})
test('备份、启动、健康检查或挂载失败均恢复旧配置，替换已有增量时仍用原路径回滚', (t) => {
  for (const fault of ['archive', 'launch', 'health', 'mount']) {
    const { run, previous } = scenario(t, fault, '1.18.9')
    const { status, log, output, state } = run()
    assert.notEqual(status, 0, output)
    assert.equal(state, 'old')
    assert.match(output, /已恢复原服务/)
    assert.ok(
      log
        .split('\n')
        .filter((l) => l.includes(' up -d '))
        .at(-1)
        .endsWith('[' + previous + ']'),
    )
  }
})
test('启动失败且团队卷已发生变化时保留数据并禁止旧版直接打开', (t) => {
  const { run, root } = scenario(t, 'changed')
  const { status, log, output } = run()
  assert.notEqual(status, 0, output)
  assert.match(output, /已阻止自动降级/)
  assert.equal(log.split(' up -d ').length, 2)
  assert.ok(statSync(join(root, 'team/change')).size)
})
