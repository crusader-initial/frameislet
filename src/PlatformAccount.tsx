import { useEffect, useRef, useState } from 'react'
import {
  Check,
  CircleAlert,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  LoaderCircle,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UsersRound,
} from 'lucide-react'
import { happyBase, happyRegions, parseHappyBase } from '../shared/providers.mjs'
import { accountProviders } from '../shared/videoAccounts.mjs'
import { api } from './model'
import { videoLimits } from '../shared/protocols.mjs'
import { modesFor, modeName } from '../shared/videoRoles.mjs'
import { statusLabel, t, language } from './language'
import { team } from './team'
import type { Profile } from './VideoConnection'

export type Provider = (typeof accountProviders)[number]
type Model = Provider['models'][number] & { id?: string }
type Catalog = { source: 'catalog' | 'account'; models: Model[]; balance?: number; teamName?: string }
export type Account = Catalog & {
  id: string
  name: string
  provider: string
  updatedAt: number
  teamId?: string
  workspace?: string
  region?: string
  teamVisible?: boolean
}
export type Directory = { revision: string; items: Account[]; activeId?: string }
type Space = { id: string; name: string }
type Action = 'spaces' | 'preview' | 'save' | 'remove' | 'sync' | 'activate'
export type Target = { id: string; managed: boolean }
type Props = {
  provider: Provider
  initialEdit?: boolean
  account?: Account
  adopt?: Profile
  busy: boolean
  managed: boolean
  directory: Directory
  defaultName: string
  saved: (target: Target | undefined, message: string) => void
  setDirty: (v: boolean) => void
  setPending: (v: boolean) => void
  cancel?: () => void
  reload: () => void
}
const regionName = (code: string) =>
  t(['北京', '中国香港', '新加坡', '东京', '法兰克福', '弗吉尼亚'][happyRegions.indexOf(code)] || code, code)
const stop = t('取消', 'Cancel')
const rename = t('编辑账号', 'Edit account')
const remove = t('移除账号', 'Remove account')
const spinner = <LoaderCircle className="spin" aria-hidden />
const selfSpace = t('个人空间', 'Personal space')
const available = t('平台返回', 'From provider')
const notVerified = t('内置目录，尚未验证调用权限', 'Built-in catalog · access unverified')
function syncMessage(before: Account, after: Account) {
  const added = after.models.filter((m) => !before.models.some((v) => v.id === m.id))
  const removed = before.models.filter((m) => !after.models.some((v) => v.id === m.id))
  if (!added.length && !removed.length)
    return t('已同步，模型列表没有变化。', 'Synced. The model list is unchanged.')
  const status = [
    t('已同步 ' + after.models.length + ' 个模型。', 'Synced ' + after.models.length + ' models.'),
  ]
  if (added.length) status.push(t('新增 ' + added.length + ' 个。', added.length + ' added.'))
  if (removed.length) {
    const names = removed.map((m) => t(m.name, m.english)).join('、')
    status.push(
      t(
        names + ' 已不可用，相关镜头需重选模型。',
        names + ' unavailable. Choose another model for affected shots.',
      ),
    )
  }
  return status.join(' ')
}
function billing(id: string) {
  switch (id) {
    case 'xyq':
      return t(
        '生成时从所选空间扣除积分。读取空间和同步模型不生成视频。',
        'Renders use credits from this space. Discovery does not render video.',
      )
    case 'seedance':
      return t(
        '使用火山方舟 API 单独计费，即梦会员额度不可用。',
        'Billed via Volcengine Ark. Jimeng membership credits do not apply.',
      )
    case 'happywan':
      return t(
        '使用阿里云百炼的业务空间 ID、所在地域及对应的 API Key。',
        'Use the workspace ID, region and matching key from Alibaba Cloud Model Studio.',
      )
    default:
      return t(
        '生成费用由此密钥所属账号承担，请先在平台开通视频权限。',
        'Renders are billed to this account. Enable video access with the provider.',
      )
  }
}
function scopeOf(x?: Account | Profile) {
  const zone = x && 'base' in x ? parseHappyBase(x.base) : x
  return { workspace: zone?.workspace || '', region: zone?.region || happyRegions[0], teamId: x?.teamId }
}
function scopeName(x: { workspace?: string; region?: string; teamId?: string; teamName?: string }) {
  if (x.teamId === '0') return selfSpace
  if (x.teamId) return [x.teamName, x.teamId].filter(Boolean).join(' · ')
  return x.workspace ? x.workspace + ' · ' + regionName(x.region || '') : ''
}
export function PlatformAccount({
  provider,
  initialEdit,
  account,
  adopt,
  busy,
  managed,
  directory,
  defaultName,
  saved,
  setDirty,
  setPending,
  cancel,
  reload,
}: Props) {
  const previous = account || adopt
  const prior = scopeOf(previous)
  const id = provider.id
  const isTeam = team.mode === 'team'
  const teamAccount = isTeam && managed
  const xyq = id === 'xyq',
    happy = id === 'happywan'
  const [editing, edit] = useState(!account || !!initialEdit)
  const [name, setName] = useState(adopt?.name || account?.name || defaultName)
  const [key, setKey] = useState('')
  const [visible, reveal] = useState(false)
  const [region, setRegion] = useState(prior.region)
  const [workspace, setWorkspace] = useState(prior.workspace)
  const [space, setSpace] = useState(prior.teamId ?? (teamAccount ? '' : '0'))
  const [spaces, showSpaces] = useState<Space[]>()
  const [preview, showPreview] = useState<Catalog>()
  const containsDefault =
    !!directory.activeId &&
    (account?.models.some((m) => m.id === directory.activeId) || adopt?.id === directory.activeId)
  const initialShared = !!(teamAccount && (previous?.teamVisible || containsDefault))
  const [shared, share] = useState(initialShared)
  const [pending, work] = useState<Action>()
  const [error, report] = useState('')
  const [stale, markStale] = useState(false)
  const [confirm, ask] = useState<{ action: Action; message: string; value?: string }>()
  const request = useRef<AbortController | undefined>(undefined)
  const changedScope =
    !!previous &&
    ((xyq && space !== prior.teamId) || (happy && (workspace !== prior.workspace || region !== prior.region)))
  const fresh = key.trim()
  const valid =
    !!(fresh || (previous && !changedScope)) &&
    (!xyq || !!space) &&
    (!happy || !!happyBase(workspace, region))
  const dirty =
    !!key ||
    changedScope ||
    name !== (previous?.name || defaultName) ||
    shared !== initialShared ||
    (!previous &&
      ((xyq && space !== (teamAccount ? '' : '0')) || (happy && (!!workspace || region !== prior.region))))
  const saving = !!pending || busy || stale
  const keyLabel = xyq ? 'Access Key' : 'API Key'
  const scopeLabel =
    spaces?.find((v) => v.id === space)?.name || (space === prior.teamId ? previous?.teamName : '')
  const apiRoot = managed ? 'video-platforms' : 'video-accounts'
  const willBill = scopeName({ workspace, region, teamId: xyq ? space : undefined, teamName: scopeLabel })
  const unsaved = editing && (fresh || changedScope || !account)
  const current = preview || (!unsaved ? account : undefined)
  const models: Model[] =
    current?.models ||
    provider.models.filter((m) => m.model !== 'happywan-prime-us' || region === 'us-east-1')
  const canActivate = managed && (!teamAccount || shared)
  const modes = [
    ...new Set(models.flatMap((m) => modesFor(m.protocol, videoLimits(m.protocol, m.model)))),
  ].map((mode) => (mode === 'first' ? t('首帧', 'First frame') : modeName(mode, language === 'en')))
  const focus = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (confirm || error || preview)
      focus.current
        ?.querySelector('.pv-confirm, .pv-feedback, .pv-models')
        ?.scrollIntoView({ block: 'nearest' })
  }, [confirm, error, preview])
  const metadataOnly = !!account && !changedScope && !fresh
  useEffect(() => {
    setDirty(dirty)
    return () => setDirty(false)
  }, [dirty, setDirty])
  useEffect(
    () => () => {
      request.current?.abort()
      setPending(false)
    },
    [setPending],
  )
  function reset() {
    reveal(false)
    setKey('')
    setName(previous?.name || defaultName)
    setRegion(prior.region)
    setWorkspace(prior.workspace)
    setSpace(prior.teamId ?? (teamAccount ? '' : '0'))
    share(initialShared)
    showSpaces(undefined)
    clear()
    edit(false)
  }
  function clear() {
    showPreview(undefined)
    report('')
    ask(undefined)
  }
  function verify(action: Action, value?: string) {
    if (action === 'remove')
      return ask({
        action,
        message: t(
          '移除「' +
            account?.name +
            '」和保存的密钥？关联的 ' +
            models.length +
            ' 个模型会从列表移除。已有成片保留，引用它们的镜头需要重新选择模型。',
          'Remove “' +
            account?.name +
            '” and its key? The ' +
            models.length +
            ' associated models will disappear. Existing takes remain. Affected shots will need a new model.',
        ),
      })
    if (action === 'activate') {
      const item = models.find((m) => m.id === value)
      if (!item) return
      const label = t(item.name, item.english)
      return ask({
        action,
        value,
        message: t(
          '将「' +
            label +
            '」设为默认并让你的工作区跟随默认？其他跟随默认的工作区也会切换，单独固定的镜头不变。',
          'Make “' +
            label +
            '” the default and follow it in your workspace? Other workspaces following the default will change. Pinned shots stay unchanged.',
        ),
      })
    }
    if (action === 'save') {
      const changes = []
      if (adopt)
        changes.push(
          t(
            '保留原模型和镜头绑定，将该连接升级为平台账号。',
            'Upgrade this connection while retaining the original model and shot bindings.',
          ),
        )
      if (changedScope)
        changes.push(
          t('更换计费空间或地域', 'Change billing scope') +
            ' · ' +
            scopeName({ ...prior, teamName: previous?.teamName }) +
            ' → ' +
            willBill,
        )
      if (previous && fresh)
        changes.push(
          t(
            '新密钥会用于这个账号下的所有模型，后续生成的费用归新密钥所属账号。',
            'All models under this account will use the new key for future charges.',
          ),
        )
      if (shared && (!initialShared || adopt))
        changes.push(
          t(
            '所有成员都能使用当前和以后同步的模型，费用由这个账号承担。',
            'All team members may use current and future synced models, billed to this account.',
          ),
        )
      if (!shared && initialShared)
        changes.push(
          t(
            '成员将无法继续使用这个账号的模型，需要重新选模。',
            'Members using these models will need to select another account.',
          ),
        )
      if (changes.length) return ask({ action, message: changes.join('\n') })
    }
    void run(action, value)
  }
  async function run(action: Action, value?: string) {
    const write = !['preview', 'spaces'].includes(action)
    if (request.current || (write && saving)) return
    const ctrl = new AbortController()
    request.current = ctrl
    setPending(true)
    work(action)
    report('')
    ask(undefined)
    const reference = { id: account?.id, revision: directory.revision }
    const metadata = {
      ...reference,
      name: name.trim() || previous?.name || defaultName,
      ...(teamAccount && { teamVisible: shared }),
    }
    const payload =
      action === 'activate'
        ? { id: value, revision: directory.revision }
        : action === 'spaces'
          ? { key: fresh }
          : action === 'remove' || action === 'sync'
            ? reference
            : action === 'save' && metadataOnly
              ? { ...metadata, renameOnly: true }
              : {
                  ...metadata,
                  provider: id,
                  ...(adopt && { adoptId: adopt.id }),
                  ...(fresh && { key: fresh }),
                  ...(happy && { workspace, region }),
                  ...(xyq && { teamId: space }),
                  ...(action === 'save' && changedScope && { confirmScopeChange: true }),
                }
    try {
      const url =
        action === 'activate'
          ? 'settings/profiles/activate'
          : apiRoot + '/' + (action === 'sync' ? 'save' : action)
      const data = await api<Directory | Catalog | { items: Space[] }>(
        url,
        payload,
        false,
        AbortSignal.any([ctrl.signal, AbortSignal.timeout(45000)]),
      )
      if (ctrl.signal.aborted) return
      if (action === 'spaces') {
        const options = (data as { items: Space[] }).items.filter((v) => v.id !== '0')
        showSpaces(options)
        if (space !== '0' && !options.some((s) => s.id === space)) setSpace(teamAccount ? '' : '0')
        showPreview(undefined)
        if (!options.length)
          report(
            teamAccount
              ? t(
                  '未找到团队空间。个人积分请使用「个人」接入。',
                  'No team space. Connect personal credits as a personal account.',
                )
              : t('此密钥仅可使用个人空间。', 'Only your personal space is available.'),
          )
      } else if (action === 'preview') showPreview(data as Catalog)
      else {
        const target =
          action === 'activate'
            ? account
            : (data as Directory).items.find((v) =>
                account ? v.id === account.id : !directory.items.some((a) => a.id === v.id),
              )
        const message =
          action === 'remove'
            ? t('已移除账号，成片已保留。', 'Removed. Existing takes are unchanged.')
            : action === 'activate'
              ? t('默认模型已更新。', 'Default model updated.')
              : account && target && (action === 'sync' || !metadataOnly)
                ? syncMessage(account, target)
                : metadataOnly
                  ? t('账号设置已保存。', 'Account saved.')
                  : adopt
                    ? t(
                        '已升级为平台账号，原镜头的模型绑定已保留。',
                        'Upgraded. Existing shot bindings are preserved.',
                      )
                    : t(
                        '接入成功，返回视频卡即可选用模型。',
                        'Connected. Choose a model from your video card.',
                      )
        setKey('')
        reveal(false)
        setDirty(false)
        saved(action === 'remove' || !target ? undefined : { id: target.id, managed }, message)
      }
    } catch (e) {
      if (!ctrl.signal.aborted) {
        report(
          e instanceof Error
            ? statusLabel(e.message)
            : t('请求失败，请重试。', 'Could not complete the request.'),
        )
        if (e instanceof Error && 'status' in e && e.status === 409 && /更新|变更|刷新/.test(e.message))
          markStale(true)
      }
    } finally {
      if (!ctrl.signal.aborted) {
        request.current = undefined
        work(undefined)
        setPending(false)
      }
    }
  }
  const actionText = adopt
    ? t('升级为平台账号', 'Upgrade connection')
    : account
      ? t('保存修改', 'Save changes')
      : t('接入并同步模型', 'Connect & sync')
  const keyHint =
    previous && !changedScope
      ? t('已保存，留空沿用当前密钥', 'Saved · leave blank to keep')
      : t('粘贴完整密钥，无需 Bearer', 'Paste key without Bearer')
  return (
    <div className="pv-account" ref={focus}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (editing && valid && !saving && !confirm && (dirty || !account)) verify('save')
        }}
      >
        <fieldset disabled={!!pending || !!confirm} className="pv-fields">
          {editing ? (
            <>
              {adopt && (
                <p className="pv-hint">
                  {t(
                    '沿用原密钥和镜头绑定，自动同步这个账号支持的其他模型。其他连接保持独立。',
                    'Reuse the current key and shot bindings. Other connections stay separate.',
                  )}
                </p>
              )}
              <div className="pv-field">
                <div className="pv-line">
                  <label htmlFor="pv-secret">{keyLabel}</label>
                  <a className="pv-link" href={provider.keyUrl} target="_blank" rel="noopener noreferrer">
                    {t('获取密钥', 'Get a key')} <ExternalLink />
                  </a>
                </div>
                <div className="pv-key">
                  <input
                    id="pv-secret"
                    autoComplete="new-password"
                    type={visible ? 'text' : 'password'}
                    spellCheck={false}
                    value={key}
                    placeholder={keyHint}
                    onChange={(e) => {
                      setKey(e.target.value)
                      clear()
                      showSpaces(undefined)
                      setSpace(prior.teamId ?? (teamAccount ? '' : '0'))
                    }}
                  />
                  <button
                    type="button"
                    className="icon"
                    aria-pressed={visible}
                    aria-label={t('显示密钥', 'Show key')}
                    onClick={() => reveal(!visible)}
                  >
                    {visible ? <EyeOff /> : <Eye />}
                  </button>
                </div>
              </div>
              {happy && (
                <div className="pv-pair">
                  <label>
                    {t('业务空间 ID', 'Workspace ID')}
                    <input
                      value={workspace}
                      placeholder="ws-…"
                      maxLength={63}
                      spellCheck={false}
                      onChange={(e) => {
                        setWorkspace(e.target.value.trim().toLowerCase())
                        clear()
                      }}
                    />
                  </label>
                  <label>
                    {t('地域', 'Region')}
                    <select
                      value={region}
                      onChange={(e) => {
                        setRegion(e.target.value)
                        clear()
                      }}
                    >
                      {happyRegions.map((r) => (
                        <option key={r} value={r}>
                          {regionName(r)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              {xyq && (
                <div className="pv-field">
                  <label htmlFor="pv-space">{t('扣费空间', 'Billing space')}</label>
                  <div className="pv-space">
                    <select
                      id="pv-space"
                      value={space}
                      onChange={(e) => {
                        setSpace(e.target.value)
                        clear()
                      }}
                    >
                      {teamAccount ? (
                        <option value="" disabled>
                          {t('先读取，再选择团队空间', 'Load and choose a team space')}
                        </option>
                      ) : (
                        <option value="0">{selfSpace}</option>
                      )}
                      {prior.teamId &&
                        prior.teamId !== '0' &&
                        !spaces?.some((v) => v.id === prior.teamId) && (
                          <option value={prior.teamId}>
                            {previous?.teamName} · {prior.teamId}
                          </option>
                        )}
                      {spaces?.map((s) => (
                        <option value={s.id} key={s.id}>
                          {s.name} · {s.id}
                        </option>
                      ))}
                    </select>
                    <button
                      className="minor"
                      type="button"
                      disabled={!fresh}
                      onClick={() => void run('spaces')}
                    >
                      {pending === 'spaces' ? spinner : <UsersRound />}
                      {t('读取团队空间', 'Load teams')}
                    </button>
                  </div>
                </div>
              )}
              {((changedScope && !fresh) || (xyq && previous && !fresh)) && (
                <p>
                  {t(
                    '如需更换空间或地域，请重新填写密钥。',
                    'Re-enter the key to change workspace or region.',
                  )}
                </p>
              )}
              {happy && workspace && !happyBase(workspace, region) && (
                <p className="warning">
                  {t('请核对业务空间 ID，仅支持字母、数字和短横线。', 'Check the workspace ID format.')}
                </p>
              )}
              {!!account || adopt ? (
                <label>
                  {t('账号名称', 'Account name')}
                  <input
                    value={name}
                    maxLength={40}
                    onChange={(e) => {
                      setName(e.target.value)
                      report('')
                    }}
                  />
                </label>
              ) : (
                <details className="pv-alias">
                  <summary>
                    {t('自定义名称', 'Custom name')} · {name || defaultName}
                  </summary>
                  <label>
                    {t('账号名称', 'Account name')}
                    <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
                  </label>
                </details>
              )}
              {teamAccount && (
                <div className="pv-share">
                  <label>
                    <input
                      type="checkbox"
                      checked={shared}
                      disabled={!!containsDefault}
                      onChange={(e) => share(e.target.checked)}
                    />
                    {t('允许团队成员使用此账号的全部模型', 'Share all models with team members')}
                  </label>
                  <p>
                    {containsDefault
                      ? t(
                          '先更换默认模型，才能取消共享。',
                          'Switch the default model before disabling sharing.',
                        )
                      : shared
                        ? t(
                            '团队成员可用此账号生成，费用由该账号承担。',
                            'Members can render at this account’s expense.',
                          )
                        : t('仅管理员可用。', 'Only administrators can use this account.')}
                  </p>
                </div>
              )}
              {xyq && previous && fresh && (
                <p>
                  {t(
                    '更换密钥或空间前请核对旧任务的积分记录。',
                    'Reconcile past charges before changing the key or space.',
                  )}
                </p>
              )}
              <p>
                {billing(id)}{' '}
                {t(
                  '生成时提示词和所选素材会发送至该平台。',
                  'Renders send prompts and selected files to the provider.',
                )}
              </p>
            </>
          ) : (
            account && (
              <>
                <div className="pv-summary">
                  <div className="pv-line">
                    <strong>{account.name}</strong>
                    <span className="pv-state">
                      <Check />
                      {account.source === 'account' ? t('已接入', 'Connected') : t('已配置', 'Configured')}
                    </span>
                  </div>
                  <p>
                    {[
                      isTeam
                        ? managed
                          ? account.teamVisible
                            ? t('团队共享', 'Team')
                            : t('仅管理员', 'Admins only')
                          : t('仅自己', 'Only you')
                        : t('本机', 'Local'),
                      scopeName(account),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p>
                    {t('上次同步', 'Last sync')} {new Date(account.updatedAt).toLocaleString()}{' '}
                    {account.balance !== undefined && (
                      <b>
                        {' '}
                        · {account.balance.toLocaleString()} {t('积分', 'credits')}
                      </b>
                    )}
                  </p>
                  <div className="pv-tools">
                    <button
                      type="button"
                      className="minor"
                      disabled={saving}
                      onClick={() => void run('sync')}
                    >
                      {pending === 'sync' ? spinner : <RefreshCw />}
                      {t('同步模型', 'Sync models')}
                    </button>
                    <button
                      type="button"
                      className="minor"
                      onClick={() => {
                        clear()
                        edit(true)
                      }}
                    >
                      <Pencil />
                      {rename}
                    </button>
                    <button
                      type="button"
                      className="pv-delete"
                      disabled={saving || !!containsDefault}
                      onClick={() => verify('remove')}
                    >
                      <Trash2 />
                      {remove}
                    </button>
                  </div>
                  {containsDefault && (
                    <p>
                      {t(
                        '移除前，请先将其他账号或自部署服务的模型设为默认。',
                        'Before removing this account, set another model as the default.',
                      )}
                    </p>
                  )}
                </div>
              </>
            )
          )}
        </fieldset>

        {editing && !confirm && (
          <div className="pv-save">
            {(account || cancel) && (
              <button
                type="button"
                className="minor"
                onClick={() => {
                  if (account) reset()
                  else cancel?.()
                }}
                disabled={!!pending}
              >
                {stop}
              </button>
            )}
            <button
              type="button"
              className="minor"
              disabled={!valid || !!pending}
              onClick={() => void run('preview')}
            >
              {pending === 'preview' && spinner}
              {t('预览模型', 'Preview')}
            </button>
            <button type="submit" className="primary" disabled={saving || !valid || (!!account && !dirty)}>
              {pending === 'save' ? spinner : <Check />}
              {actionText}
            </button>
          </div>
        )}
        {busy && (
          <p className="pv-hint">
            {t('任务或队列运行中，结束后可保存。', 'Wait for the current job or queue before saving.')}
          </p>
        )}
        {error && (
          <div role="alert" className="pv-feedback warning">
            <CircleAlert />
            {error}
            {stale && (
              <button type="button" onClick={reload}>
                {t('重新加载', 'Reload')}
              </button>
            )}
          </div>
        )}
        {confirm && (
          <div className="pv-confirm" role="alert">
            <div>{confirm.message}</div>
            <div className="pv-save">
              <button type="button" className="minor" onClick={() => ask(undefined)}>
                {stop}
              </button>
              <button
                type="button"
                className="primary"
                disabled={saving}
                onClick={() => void run(confirm.action, confirm.value)}
              >
                {confirm.action === 'remove'
                  ? t('确认移除', 'Confirm removal')
                  : t('确认并继续', 'Confirm & continue')}
              </button>
            </div>
          </div>
        )}
      </form>
      <section className="pv-models">
        <div className="pv-line">
          <strong>
            {preview
              ? t('模型预览', 'Preview')
              : current
                ? t('已接入模型', 'Connected models')
                : t('支持的模型', 'Supported models')}{' '}
            · {models.length}
          </strong>
          <span>
            {!current
              ? t('接入后可选，实际以平台权限为准', 'Connect to use · subject to access')
              : current.source === 'account'
                ? available
                : notVerified}
          </span>
        </div>
        {preview && (
          <p role="status">
            {t('尚未保存', 'Not saved')}{' '}
            {scopeName({ ...preview, workspace, region, teamId: xyq ? space : undefined })}{' '}
            {preview.balance !== undefined && (
              <b>
                {' '}
                · {preview.balance.toLocaleString()} {t('积分', 'credits')}
              </b>
            )}
          </p>
        )}
        <div className="pv-modes">
          {modes.map((mode) => (
            <span key={mode}>{mode}</span>
          ))}
        </div>
        <ul>
          {models.map((m) => (
            <li key={m.protocol + '/' + m.model}>
              <Film />
              <span title={m.model}>{t(m.name, m.english)}</span>
              {!editing &&
                m.id &&
                canActivate &&
                (m.id === directory.activeId ? (
                  <small>
                    <Check />
                    {t('默认模型', 'Default')}
                  </small>
                ) : (
                  <button
                    type="button"
                    disabled={saving || !!confirm}
                    onClick={() => verify('activate', m.id)}
                  >
                    {t('设为默认', 'Set default')}
                  </button>
                ))}
            </li>
          ))}
        </ul>
      </section>
      <p className="pv-footnote">
        <ShieldCheck />
        {t(
          '密钥保存在服务端，不随工程导出。同步模型不会提交生成。',
          'Keys stay on the server and out of exports. Sync does not render.',
        )}
      </p>
    </div>
  )
}
