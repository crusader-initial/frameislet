import { t } from './language'
import { useContext, useEffect, useRef, useState } from 'react'
import { Captions, FileDown, Music, Upload } from 'lucide-react'
import { audioBudget, decisions, editList, localTrack, subtitles } from '../shared/finishing.mjs'
import type { timeline } from '../shared/timeline.mjs'
import { Studio } from './Nodes'
import { download } from './model'

type Track = { assetId: string; volume: number; file?: File }
export type Mix = { enabled: boolean; source: number; voice: Track; music: Track }
export const initialMix: Mix = {
  enabled: false,
  source: 100,
  voice: { assetId: '', volume: 85 },
  music: { assetId: '', volume: 20 },
}
const keys = ['voice', 'music'] as const

export function mixProblem(mix: Mix) {
  if (!mix.enabled) return ''
  const size = keys.reduce((sum, key) => sum + (mix[key].file?.size || 0), 0)
  if (size > audioBudget)
    return t('旁白与配乐合计不能超过 96 MiB', 'Voice and music files must total 96 MiB or less.')
  for (const key of keys) {
    const file = mix[key].file
    if (file && (!file.size || !/[.](wav|mp3)$/i.test(file.name)))
      return t('请选择非空的 WAV 或 MP3 文件', 'Choose a nonempty WAV or MP3 file.')
  }
  return ''
}

export function exportOptions(payload: object, mix: Mix) {
  const form = new FormData()
  const config: { source: number; voice?: Omit<Track, 'file'>; music?: Omit<Track, 'file'> } = {
    source: mix.source,
  }
  if (mix.enabled)
    for (const key of keys) {
      const { file, assetId, volume } = mix[key]
      if (!assetId) continue
      config[key] = { assetId, volume }
      if (file) form.set(key, file, key + '.audio')
    }
  const text = JSON.stringify({ ...payload, mix: mix.enabled ? config : undefined })
  const headers: Record<string, string> = { 'X-Canvas': '1' }
  if (!form.has('voice') && !form.has('music'))
    return { headers: { ...headers, 'Content-Type': 'application/json' }, body: text }
  form.set('request', text)
  return { headers, body: form }
}

function Level({ label, value, change }: { label: string; value: number; change: (n: number) => void }) {
  return (
    <label className="post-level">
      <span>{label}</span>
      <input
        type="range"
        aria-label={label + t('音量', ' volume')}
        min={0}
        max={100}
        value={value}
        onChange={(e) => change(+e.target.value)}
      />
      <b>{value}%</b>
    </label>
  )
}
function TrackPicker({ name, track, change }: { name: string; track: Track; change: (sec: Track) => void }) {
  const { assets } = useContext(Studio)
  const audio = assets.filter((a) => a.kind === 'audio')
  const [local, setLocal] = useState('')
  const player = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    if (!track.file) return
    const url = URL.createObjectURL(track.file)
    setLocal(url)
    return () => URL.revokeObjectURL(url)
  }, [track.file])
  const src = track.file ? local : audio.find((a) => a.id === track.assetId)?.url
  useEffect(() => {
    if (player.current) player.current.volume = track.volume / 100
  }, [src, track.volume])
  return (
    <div className="post-track">
      <div>
        <select
          aria-label={name}
          value={track.assetId}
          onChange={(e) => change({ assetId: e.target.value, volume: track.volume })}
        >
          <option value="">
            {t('不添加', 'No ')}
            {name}
          </option>
          {track.file && <option value={localTrack}>{track.file.name}</option>}
          {audio.map((a) => (
            <option key={a.id} value={a.id}>
              {a.title} · {a.duration?.toFixed(1)}
              {t(' 秒', 's')}
            </option>
          ))}
        </select>
        <label className="post-file">
          <Upload />
          {t('本机文件', 'Local file')}
          <input
            type="file"
            aria-label={t('选择本机', 'Choose local ') + name}
            accept=".wav,.mp3"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) change({ assetId: localTrack, file, volume: track.volume })
              e.target.value = ''
            }}
          />
        </label>
      </div>
      {track.assetId && (
        <>
          <Level label={name} value={track.volume} change={(volume) => change({ ...track, volume })} />
          {src && (
            <audio
              ref={player}
              controls
              preload="metadata"
              aria-label={t('试听', 'Listen to ') + name}
              src={src}
            />
          )}
        </>
      )}
    </div>
  )
}
function saveText(name: string, extension: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
  download(url, name + '.' + extension)
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
type Props = {
  range: ReturnType<typeof timeline>['shots']
  mix: Mix
  change: (mix: Mix) => void
  running: boolean
}
export default function Finishing({ range, mix, change, running }: Props) {
  const { graph, edit } = useContext(Studio)
  const [selected, select] = useState('')
  const items = decisions(range)
  const nodes = new Map(graph.nodes.map((n) => [n.id, n.data]))
  const captions = new Map(
    items.map((s) => {
      const d = nodes.get(s.id)
      return [s.id, d?.caption ?? d?.shot?.line ?? '']
    }),
  )
  const srt = subtitles(items, captions)
  const id = items.find((s) => s.id === selected)?.id || items[0]?.id
  const title = graph.name + t(' · 粗剪', ' - Rough cut')
  return (
    <fieldset className="post-tools" disabled={running || !items.length}>
      <label className="post-enable">
        <input
          type="checkbox"
          checked={mix.enabled}
          onChange={(e) => change({ ...mix, enabled: e.target.checked })}
        />
        <Music />
        {t('混合原声、旁白与循环配乐', 'Mix audio, narration and music')}
      </label>
      {mix.enabled && (
        <div className="post-settings">
          <Level
            label={t('原声', 'Original')}
            value={mix.source}
            change={(source) => change({ ...mix, source })}
          />
          <TrackPicker
            name={t('旁白', 'Narration')}
            track={mix.voice}
            change={(voice) => change({ ...mix, voice })}
          />
          <TrackPicker
            name={t('配乐', 'Music')}
            track={mix.music}
            change={(music) => change({ ...mix, music })}
          />
          <p>
            {t(
              '从选段开头混音，旁白播放一次，配乐循环到片尾。本机 WAV、MP3 合计最多 96 MiB，仅用于本次导出。',
              'Narration plays once from the start. Music loops to the end. Local WAV or MP3 files are used only for this export, up to 96 MiB total.',
            )}
          </p>
        </div>
      )}
      {!!items.length && (
        <details
          onToggle={(e) => {
            if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'nearest' })
          }}
        >
          <summary>
            <Captions />
            {t('逐镜字幕与剪辑文件', 'Captions and edit list')}
          </summary>
          <div className="post-settings">
            <select
              aria-label={t('选择字幕镜头', 'Choose caption shot')}
              value={id}
              onChange={(e) => select(e.target.value)}
            >
              {items.map((item, i) => (
                <option value={item.id} key={item.id}>
                  {i + 1} · {item.title} · {(item.frames / 24).toFixed(2)}
                  {t(' 秒', 's')}
                </option>
              ))}
            </select>
            <textarea
              aria-label={t('镜头字幕', 'Shot caption')}
              maxLength={1000}
              placeholder={t('填写此镜字幕，留空跳过', 'Enter a caption or leave blank to skip.')}
              value={captions.get(id) || ''}
              onChange={(e) => edit(id, { caption: e.target.value }, true)}
            />
            <p>
              {t(
                '字幕默认取自对白，修改会自动保存到镜头。SRT 每镜一条，按裁切后时长对齐，不嵌入 MP4。',
                'Captions start from dialogue and save to each shot. Download a separate SRT with one cue per trimmed shot.',
              )}
            </p>
            <div className="post-downloads">
              <button
                className="minor"
                disabled={!srt}
                title={
                  srt
                    ? t('保存字幕', 'Save captions')
                    : t('请先填写至少一条字幕', 'Enter at least one caption.')
                }
                onClick={() => saveText(title, 'srt', srt)}
              >
                <FileDown />
                {t('字幕 SRT', 'Get SRT')}
              </button>
              <button className="minor" onClick={() => saveText(title, 'edl', editList(items, graph.name))}>
                <FileDown />
                {t('剪辑 EDL', 'Get EDL')}
              </button>
            </div>
            <p>
              {t(
                'EDL 记录所选范围的画面顺序和入出点，按 24 fps 导入剪辑软件后需重新链接原片。文件不含媒体和混音。',
                'The EDL stores video order and trim points. Import at 24 fps and relink the source clips. Media and audio mixes are excluded.',
              )}
            </p>
          </div>
        </details>
      )}
    </fieldset>
  )
}
