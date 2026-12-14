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
  Columns2,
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
  RectangleHorizontal,
  Clock3,
  History,
  Braces,
  LoaderCircle,
  CornerDownLeft,
  Layers3,
  CircleAlert,
  AtSign,
  Film,
} from 'lucide-react'
import { inputs, output } from '../shared/graph.mjs'
import {
  getAsset,
  isPending,
  timeText,
  sizeText,
  download,
  statuses,
  type Activity,
  type Asset,
  type Card,
  type Info,
  type Graph,
  type Overlay,
  type Run,
} from './model'

export type Actions = Activity & {
  model: string
  flush: () => Promise<number>
  graph: Graph
  edit: (id: string, patch: Partial<Info>, typing?: boolean) => void
  open: (panel: Overlay) => void
  options: (e: MouseEvent, id: string) => void
  generate: (id: string) => void
  disconnect: (from: string, to: string) => void
  order: (id: string, from: number, to: number) => void
  restoreShot: (run: Run) => void
}
export const Studio = createContext<Actions>(null!)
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
export function Thumb({ asset }: { asset?: Asset }) {
  if (!asset) return <CircleAlert />
  if (asset.kind === 'image') return <img draggable={false} src={asset.url} alt={asset.title} />
  if (asset.kind === 'audio') return <AudioLines />
  return (
    <video
      preload="metadata"
      muted
      playsInline
      src={asset.url + '#t=' + ((asset.duration || 0.2) * 0.64).toFixed(2)}
    />
  )
}
function MediaBody({ asset }: { asset: Asset }) {
  const { open } = useContext(Studio)
  const preview = () => open({ type: 'media', id: asset.id })
  return asset.kind === 'audio' ? (
    <div className="audio-preview">
      <AudioLines size={44} />
      <audio src={asset.url} className="nodrag" controls />
    </div>
  ) : (
    <div className="art" onDoubleClick={preview}>
      <Thumb asset={asset} />
      {asset.kind === 'video' && (
        <Button className="play" title="播放视频" onClick={preview}>
          <Play fill="currentColor" />
        </Button>
      )}
      <span className="meta">{asset.kind === 'video' ? timeText(asset.duration) : sizeText(asset)}</span>
      <Button title="放大预览" className="enlarge" onClick={preview}>
        <Maximize2 />
      </Button>
    </div>
  )
}
export function Prompt({ id, large = false }: { id: string; large?: boolean }) {
  const { graph, assets, runs, edit, open } = useContext(Studio)
  // React Flow can render the previous node once while reconciling a delete or undo.
  const value = graph.nodes.find((n) => n.id === id)?.data.prompt || ''
  const refs = inputs(graph, id, assets, runs).filter((r) => r.kind !== 'text')
  const overlay = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const [at, show] = useState(false)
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
        aria-label="提示词"
        placeholder="描述画面、镜头运动与声音…"
        value={value}
        onScroll={(e) => {
          overlay.current!.scrollTop = e.currentTarget.scrollTop
        }}
        onChange={(e) => edit(id, { prompt: e.target.value }, true)}
      />
      <div className="prompt-tools">
        <Button title="插入素材编号" disabled={!refs.length} onClick={() => show(!at)}>
          <AtSign />
        </Button>
        {at && (
          <div className="at-menu" onMouseLeave={() => show(false)}>
            {refs.map((r) => (
              <button key={r.source} onClick={() => insert(r.label)}>
                {r.label} · {r.title}
              </button>
            ))}
          </div>
        )}
        <span>{value.length} 字</span>
        {!large && (
          <Button title="展开提示词" onClick={() => open({ type: 'prompt', id })}>
            <Maximize2 />
          </Button>
        )}
      </div>
    </div>
  )
}
export function Generate({ id, data }: { id: string; data: Info }) {
  const { assets, runs, graph, open, edit, order, disconnect, generate, busy, model } = useContext(Studio)
  const refs = inputs(graph, id, assets, runs)
  const run = runs.find((r) => r.nodeId === id)
  const waiting = isPending(run)
  const params = () => open({ type: 'params', id })
  const [drag, setDrag] = useState<number>()
  return (
    <div className="gen-body nodrag nopan">
      <button className="model" onClick={() => open({ type: 'settings' })} title="查看连接状态">
        <MiniLogo />
        <strong title={model}>{model}</strong>
        <span className="small-tag">全参考</span>
        <ChevronDown size={15} />
      </button>
      <div className="section-line">
        参考素材 <span className="count">{refs.length}</span>
        <button onClick={() => open({ type: 'context', id })}>
          <Layers3 size={14} /> 查看上下文
        </button>
      </div>
      <div className="refs nowheel">
        {refs.map((r, i) => (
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
            title={r.title + ' · 拖动排序，编号会重新分配'}
          >
            <button
              onClick={() =>
                r.asset ? open({ type: 'media', id: r.asset.id }) : open({ type: 'context', id })
              }
            >
              {r.kind === 'text' ? <Type /> : <Thumb asset={r.asset} />}
              <small>{r.label}</small>
            </button>
            <Button title={'移除' + r.label} onClick={() => disconnect(r.source, id)}>
              <X />
            </Button>
          </div>
        ))}
        <Button className="plus-ref" title="添加参考素材" onClick={() => open({ type: 'assets', id })}>
          <Plus />
        </Button>
      </div>
      <div className="section-line">提示词</div>
      <Prompt id={id} />
      <div className="parameters">
        <label>
          <RectangleHorizontal />
          {data.ratio}
          <ChevronDown />
          <select
            aria-label="画幅比例"
            value={data.ratio}
            onChange={(e) => edit(id, { ratio: e.target.value })}
          >
            {['16:9', '9:16', '1:1', '4:3', '3:4'].map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <label>
          <Clock3 />
          {data.duration} s<ChevronDown />
          <select
            aria-label="视频时长"
            value={data.duration}
            onChange={(e) => edit(id, { duration: Number(e.target.value) })}
          >
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i} value={i + 4}>
                {i + 4} 秒
              </option>
            ))}
          </select>
        </label>
        <button onClick={params} title="短边 768 像素，24 fps">
          <Scan />
          768p
        </button>
        <Button title="生成参数" onClick={params}>
          <SlidersHorizontal />
        </Button>
      </div>
      <button
        className="primary generate"
        aria-label="生成视频"
        onClick={() => generate(id)}
        disabled={!!busy}
        title={busy ? '已有任务正在运行' : '生成视频 ⌘ + Enter'}
      >
        {waiting ? (
          <>
            <LoaderCircle className="spin" />
            {statuses[run!.status]}
          </>
        ) : (
          <>
            <Sparkles size={18} fill="currentColor" />
            生成视频
            <kbd>
              ⌘ <CornerDownLeft size={13} />
            </kbd>
          </>
        )}
      </button>
    </div>
  )
}
function Result({ data }: { data: Info }) {
  const { assets, runs, open } = useContext(Studio)
  const own = runs.filter((r) => r.nodeId === data.owner)
  const latest = own[0]
  const shown: Run | undefined = output(data, runs)
  const asset = getAsset(assets, shown?.assetId || data.assetId)
  const pending = isPending(latest)
  const history = () => open({ type: 'history', id: data.owner })
  const failure = latest && !pending && latest.status !== 'completed'
  return (
    <>
      {asset ? (
        <MediaBody asset={asset} />
      ) : (
        <div className="empty-result">
          {pending ? (
            <>
              <LoaderCircle className="spin" />
              <strong>
                {statuses[latest.status]} {latest.progress > 0 ? latest.progress + '%' : ''}
              </strong>
              <progress max="100" value={latest.progress || undefined} />
            </>
          ) : failure ? (
            <>
              <CircleAlert />
              <strong>{statuses[latest.status]}</strong>
              <button className="warn-link nodrag" onClick={history}>
                查看详情
              </button>
            </>
          ) : (
            <>
              <Video />
              <span>生成后在这里预览视频</span>
            </>
          )}
        </div>
      )}
      <div className="result-footer nodrag">
        {pending && asset ? (
          <button onClick={history}>
            <LoaderCircle className="spin" />
            {statuses[latest.status]}
          </button>
        ) : failure ? (
          <button className="warn-link" onClick={history}>
            {statuses[latest.status]}
          </button>
        ) : (
          <span>{asset ? sizeText(asset) + '　·　24 fps' : 'MP4　·　24 fps'}</span>
        )}
        <div className="spacer" />
        {asset && (
          <Button title="双版本对比" onClick={() => open({ type: 'compare', id: data.owner })}>
            <Columns2 />
          </Button>
        )}
        <Button title="版本记录" onClick={history}>
          <History />
        </Button>
        <Button
          title="下载视频"
          disabled={!asset}
          onClick={() => asset && download(asset.url, data.title + '.mp4')}
        >
          <ArrowDownToLine />
        </Button>
      </div>
    </>
  )
}
function Shot({ id, data }: { id: string; data: Info }) {
  const { graph, assets, runs, open } = useContext(Studio)
  const refs = inputs(graph, id, assets, runs)
  const photos = refs.filter((r) => r.kind === 'image')
  const last = runs.find((r) => r.nodeId === id)
  const show = () => open({ type: 'shot', id })
  const lines = (data.prompt || '').split('\n')
  return (
    <div className="story-body">
      <button className="story-cover nodrag" onClick={show} title="编辑分镜、台词和参考素材">
        <Thumb asset={photos[0]?.asset || refs[0]?.asset} />
        <span className="draft-tag">{last ? statuses[last.status] : '分镜草稿'}</span>
        <span className="ref-stack">
          {photos.slice(1, 4).map((p) => (
            <Thumb key={p.source} asset={p.asset} />
          ))}
        </span>
      </button>
      <button className="story-copy nodrag" onClick={show}>
        {lines[2] || lines[1] || lines[0] || '点击编辑提示词'}
      </button>
      <div className="story-actions">
        <button className="nodrag" title="查看上下文" onClick={() => open({ type: 'context', id })}>
          {data.ratio} · {data.duration}s · {refs.length} 参考
        </button>
        <button className="nodrag" onClick={show} aria-label={'编辑 ' + data.title}>
          <PencilLine />
          编辑
        </button>
      </div>
    </div>
  )
}
export function StudioNode({ data, id, selected }: NodeProps<Card>) {
  const { assets, graph, edit, options, open, runs } = useContext(Studio)
  const Icon = icons[data.kind]
  const asset = getAsset(assets, data.assetId)
  const refs = graph.edges.filter((e) => e.target === id)
  const update = useUpdateNodeInternals()
  const previous = useRef(refs.length)
  useEffect(() => {
    if (refs.length !== previous.current) update(id)
    previous.current = refs.length
  }, [id, refs.length, update])
  const latest = runs.find((r) => r.nodeId === data.owner)
  const completed =
    data.kind === 'result' &&
    (output(data, runs) || data.assetId) &&
    (!latest || latest.status === 'completed' || data.runId)
  return (
    <article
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
        <strong title="双击重命名" onDoubleClick={() => open({ type: 'rename', id })}>
          {data.title}
        </strong>
        {!!completed && (
          <span className="success">
            <i />
            {data.runId ? '已选版本' : '已完成'}
          </span>
        )}
        <div className="spacer" />
        {data.scene && data.kind === 'text' && (
          <Button title="展开剧本" onClick={() => open({ type: 'script', id })}>
            <Maximize2 />
          </Button>
        )}
        {data.kind === 'generate' && (
          <Button title="请求详情" onClick={() => open({ type: 'context', id })}>
            <Braces />
          </Button>
        )}
        <Button title="节点选项" onClick={(e) => options(e, id)}>
          <Ellipsis />
        </Button>
      </div>
      {data.kind === 'text' ? (
        <textarea
          className="note nodrag nowheel"
          value={data.text}
          aria-label="文本内容"
          placeholder="输入角色设定、场景或镜头描述…"
          onChange={(e) => edit(id, { text: e.target.value }, true)}
        />
      ) : data.kind === 'generate' ? (
        data.shot ? (
          <Shot id={id} data={data} />
        ) : (
          <Generate data={data} id={id} />
        )
      ) : data.kind === 'result' ? (
        <Result data={data} />
      ) : asset ? (
        <MediaBody asset={asset} />
      ) : (
        <div className="empty-result">素材不可用</div>
      )}
      {data.kind === 'generate' &&
        Array.from({ length: Math.max(refs.length, 1) }, (_, i) => (
          <Handle
            key={i}
            type="target"
            id={'in' + i}
            position={data.shot ? Position.Bottom : Position.Left}
            style={{ [data.shot ? 'left' : 'top']: ((i + 1) / (Math.max(refs.length, 1) + 1)) * 100 + '%' }}
            title="连接素材或文本"
          />
        ))}
      {data.kind === 'result' && <Handle type="target" position={Position.Left} isConnectable={false} />}
      <Handle
        type="source"
        position={data.scene && data.kind === 'image' ? Position.Top : Position.Right}
        style={data.shot && !graph.edges.some((e) => e.source === id) ? { opacity: 0 } : undefined}
        isConnectable={data.kind !== 'generate'}
        title={data.kind === 'generate' ? '生成结果' : '拖到生成节点，或拖到空白处新建分支'}
      />
    </article>
  )
}
