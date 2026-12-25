import { useState } from 'react'
import { ChartColumn, RefreshCw } from 'lucide-react'
import { channelCosts } from '../shared/videoPricing.mjs'
import { providerFor } from '../shared/providers.mjs'
import { msr } from './ltx'
import { t, statusLabel } from './language'
import { api, type Run, type CreditReceipt } from './model'
import { team } from './team'
import { refreshXyqBalance, spaceLabel, xyqModelName } from './XyqCredits'
import './channel-costs.css'

export type Channels = ReturnType<typeof channelCosts>
function money(amount: number, currency: string) {
  return (
    (currency === 'USD' ? 'US$' : '¥') +
    Number(amount.toFixed(4)).toLocaleString(t('zh-CN', 'en-US'), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    })
  )
}
function creditText(amount: number) {
  return amount.toLocaleString() + t(' 积分', ' credits')
}

function line(row: Channels[number]) {
  if (row.protocol === 'xyq') {
    const details = []
    if (row.credits || row.jobs > row.pending) details.push(t('实扣 ', 'Charged ') + creditText(row.credits))
    if (row.preDeducted) details.push(t('预扣 ', 'Held ') + creditText(row.preDeducted))
    if (row.returned) details.push(t('退还 ', 'Returned ') + creditText(row.returned))
    if (row.pending) details.push(row.pending + t(' 笔待核对', ' pending'))
    return details.join(' · ')
  }
  if (row.quoted)
    return (
      t('预估 ', 'Est. ') +
      (row.usd ? money(row.usd, 'USD') : money(row.cny, 'CNY')) +
      (row.quoted < row.complete ? t('（部分）', ' (partial)') : '')
    )
  if (row.protocol === 'h3' || row.protocol === msr)
    return t('自部署 · 算力另计', 'Self-hosted · compute excluded')
  return t('暂无报价', 'No quote')
}

export function ChannelSummary({ runs = [], channels }: { runs?: Run[]; channels?: Channels }) {
  if (team.share) return null
  const rows = channels ?? channelCosts(runs)
  if (!rows.length) return null
  return (
    <details className="channel-costs">
      <summary>
        <ChartColumn size={16} aria-hidden />
        {t('视频渠道用量', 'Video usage')}
        <span>
          {rows.reduce((n, r) => n + r.jobs, 0)} {t('条任务', 'jobs')}
        </span>
      </summary>
      {rows.map((row) => (
        <div key={row.protocol + '/' + row.model + '/' + (row.teamId || '')} className="cost-line">
          <div>
            <strong>{providerFor(row.protocol)?.service || row.protocol.toUpperCase()}</strong>
            <span>
              {row.complete} / {row.jobs} {t('已生成', 'rendered')}
            </span>
          </div>
          {row.model && <small>{row.protocol === 'xyq' ? xyqModelName(row.model) : row.model}</small>}
          {row.teamId && <small>{spaceLabel(row)}</small>}
          <b>{line(row)}</b>
        </div>
      ))}
      <small>
        {t(
          '仅统计本站已受理的视频任务。金额按生成成功的镜头和提交时的单价估算。积分按小云雀任务明细分列，预扣与退还不计入实扣。',
          'Accepted video jobs only. Estimates use submission prices for successful renders. Holds and returns are separate from actual credit charges.',
        )}
      </small>
    </details>
  )
}

export function RunCost({ run, refresh }: { run: Run; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, report] = useState('')
  if (team.share || !run.endpoint) return null
  if (run.protocol !== 'xyq') {
    const quote = run.estimatedCost
    if (!quote || !(run.status === 'completed' || run.remoteComplete)) return null
    return (
      <small className="cost-estimate" title={t(quote.detail, quote.english)}>
        {t('参考费用 ', 'Estimated cost ')}
        {money(quote.amount, quote.currency)}
      </small>
    )
  }
  if (!run.videoId) return null
  const receipt = run.credits
  const sync = async () => {
    if (busy) return
    setBusy(true)
    report('')
    try {
      await api<CreditReceipt>('xyq/receipt', { id: run.id }, false, AbortSignal.timeout(25000))
      await refresh()
      void refreshXyqBalance()
    } catch (e) {
      report(
        e instanceof Error && 'status' in e
          ? statusLabel(e.message)
          : t('未能更新积分，请稍后重试。', 'Unable to update credits. Try again later.'),
      )
    } finally {
      setBusy(false)
    }
  }
  const complete = ['completed', 'failed', 'download_failed', 'paused'].includes(run.status)
  return (
    <section className="run-cost" aria-live="polite">
      <div>
        <strong>{spaceLabel(run)}</strong>
        {complete && (
          <button type="button" className="minor" disabled={busy} onClick={sync}>
            <RefreshCw className={busy ? 'spin' : ''} />
            {t('同步账单', 'Sync bill')}
          </button>
        )}
      </div>
      {receipt && (
        <>
          <div className="cost-amounts">
            {(receipt.settled || !!receipt.deducted) && (
              <b>{t('实扣 ', 'Charged ') + creditText(receipt.deducted)}</b>
            )}
            {!!receipt.preDeducted && <span>{t('预扣 ', 'Held ') + creditText(receipt.preDeducted)}</span>}
            {!!receipt.returned && <span>{t('退还 ', 'Returned ') + creditText(receipt.returned)}</span>}
          </div>
          <small>
            {t('同步于 ', 'Synced ')}
            {new Date(receipt.checkedAt).toLocaleString()}
          </small>
        </>
      )}
      {!receipt?.settled && (
        <small>
          {complete
            ? t('积分待核对，可稍后同步账单。', 'Credits pending. Sync again later.')
            : t('任务结束后自动核对积分。', 'Credits will be checked when this job ends.')}
        </small>
      )}
      {error && <small role="alert">{error}</small>}
    </section>
  )
}
