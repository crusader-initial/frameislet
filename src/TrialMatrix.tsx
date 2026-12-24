import { providerFor } from '../shared/providers.mjs'
import { useContext, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  Columns2,
  LoaderCircle,
  SplitSquareHorizontal,
  X,
} from 'lucide-react'
import { ComparePlayers, CompareDifferences } from './Compare'
import { Studio, Thumb } from './Nodes'
import { describeRun, isPending } from '../shared/generation.mjs'
import { t, takeLabel, statusLabel } from './language'
import type { BatchItem, Variants, Run } from './model'
import type { ShotVersion } from '../shared/graph.mjs'
import './trial-matrix.css'

type Props = {
  items: BatchItem[]
  variants?: Variants
  nodeId: string
  adopt: (id: string, run: Run) => void
}
type Picked = { number: number; version: ShotVersion; run: Run }
const numberLabel = (n: number) => t('候选 ', 'Candidate ') + n
const unique = <T,>(values: T[]) => [...new Set(values)]

function status(item: BatchItem, run?: Run) {
  if (item.status === 'skipped') return t('已跳过', 'Skipped')
  if (item.status === 'waiting') return t('等待提交', 'Waiting')
  if (item.status === 'completed') return t('成片暂不可用', 'Video unavailable')
  const state = run ?? {
    ...item,
    status: item.jobStatus || (item.status === 'running' ? 'in_progress' : item.status),
  }
  const info = describeRun(state)
  return (
    <>
      {isPending(state) && <LoaderCircle className="spin" />}
      {statusLabel(info.title)}
      {info.progress ? ' ' + info.progress + '%' : ''}
    </>
  )
}

// Only the cards close to the viewport request video metadata, even in 24-take batches.
function TrialVideo({ url, label }: { url: string; label: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [ready, load] = useState(false)
  const [broken, fail] = useState(false)
  useEffect(() => {
    const node = ref.current
    if (!node || !window.IntersectionObserver) return load(true)
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          load(true)
          observer.disconnect()
        }
      },
      { rootMargin: '240px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  if (broken)
    return (
      <div className="candidate-pending">
        {t('无法播放，请检查文件', 'Video unavailable. Check the file.')}
      </div>
    )
  return (
    <video
      ref={ref}
      aria-label={label}
      playsInline
      controls
      muted
      preload="metadata"
      src={ready ? url + '#t=0.1' : undefined}
      onError={() => fail(true)}
      onPlay={(e) => {
        const active = e.currentTarget
        active
          .closest('.trial-matrix')
          ?.querySelectorAll('video')
          .forEach((v) => {
            if (v !== active) v.pause()
          })
      }}
    />
  )
}

function Pair({
  choices,
  back,
  swap,
  choose,
  locked,
}: {
  choices: Picked[]
  back: () => void
  swap: () => void
  choose: (run: Run) => void
  locked: boolean
}) {
  const [wipe, setWipe] = useState(false)
  const [split, setSplit] = useState(50)
  // Use comparison playback without pin actions. Here adoption must also update the seed.
  const pair = choices.map(({ number, version, run }) => ({
    key: run.id,
    title: numberLabel(number),
    group: t('本次试片', 'This batch'),
    owner: run.nodeId,
    asset: version.asset,
    run,
    current: version.current,
  }))
  return (
    <>
      <div className="trial-pair-tools">
        <button className="minor" onClick={back}>
          <ArrowLeft />
          {t('返回候选', 'Back to candidates')}
        </button>
        <div className="compare-layout" role="group" aria-label={t('对比布局', 'Compare layout')}>
          <button aria-pressed={!wipe} onClick={() => setWipe(false)}>
            <Columns2 />
            {t('并排', 'Side by side')}
          </button>
          <button aria-pressed={wipe} onClick={() => setWipe(true)}>
            <SplitSquareHorizontal />
            {t('滑动分屏', 'Wipe')}
          </button>
          <button onClick={swap}>
            <ArrowLeftRight />
            {t('交换', 'Swap')}
          </button>
        </div>
      </div>
      <div className="trial-pair-actions">
        {choices.map(({ number, version, run }, index) => (
          <div key={run.id}>
            <b>
              {index ? 'B' : 'A'} · {numberLabel(number)} · {takeLabel(version.label)}
            </b>
            {providerFor(run.protocol)?.seed !== false && (
              <small>
                {t('种子 ', 'Seed ')}
                {run.input.seed}
              </small>
            )}
            <button className="minor" disabled={locked} onClick={() => choose(run)}>
              <Check />
              {providerFor(run?.protocol)?.seed === false
                ? t('采用画面', 'Use take')
                : t('采用画面和种子', 'Use take and seed')}
            </button>
          </div>
        ))}
      </div>
      {pair[0].asset.id === pair[1].asset.id && (
        <p className="studio-note">
          {t(
            '两版视频文件相同，仍可核对输入参数。',
            'Identical video files. You can still compare the generation inputs.',
          )}
        </p>
      )}
      <ComparePlayers
        key={JSON.stringify(pair.map((v) => v.key))}
        pair={pair}
        wipe={wipe}
        split={split}
        setSplit={setSplit}
      />
      <CompareDifferences pair={pair} />
    </>
  )
}

export function TrialMatrix({ items, variants, nodeId, adopt }: Props) {
  const { runs, takes, assets, busy, protocol } = useContext(Studio)
  const [prompt, setPrompt] = useState('')
  const [image, setImage] = useState('')
  const [seed, setSeed] = useState('')
  const [picked, pick] = useState<string[]>([])
  const [comparing, show] = useState(false)
  const [error, report] = useState('')
  const anchor = useRef<HTMLDivElement>(null)
  const take = takes.get(nodeId)
  const approved = !!take?.current?.finalized
  const locked = !!busy || approved
  const jobs = new Map(runs.filter((r) => r.nodeId === nodeId).map((r) => [r.id, r]))
  const versions = new Map(take?.versions.map((v) => [v.id, v]))
  const rows = items
    .map((item, i) => {
      const run = item.jobId ? jobs.get(item.jobId) : undefined
      const cell = item.cell ?? run?.cell
      const p = cell?.promptIndex ?? 0
      const img = cell?.imageIndex ?? 0
      const s = cell?.seedIndex ?? i
      const version = run && versions.get(run.id)
      return {
        item,
        run,
        version,
        number: (cell?.index ?? i) + 1,
        p,
        img,
        s,
        prompt: run?.input.prompt ?? cell?.prompt ?? variants?.prompts?.[p],
        imageId: cell?.imageId ?? variants?.images?.[img],
        imageLabel: cell?.imageLabel ?? variants?.imageLabel,
        seed: run?.input.seed ?? item.seed ?? variants?.seeds[s],
      }
    })
    .sort((a, b) => a.number - b.number)
  const hasSeed = providerFor(rows.find((r) => r.run)?.run?.protocol ?? protocol)?.seed !== false
  const selected: Picked[] = picked.flatMap((id) => {
    const row = rows.find((r) => r.run?.id === id)
    return row?.version && row.run ? [{ number: row.number, version: row.version, run: row.run }] : []
  })
  const ids = selected.map((s) => s.run.id)
  const ready = rows.filter((r) => r.version).length
  const shown = rows.filter(
    (r) => (!prompt || r.p === +prompt) && (!image || r.img === +image) && (!seed || r.s === +seed),
  )
  const groups = new Map<string, typeof rows>()
  for (const row of shown) {
    const key = row.p + '-' + row.img
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(row)
  }
  const prompts = unique(rows.map((r) => r.p))
  const images = unique(rows.map((r) => r.img))
  const seeds = unique(rows.map((r) => r.s))
  const pair = comparing && selected.length === 2
  const move = (compare: boolean) => {
    show(compare)
    report('')
    requestAnimationFrame(() => anchor.current?.scrollIntoView({ block: 'start' }))
  }
  useEffect(() => {
    if (!pair) return
    function esc(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.isComposing) return
      e.stopPropagation()
      e.preventDefault()
      move(false)
    }
    window.addEventListener('keydown', esc, true)
    return () => window.removeEventListener('keydown', esc, true)
  }, [pair])
  function choose(run: Run) {
    if (locked || run.status !== 'completed' || run.nodeId !== nodeId) return
    try {
      adopt(nodeId, run)
    } catch (e) {
      report(
        e instanceof Error ? statusLabel(e.message) : t('采用失败，请刷新。', 'Refresh before choosing.'),
      )
    }
  }
  function toggle(id: string) {
    pick(ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id].slice(0, 2))
  }
  if (!items.length) return null
  return (
    <div className="trial-matrix" ref={anchor}>
      <p className="trial-instructions">
        {approved
          ? t(
              '此镜已定稿，解除定稿后可采用试片。',
              'This shot is approved. Unset Final before adopting a trial.',
            )
          : busy
            ? t('任务结束后可采用候选。', 'You can choose a take once jobs finish.')
            : !hasSeed
              ? t(
                  '采用只更新当前成片，保留提示词、素材连线及其他版本。',
                  'Adoption updates only the take. Your prompt, references and other versions stay intact.',
                )
              : t(
                  '采用只更新当前成片和种子，保留提示词、素材连线及其他版本。',
                  'Adoption updates only the take and seed. Your prompt, linked references and other versions stay intact.',
                )}
      </p>
      {error && (
        <p className="studio-error" role="alert">
          {error}
        </p>
      )}
      {pair ? (
        <Pair
          choices={selected}
          locked={locked}
          choose={choose}
          swap={() => pick([...ids].reverse())}
          back={() => move(false)}
        />
      ) : (
        <>
          {(prompts.length > 1 || images.length > 1 || seeds.length > 3) && (
            <div className="trial-filters">
              {prompts.length > 1 && (
                <select
                  aria-label={t('筛选提示词', 'Filter prompts')}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                >
                  <option value="">{t('全部提示词', 'All prompts')}</option>
                  {prompts.map((n) => (
                    <option key={n} value={n}>
                      {t('提示词 ', 'Prompt ')}
                      {n + 1} · {rows.find((r) => r.p === n)?.prompt?.slice(0, 32)}
                    </option>
                  ))}
                </select>
              )}
              {images.length > 1 && (
                <select
                  aria-label={t('筛选参考图', 'Filter references')}
                  value={image}
                  onChange={(e) => setImage(e.target.value)}
                >
                  <option value="">{t('全部参考图', 'All images')}</option>
                  {images.map((n) => (
                    <option key={n} value={n}>
                      {t('参考图 ', 'Image ')}
                      {n + 1} · {assets.find((a) => a.id === rows.find((r) => r.img === n)?.imageId)?.title}
                    </option>
                  ))}
                </select>
              )}
              {hasSeed && seeds.length > 1 && (
                <select
                  aria-label={t('筛选种子', 'Filter seeds')}
                  value={seed}
                  onChange={(e) => setSeed(e.target.value)}
                >
                  <option value="">{t('全部种子', 'All seeds')}</option>
                  {seeds.map((n) => (
                    <option key={n} value={n}>
                      {t('种子 ', 'Seed ')}
                      {rows.find((r) => r.s === n)?.seed}
                    </option>
                  ))}
                </select>
              )}
              {(prompt || image || seed) && (
                <button
                  onClick={() => {
                    setPrompt('')
                    setImage('')
                    setSeed('')
                  }}
                >
                  {t('重置', 'Reset')}
                </button>
              )}
            </div>
          )}
          {ready > 1 && (
            <div className="trial-picks">
              {selected.map(({ run, number }, index) => (
                <button
                  key={run.id}
                  onClick={() => toggle(run.id)}
                  aria-label={t('移除', 'Remove ') + numberLabel(number)}
                >
                  {index ? 'B' : 'A'} · {numberLabel(number)}
                  <X />
                </button>
              ))}
              {selected.length < 2 && (
                <small>
                  {selected.length
                    ? t('再选一条候选', 'Pick one more')
                    : t('任选两条候选，逐帧同步对比', 'Choose two candidates for synced comparison')}
                </small>
              )}
              <button className="primary" disabled={selected.length < 2} onClick={() => move(true)}>
                <Columns2 />
                {t('同步对比', 'Compare')}
              </button>
            </div>
          )}
          {!shown.length && (
            <p>
              {t('此组合没有候选，请调整筛选。', 'No candidates for this combination. Adjust the filters.')}
            </p>
          )}
          {[...groups.entries()].map(([key, group]) => {
            const head = group[0]
            const asset = assets.find((a) => a.id === head.imageId)
            return (
              <section key={key} className="trial-group">
                {(head.prompt || head.imageId) && (
                  <details>
                    <summary>
                      {asset && (
                        <span className="trial-cover">
                          <Thumb asset={asset} />
                        </span>
                      )}
                      <b>
                        {t('提示词 ', 'Prompt ')}
                        {head.p + 1}
                        {head.imageId && ' · ' + t('参考图 ', 'Image ') + (head.img + 1)}
                      </b>
                      <span>{head.prompt}</span>
                    </summary>
                    {head.imageId && (
                      <small>
                        {head.imageLabel} · {asset?.title || t('未找到参考图', 'Missing image')}
                      </small>
                    )}
                    <p>{head.prompt}</p>
                  </details>
                )}
                <div className="trial-seeds">
                  {group.map(({ item, run, version, number, seed }) => {
                    const same =
                      version &&
                      rows.find((r) => r.number < number && r.version?.asset.id === version.asset.id)
                    const selected = !!run && ids.includes(run.id)
                    return (
                      <section className="studio-card candidate" data-selected={selected} key={number}>
                        <div className="studio-line">
                          <strong>{numberLabel(number)}</strong>
                          <small>
                            {takeLabel(version?.label)}
                            {version?.current ? t(' · 使用中', ' · In use') : ''}
                          </small>
                        </div>
                        {version ? (
                          <TrialVideo key={version.id} label={numberLabel(number)} url={version.asset.url} />
                        ) : (
                          <div className="candidate-pending" role="status">
                            {status(item, run)}
                          </div>
                        )}
                        {hasSeed && (
                          <small>
                            {t('种子 ', 'Seed ')}
                            {seed ?? '—'}
                          </small>
                        )}
                        {same && (
                          <small className="studio-note">
                            {t(
                              '与候选 ' + same.number + ' 文件相同',
                              'Same file as candidate ' + same.number,
                            )}
                          </small>
                        )}
                        {(item.error || run?.error) && (
                          <p className="studio-error">{statusLabel(item.error || run?.error)}</p>
                        )}
                        {version && run && (
                          <div className="trial-actions">
                            {ready > 1 && (
                              <button
                                aria-pressed={selected}
                                disabled={!selected && ids.length === 2}
                                onClick={() => toggle(run.id)}
                                aria-label={t('对比', 'Compare ') + numberLabel(number)}
                              >
                                {selected ? <Check /> : <Columns2 />}
                                {selected ? (ids[0] === run.id ? 'A' : 'B') : t('对比', 'Compare')}
                              </button>
                            )}
                            <button className="minor" disabled={locked} onClick={() => choose(run)}>
                              {providerFor(run?.protocol)?.seed === false
                                ? t('采用画面', 'Use take')
                                : t('采用画面和种子', 'Use take and seed')}
                            </button>
                          </div>
                        )}
                      </section>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </>
      )}
    </div>
  )
}
