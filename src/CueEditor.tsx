import { useContext, useMemo, useState, useSyncExternalStore } from 'react'
import { ChevronLeft, ChevronRight, Crosshair, ScanLine, Search } from 'lucide-react'
import { Studio } from './Nodes'
import { t } from './language'
import type { Cue, Info } from './model'
import type { timeline } from '../shared/timeline.mjs'
import { decisions, fps } from '../shared/finishing.mjs'
import {
  captionFor,
  charLimit,
  cueTrack,
  editCaption,
  shotCues,
  splitCaption,
  splitDefaults,
  validCues,
  variantLimit,
} from '../shared/cues.mjs'
import type { Playhead } from './MixPreview'
import './cue-editor.css'

type Props = {
  range: ReturnType<typeof timeline>['shots']
  seek: (frame: number, reveal?: boolean) => void
  playhead: Playhead
}
type Item = ReturnType<typeof decisions>[number]
const fold = (s: string) => s.normalize('NFKC').toLowerCase().trim()
const duration = (n: number) => (n / fps).toFixed(2) + t(' 秒', 's')

function Marker({ playhead, item }: { playhead: Playhead; item: Item }) {
  const head = useSyncExternalStore(playhead.subscribe, playhead.read) - item.record
  return head >= 0 && head < item.frames ? <i style={{ left: (head / item.frames) * 100 + '%' }} /> : null
}
function Endpoint({
  out,
  value,
  min,
  max,
  playhead,
  record,
  move,
}: {
  out: boolean
  value: number
  min: number
  max: number
  playhead: Playhead
  record: number
  move: (n: number) => void
}) {
  const [draft, type] = useState<string>()
  const label = out ? t('出帧', 'Out') : t('入帧', 'In')
  const valid = (n: number) => Number.isInteger(n) && n >= min && n <= max
  const problem = draft !== undefined && (!draft || !valid(+draft))
  const target = useSyncExternalStore(playhead.subscribe, playhead.read) - record + (out ? 1 : 0)
  const help =
    t('播放头设为', 'Use playhead as ') + label + (out ? t('的前一帧', ' (last visible frame)') : '')
  return (
    <div className="cue-point">
      <span>{label}</span>
      <input
        type="number"
        aria-label={label}
        min={min}
        max={max}
        step={1}
        value={draft ?? value}
        aria-invalid={problem}
        onChange={(e) => type(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.blur()
          }
        }}
        onBlur={() => {
          if (draft && valid(+draft) && +draft !== value) move(+draft)
          type(undefined)
        }}
      />
      <input
        type="range"
        aria-label={t('调整', 'Adjust ') + label}
        min={min}
        max={max}
        step={1}
        value={value}
        disabled={min === max}
        onChange={(e) => move(+e.target.value)}
      />
      <span>{duration(value)}</span>
      {target !== undefined && (
        <button
          type="button"
          title={help}
          aria-label={help}
          disabled={!valid(target)}
          onClick={() => {
            const frame = playhead.capture() - record + (out ? 1 : 0)
            if (valid(frame)) move(frame)
          }}
        >
          <Crosshair />
        </button>
      )}
      {problem && (
        <small role="alert">
          {t('请输入范围内的整数，超出将恢复原值', 'Enter a whole frame within the range')} · {min}–{max}
        </small>
      )}
    </div>
  )
}

function ShotLines({
  item,
  data,
  index,
  choose,
  seek,
  playhead,
}: Pick<Props, 'seek' | 'playhead'> & {
  item: Item
  data: Info
  index: number
  choose: (n: number) => void
}) {
  const { edit } = useContext(Studio)
  const [confirm, ask] = useState<'clear' | 'restore'>()
  const [error, warn] = useState('')
  const lines = shotCues(item, data)
  const active = Math.max(0, Math.min(index, lines.length - 1))
  const cue = lines[active]
  const start = cue?.start ?? 0
  const end = cue?.end ?? item.frames
  const variant = captionFor(data, item.assetId)
  const track = variant.cues
  const scaled = track && track.assetId !== item.assetId
  const hidden = track && !scaled ? track.items.length - lines.length : 0
  const parts = useMemo(() => splitCaption(cue?.text || '', end - start), [cue?.text, start, end])
  const available = variant !== data || (data.cueVariants?.length ?? 0) < variantLimit
  function update(patch: Pick<Info, 'caption' | 'cues'>, typing = false) {
    if (!available) {
      warn(t('此镜已保存 500 个版本的字幕。', 'This shot already has captions for 500 versions.'))
      return false
    }
    edit(item.id, editCaption(data, item.assetId, patch), typing)
    return true
  }
  function visit(n: number, reveal = false) {
    choose(n)
    seek(item.record + lines[n].start, reveal)
  }
  function save(visible: Cue[], typing = false) {
    const cues = cueTrack(item, visible, track)
    if (!validCues(cues)) {
      warn(
        t(
          '每镜最多 240 句、4000 字，入出点不可重叠。',
          'Limit: 240 cues and 4,000 characters per shot. Use nonoverlapping frames.',
        ),
      )
      return false
    }
    warn('')
    ask(undefined)
    return update({ cues }, typing)
  }
  function replace(replacements: Cue[], typing = false) {
    const next = lines.slice()
    next.splice(active, 1, ...replacements)
    return save(next, typing)
  }
  function setPoint(out: boolean, n: number) {
    if (replace([{ ...cue, [out ? 'end' : 'start']: n }])) seek(item.record + n - (out ? 1 : 0), false)
  }
  function split() {
    if (replace(parts.map((c) => ({ ...c, start: c.start + start, end: c.end + start })))) visit(active)
  }
  function insert() {
    if (!cue) {
      if (save([{ start, end, text: '' }])) seek(item.record, false)
      return
    }
    const next = lines[active + 1]?.start ?? item.frames
    const gap = next > end
    const at = gap ? end : Math.floor((start + end) / 2)
    if (
      replace([
        { ...cue, end: at },
        { start: at, end: gap ? next : end, text: '' },
      ])
    ) {
      choose(active + 1)
      seek(item.record + at, false)
    }
  }
  function reset() {
    const clear = confirm === 'clear'
    if (
      !update(clear ? { caption: '', cues: undefined } : track ? { cues: undefined } : { caption: undefined })
    )
      return
    ask(undefined)
    warn('')
    choose(0)
    seek(item.record, false)
  }
  const timed = !!track
  const isBlank = !timed && !cue?.text.trim()
  const restore =
    timed && variant.caption !== undefined
      ? t('恢复整镜字幕', 'Restore single caption')
      : t('恢复对白', 'Restore dialogue')
  return (
    <>
      <div className="cue-nav">
        <button
          type="button"
          aria-label={t('上一句', 'Previous cue')}
          disabled={active === 0}
          onClick={() => visit(active - 1)}
        >
          <ChevronLeft />
        </button>
        <button type="button" className="cue-jump" disabled={!cue} onClick={() => visit(active, true)}>
          <ScanLine /> {t('定位', 'Seek')} · {cue ? active + 1 : 0} / {lines.length}
        </button>
        <button
          type="button"
          aria-label={t('下一句', 'Next cue')}
          disabled={active + 1 >= lines.length}
          onClick={() => visit(active + 1)}
        >
          <ChevronRight />
        </button>
        <span>
          {duration(end - start)} · {end - start} {t('帧', 'fr')}
        </span>
      </div>
      {!!lines.length && (
        <>
          <div className="cue-bars" role="group" aria-label={t('逐句定位', 'Seek by cue')}>
            {lines.map((line, i) => (
              <button
                type="button"
                key={i}
                title={line.text}
                aria-label={t('定位第 ', 'Seek to cue ') + (i + 1) + t(' 句', '')}
                aria-pressed={active === i}
                onClick={() => visit(i)}
                style={{
                  left: (line.start / item.frames) * 100 + '%',
                  width: ((line.end - line.start) / item.frames) * 100 + '%',
                }}
              >
                {i + 1}
              </button>
            ))}
            <Marker playhead={playhead} item={item} />
          </div>
          <textarea
            key={active}
            aria-label={t('镜头字幕', 'Shot caption')}
            placeholder={t('填写字幕，留空则跳过此句', 'Add text or leave blank to skip this cue.')}
            value={cue.text}
            maxLength={timed ? charLimit : 1000}
            onFocus={() => seek(item.record + start, false)}
            onChange={(e) => {
              const text = e.target.value
              if (!timed) update({ caption: text }, true)
              else replace([{ ...cue, text }], true)
            }}
          />
          <Endpoint
            key={'in' + active}
            out={false}
            value={start}
            min={lines[active - 1]?.end ?? 0}
            max={end - 1}
            playhead={playhead}
            record={item.record}
            move={(n) => setPoint(false, n)}
          />
          <Endpoint
            key={'out' + active}
            out
            value={end}
            min={start + 1}
            max={lines[active + 1]?.start ?? item.frames}
            playhead={playhead}
            record={item.record}
            move={(n) => setPoint(true, n)}
          />
        </>
      )}
      {scaled && (
        <p className="cue-note">
          {t(
            '沿用旧字幕，已按时长缩放。修改只影响这版成片。',
            'Legacy captions scaled to fit. Changes apply only to this take.',
          )}
        </p>
      )}
      {hidden > 0 && (
        <p className="cue-note">
          {t('裁切范围外隐藏 ', 'Trim hides ') +
            hidden +
            t(' 句，恢复原长可见。', ' cues. Restore the full clip to see them.')}
        </p>
      )}
      <div className="cue-actions">
        <button type="button" disabled={parts.length < 2} onClick={split}>
          {t('按句拆分', 'Split sentences')}
        </button>
        <button
          type="button"
          disabled={!!cue && end - start < 2 && end === (lines[active + 1]?.start ?? item.frames)}
          onClick={insert}
        >
          {t('加一句', 'Add cue')}
        </button>
        {timed && lines.length > 1 && (
          <button
            type="button"
            onClick={() => {
              if (replace([])) {
                const next = lines[active + 1] ?? lines[active - 1]
                choose(Math.min(active, lines.length - 2))
                seek(item.record + next.start, false)
              }
            }}
          >
            {t('删除本句', 'Delete cue')}
          </button>
        )}
        {(timed || variant.caption !== undefined) && (
          <button type="button" onClick={() => ask('restore')}>
            {restore}
          </button>
        )}
        <button type="button" disabled={isBlank} onClick={() => ask('clear')}>
          {t('清空此版', 'Clear take')}
        </button>
      </div>
      {confirm && (
        <div className="cue-confirm">
          <span>
            {confirm === 'clear'
              ? t('清空此版成片全部字幕与打点？', 'Clear all text and timing for this take?')
              : t('放弃本次调整，恢复原来字幕？', 'Discard these edits and restore the previous captions?')}
          </span>
          <button type="button" onClick={() => ask(undefined)}>
            {t('取消', 'Cancel')}
          </button>
          <button type="button" onClick={reset}>
            {t('确认', 'Confirm')}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}

export default function CueEditor({ range, seek, playhead }: Props) {
  const { graph, patchGraph, takes } = useContext(Studio)
  const items = decisions(range)
  const dataById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n.data])), [graph.nodes])
  const [selected, select] = useState('')
  const [index, choose] = useState(0)
  const [query, search] = useState('')
  const [summary, report] = useState('')
  const item = items.find((i) => i.id === selected) ?? items[0]
  if (!item) return null
  const data = dataById.get(item.id)
  if (!data) return null
  const terms = fold(query).split(/\s+/u).filter(Boolean)
  const matches = terms.length
    ? items.flatMap((i) => {
        const d = dataById.get(i.id)
        if (!d) return []
        const header = fold([i.title, d.shot?.code, d.scene?.name].join(' '))
        return shotCues(i, d).flatMap((c, j) =>
          terms.every((term) => header.includes(term) || fold(c.text).includes(term)) ? [{ i, c, j }] : [],
        )
      })
    : []
  function go(id: string, idx = 0) {
    const to = items.find((i) => i.id === id)
    const d = dataById.get(id)
    if (!to || !d) return
    select(id)
    choose(idx)
    search('')
    seek(to.record + (shotCues(to, d)[idx]?.start ?? 0), false)
  }
  function autoSplit() {
    const tracks = splitDefaults(items, graph.nodes)
    if (!tracks.size) {
      report(
        t(
          '没有可拆分的默认对白。手动字幕和已有打点已保留。',
          'No default dialogue to split. Edits and existing timings are intact.',
        ),
      )
      return
    }
    const nodes = graph.nodes.map((n) => {
      const cues = tracks.get(n.id)
      return cues ? { ...n, data: { ...n.data, ...editCaption(n.data, cues.assetId, { cues }) } } : n
    })
    const message = t(
      '已拆分 ' + tracks.size + ' 镜默认对白，可撤销',
      'Split dialogue in ' + tracks.size + ' shots. You can undo this.',
    )
    patchGraph({ ...graph, nodes }, message)
    report(message)
    go(tracks.has(item.id) ? item.id : [...tracks.keys()][0])
  }
  return (
    <section className="cue-editor" aria-label={t('逐句字幕', 'Timed captions')}>
      <div className="cue-find">
        <Search />
        <input
          type="search"
          placeholder={t('搜索镜号或字幕', 'Search shots or captions')}
          aria-label={t('搜索字幕', 'Search captions')}
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && matches[0]) {
              e.preventDefault()
              go(matches[0].i.id, matches[0].j)
            }
          }}
        />
      </div>
      {!!terms.length && (
        <div className="cue-matches">
          {matches.map(({ i, c, j }) => (
            <button type="button" key={i.id + ':' + j} onClick={() => go(i.id, j)}>
              <b>
                {i.title} · {j + 1}
              </b>
              <span>{c.text || '—'}</span>
            </button>
          ))}
          {!matches.length && <p>{t('选段内没有匹配的字幕', 'No matching cues in this selection.')}</p>}
        </div>
      )}
      <select
        aria-label={t('选择字幕镜头', 'Choose caption shot')}
        value={item.id}
        onChange={(e) => go(e.target.value)}
      >
        {items.map((i, j) => (
          <option value={i.id} key={i.id}>
            {j + 1} · {i.title} · {duration(i.frames)}
          </option>
        ))}
      </select>
      <small>
        {takes.get(item.id)?.versions.find((v) => v.asset.id === item.assetId)?.label} ·{' '}
        {t('字幕与打点按成片文件分别保存。', 'Captions and markers are saved per source file.')}
      </small>
      <ShotLines
        key={item.id + '-' + item.assetId}
        item={item}
        data={data}
        index={index}
        choose={choose}
        seek={seek}
        playhead={playhead}
      />
      <p>
        {t(
          '每秒 24 帧，从本镜第 0 帧计，出帧不显示。点准星会暂停并按当前画面打点。按字数分句，留空跳过。',
          '24 fps from frame 0. Out is exclusive. Crosshairs pause and mark the current frame. Split by text length, blank cues are skipped.',
        )}
      </p>
      <div className="cue-batch">
        <button type="button" onClick={autoSplit}>
          {t('拆分整个选段', 'Split selection')}
        </button>
        <span>
          {t(
            '仅拆分默认对白，保留手动字幕与打点。',
            'Default dialogue only. Keeps manual captions and timings.',
          )}
        </span>
      </div>
      {summary && <p role="status">{summary}</p>}
    </section>
  )
}
