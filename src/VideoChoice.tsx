import { useEffect, useRef, useState } from 'react'
import {
  Check,
  Cloud,
  KeyRound,
  Pencil,
  Plus,
  LoaderCircle,
  RefreshCw,
  Server,
  Settings2,
  X,
} from 'lucide-react'
import { accountProviders } from '../shared/videoAccounts.mjs'
import { providerFor } from '../shared/providers.mjs'
import { videoDescriptor } from '../shared/protocols.mjs'
import { t, statusLabel } from './language'
import { msr, msrGuide } from './ltx'
import { api, usesStartupName, type Connection, type Health, type VideoChoiceState } from './model'
import { creditNotice, spaceLabel, xyqModelName, XyqBalance } from './XyqCredits'
import { ShotChoice, WorkspaceImpact, type ShotSelection, type WorkspaceSelection } from './ShotChoice'
import { team } from './team'
import { PersonalVideos } from './PersonalVideos'
import './video-choice.css'

type Props = {
  shot?: ShotSelection
  workspace?: WorkspaceSelection
  receiver: Connection
  health?: Health
  busy: boolean
  manage?: (target?: { initialProtocol?: string; initialProfileId?: string }) => void
  cancel: () => void
  apply: (state: VideoChoiceState) => void
  refresh: () => void
}

type Quote = ReturnType<typeof import('../shared/videoPricing.mjs').videoCost>
export function costText(quote: Quote) {
  return quote
    ? t('预估费用 ', 'Estimated cost ') + (quote.currency === 'CNY' ? '¥' : 'US$') + quote.amount.toFixed(2)
    : t('暂无法估价', 'Estimate unavailable')
}
type Destination = Partial<Connection>
export const externalVideo = (entry?: Destination) => !!entry?.external || !!providerFor(entry?.protocol)
function presetRole(preset: NonNullable<ReturnType<typeof providerFor>>) {
  if (preset.referenceVideos) return t('全模态参考', 'Mixed references')
  if (preset.family === 'wavespeed')
    return preset.maxAudio === 2 ? t('双人对白', 'Two speakers') : t('单人对白', 'One speaker')
  if (preset.family === 'ltx')
    return preset.maxAudio ? t('音频驱动', 'Audio to video') : t('图生视频', 'Image to video')
  return ''
}
const modelName = (entry: Connection) =>
  entry.model || providerFor(entry.protocol)?.model || videoDescriptor(entry.protocol).fallback
const localMsr = t('自部署 · ComfyUI · 多图与音色', 'Self-hosted · ComfyUI · Images & voices')
const msrSearch = ['ltx', 'msr', videoDescriptor(msr).fallback, localMsr]
const catalog = accountProviders.flatMap((p) => p.models)
function personalModel(entry: Connection) {
  const label = catalog.find((m) => m.protocol === entry.protocol && m.model === entry.model)
  return label ? t(label.name, label.english) : modelName(entry)
}
const entryName = (entry: Connection) =>
  entry.personal
    ? personalModel(entry)
    : usesStartupName(entry) && entry.protocol === 'h3'
      ? modelName(entry)
      : usesStartupName(entry)
        ? entry.name === '本机配置'
          ? t(entry.name, 'Local profile')
          : t('启动配置', 'Startup profile')
        : entry.name

export function shortModelName(entry: Connection, fallback: string) {
  if (entry.personal) return personalModel(entry) + ' · ' + entry.accountName
  const provider = providerFor(entry.protocol)
  if (!usesStartupName(entry) && entry.name && entry.name !== provider?.name) return entry.name
  if (!provider) return fallback
  if (entry.protocol === 'xyq') return t('小云雀', 'Xiaoyunque') + ' · ' + xyqModelName(modelName(entry))
  if (entry.protocol === 'happywan' && entry.model?.includes('prime')) return 'HappyWan Prime'
  if (provider.family) return provider.name
  const variant = entry.model?.match(/-(fast|mini)(?:-|$)/i)?.[1].toLowerCase()
  return provider.name + (variant === 'fast' ? ' Fast' : variant === 'mini' ? ' Mini' : '')
}

export const readChoices = () =>
  api<VideoChoiceState>('video-choice', undefined, false, AbortSignal.timeout(12000))

export function VideoChoice({
  receiver,
  health,
  busy,
  manage,
  cancel,
  apply,
  refresh,
  shot,
  workspace,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [state, show] = useState<VideoChoiceState>()
  const [choice, pick] = useState('')
  const [query, search] = useState('')
  const [accounts, openAccounts] = useState<{ editId?: string }>()
  function editConnection(entry?: Connection) {
    if (entry?.personal && entry.accountId) openAccounts({ editId: entry.accountId })
    else if (!entry?.personal) manage?.({ initialProfileId: entry?.id })
  }
  const [scope, setScope] = useState('')
  const [accountId, setAccountId] = useState('')
  const isTeam = team.mode === 'team'
  const [error, report] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const locked = useRef(false)
  const sequence = useRef(0)
  async function init(updated = false, target?: string) {
    const id = ++sequence.current
    setLoading(true)
    if (!updated) show(undefined)
    report('')
    search('')
    setScope('')
    setAccountId('')
    try {
      const latest = await readChoices()
      if (sequence.current !== id) return
      if (updated || (shot && latest.connection.revision !== receiver.revision)) refresh()
      if (target && latest.videoChoices.items.some((p) => p.accountId === target)) {
        setScope('personal')
        setAccountId(target)
      }
      show(latest)
      pick(
        updated && choice && latest.videoChoices.items.some((p) => p.id === choice)
          ? choice
          : latest.videoChoices.selectedId,
      )
    } catch (e) {
      if (sequence.current === id) show(undefined)
      if (sequence.current === id)
        report(e instanceof Error ? e.message : t('无法读取模型列表', 'Unable to load model list.'))
    } finally {
      if (sequence.current === id) setLoading(false)
    }
  }
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    void init()
    return () => {
      sequence.current++
      el.close()
    }
  }, [])
  useEffect(() => {
    if (state)
      dialog.current?.querySelector('.vc-entry[data-picked="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [state])
  const list = state?.videoChoices
  const picked = list?.items.find((p) => p.id === (choice || list.defaultId))
  const changed = !!state && state.connection.revision !== receiver.revision
  const current = !changed && !health?.changed && !list?.unavailable
  const filter = query.toLowerCase().trim()
  const category = (p: Connection) =>
    p.personal
      ? 'personal'
      : !externalVideo(p) && ['h3', msr].includes(p.protocol || 'h3')
        ? 'self'
        : p.teamVisible === false
          ? 'admin'
          : 'other'
  const groups = [
    { id: 'self', label: t('自部署', 'Self-hosted') },
    { id: 'other', label: isTeam ? t('团队共享', 'Team') : t('其他连接', 'Other') },
    { id: 'admin', label: t('管理员专用', 'Admins') },
    { id: 'personal', label: t('个人', 'Personal') },
  ]
    .map((group) => ({ ...group, items: list?.items.filter((p) => category(p) === group.id) || [] }))
    .filter((group) => group.items.length)
  const own = new Map(
    (list?.items || []).flatMap((p) => (p.accountId ? [[p.accountId, p.accountName] as const] : [])),
  )
  const hasPersonal = own.size > 0
  const matches = (p: Connection) => {
    if (scope === 'personal' && accountId && p.accountId !== accountId) return false
    const vendor = providerFor(p.protocol)
    return [
      entryName(p),
      modelName(p),
      p.base,
      p.accountName,
      p.protocol === 'seedance' ? '即梦 火山方舟 Seedance' : undefined,
      p.protocol === 'happywan' ? '阿里云百炼 HappyWan' : undefined,
      p.teamName,
      p.teamId,
      vendor?.name,
      vendor?.service,
      vendor && presetRole(vendor),
      ...(p.protocol === msr ? msrSearch : []),
    ].some((v) => v?.toLowerCase().includes(filter))
  }
  const sections = groups
    .filter((g) => !scope || g.id === scope)
    .map((g) => ({ ...g, items: g.items.filter(matches) }))
    .filter((g) => g.items.length)
  const selected = picked && sections.some((g) => g.items.includes(picked)) ? picked : undefined
  const addMsr =
    manage &&
    (!scope || scope === 'self') &&
    list &&
    !list.items.some((p) => p.protocol === msr) &&
    msrSearch.some((v) => v.toLowerCase().includes(filter))
  const provider = providerFor(selected?.protocol)
  const disabled = busy || saving || loading
  async function save() {
    if (!state || !selected || disabled || locked.current) return
    locked.current = true
    setSaving(true)
    report('')
    try {
      const data = await api<VideoChoiceState>(
        'video-choice',
        { id: choice, revision: state.connection.revision },
        false,
        AbortSignal.timeout(15000),
      )
      apply(data)
    } catch (e) {
      refresh()
      show(undefined)
      report(
        (e instanceof Error && 'status' in e ? statusLabel(e.message) + ' ' : '') +
          t('请刷新列表，核对实际选择。', 'Refresh the list to verify your selection.'),
      )
    } finally {
      locked.current = false
      setSaving(false)
    }
  }
  return (
    <>
      <dialog
        ref={dialog}
        className={shot ? 'dialog video-choice vc-shot' : 'dialog video-choice'}
        aria-labelledby="video-choice-title"
        onCancel={(e) => {
          e.preventDefault()
          if (!locked.current) cancel()
        }}
        onClick={(e) => {
          if (e.target === dialog.current && !locked.current) cancel()
        }}
      >
        <header>
          <strong id="video-choice-title">
            {shot
              ? t('镜头模型与素材', 'Shot model & references')
              : t('工作区视频模型', 'Workspace video model')}
          </strong>
          <div className="row">
            <button className="vc-accounts" disabled={saving} onClick={() => openAccounts({})}>
              <KeyRound />
              {t('我的账号', 'My accounts')}
            </button>
            <button
              className="icon"
              aria-label={t('刷新模型列表', 'Refresh models')}
              disabled={loading || saving}
              onClick={() => void init()}
            >
              <RefreshCw className={loading ? 'spin' : ''} />
            </button>
            <button className="icon" aria-label={t('关闭', 'Close')} disabled={saving} onClick={cancel}>
              <X />
            </button>
          </div>
        </header>
        {shot ? (
          state ? (
            <ShotChoice
              shot={shot}
              state={state}
              changed={changed}
              health={health}
              busy={busy || loading}
              cancel={cancel}
              canManage={!!manage}
              editConnection={editConnection}
              describe={(p) => shortModelName(p, modelName(p))}
            />
          ) : (
            <div className="vc-wait" role="status">
              {loading ? (
                <>
                  <LoaderCircle className="spin" />
                  {t('读取模型列表…', 'Loading models…')}
                </>
              ) : (
                <span className="vc-alert">{statusLabel(error)}</span>
              )}
            </div>
          )
        ) : (
          <>
            <div className="panel-body">
              <p>
                {t(
                  '所有跟随工作区的镜头将使用此模型。单独指定的镜头、已有成片和其他成员不受影响。',
                  'This applies to shots following your workspace. Pinned shots, existing takes and other members are unaffected.',
                )}
              </p>
              {error && (
                <p className="vc-alert" role="alert">
                  {statusLabel(error)}
                </p>
              )}
              {busy && (
                <p className="vc-alert" role="status">
                  {t(
                    '请等当前任务结束，或先停止队列再切换。',
                    'Finish the job or stop the queue before switching.',
                  )}
                </p>
              )}
              {loading ? (
                <div className="vc-wait" role="status">
                  <LoaderCircle className="spin" />
                  {t('读取模型列表…', 'Loading models…')}
                </div>
              ) : (
                list && (
                  <>
                    {!current && (
                      <p className="vc-alert" role="alert">
                        {list.unavailable
                          ? t(
                              '原模型已不可用，请重新选择。',
                              'Your previous model is unavailable. Choose another.',
                            )
                          : t(
                              '连接有更新，请核对模型和接收方后再确认。',
                              'The connection changed. Review the model and destination before confirming.',
                            )}
                      </p>
                    )}
                    {!hasPersonal && (
                      <button className="vc-welcome" onClick={() => openAccounts({})} disabled={saving}>
                        <Plus />
                        <span>
                          <strong>{t('连接个人账号', 'Connect your account')}</strong>
                          <small>
                            {t(
                              '小云雀、阿里云百炼、即梦等。一个账号可添加多个模型，仅你可用。',
                              'Connect once for multiple models. Only you can use this account.',
                            )}
                          </small>
                        </span>
                      </button>
                    )}
                    {groups.length > 1 && (
                      <div
                        className="vc-scopes"
                        role="group"
                        aria-label={t('按来源筛选', 'Filter by source')}
                      >
                        {[{ id: '', label: t('全部', 'All'), items: list.items }, ...groups].map((group) => (
                          <button
                            key={group.id}
                            aria-pressed={scope === group.id}
                            onClick={() => {
                              setScope(group.id)
                              setAccountId('')
                            }}
                          >
                            {group.label} <span>{group.items.length}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {(list.items.length > 4 || hasPersonal) && (
                      <div className="vc-filters">
                        {scope === 'personal' && own.size > 1 && (
                          <select
                            aria-label={t('按个人账号筛选', 'Filter by account')}
                            value={accountId}
                            onChange={(e) => setAccountId(e.target.value)}
                          >
                            <option value="">{t('全部账号', 'All accounts')}</option>
                            {[...own].map(([id, name]) => (
                              <option key={id} value={id}>
                                {name}
                              </option>
                            ))}
                          </select>
                        )}
                        <input
                          type="search"
                          aria-label={t('搜索模型', 'Search models')}
                          placeholder={t(
                            '搜索模型、账号、平台或服务地址',
                            'Search models, accounts or hosts',
                          )}
                          value={query}
                          onChange={(e) => search(e.target.value)}
                        />
                      </div>
                    )}
                    <div
                      className="vc-list"
                      role="radiogroup"
                      aria-label={t('可用视频模型', 'Available video models')}
                    >
                      {sections.map((group) => (
                        <div className="vc-section" key={group.id}>
                          {!scope && groups.length > 1 && (
                            <div className="vc-source">
                              {group.label} <span>{group.items.length}</span>
                            </div>
                          )}
                          {group.items.map((p) => {
                            const cloud = providerFor(p.protocol)
                            const external = externalVideo(p)
                            const active = !list.unavailable && p.id === state?.connection.id
                            const fallback = p.id === list.defaultId
                            const editLabel = p.personal
                              ? t('编辑账号', 'Edit account')
                              : t('编辑连接', 'Edit connection')
                            return (
                              <div className="vc-row" key={p.id}>
                                <label className="vc-entry" data-picked={selected?.id === p.id}>
                                  <input
                                    type="radio"
                                    name="video-profile"
                                    checked={selected?.id === p.id}
                                    disabled={disabled}
                                    onChange={() => pick(fallback ? '' : p.id)}
                                  />
                                  {external ? <Cloud /> : <Server />}
                                  <span>
                                    <strong>
                                      {entryName(p)}
                                      {active && <b>{t('当前', 'Current')}</b>}
                                      {fallback && <b>{t('默认', 'Default')}</b>}
                                      {category(p) === 'self' && groups.length === 1 && (
                                        <b>{t('自部署', 'Self-hosted')}</b>
                                      )}
                                      {isTeam && manage && category(p) === 'self' && (
                                        <b className={p.teamVisible === false ? 'vc-limited' : 'vc-team'}>
                                          {p.teamVisible === false
                                            ? t('仅管理员', 'Admins only')
                                            : t('全员可选', 'Team')}
                                        </b>
                                      )}
                                      {external && (
                                        <b className="vc-alert">
                                          {p.protocol === 'xyq'
                                            ? t('积分扣费', 'Credits')
                                            : t('可能计费', 'Billable')}
                                        </b>
                                      )}
                                    </strong>
                                    {p.personal ? (
                                      <small>
                                        {p.accountName}
                                        {p.protocol === 'xyq' && p.teamName && ' · ' + p.teamName} ·{' '}
                                        {p.source === 'account'
                                          ? t('平台返回', 'Platform list')
                                          : t('内置目录', 'Built-in list')}
                                      </small>
                                    ) : (
                                      <>
                                        {p.protocol === msr ? (
                                          <small>
                                            ComfyUI ·{' '}
                                            {t(
                                              '多图参考 · 双音色 · 480p / 960p',
                                              'Multi-image · Two voices · 480p / 960p',
                                            )}
                                          </small>
                                        ) : (
                                          entryName(p) !== modelName(p) && (
                                            <small>
                                              {cloud?.family ? presetRole(cloud) + ' · ' : ''}
                                              {modelName(p)}
                                            </small>
                                          )
                                        )}
                                        <small>{p.protocol === 'xyq' ? spaceLabel(p) : p.base}</small>
                                      </>
                                    )}
                                  </span>
                                  {selected?.id === p.id && <Check />}
                                </label>
                                {(p.personal ? p.accountId : manage) && (
                                  <button
                                    type="button"
                                    className="vc-edit"
                                    title={editLabel}
                                    aria-label={
                                      editLabel + ' · ' + (p.personal ? p.accountName : entryName(p))
                                    }
                                    disabled={saving}
                                    onClick={() => editConnection(p)}
                                  >
                                    <Pencil />
                                    <span>{t('编辑', 'Edit')}</span>
                                  </button>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      ))}
                      {!sections.length && <p>{t('未找到匹配模型', 'No matching models')}</p>}
                    </div>
                    {selected?.id === list.defaultId && selected && (
                      <label className="vc-follow">
                        <input
                          type="checkbox"
                          checked={!choice}
                          onChange={(e) => pick(e.target.checked ? '' : selected.id)}
                          disabled={disabled}
                        />
                        {t('默认连接变化时自动跟随', 'Follow future changes to the default connection')}
                      </label>
                    )}
                    {selected && (
                      <div className="vc-detail">
                        <strong>
                          {t('将使用 ', 'Use ')}
                          {entryName(selected)}
                          {entryName(selected) !== modelName(selected) && ' · ' + modelName(selected)}
                        </strong>
                        {selected.personal && (
                          <small>
                            {t('个人账号 · ', 'My account · ')}
                            {selected.accountName} ·{' '}
                            {selected.source === 'account'
                              ? t(
                                  '平台返回，权限和余额以提交时为准',
                                  'Provider list. Access and balance checked on submission.',
                                )
                              : t('内置目录，尚未核实权限', 'Built-in list. Access unverified.')}
                          </small>
                        )}
                        {selected.protocol === 'xyq' ? (
                          <>
                            <span className="vc-alert">
                              {t(
                                '提示词和所选文件将上传至小云雀。',
                                'Prompts and selected files go to Xiaoyunque.',
                              )}
                            </span>
                            {current && selected.id === receiver.id && health?.error && (
                              <small className="vc-alert" role="alert">
                                {statusLabel(health.error)}
                              </small>
                            )}
                            {current && selected.id === receiver.id ? (
                              <XyqBalance connection={receiver} />
                            ) : (
                              <small>
                                {spaceLabel(selected)} ·{' '}
                                {t(
                                  '确认选择后可在视频卡片查看可用积分。',
                                  'After confirming, check the balance on your video cards.',
                                )}
                              </small>
                            )}
                          </>
                        ) : (
                          externalVideo(selected) && (
                            <span className="vc-alert">
                              {t(
                                '生成时将把提示词与参考素材发给外部服务，可能产生费用。',
                                'Prompts and reference media will be sent to an external provider when you render. Charges may apply.',
                              )}
                            </span>
                          )
                        )}
                        {provider && <small>{t(provider.help, provider.english)}</small>}
                        {selected.protocol === msr && <small>{msrGuide}</small>}
                        {current && health && selected.id === receiver.id && selected.protocol !== 'xyq' && (
                          <small>
                            {health.configuredOnly
                              ? t(
                                  '仅检查配置，实际权限和余额以提交结果为准。',
                                  'Settings checked only. Access and balance are verified on submission.',
                                )
                              : health.ok
                                ? t('服务已连接', 'Connected')
                                : statusLabel(health.error || t('未连接', 'Offline'))}
                          </small>
                        )}
                      </div>
                    )}
                    {addMsr && (
                      <div className="vc-presets">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => manage({ initialProtocol: msr })}
                        >
                          <small>{localMsr}</small>
                          <strong>{videoDescriptor(msr).fallback}</strong>
                          <span>
                            {t('添加自部署连接', 'Add self-hosted connection')}{' '}
                            <span aria-hidden="true">→</span>
                          </span>
                        </button>
                      </div>
                    )}
                  </>
                )
              )}
            </div>
            {workspace && selected && state && (list?.unavailable || selected.id !== state.connection.id) && (
              <WorkspaceImpact
                workspace={workspace}
                selected={selected}
                previous={list?.unavailable ? undefined : state.connection}
              />
            )}
            <footer>
              {manage && (
                <button
                  className="vc-config"
                  disabled={saving}
                  onClick={() => manage({ initialProfileId: selected?.personal ? undefined : selected?.id })}
                >
                  <Settings2 />
                  {isTeam ? t('团队连接', 'Team settings') : t('管理连接', 'Manage')}
                </button>
              )}
              <span className="spacer" />
              <button className="minor" onClick={cancel} disabled={saving}>
                {t('取消', 'Cancel')}
              </button>
              <button className="primary" onClick={save} disabled={!selected || disabled}>
                {saving && <LoaderCircle className="spin" />}
                {selected ? t('确认选择', 'Confirm') : t('请先选模型', 'Select a model')}
              </button>
            </footer>
          </>
        )}
      </dialog>
      {accounts && (
        <PersonalVideos
          busy={busy}
          initialAccountId={accounts.editId}
          onClose={() => openAccounts(undefined)}
          onChanged={(id) => void init(true, id)}
        />
      )}
    </>
  )
}

// A browser confirmation keeps submission synchronous with the preflight snapshot.
// This is the final gate for single renders, queue creation, trials and paid retries.
export function confirmExternal(
  target: Destination,
  count: number,
  seconds: number,
  billed = seconds,
  quote?: Quote,
) {
  if (!externalVideo(target)) return true
  const provider = providerFor(target.protocol)
  const base = provider?.base || target.base
  if (!base) {
    window.alert(
      t('未能确认外部服务地址，请重新选择视频模型。', 'Unknown destination. Choose your video model again.'),
    )
    return false
  }
  const host = new URL(base).host
  const service = provider?.service || t('第三方服务', 'external service')
  const model =
    target.protocol === 'xyq' && target.model
      ? xyqModelName(target.model)
      : provider?.family === 'ltx'
        ? provider.name
        : target.model || provider?.model || t('服务默认模型', 'Server default model')
  const account = target.accountName ? t('个人账号 · ', 'My account · ') + target.accountName + '\n' : ''
  const actual = Number(seconds.toFixed(2))
  const charge = Number(billed.toFixed(2))
  const retention =
    provider?.family === 'wavespeed'
      ? t('WaveSpeed 会保留上传的素材 7 天。\n', 'WaveSpeed retains uploaded files for 7 days.\n')
      : ''
  const cost =
    target.protocol === 'xyq'
      ? creditNotice(target)
      : provider?.referenceVideos
        ? costText(quote) +
          (quote ? ' · ' + t(quote.detail, quote.english) : '') +
          t('。实际费用以平台账单为准。\n', ' · Actual provider charges may differ.\n') +
          (target.protocol === 'happywan'
            ? t(
                '未绑定链接的参考视频将临时上传至百炼。\n',
                'Unlinked video references will be uploaded temporarily to Model Studio.\n',
              )
            : '')
        : provider?.usdPerSecond && charge > 0
          ? t(
              '预计按 ' +
                charge +
                ' 秒计费，约 US$' +
                Number((charge * provider.usdPerSecond).toFixed(4)) +
                '。实际费用以平台为准。\n',
              'Estimated ' +
                charge +
                ' billable seconds, about US$' +
                Number((charge * provider.usdPerSecond).toFixed(4)) +
                '. Provider rates apply.\n',
            )
          : ''
  return window.confirm(
    t(
      '确认向 ' +
        service +
        '（' +
        host +
        '）提交？\n\n' +
        account +
        model +
        '\n' +
        count +
        ' 条生成任务，共 ' +
        actual +
        ' 秒视频。\n' +
        cost +
        retention +
        '\n' +
        '提示词和所选参考素材将发送到外部服务，可能按任务计费。请确认你有权外发这些内容。',
      'Submit to ' +
        service +
        ' (' +
        host +
        ')?\n\n' +
        account +
        model +
        '\n' +
        count +
        ' job(s), ' +
        actual +
        ' seconds of video.\n' +
        cost +
        retention +
        '\n' +
        'Prompts and selected references will be sent to this external service. Charges may apply per job. Confirm you are allowed to share this content.',
    ),
  )
}
