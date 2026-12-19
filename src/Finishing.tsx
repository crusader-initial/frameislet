import { t } from './language'
import { useContext, useEffect, useRef, useState } from 'react'
import { Music, Upload } from 'lucide-react'
import { audioBudget, localTrack } from '../shared/finishing.mjs'
import type { timeline } from '../shared/timeline.mjs'
import { Studio } from './Nodes'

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
    if (mix[key].assetId === localTrack && !file)
      return t('请重新选择缺失的音频，或改为不添加。', 'Reselect the missing audio file or choose None.')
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
          {track.assetId === localTrack && (
            <option value={localTrack}>{track.file?.name || t('需重新选择音频', 'Reselect audio')}</option>
          )}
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
type Props = {
  range: ReturnType<typeof timeline>['shots']
  mix: Mix
  change: (mix: Mix) => void
  running: boolean
}
export default function Finishing({ range, mix, change, running }: Props) {
  const items = range.filter((s) => s.video)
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
              '从选段开头混音，旁白播放一次，配乐循环到片尾。本机 WAV、MP3 合计最多 96 MiB，刷新后需重选。',
              'Narration plays once from the start. Music loops to the end. Local WAV or MP3 files must be reselected after reload, up to 96 MiB total.',
            )}
          </p>
        </div>
      )}
    </fieldset>
  )
}
