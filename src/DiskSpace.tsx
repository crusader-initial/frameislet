import { useSyncExternalStore } from 'react'
import { AlertTriangle, HardDrive, RefreshCw } from 'lucide-react'
import { t } from './language'
import { api } from './model'
import { team } from './team'
import './disk-space.css'

type Disk = {
  totalBytes: number
  usedBytes: number
  availableBytes: number
  level: 'ok' | 'low' | 'critical'
}
type Snapshot = { disk?: Disk; busy: boolean; updated?: number }

// The canvas warning and both dialogs share one request and one polling timer.
let snapshot: Snapshot = { busy: false }
const subscribers = new Set<() => void>()
let timer: number
function publish(value: Snapshot) {
  snapshot = value
  subscribers.forEach((notify) => notify())
}
async function refresh() {
  if (snapshot.busy || document.hidden || team.share || (team.mode === 'team' && !team.user)) return
  publish({ ...snapshot, busy: true })
  try {
    const disk = await api<Disk>('storage/disk', undefined, false, AbortSignal.timeout(8000))
    publish({ disk, busy: false, updated: Date.now() })
  } catch {
    publish({ busy: false })
  }
}
function subscribe(notify: () => void) {
  subscribers.add(notify)
  if (subscribers.size === 1) {
    if (Date.now() - (snapshot.updated ?? 0) > 5000) void refresh()
    timer = window.setInterval(refresh, 60000)
    document.addEventListener('visibilitychange', refresh)
  }
  return () => {
    subscribers.delete(notify)
    if (!subscribers.size) {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }
}
export const useDiskSpace = () => useSyncExternalStore(subscribe, () => snapshot)

export function diskBytes(value: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    i++
    value /= 1024
  }
  return Number(value.toFixed(2)) + ' ' + units[i]
}

export function diskWarning(level: Disk['level']) {
  return level === 'critical'
    ? t(
        '数据盘即将写满，保存可能失败。请暂停上传和生成，尽快释放空间或扩容。',
        'Disk nearly full. Saves may fail. Pause uploads and generation until more space is available.',
      )
    : t(
        '数据盘空间偏低。批量生成或导出前，请先确认有足够空间。',
        'Low disk space. Check capacity before starting a batch or export.',
      )
}

export function DiskSpace() {
  const { disk, busy, updated } = useDiskSpace()
  const title = t('服务器数据盘', 'Server data disk')
  const reserved = disk ? disk.totalBytes - disk.usedBytes - disk.availableBytes : 0
  return (
    <section className="server-disk" data-level={disk?.level} aria-label={title} aria-busy={busy}>
      <div className="server-disk-line">
        <strong>
          <HardDrive size={17} /> {title}
        </strong>
        <button
          className="minor"
          type="button"
          disabled={busy}
          onClick={refresh}
          aria-label={t('刷新服务器磁盘空间', 'Refresh server disk space')}
        >
          <RefreshCw className={busy ? 'spin' : ''} />
          {busy ? t('刷新中', 'Refreshing') : t('刷新', 'Refresh')}
        </button>
      </div>
      {disk ? (
        <>
          <div className="server-disk-line">
            <b>
              {diskBytes(disk.availableBytes)} {t('可用', 'available')}
            </b>
            <span>
              {t('已用 ', 'Used ')}
              {diskBytes(disk.usedBytes)} / {diskBytes(disk.totalBytes)}
              {' · '}
              {Number(((disk.usedBytes / disk.totalBytes) * 100).toFixed(1))}%
            </span>
          </div>
          <progress
            aria-label={t('数据盘使用率', 'Disk utilization')}
            max={disk.totalBytes}
            value={disk.usedBytes}
          />
          <div className="server-disk-details">
            <span>
              {t('数据目录所在分区，含其他应用。', 'Includes all applications on the data volume.')}
              {reserved > 0 && t(' 系统预留 ', ' Reserved ') + diskBytes(reserved) + t('。', '.')}
              {team.mode === 'team' &&
                t(' 个人素材配额单独计算。', ' Personal media quotas apply separately.')}
            </span>
            {updated && (
              <span>
                {t('每分钟刷新 · 更新于 ', 'Refreshes every minute · Updated ')}
                {new Date(updated).toLocaleTimeString(t('zh-CN', 'en-GB'), { hour12: false })}
              </span>
            )}
          </div>
          {disk.level !== 'ok' && (
            <div className="server-disk-warning" role="status">
              <AlertTriangle size={16} /> {diskWarning(disk.level)}
            </div>
          )}
        </>
      ) : (
        <div role="status">
          {busy
            ? t('正在读取磁盘空间…', 'Checking disk space…')
            : t('暂时无法读取磁盘空间，请刷新重试。', 'Disk space unavailable. Refresh to try again.')}
        </div>
      )}
    </section>
  )
}
