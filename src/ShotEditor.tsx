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
import { assemble, check, selectVersion } from '../shared/graph.mjs'
import type { timeline } from '../shared/timeline.mjs'
import { downloadTake, type Overlay } from './model'
import { Studio, Button, Generate } from './Nodes'
import { clock } from './Scenes'
import './shot-editor.css'

type Props = {
  shots: ReturnType<typeof timeline>['shots']
  id: string
  close: () => void
  locate: (id: string) => void
  saved: string
  move: (id: string) => void
  parent?: Overlay
}
export default function ShotEditor({ shots, id, close, saved, locate, parent, move }: Props) {
  const { graph, assets, runs, open, takes, edit, generate, flush } = useContext(Studio)
  const player = useRef<HTMLVideoElement>(null)
  const index = shots.findIndex((s) => s.id === id)
  const data = graph.nodes.find((n) => n.id === id)?.data
  const take = takes.get(id)
  const version = take?.current
  const clip = version?.asset
  const shot = shots[index]
  const [broken, setBroken] = useState('')
  const [tab, pick] = useState('input')
  useEffect(() => {
    const video = player.current
    if (!video) return
    const mobile = window.matchMedia('(max-width: 760px)')
    const hidePreview = () => {
      if (mobile.matches && tab === 'input') video.pause()
    }
    mobile.addEventListener('change', hidePreview)
    return () => {
      mobile.removeEventListener('change', hidePreview)
      video.pause()
    }
  }, [clip?.id, tab])
  const go = (id?: string) => {
    if (id) {
      move(id)
      open({ type: 'shot', id })
    }
  }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || e.repeat) return
      const key = e.key
      if ((e.metaKey || e.ctrlKey) && key === 'Enter') {
        e.preventDefault()
        void generate(id)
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
        go(shots[index + (key === 'ArrowRight' ? 1 : -1)]?.id)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })
  if (!shot || !data) return null
  const input = assemble(graph, id, assets, runs)
  const problem = check(input, assets)
  const changed = take?.changes || []
  const label = version?.label
  const showPrevious = parent?.type === 'review'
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
        aria-label="镜头编辑器"
        className="dialog panel-shot shot-editor"
      >
        <header>
          {showPrevious && (
            <button className="shot-back" onClick={close}>
              <ArrowLeft />
              镜头检查
            </button>
          )}
          <div className="shot-pager">
            <Button title="上一镜" disabled={index < 1} onClick={() => go(shots[index - 1].id)}>
              <ChevronLeft />
            </Button>
            <label title="按时间线顺序切换镜头">
              <small>
                {index + 1} / {shots.length}
              </small>
              <strong>{data.title}</strong>
              <ChevronsUpDown />
              <select aria-label="切换镜头" value={id} onChange={(e) => go(e.target.value)}>
                {shots.map((s, i) => (
                  <option key={s.id} value={s.id}>
                    {i + 1} · {s.title}
                  </option>
                ))}
              </select>
            </label>
            <Button
              title="下一镜"
              disabled={index === shots.length - 1}
              onClick={() => go(shots[index + 1].id)}
            >
              <ChevronRight />
            </Button>
          </div>
          <span className="spacer" />
          <button
            className={'editor-save' + (saved === '保存失败' ? ' warning' : '')}
            title="保存到本机"
            onClick={() => void flush().catch(() => {})}
          >
            <CloudCheck />
            {saved}
          </button>
          <Button title="在画布中定位此镜" onClick={() => locate(id)}>
            <MapPin />
          </Button>
          <Button title="关闭" onClick={close}>
            <X />
          </Button>
        </header>
        <nav className="editor-tabs" aria-label="切换编辑区域">
          <button
            aria-pressed={tab === 'input'}
            onClick={() => {
              player.current?.pause()
              pick('input')
            }}
          >
            编辑镜头
          </button>
          <button aria-pressed={tab === 'output'} onClick={() => pick('output')}>
            {clip ? '成片 · ' + label : '画面预览'}
          </button>
        </nav>
        <div className="editor-grid" data-tab={tab}>
          <section className="shot-watch" aria-label="画面预览">
            <div className="shot-caption">
              <strong>{clip ? '当前成片' : shot.image ? '参考画面' : '等待成片'}</strong>
              {take && take.versions.length > 0 && (
                <select
                  aria-label="切换成片版本"
                  value={version?.id || ''}
                  onChange={(e) => edit(take.resultId, selectVersion(e.target.value))}
                >
                  {!version && (
                    <option value="" disabled>
                      选择版本
                    </option>
                  )}
                  {take.versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                      {v.run ? ' · 种子 ' + v.run.input.seed : ''}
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
                <p>暂时无法播放，试试下载原文件。</p>
              ) : shot.image ? (
                <img src={shot.image.url} alt={shot.image.title} />
              ) : (
                <div>
                  <Film />
                  <p>添加图片或视频后，在这里预览画面</p>
                </div>
              )}
            </div>
            <div className="editor-film-actions">
              {clip ? (
                <>
                  <span>
                    {[
                      clip.width && clip.height && clip.width + ' × ' + clip.height,
                      clip.duration && clip.duration.toFixed(1) + ' 秒',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <Button
                    title="从当前版本取帧"
                    onClick={() => open({ type: 'frame', id: clip.id, owner: id })}
                  >
                    <Camera />
                  </Button>
                  <Button title="下载当前版本" onClick={() => version && downloadTake(data.title, version)}>
                    <ArrowDownToLine />
                  </Button>
                </>
              ) : (
                <span>生成成功后，成片会显示在这里。</span>
              )}
            </div>
            <div className="editor-actions">
              <button onClick={() => open({ type: 'history', id })}>
                <History />
                版本记录
              </button>
              <button onClick={() => open({ type: 'compare', id })} disabled={!clip}>
                <Columns2 />
                对比
              </button>
              <button onClick={() => open({ type: 'variants', id })}>
                <Dices />
                试片
              </button>
            </div>
          </section>
          <section className="shot-compose">
            <div className="editor-details">
              <span title={data.shot ? '原稿 ' + data.shot.sourceModel + ' / ' + data.shot.mode : undefined}>
                {shot.scene || '镜头设置'}
              </span>
              {data.shot && (
                <small>
                  {clock(data.shot.start)} – {clock(data.shot.end)}
                </small>
              )}
            </div>
            <Generate id={id} data={data} expanded />
            <div className={'editor-status' + (problem ? ' problem' : changed.length ? ' modified' : '')}>
              {problem ? <TriangleAlert /> : changed.length ? <Info /> : <Check />}
              <span>
                {problem ||
                  (changed.length
                    ? changed.join('、') + '已改，' + label + ' 仍保留'
                    : clip
                      ? '生成会新增版本，当前成片会保留'
                      : '已具备生成条件')}
              </span>
              <button onClick={() => open({ type: 'params', id })}>
                {data.steps} 步 · 种子 {data.seed}
              </button>
            </div>
          </section>
        </div>
      </section>
    </div>
  )
}
