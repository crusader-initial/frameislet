import { useContext, useState, useEffect, useRef, type RefObject } from 'react'
import { BookmarkPlus, Check, ChevronLeft, ChevronRight, MessageSquareText, RotateCcw } from 'lucide-react'
import { Studio } from './Nodes'
import { t, takeLabel, language } from './language'
import { uid, type ShotVersion } from '../shared/graph.mjs'
import { fps, frameCount } from '../shared/finishing.mjs'
import { timeline } from '../shared/timeline.mjs'
import {
  appendRevision,
  frameLabel,
  noteFrame,
  noteLimit,
  notesFor,
  promptRevision,
  textLimit,
  updateNote,
} from '../shared/rework.mjs'
import type { Card, FrameNote } from './model'
import './rework.css'

type Row = { shot: Card; result: Card; version: ShotVersion; note: FrameNote }
const mark = (frame: number) => frameLabel(frame)

function Item({ row, locate, highlight }: { row: Row; locate?: () => void; highlight?: boolean }) {
  const { open, edit } = useContext(Studio)
  const { shot, result, version, note } = row
  const [mode, action] = useState<'edit' | 'prompt' | 'remove'>()
  const [draft, write] = useState('')
  const [added, applied] = useState(false)
  const element = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (highlight && element.current?.parentElement)
      element.current.parentElement.scrollTop = element.current.offsetTop
  }, [highlight])
  const update = (value?: FrameNote) => edit(result.id, updateNote(result.data, version.id, note.id, value))
  const prompt = shot.data.prompt || ''
  const proposed = appendRevision(prompt, draft)
  function confirm() {
    if (mode === 'remove') update()
    if (mode === 'edit' && draft.trim()) update({ ...note, text: draft.trim() })
    if (mode === 'prompt' && proposed !== prompt) {
      edit(shot.id, { prompt: proposed })
      applied(true)
    }
    action(undefined)
  }
  return (
    <div
      className="rework-item"
      ref={element}
      data-highlight={highlight}
      data-done={note.done}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape' && mode) {
          e.preventDefault()
          e.stopPropagation()
          action(undefined)
        }
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          e.stopPropagation()
          if (mode === 'edit' && draft.trim()) confirm()
        }
      }}
    >
      <div className="rework-head">
        <button
          className="rework-time"
          title={t('定位到原片这一帧', 'Seek to this frame')}
          onClick={
            locate || (() => open({ type: 'shot', id: shot.id, previewId: version.id, frameNoteId: note.id }))
          }
        >
          {mark(note.frame)}
        </button>
        {!locate && <b>{shot.data.title}</b>}
        <span>
          {takeLabel(version.label)}
          {version.finalized ? t(' · 定稿', ' · Final') : version.current ? t(' · 当前', ' · Active') : ''}
        </span>
        {!locate && shot.data.usage && (
          <span>{shot.data.usage === 'trial' ? t('试验', 'Trial') : t('停用', 'Off')}</span>
        )}
        <button className="rework-resolve" onClick={() => update({ ...note, done: !note.done })}>
          {note.done ? <RotateCcw /> : <Check />}
          {note.done ? t('重新打开', 'Reopen') : t('标为已解决', 'Resolve')}
        </button>
      </div>
      <p>{note.text}</p>
      {mode ? (
        <>
          {mode === 'remove' ? (
            <small>{t('删除这条批注？', 'Delete this note?')}</small>
          ) : (
            <>
              <small>
                {mode === 'edit'
                  ? t('修改批注', 'Edit note')
                  : t(
                      '可改写后追加到本镜提示词。不会提交生成或标记为已解决。',
                      'Review before appending to the shot prompt. This will not render or resolve the note.',
                    )}
              </small>
              <textarea
                autoFocus
                rows={2}
                maxLength={mode === 'prompt' ? 800 : textLimit}
                aria-label={
                  mode === 'prompt' ? t('追加到提示词', 'Prompt revision') : t('编辑批注', 'Edit note')
                }
                value={draft}
                onChange={(e) => write(e.target.value)}
              />
            </>
          )}
          <div className="rework-actions">
            <button onClick={() => action(undefined)}>{t('取消', 'Cancel')}</button>
            <button
              className="rework-save"
              disabled={mode === 'edit' ? !draft.trim() : mode === 'prompt' && proposed === prompt}
              onClick={confirm}
            >
              {mode === 'remove'
                ? t('确认删除', 'Delete')
                : mode === 'edit'
                  ? t('保存修改', 'Save')
                  : draft.trim() && proposed === prompt
                    ? t('已在提示词中', 'Already included')
                    : t('确认追加', 'Append')}
            </button>
          </div>
        </>
      ) : (
        <div className="rework-actions">
          <button
            onClick={() => {
              write(promptRevision(note, language === 'en'))
              action('prompt')
              applied(false)
            }}
          >
            {t('转为提示词', 'To prompt')}
          </button>
          <button
            onClick={() => {
              write(note.text)
              action('edit')
            }}
          >
            {t('修改', 'Edit')}
          </button>
          <button onClick={() => action('remove')}>{t('删除', 'Delete')}</button>
          {added && <small role="status">{t('已追加，尚未生成', 'Appended. No render sent.')}</small>}
        </div>
      )}
    </div>
  )
}

type Props = {
  id: string
  resultId: string
  version: ShotVersion
  player: RefObject<HTMLVideoElement | null>
  initialNoteId?: string
}
export function FrameNotes({ id, resultId, version, player, initialNoteId }: Props) {
  const { graph, edit } = useContext(Studio)
  const result = graph.nodes.find((n) => n.id === resultId)
  const shot = graph.nodes.find((n) => n.id === id)
  const notes = result ? notesFor(result.data, version.id) : []
  const [visible, show] = useState(!!initialNoteId)
  const [target, focus] = useState(initialNoteId)
  const [frame, position] = useState<number>()
  const [draft, write] = useState('')
  const duration = version.asset.duration || 0
  const last = frameCount(duration) - 1
  const list = useRef<HTMLDivElement>(null)
  const initial = useRef(notes.find((n) => n.id === initialNoteId)?.frame)
  function seek(at: number) {
    const video = player.current
    if (!video) return
    video.pause()
    video.currentTime = Math.min(last, at) / fps
  }
  useEffect(() => {
    const video = player.current
    const at = initial.current
    if (!video || at === undefined) return
    const visit = () => seek(at)
    if (video.readyState >= 1) visit()
    else video.addEventListener('loadedmetadata', visit, { once: true })
    return () => video.removeEventListener('loadedmetadata', visit)
  }, [])
  if (!shot || !result) return null
  const pending = notes.filter((n) => !n.done).length
  const full =
    Object.values(result.data.timeNotes || {}).reduce((count, items) => count + items.length, 0) >= noteLimit
  function capture(at?: number) {
    const video = player.current
    if (!video) return
    video.pause()
    const value = at ?? noteFrame(video.currentTime, duration)
    position(value)
    show(true)
    focus(undefined)
    seek(value)
  }
  function save() {
    if (frame === undefined || !draft.trim() || !result || full) return
    const note = { id: uid(), frame, text: draft.trim(), done: false }
    edit(result.id, updateNote(result.data, version.id, note.id, note))
    focus(note.id)
    write('')
    position(undefined)
  }
  return (
    <section
      className="frame-notes"
      aria-label={t('按帧批注', 'Frame notes')}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape' && visible) {
          e.stopPropagation()
          e.preventDefault()
          show(false)
        }
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          e.stopPropagation()
          save()
        }
      }}
    >
      <div className="frame-notes-tools">
        <button className="frame-notes-open" aria-expanded={visible} onClick={() => show(!visible)}>
          <MessageSquareText />
          {t('批注', 'Notes')} {notes.length}
          {!!pending && (
            <span>
              {pending}
              {t(' 待返工', ' open')}
            </span>
          )}
        </button>
        <button className="frame-notes-add" disabled={!duration || full} onClick={() => capture()}>
          <BookmarkPlus />
          {frame !== undefined ? t('更新为当前帧', 'Use playhead') : t('标记当前帧', 'Mark frame')}
        </button>
      </div>
      {visible && (
        <div className="frame-notes-body">
          <small>
            {t('按原片标记，分:秒:帧，每秒 24 帧。', 'Source time in mm:ss:ff at 24 fps.')}{' '}
            {full && t('此镜已达到 500 条上限。', '500-note limit reached.')}
          </small>
          {frame !== undefined && (
            <div className="frame-write">
              <div className="rework-head">
                <button
                  title={t('前一帧', 'Previous frame')}
                  disabled={frame === 0}
                  onClick={() => capture(frame - 1)}
                >
                  <ChevronLeft />
                </button>
                <button className="rework-time" onClick={() => seek(frame)}>
                  {mark(frame)}
                </button>
                <button
                  title={t('后一帧', 'Next frame')}
                  disabled={frame >= last}
                  onClick={() => capture(frame + 1)}
                >
                  <ChevronRight />
                </button>
                <span>{takeLabel(version.label)}</span>
              </div>
              <textarea
                aria-label={t('画面批注', 'Frame note')}
                autoFocus
                rows={2}
                placeholder={t('例如，右手穿过桌面，改成虚握杯柄。', 'Describe what to fix in this frame.')}
                maxLength={textLimit}
                value={draft}
                onChange={(e) => write(e.target.value)}
              />
              <div className="rework-actions">
                <small>
                  {draft.length} / {textLimit}
                </small>
                <button
                  onClick={() => {
                    write('')
                    position(undefined)
                  }}
                >
                  {t('取消', 'Cancel')}
                </button>
                <button className="rework-save" disabled={!draft.trim() || full} onClick={save}>
                  {t('加入返工清单', 'Add to revisions')}
                </button>
              </div>
            </div>
          )}
          <div className="frame-items" ref={list}>
            {notes.map((note) => (
              <Item
                key={note.id}
                row={{ note, shot, result, version }}
                highlight={note.id === target}
                locate={() => {
                  focus(note.id)
                  seek(note.frame)
                }}
              />
            ))}
            {!notes.length && frame === undefined && (
              <small>
                {t(
                  '在要修改的画面点「标记当前帧」，可暂停并逐帧调整。',
                  'Use Mark frame to pause and step through the source.',
                )}
              </small>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

export default function ReworkList() {
  const { graph, takes, assets, runs } = useContext(Studio)
  const [filter, pick] = useState<'open' | 'done' | 'all'>('open')
  const [query, search] = useState('')
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]))
  const rows: Row[] = []
  for (const s of timeline(graph, assets, runs, graph.shotOrder, 'all').shots) {
    const take = takes.get(s.id)
    const shot = nodes.get(s.id)
    const result = take && nodes.get(take.resultId)
    if (!take || !shot || !result?.data.timeNotes) continue
    for (const version of take.versions) {
      for (const note of notesFor(result.data, version.id)) rows.push({ shot, result, version, note })
    }
  }
  const pending = rows.filter((row) => !row.note.done).length
  const term = query.trim().toLowerCase()
  const visible = rows.filter(
    ({ shot, version, note }) =>
      (filter === 'all' || note.done === (filter === 'done')) &&
      [
        shot.data.title,
        shot.data.scene?.name,
        shot.data.shot?.code,
        note.text,
        takeLabel(version.label),
        mark(note.frame),
      ]
        .join(' ')
        .toLowerCase()
        .includes(term),
  )
  return (
    <section className="rework-list">
      <div className="rework-filters">
        <button aria-pressed={filter === 'open'} onClick={() => pick('open')}>
          {t('待返工', 'Open')} {pending}
        </button>
        <button aria-pressed={filter === 'done'} onClick={() => pick('done')}>
          {t('已解决', 'Resolved')} {rows.length - pending}
        </button>
        <button aria-pressed={filter === 'all'} onClick={() => pick('all')}>
          {t('全部', 'All')} {rows.length}
        </button>
        <input
          type="search"
          aria-label={t('搜索返工清单', 'Search revisions')}
          placeholder={t('搜索镜号、场次或批注', 'Shot, scene or note')}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <p>
        {rows.length
          ? t(
              '点时间码预览对应版本的原始帧。当前选版保持不变。',
              'Open a timecode to review its source frame. The selected take stays unchanged.',
            )
          : t(
              '在镜头编辑器打开成片，点击「标记当前帧」写下修改建议。',
              'Open a rendered shot and use Mark frame to add revision notes.',
            )}
      </p>
      {visible.map((row) => (
        <Item key={row.result.id + ':' + row.note.id} row={row} />
      ))}
      {!!rows.length && !visible.length && <p>{t('没有匹配的批注', 'No matching notes')}</p>}
    </section>
  )
}
