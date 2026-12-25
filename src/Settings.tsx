import { ProfileLimits } from './ProfileLimits'
import { profileLimits } from '../shared/profileLimits.mjs'
import type { Capabilities } from './model'
import { happyRegions, happyBase, parseHappyBase, providerFor, providerIds } from '../shared/providers.mjs'
import { team } from './team'
import { t, statusLabel } from './language'
import { msr, msrGuide } from './ltx'
import { useEffect, useState } from 'react'
import { Cable, Check, ExternalLink, LoaderCircle, Plus, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react'
import { api, usesStartupName, type Health, type Connection } from './model'
import { XyqSpacePicker, xyqModelName, type XyqSpace } from './XyqCredits'
import './provider-profiles.css'
import { ImageConnection } from './ImageConnection'
import type { ImageSettings } from './imageSettings'
import { videoProtocols, videoDescriptor, videoLimits, configureAdapters } from '../shared/protocols.mjs'
import { VideoAdapters, CapabilitySummary, type AdapterAction } from './VideoAdapters'
import type { parseAdapter } from '../shared/videoLimits.mjs'

type Profile = {
  capabilities?: Capabilities
  teamId?: string
  teamName?: string
  teamVisible?: boolean
  external?: boolean
  recoveries?: Array<{ id: string; status: string; projectId: string }>
  protocol?: string
  id: string
  name: string
  base: string
  model: string
  hasKey: boolean
  pollSeconds: number
}
type Profiles = {
  adapters?: ReturnType<typeof parseAdapter>[]
  activeId: string
  revision: string
  items: Profile[]
}
type Action = 'test' | 'save' | 'activate' | 'remove' | 'reset' | 'load' | 'adapters'
type Confirmation = { action: 'reset' | 'remove' } | { action: 'discard'; id: string }
const blank: Profile = { id: 'new', name: '', base: '', model: '', hasKey: false, pollSeconds: 5 }

function connectionPreset(id: string) {
  if (id !== msr) return providerFor(id)
  const { fallback, placeholder } = videoDescriptor(msr)
  return { name: fallback, base: placeholder, model: fallback }
}

function presetProfile(id: string, list: Profiles): Profile {
  const preset = connectionPreset(id)
  if (!preset) return blank
  const used = new Set(list.items.map((p) => p.name.toLowerCase()))
  let name = preset.name
  for (let i = 2; used.has(name.toLowerCase()); i++) name = preset.name + ' ' + i
  return { ...blank, name, protocol: id, base: preset.base, model: preset.model }
}

function presetHint(id: string) {
  const preset = providerFor(id)
  if (preset.family === 'wavespeed')
    return preset.maxAudio === 2
      ? t('WaveSpeed · 双人合照 + 2 段音频', 'WaveSpeed · Duo photo + 2 clips')
      : t('WaveSpeed · 单人图 + 1 段音频', 'WaveSpeed · Portrait + 1 clip')
  if (preset.family === 'ltx')
    return preset.maxAudio
      ? t('LTX · 首帧 + 1 段音频', 'LTX · First frame + 1 audio clip')
      : t('LTX · 首帧 + 自动生成声音', 'LTX · First frame + generated audio')
  return preset.service
}

// Only the implicit startup profile has a system-generated name.
function profileName(profile: Profile) {
  if (!usesStartupName(profile)) return profile.name
  const model = profile.model || videoDescriptor(profile.protocol).fallback
  return (
    model +
    ' · ' +
    (profile.name === '本机配置' ? t('本机配置', 'Local settings') : t('启动配置', 'Startup profile'))
  )
}

function normalize(value: string) {
  try {
    return new URL(value.trim()).href.replace(/\/+$/, '')
  } catch {
    return ''
  }
}
type VideoProps = {
  health?: Health
  connect: (connection: Connection) => void
  busy?: string
  initialProtocol?: string
  initialProfileId?: string
}
type SettingsProps = VideoProps & {
  imageChanged?: (settings: ImageSettings) => void
  initialTab?: 'image' | 'video'
}
export function Settings({ imageChanged, initialTab = 'video', ...video }: SettingsProps) {
  const [tab, select] = useState(initialTab)
  const [imageOpened, visitImage] = useState(initialTab === 'image')
  return (
    <>
      <div className="connection-tabs" role="group" aria-label={t('生成类型', 'Generation type')}>
        <button type="button" aria-pressed={tab === 'video'} onClick={() => select('video')}>
          {t('视频服务', 'Video service')}
        </button>
        <button
          type="button"
          aria-pressed={tab === 'image'}
          onClick={() => {
            visitImage(true)
            select('image')
          }}
        >
          {t('图像服务', 'Image service')}
        </button>
      </div>
      <div hidden={tab !== 'video'}>
        <VideoConnection {...video} />
      </div>
      {imageOpened && (
        <div hidden={tab !== 'image'}>
          <ImageConnection changed={imageChanged} />
        </div>
      )}
    </>
  )
}
function VideoConnection({ health, connect, busy, initialProtocol, initialProfileId }: VideoProps) {
  const [profiles, setProfiles] = useState<Profiles>()
  const [saved, setSaved] = useState<Profile>()
  const [name, setName] = useState('')
  const [protocol, setProtocol] = useState('h3')
  const [caps, setCaps] = useState<Capabilities>({})
  const [address, setBase] = useState('')
  const [workspace, setWorkspace] = useState('')
  const [region, setRegion] = useState(happyRegions[0])
  const base = protocol === 'happywan' ? happyBase(workspace, region) : address
  function changeWorkspace(id: string, location: string) {
    setWorkspace(id.trim().toLowerCase())
    setRegion(location)
    received(undefined)
    setKey('')
    clear(false)
    if (location !== 'us-east-1' && model === 'happywan-prime-us') setModel('happywan-prime')
  }
  const [model, setModel] = useState('')
  const [seconds, setSeconds] = useState('')
  const [key, setKey] = useState('')
  const [space, setSpace] = useState<XyqSpace>()
  const [external, setExternal] = useState(false)
  const [visible, publish] = useState(false)
  const [makeDefault, setDefault] = useState(false)
  const [saveCopy, setSaveCopy] = useState(false)
  const [addFamily, setAddFamily] = useState(false)
  const isTeam = team.mode === 'team'
  const xyq = protocol === 'xyq'
  const ltx = protocol === msr
  const personalOnly = xyq && isTeam && (!space || space.id === '0')
  const vendor = providerFor(protocol)
  const [clearKey, clear] = useState(false)
  const [working, work] = useState<Action>()
  const [feedback, show] = useState<{ text: string; ok: boolean }>()
  const [probe, received] = useState<Health & { testedModel?: string }>()
  const [confirm, ask] = useState<Confirmation>()
  const descriptor = videoDescriptor(protocol)
  function configuredLimits() {
    try {
      return profileLimits({ protocol, model, base, capabilities: caps })
    } catch {
      return videoLimits(protocol, model, base)
    }
  }
  const active = profiles?.items.find((item) => item.id === profiles.activeId)
  const fallback = saved?.id === 'default'
  const creating = saved?.id === 'new'
  const family = vendor?.family
    ? providerIds.filter((id) => {
        const preset = providerFor(id)
        return preset.family === vendor.family && preset.base === vendor.base
      })
    : []
  const missing = family.filter((id) => !profiles?.items.some((p) => p.protocol === id))
  const offerFamily = creating && missing.length > 1 && missing.includes(protocol)
  const bulk = offerFamily && addFamily
  const platform = vendor?.family === 'ltx' ? 'LTX' : vendor?.service
  const copying = fallback && saveCopy
  const canKeepDefault = creating || saved?.id !== active?.id || copying
  const privateConflict = personalOnly && !!space && ((fallback && !copying) || !canKeepDefault)
  const switching =
    !!saved && (normalize(base) !== normalize(saved.base) || protocol !== (saved.protocol || 'h3'))
  const keep = saved?.hasKey && !switching && !clearKey
  const modified =
    !!saved &&
    (name !== (usesStartupName(saved) ? '' : saved.name) ||
      base !== saved.base ||
      protocol !== (saved.protocol || 'h3') ||
      model !== saved.model ||
      JSON.stringify(caps) !== JSON.stringify(saved.capabilities ?? {}) ||
      (xyq && space?.id !== saved.teamId) ||
      seconds !== String(saved.pollSeconds) ||
      visible !== !!saved.teamVisible ||
      external !== !!saved.external ||
      !!key ||
      clearKey ||
      bulk ||
      copying)
  const dirty = modified || makeDefault
  const tested =
    probe ||
    (!switching &&
    (!xyq || space?.id === saved?.teamId) &&
    !key &&
    !clearKey &&
    saved?.id === active?.id &&
    active?.id === health?.connection?.id &&
    !health?.changed
      ? health
      : undefined)
  const models = tested?.models
  const discovered = (probe ? probe.testedModel : saved?.model) === model.trim() ? tested?.limits : undefined
  const activating = !personalOnly && !creating && !modified && makeDefault && canKeepDefault

  function fill(value: Profile) {
    if (
      value.id === 'new' &&
      isTeam &&
      (!value.protocol || value.protocol === 'h3' || value.protocol === msr)
    )
      value = { ...value, teamVisible: true }
    received(undefined)
    setSaved(value)
    setSpace(value.teamId ? { id: value.teamId, name: value.teamName || '' } : undefined)
    publish(!!value.teamVisible)
    setExternal(!!value.external)
    setDefault(false)
    setAddFamily(false)
    setSaveCopy(false)
    setName(usesStartupName(value) ? '' : value.name)
    setProtocol(value.protocol || 'h3')
    setCaps(value.capabilities ?? {})
    const scope = parseHappyBase(value.base)
    setWorkspace(scope?.workspace || '')
    setRegion(scope?.region || happyRegions[0])
    setBase(value.base)
    setModel(value.model || '')
    setSeconds(String(value.pollSeconds))
    setKey('')
    clear(false)
    show(undefined)
    ask(undefined)
  }
  function choose(id: string, discard = false) {
    if (dirty && !discard) {
      ask({ action: 'discard', id })
      return
    }
    if (id.startsWith('preset:') && profiles) {
      fill(presetProfile(id.slice(7), profiles))
      return
    }
    const entry = profiles?.items.find((item) => item.id === id)
    fill(entry || blank)
  }
  function selectProtocol(id: string) {
    if (protocol === id) return
    received(undefined)
    show(undefined)
    const next = connectionPreset(id)
    const previous = connectionPreset(protocol)
    if (next) {
      setWorkspace('')
      setRegion(happyRegions[0])
      setBase(next.base)
      setModel(next.model)
      if (!name.trim() || name === previous?.name) setName(next.name)
      if (id === msr) setExternal(false)
    } else if (previous) {
      setBase('')
      setModel('')
      if (name === previous.name) setName('')
    }
    setProtocol(id)
    setCaps({})
    setSpace(undefined)
    if (creating && isTeam) publish(id === 'h3' || id === msr)
    else if (bulk || id === 'xyq' || (isTeam && (providerFor(id) || (id !== 'h3' && id !== msr))))
      publish(false)
    setAddFamily(false)
    setDefault(false)
    setKey('')
    clear(false)
    ask(undefined)
  }
  async function adapters(change: AdapterAction) {
    if (working || busy || !profiles) throw Error(t('稍后再试', 'Try again later'))
    work('adapters')
    try {
      const list = await api<Profiles>('settings/adapters', { ...change, revision: profiles.revision })
      const selected = list.items.find((item) => item.id === list.activeId)
      if (!selected) throw Error(t('请重新加载设置。', 'Reload settings.'))
      configureAdapters(list.adapters)
      setProfiles(list)
      if (change.action === 'remove' && protocol === change.id) selectProtocol('h3')
      if (!health?.changed)
        connect({
          id: selected.id,
          base: selected.base,
          revision: list.revision,
          name: selected.name,
          protocol: selected.protocol,
          teamId: selected.teamId,
          teamName: selected.teamName,
          model: selected.model,
        })
    } finally {
      work(undefined)
    }
  }
  async function perform(action: Action, ignoreTarget = false) {
    if (working || (busy && action !== 'test' && action !== 'load')) return
    if (xyq && !space && (action === 'test' || action === 'save'))
      return show({
        ok: false,
        text: t('请读取并选择小云雀扣费空间。', 'Load and select a Xiaoyunque billing space.'),
      })
    if (privateConflict && action === 'save') return
    if (protocol === 'happywan' && !base && (action === 'save' || action === 'test'))
      return show({
        ok: false,
        text: t(
          '请从阿里云百炼复制业务空间 ID，并选择对应地域。',
          'Enter your Alibaba Cloud Model Studio workspace ID and select its region.',
        ),
      })
    work(action)
    ask(undefined)
    show(undefined)
    // Editing a profile must not reset the operator's personal workspace choice.
    const preserve = action === 'save' && (bulk || !makeDefault)
    const ref = { id: saved?.id, revision: profiles?.revision }
    const body = {
      protocol,
      external: !!vendor || external,
      capabilities: !vendor && Object.keys(caps).length ? caps : null,
      base: base.trim(),
      model: model.trim(),
      ...(xyq && space && { teamId: space.id, teamName: space.name }),
      pollSeconds: Number(seconds),
      ...(key ? { key } : {}),
      clearKey,
    }
    try {
      if (action === 'test') {
        const h = await api<Health>('settings/test', {
          ...body,
          profileId: saved?.id,
          revision: profiles?.revision,
        })
        received({ ...h, testedModel: body.model })
        show({
          ok: h.ok && h.modelListed !== false,
          text:
            ltx && h.ok && h.modelListed !== false
              ? t(
                  'ComfyUI 已连接，MSR 节点和权重已就绪。未提交生成任务。',
                  'Connected to ComfyUI. MSR nodes and weights are available. No render submitted.',
                )
              : h.ok && h.configuredOnly
                ? t(
                    '已检查地址、模型和密钥格式。未向平台验证密钥或提交付费任务。',
                    'Settings checked locally. Credentials and billing access have not been verified.',
                  )
                : h.ok
                  ? (h.modelListUnsupported
                      ? t(
                          '服务已连接。此网关没有模型列表，使用协议限制。',
                          'Connected. No model list. Using protocol limits.',
                        )
                      : h.modelListed === false
                        ? t(
                            '服务已连接，模型 ID 未在列表中。请检查拼写或确认服务支持该别名。',
                            'Connected. Model ID not listed. Check the spelling or confirm the alias.',
                          )
                        : h.modelListed === true
                          ? xyq
                            ? t(
                                '账号已列出该模型，空间权限以实际生成为准。',
                                'Listed for this account. Space access is verified at render time. ',
                              )
                            : t('服务已连接，模型 ID 已匹配。', 'Connected. Model ID matched.')
                          : t(
                              '服务已连接，生成时使用服务默认模型。',
                              'Connected. Rendering uses the service default.',
                            )) + t('未提交生成任务。', ' No render submitted.')
                  : h.error || t('连接失败，请检查服务地址', 'Connection failed. Check the service URL.'),
        })
      } else {
        const path = 'settings/profiles'
        if (action === 'reset') await api('settings/reset', { revision: profiles?.revision })
        const list =
          action === 'load' || action === 'reset'
            ? await api<Profiles>(path)
            : await api<Profiles>(
                path + '/' + action,
                action === 'save'
                  ? {
                      ...ref,
                      ...body,
                      name: name.trim(),
                      ...(fallback && !copying && { editDefault: true }),
                      ...(isTeam && { teamVisible: visible }),
                      activate: !preserve,
                      ...(bulk && { addFamily: true }),
                    }
                  : ref,
              )
        const selected = list.items.find((item) => item.id === list.activeId)
        if (!selected)
          throw Error(t('当前连接不存在，请刷新重试', 'Connection missing. Refresh and try again.'))
        configureAdapters(list.adapters)
        setProfiles(list)
        const edited = preserve
          ? list.items.find((p) => (creating || copying ? p.name === name.trim() : p.id === saved?.id))
          : undefined
        if (action === 'load' && !saved && !ignoreTarget && initialProfileId) {
          const target = list.items.find((p) => p.id === initialProfileId)
          if (!target)
            throw Error(
              t(
                '这条连接已移除或权限已变化，请重新选择。',
                'Connection removed or access changed. Choose again.',
              ),
            )
          fill(target)
        } else if (action === 'load' && !saved && initialProtocol && connectionPreset(initialProtocol)) {
          fill(presetProfile(initialProtocol, list))
        } else fill(edited || selected)
        if (action !== 'load') {
          connect({
            id: selected.id,
            base: selected.base,
            revision: list.revision,
            name: selected.name,
            protocol: selected.protocol,
            teamId: selected.teamId,
            teamName: selected.teamName,
            external: selected.external,
            model: selected.model,
          })
          show({
            ok: true,
            text:
              action === 'save' && bulk
                ? t(
                    `已添加 ${missing.length} 个模型，默认模型未改变。返回画布，点击顶部模型名称选择要用的模型。`,
                    `Added ${missing.length} models. The default is unchanged. Click the model name at the top of the canvas to choose one.`,
                  ) + (isTeam && visible ? t('成员也可以选择。', ' Team members can also choose them.') : '')
                : preserve && !creating && !copying
                  ? t(
                      '修改已保存，默认模型和镜头绑定保持不变。',
                      'Changes saved. The default and shot bindings are unchanged.',
                    )
                  : preserve
                    ? isTeam && visible
                      ? t(
                          '已保存，成员可自行选择。默认模型未改变。',
                          'Saved and available to the team. The default is unchanged.',
                        )
                      : t(
                          '已保存。可在画布切换，默认模型未改变。',
                          'Saved. Select it on the canvas. The default is unchanged.',
                        )
                    : action === 'reset'
                      ? t(
                          '已恢复启动配置，命名连接仍保留',
                          'Startup settings restored. Named connections kept.',
                        )
                      : action === 'remove'
                        ? t('已移除连接，当前使用「', 'Connection removed. Now using “') +
                          profileName(selected) +
                          t('」', '”.')
                        : t('已启用「', 'Now using “') +
                          profileName(selected) +
                          t(
                            '」作为默认模型。已单独选择的成员不会切换。',
                            '” as default. Individual selections are unchanged.',
                          ),
          })
        }
      }
    } catch (e) {
      show({ ok: false, text: e instanceof Error ? e.message : t('操作未完成', 'Action failed') })
    } finally {
      work(undefined)
    }
  }
  useEffect(() => {
    void perform('load')
  }, [])
  if (!saved || !profiles || !active)
    return (
      <div className="row">
        {working ? (
          <>
            <LoaderCircle className="spin" />
            {t('读取连接配置…', 'Loading connections…')}
          </>
        ) : (
          <>
            <p className="warning">{statusLabel(feedback?.text)}</p>
            <button className="minor" onClick={() => void perform('load', true)}>
              {initialProfileId ? t('打开连接列表', 'Open connection list') : t('重试', 'Retry')}
            </button>
          </>
        )}
      </div>
    )
  return (
    <form
      className="provider"
      onSubmit={(e) => {
        e.preventDefault()
        if (!confirm && (creating || dirty)) void perform(activating ? 'activate' : 'save')
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && confirm && !e.nativeEvent.isComposing) {
          e.stopPropagation()
          e.preventDefault()
          ask(undefined)
        }
      }}
    >
      <div className="provider-current">
        <Cable />
        <div>
          <strong title={profileName(active)}>
            {t('默认模型 ·', 'Default ·')} {profileName(active)}
          </strong>
          <small title={active.base}>
            {videoDescriptor(active.protocol).name} · {active.base}
          </small>
        </div>
        <span className="row" title={statusLabel(health?.error)}>
          <i className={'dot ' + (health?.ok ? '' : 'off')} />
          {health?.connection?.id !== active.id
            ? t('默认', 'Default')
            : health?.ok && health.configuredOnly
              ? t('已配置', 'Configured')
              : health?.ok
                ? t('已连接', 'Online')
                : health
                  ? t('未连接', 'Offline')
                  : t('检测中', 'Checking')}
        </span>
      </div>
      {health?.changed && (
        <div className="reset-box profile-confirm" role="alert">
          <p>
            {t(
              '连接已在其他窗口更改或服务已重启。请核对上方接收素材与提示词的连接。',
              'Settings changed elsewhere or the service restarted. Check the destination above.',
            )}
          </p>
          {health.connection &&
          profiles.items.some(
            (p) =>
              p.id === health.connection?.id &&
              p.base === health.connection?.base &&
              p.teamId === health.connection?.teamId &&
              p.model === health.connection?.model,
          ) ? (
            <button
              type="button"
              className="minor"
              disabled={!!working}
              onClick={() => {
                if (health.connection) connect(health.connection)
                show({
                  ok: true,
                  text: t(
                    '已核对连接，请返回后重新提交。',
                    'Confirmed. Return to your shot and submit again.',
                  ),
                })
              }}
            >
              {t('确认使用当前连接', 'Confirm destination')}
            </button>
          ) : (
            <button type="button" className="minor" disabled={!!working} onClick={() => void perform('load')}>
              {t('重新读取连接', 'Reload settings')}
            </button>
          )}
        </div>
      )}
      <fieldset disabled={!!working}>
        <details className="model-presets">
          <summary>{t('添加视频模型', 'Add a video model')}</summary>
          <div>
            <button type="button" aria-pressed={creating && ltx} onClick={() => choose('preset:' + msr)}>
              <b>{videoDescriptor(msr).fallback}</b>
              <small>{t('自部署 · ComfyUI · 多图与音色', 'Self-hosted · ComfyUI · Images & voices')}</small>
            </button>
            {providerIds.map((id) => {
              const p = providerFor(id)!
              return (
                <button
                  type="button"
                  key={id}
                  aria-pressed={creating && protocol === id}
                  onClick={() => choose('preset:' + id)}
                >
                  <b>{p.name}</b>
                  <small>{presetHint(id)}</small>
                </button>
              )
            })}
            <button
              type="button"
              aria-pressed={creating && !vendor && !ltx}
              onClick={() => choose('preset:h3')}
            >
              <b>{t('自定义', 'Custom')}</b>
              <small>{t('自部署 / 托管', 'Self-hosted / hosted')}</small>
            </button>
          </div>
        </details>
        <div className="profile-selection-title">
          {creating ? t('新建连接', 'New connection') : t('正在编辑', 'Editing')}
          {!creating && (
            <span>
              {saved.id === active.id
                ? t('默认模型', 'Default')
                : t('保存后不切换模型', 'Saving keeps your current model')}
            </span>
          )}
        </div>
        <div className="profile-choices">
          <select
            aria-label={t('选择服务配置', 'Select connection')}
            value={saved.id}
            onChange={(e) => choose(e.target.value)}
          >
            {profiles.items.map((p) => (
              <option key={p.id} value={p.id}>
                {profileName(p)}
                {p.id === active.id
                  ? t(' · 默认', ' · Default')
                  : isTeam
                    ? p.teamVisible
                      ? t(' · 团队可选', ' · Team')
                      : t(' · 仅管理员', ' · Admin')
                    : ''}
              </option>
            ))}
            {creating && <option value="new">{t('新连接 · 未保存', 'New connection · Unsaved')}</option>}
          </select>
          <button type="button" className="minor" disabled={creating} onClick={() => choose('new')}>
            <Plus />
            {t('新建', 'New')}
          </button>
          {!fallback && !creating && (
            <button
              type="button"
              title={t('移除这套连接', 'Remove connection')}
              aria-label={t('移除这套连接', 'Remove connection')}
              className="profile-remove"
              disabled={!!busy || !!saved.recoveries?.length}
              onClick={() => ask({ action: 'remove' })}
            >
              <Trash2 />
            </button>
          )}
        </div>
        {(isTeam || canKeepDefault) && (
          <div className="profile-publish profile-access">
            {isTeam && !personalOnly && (
              <label>
                <input
                  type="checkbox"
                  checked={visible}
                  onChange={(e) => {
                    publish(e.target.checked)
                    show(undefined)
                  }}
                />
                {bulk
                  ? t('允许团队成员选择以上所有新模型', 'Offer all new models to team members')
                  : !canKeepDefault || makeDefault
                    ? t(
                        '切换默认模型后仍允许团队成员选择',
                        'Keep available to the team after the default changes',
                      )
                    : t('允许团队成员选择此模型', 'Offer this model to team members')}
              </label>
            )}
            {canKeepDefault && !bulk && !personalOnly && (
              <label>
                <input type="checkbox" checked={makeDefault} onChange={(e) => setDefault(e.target.checked)} />
                {t('同时设为默认模型', 'Also set as default')}
              </label>
            )}
            {personalOnly ? (
              <small role="status" className={privateConflict ? 'warning' : undefined}>
                {privateConflict
                  ? t(
                      '不能将默认连接改为个人扣费。请新建命名连接，或先切换默认模型。',
                      'Personal credits cannot be the default. Create a named connection or switch the default first.',
                    )
                  : t(
                      '个人积分仅自己可用。要开放给成员，请选择小云雀团队空间。',
                      'Only you can use your personal credits. Select a Xiaoyunque team space to share credits with members.',
                    )}
              </small>
            ) : (
              isTeam && (
                <small>
                  {!canKeepDefault || makeDefault
                    ? t(
                        '默认模型始终全员可选。上方的共享设置在更换默认模型后生效。',
                        'The default is available to everyone. The sharing option applies after the default changes.',
                      )
                    : visible
                      ? t(
                          '成员可使用此连接，无法查看密钥。',
                          'Members can use this connection without seeing the key.',
                        )
                      : t(
                          '仅管理员可选，成员的模型列表中不会显示。',
                          'Only admins can select this connection.',
                        )}
                </small>
              )
            )}
          </div>
        )}
        {!!saved.recoveries?.length && (
          <details className="profile-hold">
            <summary>
              {t(
                '有 ' + saved.recoveries.length + ' 个任务依赖这套连接，暂不能移除',
                'This connection is required by ' + saved.recoveries.length + ' unfinished jobs',
              )}
            </summary>
            <p>
              {t(
                '请在生成记录中恢复查询或重新下载。可以切换连接，也可清除密钥。',
                'Resume or download in History. You can switch connections or clear the key.',
              )}
            </p>
            {saved.recoveries.map((r, i) => (
              <small key={i}>
                {r.status === 'download_failed' ? t('待下载', 'Download') : t('待核对', 'Review')} · {r.id}
              </small>
            ))}
          </details>
        )}
        {confirm && confirm.action !== 'reset' && (
          <div className="reset-box profile-confirm">
            <p>
              {confirm.action === 'discard'
                ? t('切换后会放弃这一页尚未保存的修改。', 'Switch connections and discard unsaved changes?')
                : t('移除「', 'Remove “') +
                  saved.name +
                  t('」及它保存的密钥？', '” and its stored key?') +
                  (saved.id === active.id
                    ? t('将切回「', ' You’ll return to “') + profileName(profiles.items[0]) + t('」。', '”.')
                    : '')}
            </p>
            <div className="row">
              <button type="button" className="minor" onClick={() => ask(undefined)}>
                {t('取消', 'Cancel')}
              </button>
              {confirm.action === 'discard' ? (
                <button type="button" className="primary" onClick={() => choose(confirm.id, true)}>
                  {t('放弃修改', 'Discard')}
                </button>
              ) : (
                <button
                  type="button"
                  className="primary"
                  disabled={!!busy}
                  onClick={() => void perform('remove')}
                >
                  {t('确认移除', 'Remove')}
                </button>
              )}
            </div>
          </div>
        )}
        <div
          className="profile-form"
          onChange={() => {
            show(undefined)
            ask(undefined)
          }}
        >
          <label>
            {t('连接名称', 'Connection name')}
            <input
              maxLength={40}
              required={!fallback || copying || personalOnly}
              placeholder={
                fallback && !copying
                  ? t('选填，留空使用系统名称', 'Optional · Leave blank for the system name')
                  : t('例如，工作站 A', 'e.g. Studio A')
              }
              value={name}
              spellCheck={false}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {fallback && (
            <label className="profile-duplicate">
              <input
                type="checkbox"
                checked={saveCopy}
                onChange={(e) => {
                  setSaveCopy(e.target.checked)
                  setDefault(false)
                  if (isTeam && e.target.checked) publish(false)
                  if (!e.target.checked) {
                    setName(usesStartupName(saved) ? '' : saved.name)
                    publish(!switching && external === !!saved.external && !!saved.teamVisible)
                  }
                }}
              />
              {t('另存为新连接，保留原配置', 'Save as a new connection and keep the original')}
            </label>
          )}
          <label>
            {t('视频协议', 'Video protocol')}
            <select value={protocol} onChange={(e) => selectProtocol(e.target.value)}>
              {Object.entries(videoProtocols).map(([id, item]) => (
                <option value={id} key={id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {protocol === 'happywan' && (
            <>
              <div className="provider-fields">
                <label>
                  {t('百炼业务空间 ID', 'Model Studio workspace ID')}
                  <input
                    value={workspace}
                    autoComplete="off"
                    maxLength={63}
                    spellCheck={false}
                    placeholder="ws-…"
                    onChange={(e) => changeWorkspace(e.target.value, region)}
                  />
                </label>
                <label>
                  {t('地域', 'Region')}
                  <select
                    aria-label={t('地域', 'Region')}
                    value={region}
                    onChange={(e) => changeWorkspace(workspace, e.target.value)}
                  >
                    {happyRegions.map((code, i) => (
                      <option key={code} value={code}>
                        {t(['北京', '中国香港', '新加坡', '东京', '法兰克福', '弗吉尼亚'][i], code)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <small>
                {t(
                  '从百炼控制台复制业务空间 ID。更换空间或地域后需重新填写密钥。',
                  'Copy the workspace ID from Model Studio. Re-enter the key if the workspace or region changes.',
                )}
              </small>
            </>
          )}
          <label>
            {t('服务地址', 'Service URL')}
            <input
              type="url"
              required
              placeholder={descriptor.placeholder}
              readOnly={!!vendor}
              value={base}
              spellCheck={false}
              onChange={(e) => {
                received(undefined)
                setBase(e.target.value)
                setKey('')
                clear(false)
              }}
            />
          </label>
          <small>
            {t(descriptor.help[0], descriptor.help[1])}{' '}
            {vendor && (
              <a href={vendor.guide} target="_blank" rel="noreferrer">
                {t('官方文档', 'API docs')}
              </a>
            )}
          </small>
          {!vendor && !ltx && creating && (
            <p className="profile-status">
              {t(
                '请按托管方提供的实际接口选择协议。不同平台的 API Key 不能通用。',
                'Choose a protocol matching your host. Credentials are provider-specific.',
              )}
            </p>
          )}
          <div className="provider-fields">
            <label>
              {t('模型 ID', 'Model ID')}
              {vendor ? (
                <select
                  value={model}
                  onChange={(e) => {
                    received(undefined)
                    setModel(e.target.value)
                  }}
                >
                  {vendor.models
                    .filter((m: string) => m !== 'happywan-prime-us' || region === 'us-east-1')
                    .map((m: string) => (
                      <option key={m} value={m}>
                        {xyq ? xyqModelName(m) : m}
                      </option>
                    ))}
                </select>
              ) : (
                <input
                  maxLength={256}
                  value={ltx ? descriptor.fallback : model}
                  readOnly={ltx}
                  autoComplete="off"
                  placeholder={t('使用服务默认值', 'Service default')}
                  onChange={(e) => setModel(e.target.value)}
                  spellCheck={false}
                />
              )}
            </label>
            <label>
              {t('轮询间隔（秒）', 'Poll interval (s)')}
              <input
                type="number"
                min="1"
                max="60"
                required
                value={seconds}
                onChange={(e) => setSeconds(e.target.value)}
              />
            </label>
          </div>
          {vendor?.keyUrl && (
            <small className="profile-key-guide">
              <a href={vendor.keyUrl} target="_blank" rel="noopener noreferrer">
                {xyq
                  ? t('获取小云雀 Access Key', 'Get Xiaoyunque Access Key')
                  : t(`获取 ${platform} API Key`, `Get ${platform} API key`)}
                <ExternalLink size={13} aria-hidden="true" />
              </a>
              {family.length > 0 &&
                t(
                  `同一把密钥可用于 ${family.length} 个 ${platform} 模型。`,
                  `One key works with all ${family.length} ${platform} models.`,
                )}
            </small>
          )}
          <label>
            {xyq ? 'Access Key' : 'API Key'}{' '}
            <small>
              {xyq
                ? t('必填 · 小云雀积分', 'Required · Xiaoyunque credits')
                : vendor
                  ? t('必填 · 平台按量计费', 'Required · Metered')
                  : ltx
                    ? t('本机或 SSH 隧道通常留空', 'Usually blank for local / SSH')
                    : t('选填 · Bearer', 'Optional · Bearer')}
            </small>
            <input
              type="password"
              autoComplete="new-password"
              value={key}
              disabled={clearKey}
              required={!!vendor && !keep}
              placeholder={
                keep
                  ? t('已配置，留空沿用原密钥', 'Leave blank to keep stored key')
                  : clearKey
                    ? t('保存后清除密钥', 'Key will be removed on save')
                    : vendor
                      ? t('仅粘贴密钥，不含 Bearer', 'API key only, without Bearer')
                      : t('无需鉴权时留空', 'Leave blank for no authentication')
              }
              onChange={(e) => {
                received(undefined)
                setKey(e.target.value)
                if (xyq) {
                  setSpace(undefined)
                  setDefault(false)
                  publish(false)
                }
              }}
            />
          </label>
          {xyq && (
            <XyqSpacePicker
              key={saved.id + ':' + profiles.revision}
              profileId={saved.id}
              revision={profiles.revision}
              accessKey={key}
              keep={!!keep}
              space={space}
              select={(next) => {
                setSpace(next)
                publish(false)
                setDefault(false)
                received(undefined)
                show(undefined)
              }}
            />
          )}
          {offerFamily && (
            <div className="profile-publish profile-family">
              <label>
                <input
                  type="checkbox"
                  checked={bulk}
                  onChange={(e) => {
                    setAddFamily(e.target.checked)
                    setDefault(false)
                    publish(false)
                  }}
                />
                {t(
                  `用本次填写的密钥一次添加 ${missing.length} 个 ${platform} 模型`,
                  `Use this key to add ${missing.length} ${platform} models at once`,
                )}
              </label>
              {bulk && (
                <small>
                  {missing.map((id) => providerFor(id).name).join(' · ')}
                  <br />
                  {t(
                    '仅添加缺少的模型，已有连接和默认模型保持不变。',
                    'Existing connections and the default model stay unchanged.',
                  )}
                </small>
              )}
            </div>
          )}
          {models && !xyq && !ltx && (
            <>
              {models.length > 0 && (
                <label className="profile-models">
                  <select
                    aria-label={t('从服务选择模型', 'Select a model from the service')}
                    value=""
                    onChange={(e) => setModel(e.target.value)}
                  >
                    <option disabled value="">
                      {t('从服务选择模型', 'Choose a model')} · {models.length}
                    </option>
                    {models.map((id) => (
                      <option key={id} value={id}>
                        {id}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {model.trim() && !models.includes(model.trim()) && !feedback && (
                <p className="warning" role="status">
                  {t(
                    '服务未列出这个模型 ID，请确认是否为有效别名。',
                    'This model ID is not listed. Check your alias.',
                  )}
                </p>
              )}
            </>
          )}
          {saved.hasKey && !switching && !vendor && (
            <label className="provider-clear">
              <input
                type="checkbox"
                checked={clearKey}
                onChange={(e) => {
                  received(undefined)
                  clear(e.target.checked)
                  setKey('')
                }}
              />
              {t('清除已保存的密钥', 'Clear stored key')}
            </label>
          )}
        </div>
        {tested?.modelListUnsupported && !ltx && (
          <p className="profile-status" role="status">
            {t(
              '推理服务已连接。此网关不提供模型列表，无法核对模型 ID。单镜、批量和试片均按协议限制预检。',
              'Service connected. This gateway has no model list to verify IDs. Shots, batches and trials will use protocol limits.',
            )}
          </p>
        )}
        {ltx ? (
          <div className="profile-cloud-note">
            {t(
              '自部署 · 4–15 秒 · 24 fps · 480p 预览或 960p 精修',
              'Self-hosted · 4–15 s · 24 fps · 480p preview or 960p refine',
            )}
            <br />
            {msrGuide}
          </div>
        ) : vendor ? (
          <div className="profile-cloud-note">
            {xyq
              ? t(
                  '提示词和所选文件将上传到小云雀，每条任务从所选空间扣除积分。读取空间和余额不会提交生成。',
                  'Prompts and selected files upload to Xiaoyunque. Each job uses credits from this space. Space and balance checks do not render.',
                )
              : t(
                  '生成时会将提示词和选中的素材发送到该平台，费用由此密钥所属账号承担。',
                  'Prompts and media are sent to the provider when rendering and billed to this key.',
                )}
          </div>
        ) : (
          <CapabilitySummary limits={discovered || configuredLimits()} discovered={!!discovered} />
        )}
        {!vendor && (
          <ProfileLimits
            protocol={protocol}
            value={caps}
            change={(draft) => {
              setCaps(draft)
              received(undefined)
              show(undefined)
            }}
          />
        )}
        {!vendor && (
          <div className="profile-publish">
            <label>
              <input
                type="checkbox"
                checked={external}
                onChange={(e) => {
                  setExternal(e.target.checked)
                  if (e.target.checked && isTeam) publish(false)
                  show(undefined)
                }}
              />
              {t(
                '外部或计费服务，提交前确认素材外发和费用',
                'External or paid service. Confirm data sharing and charges before rendering.',
              )}
            </label>
          </div>
        )}
        <VideoAdapters
          items={profiles.adapters || []}
          disabled={!!working || !!busy || !!health?.changed}
          select={selectProtocol}
          apply={adapters}
        />
        <div className="provider-note">
          <ShieldCheck />
          <small>
            {switching && saved.hasKey
              ? t(
                  '服务地址或协议已变更。原密钥不会发送，请按需填写新密钥。',
                  'URL or protocol changed. The stored key will not be sent. Enter a new key if needed.',
                )
              : t(
                  '密钥保存在本机服务端文件中，不随工程导出。远程连接请使用 HTTPS。',
                  'Keys stay on the local server and are excluded from exports. Use HTTPS for remote services.',
                )}
          </small>
        </div>
        <div className="profile-footer">
          {feedback ? (
            <p role="status" className={feedback.ok ? 'positive' : 'warning'}>
              {statusLabel(feedback.text)}
            </p>
          ) : busy ? (
            <p>
              {t(
                '已有任务在运行，结束后可修改连接。',
                'Wait for the active job to finish before changing connections.',
              )}
            </p>
          ) : (
            saved.id === active.id &&
            health?.connection?.id === saved.id &&
            health.error && <p className="warning">{statusLabel(health.error)}</p>
          )}
          {confirm?.action === 'reset' ? (
            <div className="reset-box">
              <p>
                {t(
                  '清除启动连接的改名和配置覆盖，恢复启动参数并设为默认。其他连接会保留。',
                  'Clear the startup profile name and overrides and set it as the default? Other connections will be kept.',
                )}
              </p>
              <div className="row">
                <button type="button" className="minor" onClick={() => ask(undefined)}>
                  {t('取消', 'Cancel')}
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!!busy}
                  onClick={() => void perform('reset')}
                >
                  {t('确认恢复', 'Restore')}
                </button>
              </div>
            </div>
          ) : (
            <div className="modal-actions">
              <button
                type="button"
                className="restore-env"
                disabled={!!busy || !!confirm}
                onClick={() => ask({ action: 'reset' })}
                title={t('恢复 .env 或默认配置', 'Restore .env or default settings')}
              >
                <RotateCcw />
                {t('恢复默认', 'Reset')}
              </button>
              <button
                type="button"
                className="minor"
                disabled={!!confirm}
                onClick={(e) => {
                  if (e.currentTarget.form?.reportValidity()) void perform('test')
                }}
              >
                {working === 'test' ? <LoaderCircle className="spin" /> : <Cable />}
                {xyq
                  ? t('检查可见模型', 'Check visible models')
                  : vendor
                    ? t('检查配置', 'Check settings')
                    : t('测试连接', 'Test')}
              </button>
              <button
                className="primary"
                disabled={!!busy || !!confirm || privateConflict || (!dirty && !creating)}
              >
                {working === 'save' || working === 'activate' ? <LoaderCircle className="spin" /> : <Check />}
                {bulk
                  ? isTeam && visible
                    ? t(`保存并开放 ${missing.length} 个模型`, `Save & share ${missing.length} models`)
                    : t(`保存 ${missing.length} 个模型`, `Save ${missing.length} models`)
                  : activating
                    ? t('设为默认模型', 'Set as default')
                    : makeDefault
                      ? t('保存并设为默认', 'Save as default')
                      : !creating && !copying
                        ? t('保存修改', 'Save changes')
                        : isTeam && visible
                          ? t('保存并开放', 'Save & share')
                          : t('保存连接', 'Save connection')}
              </button>
            </div>
          )}
        </div>
      </fieldset>
    </form>
  )
}
