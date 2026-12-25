import { useContext, useRef, useState } from 'react'
import { AlertTriangle, ArchiveRestore, RefreshCw, LoaderCircle } from 'lucide-react'
import { Studio } from './Nodes'
import { uploadBundle } from './model'
import { t } from './language'
import { diskBytes, diskWarning, useDiskSpace } from './DiskSpace'
import './storage-warnings.css'

export function StorageWarnings({ issues = [] }: { issues?: string[] }) {
  const { open } = useContext(Studio)
  const { disk } = useDiskSpace()
  const warn = disk && disk.level !== 'ok'
  if (!issues.length && !warn) return null
  return (
    <details className="storage-issues" data-level={disk?.level}>
      <summary>
        <AlertTriangle size={16} />
        {warn && t('服务器数据盘仅余 ', 'Low server disk space · ') + diskBytes(disk.availableBytes)}
        {disk?.level === 'critical' && t(' · 即将写满', ' · Nearly full')}
        {warn && issues.length > 0 && ' · '}
        {issues.length > 0 &&
          t(issues.length + ' 条工作区记录无法读取', 'Unreadable workspace records · ' + issues.length)}
      </summary>
      {warn && (
        <>
          <p>{diskWarning(disk.level)}</p>
          <p>
            <button type="button" className="minor" onClick={() => open({ type: 'storage' })}>
              {t('查看素材空间', 'Open media storage')}
            </button>
          </p>
        </>
      )}
      {issues.length > 0 && (
        <>
          <p>
            {t(
              '已跳过这些记录并保留原文件。请在本机工作区（默认 data）检查下列文件，先备份，再修复或从备份还原并重启服务。',
              'Original files were kept and skipped. Back up the workspace (default data), repair or restore these files, then restart the service.',
            )}
          </p>
          <ul>
            {issues.map((path) => (
              <li key={path}>
                <code>{path}</code>
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  )
}

export type MissingFile = { id: string; name: string; shots: string[] }
export function RepairFiles({ missing, recheck }: { missing: MissingFile[]; recheck: () => void }) {
  const { assets } = useContext(Studio)
  const input = useRef<HTMLInputElement>(null)
  const [working, wait] = useState(false)
  const [error, report] = useState('')
  const [count, progress] = useState('')
  const ids = new Set(missing.map((m) => m.id).filter((id) => /^[a-f0-9]{64}$/.test(id)))
  async function repair(file: File) {
    wait(true)
    report('')
    progress('')
    try {
      await uploadBundle(file, assets, (i, n) => progress(i + ' / ' + n), false, ids)
      recheck()
    } catch (e) {
      report(e instanceof Error ? e.message : t('无法补回文件', 'Repair failed.'))
    } finally {
      wait(false)
    }
  }
  return (
    <section className="repair-files">
      <strong role="alert">
        {t('缺失或损坏的文件 · ', 'Missing or damaged files · ')}
        {missing.length}
      </strong>
      <ul>
        {missing.map((f) => (
          <li key={f.id}>
            <b>{f.shots.join('、')}</b> · {f.name} <small>{f.name === f.id ? '' : f.id.slice(0, 10)}</small>
          </li>
        ))}
      </ul>
      <p>
        {t(
          '恢复已暂停，当前画布保持不变。选择包含这些文件的工程包，只补回匹配素材。补齐后仍需确认恢复。',
          'Restore paused. The current canvas is unchanged. Choose a project ZIP to recover matching files only, then confirm the restore.',
        )}
      </p>
      {ids.size < missing.length && (
        <p>
          {t(
            '示例素材需从原安装包补回 public/samples 目录。',
            'Replace missing samples in public/samples from the original installation.',
          )}
        </p>
      )}
      <input
        type="file"
        hidden
        ref={input}
        accept=".zip,application/zip"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void repair(file)
        }}
      />
      <div className="row">
        {ids.size > 0 && (
          <button className="minor" disabled={working} onClick={() => input.current?.click()}>
            {working ? <LoaderCircle className="spin" /> : <ArchiveRestore />}
            {working ? t('正在补回 ', 'Repairing ') + count : t('从工程包补回', 'Repair from ZIP')}
          </button>
        )}
        <button className="minor" disabled={working} onClick={recheck}>
          <RefreshCw />
          {t('重新核对', 'Check again')}
        </button>
      </div>
      {error && (
        <p className="studio-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
