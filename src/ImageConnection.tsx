import { useEffect, useState } from 'react'
import { Check, Image as Photo, LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react'
import type { ImageSettings } from './imageSettings'
import { t, statusLabel } from './language'
import { api } from './model'

function normalize(base: string) {
  try {
    return new URL(base.trim()).href.replace(/\/+$/, '')
  } catch {
    return ''
  }
}
export function ImageConnection({ changed }: { changed?: (value: ImageSettings) => void }) {
  const [saved, fill] = useState<ImageSettings>()
  const [enabled, enable] = useState(false)
  const [base, setBase] = useState('')
  const [model, setModel] = useState('')
  const [key, setKey] = useState('')
  const [clearKey, clear] = useState(false)
  const [busy, work] = useState(false)
  const [feedback, show] = useState<{ ok: boolean; text: string }>()
  const switching = !!saved && normalize(base) !== saved.base
  const keep = !!saved?.hasKey && !switching && !clearKey
  async function sync(save: boolean) {
    if (busy) return
    work(true)
    show(undefined)
    try {
      const config = await api<ImageSettings>(
        'settings/image',
        save
          ? {
              revision: saved?.revision,
              enabled,
              base: base.trim(),
              model: model.trim(),
              clearKey,
              ...(key ? { key } : {}),
            }
          : undefined,
      )
      fill(config)
      enable(config.enabled)
      setBase(config.base)
      setModel(config.model)
      setKey('')
      clear(false)
      if (config.error) show({ ok: false, text: config.error })
      changed?.(config)
      if (save) {
        show({
          ok: true,
          text: config.enabled
            ? t('图像服务已启用，尚未提交生成。', 'Image service enabled. No request sent.')
            : t('图像服务已停用。', 'Image service disabled.'),
        })
      }
    } catch (e) {
      show({
        ok: false,
        text: e instanceof Error ? e.message : t('图像配置读取失败', 'Could not load settings.'),
      })
    } finally {
      work(false)
    }
  }
  useEffect(() => {
    void sync(false)
  }, [])
  const disabled = busy || !saved
  return (
    <form
      className="provider image-provider"
      onSubmit={(e) => {
        e.preventDefault()
        if (!disabled) void sync(true)
      }}
    >
      <div className="provider-current">
        <Photo />
        <div>
          <strong>{t('图像生成 · Images JSON', 'Image generation · Images JSON')}</strong>
          <small title={saved?.base}>
            {saved?.base || t('独立配置，不会沿用视频服务的密钥', 'Separate connection and credentials')}
          </small>
        </div>
        <span className="row">
          <i className={'dot ' + (saved?.enabled ? '' : 'off')} />
          {saved?.enabled ? t('已启用', 'Enabled') : t('未启用', 'Off')}
        </span>
      </div>
      <fieldset disabled={disabled}>
        <label className="provider-clear image-toggle">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              enable(e.target.checked)
              show(undefined)
            }}
          />
          {t('启用图像服务', 'Enable image service')}
        </label>
        <div className="profile-form" onChange={() => show(undefined)}>
          <label>
            {t('图像服务地址', 'Image service URL')}
            <input
              type="url"
              required={enabled}
              placeholder="https://images.example.org"
              value={base}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                setBase(e.target.value)
                setKey('')
                clear(false)
              }}
            />
          </label>
          <small>
            {t(
              '可填写根地址、/v1 或完整的 /v1/images/generations 地址。',
              'Enter a base URL, /v1 or the full /v1/images/generations endpoint.',
            )}
          </small>
          <label>
            {t('图像模型 ID', 'Image model ID')}
            <input
              value={model}
              required={enabled}
              maxLength={256}
              placeholder={t('按服务端配置填写', 'Use a model ID from your server')}
              spellCheck={false}
              onChange={(e) => setModel(e.target.value)}
            />
          </label>
          <label>
            {t('图像 API Key', 'Image API Key')} <small>{t('选填 · Bearer', 'Optional · Bearer')}</small>
            <input
              type="password"
              value={key}
              autoComplete="new-password"
              disabled={clearKey}
              placeholder={
                keep
                  ? t('已配置，留空沿用原密钥', 'Leave blank to keep stored key')
                  : t('无需鉴权时留空', 'Leave blank if not required')
              }
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          {saved?.hasKey && !switching && (
            <label className="provider-clear">
              <input
                type="checkbox"
                checked={clearKey}
                onChange={(e) => {
                  clear(e.target.checked)
                  setKey('')
                }}
              />
              {t('清除已保存的图像密钥', 'Remove stored image key')}
            </label>
          )}
        </div>
        <div className="provider-note">
          <ShieldCheck />
          <small>
            {switching && saved?.hasKey
              ? t(
                  '地址改变后不会带上原图像密钥，请为新地址单独配置。',
                  'New destinations never inherit saved keys.',
                )
              : t(
                  '仅向此服务发送图像提示词、模型和尺寸。需返回 PNG 或 JPEG 的 b64_json，最大 16 MiB。密钥保留在本机服务端。',
                  'Only the image prompt, model and size go to this service. Requires PNG or JPEG in b64_json, up to 16 MiB. The key stays on the local server.',
                )}
          </small>
        </div>
      </fieldset>
      {feedback && (
        <p role="status" className={feedback.ok ? 'positive' : 'warning'}>
          {statusLabel(feedback.text)}
        </p>
      )}
      <div className="modal-actions">
        {((!saved && !busy) || feedback?.ok === false) && (
          <button className="minor" disabled={busy} type="button" onClick={() => void sync(false)}>
            <RefreshCw />
            {t('重新读取', 'Reload')}
          </button>
        )}
        <button className="primary" disabled={disabled}>
          {busy ? <LoaderCircle className="spin" /> : <Check />}
          {t('保存图像设置', 'Save image settings')}
        </button>
      </div>
    </form>
  )
}
