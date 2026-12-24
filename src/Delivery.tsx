import { teamFetch, workspaceKey } from './team'
import { useContext, useState, useRef, useEffect } from 'react'
import { Captions, Download, LoaderCircle, FolderArchive } from 'lucide-react'
import { t, shotUnit } from './language'
import { Studio } from './Nodes'
import { download } from './model'
import Finishing, { mixProblem, exportOptions, type Mix } from './Finishing'
import MixPreview, { createPlayhead } from './MixPreview'
import CueEditor from './CueEditor'
import { timelineClips, exportProblem, type timeline } from '../shared/timeline.mjs'
import { decisions, editList, frameCount, fps } from '../shared/finishing.mjs'
import { cueList, cueSrt } from '../shared/cues.mjs'
import {
  deliveryZip,
  styledCaptions,
  preferences,
  captionSize,
  rangeSignature,
  liveSelection,
  compareRange,
} from '../shared/delivery.mjs'
import './delivery.css'
type Shot = ReturnType<typeof timeline>['shots'][number]
const seconds = (n: number) => +n.toFixed(2) + t(' 秒', ' s')
const pad = (n: number) => String(n).padStart(2, '0')
// Keep only the most recent temporary tracks in this tab. No file names or bytes in storage.
let tracks: { project: string; mix: Mix } | undefined

export default function Export({
  shots: opened,
  latest,
  back,
  finalOnly = false,
}: {
  shots: Shot[]
  latest: Shot[]
  back: () => void
  finalOnly?: boolean
}) {
  const { flush, graph, takes, assets } = useContext(Studio)
  const [shots, setShots] = useState(opened)
  const [retained, keep] = useState('')
  const pref = workspaceKey('frameislet-export:' + graph.id + (finalOnly ? ':final' : ''))
  const [initial] = useState(() => {
    let previous
    try {
      previous = JSON.parse(localStorage.getItem(pref) || 'null')
    } catch {}
    return preferences(shots, assets, previous)
  })
  const [first, setFirst] = useState(initial.first)
  const [last, setLast] = useState(initial.last)
  const [look, style] = useState(initial.look)
  const [format, choose] = useState(initial.format)
  const [mix, setMix] = useState<Mix>(() => (tracks?.project === pref ? tracks.mix : initial.mix))
  const [playhead] = useState(createPlayhead)
  const [seek, jump] = useState<{ frame: number }>()
  const [running, start] = useState(false)
  const [remembered, remember] = useState(true)
  const range = shots.slice(first, last + 1)
  const selection = rangeSignature(range)
  const [confirmed, accept] = useState({
    selection: initial.selection,
    invalid: initial.invalid,
    unverified: initial.unverified,
  })
  const delta = compareRange(confirmed.selection, selection)
  const previousReview = confirmed.invalid || confirmed.unverified || !!delta
  const live = liveSelection(range, latest)
  const canKeep = live.changes.every(
    (s) =>
      !s.assetId ||
      (!finalOnly &&
        latest.some((v) => v.id === s.id && v.video?.id !== s.assetId) &&
        takes.get(s.id)?.versions.some((v) => v.asset.id === s.assetId)),
  )
  const keeping = !!live.key && retained === live.key && canKeep
  const changedLive = !!live.key && !keeping
  const review = previousReview || changedLive
  const hasTracks = !!(mix.voice.assetId || mix.music.assetId)
  const firstField = useRef<HTMLSelectElement>(null)
  function confirmRange(clear = false) {
    firstField.current?.focus({ preventScroll: true })
    if (clear)
      setMix({
        ...mix,
        voice: { assetId: '', volume: mix.voice.volume },
        music: { assetId: '', volume: mix.music.volume },
      })
    accept({ selection, invalid: false, unverified: false })
  }
  function changeRange(start: number, end: number) {
    keep('')
    report('')
    setFirst(start)
    setLast(end)
    jump({ frame: 0 })
    if (!previousReview && !hasTracks)
      accept({ selection: rangeSignature(shots.slice(start, end + 1)), invalid: false, unverified: false })
  }
  function updateSelection() {
    setShots([...shots.slice(0, first), ...live.next, ...shots.slice(last + 1)])
    keep('')
    report('')
    jump({ frame: 0 })
    if (!previousReview && !hasTracks)
      accept({ selection: live.selection, invalid: false, unverified: false })
    firstField.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (review) return
    if (mix.music.file || mix.voice.file) tracks = { project: pref, mix }
    else if (tracks?.project === pref) tracks = undefined
    try {
      localStorage.setItem(
        pref,
        JSON.stringify(
          {
            first: shots[first]?.id,
            last: shots[last]?.id,
            all: first === 0 && last === shots.length - 1,
            selection: rangeSignature(shots.slice(first, last + 1)),
            format,
            look,
            mix,
          },
          (k, v) => (k === 'file' ? undefined : v),
        ),
      )
    } catch {
      remember(false)
    }
  }, [first, last, format, look, mix, shots, graph.id, pref, review])
  const [error, report] = useState('')
  const request = useRef<AbortController | null>(null)
  const items = decisions(range)
  const cues = cueList(items, graph.nodes)
  const video = range.find((s) => s.video)?.video
  const files = {
    edl: editList(items, graph.name),
    srt: cueSrt(cues),
    ass: styledCaptions(cues, look, video?.width, video?.height),
  }
  const save = (data: Blob, ext: string) => {
    const url = URL.createObjectURL(data)
    download(url, graph.name + t(' · 粗剪', ' - Rough cut') + '.' + ext)
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
  const preview = useRef<HTMLDivElement>(null)
  const seekTo = (at: number, reveal = true) => {
    jump({ frame: at })
    if (reveal && window.innerWidth < 851) preview.current?.scrollIntoView({ block: 'nearest' })
  }
  const clips = timelineClips(range)
  const cuts = range.filter((s) => s.cut).length
  const changed = range.filter((s) => s.video && takes.get(s.id)?.changes.length)
  const untracked = range.filter((s) => {
    const take = takes.get(s.id)
    return s.video && !take?.current?.run && take?.originalStatus === 'unknown'
  })
  const duration = range.reduce((sum, s) => sum + (s.video ? frameCount(s.duration) : 0), 0) / fps
  const problem = exportProblem(clips.length, duration) || mixProblem(mix)
  useEffect(() => () => request.current?.abort(), [])
  async function run() {
    if (review || problem || request.current) return
    const ctl = new AbortController()
    request.current = ctl
    start(true)
    report('')
    try {
      const revision = await flush()
      const res = await teamFetch(cuts || mix.enabled ? '/api/timeline/export-cut' : '/api/timeline/export', {
        method: 'POST',
        signal: ctl.signal,
        ...exportOptions(
          {
            projectId: graph.id,
            revision,
            clips,
            expected: live.selection,
            finalOnly,
            keepOriginal: keeping,
          },
          mix,
        ),
      })
      if (!res.ok)
        throw Error(
          (await res.json().catch(() => null))?.error ||
            ((cuts || mix.enabled) && res.status === 404
              ? t(
                  '请重启本机画布服务以支持裁切和混音',
                  'Restart the local server to use trimming and audio mixing.',
                )
              : t('导出失败，请重试', 'Export failed. Try again.')),
        )
      const blob = await res.blob()
      if (blob.type !== 'video/mp4' || !blob.size)
        throw Error(t('导出未完成，请检查画布服务', 'Export interrupted. Check the local server.'))
      if (ctl.signal.aborted) return

      const result = format === 'zip' ? await deliveryZip(blob, files, ctl.signal) : blob
      if (ctl.signal.aborted) return
      save(result, format)
      back()
    } catch (e) {
      if (!ctl.signal.aborted) report(e instanceof Error ? e.message : t('导出未完成', 'Export interrupted'))
    } finally {
      request.current = null
      start(false)
    }
  }
  return (
    <section
      className="timeline-options post-export delivery"
      aria-label={t('导出粗剪', 'Export cut')}
      role="dialog"
      aria-modal="true"
    >
      <h3>{finalOnly ? t('仅导出定稿镜头', 'Approved shots only') : t('预览与导出', 'Preview & export')}</h3>
      <div className="delivery-grid">
        <div className="delivery-screen" ref={preview}>
          <MixPreview
            range={range}
            mix={mix}
            running={running}
            seek={seek}
            playhead={playhead}
            overlay={({ frame }) => {
              const text = cues.find((c) => c.start <= frame && frame < c.end)?.text
              return text ? (
                <div
                  className={'delivery-caption ' + look.preset + (look.top ? ' top' : '')}
                  style={{ fontSize: captionSize(look.size) * 100 + 'cqmin' }}
                >
                  <span>{text}</span>
                </div>
              ) : null
            }}
          />
          <fieldset className="caption-style" disabled={running}>
            <legend>{t('字幕样式', 'Caption style')}</legend>
            <select
              aria-label={t('颜色', 'Color')}
              value={look.preset}
              onChange={(e) => style({ ...look, preset: e.target.value })}
            >
              <option value="white">{t('白字描边', 'White')}</option>
              <option value="gold">{t('暖黄', 'Gold')}</option>
              <option value="box">{t('深色底', 'Box')}</option>
            </select>
            <select
              aria-label={t('字号', 'Size')}
              value={look.size}
              onChange={(e) => style({ ...look, size: e.target.value })}
            >
              <option value="sm">{t('小字', 'Small')}</option>
              <option value="md">{t('标准', 'Medium')}</option>
              <option value="lg">{t('大字', 'Large')}</option>
            </select>
            <select
              aria-label={t('字幕位置', 'Placement')}
              value={look.top ? 'top' : 'bottom'}
              onChange={(e) => style({ ...look, top: e.target.value === 'top' })}
            >
              <option value="bottom">{t('底部', 'Bottom')}</option>
              <option value="top">{t('顶部', 'Top')}</option>
            </select>
          </fieldset>
          <p>
            {t(
              '字幕单独交付。ASS 保留样式，SRT 仅含文字和时间，MP4 无内嵌字幕。',
              'Captions are separate. ASS preserves style. SRT contains text and timing. The MP4 is clean.',
            )}
          </p>
          <div className="post-downloads">
            {(['srt', 'ass', 'edl'] as const).map((ext) => (
              <button
                key={ext}
                disabled={running || review || (ext !== 'edl' && !files.srt)}
                className="minor"
                onClick={() => save(new Blob([files[ext]], { type: 'text/plain;charset=utf-8' }), ext)}
              >
                <Download />
                {ext.toUpperCase()}
              </button>
            ))}
          </div>
          <p>
            {t(
              'MP4 按首镜画幅输出，24 fps，长边最多 1280 像素。EDL 只含视频剪辑点，导入时需重连原片。',
              'MP4 uses the first clip’s aspect ratio at 24 fps and up to 1280 px. The video-only EDL requires media relinking.',
            )}
          </p>
        </div>
        <div className="delivery-options">
          <div className="timeline-range">
            <label>
              {t('起始镜头', 'First shot')}
              <select
                autoFocus
                ref={firstField}
                value={first}
                disabled={running}
                onChange={(e) => changeRange(+e.target.value, last)}
              >
                {shots.map((s, i) => (
                  <option key={s.id} value={i} disabled={i > last}>
                    {pad(i + 1)} · {s.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('结束镜头', 'Last shot')}
              <select value={last} disabled={running} onChange={(e) => changeRange(first, +e.target.value)}>
                {shots.map((s, i) => (
                  <option key={s.id} value={i} disabled={i < first}>
                    {pad(i + 1)} · {s.title}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <strong className="post-summary">
            <span>
              {t('导出', 'Export')} {clips.length} {shotUnit(clips.length)} · {seconds(duration)}
            </span>
            <span>
              {t('已定稿', 'Approved')}{' '}
              {range.filter((s) => s.video && takes.get(s.id)?.current?.finalized).length}/{clips.length}
            </span>
            {!!cuts && (
              <span className="timeline-cut-count">{t('含 ' + cuts + ' 镜裁切', cuts + ' trimmed')}</span>
            )}
            {range.length > clips.length && (
              <span className="warning">
                {t(
                  '跳过 ' + (range.length - clips.length) + ' 个缺片',
                  range.length - clips.length + ' skipped',
                )}
              </span>
            )}
          </strong>
          {!!untracked.length && (
            <p className="timeline-changes">
              {t(
                untracked.length +
                  ' 镜使用未设参照的 V0 原片，无法判断输入有无改动。可继续导出，或在镜头检查中补齐参照。',
                untracked.length +
                  ' V0 clips have no baseline for comparison. You can export now or set baselines in Review.',
              )}
            </p>
          )}
          {!!changed.length && (
            <p className="warning timeline-changes">
              {t(
                changed.length + ' 镜输入已改。导出将使用当前成片，包含',
                'Inputs changed for ' +
                  changed.length +
                  ' ' +
                  shotUnit(changed.length) +
                  '. Export uses the chosen takes for ',
              )}
              {changed
                .slice(0, 3)
                .map((s) => s.title)
                .join(t('、', ', '))}
              {changed.length > 3 ? t('等镜头。', ' and others.') : t('。', '.')}
            </p>
          )}

          <Finishing range={range} mix={mix} change={setMix} running={running} />
          <fieldset className="post-tools cue-pane" disabled={running || changedLive || !items.length}>
            <details open>
              <summary>
                <Captions />
                {t('逐句字幕', 'Caption editor')} · {cues.length}
              </summary>
              <div className="post-settings">
                <CueEditor range={range} seek={seekTo} playhead={playhead} />
              </div>
            </details>
          </fieldset>
        </div>
      </div>
      {!remembered && (
        <small>{t('当前浏览器无法保存导出偏好。', 'Cannot save export preferences here.')}</small>
      )}
      {!running && changedLive && (
        <div className="delivery-recheck" role="alert">
          <strong>
            {t('打开窗口后，选段内的成片有变化', 'Clips changed while this selection was open')}
          </strong>
          <span>
            {live.changes
              .slice(0, 4)
              .map(
                (s) =>
                  s.title +
                  ' · ' +
                  (s.type === 'filled'
                    ? t('已补齐', 'Ready')
                    : s.type === 'withdrawn'
                      ? t('已撤回', 'Removed')
                      : t('已换版或裁切', 'Replaced or trimmed')),
              )
              .join(' / ')}
            {live.changes.length > 4 &&
              t(' 等 ' + live.changes.length + ' 镜', ' · ' + live.changes.length + ' changed')}
          </span>
          <span>
            {t('当前清单 ', 'Current list ')}
            {clips.length} {shotUnit(clips.length)}
            {' → '}
            {t('更新后 ', 'Updated ')}
            {live.next.filter((s) => s.video).length} {t('镜', 'clips')}
            {canKeep
              ? t(
                  '。保留原清单将使用原有版本，跳过刚补齐的镜头。',
                  '. Keeping uses the original takes and skips newly ready shots.',
                )
              : t(
                  '。原清单已不可用，请更新后再核对。',
                  '. The old selection is no longer available. Update to review.',
                )}
          </span>
          <div>
            {canKeep && !!clips.length && (
              <button
                className="minor"
                onClick={() => {
                  keep(live.key)
                  report('')
                }}
              >
                {t('保留原清单', 'Keep original list')}
              </button>
            )}
            <button className="minor" onClick={updateSelection}>
              {t('更新当前选段', 'Update selection')}
            </button>
          </div>
        </div>
      )}
      {keeping && !previousReview && !running && (
        <div className="delivery-recheck" role="status">
          <div>
            <span>{t('已保留本次原清单', 'Keeping original list for this export')}</span>
            <button className="minor" onClick={updateSelection}>
              {t('更新当前选段', 'Update selection')}
            </button>
          </div>
        </div>
      )}
      {previousReview && !changedLive && (
        <div className="delivery-recheck" role="alert">
          <strong>
            {confirmed.invalid
              ? t(
                  '上次选段的首尾镜头已删除或调序，已暂选全片。',
                  'Previous endpoints missing or reversed. Showing the full cut.',
                )
              : confirmed.unverified
                ? t(
                    '旧偏好没有选段明细，请核对音轨。',
                    'Check tracks saved before range history was available.',
                  )
                : t('选段已变，请确认后再导出。', 'The cut changed. Confirm the selection before exporting.')}
          </strong>
          {!!delta && (
            <span>
              {[
                delta.added && t('新增 ' + delta.added + ' 镜', delta.added + ' added'),
                delta.removed && t('移除 ' + delta.removed + ' 镜', delta.removed + ' removed'),
                delta.reordered && t('顺序已变', 'Reordered'),
                delta.changed &&
                  t(delta.changed + ' 镜成片或裁切已变', delta.changed + ' takes or trims changed'),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
          <span>
            {pad(first + 1)} · {shots[first]?.title} → {pad(last + 1)} · {shots[last]?.title}
            {hasTracks &&
              (mix.enabled
                ? t(
                    '。旁白或配乐将从当前选段开头播放。',
                    ' · Tracks start at the beginning of this selection.',
                  )
                : t('。混音已关闭，音轨仍保留。', ' · Mixing off. Saved tracks remain.'))}
          </span>
          <div>
            {hasTracks && (
              <button className="minor" onClick={() => confirmRange(true)}>
                {t('移除旁白和配乐', 'Remove extra tracks')}
              </button>
            )}
            <button className="minor" onClick={() => confirmRange()}>
              {hasTracks
                ? t('确认选段并保留音轨', 'Confirm & keep tracks')
                : t('确认当前选段', 'Confirm range')}
            </button>
          </div>
        </div>
      )}
      {format === 'zip' && !review && (
        <p className="bundle-note">
          <FolderArchive />
          {files.srt
            ? t('交付包包含同一选段的 MP4、SRT、ASS 和 EDL。', 'One ZIP with matching MP4, SRT, ASS and EDL.')
            : t(
                '选段没有字幕，交付包的字幕轨将为空。',
                'No captions in this selection. Caption files will be empty.',
              )}
        </p>
      )}
      {(error || problem) && (
        <p role="alert" className="warning">
          {error || problem}
        </p>
      )}
      {running && (
        <p role="status">
          {t('正在本机转码，请保持时间线打开。', 'Encoding locally. Keep the timeline open.')}
        </p>
      )}
      <div className="row">
        <button className="minor" onClick={back}>
          {running ? t('取消导出', 'Cancel export') : t('返回预览', 'Back to preview')}
        </button>
        <select
          aria-label={t('导出格式', 'Export format')}
          disabled={running}
          value={format}
          onChange={(e) => choose(e.target.value as 'mp4' | 'zip')}
        >
          <option value="mp4">{t('视频 MP4', 'Video MP4')}</option>
          <option value="zip">{t('交付包 ZIP', 'Bundle ZIP')}</option>
        </select>
        <button
          className="primary timeline-confirm"
          disabled={review || !!problem || running}
          onClick={() => void run()}
        >
          {running ? <LoaderCircle className="spin" /> : <Download />}
          {running
            ? t('正在导出', 'Exporting')
            : format === 'zip'
              ? t('导出 ZIP', 'Export ZIP')
              : t('确认导出', 'Export MP4')}
        </button>
      </div>
    </section>
  )
}
