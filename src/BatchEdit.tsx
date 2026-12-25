import { t, shotUnit, statusLabel } from './language'
import { useState, useContext } from 'react'
import { providerFor, resolutionsFor, usesVideoField } from '../shared/providers.mjs'
import { changeBatch } from '../shared/batch-edit.mjs'
import { Studio } from './Nodes'
import { msr, msrQuality } from './ltx'
import type { Graph } from './model'
import { SlidersHorizontal } from 'lucide-react'
export function BatchEdit({
  ids,
  graph,
  apply,
}: {
  ids: string[]
  graph: Graph
  apply: (next: Graph, msg: string) => void
}) {
  const { shotRoute } = useContext(Studio)
  const { limits, protocol, videoModel } = shotRoute(ids[0])
  const provider = providerFor(protocol)
  const canSetSteps = usesVideoField(protocol, 'steps')
  const canSetRatio = usesVideoField(protocol, 'ratio')
  const canSetSeed = usesVideoField(protocol, 'seed')
  const resolutions = limits.resolutions ?? resolutionsFor(protocol, videoModel)
  const [steps, setSteps] = useState(''),
    [ratio, setRatio] = useState(''),
    [resolution, setResolution] = useState(''),
    [mode, setMode] = useState('keep'),
    [seed, setSeed] = useState('3100')
  const [error, report] = useState('')
  if (!canSetSteps && !canSetRatio && !canSetSeed && !resolutions.length) return null
  const fields = {
    protocol,
    model: videoModel,
    steps: canSetSteps ? steps : '',
    ratio: canSetRatio && limits.ratios.includes(ratio) ? ratio : '',
    resolution: resolutions.includes(resolution) ? resolution : '',
    mode: canSetSeed ? mode : 'keep',
    seed,
  }
  return (
    <details className="batch-edit" onToggle={() => report('')}>
      <summary>
        <SlidersHorizontal />
        {t('批量改参数', 'Batch settings')}
        <span>{t('已选 ' + ids.length + ' 镜', ids.length + ' selected')}</span>
      </summary>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          try {
            const result = changeBatch(graph, ids, fields)
            if (!result.changes)
              return report(t('所选镜头的参数没有变化', 'Selected shots already have these settings.'))
            apply(
              result.graph,
              t(
                '已更新 ' + result.changes + ' 镜参数，尚未提交生成',
                'Updated ' + result.changes + ' ' + shotUnit(result.changes) + '. No renders submitted.',
              ),
            )
            e.currentTarget.closest('details')!.open = false
            setSteps('')
            setMode('keep')
            setRatio('')
            setResolution('')
          } catch (e) {
            report((e as Error).message)
          }
        }}
      >
        {canSetSteps && (
          <label>
            {t('步数', 'Steps')}
            <input
              aria-label={t('批量步数', 'Batch steps')}
              type="number"
              min={limits.minSteps}
              max={limits.maxSteps}
              placeholder={t('保持', 'Keep')}
              value={steps}
              onChange={(e) => setSteps(e.target.value)}
            />
          </label>
        )}
        {canSetRatio && (
          <label>
            {t('画幅', 'Ratio')}
            <select
              aria-label={t('批量画幅', 'Batch ratio')}
              value={fields.ratio}
              onChange={(e) => setRatio(e.target.value)}
            >
              <option value="">{t('保持', 'Keep')}</option>
              {limits.ratios.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
        )}
        {resolutions.length > 0 && (
          <label>
            {t('分辨率', 'Resolution')}
            <select
              aria-label={t('批量分辨率', 'Batch resolution')}
              value={fields.resolution}
              onChange={(e) => setResolution(e.target.value)}
            >
              <option value="">{t('保持', 'Keep')}</option>
              {resolutions.map((r) => (
                <option key={r} value={r}>
                  {protocol === msr ? msrQuality(r) : r}
                </option>
              ))}
            </select>
          </label>
        )}
        {canSetSeed && (
          <label>
            {t('种子', 'Seed')}
            <select
              aria-label={t('种子策略', 'Seed mode')}
              value={mode}
              onChange={(e) => setMode(e.target.value)}
            >
              <option value="keep">{t('保持', 'Keep')}</option>
              <option value="same">{t('统一', 'Same')}</option>
              <option value="increment">{t('逐镜递增', 'Increment')}</option>
              <option value="random">{t('逐镜随机', 'Random')}</option>
            </select>
          </label>
        )}
        {canSetSeed && ['same', 'increment'].includes(mode) && (
          <label>
            {mode === 'same' ? t('数值', 'Value') : t('起点', 'Start')}
            <input
              aria-label={t('种子数值', 'Seed value')}
              type="number"
              required
              min="0"
              max={provider ? 2147483647 - (mode === 'increment' ? ids.length - 1 : 0) : undefined}
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
            />
          </label>
        )}
        <small>
          {t(
            '按列表顺序写入所选镜头，可整批撤销。现有成片不变。',
            'Apply in list order. Undo in one step. Existing clips stay intact.',
          )}
        </small>
        {error && (
          <span role="alert" className="q-warning">
            {statusLabel(error)}
          </span>
        )}
        <button
          className="minor"
          disabled={
            !ids.length || (!fields.steps && !fields.ratio && !fields.resolution && fields.mode === 'keep')
          }
        >
          {t('应用到 ' + ids.length + ' 镜', 'Apply to ' + ids.length + ' ' + shotUnit(ids.length))}
        </button>
      </form>
    </details>
  )
}
