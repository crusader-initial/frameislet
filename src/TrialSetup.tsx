import { videoCost } from '../shared/videoPricing.mjs'
import { costText } from './VideoChoice'
import { XyqBalance } from './XyqCredits'
import { audioSeconds, providerFor } from '../shared/providers.mjs'
import { useContext, useState } from 'react'
import { Dices, Plus, X, ArrowRight } from 'lucide-react'
import { trialPlan, trialEstimate, trialLimits } from '../shared/trials.mjs'
import { uid } from '../shared/graph.mjs'
import { unresolvedRun } from '../shared/generation.mjs'
import { sameModel, inputChanges } from '../shared/takes.mjs'
import { Studio } from './Nodes'
import { externalVideo } from './VideoChoice'
import { t, statusLabel } from './language'
import type { BatchRequest, Connection, Health, Input, Variants } from './model'
import './trial-setup.css'

type Props = {
  id: string
  input: Input
  health?: Health
  config?: { base: string; model: string; connection: Connection }
  preview?: BatchRequest
  review: (next?: BatchRequest) => void
  submit: () => void
  working: boolean
}

function randomSeeds(count: number, used: Set<number>) {
  const seeds: string[] = []
  for (let i = 0; i < count; i++) {
    let n = Math.floor(Math.random() * 2147483647)
    while (used.has(n)) n = (n + 1) % 2147483647
    seeds.push(String(n))
    used.add(n)
  }
  return seeds
}
function duration(seconds: number) {
  if (seconds < 60) return seconds + t(' 秒', ' s')
  const mins = Math.ceil(seconds / 60)
  return mins < 60
    ? mins + t(' 分', ' min')
    : Math.floor(mins / 60) + t(' 小时 ', ' h ') + (mins % 60) + t(' 分', ' min')
}
function Budget({ input, variants, config }: Pick<Props, 'input' | 'config'> & { variants: Variants }) {
  const { runs, assets } = useContext(Studio)
  const prompts = variants.prompts?.length || 1
  const images = variants.images?.length || 1
  const profile = providerFor(config?.connection.protocol)
  const count = prompts * images * variants.seeds.length
  const length = audioSeconds(config?.connection.protocol, input, assets) ?? input.duration
  const estimate = trialEstimate(
    runs,
    config?.connection,
    { ...input, duration: length },
    count,
    variants.parallel,
  )
  const wait = estimate.waitSeconds,
    serial = estimate.serialSeconds
  return (
    <div className="trial-budget" aria-live="polite">
      <strong>
        {prompts}
        {t(' 组提示词 × ', prompts === 1 ? ' prompt × ' : ' prompts × ')}
        {images}
        {t(' 套参考', images === 1 ? ' reference set' : ' reference sets')}
        {profile?.seed !== false && (
          <>
            {' '}
            × {variants.seeds.length}
            {t(' 个种子', variants.seeds.length === 1 ? ' seed' : ' seeds')}
          </>
        )}
      </strong>
      <b>
        {count}
        {t(' 条任务 · 合计 ', count === 1 ? ' job · ' : ' jobs · ')}
        {Number((count * length).toFixed(2))}
        {t(' 秒视频', ' s of video')}
      </b>
      {config?.connection.protocol === 'xyq' ? (
        <XyqBalance connection={config.connection} />
      ) : (
        profile?.referenceVideos && <b>{costText(videoCost(config?.connection, input, assets, count))}</b>
      )}
      <div>
        <span>
          {t(estimate.inferenceSeconds ? '累计推理约 ' : '累计推理耗时 ', 'Est. total inference ')}
          {estimate.inferenceSeconds
            ? duration(estimate.inferenceSeconds)
            : t('样本不足', 'insufficient data')}
        </span>
        <span>
          {t('预计等候 ', 'Est. wait ')}
          {wait && serial
            ? wait === serial
              ? duration(wait)
              : duration(wait) + ' – ' + duration(serial)
            : t('样本不足', 'insufficient data')}
        </span>
      </div>
      <small>
        {profile
          ? t('同模型的相似任务。近 ', 'Similar jobs from the same model. ')
          : t(
              '同模型、画幅、时长、步数与参考数量。近 ',
              'Matching model, aspect, duration, steps and reference count. ',
            )}
        {estimate.samples}
        {t(' 条成功记录，其中 ', ' recent completions, ')}
        {estimate.observed}
        {t(' 条有推理计时。各需 3 条才能估算。', ' timed. Each estimate needs 3 samples.')}
      </small>
      {!!wait && (
        <small>
          {t(
            '按历史中位耗时估算。推理按轮询到的运行阶段计时，等候含上传、排队和下载。实际并发由服务决定。',
            'Based on median times. Inference is observed by polling. Wait includes upload, queue and download. The server controls actual concurrency.',
          )}
        </small>
      )}
    </div>
  )
}

export function TrialSetup({ id, input, config, health, preview, review, submit, working }: Props) {
  const { assets, runs, takes, busy, open, chooseShot, videoRevision, shotRoute } = useContext(Studio)
  const chooseVideo = () => chooseShot(id)
  const profile = providerFor(config?.connection.protocol)
  const hasSeed = profile?.seed !== false
  const [drafts, edit] = useState<string[]>([])
  const [slot, pick] = useState('')
  const [alternates, change] = useState<string[]>([])
  const [parallel, limit] = useState(1)
  const used = () => new Set([input.seed, ...runs.filter((r) => r.nodeId === id).map((r) => r.input.seed)])
  const [seeds, setSeeds] = useState(() => randomSeeds(3, used()))
  const [confirmed, confirm] = useState(false)
  const numbers = hasSeed ? seeds.map(Number) : [input.seed]
  const photos = assets.filter((a) => a.kind === 'image')
  const byId = new Map(photos.map((a) => [a.id, a]))
  const refs = input.files.filter((f) => byId.has(f.id))
  const target = refs.find((f) => f.label === slot) || refs[0]
  const selected = target ? [target.id, ...alternates] : []
  const alternatives = photos.filter((a) => !selected.includes(a.id))
  const total = (drafts.length + 1) * (selected.length || 1) * numbers.length
  const variants: Variants = preview?.variants || {
    parallel: Math.min(total, parallel),
    seeds: numbers,
    prompts: [input.prompt, ...drafts.map((p) => p.trim())],
    ...(target ? { imageLabel: target.label, images: selected } : {}),
  }
  const { trials, error } = trialPlan(
    input,
    variants,
    assets,
    config?.connection.protocol,
    shotRoute(id).limits,
  )
  const issue =
    !hasSeed && total < 2
      ? t(
          '该模型不支持种子对比，请添加另一组提示词或参考图。',
          'This model ignores seeds. Add another prompt or reference image.',
        )
      : hasSeed && !seeds.every((s) => /^\d+$/.test(s))
        ? t('种子需为非负安全整数', 'Enter a nonnegative integer for each seed.')
        : statusLabel(error)
  const history = takes.get(id)?.versions
  const repeated = trials.filter((c) =>
    history?.some(
      (v) =>
        v.run &&
        sameModel(v.run, config?.connection) &&
        !inputChanges(v.run.input, c.input, config?.connection.protocol).length,
    ),
  )
  const repeatedIds = new Set(repeated.map((c) => c.cell?.index))
  const unresolved = unresolvedRun(runs, id)
  const ready =
    config &&
    config.connection.revision === videoRevision &&
    health?.ok &&
    !health.changed &&
    config.base === health.endpoint &&
    config.connection.revision === health.connection?.revision
  const caution = trials.length > 6 || !!repeated.length
  function resize(n: number) {
    setSeeds([
      ...seeds.slice(0, n),
      ...randomSeeds(Math.max(0, n - seeds.length), new Set([...used(), ...numbers])),
    ])
  }
  function preflight() {
    if (!config || !trials.length || issue) return
    confirm(false)
    review({
      id: uid(),
      endpoint: config.base,
      model: config.model,
      connection: config.connection,
      items: [{ nodeId: id, expected: input, connection: config.connection }],
      variants,
    })
  }
  return (
    <>
      {!preview && (
        <div className="studio-line">
          <strong>
            {config?.connection.name} · {config?.model || t('默认模型', 'Default model')}
          </strong>
          <button className="minor" onClick={chooseVideo} disabled={working}>
            {t('切换视频模型', 'Switch video model')}
          </button>
        </div>
      )}
      {externalVideo(config?.connection) && (
        <small className="q-warning">
          {ready && health?.configuredOnly && t('仅检查了配置 · ', 'Configuration checked only · ')}
          {t('外部模型，可能按任务计费', 'External provider. Each job may incur charges.')}
        </small>
      )}
      {!preview ? (
        <>
          <div className="trial-axis">
            <div className="studio-line">
              <strong>
                {t('提示词对照', 'Prompt variations')} · {1 + drafts.length}/{trialLimits.prompts}
              </strong>
              <button
                className="minor"
                disabled={drafts.length + 1 >= trialLimits.prompts}
                onClick={() => edit([...drafts, input.prompt])}
              >
                <Plus />
                {t('复制原提示词', 'Copy original prompt')}
              </button>
            </div>
            <small>
              {t(
                'P1 为当前镜头的完整提示词，含已连接文本。可复制后修改，原镜头保持不变。',
                'P1 includes linked text. Edit a copy to test a variation without changing the shot.',
              )}
            </small>
            {drafts.map((p, i) => (
              <div className="trial-prompt" key={i}>
                <label>
                  P{i + 2}
                  <textarea
                    aria-label={t('试片提示词 ', 'Trial prompt ') + (i + 2)}
                    value={p}
                    rows={3}
                    maxLength={20000}
                    onChange={(e) => edit(drafts.map((v, j) => (i === j ? e.target.value : v)))}
                  />
                </label>
                <button
                  className="minor"
                  aria-label={t('移除提示词 ', 'Remove prompt ') + (i + 2)}
                  onClick={() => edit(drafts.filter((_, j) => i !== j))}
                >
                  <X />
                </button>
              </div>
            ))}
          </div>
          {!!target && (
            <div className="trial-axis">
              <div className="studio-line">
                <strong>
                  {t('参考图对照', 'Image variations')} · {selected.length}/{trialLimits.images}
                </strong>
                <select
                  aria-label={t('替换槽位', 'Reference slot')}
                  value={target.label}
                  onChange={(e) => {
                    pick(e.target.value)
                    change([])
                  }}
                >
                  {refs.map((f) => (
                    <option key={f.label} value={f.label}>
                      {f.label} · {f.title}
                    </option>
                  ))}
                </select>
              </div>
              <small>
                {t(
                  '只替换所选位置。I1 始终保留原图，其他素材不变。',
                  'Only this reference changes. I1 keeps the original image. All other media stay fixed.',
                )}
              </small>
              <div className="trial-images">
                {selected.map((assetId, i) => {
                  const a = byId.get(assetId)
                  return (
                    <div key={i} title={a?.title}>
                      <img alt={a?.title} src={a?.url} loading="lazy" />
                      <span>
                        I{i + 1} · {a?.title || a?.name || t('缺少素材', 'Missing')}
                      </span>
                      {i > 0 && (
                        <button
                          aria-label={t('移除图片 ', 'Remove image ') + (i + 1)}
                          onClick={() => change(alternates.filter((v) => v !== assetId))}
                        >
                          <X />
                        </button>
                      )}
                    </div>
                  )
                })}
                {selected.length < trialLimits.images && (
                  <select
                    aria-label={t('加入对照图片', 'Add comparison image')}
                    value=""
                    disabled={!alternatives.length}
                    onChange={(e) => change([...alternates, e.target.value])}
                  >
                    <option value="" disabled>
                      {alternatives.length
                        ? t('＋ 从素材库选择', '＋ Choose from library')
                        : t('暂无其他图片', 'No other images')}
                    </option>
                    {alternatives.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title || a.name}
                        {a.name !== a.title ? ' · ' + a.name : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          )}
          <div className="variant-settings">
            {hasSeed && (
              <label>
                {t('种子数量', 'Seed count')}
                <select
                  aria-label={t('种子数量', 'Seed count')}
                  value={seeds.length}
                  onChange={(e) => resize(Number(e.target.value))}
                >
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {t('同时提交', 'Concurrency')}
              <select
                aria-label={t('同时提交', 'Concurrency')}
                value={variants.parallel}
                onChange={(e) => limit(Number(e.target.value))}
              >
                {[1, 2, 3].slice(0, total).map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? t('1 条 · 串行', '1 · Sequential') : n + t(' 条 · 并发', ' · Parallel')}
                  </option>
                ))}
              </select>
            </label>
            {hasSeed && (
              <button
                className="minor"
                onClick={() => setSeeds(randomSeeds(seeds.length, new Set([...used(), ...numbers])))}
              >
                <Dices />
                {t('随机换一组', 'Randomize seeds')}
              </button>
            )}
          </div>
          {hasSeed && (
            <div className="seed-grid">
              {seeds.map((s, i) => (
                <label key={i}>
                  {t('种子 ', 'Seed ')}
                  {i + 1}
                  <input
                    aria-label={t('种子 ', 'Seed ') + (i + 1)}
                    value={s}
                    inputMode="numeric"
                    maxLength={16}
                    onChange={(e) => setSeeds(seeds.map((v, j) => (j === i ? e.target.value : v)))}
                  />
                </label>
              ))}
            </div>
          )}
          <small className="trial-hint">
            {profile
              ? t('每个组合生成一次，预检不会提交。', 'One job per combination. Preflight sends nothing.')
              : t(
                  '单卡建议串行。每个提示词、图片和种子的组合各生成一次。预检不会提交。',
                  'One job per combination. For one GPU, try sequential jobs. Preflight sends nothing.',
                )}
          </small>
        </>
      ) : (
        <div className="studio-card variant-confirm">
          <strong>
            {t('将向', 'Send to')} {config?.model || t('默认模型', 'Default model')} · {preview.endpoint}
          </strong>
          <p>
            {variants.parallel === 1
              ? t('逐条生成', 'Sequential')
              : variants.parallel + t(' 路并发', ' in parallel')}{' '}
            ·{' '}
            {t(
              '每条都会占用算力。提交前自动保存整集快照，已有成片保持选中。',
              'Each job uses compute. We save a snapshot before submission and keep the selected take.',
            )}
          </p>
          <div className="trial-review">
            {variants.prompts?.map((p, i) => (
              <p key={i}>
                <b>P{i + 1}</b> {p}
              </p>
            ))}
            {variants.images?.map((assetId, i) => (
              <div key={assetId}>
                <img alt={byId.get(assetId)?.title} src={byId.get(assetId)?.url} />
                <b>I{i + 1}</b> {variants.imageLabel} · {byId.get(assetId)?.title}
              </div>
            ))}
            {hasSeed && (
              <p>
                {t('种子', 'Seeds')}　{variants.seeds.join(' · ')}
              </p>
            )}
          </div>
        </div>
      )}
      <Budget input={input} variants={variants} config={config} />
      {preview && trials.length > 0 && (
        <details className="trial-breakdown">
          <summary>
            {t('逐条核对组合', 'Review individual jobs')} · {trials.length}
          </summary>
          <div>
            {trials.map(({ cell, seed }, index) => (
              <div key={index}>
                <span>#{index + 1}</span>
                <span>
                  P{(cell?.promptIndex || 0) + 1} · I{(cell?.imageIndex || 0) + 1}
                </span>
                {hasSeed && (
                  <span>
                    {t('种子 ', 'Seed ')}
                    {seed}
                  </span>
                )}
                {repeatedIds.has(cell?.index) && <strong>{t('曾生成', 'Rendered before')}</strong>}
              </div>
            ))}
          </div>
        </details>
      )}
      {!!repeated.length && (
        <p className="studio-note">
          {t('已用相同输入生成过的组合 ', 'Already rendered with the same inputs ')}
          {repeated.map((c) => '#' + ((c.cell?.index || 0) + 1)).join(', ')}
        </p>
      )}
      {issue && (
        <p role="alert" className="studio-error">
          {issue}
        </p>
      )}
      {unresolved && (
        <button className="minor" onClick={() => open({ type: 'history', id })}>
          {unresolved.status === 'download_failed'
            ? t('请到生成记录重新下载成片', 'Retry download in render history')
            : t('有未确认的任务，先查看生成记录', 'Check the previous job in render history first')}
        </button>
      )}
      {busy && !working && (
        <p className="studio-note">
          {t('工作区有进行中的任务，请等队列结束后再试。', 'Wait for the active queue to finish.')}
        </p>
      )}
      {!ready && (
        <button className="minor" onClick={chooseVideo}>
          {t('请先检查模型连接', 'Check the model connection first')}
        </button>
      )}
      {preview && caution && (
        <label className="trial-consent">
          <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
          {t('已核对用量，同意提交全部 ', 'I reviewed compute use and want to submit all ')}
          {trials.length}
          {t(' 条任务', ' jobs')}
        </label>
      )}
      <div className="studio-line trial-setup-actions">
        <small>
          {working
            ? t('正在提交，请稍候…', 'Submitting…')
            : preview
              ? t('确认后才会进入队列', 'Confirm to add to the queue')
              : t('每批最多 24 条', 'Up to 24 jobs per batch')}
        </small>
        <div className="row">
          {preview && (
            <button className="minor" disabled={working} onClick={() => review(undefined)}>
              {t('返回调整', 'Back to settings')}
            </button>
          )}
          <button
            disabled={
              !!issue ||
              !!busy ||
              working ||
              !!unresolved ||
              !config ||
              (!!preview && (!ready || (caution && !confirmed)))
            }
            className="primary"
            onClick={preview ? submit : preflight}
          >
            {preview
              ? t('确认生成 ', 'Render ') + trials.length + t(' 条', ' candidates')
              : t('预检试片', 'Run preflight')}
            <ArrowRight />
          </button>
        </div>
      </div>
    </>
  )
}
