import {
  resolutionsFor,
  videoResolution,
  audioSeconds,
  providerFor,
  usesVideoField,
} from '../shared/providers.mjs'
import { modeName, resolveMode, roleName, resolveRoles } from '../shared/videoRoles.mjs'
import { language } from './language'
import { assemble } from '../shared/graph.mjs'
import { videoDescriptor, videoProblem } from '../shared/protocols.mjs'
import { msr, msrQuality } from './ltx'
import { t, statusLabel, takeLabel, changeLabels } from './language'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type MouseEvent,
} from 'react'
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from '@xyflow/react'
import {
  Cloud,
  Server,
  Columns2,
  Camera,
  Dices,
  AudioLines,
  Image as ImageIcon,
  Clapperboard,
  PencilLine,
  Play,
  Video,
  Type,
  Ellipsis,
  X,
  Plus,
  Scan,
  Maximize2,
  ArrowDownToLine,
  SlidersHorizontal,
  Sparkles,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  RotateCw,
  RectangleHorizontal,
  Clock3,
  History,
  Braces,
  CornerDownLeft,
  Layers3,
  CircleAlert,
  AtSign,
  BookMarked,
  Film,
} from 'lucide-react'
import { mentionAt } from '../shared/catalog.mjs'
import { presetTarget } from '../shared/presets.mjs'
import {
  inputs,
  ltxBackgroundEnabled,
  output,
  pinned,
  selectVersion,
  type ShotVersion,
} from '../shared/graph.mjs'
import { describeRun, needsReview } from '../shared/generation.mjs'
import { TaskIcon, TaskProgress } from './Generation'
import { XyqBadge } from './XyqCredits'
import './takes.css'
import './presets.css'
import type { inspectTakes } from '../shared/takes.mjs'
import {
  getAsset,
  nodeRun,
  timeText,
  sizeText,
  downloadTake,
  type RepeatChoice,
  type Activity,
  type Asset,
  type Card,
  type Info,
  type Graph,
  type Overlay,
  type Run,
} from './model'

export type Actions = Activity & {
  images: ReturnType<typeof import('./useImages').useImages>
  catalog: import('./model').CatalogEntry[]
  takes: ReturnType<typeof inspectTakes>
  attempt?: Run
  notice?: Run
  offline: boolean
  model: string
  chooseVideo: () => void
  chooseShot: (id: string) => void
  shotRoute: import('./shotRouting').ShotRoute
  selectionTitle: string
  videoRevision?: string
  videoConnection?: import('./model').Connection
  videoExternal: boolean
  protocol?: string
  videoModel?: string
  videoBase?: string
  limits: import('./model').VideoLimits
  flush: () => Promise<number>
  graph: Graph
  edit: (id: string, patch: Partial<Info>, typing?: boolean) => void
  open: (panel: Overlay) => void
  options: (e: MouseEvent, id: string) => void
  patchGraph: (graph: Graph, message: string) => void
  generate: (id: string, reviewed?: string, choice?: RepeatChoice, advanceTo?: string) => void
  disconnect: (from: string, to: string) => void
  order: (id: string, from: number, to: number) => void
  reorderShots: (ids: string[]) => void
  travel: (undo: boolean) => void
  saved: string
  forkTake: (id: string, version: string) => void
  restoreShot: (run: Run) => void
}
export const Studio = createContext<Actions>(null!)
export function ShotScope({ id, children }: { id?: string; children: ReactNode }) {
  const studio = useContext(Studio)
  const node = studio.graph.nodes.find((n) => n.id === id)
  const owner = node?.data.kind === 'generate' ? node.id : node?.data.owner
  if (!owner) return <>{children}</>
  const config = studio.shotRoute(owner)
  return (
    <Studio.Provider value={{ ...studio, ...config, chooseVideo: () => studio.chooseShot(owner) }}>
      {children}
    </Studio.Provider>
  )
}
export function cardRoles(
  protocol: string | undefined,
  data: Info | undefined,
  refs: ReturnType<typeof inputs>,
) {
  const roles = resolveRoles(protocol || 'h3', data?.videoMode, refs, data?.videoRoles, data?.ltxBackground)
  return refs.map((r) => (roles[r.source] ? roleName(roles[r.source], language === 'en') : ''))
}
export const icons = {
  audio: AudioLines,
  image: ImageIcon,
  video: Film,
  text: Type,
  generate: Clapperboard,
  result: Video,
}
export function Button({
  title,
  children,
  onClick,
  className = '',
  disabled = false,
}: {
  title: string
  children: ReactNode
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void
  className?: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      className={'icon nodrag ' + className}
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  )
}
export function MiniLogo() {
  return (
    <svg width="23" height="21" viewBox="0 0 25 22" fill="none" aria-hidden>
      <g stroke="currentColor" strokeWidth="2.8" strokeLinecap="round">
        <path d="M2 9v5M6 5v12M10.2 8v6M14.4 4v14M18.6 7v9M22.8 9v4" />
      </g>
    </svg>
  )
}
// On a long episode, hundreds of <video preload="metadata"> elements can
// exhaust the browser's media pipeline before the first scene has a poster.
// Only keep decoders for visible work. A shared blob can serve many cards.
type DrawPoster = (image: Blob | null) => void
const posters = new Map<string, Blob>()
const posterJobs = new Map<string, { running: boolean; subscribers: Set<DrawPoster> }>()
let decoding = 0

function decodePoster(src: string, finish: DrawPoster) {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  const timer = window.setTimeout(() => done(null), 10000)
  let settled = false
  function done(blob: Blob | null) {
    if (settled) return
    settled = true
    clearTimeout(timer)
    video.onerror = video.onloadedmetadata = video.onseeked = null
    video.removeAttribute('src')
    video.load()
    finish(blob)
  }
  video.onerror = () => done(null)
  video.onloadedmetadata = () => {
    video.currentTime = Number.isFinite(video.duration) ? video.duration * 0.64 : 0.1
  }
  video.onseeked = () => {
    const { videoWidth: w, videoHeight: h } = video
    if (!w || !h) return done(null)
    const scale = Math.min(1, 384 / Math.max(w, h))
    const frame = document.createElement('canvas')
    frame.width = Math.max(1, Math.round(w * scale))
    frame.height = Math.max(1, Math.round(h * scale))
    const ctx = frame.getContext('2d')
    if (!ctx) return done(null)
    try {
      ctx.drawImage(video, 0, 0, frame.width, frame.height)
      frame.toBlob(done, 'image/jpeg', 0.84)
    } catch {
      done(null)
    }
  }
  video.preload = 'auto'
  video.src = src
}

function drawNext() {
  for (const [src, job] of posterJobs) {
    if (decoding >= 3) break
    if (job.running) continue
    job.running = true
    decoding++
    decodePoster(src, (blob) => {
      decoding--
      posterJobs.delete(src)
      if (blob) {
        if (posters.size >= 96) posters.delete(posters.keys().next().value!)
        posters.set(src, blob)
      }
      for (const draw of job.subscribers) draw(blob)
      drawNext()
    })
  }
}

function subscribePoster(src: string, draw: DrawPoster) {
  const image = posters.get(src)
  if (image) {
    draw(image)
    return
  }
  const job = posterJobs.get(src) ?? { running: false, subscribers: new Set<DrawPoster>() }
  job.subscribers.add(draw)
  posterJobs.set(src, job)
  drawNext()
  return () => {
    job.subscribers.delete(draw)
    if (!job.running && !job.subscribers.size) posterJobs.delete(src)
  }
}

function VideoThumb({ src }: { src: string }) {
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const el = ref.current!
    let url: string | undefined
    let cancel: (() => void) | undefined
    function clear() {
      cancel?.()
      cancel = undefined
      if (url) URL.revokeObjectURL(url)
      url = undefined
      el.removeAttribute('src')
      delete el.dataset.failed
    }
    const observer = new IntersectionObserver((entries) => {
      clear()
      if (entries.at(-1)?.isIntersecting)
        cancel = subscribePoster(src, (blob) => {
          if (!blob) {
            el.dataset.failed = 'true'
            return
          }
          url = URL.createObjectURL(blob)
          el.src = url
        })
    })
    observer.observe(el)
    return () => {
      observer.takeRecords()
      observer.disconnect()
      clear()
    }
  }, [src])
  return <img className="video-thumb" ref={ref} alt="" draggable={false} />
}
export function Thumb({ asset }: { asset?: Asset }) {
  if (!asset) return <CircleAlert />
  if (asset.kind === 'image') return <img draggable={false} src={asset.url} alt={asset.title} />
  if (asset.kind === 'audio') return <AudioLines />
  return <VideoThumb src={asset.url} />
}
function PreviewClip({ asset }: { asset: Asset }) {
  const ref = useRef<HTMLVideoElement>(null)
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  useEffect(() => {
    const video = ref.current
    if (!video) return
    video.src = asset.url
    return () => {
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }, [asset.url, reduced])
  if (reduced) return <Thumb asset={asset} />
  return <video ref={ref} className="take-motion" muted autoPlay loop playsInline />
}
function MediaBody({ asset, peek, children }: { asset: Asset; peek?: ShotVersion; children?: ReactNode }) {
  const { open } = useContext(Studio)
  const preview = () => open({ type: 'media', id: peek?.asset.id || asset.id })
  const [hover, watch] = useState(false)
  const play = asset.kind === 'video' && hover
  return asset.kind === 'audio' ? (
    <div className="audio-preview">
      <AudioLines size={44} />
      <audio src={asset.url} className="nodrag" controls />
    </div>
  ) : (
    <div
      className="art"
      onDoubleClick={preview}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse' && asset.kind === 'video') watch(true)
      }}
      onPointerLeave={() => watch(false)}
    >
      {peek && !peek.current ? (
        <PreviewClip asset={peek.asset} />
      ) : play ? (
        <PreviewClip asset={asset} />
      ) : (
        <Thumb asset={asset} />
      )}
      {children}
      {asset.kind === 'video' && (
        <Button className="play" title={t('播放视频', 'Play video')} onClick={preview}>
          <Play fill="currentColor" />
        </Button>
      )}
      <span className="meta">
        {asset.kind === 'video' ? timeText((peek?.asset || asset).duration) : sizeText(asset)}
      </span>
      <Button title={t('放大预览', 'Expand preview')} className="enlarge" onClick={preview}>
        <Maximize2 />
      </Button>
    </div>
  )
}
export function Prompt({ id, large = false }: { id: string; large?: boolean }) {
  const { graph, assets, runs, edit, open, catalog } = useContext(Studio)
  // React Flow can render the previous node once while reconciling a delete or undo.
  const value = graph.nodes.find((n) => n.id === id)?.data.prompt || ''
  const refs = inputs(graph, id, assets, runs).filter((r) => r.kind !== 'text')
  const overlay = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const [at, show] = useState(false)
  const [mention, point] = useState<ReturnType<typeof mentionAt>>()
  const matches = mention
    ? catalog.filter((entry) => entry.name.toLowerCase().includes(mention.query.toLowerCase())).slice(0, 5)
    : []
  function library(query = '', entryId?: string, match = mention) {
    const el = field.current
    const position = el?.selectionStart ?? value.length
    const target = match || {
      text: value.slice(position, el?.selectionEnd ?? position),
      start: position,
      end: el?.selectionEnd ?? position,
    }
    point(undefined)
    show(false)
    open({ type: 'catalog', id, entryId, query, mention: target })
  }
  function insert(text: string) {
    const el = field.current!
    const start = el.selectionStart,
      end = el.selectionEnd
    edit(id, { prompt: value.slice(0, start) + text + value.slice(end) })
    show(false)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + text.length, start + text.length)
    })
  }
  return (
    <div className={'prompt-box nodrag nopan nowheel ' + (large ? 'big' : '')}>
      <div className="highlight" ref={overlay} aria-hidden>
        {value.split(/(【缺少(?:图|视频|音频)\d+】|(?:图|视频|音频)\d+)/g).map((part, i) =>
          i % 2 ? (
            <span className={refs.some((r) => r.label === part) ? 'token' : 'unbound'} key={i}>
              {part}
            </span>
          ) : (
            part
          ),
        )}
        {'\n'}
      </div>
      <textarea
        ref={field}
        spellCheck={false}
        aria-label={t('提示词', 'Prompt')}
        placeholder={t(
          '描述画面、镜头运动与声音，输入 @ 引用角色或场景…',
          'Describe the shot, movement and sound. Type @ for characters or scenes…',
        )}
        value={value}
        onScroll={(e) => {
          overlay.current!.scrollTop = e.currentTarget.scrollTop
        }}
        onChange={(e) => {
          show(false)
          point(mentionAt(e.target.value, e.target.selectionStart))
          edit(id, { prompt: e.target.value }, true)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if ((at || mention) && e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            point(undefined)
            show(false)
          }
          if (mention && !e.ctrlKey && !e.metaKey && e.key === 'Enter' && matches.length) {
            e.preventDefault()
            e.stopPropagation()
            library(matches[0].name, matches[0].id)
          }
        }}
        onBlur={(e) => {
          if (!e.currentTarget.closest('.prompt-box')?.contains(e.relatedTarget)) {
            point(undefined)
            show(false)
          }
        }}
        onClick={() => point(undefined)}
      />
      <div className="prompt-tools">
        <Button
          title={t('插入素材编号', 'Insert reference')}
          onClick={() => {
            point(undefined)
            show(!at)
          }}
        >
          <AtSign />
        </Button>
        <button
          type="button"
          className="preset-open"
          title={t('保存和插入提示词预设', 'Save and insert prompts')}
          onClick={() => {
            show(false)
            point(undefined)
            open({ type: 'presets', id, preset: presetTarget(value, field.current) })
          }}
        >
          <BookMarked />
          {t('提示词库', 'Presets')}
        </button>
        {(at || mention) && (
          <div className="at-menu" onMouseDown={(e) => e.preventDefault()} onMouseLeave={() => show(false)}>
            {matches.map((entry) => (
              <button key={entry.id} onClick={() => library(entry.name, entry.id)}>
                @{entry.name} · {entry.category} · {entry.items.length}{' '}
                {t('份', entry.items.length === 1 ? 'item' : 'items')}
              </button>
            ))}
            <button className="catalog-link" onClick={() => library(mention?.query)}>
              {t('打开项目资产 · 角色 / 场景', 'Open project assets · Characters and scenes')}
            </button>
            {at &&
              refs.map((r) => (
                <button key={r.source} onClick={() => insert(r.label)}>
                  {r.label} · {r.title}
                </button>
              ))}
          </div>
        )}
        <span>
          {value.length} {t('字', value.length === 1 ? 'char' : 'chars')}
        </span>
        {!large && (
          <Button title={t('展开提示词', 'Expand prompt')} onClick={() => open({ type: 'prompt', id })}>
            <Maximize2 />
          </Button>
        )}
      </div>
    </div>
  )
}
function useTask(id?: string) {
  const { runs, attempt, offline } = useContext(Studio)
  const run = id ? nodeRun(runs, id, attempt) : undefined
  const info = run && describeRun(run, offline)
  return {
    run,
    info,
    review: needsReview(run),
    percent: info?.progress === undefined ? '' : ' ' + info.progress + '%',
    local: !!run && run === attempt,
  }
}

function audioLength(seconds?: number) {
  return seconds ? seconds + t(' 秒', ' s') : t('随音频', 'Audio')
}

function draftAudioLength(protocol: string | undefined, refs: ReturnType<typeof inputs>) {
  const tracks = refs.flatMap((r) => (r.kind === 'audio' && r.asset ? [r.asset] : []))
  return audioLength(audioSeconds(protocol, { files: tracks }, tracks))
}

export function renderDuration(
  { protocol, input, audioSeconds: stored }: Pick<Run, 'protocol' | 'input' | 'audioSeconds'>,
  assets: Asset[],
) {
  return usesVideoField(protocol, 'duration')
    ? input.duration + t(' 秒', ' s')
    : audioLength(stored ?? audioSeconds(protocol, input, assets))
}

export function renderResolution(protocol?: string, resolution?: string) {
  const value = videoResolution(protocol, { resolution })
  return value === 'Auto' ? t('自动', 'Auto') : value || '768p'
}

export function renderRatio(protocol: string | undefined, ratio?: string) {
  return usesVideoField(protocol, 'ratio') ? ratio : t('跟随首帧', 'First frame')
}

export function referenceRoles(
  protocol: string | undefined,
  kinds: (string | undefined)[],
  background?: boolean,
) {
  const vendor = providerFor(protocol)
  let audio = 0,
    image = 0
  const single = kinds.filter((k) => k !== 'text').length === 1
  const imageCount = kinds.filter((k) => k === 'image').length
  const hasBackground = protocol === msr && ltxBackgroundEnabled(imageCount, background)
  return kinds.map((kind) => {
    if (protocol === msr) {
      if (kind === 'image') {
        image++
        if (hasBackground && image === imageCount) return t('背景', 'Backdrop')
        return image <= 4 ? t('主体 ', 'Subject ') + image : t('超出上限', 'Over limit')
      }
      if (kind === 'audio') {
        audio++
        if (audio > 2) return t('超出上限', 'Over limit')
        if (audio > imageCount - Number(hasBackground)) return t('缺主体 ', 'Missing ') + audio
        return t('音色 ', 'Voice ') + audio
      }
      if (kind === 'video') return t('不支持', 'Invalid')
    }
    if (vendor?.referenceVideos && kind !== 'text') {
      if (kind === 'audio') return t('声音参考', 'Sound')
      if (kind === 'video') return t('视频参考', 'Video')
      return single && protocol !== 'xyq' ? t('首帧', 'First') : t('图像参考', 'Image')
    }
    if (vendor?.maxAudio === 2 && kind === 'audio')
      return [t('左先说', 'Left · 1'), t('右后说', 'Right · 2')][audio++]
    if (vendor?.family === 'ltx' && kind === 'image') return [t('首帧', 'First'), t('尾帧', 'Last')][image++]
  })
}

function referenceGuide(protocol: string | undefined, count: number) {
  const vendor = providerFor(protocol)
  if (protocol === msr)
    return [
      t('多图 / 音色', 'Images & voices'),
      t('连接 1–5 张图，可选两段音色参考', 'Use 1–5 images and up to two optional voices'),
    ]
  if (!vendor)
    return [
      t('参考素材', 'References'),
      t('可直接拖入或粘贴，还可搭配音频', 'Drop or paste media, including audio'),
    ]
  if (protocol === 'xyq')
    return [
      t('图像 / 视频 / 音频', 'Image / video / audio'),
      t(
        '可用纯文本或混合参考，所选文件将上传至小云雀。',
        'Use text or mixed references. Files upload to Xiaoyunque.',
      ),
    ]
  if (vendor.referenceVideos)
    return [
      t('图像 / 视频 / 音频', 'Image / video / audio'),
      t(
        '可选参考。纯文本也可生成，单图用作首帧。',
        'Optional. Use text only, one first frame or mixed media.',
      ),
    ]
  if (vendor.maxAudio === 2)
    return [
      t('双人图 + 左右配音', 'Pair + L/R audio'),
      t(
        '一张双人图和两段音频，先左后右，可拖动交换',
        'One photo, two clips. Left speaks first. Drag to swap.',
      ),
    ]
  if (vendor.maxAudio)
    return [
      t('首帧 + 配音', 'Image + audio'),
      vendor.family === 'ltx'
        ? t('一张首帧和一段音频，可添加尾帧', 'First frame and audio, optional last frame')
        : t('一张人物图和一段音频', 'One portrait and one audio clip'),
    ]
  if (vendor.family === 'ltx')
    return [
      t('首帧和可选尾帧', 'First + optional last'),
      t('第一张图作为首帧，可选第二张图作为尾帧', 'Add a first frame and an optional last frame'),
    ]
  if (protocol === 'hailuo')
    return [
      t('首帧图片', 'First frame'),
      t('需要一张首帧，画幅跟随原图', 'One image is required and sets the aspect ratio'),
    ]
  return [
    count < 1
      ? t('可选图片', 'Optional images')
      : count === 1
        ? t('首帧图片', 'First frame')
        : protocol === 'siliconflow'
          ? t('首尾帧图片', 'First & last frames')
          : t('多图参考', 'Image references'),
    t('不添加图片时使用文生视频', 'Leave empty for text to video'),
  ]
}

export const speakerOrder = t(
  '第一段音频由左侧人物先说，第二段由右侧人物接着说。调整音频顺序可交换配音。',
  'The person on the left speaks first, followed by the person on the right. Reorder the audio clips to swap voices.',
)

export function Generate({ id, data, expanded = false }: { id: string; data: Info; expanded?: boolean }) {
  const { assets, runs, graph, open, edit, order, disconnect, generate, busy, shotRoute, chooseShot } =
    useContext(Studio)
  const {
    model,
    protocol,
    videoModel,
    videoConnection,
    limits,
    selectionTitle,
    videoExternal,
    error,
    pinned,
  } = shotRoute(id)
  const chooseVideo = () => chooseShot(id)
  const refs = inputs(graph, id, assets, runs)
  const { badge } = videoDescriptor(protocol)
  const provider = providerFor(protocol)
  const ltx = protocol === msr
  const resolution = ltx ? data.ltxResolution : data.resolution
  const imageCount = ltx ? refs.filter((ref) => ref.kind === 'image').length : 0
  const mode = resolveMode(protocol, data.videoMode, refs)
  const sourceTiming = protocol === 'happywan' && mode === 'edit'
  const sourceRatio = protocol === 'happywan' && ['edit', 'extend'].includes(mode)
  const useRatio =
    usesVideoField(protocol, 'ratio') &&
    !sourceRatio &&
    !(protocol === 'happywan' && ['first', 'frames'].includes(mode))
  const useDuration = usesVideoField(protocol, 'duration') && !sourceTiming
  const cloudHelp = provider
    ? t('云端模型控制步数', 'The provider controls inference steps') +
      (provider.seed ? '' : t('，不发送种子', '. Seed is omitted.'))
    : ''
  const count = refs.filter((ref) => ref.kind !== 'text').length
  const [, hint] = referenceGuide(protocol, count)
  const roles = cardRoles(protocol, data, refs)
  const usage = modeName(mode, language === 'en')
  const input = assemble(graph, id, assets, runs, protocol)
  const invalid = error || videoProblem({ ...input, prompt: input.prompt || '…' }, assets, protocol, limits)
  const conflict =
    invalid && !invalid.startsWith('请填写提示词') && !(count === 0 && !data.prompt?.trim() && !error)
      ? statusLabel(invalid)
      : ''
  const { info, review, percent } = useTask(id)
  const waiting = info?.running
  const params = () => open({ type: 'params', id })
  const invalidRatio = useRatio && !!data.ratio && !limits.ratios.includes(data.ratio)
  const invalidDuration = useDuration && !!data.duration && !limits.durations.includes(data.duration)
  const incompatible =
    invalidRatio ||
    invalidDuration ||
    (!!resolution &&
      usesVideoField(protocol, 'resolution') &&
      !(limits.resolutions ?? resolutionsFor(protocol, videoModel)).includes(resolution)) ||
    (usesVideoField(protocol, 'steps') &&
      data.steps !== undefined &&
      (data.steps < limits.minSteps || data.steps > limits.maxSteps))
  const unsupported = t('参数与模型不兼容，点击调整', 'Unsupported settings. Choose a supported value.')
  const [drag, setDrag] = useState<number>()
  return (
    <div className="gen-body nodrag nopan">
      <button
        className="model"
        data-pinned={pinned || undefined}
        onClick={chooseVideo}
        data-cloud={videoExternal || undefined}
        title={selectionTitle}
        aria-label={selectionTitle}
        aria-haspopup="dialog"
      >
        {videoExternal ? <Cloud /> : ltx ? <Server /> : <MiniLogo />}
        <strong>{model}</strong>
        <span className="shot-scope">{pinned ? t('固定', 'Pinned') : t('默认', 'Default')}</span>
        <span className="small-tag">
          {protocol === 'xyq' && videoConnection ? (
            <XyqBadge connection={videoConnection} />
          ) : videoExternal ? (
            t('外部 · 可能计费', 'External · Billable')
          ) : (
            t(badge[0], badge[1])
          )}
        </span>
        <ChevronDown size={15} />
      </button>
      <div className="section-line">
        <button
          className="shot-mode"
          onClick={chooseVideo}
          title={t('选择生成模式和素材角色', 'Choose mode and roles')}
        >
          {usage}
          <ChevronDown />
        </button>{' '}
        <span className="count" title={hint}>
          {provider || ltx ? count : refs.length}
        </span>
        {expanded && (
          <button className="quick-add-ref tm-private" onClick={() => open({ type: 'catalog', id })}>
            {t('@ 资产', '@ Assets')}
          </button>
        )}
        {expanded && refs.length > 0 && (
          <button className="quick-add-ref" onClick={() => open({ type: 'assets', id })}>
            <Plus />
            {t('添加', 'Add')}
          </button>
        )}
        <button onClick={() => open({ type: 'context', id })}>
          <Layers3 size={14} /> {t('查看上下文', 'Inputs')}
        </button>
      </div>
      <div className="refs nowheel">
        {refs.map((r, i) => {
          const role = roles[i]
          const duration = r.kind === 'audio' && (ltx || provider?.maxAudio) && r.asset?.duration
          return (
            <div
              className={'ref ' + (drag === i ? 'dragging' : '')}
              key={r.source}
              draggable
              onDragStart={(e) => {
                e.stopPropagation()
                e.dataTransfer.setData('text/ref', String(i))
                setDrag(i)
              }}
              onDragEnd={() => setDrag(undefined)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                if (drag !== undefined) {
                  e.stopPropagation()
                  e.preventDefault()
                  order(id, drag, i)
                  setDrag(undefined)
                }
              }}
              title={[
                r.label,
                r.title,
                role,
                duration && +duration.toFixed(2) + ' s',
                ltx && duration && duration > 5 && t('只取前 5 秒', 'First 5 s only'),
                t('拖动排序，编号会重新分配', 'Drag to reorder and renumber'),
              ]
                .filter(Boolean)
                .join(' · ')}
            >
              <button
                onClick={() =>
                  r.asset ? open({ type: 'media', id: r.asset.id }) : open({ type: 'context', id })
                }
              >
                {r.kind === 'text' ? <Type /> : <Thumb asset={r.asset} />}
                <small>{role || r.label}</small>
              </button>
              <Button title={t('移除', 'Remove ') + r.label} onClick={() => disconnect(r.source, id)}>
                <X />
              </Button>
            </div>
          )
        })}
        <Button
          className={'plus-ref' + (expanded && !refs.length ? ' empty-ref' : '')}
          title={t('添加参考素材', 'Add reference')}
          onClick={() => open({ type: 'assets', id })}
        >
          <Plus />
          {expanded && !refs.length && (
            <span>
              {ltx
                ? t('添加参考图片', 'Add reference images')
                : provider?.maxAudio
                  ? t('添加图片和音频', 'Add images and audio')
                  : provider?.referenceVideos
                    ? t('添加参考素材', 'Add references')
                    : provider
                      ? t('添加图片', 'Add images')
                      : t('添加图片或视频', 'Add images or video')}
              <small>{hint}</small>
            </span>
          )}
        </Button>
      </div>
      <div className="section-line">
        {t('提示词', 'Prompt')}
        {ltx && imageCount >= 2 && imageCount <= 5 && (
          <label
            className="msr-background"
            title={t(
              '调整图片顺序时，背景始终使用最后一张图。',
              'The last image after reordering supplies the background.',
            )}
          >
            <input
              type="checkbox"
              checked={ltxBackgroundEnabled(imageCount, data.ltxBackground)}
              disabled={imageCount === 5}
              onChange={(e) => edit(id, { ltxBackground: e.target.checked })}
            />
            {imageCount === 5
              ? t('图 5 自动作背景', 'Image 5 is the background')
              : t('末图作背景', 'Last image as background')}
          </label>
        )}
      </div>
      <Prompt id={id} />
      <div className="parameters">
        {!useRatio ? (
          <button
            onClick={params}
            title={
              sourceRatio
                ? t('沿用原始视频画幅', 'Uses source aspect ratio')
                : t('画幅跟随首帧图片', 'Uses the first image’s aspect ratio')
            }
          >
            <RectangleHorizontal />
            {sourceRatio ? t('随原片', 'Source') : t('随首帧', 'Auto')}
          </button>
        ) : (
          <label data-unsupported={invalidRatio || undefined} title={invalidRatio ? unsupported : undefined}>
            <RectangleHorizontal />
            {data.ratio}
            <ChevronDown />
            <select
              aria-label={t('画幅比例', 'Aspect ratio')}
              value={data.ratio}
              onChange={(e) => edit(id, { ratio: e.target.value })}
            >
              {invalidRatio && <option disabled>{data.ratio}</option>}
              {limits.ratios.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
        )}
        {useDuration ? (
          <label
            data-unsupported={invalidDuration || undefined}
            title={invalidDuration ? unsupported : undefined}
          >
            <Clock3 />
            {data.duration} s<ChevronDown />
            <select
              aria-label={t('视频时长', 'Duration')}
              value={data.duration}
              onChange={(e) => edit(id, { duration: Number(e.target.value) })}
            >
              {invalidDuration && (
                <option disabled value={data.duration}>
                  {data.duration} s
                </option>
              )}
              {limits.durations.map((n) => (
                <option key={n} value={n}>
                  {n} {t('秒', 's')}
                </option>
              ))}
            </select>
          </label>
        ) : sourceTiming ? (
          <button onClick={params} title={t('沿用原视频时长', 'Uses source duration')}>
            <Film />
            {refs.find((r) => r.kind === 'video')?.asset?.duration
              ? refs.find((r) => r.kind === 'video')!.asset!.duration + ' s'
              : t('随原片', 'Source')}
          </button>
        ) : (
          <button
            onClick={params}
            title={
              provider?.maxAudio === 2 ? speakerOrder : t('时长由配音决定', 'Duration follows the audio')
            }
          >
            <AudioLines />
            {draftAudioLength(protocol, refs)}
          </button>
        )}
        <button
          onClick={params}
          title={
            ltx
              ? msrQuality(resolution) + ' · 24 fps'
              : cloudHelp || t('短边 768 像素，24 fps', '768 px short edge, 24 fps')
          }
        >
          <Scan />
          {renderResolution(protocol, resolution)}
        </button>
        <Button
          title={incompatible ? unsupported : t('生成参数', 'Render settings')}
          className={incompatible ? 'settings-warning' : ''}
          onClick={params}
        >
          {incompatible ? <CircleAlert /> : <SlidersHorizontal />}
        </Button>
      </div>
      {conflict && !waiting && (
        <button
          className="shot-issue"
          title={conflict}
          onClick={error ? chooseVideo : incompatible ? params : () => open({ type: 'context', id })}
        >
          <CircleAlert size={13} />
          <span>{conflict}</span>
        </button>
      )}
      <button
        className="primary generate"
        aria-label={
          waiting
            ? statusLabel(info.title)
            : review
              ? t('核对上次任务', 'Check last job')
              : conflict
                ? t('检查镜头', 'Check shot')
                : t('生成视频', 'Generate video')
        }
        aria-busy={waiting}
        data-tone={waiting || review ? info?.tone : undefined}
        onClick={() =>
          conflict && !review
            ? error
              ? chooseVideo()
              : incompatible
                ? params()
                : open({ type: 'context', id })
            : generate(id)
        }
        disabled={!!busy}
        title={
          waiting || review
            ? statusLabel(info?.hint)
            : busy
              ? t(
                  '当前工作区一次生成一个镜头，请等待或查看队列',
                  'Only one shot can render at a time. Wait or check the queue.',
                )
              : conflict || t('生成视频 ⌘ + Enter', 'Generate video ⌘ + Enter')
        }
      >
        {info && (waiting || review) ? (
          <>
            <TaskIcon info={info} />
            {waiting ? statusLabel(info.title) + percent : t('核对上次任务', 'Check last job')}
          </>
        ) : conflict ? (
          <>
            <CircleAlert size={17} />
            {t('检查镜头', 'Check shot')}
          </>
        ) : (
          <>
            <Sparkles size={18} fill="currentColor" />
            {busy ? t('其他任务处理中', 'Another job is running') : t('生成视频', 'Generate video')}
            <kbd>
              ⌘ <CornerDownLeft size={13} />
            </kbd>
          </>
        )}
      </button>
    </div>
  )
}
const takeDate = new Intl.DateTimeFormat(t('zh-CN', 'en-GB'), {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const takeFacts = (v: ShotVersion) => {
  if (!v.run || v.run.sourceOnly) return t('导入原片', 'Imported')
  const provider = providerFor(v.run.protocol)
  return [
    v.run.model || provider?.name,
    provider?.seed === false ? undefined : t('种子 ', 'Seed ') + v.run.input.seed,
    takeDate.format(v.run.created),
  ]
    .filter(Boolean)
    .join(' · ')
}

function TakeDetails({
  versions,
  selected,
  peek,
  choose,
}: {
  versions: ShotVersion[]
  selected?: ShotVersion
  peek?: ShotVersion
  choose: (v: ShotVersion) => void
}) {
  if (peek) {
    const same = !peek.current && selected?.asset.id === peek.asset.id
    const seed =
      selected?.run?.sourceOnly || providerFor(selected?.run?.protocol)?.seed === false
        ? undefined
        : selected?.run?.input.seed
    const previewModel = providerFor(peek.run?.protocol)
    return (
      <div className="take-details">
        <span className="take-peek">
          {takeLabel(peek.label)} · {peek.current ? t('使用中', 'Active') : t('预览', 'Preview')}
        </span>
        {!peek.current && selected && (
          <span className="take-current-note">
            {same
              ? t(`与 ${selected.label} 文件相同`, `Same as ${takeLabel(selected.label)}`)
              : t('当前 ', 'Active ') + takeLabel(selected.label)}
          </span>
        )}
        <div className="take-facts">
          {peek.run && !peek.run.sourceOnly ? (
            <>
              {previewModel?.seed === false ? (
                <span title={peek.run.model}>{previewModel.name}</span>
              ) : (
                <span>
                  {t('种子', 'Seed')}{' '}
                  {seed !== undefined && seed !== peek.run.input.seed && <em>{seed} → </em>}
                  {peek.run.input.seed}
                </span>
              )}
              <span>{takeDate.format(peek.run.created)}</span>
            </>
          ) : (
            <span>{t('导入原片 · 无生成参数', 'Imported · No render settings')}</span>
          )}
        </div>
      </div>
    )
  }
  if (versions.length < 2 && !selected?.finalized) return null
  return (
    <label
      className="take-picker nodrag nopan nowheel"
      onDoubleClick={(e) => e.stopPropagation()}
      title={t('切换成片版本，查看模型和生成时间', 'Switch takes and inspect model and render time')}
    >
      {takeLabel(selected?.label) || t('选版', 'Takes')}{' '}
      <span>
        {selected?.finalized
          ? t('已定稿', 'Final')
          : t('共 ' + versions.length + ' 版', versions.length + ' takes')}
      </span>
      <ChevronDown />
      <select
        aria-label={t('切换成片版本', 'Switch takes')}
        value={selected?.id || ''}
        onChange={(e) => {
          const v = versions.find((v) => v.id === e.target.value)
          if (v) choose(v)
        }}
      >
        {!selected && (
          <option value="" disabled>
            {t('请选择成片', 'Choose a take')}
          </option>
        )}
        {versions.map((v) => (
          <option key={v.id} value={v.id}>
            {v.favorite ? '★ ' : ''}
            {takeLabel(v.label)}
            {v.finalized ? t(' · 定稿', ' · Final') : ''} · {takeFacts(v)}
            {v.current ? t(' · 使用中', ' · Active') : ''}
          </option>
        ))}
      </select>
    </label>
  )
}

function TakeBar({
  choose,
  owner,
  versions,
  preview,
}: {
  choose: (v: ShotVersion) => void
  owner: string
  versions: ShotVersion[]
  preview: (value?: ShotVersion) => void
}) {
  const { generate, busy } = useContext(Studio)
  const { info, review } = useTask(owner)
  const rail = useRef<HTMLDivElement>(null)
  const current = versions.findIndex((v) => v.current)
  const many = versions.length > 4
  function reveal(index: number) {
    const wrap = rail.current
    const active = wrap?.children[index] as HTMLButtonElement | undefined
    if (!active || !wrap) return
    if (active.offsetLeft < wrap.scrollLeft) wrap.scrollLeft = active.offsetLeft
    else if (active.offsetLeft + active.offsetWidth > wrap.scrollLeft + wrap.clientWidth)
      wrap.scrollLeft = active.offsetLeft + active.offsetWidth - wrap.clientWidth
  }
  useEffect(() => reveal(current), [current, many])
  return (
    <div className="take-bar nodrag nopan nowheel" onMouseLeave={() => preview()}>
      {many && (
        <Button
          title={t('上一版本', 'Previous take')}
          disabled={current <= 0}
          onClick={() => choose(versions[current - 1])}
        >
          <ChevronLeft />
        </Button>
      )}
      <div
        className="take-rail"
        role="group"
        aria-label={t('成片版本', 'Takes')}
        aria-description={t(
          '左右键预览，回车采用，Esc 取消预览',
          'Arrow keys to preview, Enter to use, Esc to cancel',
        )}
        ref={rail}
        onWheel={(e) => {
          if (!e.deltaX && !e.ctrlKey && !e.metaKey) e.currentTarget.scrollLeft += e.deltaY
        }}
      >
        {versions.map((v, index) => (
          <button
            key={v.id}
            className="take-chip"
            aria-pressed={v.current}
            aria-description={takeFacts(v)}
            tabIndex={index === Math.max(current, 0) ? 0 : -1}
            title={
              takeLabel(v.label) +
              (v.current
                ? t(' · 正在使用', ' · Active')
                : t(' · 点击使用，悬停预览', ' · Click to use or hover to preview'))
            }
            onMouseEnter={() => preview(v)}
            onMouseLeave={() => preview()}
            onFocus={(e) => {
              if (e.currentTarget.matches(':focus-visible')) preview(v)
            }}
            onBlur={() => preview()}
            onKeyDown={(e) => {
              if (e.ctrlKey || e.metaKey || e.altKey) return
              if (e.key === 'Enter' || e.key === ' ') {
                e.stopPropagation()
                return
              }
              const destinations: Record<string, number> = {
                ArrowLeft: Math.max(0, index - 1),
                ArrowRight: Math.min(versions.length - 1, index + 1),
                Home: 0,
                End: versions.length - 1,
                Escape: Math.max(current, 0),
              }
              const i = destinations[e.key]
              if (i === undefined) return
              e.preventDefault()
              e.stopPropagation()
              const button = rail.current?.children[i] as HTMLButtonElement | undefined
              button?.focus({ preventScroll: true })
              reveal(i)
              preview(e.key === 'Escape' ? undefined : versions[i])
            }}
            onClick={() => choose(v)}
          >
            {v.favorite ? '★ ' : ''}
            {takeLabel(v.label)}
            {v.finalized ? ' ✓' : ''}
          </button>
        ))}
      </div>
      {many && (
        <Button
          title={t('下一版本', 'Next take')}
          disabled={current >= versions.length - 1}
          onClick={() => choose(versions[current + 1])}
        >
          <ChevronRight />
        </Button>
      )}
      <button
        type="button"
        className="take-again"
        data-tone={info?.running || review ? info?.tone : undefined}
        aria-busy={info?.running}
        disabled={!!busy}
        title={
          info?.running || review
            ? statusLabel(info?.hint)
            : busy
              ? t('当前工作区已有其他任务，请查看生成动态', 'Another job is running. Check the status.')
              : t(
                  '按当前镜头的提示词和参数重新生成，保留已有版本',
                  'Render again with the current prompt and settings. Existing takes are kept.',
                )
        }
        onClick={() => generate(owner)}
      >
        {info && (info.running || review) ? (
          <>
            <TaskIcon info={info} />
            {info.running ? statusLabel(info.label) : t('核对任务', 'Check job')}
          </>
        ) : (
          <>
            <RotateCw />
            {t('重新生成', 'Regenerate')}
          </>
        )}
      </button>
    </div>
  )
}
function Result({ data, id }: { data: Info; id: string }) {
  const { takes, open, edit, assets } = useContext(Studio)
  const [previewId, setPreviewId] = useState<string>()
  const { run, info, percent, local } = useTask(data.owner)
  const take = takes.get(data.owner!)
  const versions = take?.versions || []
  const shown = take?.current
  const asset = shown?.asset
  const peek = previewId ? versions.find((v) => v.id === previewId) : undefined
  const visible = asset || peek?.asset
  const preview = (v?: ShotVersion) => setPreviewId(v?.id)
  function choose(v: ShotVersion) {
    preview()
    if (shown?.finalized) return open({ type: 'shot', id: data.owner, previewId: v.id })
    if (!v.current) edit(id, selectVersion(v.id))
  }
  const detailsOverlay = <TakeDetails versions={versions} selected={shown} peek={peek} choose={choose} />
  const history = () => open({ type: 'history', id: data.owner })
  const details = () => (local && !info?.running ? open({ type: 'context', id: data.owner }) : history())
  return (
    <>
      {visible ? (
        <MediaBody asset={visible} peek={peek}>
          {detailsOverlay}
        </MediaBody>
      ) : (
        <div className="empty-result">
          {detailsOverlay}
          {info && info.tone !== 'ok' ? (
            <>
              <TaskIcon info={info} />
              <strong>
                {info.running && info.tone === 'live' ? statusLabel(info.label) : statusLabel(info.title)}
                {percent}
              </strong>
              <TaskProgress info={info} />
              <span className="task-hint">
                {info.running && info.tone === 'live' && run
                  ? renderRatio(run.protocol, run.input.ratio) +
                    ' · ' +
                    renderDuration(run, assets) +
                    (usesVideoField(run.protocol, 'steps')
                      ? ' · ' + run.input.steps + t(' 步', ' steps')
                      : '') +
                    t('，完成后在这里播放', '. The video will play here.')
                  : statusLabel(info.hint)}
              </span>
              {!info.running && (
                <button className="warn-link nodrag" onClick={details}>
                  {local ? t('检查输入', 'Check inputs') : t('查看详情', 'Details')}
                </button>
              )}
            </>
          ) : (
            <>
              <Video />
              <span>
                {versions.length
                  ? t(
                      '快照中尚无成片，可在下方选择已有版本',
                      'No take in this snapshot. Choose a version below.',
                    )
                  : t('生成后在这里预览视频', 'Your video will appear here')}
              </span>
            </>
          )}
        </div>
      )}
      {!!versions.length && (
        <TakeBar choose={choose} owner={data.owner!} versions={versions} preview={preview} />
      )}
      <div className="result-footer nodrag">
        {info && info.tone !== 'ok' && asset ? (
          <button className="task-current" onClick={details} title={statusLabel(info.hint)}>
            {info.running
              ? t('正在显示 ', 'Showing ') +
                takeLabel(shown?.label) +
                ' · ' +
                (info.progress ? info.progress + '%' : t('查看进度', 'Progress'))
              : t('已保留 ', 'Kept ') +
                takeLabel(shown?.label) +
                ' · ' +
                (local ? t('检查输入', 'Check inputs') : t('查看详情', 'Details'))}
          </button>
        ) : (
          <span>
            {asset ? sizeText(asset) + (asset.duration ? '　·　' + timeText(asset.duration) : '') : 'MP4'}
          </span>
        )}
        <div className="spacer" />
        {asset && (
          <Button
            className="tm-private"
            title={t('视频取帧', 'Extract frame')}
            onClick={() => open({ type: 'frame', id: asset.id, owner: data.owner })}
          >
            <Camera />
          </Button>
        )}
        {asset && (
          <Button
            title={t('双版本对比', 'Compare takes')}
            onClick={() => open({ type: 'compare', id: data.owner })}
          >
            <Columns2 />
          </Button>
        )}
        <Button className="tm-private" title={t('版本记录', 'Take history')} onClick={history}>
          <History />
        </Button>
        <Button
          title={t('下载视频', 'Download video')}
          disabled={!asset}
          onClick={() => shown && downloadTake(data.title, shown)}
        >
          <ArrowDownToLine />
        </Button>
      </div>
    </>
  )
}
function Shot({ id, data }: { id: string; data: Info }) {
  const { graph, assets, runs, open, shotRoute } = useContext(Studio)
  const { protocol } = shotRoute(id)
  const refs = inputs(graph, id, assets, runs)
  const photos = refs.filter((r) => r.kind === 'image')
  const { info, percent } = useTask(id)
  const show = () => open({ type: 'shot', id })
  const lines = (data.prompt || '').split('\n')
  return (
    <div className="story-body">
      <button
        className="story-cover nodrag"
        onClick={show}
        title={t('编辑分镜、台词和参考素材', 'Edit storyboard, dialogue and references')}
      >
        <Thumb asset={photos[0]?.asset || refs[0]?.asset} />
        <span className="draft-tag" data-tone={info?.tone}>
          {info ? (
            <>
              <TaskIcon info={info} />
              {statusLabel(info.label)}
              {percent}
            </>
          ) : (
            t('分镜草稿', 'Draft')
          )}
        </span>
        <span className="ref-stack">
          {photos.slice(1, 4).map((p) => (
            <Thumb key={p.source} asset={p.asset} />
          ))}
        </span>
      </button>
      <button className="story-copy nodrag" onClick={show}>
        {lines[2] || lines[1] || lines[0] || t('点击编辑提示词', 'Click to edit prompt')}
      </button>
      <div className="story-actions">
        <button
          className="nodrag"
          title={t('查看上下文', 'Inspect inputs')}
          onClick={() => open({ type: 'context', id })}
        >
          {renderRatio(protocol, data.ratio)} ·{' '}
          {usesVideoField(protocol, 'duration') ? data.duration + 's' : draftAudioLength(protocol, refs)} ·{' '}
          {refs.length} {t('参考', refs.length === 1 ? 'ref' : 'refs')}
        </button>
        <button className="nodrag" onClick={show} aria-label={t('编辑 ', 'Edit ') + data.title}>
          <PencilLine />
          {t('编辑', 'Edit')}
        </button>
      </div>
    </div>
  )
}
export function StudioNode({ data, id, selected }: NodeProps<Card>) {
  const { assets, graph, edit, options, open, runs, takes, images } = useContext(Studio)
  const take = data.owner ? takes.get(data.owner) : undefined
  const Icon = icons[data.kind]
  const asset = getAsset(assets, data.assetId)
  const refs = graph.edges.filter((e) => e.target === id)
  const update = useUpdateNodeInternals()
  const previous = useRef(refs.length)
  useEffect(() => {
    if (refs.length !== previous.current) update(id)
    previous.current = refs.length
  }, [id, refs.length, update])
  const completed = data.kind === 'result' && (output(data, runs) || data.assetId)
  const { info, percent, local } = useTask(data.kind === 'generate' ? id : data.owner)
  const showTask = info && info.tone !== 'ok' && !data.shot && (data.kind === 'result' || !info.running)
  return (
    <article
      data-marker={data.marker?.color}
      data-tone={showTask ? info.tone : undefined}
      className={
        'card ' +
        data.kind +
        (selected ? ' selected' : '') +
        (data.scene ? ' scene-card' : '') +
        (data.shot ? ' story-card' : '')
      }
    >
      <div className="node-head">
        <Icon size={18} />
        <strong
          title={t('双击重命名', 'Double-click to rename')}
          onDoubleClick={() => open({ type: 'rename', id })}
        >
          {data.title}
        </strong>
        {data.marker && (
          <button
            className="marker-chip nodrag"
            title={data.marker.label}
            onClick={() => open({ type: 'marker', id })}
          >
            {data.marker.label}
          </button>
        )}
        {data.usage && (
          <button className="ep-flag nodrag" onClick={() => open({ type: 'episode', id })}>
            {data.usage === 'trial' ? t('试验', 'Trial') : t('停用', 'Muted')}
          </button>
        )}
        {showTask ? (
          <button
            className="task-tag nodrag"
            onClick={() =>
              open({ type: local && !info.running ? 'context' : 'history', id: data.owner || id })
            }
            title={statusLabel(info.hint)}
          >
            {info.running ? <i /> : <TaskIcon info={info} />}
            {completed && info.running ? t('新版', 'New · ') : ''}
            {statusLabel(info.label)}
            {percent}
          </button>
        ) : take?.changes.length ? (
          <button
            className="take-modified nodrag"
            title={
              changeLabels(take.changes) +
              t('与当前成片不同，点击核对', ' · Changed since this take. Click to check.')
            }
            onClick={() => open({ type: 'context', id: data.owner })}
          >
            {t('输入已改', 'Changed')}
          </button>
        ) : (
          !!completed && (
            <span className="success">
              <i />
              {pinned(data, runs) ? t('已选版本', 'Selected take') : t('已完成', 'Done')}
            </span>
          )
        )}
        <div className="spacer" />
        {data.extracted && (
          <Button
            title={t(
              `查看取帧来源 · 第 ${data.extracted.index + 1} 帧`,
              `View source · Frame ${data.extracted.index + 1}`,
            )}
            onClick={() => open({ type: 'frame', id: data.extracted!.assetId, time: data.extracted!.time })}
          >
            <Camera />
          </Button>
        )}
        {data.scene && data.kind === 'text' && (
          <Button title={t('展开剧本', 'Expand script')} onClick={() => open({ type: 'script', id })}>
            <Maximize2 />
          </Button>
        )}
        {data.kind === 'generate' && !data.shot && (
          <Button title={t('打开镜头编辑器', 'Open shot editor')} onClick={() => open({ type: 'shot', id })}>
            <Maximize2 />
          </Button>
        )}
        {data.kind === 'generate' && (
          <Button
            className="tm-private"
            title={t('组合试片', 'Trial matrix')}
            onClick={() => open({ type: 'variants', id })}
          >
            <Dices />
          </Button>
        )}
        {data.kind === 'generate' && (
          <Button title={t('请求详情', 'Request details')} onClick={() => open({ type: 'context', id })}>
            <Braces />
          </Button>
        )}
        <Button title={t('节点选项', 'Node options')} onClick={(e) => options(e, id)}>
          <Ellipsis />
        </Button>
      </div>
      {data.kind === 'text' ? (
        <textarea
          className="note nodrag nowheel"
          value={data.text}
          aria-label={t('文本内容', 'Text')}
          placeholder={t('输入角色设定、场景或镜头描述…', 'Describe a character, scene or shot…')}
          onChange={(e) => edit(id, { text: e.target.value }, true)}
        />
      ) : data.kind === 'generate' ? (
        data.shot ? (
          <Shot id={id} data={data} />
        ) : (
          <Generate data={data} id={id} />
        )
      ) : data.kind === 'result' ? (
        <Result data={data} id={id} />
      ) : data.paint ? (
        <>
          {asset ? (
            <MediaBody asset={asset} />
          ) : (
            <button
              className="empty-result paint-placeholder nodrag"
              onClick={() => open({ type: 'paint', id })}
            >
              <ImageIcon />
              <span>{data.paint.prompt || t('描述你想生成的参考图', 'Describe a reference image')}</span>
            </button>
          )}
          <button className="paint-open nodrag" onClick={() => open({ type: 'paint', id })}>
            <span>
              {t('图像生成', 'Image generator')}
              {asset &&
                ' · V' +
                  (data.paint.versions.findIndex((v) => v.assetId === data.assetId) + 1) +
                  ' / ' +
                  data.paint.versions.length}
            </span>
            <strong>
              {images.labels[id] || (data.paint.job ? t('核对中', 'Checking') : t('打开', 'Open'))}
            </strong>
          </button>
        </>
      ) : asset ? (
        <MediaBody asset={asset} />
      ) : (
        <div className="empty-result">{t('素材不可用', 'Media unavailable')}</div>
      )}
      {data.kind === 'generate' &&
        Array.from({ length: Math.max(refs.length, 1) }, (_, i) => (
          <Handle
            key={i}
            type="target"
            id={'in' + i}
            position={data.shot ? Position.Bottom : Position.Left}
            style={{ [data.shot ? 'left' : 'top']: ((i + 1) / (Math.max(refs.length, 1) + 1)) * 100 + '%' }}
            title={t('连接素材或文本', 'Connect media or text')}
          />
        ))}
      {data.kind === 'result' && <Handle type="target" position={Position.Left} isConnectable={false} />}
      <Handle
        type="source"
        position={data.scene && data.kind === 'image' ? Position.Top : Position.Right}
        style={data.shot && !graph.edges.some((e) => e.source === id) ? { opacity: 0 } : undefined}
        isConnectable={data.kind !== 'generate'}
        title={
          data.kind === 'generate'
            ? t('生成结果', 'Output')
            : t(
                '拖到生成节点，或拖到空白处新建分支',
                'Drag to a generator or drop on the canvas to start a branch',
              )
        }
      />
    </article>
  )
}
