import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowRight,
  Bird,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Cloud,
  ExternalLink,
  Film,
  KeyRound,
  Layers,
  LoaderCircle,
  LockKeyhole,
  Pencil,
  Plus,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Trash2,
  Triangle,
  Waves,
  X,
} from 'lucide-react'
import { accountProviders } from '../shared/videoAccounts.mjs'
import { happyBase, happyRegions } from '../shared/providers.mjs'
import { t, statusLabel } from './language'
import { api } from './model'
import './personal-videos.css'

type Props = {
  onClose: () => void
  onChanged: (accountId?: string) => void
  busy: boolean
  initialAccountId?: string
}
type Model = { protocol: string; model: string; name: string; english: string }
type Provider = { id: string; name: string; english: string; keyUrl: string; models: Model[] }
type Catalog = { source: 'account' | 'catalog'; models: Model[]; teamName?: string; balance?: number }
type Account = Catalog & {
  id: string
  name: string
  provider: string
  updatedAt: number
  teamId?: string
  workspace?: string
  region?: string
}
type Directory = { revision: string; items: Account[] }
type Space = { id: string; name: string }
type Action = 'load' | 'spaces' | 'preview' | 'save' | 'sync' | 'remove'
type Destination = { account: Account } | { provider: Provider } | 'close' | 'cancel'
type Notice = { text: string; error?: boolean; reload?: boolean }

const providers: readonly Provider[] = accountProviders
const icons: Record<string, typeof Cloud> = {
  xyq: Bird,
  happywan: Cloud,
  seedance: Triangle,
  hailuo: Waves,
  siliconflow: Layers,
  wavespeed: ScanLine,
  ltx: Film,
}
const label = (p: { name: string; english: string }) => t(p.name, p.english || p.name)
const personal = t('个人空间', 'Personal space')
const providerName = (id: string) => {
  const item = providers.find((p) => p.id === id)
  return item ? label(item) : id
}
const regionName = (code: string) =>
  t(['北京', '中国香港', '新加坡', '东京', '法兰克福', '弗吉尼亚'][happyRegions.indexOf(code)] || code, code)
function Mark({ id }: { id: string }) {
  const Icon = icons[id] || Cloud
  return (
    <span className="pv-mark" data-provider={id}>
      <Icon aria-hidden />
    </span>
  )
}

function guide(id: string) {
  switch (id) {
    case 'xyq':
      return t(
        '使用小云雀 Access Key。默认从个人空间扣分，可另选团队空间。',
        'Use a Xiaoyunque Access Key. Credits come from your personal space unless you select a team.',
      )
    case 'happywan':
      return t(
        '在百炼控制台复制业务空间 ID，并使用同一地域和空间的 API Key。',
        'Copy your workspace ID in Model Studio and use an API key for that workspace and region.',
      )
    case 'seedance':
      return t(
        'Seedance 通过火山方舟 API 调用并单独计费，即梦会员额度不可用。',
        'Seedance uses a separately billed Volcengine Ark API key. Jimeng subscription credits do not apply.',
      )
    case 'hailuo':
      return t(
        '使用 MiniMax 国内开放平台的 API Key，请确认已开通视频生成。',
        'Use a MiniMax China API key with access to video generation.',
      )
    case 'ltx':
      return t(
        '使用 LTX 官方云服务密钥。自部署 MSR V2 请在模型列表选择本地连接。',
        'Use an LTX cloud key. For self-hosted MSR V2, select a local connection in the model list.',
      )
    default:
      return t(
        '在服务商控制台创建 API Key，并确认账号已开通视频生成。',
        'Create an API key in the provider console and check your video generation access.',
      )
  }
}

function Models({ catalog, preview }: { catalog: Catalog; preview: boolean }) {
  const { models, source, balance } = catalog
  const discovered = source === 'account'
  return (
    <section className="pv-models">
      <div className="pv-line">
        <strong>
          {preview ? t('模型预览', 'Model preview') : t('模型目录', 'Models')} · {models.length}
        </strong>
        <span className="pv-origin" data-found={discovered}>
          {discovered ? <CheckCircle2 /> : <Layers />}
          {discovered ? t('平台返回', 'Found on account') : t('内置目录', 'Built-in catalog')}
        </span>
      </div>
      {typeof balance === 'number' && (
        <div className="pv-balance">
          {t('可用积分', 'Available credits')} <b>{balance.toLocaleString(t('zh-CN', 'en-US'))}</b>
        </div>
      )}
      {!discovered && (
        <p>
          {t(
            '仅显示画布已适配的预设，实际模型权限以平台为准。',
            'These are supported presets. Model access depends on the provider.',
          )}
        </p>
      )}
      {models.length ? (
        <ul>
          {models.map((m) => (
            <li key={m.protocol + '/' + m.model}>
              <Film aria-hidden />
              <span>{label(m)}</span>
              {m.model !== label(m) && <code title={m.model}>{m.model}</code>}
            </li>
          ))}
        </ul>
      ) : (
        <p>
          {t(
            '当前账号没有可用的视频模型，请检查服务权限后重新同步。',
            'No video models found. Check your permissions and sync again.',
          )}
        </p>
      )}
    </section>
  )
}

export function PersonalVideos({ onClose, onChanged, busy, initialAccountId }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const request = useRef<AbortController | undefined>(undefined)
  const [directory, setDirectory] = useState<Directory>()
  const [account, setAccount] = useState<Account>()
  const [provider, setProvider] = useState(providers[0])
  const [editing, edit] = useState(false)
  const [name, setName] = useState('')
  const [key, setKey] = useState('')
  const [region, setRegion] = useState(happyRegions[0])
  const [workspace, setWorkspace] = useState('')
  const [teamId, setTeamId] = useState('0')
  const [spaces, setSpaces] = useState<Space[]>()
  const [preview, setPreview] = useState<Catalog>()
  const [working, setWorking] = useState<Action>()
  const [notice, notify] = useState<Notice>()
  const [confirmation, confirm] = useState<Destination | 'remove'>()
  const waiting = !!working
  const xyq = provider.id === 'xyq'
  const happy = provider.id === 'happywan'
  const form = !account || editing
  const canRead = !!(key.trim() || account) && (!happy || !!happyBase(workspace, region))
  const canWrite = canRead && !!name.trim() && !busy && !waiting
  const keyLabel = xyq ? 'Access Key' : 'API Key'
  const selected = account?.id || provider.id
  const cancel = t('取消', 'Cancel')
  const count = directory?.items.length || 0

  function display(list: Directory, item?: Account, p = providers[0]) {
    if (item) p = providers.find((x) => x.id === item.provider) || p
    const used = new Set(list.items.map((x) => x.name.toLowerCase()))
    let nickname = label(p)
    for (let n = 2; used.has(nickname.toLowerCase()); n++) nickname = label(p) + ' ' + n
    setAccount(item)
    setProvider(p)
    edit(false)
    setName(item?.name || nickname)
    setKey('')
    setRegion(item?.region || happyRegions[0])
    setWorkspace(item?.workspace || '')
    setTeamId(item?.teamId || '0')
    setSpaces(undefined)
    setPreview(undefined)
    notify(undefined)
    confirm(undefined)
    body.current?.scrollTo(0, 0)
  }
  function go(target: Destination, discard = false) {
    if (working && ['save', 'sync', 'remove'].includes(working)) return
    if (key && !discard) {
      confirm(target)
      return
    }
    request.current?.abort()
    request.current = undefined
    setWorking(undefined)
    if (target === 'close') return onClose()
    if (!directory) return
    if (target === 'cancel') display(directory, account)
    else if ('account' in target) display(directory, target.account)
    else display(directory, undefined, target.provider)
  }

  async function run(action: Action) {
    if (request.current) return
    const write = ['remove', 'sync', 'save'].includes(action)
    if (write && busy) return
    const controller = new AbortController()
    request.current = controller
    setWorking(action)
    confirm(undefined)
    notify(undefined)
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(action === 'load' ? 12000 : 45000),
    ])
    const reference = { id: account?.id, revision: directory?.revision }
    const draft = {
      ...reference,
      name: name.trim(),
      ...(key.trim() && { key: key.trim() }),
      ...(!account && {
        provider: provider.id,
        ...(xyq && { teamId }),
        ...(happy && { workspace, region }),
      }),
    }
    const payload =
      action === 'load'
        ? undefined
        : action === 'spaces'
          ? { key: key.trim() }
          : action === 'sync' || action === 'remove'
            ? reference
            : draft
    const path = action === 'sync' ? 'save' : action
    try {
      const data = await api<Directory | Catalog | { items: Space[] }>(
        'video-accounts' + (action === 'load' ? '' : '/' + path),
        payload,
        false,
        signal,
      )
      if (controller.signal.aborted) return
      if (action === 'spaces') {
        const options = (data as { items: Space[] }).items.filter((s) => s.id !== '0')
        setSpaces(options)
        if (!options.some((s) => s.id === teamId)) setTeamId('0')
        setPreview(undefined)
        notify({
          text: options.length
            ? t('请选择扣费空间，再绑定账号。', 'Choose your billing space before connecting.')
            : t('仅找到个人空间。', 'Only your personal space is available.'),
        })
      } else if (action === 'preview') {
        const result = data as Catalog
        setPreview(result)
        notify({
          text:
            result.source === 'account'
              ? t('已读取账号模型，尚未保存。', 'Account models loaded. Changes are not saved yet.')
              : t(
                  '已载入内置目录，未核实账号权限。',
                  'Built-in presets loaded. Account permissions are unverified.',
                ),
        })
        requestAnimationFrame(() =>
          body.current?.querySelector('.pv-models')?.scrollIntoView({ block: 'nearest' }),
        )
      } else {
        const list = data as Directory
        const target =
          action === 'remove'
            ? undefined
            : account
              ? list.items.find((v) => v.id === account.id)
              : action === 'save'
                ? list.items.find((v) => !directory?.items.some((old) => old.id === v.id))
                : undefined
        setDirectory(list)
        const requested = action === 'load' && !directory && initialAccountId
        if (requested) {
          const existing = list.items.find((item) => item.id === requested)
          display(list, existing)
          if (existing) edit(true)
          else
            notify({
              error: true,
              text: t('该账号已移除，请重新选择。', 'That account was removed. Choose another.'),
            })
        } else display(list, target || list.items[0])
        if (write || (directory && directory.revision !== list.revision)) onChanged(target?.id)
        if (write) {
          notify({
            text:
              action === 'remove'
                ? t('已移除该账号及其模型。', 'Account and its models removed.')
                : action === 'sync'
                  ? t('模型目录已更新。', 'Model list updated.')
                  : t(
                      '账号已保存。返回模型列表即可选择，当前模型保持不变。',
                      'Account saved. Return to the picker to choose a model. Your selection is unchanged.',
                    ),
          })
        }
      }
    } catch (e) {
      if (controller.signal.aborted) return
      const server = e instanceof Error && 'status' in e
      const uncertain = write && (!server || Number(e.status) >= 500)
      const message =
        server && !(key.trim() && e.message.includes(key.trim()))
          ? statusLabel(e.message)
          : t('连接失败，请检查网络后重试。', 'Connection failed. Check your network and try again.')
      notify({
        error: true,
        reload: uncertain || (server && e.status === 409),
        text: uncertain
          ? t(
              '未收到保存结果。请重新读取账号列表，确认后再操作。',
              'No confirmation received. Reload your accounts before trying again.',
            )
          : message,
      })
    } finally {
      if (request.current === controller) {
        request.current = undefined
        setWorking(undefined)
      }
    }
  }

  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    void run('load')
    return () => {
      request.current?.abort()
      request.current = undefined
      el.close()
    }
  }, [])

  function changeKey(next: string) {
    setKey(next)
    setPreview(undefined)
    notify(undefined)
    if (!account) {
      setTeamId('0')
      setSpaces(undefined)
    }
  }
  function pick(id: string) {
    if (id === selected) return
    const item = directory?.items.find((v) => v.id === id)
    const p = providers.find((v) => v.id === id)
    if (item) go({ account: item })
    else if (p) go({ provider: p })
  }
  const close = () => go('close')
  const locked = working === 'save' || working === 'sync' || working === 'remove'
  const spaceLabel =
    teamId === '0'
      ? personal
      : (account?.teamName || spaces?.find((s) => s.id === teamId)?.name || t('团队空间', 'Team space')) +
        ' · ' +
        teamId
  const privacy = t('仅本人可用', 'Only you')
  const connected = t('已绑定', 'Connected')
  const add = t('添加账号', 'Add account')
  const getKey = t('获取密钥', 'Get a key')
  const spinner = <LoaderCircle className="spin" aria-hidden />
  const remove = t('移除账号', 'Remove account')
  const catalog = preview ||
    (!key.trim() && account) || {
      source: 'catalog' as const,
      models: provider.models.filter((v) => v.model !== 'happywan-prime-us' || region === 'us-east-1'),
    }

  return createPortal(
    <dialog
      ref={dialog}
      className="dialog personal-videos"
      aria-labelledby="pv-title"
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (confirmation) confirm(undefined)
        else close()
      }}
      onClick={(e) => {
        e.stopPropagation()
        if (e.target === dialog.current) close()
      }}
    >
      <header>
        <div className="pv-heading">
          <KeyRound aria-hidden />
          <strong id="pv-title">{t('我的云账号', 'My cloud accounts')}</strong>
          <span>
            <LockKeyhole aria-hidden />
            {privacy}
          </span>
        </div>
        <button
          type="button"
          className="icon"
          aria-label={t('关闭', 'Close')}
          disabled={locked}
          onClick={close}
        >
          <X />
        </button>
      </header>
      {!directory ? (
        <div className="pv-loading" role={notice?.error ? 'alert' : 'status'}>
          {notice?.error ? (
            <>
              <CircleAlert />
              <span>{notice.text}</span>
              <button className="minor" onClick={() => run('load')}>
                {t('重新加载', 'Retry')}
              </button>
            </>
          ) : (
            <>
              {spinner}
              {t('正在读取账号…', 'Loading accounts…')}
            </>
          )}
        </div>
      ) : (
        <div className="pv-layout">
          <nav aria-label={t('账号与服务商', 'Accounts and providers')} className="pv-nav">
            {!!count && (
              <>
                <h3>
                  {connected} · {count}
                </h3>
                {directory.items.map((a) => (
                  <button
                    key={a.id}
                    disabled={waiting}
                    aria-pressed={a.id === selected}
                    onClick={() => pick(a.id)}
                  >
                    <Mark id={a.provider} />
                    <span title={a.name}>
                      <strong>{a.name}</strong>
                      <small>
                        {providerName(a.provider)} · {a.models.length}
                      </small>
                    </span>
                    {selected === a.id && <ChevronRight />}
                  </button>
                ))}
              </>
            )}
            <h3>
              <Plus />
              {add}
            </h3>
            {providers.map((p) => (
              <button
                key={p.id}
                disabled={waiting}
                aria-pressed={p.id === selected}
                onClick={() => pick(p.id)}
              >
                <Mark id={p.id} />
                <span className="pv-provider">{label(p)}</span>
                {selected === p.id && <ChevronRight />}
              </button>
            ))}
          </nav>
          <div className="pv-mobile">
            <select
              value={selected}
              disabled={waiting}
              onChange={(e) => pick(e.target.value)}
              aria-label={t('账号与服务商', 'Accounts and providers')}
            >
              {!!count && (
                <optgroup label={connected}>
                  {directory.items.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} · {providerName(a.provider)}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label={add}>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {add} · {label(p)}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
          <form
            className="pv-main"
            onSubmit={(e) => {
              e.preventDefault()
              e.stopPropagation()
              if (form && canWrite && !confirmation) void run('save')
            }}
          >
            <div className="pv-content" ref={body}>
              <div className="pv-line pv-title">
                <Mark id={provider.id} />
                <div>
                  <h2>{account?.name || label(provider)}</h2>
                  <p>
                    {account
                      ? label(provider) + ' · ' + t('已绑定', 'Connected')
                      : t('绑定一次，即可选择多个模型。', 'Connect once for all supported models.')}
                  </p>
                </div>
                {form && provider.keyUrl && (
                  <a href={provider.keyUrl} target="_blank" rel="noopener noreferrer" className="pv-link">
                    {getKey}
                    <ExternalLink />
                  </a>
                )}
              </div>
              {account && (
                <div className="pv-info">
                  <span>
                    <CheckCircle2 />
                    {t('更新于 ', 'Updated ')}
                    {new Date(account.updatedAt).toLocaleString(t('zh-CN', 'en-US'), {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  {xyq && (
                    <span>
                      {t('扣费空间 · ', 'Billed to ')}
                      {spaceLabel}
                    </span>
                  )}
                  {happy && (
                    <span>
                      {workspace} · {regionName(region)}
                    </span>
                  )}
                </div>
              )}
              {form && (
                <fieldset className="pv-fields" disabled={waiting}>
                  <label>
                    <span>{t('账号名称', 'Account name')}</span>
                    <input
                      required
                      autoComplete="off"
                      maxLength={40}
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value)
                        notify(undefined)
                      }}
                    />
                  </label>
                  {happy && !account && (
                    <div className="pv-pair">
                      <label>
                        <span>{t('业务空间 ID', 'Workspace ID')}</span>
                        <input
                          required
                          spellCheck={false}
                          maxLength={63}
                          placeholder="ws-…"
                          autoComplete="off"
                          value={workspace}
                          onChange={(e) => {
                            setWorkspace(e.target.value.trim().toLowerCase())
                            changeKey('')
                          }}
                        />
                      </label>
                      <label>
                        <span>{t('地域', 'Region')}</span>
                        <select
                          value={region}
                          onChange={(e) => {
                            setRegion(e.target.value)
                            changeKey('')
                          }}
                        >
                          {happyRegions.map((code) => (
                            <option key={code} value={code}>
                              {regionName(code)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                  <label>
                    <span>
                      {keyLabel}
                      {account && <small>{t('留空保留原密钥', 'Leave blank to keep your key')}</small>}
                    </span>
                    <input
                      type="password"
                      required={!account}
                      autoComplete="new-password"
                      autoCapitalize="off"
                      spellCheck={false}
                      value={key}
                      onChange={(e) => changeKey(e.target.value)}
                      placeholder={
                        account
                          ? t('已保存，输入新密钥可替换', 'Saved. Enter a new key to replace it')
                          : t('粘贴密钥，不含 Bearer 前缀', 'Paste your key without Bearer')
                      }
                    />
                  </label>
                  <p>
                    {account && xyq
                      ? t(
                          '绑定后扣费空间固定。使用其他空间请新增账号。',
                          'To bill another space, add a separate account.',
                        )
                      : guide(provider.id)}
                  </p>
                  {xyq && !account && (
                    <div className="pv-pair pv-billing">
                      <label>
                        <span>{t('扣费空间', 'Billing space')}</span>
                        <select
                          value={teamId}
                          onChange={(e) => {
                            setTeamId(e.target.value)
                            setPreview(undefined)
                            notify(undefined)
                          }}
                        >
                          <option value="0">{personal}</option>
                          {spaces?.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} · {s.id}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        className="minor"
                        disabled={!key.trim()}
                        onClick={() => run('spaces')}
                      >
                        {working === 'spaces' ? spinner : <RefreshCw />}
                        {spaces ? t('刷新空间', 'Refresh spaces') : t('获取团队空间', 'Find team spaces')}
                      </button>
                    </div>
                  )}
                </fieldset>
              )}
              {!form && (
                <div className="pv-actions">
                  <button
                    type="button"
                    disabled={waiting}
                    className="minor"
                    onClick={() => {
                      edit(true)
                      notify(undefined)
                      confirm(undefined)
                    }}
                  >
                    <Pencil />
                    {t('编辑账号', 'Edit account')}
                  </button>
                  <button
                    type="button"
                    className="pv-link pv-delete"
                    disabled={waiting || busy}
                    onClick={() => {
                      notify(undefined)
                      confirm('remove')
                    }}
                  >
                    <Trash2 />
                    {remove}
                  </button>
                </div>
              )}
              <div className="pv-policy">
                <ShieldCheck />
                <span>
                  {t(
                    '密钥保存在画布服务器。生成时会将提示词和所选素材发送给服务商，按对应账号或空间计费。',
                    'Keys are stored on the canvas server. Rendering sends your prompt and media to the provider and bills the selected account or space.',
                  )}
                  {form && !window.isSecureContext && (
                    <strong>
                      {t(
                        ' 当前连接未加密，请在可信网络或 HTTPS 下填写密钥。',
                        ' This connection is unencrypted. Use a trusted network or HTTPS.',
                      )}
                    </strong>
                  )}
                </span>
              </div>
              <Models catalog={catalog} preview={!!preview} />
            </div>
            <div className="pv-footer">
              {confirmation ? (
                <>
                  <div role="alert" className="pv-notice" data-error="true">
                    <CircleAlert />
                    {confirmation === 'remove'
                      ? t(
                          '移除后，这个账号的模型会从列表消失。已生成的视频保留，相关镜头需重新选择模型。',
                          'Removing this account removes its models. Existing videos stay available. Reselect a model for affected shots.',
                        )
                      : t(
                          '尚未保存密钥。离开会清空本次输入。',
                          'The key has not been saved. Leaving will clear your input.',
                        )}
                  </div>
                  <div className="pv-buttons">
                    <button type="button" className="minor" onClick={() => confirm(undefined)}>
                      {cancel}
                    </button>
                    <button
                      type="button"
                      className="minor pv-danger"
                      disabled={confirmation === 'remove' && busy}
                      onClick={() => (confirmation === 'remove' ? run('remove') : go(confirmation, true))}
                    >
                      {confirmation === 'remove'
                        ? t('确认移除', 'Remove account')
                        : t('放弃输入', 'Discard changes')}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {working === 'remove' && (
                    <div role="status" className="pv-notice">
                      {spinner}
                      {t('正在移除账号…', 'Removing account…')}
                    </div>
                  )}
                  {notice && (
                    <div
                      className="pv-notice"
                      data-error={!!notice.error}
                      role={notice.error ? 'alert' : 'status'}
                    >
                      {notice.error ? <CircleAlert /> : <Check />}
                      <span>{notice.text}</span>
                      {notice.reload && (
                        <button
                          type="button"
                          className="pv-link"
                          disabled={waiting}
                          onClick={() => run('load')}
                        >
                          {t('重新读取', 'Reload')}
                        </button>
                      )}
                    </div>
                  )}
                  {busy && (
                    <p>
                      {t(
                        '请等待当前任务操作完成后再修改账号。',
                        'Wait for the current operation before changing accounts.',
                      )}
                    </p>
                  )}
                  {form ? (
                    <div className="pv-buttons">
                      {editing && (
                        <button
                          type="button"
                          disabled={waiting}
                          className="pv-link"
                          onClick={() => go('cancel')}
                        >
                          {cancel}
                        </button>
                      )}
                      <button
                        className="minor"
                        type="button"
                        disabled={!canRead || waiting}
                        onClick={() => run('preview')}
                      >
                        {working === 'preview' ? spinner : <ScanLine />}
                        {t('预览模型', 'Preview models')}
                      </button>
                      <button className="primary" type="submit" disabled={!canWrite}>
                        {working === 'save' ? spinner : <Check />}
                        {working === 'save'
                          ? t('正在同步…', 'Syncing…')
                          : editing
                            ? t('保存修改', 'Save changes')
                            : t('绑定并同步', 'Connect & sync')}
                      </button>
                    </div>
                  ) : (
                    <div className="pv-buttons">
                      <button
                        type="button"
                        disabled={waiting || busy}
                        className="minor"
                        onClick={() => run('sync')}
                      >
                        {working === 'sync' ? spinner : <RefreshCw />}
                        {working === 'sync' ? t('同步中…', 'Syncing…') : t('同步模型', 'Sync models')}
                      </button>
                      <button type="button" disabled={locked} className="primary" onClick={close}>
                        {t('返回选模型', 'Choose a model')}
                        <ArrowRight />
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </form>
        </div>
      )}
    </dialog>,
    document.body,
  )
}
