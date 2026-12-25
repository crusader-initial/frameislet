import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Coins, RefreshCw } from 'lucide-react'
import { api, type Connection } from './model'
import { team } from './team'
import { t, statusLabel } from './language'

type Reading = { balance: number; checkedAt: number }
type ActiveReading = Reading & { profileId: string; revision: string; teamId: string }
type Snapshot = { reading?: ActiveReading; busy: boolean; error?: string }
type Destination = Partial<Pick<Connection, 'id' | 'revision' | 'teamId' | 'teamName'>>
export type XyqSpace = { id: string; name: string }

export function xyqModelName(model: string) {
  const labels: Record<string, string> = {
    'seedance2.0_vision': 'Seedance 2.0',
    'seedance2.0_fast_vision': 'Seedance 2.0 Fast',
    'Seedance_2.0_mini': 'Seedance 2.0 Mini',
    'Seedance_2.0_mini_lite': 'Seedance 2.0 Mini Lite',
    'Seedance_2.5': 'Seedance 2.5',
  }
  return labels[model] || model
}

const noQuote = t(
  '暂无官方预报价，以小云雀实际扣分为准。',
  'No advance quote. Xiaoyunque determines the credits charged per job.',
)
const unavailable = t('暂时无法读取积分，请刷新重试。', 'Credits unavailable. Refresh to try again.')
const stale = t('当前模型已变更，请重新选择。', 'The model changed. Please select it again.')
const time = (at: number) => new Date(at).toLocaleTimeString(t('zh-CN', 'en-GB'), { hour12: false })
const points = (n: number) => n.toLocaleString(t('zh-CN', 'en-GB'), { maximumFractionDigits: 6 })
const problem = (e: unknown, fallback: string) =>
  e instanceof Error && 'status' in e ? statusLabel(e.message) : fallback

export function spaceLabel({ teamId, teamName }: Destination) {
  if (teamId === '0') return t('个人空间', 'Personal space')
  if (!teamId) return t('未确认扣费空间', 'Billing space unconfirmed')
  return (teamName || t('团队空间', 'Team space')) + ' · ' + teamId
}

// This is a reminder threshold, not a prediction of the next job's price.
function warning(n: number) {
  if (n <= 0)
    return t(
      '积分已用完，请充值后刷新余额，或切换模型。',
      'No credits left. Top up and refresh or switch models.',
    )
  if (n < 100)
    return t(
      '余额低于 100 积分，批量提交前请核对。',
      'Less than 100 credits left. Check before submitting a batch.',
    )
  return ''
}

// Cards share probes only for the very same connection and billing space.
const stores = new Map<string, ReturnType<typeof makeStore>>()
const cacheKey = (c: Destination) => [c.id, c.revision, c.teamId].join(':')
function makeStore(connection: Connection) {
  const subscribers = new Set<() => void>()
  let snapshot: Snapshot = { busy: false }
  let timer: number
  let current: AbortController | undefined
  function publish(next: Snapshot) {
    snapshot = next
    subscribers.forEach((fn) => fn())
  }
  async function refresh() {
    if (!subscribers.size || document.hidden || team.share || current) return
    const request = new AbortController()
    current = request
    publish({ ...snapshot, busy: true, error: undefined })
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20000)])
      const reading = await api<ActiveReading>(
        'xyq/balance?profileId=' + encodeURIComponent(connection.id),
        undefined,
        false,
        signal,
      )
      if (request === current)
        publish(matches(connection, reading) ? { busy: false, reading } : { busy: false, error: stale })
    } catch (e) {
      if (request === current) publish({ busy: false, error: problem(e, unavailable) })
    } finally {
      if (request === current) current = undefined
    }
  }
  return {
    refresh,
    read: () => snapshot,
    subscribe(fn: () => void) {
      subscribers.add(fn)
      if (subscribers.size === 1) {
        stores.set(cacheKey(connection), this)
        timer = window.setInterval(refresh, 60000)
        document.addEventListener('visibilitychange', refresh)
        void refresh()
      }
      return () => {
        subscribers.delete(fn)
        if (!subscribers.size) {
          clearInterval(timer)
          document.removeEventListener('visibilitychange', refresh)
          current?.abort()
          current = undefined
          stores.delete(cacheKey(connection))
          snapshot = { busy: false }
        }
      }
    },
  }
}
export async function refreshXyqBalance() {
  await Promise.all([...stores.values()].map((s) => s.refresh()))
}
function matches(target: Destination, value?: ActiveReading) {
  return (
    value &&
    value.profileId === target.id &&
    value.teamId === target.teamId &&
    value.revision === target.revision
  )
}

function useCredits(connection: Connection) {
  const key = cacheKey(connection)
  const store = useMemo(() => {
    let s = stores.get(key)
    if (!s) {
      s = makeStore(connection)
      stores.set(key, s)
    }
    return s
  }, [key])
  const subscribe = useMemo(() => store.subscribe.bind(store), [store])
  return useSyncExternalStore(subscribe, store.read)
}

export function creditNotice(target: Destination) {
  const reading = stores.get(cacheKey(target))?.read().reading
  const live = reading && matches(target, reading) && Math.abs(Date.now() - reading.checkedAt) <= 90000
  const remaining = live
    ? t(`可用 ${points(reading.balance)} 积分`, `${points(reading.balance)} credits available`) +
      ' · ' +
      time(reading.checkedAt) +
      '\n' +
      warning(reading.balance)
    : t('余额待核对，提交时将再次检查。', 'Balance unconfirmed. It will be checked on submission.')
  return (
    t('扣费空间 · ', 'Billing space · ') +
    spaceLabel(target) +
    '\n' +
    remaining.trim() +
    '\n' +
    noQuote +
    '\n'
  )
}

export function XyqBadge({ connection }: { connection: Connection }) {
  const { reading, error } = useCredits(connection)
  if (!reading) return error ? t('积分待查', 'Check credits') : t('小云雀积分', 'Credits')
  return (
    <span
      data-low={reading.balance < 100 || undefined}
      title={warning(reading.balance) || spaceLabel(connection)}
    >
      {reading.balance < 100 && '⚠ '}
      {points(reading.balance)} {t('积分', 'credits')}
    </span>
  )
}

function BalanceCard({
  target,
  reading,
  busy,
  error,
  refresh,
  draft,
}: {
  target: Destination
  reading?: Reading
  busy: boolean
  error?: string
  refresh: () => void
  draft?: boolean
}) {
  const alert = reading && warning(reading.balance)
  return (
    <section className="xyq-balance" aria-busy={busy} aria-live="polite">
      <header>
        <Coins size={16} />
        <strong>
          {reading
            ? t(`可用 ${points(reading.balance)} 积分`, `${points(reading.balance)} credits available`)
            : busy
              ? t('正在查询积分…', 'Checking credits…')
              : t('小云雀积分', 'Xiaoyunque credits')}
        </strong>
        <button
          type="button"
          className="minor"
          disabled={busy}
          onClick={refresh}
          aria-label={t('刷新积分余额', 'Refresh credits')}
        >
          <RefreshCw size={14} className={busy ? 'spin' : ''} />
          {t('刷新', 'Refresh')}
        </button>
      </header>
      <small>
        {spaceLabel(target)}
        {reading && ' · ' + time(reading.checkedAt)}
        {!draft && t(' · 每分钟刷新', ' · Updates every minute')}
      </small>
      {(alert || error) && <small role="alert">{alert || error}</small>}
      <small>{noQuote}</small>
    </section>
  )
}

function ActiveBalance({ connection }: { connection: Connection }) {
  return (
    <BalanceCard
      target={connection}
      {...useCredits(connection)}
      refresh={() => stores.get(cacheKey(connection))?.refresh()}
    />
  )
}
export function XyqBalance({ connection }: { connection?: Connection }) {
  if (connection?.protocol !== 'xyq' || team.share) return null
  return <ActiveBalance connection={connection} />
}

// Admin drafts are queried only after an explicit space lookup or selection.
// Switching keys, profiles or spaces discards all in-flight draft results.
export function XyqSpacePicker({
  profileId,
  revision,
  accessKey,
  keep,
  space,
  select,
}: {
  profileId: string
  revision: string
  accessKey: string
  keep: boolean
  space?: XyqSpace
  select: (next?: XyqSpace) => void
}) {
  const [spaces, list] = useState<XyqSpace[]>()
  const [finding, find] = useState(false)
  const [error, report] = useState('')
  const [reading, show] = useState<Reading>()
  const [busy, check] = useState(false)
  const [issue, warn] = useState('')
  const [retry, retryBalance] = useState(0)
  const query = useRef<AbortController | null>(null)
  const credentials = { profileId, revision, ...(accessKey && { key: accessKey }) }
  useEffect(() => {
    list(undefined)
    report('')
    find(false)
    return () => query.current?.abort()
  }, [profileId, revision, accessKey])

  async function load() {
    if (finding) return
    find(true)
    report('')
    const request = new AbortController()
    query.current = request
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20000)])
      const result = await api<{ spaces: XyqSpace[] }>('xyq/spaces', credentials, false, signal)
      if (request.signal.aborted) return
      list(result.spaces)
      if (space && !result.spaces.some((entry) => entry.id === space.id)) select(undefined)
      if (!result.spaces.length)
        report(t('未找到可用空间，请检查密钥授权。', 'No spaces available. Check key permissions.'))
    } catch (e) {
      if (!request.signal.aborted)
        report(problem(e, t('无法读取空间，请重试。', 'Cannot load spaces. Try again.')))
    } finally {
      if (!request.signal.aborted) find(false)
    }
  }

  useEffect(() => {
    show(undefined)
    warn('')
    if (!space || (!accessKey && !keep)) return
    check(true)
    const request = new AbortController()
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20000)])
    api<Reading>('xyq/balance', { ...credentials, teamId: space.id }, false, signal)
      .then((value) => {
        if (!request.signal.aborted) show(value)
      })
      .catch((e) => {
        if (!request.signal.aborted) warn(problem(e, unavailable))
      })
      .finally(() => {
        if (!request.signal.aborted) check(false)
      })
    return () => request.abort()
  }, [profileId, revision, accessKey, keep, space?.id, retry])

  const options = spaces || (space ? [space] : [])
  return (
    <div className="xyq-setup">
      <div className="xyq-picker">
        <label>
          {t('小云雀扣费空间', 'Xiaoyunque billing space')}
          <select
            value={space?.id || ''}
            required
            disabled={finding}
            onChange={(e) => {
              show(undefined)
              warn('')
              select(options.find((entry) => entry.id === e.target.value))
            }}
          >
            <option disabled value="">
              {spaces?.length
                ? t('请选择扣费空间', 'Select a space')
                : t('请先读取空间', 'Load spaces first')}
            </option>
            {options.map(({ id, name }) => (
              <option key={id} value={id}>
                {spaceLabel({ teamId: id, teamName: name })}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="minor" onClick={load} disabled={finding || (!keep && !accessKey)}>
          <RefreshCw size={14} className={finding ? 'spin' : ''} />
          {finding ? t('读取中', 'Loading') : t('读取空间', 'Load spaces')}
        </button>
      </div>
      {error && <small role="alert">{error}</small>}
      {!space && (
        <small>
          {t(
            '先填写密钥，再读取空间。选择后可查看可用积分。',
            'Enter your key, load spaces and choose one to check its balance.',
          )}
        </small>
      )}
      {space && (
        <BalanceCard
          draft
          target={{ teamId: space.id, teamName: space.name }}
          reading={reading}
          busy={busy}
          error={issue}
          refresh={() => retryBalance((n) => n + 1)}
        />
      )}
    </div>
  )
}
