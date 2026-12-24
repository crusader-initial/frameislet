import { providerFor, providerIds } from '../shared/providers.mjs'
import { team } from './team'
import { t, statusLabel } from './language'
import { useEffect, useState } from 'react'
import { Cable, Check, LoaderCircle, Plus, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react'
import { api, type Health, type Connection } from './model'
import './provider-profiles.css'
import { ImageConnection } from './ImageConnection'
import type { ImageSettings } from './imageSettings'
import { videoProtocols, videoDescriptor, videoLimits, configureAdapters } from '../shared/protocols.mjs'
import { VideoAdapters, CapabilitySummary, type AdapterAction } from './VideoAdapters'
import type { parseAdapter } from '../shared/videoLimits.mjs'

type Profile = {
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

// Only the implicit startup profile has a system-generated name.
function profileName(profile: Profile) {
  return profile.id === 'default'
    ? t(profile.name, profile.name === '本机配置' ? 'Local settings' : 'Startup defaults')
    : profile.name
}

function normalize(value: string) {
  try {
    return new URL(value.trim()).href.replace(/\/+$/, '')
  } catch {
    return ''
  }
}
type VideoProps = { health?: Health; connect: (connection: Connection) => void; busy?: string }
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
function VideoConnection({ health, connect, busy }: VideoProps) {
  const [profiles, setProfiles] = useState<Profiles>()
  const [saved, setSaved] = useState<Profile>()
  const [name, setName] = useState('')
  const [protocol, setProtocol] = useState('h3')
  const [base, setBase] = useState('')
  const [model, setModel] = useState('')
  const [seconds, setSeconds] = useState('')
  const [key, setKey] = useState('')
  const [external, setExternal] = useState(false)
  const [visible, publish] = useState(false)
  const [makeDefault, setDefault] = useState(false)
  const isTeam = team.mode === 'team'
  const vendor = providerFor(protocol)
  const [clearKey, clear] = useState(false)
  const [working, work] = useState<Action>()
  const [feedback, show] = useState<{ text: string; ok: boolean }>()
  const [probe, received] = useState<Health & { testedModel?: string }>()
  const [confirm, ask] = useState<Confirmation>()
  const descriptor = videoDescriptor(protocol)
  const active = profiles?.items.find((item) => item.id === profiles.activeId)
  const fallback = saved?.id === 'default'
  const creating = saved?.id === 'new'
  const naming = creating || !fallback || !!name.trim()
  const canKeepDefault = creating || saved?.id !== active?.id || (fallback && !!name.trim())
  const switching =
    !!saved && (normalize(base) !== normalize(saved.base) || protocol !== (saved.protocol || 'h3'))
  const keep = saved?.hasKey && !switching && !clearKey
  const dirty =
    !!saved &&
    (name !== (fallback ? '' : saved.name) ||
      base !== saved.base ||
      protocol !== (saved.protocol || 'h3') ||
      model !== saved.model ||
      seconds !== String(saved.pollSeconds) ||
      visible !== !!saved.teamVisible ||
      external !== !!saved.external ||
      !!key ||
      clearKey)
  const tested =
    probe ||
    (!switching &&
    !key &&
    !clearKey &&
    saved?.id === active?.id &&
    active?.id === health?.connection?.id &&
    !health?.changed
      ? health
      : undefined)
  const models = tested?.models
  const discovered = (probe ? probe.testedModel : saved?.model) === model.trim() ? tested?.limits : undefined
  const activating = !creating && !dirty && profiles?.activeId !== saved?.id

  function fill(value: Profile) {
    received(undefined)
    setSaved(value)
    publish(!!value.teamVisible)
    setExternal(!!value.external)
    setDefault(false)
    setName(value.id === 'default' ? '' : value.name)
    setProtocol(value.protocol || 'h3')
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
    if (id.startsWith('preset:')) {
      const next = id.slice(7)
      const preset = providerFor(next)
      fill(blank)
      setProtocol(next)
      if (preset) {
        setBase(preset.base)
        setModel(preset.model)
        const used = new Set(profiles?.items.map((p) => p.name))
        let n = 1
        while (used.has(preset.name + (n === 1 ? '' : ' ' + n))) n++
        setName(preset.name + (n === 1 ? '' : ' ' + n))
      }
      return
    }
    const entry = profiles?.items.find((item) => item.id === id)
    fill(entry || blank)
  }
  function selectProtocol(id: string) {
    if (protocol === id) return
    received(undefined)
    show(undefined)
    const next = providerFor(id)
    if (next) {
      setBase(next.base)
      setModel(next.model)
      if (!name.trim() || name === vendor?.name) setName(next.name)
    } else if (vendor) {
      setBase('')
      setModel('')
      if (name === vendor.name) setName('')
    }
    setProtocol(id)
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
          model: selected.model,
        })
    } finally {
      work(undefined)
    }
  }
  async function perform(action: Action) {
    if (working || (busy && action !== 'test' && action !== 'load')) return
    work(action)
    ask(undefined)
    show(undefined)
    const preserve = action === 'save' && canKeepDefault && !makeDefault
    const ref = { id: saved?.id, revision: profiles?.revision }
    const body = {
      protocol,
      external: !!vendor || external,
      base: base.trim(),
      model: model.trim(),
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
            h.ok && h.configuredOnly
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
                        ? t('服务已连接，模型 ID 已匹配。', 'Connected. Model ID matched.')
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
                  ? { ...ref, ...body, name: name.trim(), teamVisible: visible, activate: !preserve }
                  : ref,
              )
        const selected = list.items.find((item) => item.id === list.activeId)
        if (!selected)
          throw Error(t('当前连接不存在，请刷新重试', 'Connection missing. Refresh and try again.'))
        configureAdapters(list.adapters)
        setProfiles(list)
        const edited = preserve
          ? list.items.find((p) =>
              creating || (fallback && name.trim()) ? p.name === name.trim() : p.id === saved?.id,
            )
          : undefined
        fill(edited || selected)
        if (action !== 'load') {
          connect({
            id: selected.id,
            base: selected.base,
            revision: list.revision,
            name: selected.name,
            protocol: selected.protocol,
            external: selected.external,
            model: selected.model,
          })
          show({
            ok: true,
            text: preserve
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
                ? t('已恢复启动配置，命名连接仍保留', 'Startup settings restored. Named connections kept.')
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
            <button className="minor" onClick={() => void perform('load')}>
              {t('重试', 'Retry')}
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
        if (!confirm) void perform(activating ? 'activate' : 'save')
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
        <div className="model-presets">
          <strong>{t('添加视频模型', 'Add a video model')}</strong>
          <div>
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
                  <small>{p.service}</small>
                </button>
              )
            })}
            <button type="button" aria-pressed={creating && !vendor} onClick={() => choose('preset:h3')}>
              <b>{t('自定义', 'Custom')}</b>
              <small>{t('自部署 / 托管', 'Self-hosted / hosted')}</small>
            </button>
          </div>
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
              required={!fallback}
              placeholder={
                fallback
                  ? t('选填，填写后另存为命名连接', 'Optional · Name to save as new')
                  : t('例如，工作站 A', 'e.g. Studio A')
              }
              value={name}
              spellCheck={false}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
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
          {!vendor && creating && (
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
                  {vendor.models.map((m: string) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              ) : (
                <input
                  maxLength={256}
                  value={model}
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
          <label>
            API Key{' '}
            <small>
              {vendor
                ? t('必填 · 平台按量计费', 'Required · Metered')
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
              }}
            />
          </label>
          {models && (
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
        {tested?.modelListUnsupported && (
          <p className="profile-status" role="status">
            {t(
              '推理服务已连接。此网关不提供模型列表，无法核对模型 ID。单镜、批量和试片均按协议限制预检。',
              'Service connected. This gateway has no model list to verify IDs. Shots, batches and trials will use protocol limits.',
            )}
          </p>
        )}
        {vendor ? (
          <div className="profile-cloud-note">
            {t(
              '生成时会将提示词和选中的素材发送到该平台，费用由此密钥所属账号承担。',
              'Prompts and media are sent to the provider when rendering and billed to this key.',
            )}
          </div>
        ) : (
          <CapabilitySummary limits={discovered || videoLimits(protocol)} discovered={!!discovered} />
        )}
        <div className="profile-publish">
          {!vendor && (
            <label>
              <input
                type="checkbox"
                checked={external}
                onChange={(e) => {
                  setExternal(e.target.checked)
                  show(undefined)
                }}
              />
              {t(
                '外部或计费服务，提交前确认素材外发和费用',
                'External or paid service. Confirm data sharing and charges before rendering.',
              )}
            </label>
          )}
          {isTeam && naming && (
            <label>
              <input
                type="checkbox"
                checked={visible}
                onChange={(e) => {
                  publish(e.target.checked)
                  show(undefined)
                }}
              />
              {t('允许团队成员选择此模型', 'Offer this model to team members')}
            </label>
          )}
          {canKeepDefault && !activating && (
            <label>
              <input type="checkbox" checked={makeDefault} onChange={(e) => setDefault(e.target.checked)} />
              {t('同时设为默认模型', 'Also set as default')}
            </label>
          )}
          {isTeam && (
            <small>
              {activating
                ? t(
                    '设为默认后，全员均可使用此模型。仅自己切换请返回画布选择。',
                    'Making this the default grants access to everyone. Use the canvas picker to switch only your own model.',
                  )
                : !canKeepDefault || makeDefault
                  ? t(
                      '默认模型对全员开放。要撤回，请先更换默认模型。',
                      'Everyone has access to the default. Change it first to revoke access.',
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
          )}
        </div>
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
        ) : saved.id !== active.id ? (
          <p className="profile-status">
            {t(
              '正在编辑未启用的连接，测试不会切换服务。',
              'Editing an inactive connection. Testing keeps the current service active.',
            )}
          </p>
        ) : (
          health?.error && <p className="warning">{statusLabel(health.error)}</p>
        )}
        {confirm?.action === 'reset' ? (
          <div className="reset-box">
            <p>
              {t(
                '恢复启动时的环境变量和默认值，清除本机配置中的覆盖值。命名连接会保留。',
                'Reset local overrides to startup defaults and environment values? Named connections will be kept.',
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
              {vendor ? t('检查配置', 'Check settings') : t('测试连接', 'Test')}
            </button>
            <button className="primary" disabled={!!busy || !!confirm}>
              {working === 'save' || working === 'activate' ? <LoaderCircle className="spin" /> : <Check />}
              {activating
                ? t('设为默认模型', 'Set as default')
                : creating || saved.id !== active.id || (fallback && !!name.trim())
                  ? makeDefault
                    ? t('保存并设为默认', 'Save as default')
                    : isTeam && visible
                      ? t('保存并开放', 'Save & share')
                      : t('保存连接', 'Save connection')
                  : t('保存设置', 'Save')}
            </button>
          </div>
        )}
      </fieldset>
    </form>
  )
}
