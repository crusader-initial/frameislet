import { videoLimits } from '../shared/protocols.mjs'
import { modesFor, modeName } from '../shared/videoRoles.mjs'
import { t, language } from './language'
import type { Capabilities } from './model'

const numbers = [
  ['maxImages', t('图片上限', 'Images')],
  ['maxVideos', t('视频上限', 'Videos')],
  ['maxAudio', t('音频上限', 'Audio clips')],
  ['maxReferences', t('素材总数', 'Total references')],
  ['maxPrompt', t('提示词字数', 'Prompt length')],
  ['minSteps', t('最少步数', 'Min steps')],
  ['maxSteps', t('最多步数', 'Max steps')],
] as const

export function ProfileLimits({
  protocol,
  value,
  change,
}: {
  protocol: string
  value: Capabilities
  change: (next: Capabilities) => void
}) {
  const base = videoLimits(protocol)
  const choices = {
    modes: modesFor(protocol),
    durations: base.durations,
    ratios: base.ratios,
    resolutions: base.resolutions,
  }
  function patch(key: keyof Capabilities, next?: unknown) {
    const draft = { ...value }
    if (next === undefined) delete draft[key]
    else Object.assign(draft, { [key]: next })
    change(draft)
  }
  const custom = Object.keys(value).length > 0
  return (
    <details className="cap-editor">
      <summary>
        {t('模型能力', 'Model capabilities')} ·{' '}
        {custom ? t('已自定义', 'Custom') : t('跟随协议', 'Protocol defaults')}
      </summary>
      <p>
        {t(
          '只设置该服务实际支持的范围。留空沿用协议上限。服务如另有声明，将同时遵守两者的限制。',
          'Leave blank to use protocol limits. Service restrictions also apply.',
        )}
      </p>
      <div className="cap-numbers">
        {numbers
          .filter(([key]) => protocol !== 'ltx-msr' || !key.endsWith('Steps'))
          .map(([key, title]) => {
            const max = key === 'minSteps' ? base.maxSteps : base[key]
            return (
              <label key={key}>
                {title}
                <input
                  type="number"
                  step={1}
                  min={
                    key === 'minSteps'
                      ? base.minSteps
                      : ['maxImages', 'maxAudio', 'maxVideos'].includes(key)
                        ? 0
                        : 1
                  }
                  max={max}
                  disabled={max === 0}
                  value={value[key] ?? ''}
                  placeholder={base[key] === Number.MAX_SAFE_INTEGER ? '—' : String(base[key])}
                  onChange={(e) => patch(key, e.target.value === '' ? undefined : Number(e.target.value))}
                />
              </label>
            )
          })}
      </div>
      {(
        [
          ['modes', t('模式', 'Modes')],
          ['ratios', t('画幅', 'Aspect ratios')],
          ['durations', t('时长（秒）', 'Duration (s)')],
          ['resolutions', t('分辨率', 'Resolution')],
        ] as const
      ).map(([key, title]) => {
        const options = choices[key] as (string | number)[] | undefined
        if (!options?.length) return null
        const picked = (value[key] ?? options) as (string | number)[]
        return (
          <section key={key}>
            <b>{title}</b>
            <div>
              {options.map((option) => {
                const on = picked.includes(option)
                return (
                  <button
                    type="button"
                    key={option}
                    aria-pressed={on}
                    disabled={on && picked.length === 1}
                    onClick={() => {
                      const changed = options.filter((v) => (v === option ? !on : picked.includes(v)))
                      patch(key, changed.length === options.length ? undefined : changed)
                    }}
                  >
                    {key === 'modes' ? modeName(option, language === 'en') : option}
                  </button>
                )
              })}
            </div>
          </section>
        )
      })}
      <button type="button" className="minor" disabled={!custom} onClick={() => change({})}>
        {t('恢复协议默认值', 'Use protocol defaults')}
      </button>
    </details>
  )
}
