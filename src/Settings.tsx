import { t } from './language'
import { useEffect, useState } from 'react'
import { Cable, Check, LoaderCircle, Plus, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react'
import { api, type Health } from './model'
import './provider-profiles.css'

type Profile = { id: string; name: string; base: string; model: string; hasKey: boolean; pollSeconds: number }
type Profiles = { activeId: string; revision: string; items: Profile[] }
type Action = 'test' | 'save' | 'activate' | 'remove' | 'reset' | 'load'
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
export function Settings({ health, connect, busy }: { health?: Health; connect: () => void; busy?: string }) {
  const [profiles, setProfiles] = useState<Profiles>()
  const [saved, setSaved] = useState<Profile>()
  const [name, setName] = useState('')
  const [base, setBase] = useState('')
  const [model, setModel] = useState('')
  const [seconds, setSeconds] = useState('')
  const [key, setKey] = useState('')
  const [clearKey, clear] = useState(false)
  const [working, work] = useState<Action>()
  const [feedback, show] = useState<{ text: string; ok: boolean }>()
  const [confirm, ask] = useState<Confirmation>()
  const active = profiles?.items.find((item) => item.id === profiles.activeId)
  const fallback = saved?.id === 'default'
  const creating = saved?.id === 'new'
  const switching = !!saved && normalize(base) !== normalize(saved.base)
  const keep = saved?.hasKey && !switching && !clearKey
  const dirty =
    !!saved &&
    (name !== (fallback ? '' : saved.name) ||
      base !== saved.base ||
      model !== saved.model ||
      seconds !== String(saved.pollSeconds) ||
      !!key ||
      clearKey)
  const activating = !creating && !dirty && profiles?.activeId !== saved?.id

  function fill(value: Profile) {
    setSaved(value)
    setName(value.id === 'default' ? '' : value.name)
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
    const entry = profiles?.items.find((item) => item.id === id)
    fill(entry || blank)
  }
  async function perform(action: Action) {
    if (working || (busy && action !== 'test' && action !== 'load')) return
    work(action)
    ask(undefined)
    show(undefined)
    const ref = { id: saved?.id, revision: profiles?.revision }
    const body = {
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
        show({
          ok: h.ok,
          text: h.ok
            ? t('检测通过 · ', 'Test passed · ') +
              (h.model || 'H3') +
              t(' · 未提交生成任务', ' · No render submitted')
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
                action === 'save' ? { ...ref, ...body, name: name.trim() } : ref,
              )
        const selected = list.items.find((item) => item.id === list.activeId)
        if (!selected)
          throw Error(t('当前连接不存在，请刷新重试', 'Connection missing. Refresh and try again.'))
        setProfiles(list)
        fill(selected)
        if (action !== 'load') {
          connect()
          show({
            ok: true,
            text:
              action === 'reset'
                ? t('已恢复启动配置，命名连接仍保留', 'Startup settings restored. Named connections kept.')
                : action === 'remove'
                  ? t('已移除连接，当前使用「', 'Connection removed. Now using “') +
                    profileName(selected) +
                    t('」', '”.')
                  : t('已启用「', 'Now using “') +
                    profileName(selected) +
                    t('」，所有画布的新任务使用此连接', '” for new jobs on all canvases.'),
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
            <p className="warning">{feedback?.text}</p>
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
            {t('正在使用 ·', 'Active ·')} {profileName(active)}
          </strong>
          <small title={active.base}>{active.base}</small>
        </div>
        <span className="row" title={health?.error}>
          <i className={'dot ' + (health?.ok ? '' : 'off')} />
          {health?.ok ? t('已连接', 'Online') : health ? t('未连接', 'Offline') : t('检测中', 'Checking')}
        </span>
      </div>
      <fieldset disabled={!!working}>
        <div className="profile-choices">
          <select
            aria-label={t('选择服务配置', 'Select connection')}
            value={saved.id}
            onChange={(e) => choose(e.target.value)}
          >
            {profiles.items.map((p) => (
              <option key={p.id} value={p.id}>
                {profileName(p)}
                {p.id === active.id ? t(' · 使用中', ' · Active') : ''}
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
              disabled={!!busy}
              onClick={() => ask({ action: 'remove' })}
            >
              <Trash2 />
            </button>
          )}
        </div>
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
            {t('服务地址', 'Service URL')}
            <input
              type="url"
              required
              placeholder="http://127.0.0.1:18802"
              value={base}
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
              '兼容 H3 · Ref2VA 的根地址，可含网关前缀。自动追加 /v1/videos。',
              'H3 · Ref2VA base URL, including any gateway prefix. /v1/videos is added automatically.',
            )}
          </small>
          <div className="provider-fields">
            <label>
              {t('模型 ID', 'Model ID')}
              <input
                maxLength={256}
                value={model}
                placeholder={t('使用服务默认值', 'Service default')}
                onChange={(e) => setModel(e.target.value)}
                spellCheck={false}
              />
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
            API Key <small>{t('选填 · Bearer', 'Optional · Bearer')}</small>
            <input
              type="password"
              autoComplete="new-password"
              value={key}
              disabled={clearKey}
              placeholder={
                keep
                  ? t('已配置，留空沿用原密钥', 'Leave blank to keep stored key')
                  : clearKey
                    ? t('保存后清除密钥', 'Key will be removed on save')
                    : t('无需鉴权时留空', 'Leave blank for no authentication')
              }
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          {saved.hasKey && !switching && (
            <label className="provider-clear">
              <input
                type="checkbox"
                checked={clearKey}
                onChange={(e) => {
                  clear(e.target.checked)
                  setKey('')
                }}
              />
              {t('清除已保存的密钥', 'Clear stored key')}
            </label>
          )}
        </div>
        <div className="provider-note">
          <ShieldCheck />
          <small>
            {switching && saved.hasKey
              ? t(
                  '已切换地址，原密钥不会随请求发送。保存后需为新地址单独配置。',
                  'URL changed. The stored key stays with the old URL. Enter a new key if needed.',
                )
              : t(
                  '密钥保存在本机服务端文件中，不随工程导出。远程连接请使用 HTTPS。',
                  'Keys stay on the local server and are excluded from exports. Use HTTPS for remote services.',
                )}
          </small>
        </div>
        {feedback ? (
          <p role="status" className={feedback.ok ? 'positive' : 'warning'}>
            {feedback.text}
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
          health?.error && <p className="warning">{health.error}</p>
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
              {t('测试连接', 'Test')}
            </button>
            <button className="primary" disabled={!!busy || !!confirm}>
              {working === 'save' || working === 'activate' ? <LoaderCircle className="spin" /> : <Check />}
              {activating
                ? t('启用此连接', 'Activate')
                : creating || saved.id !== active.id || (fallback && !!name.trim())
                  ? t('保存并启用', 'Save & activate')
                  : t('保存设置', 'Save')}
            </button>
          </div>
        )}
      </fieldset>
    </form>
  )
}
