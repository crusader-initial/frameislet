import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, LoaderCircle, Pencil, RefreshCw, Settings2, X } from 'lucide-react'
import {
  PlatformMark,
  PickerFilters,
  accountKey,
  accountName,
  identity,
  matchesModel,
  modelId,
  modelTitle,
  platformName,
  platformOf,
  sourceLabel,
  type ModelFilters,
} from './ModelPicker'
import { providerFor } from '../shared/providers.mjs'
import { t, statusLabel } from './language'
import { msr, msrGuide } from './ltx'
import { api, usesStartupName, type Connection, type Health, type VideoChoiceState } from './model'
import { creditNotice, spaceLabel, xyqModelName, XyqBalance } from './XyqCredits'
import { ShotChoice, WorkspaceImpact, type ShotSelection, type WorkspaceSelection } from './ShotChoice'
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
export function shortModelName(entry: Connection, fallback: string) {
  if (providerFor(entry.protocol)) {
    const name = accountName(entry)
    const platform = platformName(entry)
    const model = modelTitle(entry)
    return [
      model,
      !model.includes(platform) && !name.includes(platform) && platform,
      accountKey(entry) && sourceLabel(entry),
      name && name !== model && name,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  if (usesStartupName(entry) || !entry.name) return fallback
  return entry.name === fallback || entry.name.includes(fallback) ? entry.name : entry.name + ' · ' + fallback
}
function editName(entry: Connection) {
  return accountKey(entry) ? t('编辑账号', 'Edit account') : t('编辑连接', 'Edit connection')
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
  const [filters, setFilters] = useState<ModelFilters>({})
  const [accounts, openAccounts] = useState<{
    initialAccountId?: string
    initialPlatformId?: string
    initialProfileId?: string
  }>()
  function editConnection(entry: Connection) {
    if (entry.personal) openAccounts({ initialAccountId: entry.accountId })
    else if (manage)
      openAccounts(
        entry.platformId ? { initialPlatformId: entry.platformId } : { initialProfileId: entry.id },
      )
  }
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
    setFilters({})
    try {
      const latest = await readChoices()
      if (sequence.current !== id) return
      if (updated || (shot && latest.connection.revision !== receiver.revision)) refresh()
      const connected = target && latest.videoChoices.items.find((p) => accountKey(p) === target)
      if (connected) setFilters({ platform: platformOf(connected), source: target })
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
  // The account summary and canvas impact can resize the list after a selection.
  // Scroll the list only, keeping the search controls and the outer dialog still.
  useLayoutEffect(() => {
    const scroller = dialog.current?.querySelector(shot ? '.vcs-options' : '.vc-list')
    if (!scroller) return
    const entry = scroller.querySelector('.vc-entry[data-picked="true"]')
    if (!entry) {
      scroller.scrollTop = 0
      return
    }
    const container = scroller.getBoundingClientRect()
    const row = entry.getBoundingClientRect()
    if (row.top < container.top) scroller.scrollTop += row.top - container.top - 3
    else if (row.bottom > container.bottom) scroller.scrollTop += row.bottom - container.bottom + 3
  }, [state, choice, filters])
  const list = state?.videoChoices
  const picked = list?.items.find((p) => p.id === (choice || list.defaultId))
  const changed = !!state && state.connection.revision !== receiver.revision
  const current = !changed && !health?.changed && !list?.unavailable
  const sections = new Map<string, Connection[]>()
  for (const item of list?.items ?? []) {
    if (!matchesModel(item, filters)) continue
    const id = platformOf(item)
    if (!sections.has(id)) sections.set(id, [])
    sections.get(id)!.push(item)
  }
  const selected = picked && matchesModel(picked, filters) ? picked : undefined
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
        data-expanded={!!list && list.items.length > 3}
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
              <Settings2 />
              {list?.items.some((p) => accountKey(p) || providerFor(p.protocol))
                ? t('管理平台', 'Platforms')
                : t('接入平台', 'Connect')}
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
              filters={filters}
              setFilters={setFilters}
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
                  '只切换跟随工作区的镜头。固定镜头、已有成片和其他成员不受影响。',
                  'Applies to following shots only. Pinned shots, existing takes and other members stay unchanged.',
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
                    <PickerFilters items={list.items} filters={filters} setFilters={setFilters} />
                    <div
                      className="vc-list"
                      role="radiogroup"
                      aria-label={t('可用视频模型', 'Available video models')}
                    >
                      {[...sections].map(([id, items]) => (
                        <div className="vc-section" key={id} role="group" aria-label={platformName(items[0])}>
                          <div className="vc-source">
                            <PlatformMark id={id} />
                            <strong>{platformName(items[0])}</strong>
                            <span>{items.length}</span>
                          </div>
                          {items.map((p) => {
                            const external = externalVideo(p)
                            const active = !list.unavailable && p.id === state?.connection.id
                            const fallback = p.id === list.defaultId
                            const subtitle = [identity(p), !providerFor(p.protocol) && p.base]
                              .filter(Boolean)
                              .join(' · ')
                            return (
                              <label key={p.id} className="vc-entry" data-picked={selected?.id === p.id}>
                                <input
                                  type="radio"
                                  name="video-profile"
                                  checked={selected?.id === p.id}
                                  disabled={disabled}
                                  onChange={() => pick(fallback ? '' : p.id)}
                                />
                                <span>
                                  <strong>
                                    {modelTitle(p)}
                                    {active && <b>{t('当前', 'Current')}</b>}
                                    {fallback && <b>{t('默认', 'Default')}</b>}
                                    {external && (
                                      <b className="vc-alert">
                                        {p.protocol === 'xyq'
                                          ? t('积分扣费', 'Credits')
                                          : t('可能计费', 'Billable')}
                                      </b>
                                    )}
                                  </strong>
                                  <small>{subtitle}</small>
                                </span>
                                {selected?.id === p.id && <Check />}
                              </label>
                            )
                          })}
                        </div>
                      ))}
                      {!sections.size && (
                        <div className="vc-notfound">
                          <span>{t('没有匹配的模型', 'No matching models')}</span>
                          <button type="button" onClick={() => setFilters({})}>
                            {t('清除筛选', 'Clear filters')}
                          </button>
                          <button disabled={saving} onClick={() => openAccounts({})}>
                            {t('接入新平台', 'Connect another platform')}
                          </button>
                        </div>
                      )}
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
                          <span>
                            {t('将使用 ', 'Use ')}
                            {modelTitle(selected)} · {platformName(selected)}
                          </span>
                          {(selected.personal || manage) && (
                            <button
                              type="button"
                              className="vc-edit"
                              aria-label={
                                editName(selected) + ' · ' + (accountName(selected) || modelTitle(selected))
                              }
                              disabled={saving}
                              onClick={() => editConnection(selected)}
                            >
                              <Pencil />
                              {editName(selected)}
                            </button>
                          )}
                        </strong>
                        <small>
                          {identity(selected, false)}
                          {!provider && selected.base && ' · ' + selected.base}
                          {selected.source &&
                            ' · ' +
                              (selected.source === 'account'
                                ? t(
                                    '平台返回，权限和余额以提交时为准',
                                    'Provider list. Access and balance checked on submission.',
                                  )
                                : t('内置目录，尚未核实权限', 'Built-in list. Access unverified.'))}
                        </small>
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
                                {t('在视频卡片查看可用积分。', 'Check the balance on video cards.')}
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
                        {(provider || selected.protocol === msr) && (
                          <details className="vc-limits" key={selected.id}>
                            <summary>{t('模型详情与限制', 'Model details and limits')}</summary>
                            <small>{modelId(selected)}</small>
                            <small>{provider ? t(provider.help, provider.english) : msrGuide}</small>
                          </details>
                        )}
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
          {...accounts}
          canManage={!!manage}
          health={health}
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
  const account = target.accountName
    ? t('个人账号 · ', 'My account · ') + target.accountName + '\n'
    : target.platformName
      ? t('平台账号 · ', 'Platform account · ') + target.platformName + '\n'
      : target.name
        ? t('连接 · ', 'Connection · ') + target.name + '\n'
        : ''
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
