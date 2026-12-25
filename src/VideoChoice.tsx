import { useEffect, useRef, useState } from 'react'
import { Check, Cloud, LoaderCircle, RefreshCw, Server, Settings2, X } from 'lucide-react'
import { providerFor, providerIds } from '../shared/providers.mjs'
import { videoDescriptor } from '../shared/protocols.mjs'
import { t, statusLabel } from './language'
import { msr, msrGuide } from './ltx'
import { api, type Connection, type Health, type VideoChoiceState } from './model'
import { creditNotice, spaceLabel, xyqModelName, XyqBalance } from './XyqCredits'
import { ShotChoice, WorkspaceImpact, type ShotSelection, type WorkspaceSelection } from './ShotChoice'
import './video-choice.css'

type Props = {
  shot?: ShotSelection
  workspace?: WorkspaceSelection
  receiver: Connection
  health?: Health
  busy: boolean
  manage?: (initialProtocol?: string) => void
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
const entryName = (entry: Connection) =>
  entry.id === 'default'
    ? entry.name === '本机配置'
      ? t(entry.name, 'Local profile')
      : t('启动配置', 'Startup profile')
    : entry.name

export function shortModelName(entry: Connection, fallback: string) {
  const provider = providerFor(entry.protocol)
  if (entry.id !== 'default' && entry.name && entry.name !== provider?.name) return entry.name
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
  const [error, report] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const locked = useRef(false)
  const sequence = useRef(0)
  async function init() {
    const id = ++sequence.current
    setLoading(true)
    show(undefined)
    report('')
    search('')
    try {
      const latest = await readChoices()
      if (sequence.current !== id) return
      if (shot && latest.connection.revision !== receiver.revision) refresh()
      show(latest)
      pick(latest.videoChoices.selectedId)
    } catch (e) {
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
  const selected = list?.items.find((p) => p.id === (choice || list.defaultId))
  const changed = !!state && state.connection.revision !== receiver.revision
  const current = !changed && !health?.changed && !list?.unavailable
  const filter = query.toLowerCase().trim()
  const entries = list?.items.filter((p) => {
    const vendor = providerFor(p.protocol)
    return [
      entryName(p),
      modelName(p),
      p.base,
      p.teamName,
      p.teamId,
      vendor?.name,
      vendor?.service,
      vendor && presetRole(vendor),
      ...(p.protocol === msr ? msrSearch : []),
    ].some((v) => v?.toLowerCase().includes(filter))
  })
  const addMsr =
    manage &&
    list &&
    !list.items.some((p) => p.protocol === msr) &&
    msrSearch.some((v) => v.toLowerCase().includes(filter))
  const suggestions =
    manage && list
      ? providerIds.flatMap((id) => {
          const preset = providerFor(id)!
          if ((!preset.family && !preset.referenceVideos) || list.items.some((p) => p.protocol === id))
            return []
          const role = presetRole(preset)
          if (
            ![preset.name, preset.service, preset.model, preset.base, role].some((s) =>
              s.toLowerCase().includes(filter),
            )
          )
            return []
          return [{ id, preset, role }]
        })
      : []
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
          <button
            className="icon"
            aria-label={t('刷新模型列表', 'Refresh models')}
            disabled={loading || saving}
            onClick={init}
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
            busy={busy}
            cancel={cancel}
            manage={manage}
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
                  {(list.items.length > 5 || manage) && (
                    <input
                      type="search"
                      aria-label={t('搜索模型', 'Search models')}
                      placeholder={t('搜索名称、模型 ID 或服务地址', 'Search names, model IDs or hosts')}
                      value={query}
                      onChange={(e) => search(e.target.value)}
                    />
                  )}
                  <div
                    className="vc-list"
                    role="radiogroup"
                    aria-label={t('可用视频模型', 'Available video models')}
                  >
                    {entries?.map((p) => {
                      const cloud = providerFor(p.protocol)
                      const external = externalVideo(p)
                      const active = !list.unavailable && p.id === state?.connection.id
                      const fallback = p.id === list.defaultId
                      return (
                        <label key={p.id} className="vc-entry" data-picked={selected?.id === p.id}>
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
                              {p.protocol === msr && !external && <b>{t('自部署', 'Self-hosted')}</b>}
                              {external && (
                                <b className="vc-alert">
                                  {p.protocol === 'xyq'
                                    ? t('积分扣费', 'Credits')
                                    : t('可能计费', 'Billable')}
                                </b>
                              )}
                            </strong>
                            <small>
                              {p.protocol === msr
                                ? 'ComfyUI · ' +
                                  t(
                                    '多图参考 · 双音色 · 480p / 960p',
                                    'Multi-image · Two voices · 480p / 960p',
                                  )
                                : p.protocol === 'xyq'
                                  ? xyqModelName(modelName(p)) + ' · ' + modelName(p)
                                  : (cloud?.family
                                      ? presetRole(cloud) + ' · '
                                      : cloud
                                        ? cloud.name + ' · '
                                        : '') + modelName(p)}
                            </small>
                            <small>{p.protocol === 'xyq' ? spaceLabel(p) : p.base}</small>
                          </span>
                          {selected?.id === p.id && <Check />}
                        </label>
                      )
                    })}
                    {!entries?.length && !suggestions.length && !addMsr && (
                      <p>{t('未找到匹配模型', 'No matching models')}</p>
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
                        {t('将使用 ', 'Use ')}
                        {entryName(selected)}
                        {entryName(selected) !== modelName(selected) && ' · ' + modelName(selected)}
                      </strong>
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
                      <button type="button" disabled={saving} onClick={() => manage(msr)}>
                        <small>{localMsr}</small>
                        <strong>{videoDescriptor(msr).fallback}</strong>
                        <span>
                          {t('添加自部署连接', 'Add self-hosted connection')}{' '}
                          <span aria-hidden="true">→</span>
                        </span>
                      </button>
                    </div>
                  )}
                  {manage && suggestions.length > 0 && (
                    <section className="vc-presets" aria-label={t('可添加的云端模型', 'Cloud models to add')}>
                      <strong>{t('添加云端模型', 'Add cloud models')}</strong>
                      <p>
                        {t(
                          '配置平台密钥，保存后即可在上方选择。',
                          'Set up a provider key and save to select the model above.',
                        )}
                      </p>
                      <div>
                        {suggestions.map(({ id, preset: p, role }) => (
                          <button
                            key={id}
                            type="button"
                            disabled={saving}
                            title={t(p.help, p.english)}
                            onClick={() => manage(id)}
                          >
                            <small>
                              {p.family === 'ltx' ? 'LTX' : p.service} · {role}
                            </small>
                            <strong>{p.name}</strong>
                            <span>
                              {p.usdPerSecond ? 'US$' + p.usdPerSecond + t('/秒 · ', '/s · ') : ''}
                              {t('配置 Key', 'Set up key')} <span aria-hidden="true">→</span>
                            </span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                  {!manage && list.items.length === 1 && (
                    <p>{t('需要更多模型？请联系管理员添加。', 'Ask an admin to add more models.')}</p>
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
              <button className="vc-config" disabled={saving} onClick={() => manage()}>
                <Settings2 />
                {t('管理连接', 'Manage')}
              </button>
            )}
            <span className="spacer" />
            <button className="minor" onClick={cancel} disabled={saving}>
              {t('取消', 'Cancel')}
            </button>
            <button className="primary" onClick={save} disabled={!selected || disabled}>
              {saving && <LoaderCircle className="spin" />}
              {t('确认选择', 'Confirm')}
            </button>
          </footer>
        </>
      )}
    </dialog>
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
