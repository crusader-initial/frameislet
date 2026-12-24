import { useState } from 'react'
import { CloudAlert, ChevronDown } from 'lucide-react'
import { t, statusLabel } from './language'
import './save-warning.css'
export function SaveWarning({
  failure,
  retry,
  backup,
  copy,
}: {
  failure: { detail: string; conflict: boolean }
  retry: () => void
  backup: () => void
  copy?: () => void
}) {
  const [small, collapse] = useState(false)
  return (
    <aside
      className="save-warning"
      data-compact={small || undefined}
      aria-label={t('保存失败', 'Save failed')}
    >
      <button className="save-state" aria-expanded={!small} onClick={() => collapse(!small)}>
        <CloudAlert size={17} />
        <strong role="alert">
          {failure.conflict && !copy
            ? t(
                '共享画布已有更新，请先导出本页备份再刷新。',
                'The shared canvas changed. Export a backup before reloading.',
              )
            : failure.conflict
              ? t('未保存 · 另一窗口已更新画布', 'Not saved · Another tab has newer edits')
              : t('保存失败 · 请勿刷新', 'Save failed · Keep this tab open')}
        </strong>
        <ChevronDown size={15} />
      </button>
      {!small && (
        <>
          <p>
            {failure.conflict
              ? t(
                  '本页的编辑还在。另存副本可保留本页和已完成的版本，原画布和运行中的任务不变。',
                  'Save this tab and its completed takes separately. The current project and running jobs stay untouched.',
                )
              : statusLabel(failure.detail)}
          </p>
          <div>
            {failure.conflict && copy ? (
              <button className="primary" onClick={copy}>
                {t('另存副本', 'Save a copy')}
              </button>
            ) : (
              <button className="primary" onClick={retry}>
                {t('重试保存', 'Retry save')}
              </button>
            )}
            <button className="minor" onClick={backup}>
              {t('导出备份', 'Export backup')}
            </button>
          </div>
        </>
      )}
    </aside>
  )
}
