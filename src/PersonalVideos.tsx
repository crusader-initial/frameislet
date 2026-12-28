import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CircleAlert,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { accountProviders } from '../shared/videoAccounts.mjs'
import { videoDescriptor, videoProtocols } from '../shared/protocols.mjs'
import { providerFor } from '../shared/providers.mjs'
import { api, type Connection, type Health, type VideoChoiceState } from './model'
import { PlatformMark, platformOf, modelTitle } from './ModelPicker'
import { VideoConnection, profileName, type Profiles, type Profile } from './VideoConnection'
import { PlatformAccount, type Directory, type Target } from './PlatformAccount'
import { statusLabel, t } from './language'
import { team } from './team'
import { msr } from './ltx'
import './personal-videos.css'

type Props = {
  busy: boolean
  onChanged: (id?: string) => void
  canManage: boolean
  initialAccountId?: string
  initialPlatformId?: string
  initialProfileId?: string
  initialProtocol?: string
  preferTeam?: boolean
  health?: Health
}
type Library = { personal?: Directory; managed?: Directory; profiles?: Profiles; shared: Connection[] }
type View = {
  editAccount?: boolean
  platform: string
  account?: Target
  adding?: boolean
  adopt?: string
  profile?: string
  protocol?: string
  managed?: boolean
}
const labels: Record<string, [string, string]> = {
  xyq: [t('小云雀积分', 'Xiaoyunque credits'), t('Seedance 系列 · 空间积分', 'Seedance · space credits')],
  happywan: [t('阿里云百炼', 'Alibaba Cloud'), 'HappyWan · Model Studio'],
  seedance: [t('即梦 · 火山方舟', 'Volcengine Ark'), t('Seedance 系列 · API 计费', 'Seedance · metered API')],
  hailuo: [t('海螺视频', 'Hailuo'), 'MiniMax · Hailuo'],
  siliconflow: [t('硅基流动', 'SiliconFlow'), 'SiliconFlow · MiniMax H3'],
  wavespeed: ['WaveSpeed', 'InfiniteTalk · LongCat Avatar'],
  ltx: [t('LTX 云服务', 'LTX Cloud'), 'Lightricks · LTX-2.5'],
  self: [
    t('自部署', 'Self-hosted'),
    t('管理自己的推理服务，按模型使用对应的接口。', 'Connect to your own inference servers.'),
  ],
  custom: [
    t('自定义网关', 'Custom gateway'),
    t('按协议接入第三方托管服务或自己的网关。', 'Connect compatible hosts or your own gateway.'),
  ],
}
const cloudIds = accountProviders.map((p) => p.id)
const localIds = ['self', 'custom']
const platformFor = (profile: Profile) => platformOf({ ...profile, revision: '' })
const cancelMessage = t('放弃还没保存的修改？', 'Discard unsaved changes?')
const addLabel = t('添加账号', 'Add account')
const backLabel = t('返回平台', 'Back to platform')
const editLabel = t('编辑', 'Edit')
const loading = <LoaderCircle className="spin" aria-hidden />
function legacyList(lib: Library, id: string) {
  return lib.profiles?.items.filter((p) => !p.platformId && platformFor(p) === id) || []
}
function accounts(lib: Library, id: string) {
  return [
    ...(lib.personal?.items || []).map((a) => ({ ...a, managed: false })),
    ...(lib.managed?.items || []).map((a) => ({ ...a, managed: true })),
  ].filter((a) => a.provider === id)
}
function initialView(props: Props, lib: Library): View {
  const { initialProfileId, initialProtocol, initialAccountId, initialPlatformId } = props
  const profile = lib.profiles?.items.find((p) => p.id === initialProfileId)
  const target = initialPlatformId || profile?.platformId
  const matched = target
    ? lib.managed?.items.find((a) => a.id === target)
    : lib.personal?.items.find((a) => a.id === initialAccountId)
  if (matched)
    return { platform: matched.provider, editAccount: true, account: { id: matched.id, managed: !!target } }
  if (profile && !profile.platformId) return { platform: platformFor(profile), profile: profile.id }
  if (initialProtocol) {
    const platform = platformOf({ id: 'new', revision: '', name: '', protocol: initialProtocol })
    return { platform, protocol: providerFor(initialProtocol) ? undefined : initialProtocol }
  }
  const first = cloudIds.find(
    (id) =>
      accounts(lib, id).length || legacyList(lib, id).length || lib.shared.some((c) => platformOf(c) === id),
  )
  return { platform: first || 'xyq' }
}

export function PersonalVideos(props: Props & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [locked, setLocked] = useState(false)
  const [dirty, setDirty] = useState(false)
  function close() {
    if (!locked && (!dirty || window.confirm(cancelMessage))) props.onClose()
  }
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby="pv-title"
      className="dialog personal-videos"
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        close()
      }}
      onClick={(e) => {
        e.stopPropagation()
        if (e.target === dialog.current) close()
      }}
    >
      <header>
        <strong id="pv-title">
          <SlidersHorizontal />
          {t('管理视频平台', 'Manage video platforms')}
        </strong>
        <button
          type="button"
          className="icon"
          aria-label={t('关闭', 'Close')}
          onClick={close}
          disabled={locked}
        >
          <X />
        </button>
      </header>
      <PlatformHub {...props} guardDirty={setDirty} guardPending={setLocked} finish={close} />
    </dialog>,
    document.body,
  )
}

export function PlatformHub(
  props: Props & {
    guardDirty?: (dirty: boolean) => void
    guardPending?: (v: boolean) => void
    finish?: () => void
  },
) {
  const { busy, onChanged, canManage, preferTeam, health, finish } = props
  const [library, show] = useState<Library>()
  const [view, setView] = useState<View>({ platform: 'xyq' })
  const [dirty, setDirty] = useState(false)
  const [pending, setPending] = useState(false)
  const [problem, report] = useState('')
  const [notice, notify] = useState('')
  const content = useRef<HTMLDivElement>(null)
  const sequence = useRef(0)
  const isTeam = team.mode === 'team'
  const defaultManaged = canManage && (!isTeam || !!preferTeam)
  const { platform } = view
  function jump(next: View) {
    setView(next)
    notify('')
    content.current?.scrollTo(0, 0)
  }
  function go(next: View) {
    if (pending || (dirty && !window.confirm(cancelMessage))) return
    if (view.profile || view.protocol) void load(next)
    else jump(next)
  }
  async function load(next?: View, message = '') {
    const n = ++sequence.current
    show(undefined)
    report('')
    notify('')
    try {
      const get = <T,>(path: string) => api<T>(path, undefined, false, AbortSignal.timeout(12000))
      const [personal, managed, profiles, choices] = await Promise.all([
        get<Directory>('video-accounts').catch(() => undefined),
        canManage ? get<Directory>('video-platforms') : undefined,
        canManage ? get<Profiles>('settings/profiles') : undefined,
        !canManage ? get<VideoChoiceState>('video-choice') : undefined,
      ])
      if (n !== sequence.current) return
      if (managed && profiles && managed.revision !== profiles.revision)
        throw Error(t('模型设置已更新，请刷新。', 'Settings changed. Reload.'))
      const data = {
        personal,
        managed,
        profiles,
        shared: choices?.videoChoices.items.filter((p) => !p.personal) || [],
      }
      show(data)
      const chosen = next || initialView(props, data)
      jump(chosen)
      notify(message)
    } catch (err) {
      if (n === sequence.current)
        report(err instanceof Error ? statusLabel(err.message) : t('读取失败', 'Could not load settings'))
    }
  }
  useEffect(() => {
    void load()
    return () => {
      sequence.current++
    }
  }, [])
  useEffect(() => {
    props.guardDirty?.(dirty)
  }, [dirty, props.guardDirty])
  useEffect(() => {
    props.guardPending?.(pending)
  }, [pending, props.guardPending])
  function reload() {
    if (!pending && (!dirty || window.confirm(cancelMessage))) {
      void load({ platform })
      onChanged()
    }
  }
  if (!library)
    return (
      <div className="pv-loading" role={problem ? 'alert' : 'status'}>
        {problem ? (
          <>
            <CircleAlert />
            {problem}
            <button className="minor" onClick={() => void load()}>
              {t('重试', 'Retry')}
            </button>
          </>
        ) : (
          <>
            {loading}
            {t('读取平台设置…', 'Loading platforms…')}
          </>
        )}
      </div>
    )
  const rows = accounts(library, platform)
  const provider = accountProviders.find((p) => p.id === platform)
  const legacy = legacyList(library, platform)
  const shared = library.shared.filter((p) => platformOf(p) === platform)
  const adopt = legacy.find((p) => p.id === view.adopt)
  const advanced = canManage && !!(view.profile || view.protocol)
  const account =
    view.adding || adopt
      ? undefined
      : rows.find((a) => a.id === view.account?.id) ||
        rows.find((a) => a.managed === defaultManaged) ||
        rows[0]
  const managed = account?.managed ?? (adopt ? true : (view.managed ?? defaultManaged))
  const directory = managed ? library.managed : library.personal
  const [title, desc] = labels[platform]
  const used = new Set(directory?.items.map((a) => a.name.toLowerCase()))
  let defaultName = title
  for (let i = 2; used.has(defaultName.toLowerCase()); i++) defaultName = title + ' ' + i
  const connected = !!(rows.length + shared.length + legacy.length)
  const adding = !!provider && !adopt && !account && (!connected || view.adding)
  const local = localIds.includes(platform)
  function count(id: string) {
    return (
      accounts(library!, id).reduce((n, a) => n + a.models.length, 0) +
      legacyList(library!, id).length +
      library!.shared.filter((p) => platformOf(p) === id).length
    )
  }
  function tab(id: string) {
    const n = count(id)
    return (
      <button
        key={id}
        type="button"
        disabled={pending}
        aria-pressed={id === platform}
        onClick={() => {
          if (id !== platform || advanced || view.adding || adopt) go({ platform: id })
        }}
      >
        <PlatformMark id={id} />
        <span>{labels[id][0]}</span>
        {n > 0 ? <b title={t(n + ' 个模型', n + ' models')}>{n}</b> : <small>{t('未接入', 'Off')}</small>}
      </button>
    )
  }
  const back = () => go({ platform })
  function editorSaved(profiles?: Profiles, removed?: boolean) {
    onChanged()
    if (removed) {
      void load({ platform }, t('已移除连接。', 'Connection removed.'))
      return
    }
    if (profiles) show((old) => old && { ...old, profiles })
  }
  const showScope = adding && isTeam && canManage
  const add = () => go({ platform, adding: true })
  return (
    <div className="pv-layout" data-dirty={dirty} data-pending={pending}>
      <nav className="pv-nav" aria-label={t('视频平台', 'Video platforms')}>
        <div className="pv-line">
          <h3>{t('官方平台', 'Providers')}</h3>
          <button
            type="button"
            disabled={pending}
            className="icon"
            aria-label={t('刷新平台', 'Refresh platforms')}
            onClick={reload}
          >
            <RefreshCw />
          </button>
        </div>
        {cloudIds.map(tab)}
        <h3>{t('自有服务', 'Infrastructure')}</h3>
        {localIds.map(tab)}
      </nav>
      <div className="pv-mobile">
        <select
          aria-label={t('切换平台', 'Switch platforms')}
          value={platform}
          disabled={pending}
          onChange={(e) => go({ platform: e.target.value })}
        >
          {[...cloudIds, ...localIds].map((id) => (
            <option value={id} key={id}>
              {labels[id][0]} · {count(id) || t('未接入', 'Not connected')}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="icon"
          onClick={reload}
          disabled={pending}
          aria-label={t('刷新平台', 'Refresh platforms')}
        >
          <RefreshCw />
        </button>
      </div>
      <div className="pv-content" ref={content}>
        {advanced ? (
          <div className="pv-advanced">
            <button type="button" className="pv-back" onClick={back} disabled={pending}>
              <ArrowLeft />
              {backLabel} · {title}
            </button>
            <VideoConnection
              key={view.profile || view.protocol}
              setPending={setPending}
              setDirty={setDirty}
              busy={busy ? 'busy' : undefined}
              health={health}
              connect={editorSaved}
              initialProfileId={view.profile}
              initialProtocol={view.protocol}
            />
          </div>
        ) : (
          <>
            <div className="pv-title">
              <PlatformMark id={platform} />
              <div>
                <h2>{title}</h2>
                <p>{desc}</p>
              </div>
              {provider && connected && !adding && !adopt && (
                <button type="button" disabled={pending} className="minor" onClick={add}>
                  <Plus />
                  {addLabel}
                </button>
              )}
            </div>
            {provider && !library.personal && (
              <div role="alert" className="pv-feedback warning">
                <CircleAlert />
                {t(
                  '个人账号列表读取失败，个人接入暂不可用。',
                  'Personal accounts could not be loaded. Personal setup is unavailable.',
                )}
                <button type="button" onClick={reload} disabled={pending}>
                  {t('重试', 'Retry')}
                </button>
              </div>
            )}
            {notice && (
              <div role="status" className="pv-feedback">
                <Check />
                {notice}
                {finish && (
                  <button type="button" onClick={finish}>
                    {t('返回选模', 'Pick model')}
                    <ChevronRight />
                  </button>
                )}
              </div>
            )}
            {provider && !adding && !adopt && rows.length > 1 && (
              <div className="pv-tabs">
                {rows.map((a) => (
                  <button
                    type="button"
                    key={a.id}
                    disabled={pending}
                    onClick={() => {
                      if (account !== a) go({ platform, account: a })
                    }}
                    aria-pressed={account === a}
                  >
                    {a.name}
                    {isTeam && <small>{a.managed ? t('团队', 'Team') : t('个人', 'Personal')}</small>}
                  </button>
                ))}
              </div>
            )}
            {showScope && (
              <div className="pv-owner">
                <span>{t('账号归属', 'Account owner')}</span>
                <div>
                  {[false, true].map((v) => (
                    <button
                      type="button"
                      key={String(v)}
                      disabled={pending || (!v && !library.personal)}
                      aria-pressed={managed === v}
                      onClick={() => {
                        if (v !== managed) go({ ...view, managed: v })
                      }}
                    >
                      {v ? t('团队管理', 'Team-managed') : t('个人使用', 'Personal')}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {provider && directory && (account || adopt || adding) && (
              <PlatformAccount
                initialEdit={view.editAccount}
                key={[platform, account?.id, adopt?.id, managed].join(':')}
                {...{
                  account,
                  adopt,
                  provider,
                  directory,
                  managed,
                  busy,
                  defaultName,
                  setDirty,
                  setPending,
                  reload,
                }}
                cancel={adopt || (adding && connected) ? back : undefined}
                saved={(account, message) => {
                  onChanged(account?.id)
                  void load({ platform, account }, message)
                }}
              />
            )}
            {!adopt && !adding && (
              <>
                {!!shared.length && (
                  <section className="pv-group">
                    <h3>
                      {t('团队共享', 'Shared by your team')} · {shared.length}
                    </h3>
                    {shared.map((p) => (
                      <div key={p.id} className="pv-service">
                        <div>
                          <strong>{modelTitle(p)}</strong>
                          <p>{p.platformName || p.name}</p>
                        </div>
                      </div>
                    ))}
                  </section>
                )}
                {!!legacy.length && (
                  <section className="pv-group">
                    <h3>
                      {local
                        ? t('已配置服务', 'Configured services')
                        : t('旧版单模型连接', 'Existing single-model connections')}
                    </h3>
                    {legacy.map((p) => (
                      <div key={p.id} className="pv-service">
                        <div>
                          <strong>{profileName(p)}</strong>
                          <p>
                            {[
                              p.id === library.profiles?.activeId
                                ? t('默认模型', 'Default')
                                : isTeam
                                  ? p.teamVisible
                                    ? t('团队共享', 'Team')
                                    : t('仅管理员', 'Admins only')
                                  : '',
                              local ? p.base : p.model,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                        <div className="pv-tools">
                          {provider && p.id !== 'default' && !(isTeam && p.teamId === '0') && (
                            <button
                              type="button"
                              className="pv-link"
                              disabled={pending}
                              onClick={() => go({ platform, adopt: p.id })}
                            >
                              {t('升级为平台账号', 'Upgrade connection')}
                            </button>
                          )}
                          <button
                            type="button"
                            className="minor"
                            disabled={pending}
                            onClick={() => go({ platform, profile: p.id })}
                          >
                            <Pencil />
                            {editLabel}
                          </button>
                        </div>
                      </div>
                    ))}
                  </section>
                )}
                {local &&
                  (canManage ? (
                    <section className="pv-group">
                      <h3>{t('添加服务', 'Add service')}</h3>
                      {(platform === 'self'
                        ? ['h3', msr]
                        : Object.keys(videoProtocols).filter(
                            (id) => !providerFor(id) && !['h3', msr].includes(id),
                          )
                      ).map((id) => (
                        <button
                          type="button"
                          key={id}
                          className="pv-new"
                          onClick={() => go({ platform, protocol: id })}
                        >
                          <Plus />
                          <div>
                            <strong>{id === 'h3' ? 'MiniMax H3' : videoDescriptor(id).name}</strong>
                            <p>
                              {id === 'h3'
                                ? t('Ref2VA · 多图与音视频参考', 'Ref2VA · images, audio & video')
                                : id === msr
                                  ? t('ComfyUI · 多图与音色', 'ComfyUI · images & voices')
                                  : videoDescriptor(id).path}
                            </p>
                          </div>
                          <ChevronRight />
                        </button>
                      ))}
                      {platform === 'custom' && (
                        <p>
                          {t(
                            '可在新建服务里安装适配器，或选择兼容的协议。',
                            'Install an adapter or choose a compatible protocol in the service editor.',
                          )}
                        </p>
                      )}
                    </section>
                  ) : (
                    <p className="pv-hint">
                      {t(
                        '由管理员维护。需要新增或修改服务时，请联系团队管理员。',
                        'Ask the team administrator to add or update these services.',
                      )}
                    </p>
                  ))}
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
