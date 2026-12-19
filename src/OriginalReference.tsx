import { useContext, useState } from 'react'
import { BookmarkPlus } from 'lucide-react'
import { Studio } from './Nodes'
import { changeLabels, shotUnit, t } from './language'
import { recordOriginals } from '../shared/takes.mjs'
import './original-reference.css'

// Without an id this action always fills the whole episode's missing references,
// regardless of search filters. Existing per-shot references are kept.
export function OriginalReference({ id, showOriginal }: { id?: string; showOriginal?: boolean }) {
  const { takes, graph, assets, runs, patchGraph } = useContext(Studio)
  const [confirm, ask] = useState(false)
  const take = id ? takes.get(id) : undefined
  const missing = id
    ? +(take?.originalStatus === 'unknown')
    : [...takes.values()].filter((take) => take.originalStatus === 'unknown').length
  if (!missing && (!take?.originalStatus || !showOriginal)) return null
  const count = id ? 1 : missing
  const changed = take?.originalChanges || []
  const canSave = !!missing || changed.length > 0
  const label = missing
    ? id
      ? t('V0 原片未设参照', 'V0 has no baseline')
      : t(
          '本集 ' + count + ' 个 V0 原片未设参照',
          count + ' original ' + shotUnit(count) + ' without a baseline',
        )
    : (take?.originalStatus === 'import'
        ? t('V0 · 自导入后', 'V0 since import')
        : t('V0 · 自上次确认后', 'V0 since review')) +
      (changed.length ? t('已改 · ', ' · Changed · ') + changeLabels(changed) : t('未改', ' · No changes'))
  function apply() {
    const next = recordOriginals(graph, assets, runs, 'confirmed', id)
    ask(false)
    if (next !== graph)
      patchGraph(
        next,
        t(
          '已记录 ' + count + ' 镜的 V0 输入参照，可撤销',
          'Saved a V0 baseline for ' + count + ' ' + shotUnit(count) + '. You can undo this.',
        ),
      )
  }
  return (
    <div
      className="original-reference"
      data-missing={!!missing}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && confirm) {
          e.preventDefault()
          e.stopPropagation()
          ask(false)
        }
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.stopPropagation()
          e.preventDefault()
        }
      }}
    >
      <span>{label}</span>
      {canSave && !confirm && (
        <button type="button" onClick={() => ask(true)}>
          <BookmarkPlus aria-hidden />
          {!id
            ? t('补齐参照', 'Set missing')
            : missing
              ? t('设为参照', 'Set baseline')
              : t('更新参照', 'Update baseline')}
        </button>
      )}
      {canSave && confirm && (
        <>
          <p role="status">
            {id
              ? t(
                  '将本镜当前的提示词、参考与参数设为 V0 的比较起点。',
                  'Use this shot’s current prompt, files and settings as the V0 baseline.',
                )
              : t(
                  '记录本集这 ' + count + ' 镜的当前输入，包括筛选外的镜头。已有参照不变。',
                  'Use current inputs for all ' +
                    count +
                    ' missing V0 baselines, including filtered-out shots. Existing baselines stay unchanged.',
                )}
            {t(
              '原片生成参数未知，确认不会生成视频或切换成片。',
              ' The original render settings are unknown. No rendering or take switching occurs.',
            )}
          </p>
          <button type="button" onClick={() => ask(false)}>
            {t('取消', 'Cancel')}
          </button>
          <button type="button" className="confirm-reference" onClick={apply}>
            {t('确认记录', 'Confirm baseline')}
          </button>
        </>
      )}
    </div>
  )
}
