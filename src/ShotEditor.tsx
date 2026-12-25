import { usesVideoField } from '../shared/providers.mjs'
import { t, statusLabel, takeLabel, changeLabels } from './language'
import { useContext, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowDownToLine,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Camera,
  Columns2,
  CloudCheck,
  Dices,
  History,
  Film,
  X,
  Info,
  MapPin,
  TriangleAlert,
  Check,
} from 'lucide-react'
import { videoProblem } from '../shared/protocols.mjs'
import { assemble, selectVersion } from '../shared/graph.mjs'
import type { timeline } from '../shared/timeline.mjs'
import { downloadTake, type Overlay } from './model'
import { Studio, Button, Generate, renderDuration, renderResolution } from './Nodes'
import { clock } from './Scenes'
import './shot-editor.css'
import { describeRun } from '../shared/generation.mjs'
import { reviewScope } from '../shared/experience.mjs'
import { DeskEmpty, DeskList, DeskRail, deskKey, useDesk } from './Desk'
import { TakeReview } from './TakeReview'
import { FrameNotes } from './ReworkList'
import { OriginalReference } from './OriginalReference'

type Props = {
  shots: ReturnType<typeof timeline>['shots']
  id: string
  close: () => void
  locate: (id: string) => void
  saved: string
  move: (id: string) => void
  parent?: Overlay
  reviewIds?: string[]
  initialPreview?: string
  initialNoteId?: string
  desk?: Overlay['desk']
}
export default function ShotEditor({
  shots,
  id,
  close,
  saved,
  locate,
  parent,
  move,
  initialPreview,
  initialNoteId,
  reviewIds,
  desk,
}: Props) {
  const { graph, assets, runs, open, takes, edit, generate, flush, notice, offline, shotRoute } =
    useContext(Studio)
  const { protocol, limits, error: routeError } = shotRoute(id)
  const task = notice?.nodeId === id ? describeRun(notice, offline) : undefined
  const player = useRef<HTMLVideoElement>(null)
  const review = useDesk(reviewScope(shots, reviewIds), desk, !!reviewIds)
  const navigation = review?.visible ?? shots
  const index = navigation.findIndex((s) => s.id === id)
  const unavailable = !!review && index < 0
  const data = graph.nodes.find((n) => n.id === id)?.data
  const take = takes.get(id)
  const [previewId, setPreviewId] = useState<string | undefined>(initialPreview)
  const fixed = take?.current?.finalized
  const previewing = fixed || !!initialNoteId
  const version =
    previewing && previewId ? take?.versions.find((v) => v.id === previewId) || take?.current : take?.current
  const candidate = version && !version.current
  useEffect(() => {
    if (!previewing) setPreviewId(undefined)
  }, [previewing])
  const clip = version?.asset
  const shot = shots.find((s) => s.id === id)
  const [broken, setBroken] = useState('')
  const [tab, pick] = useState(initialPreview ? 'output' : 'input')
  useEffect(() => {
    const video = player.current
    if (!video || unavailable) return
    const mobile = window.matchMedia('(max-width: 760px)')
    const hidePreview = () => {
      if (mobile.matches && tab === 'input') video.pause()
    }
    mobile.addEventListener('change', hidePreview)
    return () => {
      mobile.removeEventListener('change', hidePreview)
      video.pause()
    }
  }, [clip?.id, tab, unavailable])
  useEffect(() => {
    if (desk)
      try {
        localStorage.setItem(deskKey(graph.id), id)
      } catch {}
  }, [desk, graph.id, id])
  const go = (id?: string, filter = desk, whole = false) => {
    if (id) {
      if (!filter) move(id)
      open({ type: 'shot', id, desk: filter, ids: whole ? undefined : reviewIds })
    }
  }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        e.isComposing ||
        e.defaultPrevented ||
        e.repeat ||
        (e.target instanceof Element && e.target.closest('.take-review,.frame-notes'))
      )
        return
      const key = e.key
      if ((e.metaKey || e.ctrlKey) && key === 'Enter') {
        e.preventDefault()
        if (!unavailable) void generate(id)
        return
      }
      if ((e.metaKey || e.ctrlKey) && key.toLowerCase() === 's') {
        e.preventDefault()
        void flush().catch(() => {})
        return
      }
      if (
        e.altKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        ['ArrowRight', 'ArrowLeft'].includes(key) &&
        !(e.target instanceof Element && e.target.closest('input,textarea,select,video,[contenteditable]'))
      ) {
        e.preventDefault()
        if (!unavailable) go(navigation[index + (key === 'ArrowRight' ? 1 : -1)]?.id)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })
  if (!shot || !data) return null
  const input = assemble(graph, id, assets, runs, protocol)
  const problem = statusLabel(routeError || videoProblem(input, assets, protocol, limits))
  const changed = take?.changes || []
  const label = takeLabel(version?.label)
  const showPrevious = parent?.type === 'review' || parent?.type === 'timeline' || parent?.type === 'episode'
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={desk ? t('整集审片', 'Review desk') : t('镜头编辑器', 'Shot editor')}
        className={'dialog panel-shot shot-editor' + (desk ? ' desk' : '')}
      >
        <header>
          {showPrevious && (
            <button className="shot-back" onClick={close}>
              <ArrowLeft />
              {parent?.type === 'episode'
                ? t('返回进度', 'Production')
                : parent?.type === 'timeline'
                  ? t('返回时间线', 'Back to timeline')
                  : t('镜头检查', 'Review')}
            </button>
          )}
          <div className="shot-pager" hidden={unavailable}>
            <Button
              title={t('上一镜', 'Previous shot')}
              disabled={index < 1}
              onClick={() => go(navigation[index - 1]?.id)}
            >
              <ChevronLeft />
            </Button>
            <label title={t('按时间线顺序切换镜头', 'Navigate in timeline order')}>
              <small>
                {index + 1} / {navigation.length}
              </small>
              <strong>{data.title}</strong>
              <ChevronsUpDown />
              <select
                aria-label={t('切换镜头', 'Switch shots')}
                value={id}
                onChange={(e) => go(e.target.value)}
              >
                {navigation.map((s, i) => (
                  <option key={s.id} value={s.id}>
                    {i + 1} · {s.title}
                  </option>
                ))}
              </select>
            </label>
            <Button
              title={t('下一镜', 'Next shot')}
              disabled={unavailable || index === navigation.length - 1}
              onClick={() => go(navigation[index + 1]?.id)}
            >
              <ChevronRight />
            </Button>
          </div>
          {unavailable && <strong className="desk-empty-title">{t('整集审片', 'Review desk')}</strong>}
          <span className="spacer" />
          <button
            className={'editor-save' + (saved === '保存失败' ? ' warning' : '')}
            title={t('保存到本机', 'Save locally')}
            onClick={() => void flush().catch(() => {})}
          >
            <CloudCheck />
            {statusLabel(saved)}
          </button>
          <Button
            disabled={unavailable}
            title={t('在画布中定位此镜', 'Locate on canvas')}
            onClick={() => locate(id)}
          >
            <MapPin />
          </Button>
          <Button title={t('关闭', 'Close')} onClick={close}>
            <X />
          </Button>
        </header>
        <nav className="editor-tabs" hidden={unavailable} aria-label={t('切换编辑区域', 'Switch editor tab')}>
          <button
            aria-pressed={tab === 'input'}
            onClick={() => {
              player.current?.pause()
              pick('input')
            }}
          >
            {t('编辑镜头', 'Edit shot')}
          </button>
          <button aria-pressed={tab === 'output'} onClick={() => pick('output')}>
            {clip ? t('成片 · ', 'Take · ') + label : t('画面预览', 'Preview')}
          </button>
        </nav>
        <div className="editor-grid" data-tab={tab}>
          {review && <DeskList review={review} id={id} go={go} />}
          {review && unavailable && <DeskEmpty review={review} id={id} go={go} />}
          <section
            className="shot-watch"
            hidden={unavailable}
            inert={unavailable}
            aria-label={t('画面预览', 'Preview')}
          >
            <div className="shot-caption">
              <strong>
                {candidate
                  ? t('预览候选', 'Candidate')
                  : fixed
                    ? t('已定稿', 'Final')
                    : clip
                      ? t('当前成片', 'Current take')
                      : shot.image
                        ? t('参考画面', 'Reference')
                        : t('等待成片', 'No take yet')}
              </strong>
              {take && take.versions.length > 0 && (
                <select
                  aria-label={t('切换成片版本', 'Switch takes')}
                  value={version?.id || ''}
                  onChange={(e) =>
                    previewing
                      ? setPreviewId(e.target.value === take.current?.id ? undefined : e.target.value)
                      : edit(take.resultId, selectVersion(e.target.value))
                  }
                >
                  {!version && (
                    <option value="" disabled>
                      {t('选择版本', 'Choose take')}
                    </option>
                  )}
                  {take.versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.favorite ? '★ ' : ''}
                      {takeLabel(v.label)}
                      {v.finalized ? t(' · 定稿', ' · Final') : ''}
                      {v.run && !v.run.sourceOnly && usesVideoField(v.run.protocol, 'seed')
                        ? t(' · 种子 ', ' · Seed ') + v.run.input.seed
                        : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="editor-player">
              {clip && broken !== clip.id ? (
                <video
                  ref={player}
                  key={clip.id}
                  src={clip.url + '#t=0.1'}
                  controls
                  preload="auto"
                  playsInline
                  aria-label={data.title + ' ' + label}
                  onError={() => setBroken(clip.id)}
                />
              ) : clip ? (
                <p>
                  {t('暂时无法播放，试试下载原文件。', 'Playback unavailable. Try downloading the original.')}
                </p>
              ) : shot.image ? (
                <img src={shot.image.url} alt={shot.image.title} />
              ) : (
                <div>
                  <Film />
                  <p>{t('添加图片或视频后，在这里预览画面', 'Add an image or video to preview it here')}</p>
                </div>
              )}
            </div>
            <div className="editor-film-actions">
              {clip ? (
                <>
                  <span>
                    {[
                      clip.width && clip.height && clip.width + ' × ' + clip.height,
                      clip.duration && clip.duration.toFixed(1) + t(' 秒', ' s'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <Button
                    className="tm-private"
                    title={t('从当前版本取帧', 'Extract a frame from this take')}
                    onClick={() => open({ type: 'frame', id: clip.id, owner: id })}
                  >
                    <Camera />
                  </Button>
                  <Button
                    title={t('下载当前版本', 'Download this take')}
                    onClick={() => version && downloadTake(data.title, version)}
                  >
                    <ArrowDownToLine />
                  </Button>
                </>
              ) : (
                <span>{t('生成成功后，成片会显示在这里。', 'Rendered takes will appear here.')}</span>
              )}
            </div>
            {take && version && broken !== version.asset.id && (
              <FrameNotes
                key={version.id}
                id={id}
                resultId={take.resultId}
                version={version}
                player={player}
                initialNoteId={version.id === initialPreview ? initialNoteId : undefined}
              />
            )}
            <div className="editor-actions">
              <button className="tm-private" onClick={() => open({ type: 'history', id })}>
                <History />
                {t('版本记录', 'Take history')}
              </button>
              <button onClick={() => open({ type: 'compare', id })} disabled={!clip}>
                <Columns2 />
                {t('对比', 'Compare')}
              </button>
              <button className="tm-private" onClick={() => open({ type: 'variants', id })}>
                <Dices />
                {t('试片', 'Trials')}
              </button>
            </div>
            {take && take.versions.length > 0 && (
              <TakeReview id={id} previewId={previewId} preview={setPreviewId} />
            )}
          </section>
          <section className="shot-compose" hidden={unavailable} inert={unavailable}>
            <div className="editor-details">
              <span
                title={
                  data.shot
                    ? t('原稿 ', 'Script ') + data.shot.sourceModel + ' / ' + data.shot.mode
                    : undefined
                }
              >
                {shot.scene || t('镜头设置', 'Shot settings')}
              </span>
              {data.shot && (
                <small>
                  {clock(data.shot.start)} – {clock(data.shot.end)}
                </small>
              )}
            </div>
            <Generate id={id} data={data} expanded />
            <OriginalReference id={id} showOriginal={!!version && !version.run} />
            {task && (
              <div className="editor-receipt" data-tone={task.tone} role="status">
                <span>
                  <strong>{statusLabel(task.title)}</strong>
                  {task.progress !== undefined && ' ' + task.progress + '%'} · {statusLabel(task.hint)}
                </span>
                <button onClick={() => open({ type: 'history', id })}>{t('查看任务', 'Job details')}</button>
              </div>
            )}
            <div className={'editor-status' + (problem ? ' problem' : changed.length ? ' modified' : '')}>
              {problem ? <TriangleAlert /> : changed.length ? <Info /> : <Check />}
              <span>
                {problem ||
                  (fixed
                    ? t('已定稿 ', 'Final ') +
                      takeLabel(take?.current?.label) +
                      t('，新生成的版本只作候选', '. New takes will be candidates.')
                    : changed.length
                      ? t(
                          `${changeLabels(changed)}已改，${label} 仍保留`,
                          `${changeLabels(changed)} changed. Keeping ${label}.`,
                        )
                      : clip
                        ? t(
                            '生成会新增版本，当前成片会保留',
                            'Rendering adds a new take and keeps this version.',
                          )
                        : t('已具备生成条件', 'Ready to render'))}
              </span>
              <button onClick={() => open({ type: 'params', id })}>
                {!usesVideoField(protocol, 'steps') ? (
                  renderResolution(protocol, input.resolution) +
                  ' · ' +
                  renderDuration({ protocol, input }, assets) +
                  (usesVideoField(protocol, 'seed') ? t(' · 种子 ', ' · Seed ') + data.seed : '')
                ) : (
                  <>
                    {data.steps} {t('步 · 种子', 'steps · Seed')} {data.seed}
                  </>
                )}
              </button>
            </div>
          </section>
        </div>
        {review && <DeskRail review={review} id={id} go={go} preview={!!candidate} />}
      </section>
    </div>
  )
}
