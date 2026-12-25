import { ChannelSummary, type Channels } from './ChannelCosts'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  ChevronLeft,
  CircleCheck,
  Eye,
  EyeOff,
  Gauge,
  KeyRound,
  Languages,
  LoaderCircle,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Share2,
  UserRound,
  UsersRound,
  X,
} from 'lucide-react'
import { api, type Health, type Project } from './model'
import { externalVideo } from './VideoChoice'
import { t, language, languageKey, statusLabel } from './language'
import { team, type TeamUser } from './team'
import { DiskSpace, diskBytes as bytes } from './DiskSpace'

type Person = Pick<TeamUser, 'id' | 'username'>
type Share = NonNullable<typeof team.share>
type Shares = { incoming: Share[]; outgoing: (Share & { memberId: string; member: string })[] }
type Member = TeamUser & { quotaMiB: number }
type Users = { users: Member[] }
type Quota = { usedBytes: number; limitBytes: number | null; availableBytes: number | null }
type Usage = {
  slots: number
  active: number
  waiting: number
  users: (Person & {
    total: number
    completed: number
    failed: number
    seconds: number
    active: number
    waiting: number
    channels?: Channels
    quota: Quota
    position?: number
  })[]
}
export type TeamTab = 'shares' | 'members' | 'usage' | 'account' | 'model'
type Action = { busy: boolean; run: (fn: () => Promise<string | void>) => void }
type Workspace = { flush: () => Promise<number> }
type Props = Workspace & {
  initial: TeamTab
  projectId: string
  projects: Project[]
  close: () => void
  health?: Health
  settings: () => void
  chooseVideo: () => void
}

const passwordNote = t(
  '密码为 12–128 个字符，至少包含字母、数字和符号中的两类。',
  'Use 12–128 characters and at least two of letters, numbers and symbols.',
)
const roleName = (v: TeamUser['role']) => (v === 'admin' ? t('管理员', 'Admin') : t('成员', 'Member'))
const permissionName = (v: Share['permission']) =>
  v === 'edit' ? t('可编辑', 'Can edit') : t('仅查看', 'View only')
const reason = (err: unknown) =>
  err instanceof Error && !(err instanceof TypeError)
    ? statusLabel(err.message)
    : t('连接失败，请检查网络后重试。', 'Cannot connect. Check your network and try again.')
const field = (form: HTMLFormElement, name: string) => String(new FormData(form).get(name) ?? '')

function Password({ text, name, create = false }: { text: string; name: string; create?: boolean }) {
  const [show, toggle] = useState(false)
  const current = 'current-password'
  return (
    <label className="tm-field">
      {text}
      <span className="tm-secret">
        <input
          name={name}
          aria-label={text}
          required
          type={show ? 'text' : 'password'}
          maxLength={256}
          autoComplete={create ? 'new-password' : current}
        />
        <button
          type="button"
          aria-label={show ? t('隐藏密码', 'Hide password') : t('显示密码', 'Show password')}
          aria-pressed={show}
          onClick={() => toggle(!show)}
        >
          {show ? <EyeOff /> : <Eye />}
        </button>
      </span>
    </label>
  )
}
function Username({ create = false }: { create?: boolean }) {
  return (
    <label className="tm-field">
      {t('账号', 'Username')}
      <input
        name="username"
        required
        maxLength={96}
        autoComplete={create ? 'off' : 'username'}
        autoCapitalize="none"
        spellCheck={false}
        placeholder={
          create
            ? t('2–48 位文字、数字或 ._-', '2–48 letters, numbers or ._-')
            : t('输入团队账号', 'Team username')
        }
      />
    </label>
  )
}

export function Login() {
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    fail('')
    wait(true)
    try {
      await api('team/login', { username: field(form, 'username').trim(), password: field(form, 'password') })
      form.reset()
      const invite = new URLSearchParams(location.search).get('share')
      location.replace(invite ? '/?share=' + encodeURIComponent(invite) : '/')
    } catch (e) {
      fail(reason(e))
      wait(false)
    }
  }
  return (
    <main className="tm-login">
      <div className="tm-login-inner">
        <div className="tm-wordmark">
          <img src="/mark.svg" alt="" />
          FrameIslet
          <button
            onClick={() => {
              localStorage.setItem(languageKey, language === 'en' ? 'zh' : 'en')
              location.reload()
            }}
          >
            <Languages />
            {t('English', '简体中文')}
          </button>
        </div>
        <form onSubmit={login}>
          <h1>{t('登录团队工作区', 'Sign in to your workspace')}</h1>
          <p>
            {t(
              '使用管理员分配的账号，进入你的画布与共享项目。',
              'Use the account supplied by your administrator to access personal and shared projects.',
            )}
          </p>
          <Username />
          <Password name="password" text={t('密码', 'Password')} />
          {error && (
            <div className="tm-alert" role="alert">
              {error}
            </div>
          )}
          <button className="primary" disabled={busy}>
            {busy ? (
              <>
                <LoaderCircle className="spin" />
                {t('正在登录', 'Signing in')}
              </>
            ) : (
              <>
                {t('登录', 'Sign in')}
                <ArrowRight />
              </>
            )}
          </button>
        </form>
        <small>
          {t('忘记密码？请联系团队管理员重置。', 'Forgot your password? Ask your administrator to reset it.')}
        </small>
      </div>
    </main>
  )
}

function useRows<T>(read: () => Promise<T>, interval?: number) {
  const [data, write] = useState<T>()
  const [error, fail] = useState('')
  const [tick, retry] = useState(0)
  const query = useRef(read)
  useEffect(() => {
    let gone = false
    let timer = 0
    async function update() {
      try {
        const rows = await query.current()
        if (!gone) {
          write(rows)
          fail('')
        }
      } catch (e) {
        if (!gone) fail(reason(e))
      }
      if (!gone && interval) timer = window.setTimeout(update, interval)
    }
    void update()
    return () => {
      gone = true
      window.clearTimeout(timer)
    }
  }, [tick, interval])
  const info = error ? (
    <div className="tm-alert" role="alert">
      {error}
      <button
        type="button"
        className="minor"
        onClick={() => {
          fail('')
          retry(tick + 1)
        }}
      >
        <RefreshCw />
        {t('重试', 'Retry')}
      </button>
    </div>
  ) : !data ? (
    <div className="tm-empty" role="status">
      <LoaderCircle className="spin" />
      {t('正在加载', 'Loading')}
    </div>
  ) : null
  return { data, write, info }
}

function duration(seconds: number) {
  const n = Math.round(seconds)
  if (n < 60) return n + t(' 秒', 's')
  if (n < 3600) return Math.floor(n / 60) + t(' 分 ', 'm ') + (n % 60) + t(' 秒', 's')
  return Math.floor(n / 3600) + t(' 小时 ', 'h ') + (Math.floor(n / 60) % 60) + t(' 分', 'm')
}

function QuotaUsage({ quota }: { quota: Quota }) {
  const { usedBytes, limitBytes, availableBytes } = quota
  return (
    <div className="tm-quota">
      <small>
        {t('个人素材配额', 'Personal media quota')} {bytes(usedBytes)} /{' '}
        {limitBytes ? bytes(limitBytes) : t('不限额', 'Unlimited')}
      </small>
      {limitBytes && (
        <>
          <progress
            value={Math.min(usedBytes, limitBytes)}
            max={limitBytes}
            aria-label={t('素材配额使用情况', 'Media quota used')}
          />
          <small>
            {availableBytes === 0
              ? t('配额已用完', 'Quota reached')
              : bytes(availableBytes ?? 0) + t(' 可用', ' free')}
          </small>
        </>
      )}
    </div>
  )
}

function UsagePanel() {
  const { data, info } = useRows(() => api<Usage>('team/usage'), 5000)
  const me = data?.users.find((u) => u.id === team.user?.id)
  return (
    <>
      <DiskSpace />
      {info}
      {data && (
        <>
          <div className="tm-metrics">
            <div>
              <small>{t('团队并发', 'Team slots')}</small>
              <b>
                {data.active} / {data.slots}
              </b>
            </div>
            <div>
              <small>{t('团队排队', 'Team waiting')}</small>
              <b>{data.waiting}</b>
            </div>
            <div>
              <small>{t('我的任务', 'My jobs')}</small>
              <b>{me?.total ?? 0}</b>
            </div>
          </div>
          {me?.position !== undefined && (
            <p className="tm-status">
              {t('我的下一个任务在团队队列中排第 ', 'Your next job is number ')}
              {me.position}
              {t(' 位，空出名额后自动开始。', ' in the queue. It starts automatically when a slot opens.')}
            </p>
          )}
          <h3>{team.user?.role === 'admin' ? t('成员用量', 'Member usage') : t('我的用量', 'My usage')}</h3>
          <p>
            {t(
              '每 5 秒刷新。任务数统计已获得名额的图像和视频任务。用时包含运行中的任务，不计团队排队时间。',
              'Updates every 5 seconds. Totals count image and video jobs that started. Time includes active jobs and excludes team queue waits.',
            )}
          </p>
          <div className="tm-table">
            {data.users.map((u) => (
              <div className="tm-person" key={u.id}>
                <strong>
                  {u.username}
                  {u.id === team.user?.id && <small>{t('（我）', ' (me)')}</small>}
                </strong>
                <dl>
                  {[
                    [t('全部', 'Total'), u.total],
                    [t('完成', 'Done'), u.completed],
                    [t('失败', 'Failed'), u.failed],
                    [t('运行中', 'Active'), u.active],
                    [t('排队', 'Waiting'), u.waiting],
                    [t('用时', 'Time'), duration(u.seconds)],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
                {u.channels && <ChannelSummary channels={u.channels} />}
                {u.quota && <QuotaUsage quota={u.quota} />}
              </div>
            ))}
            {!data.users.length && <div className="tm-empty">{t('暂无生成记录', 'No jobs yet')}</div>}
          </div>
        </>
      )}
    </>
  )
}

function Sharing({
  projects,
  projectId,
  flush,
  run,
  busy,
}: { projects: Project[]; projectId: string } & Workspace & Action) {
  const [projectIdNow, pickProject] = useState(projectId)
  const [memberId, pickMember] = useState('')
  const [permission, change] = useState<Share['permission']>('view')
  const { data, info, write } = useRows(async () => {
    const [list, shares] = await Promise.all([
      api<{ members: Person[] }>('team/members'),
      api<Shares>('team/shares'),
    ])
    return { ...list, ...shares }
  })
  if (!data) return info
  const grants = data.outgoing.filter((s) => s.projectId === projectIdNow)
  const selected = grants.find((s) => s.memberId === memberId)
  function update(id: string, perm: 'view' | 'edit' | 'none') {
    if (!data) return
    run(async () => {
      await flush()
      const result = await api<Shares>('team/shares', {
        projectId: projectIdNow,
        memberId: id,
        permission: perm,
      })
      write({ ...data, ...result })
      pickMember('')
      change('view')
      return perm === 'none'
        ? t('已取消该成员对这张画布的访问权限。', 'Access to this canvas was revoked.')
        : t(
            '已更新权限，成员可以在「共享给我的」打开画布。',
            'Access updated. They can open this canvas in Shared with me.',
          )
    })
  }
  return (
    <>
      {info}
      <h3>
        {t('共享给我的', 'Shared with me')}
        <small>{data.incoming.length}</small>
      </h3>
      {data.incoming.length ? (
        data.incoming.map((s) => (
          <div key={s.id} className="tm-line">
            <span className="tm-text">
              <strong>{s.name}</strong>
              <small>
                {s.owner} · {permissionName(s.permission)}
              </small>
            </span>
            <button
              disabled={busy}
              className="minor"
              onClick={() =>
                run(async () => {
                  await flush()
                  location.assign('/?share=' + encodeURIComponent(s.id))
                })
              }
            >
              {t('打开', 'Open')}
              <ArrowRight />
            </button>
          </div>
        ))
      ) : (
        <p>{t('同事共享给你的画布会显示在这里。', 'Canvases shared with you will appear here.')}</p>
      )}
      <div className="tm-cut" />
      <h3>{t('共享我的画布', 'Share my canvas')}</h3>
      <p>
        {t(
          '成员能查看画布、提示词、关联素材和历史版本。编辑者可上传素材并保存到原画布，无法发起生成。多人编辑时，请先协调保存顺序。',
          'Members can see the canvas, prompts, associated media and previous versions. Editors can upload and save to the original but cannot render. Coordinate edits to avoid conflicting saves.',
        )}
      </p>
      <label className="tm-field">
        {t('我的画布', 'My canvas')}
        <select
          disabled={busy}
          value={projectIdNow}
          onChange={(e) => {
            pickProject(e.target.value)
            pickMember('')
            change('view')
          }}
        >
          {projects.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
              {p.id === projectId ? t('（当前）', ' (current)') : ''}
            </option>
          ))}
        </select>
      </label>
      {data.members.length ? (
        <form
          className="tm-invite"
          onSubmit={(e) => {
            e.preventDefault()
            update(memberId, permission)
          }}
        >
          <label className="tm-field">
            {t('成员', 'Member')}
            <select
              required
              disabled={busy}
              value={memberId}
              onChange={(e) => {
                pickMember(e.target.value)
                change(grants.find((s) => s.memberId === e.target.value)?.permission || 'view')
              }}
            >
              <option value="">{t('选择成员', 'Select a member')}</option>
              {data.members.map((m) => (
                <option value={m.id} key={m.id}>
                  {m.username}
                </option>
              ))}
            </select>
          </label>
          <label className="tm-field">
            {t('权限', 'Access')}
            <select
              disabled={busy}
              value={permission}
              onChange={(e) => change(e.target.value as Share['permission'])}
            >
              <option value="view">{permissionName('view')}</option>
              <option value="edit">{permissionName('edit')}</option>
            </select>
          </label>
          <button className="primary" disabled={busy || !memberId || selected?.permission === permission}>
            {selected ? t('更新权限', 'Update access') : t('确认共享', 'Share')}
          </button>
        </form>
      ) : (
        <p>
          {t(
            '暂无其他可选成员，请先由管理员在「成员」中添加账号。',
            'No other active accounts. An administrator can add one under Members.',
          )}
        </p>
      )}
      {grants.map((s) => (
        <div key={s.id} className="tm-line">
          <span className="tm-text">
            <strong>{s.member}</strong>
            <small>{permissionName(s.permission)}</small>
          </span>
          {data.members.some((m) => m.id === s.memberId) && (
            <button
              className="minor"
              disabled={busy}
              onClick={() => {
                pickMember(s.memberId)
                change(s.permission === 'view' ? 'edit' : 'view')
              }}
            >
              {t('更改', 'Change')}
            </button>
          )}
          <button className="tm-danger" disabled={busy} onClick={() => update(s.memberId, 'none')}>
            {t('取消共享', 'Revoke')}
          </button>
        </div>
      ))}
    </>
  )
}
type AccountChange = 'create' | 'password' | 'role' | 'disabled' | 'revoke' | 'quota'

function QuotaEditor({ member }: { member?: Member }) {
  const [value, setValue] = useState(String(member?.quotaMiB ?? 0))
  const { data, info } = useRows(async () =>
    member ? ((await api<Usage>('team/usage')).users.find((u) => u.id === member.id)?.quota ?? null) : null,
  )
  return (
    <>
      {member && data === undefined && info}
      {data && <QuotaUsage quota={data} />}
      <label className="tm-field">
        {t('素材配额（MiB，0 表示不限额）', 'Media quota in MiB (0 for unlimited)')}
        <input
          type="number"
          name="quotaMiB"
          required
          min={0}
          max={Math.floor(Number.MAX_SAFE_INTEGER / 1024 ** 2)}
          step={1}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <p>
        {t(
          '1024 MiB = 1 GiB。按账号统计素材和生成结果，重复文件只计算一次。共享画布的上传计入所有者配额。',
          '1024 MiB = 1 GiB. Includes uploads and renders, counted once per account. Shared canvas uploads count toward the owner’s quota.',
        )}
      </p>
      {data && Number(value) > 0 && Number(value) * 1024 ** 2 <= data.usedBytes && (
        <p className="tm-notice">
          {t(
            '新配额已用完。已有素材仍可使用，增加配额后才能上传新文件或发起生成。',
            'This quota is already full. Existing files stay available. Increase the quota to upload new files or render.',
          )}
        </p>
      )}
    </>
  )
}

function Members({ busy, run }: Action) {
  const { data, info, write } = useRows(() => api<Users>('team/users'))
  const [filter, search] = useState('')
  const [edit, choose] = useState<{ user?: Member; change: AccountChange }>()
  const [role, select] = useState<TeamUser['role']>('member')
  const focus = edit?.user
  const op = edit?.change
  const titles = {
    create: t('创建账号', 'Create account'),
    quota: t('调整配额', 'Set quota'),
    password: t('重置密码', 'Reset password'),
    role: focus?.role === 'admin' ? t('改为成员', 'Make member') : t('设为管理员', 'Make admin'),
    disabled: focus?.disabled ? t('启用账号', 'Enable account') : t('停用账号', 'Disable account'),
    revoke: t('退出所有设备', 'Sign out everywhere'),
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    run(async () => {
      const quotaMiB = Number(field(form, 'quotaMiB'))
      const payload =
        op === 'create'
          ? { username: field(form, 'username').trim(), password: field(form, 'password'), role, quotaMiB }
          : op === 'quota'
            ? { quotaMiB }
            : op === 'password'
              ? { password: field(form, 'password') }
              : op === 'disabled'
                ? { disabled: !focus?.disabled }
                : op === 'role'
                  ? { role: focus?.role === 'admin' ? 'member' : 'admin' }
                  : { revoke: true }
      const response = await api<Users>(
        'team/users' + (focus ? '/' + encodeURIComponent(focus.id) : ''),
        payload,
      )
      write(response)
      choose(undefined)
      search('')
      select('member')
      return op === 'create'
        ? t(
            '账号已创建。请私下发送初始密码，提醒对方登录后修改。',
            'Account created. Deliver the initial password privately and ask them to change it.',
          )
        : t('账号已更新。', 'Account updated.')
    })
  }
  if (op)
    return (
      <form key={op} className="tm-auth-form" onSubmit={submit}>
        <button
          type="button"
          className="tm-back"
          disabled={busy}
          onClick={() => {
            choose(undefined)
            select('member')
          }}
        >
          <ChevronLeft />
          {t('返回成员列表', 'Back to members')}
        </button>
        <h3>{titles[op]}</h3>
        {focus ? (
          <div className="tm-line">
            <strong>{focus.username}</strong>
            <small>{roleName(focus.role)}</small>
          </div>
        ) : (
          <>
            <Username create />
            <label className="tm-field">
              {t('角色', 'Role')}
              <select value={role} onChange={(e) => select(e.target.value as TeamUser['role'])}>
                <option value="member">{roleName('member')}</option>
                <option value="admin">{roleName('admin')}</option>
              </select>
            </label>
          </>
        )}
        {(op === 'password' || op === 'create') && (
          <>
            <Password
              name="password"
              text={op === 'create' ? t('初始密码', 'Initial password') : t('新密码', 'New password')}
              create
            />
            <p>{passwordNote}</p>
          </>
        )}
        {(op === 'quota' || op === 'create') && <QuotaEditor member={focus} />}
        {((op === 'role' && focus?.role === 'member') || (op === 'create' && role === 'admin')) && (
          <p className="tm-notice">
            {t(
              '管理员可管理账号、查看成员用量并修改整个团队的模型连接。',
              'Admins can manage accounts, see all usage and configure models for everyone.',
            )}
          </p>
        )}
        {op === 'disabled' && !focus?.disabled && (
          <p>
            {t(
              '将阻止此账号登录，保留已有工程与素材。',
              'Login will be blocked. Projects and media are retained.',
            )}
          </p>
        )}
        {focus && op !== 'quota' && !(op === 'disabled' && focus.disabled) && (
          <p className="tm-notice">
            {t(
              '此账号在所有设备上的会话都会失效，请提醒对方先保存工作。',
              'All sessions for this account will end. Ask them to save first.',
            )}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {busy ? t('正在保存', 'Saving') : t('确认', 'Confirm ') + titles[op]}
        </button>
      </form>
    )
  const users = data?.users.filter((u) => u.username.toLowerCase().includes(filter.trim().toLowerCase()))
  return (
    <>
      <div className="tm-title">
        <h3>
          {t('团队成员', 'Team members')}
          <small>{data?.users.length}</small>
        </h3>
        <button className="primary" disabled={busy || !data} onClick={() => choose({ change: 'create' })}>
          <Plus />
          {t('添加成员', 'Add member')}
        </button>
      </div>
      <p>
        {t(
          '账号各自拥有独立工作区。管理员只能打开对方明确共享的画布。',
          'Accounts have separate workspaces. Admins can open another member’s project only with its owner’s permission.',
        )}
      </p>
      <label className="tm-filter">
        <Search />
        <input
          type="search"
          value={filter}
          placeholder={t('搜索账号', 'Search accounts')}
          aria-label={t('搜索账号', 'Search accounts')}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      {info}
      {users?.map((u) => (
        <div className="tm-line" key={u.id}>
          <span className="tm-text">
            <strong>
              {u.username}
              {u.id === team.user?.id && t('（我）', ' (me)')}
            </strong>
            <small>
              {roleName(u.role)} · {u.disabled ? t('已停用', 'Disabled') : t('已启用', 'Enabled')}
            </small>
            <small>{u.quotaMiB ? bytes(u.quotaMiB * 1024 ** 2) : t('不限额', 'Unlimited')}</small>
          </span>
          <div className="tm-user-options">
            <button type="button" onClick={() => choose({ user: u, change: 'quota' })}>
              {titles.quota}
            </button>
            {u.id !== team.user?.id &&
              (['password', 'role', 'revoke', 'disabled'] as const).map((change) => (
                <button
                  key={change}
                  type="button"
                  className={change === 'disabled' && !u.disabled ? 'tm-danger' : ''}
                  onClick={() => choose({ user: u, change })}
                >
                  {change === 'role'
                    ? u.role === 'admin'
                      ? t('改为成员', 'Make member')
                      : t('设为管理员', 'Make admin')
                    : change === 'disabled'
                      ? u.disabled
                        ? t('启用', 'Enable')
                        : t('停用', 'Disable')
                      : titles[change]}
                </button>
              ))}
          </div>
        </div>
      ))}
      {users?.length === 0 && <p>{t('没有匹配的成员。', 'No matching members.')}</p>}
    </>
  )
}

function Account({ flush, busy, run }: Workspace & Action) {
  const me = team.user!
  return (
    <>
      <div className="tm-title">
        <span className="tm-text">
          <strong>{me.username}</strong>
          <small>{roleName(me.role)}</small>
        </span>
        <button
          className="minor"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await flush()
              await api('team/logout', {})
              location.replace('/')
            })
          }
        >
          <LogOut />
          {t('退出登录', 'Sign out')}
        </button>
      </div>
      <div className="tm-cut" />
      <form
        className="tm-auth-form"
        onSubmit={(e) => {
          e.preventDefault()
          const form = e.currentTarget
          run(async () => {
            const currentPassword = field(form, 'currentPassword'),
              newPassword = field(form, 'newPassword')
            if (newPassword !== field(form, 'confirmPassword'))
              throw Error(t('两次输入的新密码不一致。', 'New passwords do not match.'))
            await flush()
            await api('team/password', { currentPassword, newPassword })
            form.reset()
            location.replace('/')
          })
        }}
      >
        <h3>{t('修改密码', 'Change password')}</h3>
        <p>
          {passwordNote}
          {t(
            ' 修改后会重新打开工作区，其他设备需重新登录。',
            ' Your workspace will reopen. Other devices must sign in again.',
          )}
        </p>
        <input type="hidden" autoComplete="username" value={me.username} readOnly />
        <Password name="currentPassword" text={t('原密码', 'Current password')} />
        <Password name="newPassword" text={t('新密码', 'New password')} create />
        <Password name="confirmPassword" text={t('确认新密码', 'Confirm new password')} create />
        <button className="primary" disabled={busy}>
          <KeyRound />
          {t('保存新密码', 'Save new password')}
        </button>
      </form>
    </>
  )
}

function Models({
  health,
  settings,
  chooseVideo,
  flush,
  run,
  busy,
}: Pick<Props, 'health' | 'settings' | 'chooseVideo' | 'flush'> & Action) {
  const admin = team.user?.role === 'admin' && !team.share
  return (
    <>
      <h3>{t('我的视频模型', 'My video model')}</h3>
      <div className="tm-line">
        <span className="tm-text">
          <strong>{health?.connection?.name || t('视频服务', 'Video service')}</strong>
          <small>
            {health?.model || health?.connection?.model || t('服务默认模型', 'Server default model')}
          </small>
        </span>
        <b>
          {!health
            ? t('检查中', 'Checking')
            : health.changed
              ? t('需核对', 'Review')
              : !health.ok
                ? t('未连接', 'Offline')
                : health.configuredOnly
                  ? t('已配置', 'Configured')
                  : t('已连接', 'Connected')}
        </b>
      </div>
      <p>
        {admin
          ? t(
              '选模型只影响你的工作区。管理连接可设置团队默认模型和可供成员选择的服务。',
              'Selection affects only your workspace. Manage connections to set defaults and make more models available.',
            )
          : t(
              '可在管理员开放的模型中选择。切换仅影响你的工作区，无需输入密钥。',
              'Choose a model offered by your admin. This affects only your workspace and requires no API key from you.',
            )}
      </p>
      {externalVideo(health?.connection) && (
        <p className="tm-notice">
          {t(
            '生成时将把提示词和参考素材发到外部服务，可能产生费用。',
            'Prompts and reference media will be sent to this external provider. Charges may apply.',
          )}
        </p>
      )}
      {(health?.changed || health?.error) && (
        <p className="tm-notice">
          {health.changed
            ? t('连接已更新，请重新核对视频模型。', 'Connection changed. Review your video model.')
            : health.error}
        </p>
      )}
      <button className="primary" onClick={chooseVideo} disabled={busy}>
        {t('选择视频模型', 'Choose video model')}
      </button>{' '}
      {admin && (
        <button className="minor" onClick={settings} disabled={busy}>
          <Settings2 />
          {t('管理模型连接', 'Manage connections')}
        </button>
      )}
      {!admin && (
        <button
          className="minor"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await flush()
              location.reload()
            })
          }
        >
          <RefreshCw />
          {t('保存并刷新', 'Save and refresh')}
        </button>
      )}
    </>
  )
}

export function TeamPanel({
  initial,
  close,
  health,
  settings,
  chooseVideo,
  flush,
  projectId,
  projects,
}: Props) {
  const me = team.user!
  const [tab, switchTo] = useState(initial)
  const [error, fail] = useState('')
  const [notice, say] = useState('')
  const [busy, wait] = useState(false)
  const locked = useRef(false)
  const ref = useRef<HTMLDialogElement>(null)
  const tabs = [
    ['shares', t('共享画布', 'Sharing'), Share2],
    ['usage', t('队列与用量', 'Queue & usage'), Gauge],
    ['members', t('成员', 'Members'), UsersRound],
    ['model', t('模型', 'Models'), Settings2],
    ['account', t('我的账号', 'Account'), UserRound],
  ] as const
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  function clear() {
    fail('')
    say('')
  }
  const run: Action['run'] = async (fn) => {
    if (locked.current) return
    locked.current = true
    wait(true)
    clear()
    try {
      const result = await fn()
      if (result) say(result)
    } catch (e) {
      fail(reason(e))
    } finally {
      locked.current = false
      wait(false)
    }
  }
  const title = t('团队工作区', 'Team workspace')
  return (
    <dialog
      className="tm-panel"
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        if (!locked.current) close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !locked.current) close()
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onPaste={(e) => e.stopPropagation()}
    >
      <div className="tm-shell">
        <div className="tm-title tm-header">
          <img src="/mark.svg" alt="" />
          <span className="tm-text">
            <strong>{title}</strong>
            <small>
              {me.username} · {roleName(me.role)}
            </small>
          </span>
          {busy && <LoaderCircle className="spin" />}
          <button
            disabled={busy}
            onClick={close}
            className="icon"
            aria-label={t('关闭团队工作区', 'Close workspace')}
          >
            <X />
          </button>
        </div>
        <nav aria-label={title}>
          {tabs.map(([id, text, Icon]) =>
            id === 'members' && me.role !== 'admin' ? null : (
              <button
                key={id}
                disabled={busy}
                aria-pressed={tab === id}
                onClick={() => {
                  switchTo(id)
                  clear()
                }}
              >
                <Icon />
                {text}
              </button>
            ),
          )}
        </nav>
        <div className="tm-body" key={tab} onChange={clear} onClick={clear}>
          {tab === 'shares' && <Sharing {...{ flush, busy, run, projectId, projects }} />}
          {tab === 'usage' && <UsagePanel />}
          {tab === 'members' && me.role === 'admin' && <Members {...{ busy, run }} />}
          {tab === 'account' && <Account {...{ flush, busy, run }} />}
          {tab === 'model' && <Models {...{ health, settings, chooseVideo, flush, busy, run }} />}
        </div>
        {(error || notice) && (
          <div className="tm-feedback">
            {error ? (
              <div role="alert" className="tm-alert">
                {error}
              </div>
            ) : (
              <div role="status" className="tm-status">
                <CircleCheck />
                {notice}
              </div>
            )}
          </div>
        )}
      </div>
    </dialog>
  )
}
