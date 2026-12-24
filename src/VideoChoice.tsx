import { useEffect, useRef, useState } from 'react'
import { Check, Cloud, LoaderCircle, RefreshCw, Server, Settings2, X } from 'lucide-react'
import { providerFor } from '../shared/providers.mjs'
import { videoDescriptor } from '../shared/protocols.mjs'
import { t, statusLabel } from './language'
import { api, type Connection, type Health, type VideoChoiceState } from './model'
import './video-choice.css'

type Props = {
  receiver: Connection
  health?: Health
  busy: boolean
  manage?: () => void
  cancel: () => void
  apply: (state: VideoChoiceState) => void
  refresh: () => void
}

type Destination = Pick<Connection, 'protocol' | 'base' | 'model' | 'external'>
export const externalVideo = (entry?: Destination) => !!entry?.external || !!providerFor(entry?.protocol)
const modelName = (entry: Connection) =>
  entry.model || providerFor(entry.protocol)?.model || videoDescriptor(entry.protocol).fallback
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
  const variant = entry.model?.match(/-(fast|mini)(?:-|$)/i)?.[1].toLowerCase()
  return provider.name + (variant === 'fast' ? ' Fast' : variant === 'mini' ? ' Mini' : '')
}

export const readChoices = () =>
  api<VideoChoiceState>('video-choice', undefined, false, AbortSignal.timeout(12000))

export function VideoChoice({ receiver, health, busy, manage, cancel, apply, refresh }: Props) {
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
  const entries = list?.items.filter((p) =>
    [entryName(p), modelName(p), p.base, providerFor(p.protocol)?.name].some((v) =>
      v?.toLowerCase().includes(filter),
    ),
  )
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
      className="dialog video-choice"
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
        <strong id="video-choice-title">{t('选择视频模型', 'Choose a video model')}</strong>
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
      <div className="panel-body">
        <p>
          {t(
            '选择适用于你的所有画布。其他成员的选择和已有成片不受影响。',
            'Your choice applies to all your canvases. Other members and existing takes are unaffected.',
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
                    ? t('原模型已不可用，请重新选择。', 'Your previous model is unavailable. Choose another.')
                    : t(
                        '连接有更新，请核对模型和接收方后再确认。',
                        'The connection changed. Review the model and destination before confirming.',
                      )}
                </p>
              )}
              {list.items.length > 5 && (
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
                          {external && <b className="vc-alert">{t('可能计费', 'Billable')}</b>}
                        </strong>
                        <small>
                          {cloud ? cloud.name + ' · ' : ''}
                          {modelName(p)}
                        </small>
                        <small>{p.base}</small>
                      </span>
                      {selected?.id === p.id && <Check />}
                    </label>
                  )
                })}
                {!entries?.length && <p>{t('未找到匹配模型', 'No matching models')}</p>}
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
                    {entryName(selected)} · {modelName(selected)}
                  </strong>
                  {externalVideo(selected) && (
                    <span className="vc-alert">
                      {t(
                        '生成时将把提示词与参考素材发给外部服务，可能产生费用。',
                        'Prompts and reference media will be sent to an external provider when you render. Charges may apply.',
                      )}
                    </span>
                  )}
                  {provider && <small>{t(provider.help, provider.english)}</small>}
                  {current && health && selected.id === receiver.id && (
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
              {!manage && list.items.length === 1 && (
                <p>{t('需要更多模型？请联系管理员添加。', 'Ask an admin to add more models.')}</p>
              )}
            </>
          )
        )}
      </div>
      <footer>
        {manage && (
          <button className="vc-config" disabled={saving} onClick={manage}>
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
    </dialog>
  )
}

// A browser confirmation keeps submission synchronous with the preflight snapshot.
// This is the final gate for single renders, queue creation, trials and paid retries.
export function confirmExternal(target: Destination, count: number, seconds: number) {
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
  const model = target.model || provider?.model || t('服务默认模型', 'Server default model')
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
        seconds +
        ' 秒视频。\n\n' +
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
        seconds +
        ' seconds of video.\n\n' +
        'Prompts and selected references will be sent to this external service. Charges may apply per job. Confirm you are allowed to share this content.',
    ),
  )
}
