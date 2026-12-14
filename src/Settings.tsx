import { useEffect, useState } from 'react'
import { Cable, Check, LoaderCircle, RotateCcw, ShieldCheck } from 'lucide-react'
import { api, type Health } from './model'

type Config = { base: string; model: string; hasKey: boolean; pollSeconds: number }
type Action = 'test' | 'save' | 'reset' | 'load'
function normalize(value: string) {
  try {
    return new URL(value.trim()).href.replace(/\/+$/, '')
  } catch {
    return ''
  }
}
export function Settings({ health, connect, busy }: { health?: Health; connect: () => void; busy?: string }) {
  const [saved, setSaved] = useState<Config>()
  const [base, setBase] = useState('')
  const [model, setModel] = useState('')
  const [seconds, setSeconds] = useState('')
  const [key, setKey] = useState('')
  const [clearKey, clear] = useState(false)
  const [working, work] = useState<Action>()
  const [feedback, show] = useState<{ text: string; ok: boolean }>()
  const [confirm, ask] = useState(false)
  const switching = !!saved && normalize(base) !== normalize(saved.base)
  const keep = saved?.hasKey && !switching && !clearKey
  function fill(value: Config) {
    setSaved(value)
    setBase(value.base)
    setModel(value.model || '')
    setSeconds(String(value.pollSeconds))
    setKey('')
    clear(false)
  }
  async function perform(action: Action) {
    if (working) return
    work(action)
    ask(false)
    show(undefined)
    const body = {
      base: base.trim(),
      model: model.trim(),
      pollSeconds: Number(seconds),
      ...(key ? { key } : {}),
      clearKey,
    }
    try {
      if (action === 'test') {
        const h = await api<Health>('settings/test', body)
        show({
          ok: h.ok,
          text: h.ok
            ? '检测通过 · ' + (h.model || 'H3') + ' · 未提交生成任务'
            : h.error || '连接失败，请检查服务地址',
        })
      } else {
        const config = await api<Config>(
          action === 'reset' ? 'settings/reset' : 'settings',
          action === 'load' ? undefined : action === 'reset' ? {} : body,
        )
        fill(config)
        if (action !== 'load') {
          connect()
          show({
            ok: true,
            text: action === 'reset' ? '已恢复启动配置' : '已保存，所有画布的新任务使用此连接',
          })
        }
      }
    } catch (e) {
      show({ ok: false, text: e instanceof Error ? e.message : '操作未完成' })
    } finally {
      work(undefined)
    }
  }
  useEffect(() => {
    void perform('load')
  }, [])
  if (!saved)
    return (
      <div className="row">
        {working ? (
          <>
            <LoaderCircle className="spin" />
            读取连接配置…
          </>
        ) : (
          <>
            <p className="warning">{feedback?.text}</p>
            <button className="minor" onClick={() => void perform('load')}>
              重试
            </button>
          </>
        )}
      </div>
    )
  return (
    <form
      className="provider"
      onChange={() => {
        show(undefined)
        ask(false)
      }}
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy) void perform('save')
      }}
    >
      <div className="provider-current">
        <Cable />
        <div>
          <strong>H3 · Ref2VA</strong>
          <small title={saved.base}>{saved.base}</small>
        </div>
        <span className="row" title={health?.error}>
          <i className={'dot ' + (health?.ok ? '' : 'off')} />
          {health?.ok ? '已连接' : health ? '未连接' : '检测中'}
        </span>
      </div>
      <fieldset disabled={!!working}>
        <label>
          服务地址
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
        <small>填写服务根地址，可含网关前缀。画布会自动追加 /v1/videos。</small>
        <div className="provider-fields">
          <label>
            模型 ID
            <input
              value={model}
              placeholder="使用服务默认值"
              onChange={(e) => setModel(e.target.value)}
              spellCheck={false}
            />
          </label>
          <label>
            轮询间隔（秒）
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
          API Key <small>选填 · Bearer</small>
          <input
            type="password"
            autoComplete="new-password"
            value={key}
            disabled={clearKey}
            placeholder={keep ? '已配置，留空沿用原密钥' : clearKey ? '保存后清除密钥' : '无需鉴权时留空'}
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
            清除已保存的密钥
          </label>
        )}
        <div className="provider-note">
          <ShieldCheck />
          <small>
            {switching && saved.hasKey
              ? '已切换地址，原密钥不会随请求发送。保存后需为新地址单独配置。'
              : '密钥保存在本机服务端文件中，不随工程导出。远程连接请使用 HTTPS。'}
          </small>
        </div>
        {feedback ? (
          <p role="status" className={feedback.ok ? 'positive' : 'warning'}>
            {feedback.text}
          </p>
        ) : busy ? (
          <p>已有任务在运行，结束后可修改连接。</p>
        ) : (
          health?.error && <p className="warning">{health.error}</p>
        )}
        {confirm ? (
          <div className="reset-box">
            <p>清除面板中的配置，恢复启动时的环境变量和默认值？</p>
            <div className="row">
              <button type="button" className="minor" onClick={() => ask(false)}>
                取消
              </button>
              <button
                type="button"
                className="primary"
                disabled={!!busy}
                onClick={() => void perform('reset')}
              >
                确认恢复
              </button>
            </div>
          </div>
        ) : (
          <div className="modal-actions">
            <button
              type="button"
              className="restore-env"
              disabled={!!busy}
              onClick={() => ask(true)}
              title="恢复 .env 或默认配置"
            >
              <RotateCcw />
              恢复默认
            </button>
            <button
              type="button"
              className="minor"
              onClick={(e) => {
                if (e.currentTarget.form?.reportValidity()) void perform('test')
              }}
            >
              {working === 'test' ? <LoaderCircle className="spin" /> : <Cable />}测试连接
            </button>
            <button className="primary" disabled={!!busy}>
              {working === 'save' ? <LoaderCircle className="spin" /> : <Check />}保存设置
            </button>
          </div>
        )}
      </fieldset>
    </form>
  )
}
