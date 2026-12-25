import { roleName } from '../shared/videoRoles.mjs'
import { videoCost } from '../shared/videoPricing.mjs'
import { costText } from './VideoChoice'
import { msr, msrGuide, msrQuality } from './ltx'
import { ChannelSummary, RunCost } from './ChannelCosts'
import { XyqBalance } from './XyqCredits'
import {
  resolutionsFor,
  validPublicVideo,
  validSeedanceVideo,
  audioSeconds,
  billableSeconds,
  providerFor,
  usesVideoField,
} from '../shared/providers.mjs'
import { useContext, useState, type ReactNode } from 'react'
import { team } from './team'
import {
  Columns2,
  HardDrive,
  Camera,
  ArrowDown,
  ArrowUp,
  ArrowDownToLine,
  Copy,
  Plus,
  Upload,
  X,
  Dices,
  Play,
  Crosshair,
} from 'lucide-react'
import { videoProblem, videoDescriptor } from '../shared/protocols.mjs'
import {
  assemble,
  inputs,
  samples,
  ORIGINAL,
  pinned,
  selectVersion,
  shotVersions,
  type ShotVersion,
} from '../shared/graph.mjs'
import cases from '../shared/cases.json'
import {
  api,
  download,
  downloadTake,
  getAsset,
  kindName,
  shortName,
  nodeRun,
  timeText,
  type Asset,
  type Health,
  type Connection,
  type Graph,
  type Input,
  type Overlay,
  type Run,
} from './model'
import {
  Button,
  Prompt,
  Studio,
  Thumb,
  cardRoles,
  referenceRoles,
  renderDuration,
  renderRatio,
  renderResolution,
  speakerOrder,
} from './Nodes'
import { describeRun, needsReview, unresolvedRun, isPending, elapsedTime } from '../shared/generation.mjs'
import { freshSeed } from '../shared/takes.mjs'
import './takes.css'
import { RunHelp, FinishedTiming } from './Generation'

import { Settings } from './Settings'
import ImageStudio from './ImageStudio'
import PromptLibrary from './PromptLibrary'
import { Impact } from './Impact'
import Marker from './Marker'
import { Review } from './Review'
import { Guide, EnglishGuide } from './Guide'
import { changeLabels, language, statusLabel, t, takeLabel } from './language'
import { Library } from './Workspace'
const titles = {
  import: t('导入中心', 'Import center'),
  storyboard: t('分镜表', 'Storyboard'),
  marker: t('颜色标签', 'Color label'),
  impact: t('引用与影响', 'Dependencies'),
  episode: t('制作进度', 'Production'),
  paint: t('图像生成', 'Image generator'),
  catalog: t('项目资产', 'Project assets'),
  frame: t('视频取帧', 'Extract frame'),
  variants: t('组合试片', 'Trial matrix'),
  snapshots: t('整集快照', 'Snapshots'),
  storage: t('素材空间', 'Media storage'),
  repeat: t('这组输入已经生成过', 'These inputs have been rendered before'),
  clips: t('下载单镜成片', 'Download a shot'),
  queue: t('批量生成', 'Batch'),
  timeline: t('整集时间线', 'Episode timeline'),
  compare: t('双版本对比', 'Compare takes'),
  shot: t('镜头编辑', 'Shot editor'),
  script: t('场次剧本', 'Scene script'),
  history: t('生成记录', 'History'),
  review: t('镜头检查', 'Review'),
  assets: t('素材库', 'Media library'),
  params: t('生成参数', 'Render settings'),
  context: t('生成上下文', 'Render inputs'),
  settings: t('模型连接', 'Model connection'),
  rename: t('重命名', 'Rename'),
  media: t('素材预览', 'Media preview'),
  templates: t('模板库', 'Templates'),
  help: t('画布指南', 'Guide & language'),
  prompt: t('编辑提示词', 'Edit prompt'),
  presets: t('提示词库', 'Prompt presets'),
  new: t('新建画布', 'New canvas'),
}
const mediaTabs = {
  '': t('全部', 'All'),
  image: t(kindName.image, 'Images'),
  video: t(kindName.video, 'Videos'),
  audio: t(kindName.audio, 'Audio'),
}
const mediaName = (a: Asset) => (a.generated ? t(shortName(a), 'Video · ' + a.id.slice(0, 5)) : shortName(a))
const exampleTitles: Record<string, string> = {
  boat: 'Single image · Drifting paper boat',
  pair: 'Two images · Subject and setting',
  video: 'Video · Reimagine a clip',
  scene: 'Image and video · Change the scene, keep the motion',
  sound: 'Image and audio · Ambient sound',
  dub: 'Video and audio · Audiovisual references',
  mix: 'Image, video and audio · All references',
  portrait: 'Single image · Portrait video',
}
type Props = {
  parent?: Overlay
  panel: Overlay
  connectShot: (id: string) => void
  health?: Health
  close: () => void
  placeTemplate: (graph: Graph) => void
  refreshAssets: () => Promise<void>
  connect: (connection: Connection) => void
  addAsset: (a: Asset) => void
  addFiles: () => void
  newProject: (key?: string, name?: string) => void
  setName: (value: string) => void
  resume: (run: Run, id?: string) => void
  locate: (id: string) => void
  notify: (msg: string) => void
}
function RepeatPanel({
  id,
  advanceTo,
  reviewed,
  close,
  notify,
}: {
  id: string
  reviewed?: string
  advanceTo?: string
  close: () => void
  notify: Props['notify']
}) {
  const { graph, runs, assets, takes, generate, edit, busy, protocol, videoModel, videoConnection } =
    useContext(Studio)
  const shot = graph.nodes.find((n) => n.id === id)
  const take = takes.get(id)
  const match = take?.repeat
  const run = match?.run
  const [seed, roll] = useState(() => freshSeed(runs, id, shot?.data.seed ?? 0))
  if (!take || !match || !run || !shot)
    return <p>{t('镜头已变化，请关闭后重新查看。', 'This shot has changed. Close and reopen this panel.')}</p>
  const same = take.matches.filter((v) => v.asset.id === match.asset.id)
  const amount = take.matches.length
  function useExisting() {
    if (!take || !match) return
    if (take.current?.finalized && !match.current)
      return notify(
        t(
          '本镜已定稿，在镜头编辑器里可预览或更换定稿',
          'This shot has a final take. Preview or replace it in the shot editor.',
        ),
      )
    if (!match.current) edit(take.resultId, selectVersion(match.id))
    close()
    notify(
      t(
        '已使用 ' + match.label + '，没有提交新任务',
        'Using ' + takeLabel(match.label) + '. No new job submitted.',
      ),
    )
  }
  return (
    <>
      <div className="repeat-summary">
        <video
          className="repeat-video"
          controls
          playsInline
          preload="metadata"
          key={match.id}
          src={match.asset.url + '#t=0.1'}
          aria-label={t('预览 ', 'Preview ') + takeLabel(match.label)}
        />
        <div>
          <h4>{shot.data.title}</h4>
          <p>
            {take.otherModel
              ? t(
                  '镜头输入与 ' +
                    match.label +
                    ' 相同，但模型或连接不同，或旧版没有记录来源。可以用当前模型再生成一版。',
                  'Inputs match ' +
                    takeLabel(match.label) +
                    '. Its model or connection differs or is unknown. Render with the current model to compare.',
                )
              : t(
                  '提示词、参考素材和参数与 ' + match.label + ' 相同。直接使用已有版本无需再次生成。',
                  'The prompt, media and settings match ' +
                    takeLabel(match.label) +
                    '. Reuse this take to skip rendering.',
                )}
          </p>
          {take.otherModel && (
            <small style={{ display: 'block', overflowWrap: 'anywhere' }}>
              {takeLabel(match.label)} · {run.model || t('默认模型', 'Default model')} ·{' '}
              {run.endpoint ? videoDescriptor(run.protocol).name : t('来源未知', 'Source unknown')}
              <br />
              {t('当前', 'Current')} · {videoModel || t('默认模型', 'Default model')} ·{' '}
              {videoDescriptor(protocol).name}
            </small>
          )}
          <div className="repeat-facts">
            <span>{renderRatio(run.protocol, run.input.ratio)}</span>
            <span>{renderDuration(run, assets)}</span>
            {usesVideoField(run.protocol, 'resolution') && (
              <span>{renderResolution(run.protocol, run.input.resolution)}</span>
            )}
            {usesVideoField(run.protocol, 'steps') && (
              <span>
                {run.input.steps}
                {t(' 步', ' steps')}
              </span>
            )}
            {usesVideoField(run.protocol, 'seed') && (
              <span>
                {t('种子', 'Seed')} {run.input.seed}
              </span>
            )}
          </div>
          {run.updated && (
            <small>
              {takeLabel(match.label)} {t('生成用时', 'render time')} {elapsedTime(run.updated - run.created)}
            </small>
          )}
        </div>
      </div>
      {same.length > 1 ? (
        <div className="repeat-note">
          {same.length > 4
            ? same.length + t(' 个版本', ' takes')
            : same.map((v) => takeLabel(v.label)).join(t('、', ', '))}{' '}
          {t('的视频文件完全相同。', 'share the same video file.')}
        </div>
      ) : (
        amount > 1 && (
          <div className="repeat-note">
            {t('已有 ' + amount + ' 个版本使用了这组输入。', amount + ' takes already use these inputs.')}
          </div>
        )
      )}
      {usesVideoField(protocol, 'seed') && (
        <div className="seed-variant">
          <div>
            <strong>{t('想试试不同的画面？', 'Try another look?')}</strong>
            <p>
              {t(
                '换种子会保留提示词和素材。重新生成会占用算力。',
                'A new seed keeps the prompt and media. Rendering again uses computing resources.',
              )}
            </p>
          </div>
          <button
            className="minor"
            title={t('随机换一个种子，不提交生成', 'Pick a random seed without rendering')}
            disabled={!!busy}
            onClick={() => roll(freshSeed(runs, id, seed))}
          >
            <Dices />
            {seed}
          </button>
        </div>
      )}
      <XyqBalance connection={videoConnection} />
      <div className="repeat-actions">
        <button className="minor repeat-use" autoFocus onClick={useExisting}>
          {match.current ? t('保留', 'Keep') : t('使用', 'Use')} {takeLabel(match.label)}
        </button>
        <button
          className="minor repeat-original"
          disabled={!!busy}
          onClick={() => generate(id, reviewed, { version: match.id }, advanceTo)}
        >
          {take.otherModel ? t('当前模型生成', 'Use current model') : t('按原参数生成', 'Render again')}
        </button>
        {usesVideoField(protocol, 'seed') && (
          <button
            className="primary repeat-new"
            disabled={!!busy}
            onClick={() => generate(id, reviewed, { version: match.id, seed }, advanceTo)}
          >
            <Dices />
            {t('换种子生成', 'Render with new seed')}
          </button>
        )}
      </div>
    </>
  )
}
function ClipPicker({ id, close }: { id: string; close: () => void }) {
  const { graph, takes } = useContext(Studio)
  const shots = graph.nodes.filter((n) => n.data.kind === 'generate')
  const clips = shots.flatMap((n) => {
    const take = takes.get(n.id)?.current
    return take ? [{ n, take }] : []
  })
  if (!clips.length)
    return (
      <p>
        {t(
          '还没有可下载的成片。生成完成后再来这里选择镜头。',
          'No videos to download yet. Choose a shot here once rendering finishes.',
        )}
      </p>
    )
  return (
    <>
      <p>
        {id ? t('所选镜头还没有成片。', 'This shot has no video yet. ') : ''}
        {t('请选择要下载的镜头，文件使用卡片当前选中的版本。', 'Choose a shot to download its active take.')}
      </p>
      {clips.map(({ n, take }) => (
        <button
          key={n.id}
          className="clip-choice"
          onClick={() => {
            downloadTake(n.data.title, take)
            close()
          }}
        >
          <Thumb asset={take.asset} />
          <strong>{n.data.title}</strong>
          <span>{takeLabel(take.label)}</span>
          <ArrowDownToLine />
        </button>
      ))}
    </>
  )
}
function AudioSummary({ input }: { input: Input }) {
  const { protocol, assets } = useContext(Studio)
  const vendor = providerFor(protocol)
  if (protocol === msr) return <p className="profile-cloud-note">{msrGuide}</p>
  if (!vendor?.maxAudio) return null
  const duration = audioSeconds(protocol, input, assets)
  const billed = duration && billableSeconds(protocol, input, assets)
  return (
    <p className="profile-cloud-note">
      {vendor.maxAudio === 2 && (
        <>
          {speakerOrder}
          <br />
        </>
      )}
      {duration ? (
        <>
          {t('音频总时长 ', 'Audio length ')}
          {duration}
          {t(' 秒', ' s')}
          {billed !== duration && t(' · 预计计费 ' + billed + ' 秒', ' · Estimated billing ' + billed + ' s')}
        </>
      ) : (
        t(
          '时长由音频决定，请检查配音数量和时长。',
          'Duration follows the audio. Check the number and length of the clips.',
        )
      )}
    </p>
  )
}

function CostPreview({ input }: { input: Input }) {
  const { protocol, videoModel: model, videoBase: base, assets, videoConnection } = useContext(Studio)
  if (protocol === 'xyq') return <XyqBalance connection={videoConnection} />
  if (!providerFor(protocol)?.referenceVideos) return null
  const quote = videoCost({ protocol, model, base }, input, assets)
  const audio = input.files.some((f) => assets.some((a) => a.id === f.id && a.kind === 'audio'))
  return (
    <div className="cost-preview" aria-live="polite">
      <strong>{costText(quote)}</strong>
      <span>
        {audio
          ? t('含音频参考，输出有声', 'Audio reference · sound enabled')
          : t('无声输出', 'Silent output')}
      </span>
      {quote && <small>{t(quote.detail, quote.english)}</small>}
      <small>
        {t('按公开单价估算，实际费用以平台账单为准。', 'List price estimate. Actual charges may differ.')}
      </small>
    </div>
  )
}

function VideoReference({
  asset,
  label,
  refresh,
}: {
  asset: Asset
  label: string
  refresh: Props['refreshAssets']
}) {
  const { protocol, limits, busy } = useContext(Studio)
  const ark = protocol === 'seedance'
  const saved = (ark ? asset.seedanceVideo : asset.happywanVideo) || ''
  const [draft, setDraft] = useState(saved)
  const [saving, setSaving] = useState(false)
  const [error, report] = useState('')
  const value = draft.trim()
  const required = ark || !limits.temporaryVideo
  const valid = !value || (ark ? validSeedanceVideo(value) : validPublicVideo(value))
  async function save(text: string) {
    if (saving || busy) return
    setSaving(true)
    report('')
    try {
      await api('assets/video-reference', { id: asset.id, protocol, value: text, previous: asset.mappingId })
      await refresh()
    } catch (e) {
      report(e instanceof Error ? statusLabel(e.message) : t('无法保存，请重试。', 'Save failed. Try again.'))
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="video-reference">
      <strong>
        {label} · {asset.title || asset.name}
      </strong>
      <small>
        {saved
          ? t('已绑定 · 仅发送所填地址或素材 ID', 'Linked · sends the URL or ID only')
          : required
            ? t('生成前需绑定同一段视频。', 'Link the same video before rendering.')
            : t(
                '未绑定时将临时上传至百炼，链接有效期 48 小时。',
                'If unlinked, Model Studio will temporarily store this video for 48 hours.',
              )}
      </small>
      <div className="row">
        <input
          aria-label={label + t('视频绑定', ' video link')}
          value={draft}
          spellCheck={false}
          autoComplete="off"
          maxLength={1024}
          onChange={(e) => {
            setDraft(e.target.value)
            report('')
          }}
          placeholder={ark ? 'asset://…  /  https://…' : 'https://…'}
        />
        <button
          className="minor"
          disabled={!!busy || saving || !valid || value === saved || !value}
          onClick={() => void save(value)}
        >
          {saving ? t('保存中', 'Saving') : t('绑定', 'Link')}
        </button>
        {saved && (
          <button className="minor" disabled={!!busy || saving} onClick={() => void save('')}>
            {t('解绑', 'Unlink')}
          </button>
        )}
      </div>
      <small>
        {ark && t('可填方舟 asset:// 素材 ID。', 'Ark asset:// IDs accepted. ')}
        {t(
          '仅用无签名的公开 HTTPS 视频直链。此绑定适用于个人空间内使用该素材的所有画布，不随工程导出。',
          'Only unsigned public HTTPS video links. Applies to this asset across your workspace. Excluded from exports.',
        )}
      </small>
      {(!valid || error) && (
        <small role="alert">
          {error ||
            t(
              '请检查格式，不要填写带参数或凭据的链接。',
              'Check the format. Remove query strings or credentials.',
            )}
        </small>
      )}
    </div>
  )
}

function ContextPanel({
  id,
  notify,
  refreshAssets,
}: {
  id: string
  notify: Props['notify']
  refreshAssets: Props['refreshAssets']
}) {
  const {
    graph,
    assets,
    runs,
    order,
    disconnect,
    open,
    takes,
    protocol,
    videoModel,
    limits,
    shotRoute,
    chooseShot,
  } = useContext(Studio)
  const take = takes.get(id)
  const refs = inputs(graph, id, assets, runs)
  const input = assemble(graph, id, assets, runs, protocol)
  const roles = cardRoles(protocol, graph.nodes.find((n) => n.id === id)?.data, refs)
  const error = shotRoute(id).error || videoProblem(input, assets, protocol, limits)
  const descriptor = videoDescriptor(protocol)
  const preview = descriptor.preview(
    input,
    videoModel,
    refs.filter((r) => r.kind !== 'text'),
    t('缺失', 'Missing'),
  )
  return (
    <>
      {error && (
        <div role="alert" className="task-help" data-tone="bad">
          <strong>{t('暂时无法生成', 'Cannot render yet')}</strong>
          <div>{statusLabel(error)}</div>
          {((input.resolution && limits.resolutions && !limits.resolutions.includes(input.resolution)) ||
            (usesVideoField(protocol, 'ratio') && !limits.ratios.includes(input.ratio)) ||
            (usesVideoField(protocol, 'duration') && !limits.durations.includes(input.duration)) ||
            (usesVideoField(protocol, 'steps') &&
              (input.steps < limits.minSteps || input.steps > limits.maxSteps)) ||
            (providerFor(protocol)?.seed && input.seed > 2147483647)) && (
            <button type="button" className="minor" onClick={() => open({ type: 'params', id })}>
              {t('调整生成参数', 'Adjust render settings')}
            </button>
          )}
        </div>
      )}
      <button type="button" className="minor tm-private" onClick={() => chooseShot(id)}>
        {t('本镜模型与素材角色', 'Shot model and roles')} · {shotRoute(id).model}
      </button>
      {!!take?.changes.length && (
        <div className="repeat-note">
          {t(
            '与当前成片 ' +
              (take.current?.label || '') +
              ' 相比，' +
              changeLabels(take.changes) +
              '已变化。原成片仍可使用。',
            changeLabels(take.changes) +
              ' changed since the current take ' +
              (takeLabel(take.current?.label) || '') +
              '. You can still use it.',
          )}
        </div>
      )}
      <p>
        {t(
          '调整素材顺序时，镜头提示词里的编号会跟随素材更新。上游文本按列表顺序拼接在前，里面的编号需手动核对。',
          'Reordering media updates the numbers in the shot prompt. Text nodes are prepended in list order. Check the numbers in those nodes manually.',
        )}
      </p>
      <AudioSummary input={input} />
      <CostPreview input={input} />
      {!team.share &&
        (protocol === 'seedance' || protocol === 'happywan') &&
        refs.map(
          (r, i) =>
            r.kind === 'video' &&
            r.asset &&
            refs.findIndex((x) => x.asset?.id === r.asset?.id) === i && (
              <VideoReference
                key={[protocol, r.asset.id, r.asset.mappingId].join(':')}
                label={r.label}
                asset={r.asset}
                refresh={refreshAssets}
              />
            ),
        )}
      {refs.map((r, i) => (
        <div key={r.source} className="ref-row">
          <div className="mini">{r.kind === 'text' ? 'T' : <Thumb asset={r.asset} />}</div>
          <span>
            {r.label}
            {roles[i] && (
              <>
                <br />
                {roles[i]}
              </>
            )}
          </span>
          <strong title={r.title}>{r.title}</strong>
          {r.kind === 'audio' && !!r.asset?.duration && (
            <small>
              {+r.asset.duration.toFixed(2)} s
              {protocol === msr && r.asset.duration > 5 && t(' · 取前 5 秒', ' · First 5 s')}
            </small>
          )}
          <Button title={t('上移', 'Move up')} disabled={!i} onClick={() => order(id, i, i - 1)}>
            <ArrowUp />
          </Button>
          <Button
            title={t('下移', 'Move down')}
            disabled={i === refs.length - 1}
            onClick={() => order(id, i, i + 1)}
          >
            <ArrowDown />
          </Button>
          <Button title={t('移除引用', 'Remove reference')} onClick={() => disconnect(r.source, id)}>
            <X />
          </Button>
        </div>
      ))}
      <button className="minor" onClick={() => open({ type: 'assets', id })}>
        <Plus />
        {t('添加素材', 'Add media')}
      </button>
      <h4>{t('最终提示词', 'Final prompt')}</h4>
      <p className="full-prompt">{input.prompt || t('尚未填写', 'No prompt yet')}</p>
      <details>
        <summary>
          POST {descriptor.path} · {descriptor.format}
        </summary>
        <pre>{preview}</pre>
        <button
          className="minor"
          onClick={() =>
            navigator.clipboard
              .writeText(preview)
              .then(() => notify(t('已复制请求字段', 'Request fields copied')))
              .catch(() => notify(t('无法访问剪贴板', 'Clipboard unavailable')))
          }
        >
          <Copy />
          {t('复制字段', 'Copy fields')}
        </button>
      </details>
    </>
  )
}
function Version({
  run,
  take,
  resume,
  refreshAssets,
  locate,
  close,
  notify,
}: Pick<Props, 'resume' | 'locate' | 'close' | 'notify' | 'refreshAssets'> & {
  run: Run
  take?: ShotVersion
}) {
  const {
    assets,
    graph,
    edit,
    open,
    chooseVideo,
    restoreShot,
    offline,
    generate,
    busy,
    runs,
    protocol,
    limits,
  } = useContext(Studio)
  const info = describeRun(run, offline)
  const latest = nodeRun(runs, run.nodeId)?.id === run.id
  const shot = graph.nodes.find((n) => n.id === run.nodeId)
  const [videoId, set] = useState('')
  const [ending, end] = useState(false)
  async function endTracking() {
    if (ending) return
    end(true)
    try {
      await api('jobs/end-tracking', {
        id: run.id,
        projectId: graph.id,
        confirmed: true,
        ...(run.personal && run.videoId && { confirmedVideoId: run.videoId }),
      })
      await refreshAssets()
      notify(
        t(
          '已结束本机跟踪。历史记录保留，远端任务未取消。',
          'Tracking ended. History kept. No remote job was cancelled.',
        ),
      )
    } catch (e) {
      notify(statusLabel((e as Error).message))
    } finally {
      end(false)
    }
  }
  const node = graph.nodes.find((n) => n.data.owner === run.nodeId)
  const asset = getAsset(assets, run.assetId)
  const p = run.input
  const roles = run.sourceOnly
    ? []
    : referenceRoles(
        run.protocol,
        p.files.map((f) => getAsset(assets, f.id)?.kind),
        p.ltxBackground,
      ).map((role, i) => (p.files[i].role ? roleName(p.files[i].role, language === 'en') : role))
  const canReuse = (field: string) => usesVideoField(run.protocol, field) && usesVideoField(protocol, field)
  const reusable = run.sourceOnly
    ? {}
    : {
        ...(protocol === msr && run.protocol === msr
          ? { ltxResolution: p.resolution || '480p', ltxBackground: !!p.ltxBackground }
          : protocol !== msr &&
              run.protocol !== msr &&
              canReuse('resolution') &&
              limits.resolutions?.includes(p.resolution || '720p')
            ? { resolution: p.resolution || '720p' }
            : {}),
        ...(canReuse('ratio') && limits.ratios.includes(p.ratio) ? { ratio: p.ratio } : {}),
        ...(canReuse('seed') && (!providerFor(protocol) || p.seed <= 2147483647) ? { seed: p.seed } : {}),
        ...(canReuse('steps') && p.steps >= limits.minSteps && p.steps <= limits.maxSteps
          ? { steps: p.steps }
          : {}),
        ...(canReuse('duration') && limits.durations.includes(p.duration) ? { duration: p.duration } : {}),
      }
  return (
    <section className="version">
      <div className="row">
        {take && <span className="version-number">{takeLabel(take.label)}</span>}
        <b title={shot?.data.title} className="task-name">
          {shot?.data.title || t('已移除的镜头', 'Removed shot')}
        </b>
        {take?.current && <small className="in-use">{t('使用中', 'Active')}</small>}
        <span className="spacer" />
        <small>{new Date(run.created).toLocaleString(t('zh-CN', 'en-GB'), { hour12: false })}</small>
      </div>
      {!take && <RunHelp run={run} offline={offline} />}
      <FinishedTiming run={run} />
      <RunCost run={run} refresh={refreshAssets} />
      {run.videoId && (
        <div className="job-id">
          <span>
            {t('任务 ID　', 'Job ID ')}
            {run.videoId}
          </span>
          <Button
            title={t('复制任务 ID', 'Copy job ID')}
            onClick={() =>
              navigator.clipboard
                .writeText(run.videoId!)
                .then(() => notify(t('已复制任务 ID', 'Job ID copied')))
                .catch(() => notify(t('请选中任务 ID 手动复制', 'Select the job ID and copy it manually.')))
            }
          >
            <Copy />
          </Button>
        </div>
      )}
      {needsReview(run) && (
        <div className="task-recovery">
          {team.mode === 'team' && !run.videoId ? (
            <p>
              {t(
                '请联系管理员核对模型服务记录。团队模式只允许恢复本账号已关联的远端任务。',
                'Ask your administrator to check service records. Only remote jobs already linked to your account can be resumed.',
              )}
            </p>
          ) : (
            <>
              {!run.videoId && run.protocol === 'xyq' && (
                <p>
                  {t(
                    '请从小云雀核对 thread_id 和 run_id，再按「thread_id 字符数_thread_id_run_id」填写。例如 thread_id 为 abc、run_id 为 def 时填 3_abc_def。',
                    'Verify both Xiaoyunque IDs. Enter thread length_thread_id_run_id. For thread abc and run def, use 3_abc_def.',
                  )}
                </p>
              )}
              {!run.videoId && (
                <input
                  aria-label={t('远端任务 ID', 'Remote job ID')}
                  placeholder={t('核对后填写远端任务 ID', 'Enter the verified remote job ID')}
                  value={videoId}
                  onChange={(e) => set(e.target.value)}
                />
              )}
              <button
                className="minor"
                disabled={!run.videoId && !videoId.trim()}
                onClick={() => resume(run, videoId.trim())}
              >
                {run.status === 'download_failed'
                  ? t('重新下载成片', 'Retry download')
                  : t('恢复查询', 'Resume tracking')}
              </button>
            </>
          )}
          {((run.status === 'uncertain' && !run.videoId) || (run.personal && run.videoId)) && (
            <details>
              <summary>{t('结束本机跟踪', 'End local tracking')}</summary>
              {run.personal && run.videoId && (
                <p>
                  {t(
                    '若旧密钥已失效，请先到平台核对任务和费用，保存所需成片。结束跟踪后才能更换账号密钥或移除账号。',
                    'If the old key has expired, check the job and charges on the provider site and save your video before ending tracking and replacing the key.',
                  )}
                </p>
              )}
              <p>
                {t(
                  '请先在服务端确认未受理，或确认不再追踪。结束后保留本机历史，不会取消远端任务或自动重提。此记录将不能再恢复查询。',
                  'Check the service first. This keeps the history but ends recovery for this record. It does not cancel or resubmit a remote job.',
                )}
              </p>
              <button
                className="minor"
                disabled={ending || !!videoId.trim()}
                onClick={() => void endTracking()}
              >
                {t('已核对，结束跟踪', 'Confirmed, end tracking')}
              </button>
            </details>
          )}
          {shot && !busy && unresolvedRun(runs, run.nodeId)?.id === run.id && (
            <details>
              <summary>{t('需要重新生成？', 'Render again?')}</summary>
              <p>
                {t(
                  '请先确认原任务没有在运行。重新生成会使用当前镜头参数，再次占用算力。',
                  'First confirm the original job has stopped. A new render will use the current shot settings and more computing resources.',
                )}
              </p>
              <button className="minor" onClick={() => generate(run.nodeId, run.id)}>
                {t('已核对，重新生成', 'Confirmed, render again')}
              </button>
            </details>
          )}
        </div>
      )}
      {run.status === 'failed' && (
        <div className="row task-options">
          {info.action === 'settings' && (
            <button className="minor" onClick={chooseVideo}>
              {t('检查连接', 'Check connection')}
            </button>
          )}
          {shot && (
            <button className="minor" onClick={() => open({ type: 'context', id: run.nodeId })}>
              {t('检查输入', 'Check inputs')}
            </button>
          )}
          {shot && latest && (
            <button className="minor" disabled={!!busy} onClick={() => generate(run.nodeId)}>
              {t('按当前设置重新生成', 'Render with current settings')}
            </button>
          )}
        </div>
      )}
      {asset && (
        <button className="poster" onClick={() => open({ type: 'media', id: asset.id })}>
          <Thumb asset={asset} />
          <Play />
        </button>
      )}
      {(run.endpoint || run.model) && (
        <small style={{ display: 'block', overflowWrap: 'anywhere' }}>
          {run.endpoint ? videoDescriptor(run.protocol).name + ' · ' : ''}
          {run.model || t('服务默认模型', 'Default model')}
        </small>
      )}
      {run.sourceOnly ? (
        <p>
          {t(
            '源平台未提供生成参数，可切换、对比或下载此版本。',
            'No render settings were provided. You can select, compare or download this take.',
          )}
        </p>
      ) : (
        <>
          <p className="full-prompt">{p.prompt}</p>
          <div className="source-summary">
            {p.files.map((f, i) => (
              <button key={f.label} onClick={() => open({ type: 'media', id: f.id })} title={f.title}>
                {f.label} · {roles[i] && roles[i] + ' · '}
                {f.title}
              </button>
            ))}
          </div>
          <small>
            {renderRatio(run.protocol, p.ratio)}　{renderDuration(run, assets)}　
            {usesVideoField(run.protocol, 'steps')
              ? p.steps + t(' 步', ' steps')
              : renderResolution(run.protocol, p.resolution)}
            {usesVideoField(run.protocol, 'seed') && ' · ' + t('种子 ', 'Seed ') + p.seed}
          </small>
        </>
      )}
      <div className="row wrap">
        {node && (
          <Button
            title={t('定位节点', 'Locate node')}
            onClick={() => {
              close()
              locate(run.nodeId)
            }}
          >
            <Crosshair />
          </Button>
        )}
        {asset && node && (
          <button
            className="minor"
            onClick={() => {
              if (node.data.finalized) return open({ type: 'shot', id: run.nodeId, previewId: run.id })
              edit(node.id, selectVersion(run.id))
              close()
              locate(node.id)
            }}
          >
            {node.data.finalized ? t('查看候选', 'Preview take') : t('使用该版本', 'Use take')}
          </button>
        )}
        {node && Object.keys(reusable).length > 0 && (
          <button
            className="minor"
            onClick={() => {
              edit(run.nodeId, reusable)
              notify(t('已套用此版本支持的参数', 'Applied supported settings from this take.'))
            }}
          >
            {t('复用参数', 'Reuse settings')}
          </button>
        )}
        {!run.sourceOnly && (
          <button
            className="minor"
            title={t(
              '从本次的完整提示词、参考素材和参数创建新的镜头，不自动生成',
              'Create a shot with the full prompt, references and settings from this job. Rendering stays manual.',
            )}
            onClick={() => restoreShot(run)}
          >
            {t('还原为新镜头', 'Restore as new shot')}
          </button>
        )}
        {asset && (
          <Button title={t('下载本版本', 'Download take')} onClick={() => download(asset.url, asset.name)}>
            <ArrowDownToLine />
          </Button>
        )}
      </div>
    </section>
  )
}
export function Panel({
  connectShot,
  parent,
  panel,
  health,
  close,
  connect,
  placeTemplate,
  refreshAssets,
  addAsset,
  addFiles,
  newProject,
  setName,
  resume,
  locate,
  notify,
}: Props) {
  const { type, id = '' } = panel
  const {
    graph,
    edit,
    assets,
    runs,
    open,
    busy,
    attempt,
    offline,
    protocol,
    videoModel,
    limits,
    images,
    takes: inspections,
  } = useContext(Studio)
  const node = graph.nodes.find((n) => n.id === id)
  const data = node?.data
  const asset = getAsset(assets, id)
  const [text, set] = useState(type === 'rename' ? data?.title || graph.name : '')
  const [tab, choose] = useState('')
  const vendor = providerFor(protocol)
  const [steps, setSteps] = useState(String(data?.steps ?? 12))
  const resolutions = limits.resolutions ?? resolutionsFor(protocol, videoModel)
  const [resolution, setResolution] = useState(
    protocol === msr ? data?.ltxResolution || '480p' : data?.resolution || '720p',
  )
  const sourceTiming = protocol === 'happywan' && data?.videoMode === 'edit'
  const canSetRatio =
    usesVideoField(protocol, 'ratio') &&
    !(protocol === 'happywan' && ['edit', 'extend', 'first', 'frames'].includes(data?.videoMode || ''))
  const canSetDuration = usesVideoField(protocol, 'duration') && !sourceTiming
  const canSetSteps = usesVideoField(protocol, 'steps')
  const canSetSeed = usesVideoField(protocol, 'seed')
  const [seed, setSeed] = useState(String(data?.seed ?? 3100))
  const [duration, setDuration] = useState(data?.duration ?? 5)
  const [ratio, setRatio] = useState(data?.ratio || '16:9')
  const replacing = data && ['image', 'audio', 'video'].includes(data.kind) ? data.kind : undefined
  const filtered = assets.filter(
    (a) =>
      (!replacing || replacing === a.kind) &&
      (!tab || a.kind === tab) &&
      [a.name, mediaName(a)].join(' ').toLowerCase().includes(text.toLowerCase()),
  )
  const history =
    type === 'history'
      ? runs.filter((r) => !id || r.nodeId === id).sort((a, b) => Number(isPending(b)) - Number(isPending(a)))
      : []
  const local = attempt && (!id || attempt.nodeId === id) ? attempt : undefined
  const results =
    type === 'history'
      ? graph.nodes.filter((n) => n.data.kind === 'result' && (!id || n.data.owner === id))
      : []
  const takes = results.flatMap((n) => shotVersions(n.data, runs, assets).map((v) => ({ ...v, node: n })))
  const originals = takes.filter((v) => v.id === ORIGINAL)
  const numbered = new Map(takes.map((v) => [v.id, v]))
  const side = ['assets', 'history', 'review'].includes(type)
  let content: ReactNode
  switch (type) {
    case 'repeat':
      content = (
        <RepeatPanel
          advanceTo={panel.advanceTo}
          id={id}
          reviewed={panel.reviewed}
          close={close}
          notify={notify}
        />
      )
      break
    case 'clips':
      content = <ClipPicker id={id} close={close} />
      break
    case 'review':
      content = <Review focus={locate} close={close} />
      break
    case 'script':
      content = (
        <>
          <textarea
            aria-label={t('场次剧本', 'Scene script')}
            value={data?.text || ''}
            onChange={(e) => edit(id, { text: e.target.value }, true)}
          />
          <div className="modal-actions">
            <button className="primary" onClick={close}>
              {t('完成', 'Done')}
            </button>
          </div>
        </>
      )
      break
    case 'media':
      content = asset ? (
        <div className="lightbox">
          {asset.kind === 'image' ? (
            <img src={asset.url} alt={asset.title} />
          ) : asset.kind === 'audio' ? (
            <audio autoPlay controls src={asset.url} />
          ) : (
            <video autoPlay controls playsInline src={asset.url} />
          )}
          <div className="row">
            <span>{asset.name}</span>
            {asset.kind === 'audio' && !!asset.duration && <small>{+asset.duration.toFixed(2)} s</small>}
            <div className="spacer" />
            {asset.kind === 'video' && (
              <button
                className="minor"
                onClick={(e) =>
                  open({
                    type: 'frame',
                    id: asset.id,
                    time: e.currentTarget.closest('.lightbox')?.querySelector('video')?.currentTime,
                  })
                }
              >
                <Camera />
                {t('取帧', 'Extract frame')}
              </button>
            )}
            <Button title={t('下载素材', 'Download media')} onClick={() => download(asset.url, asset.name)}>
              <ArrowDownToLine />
            </Button>
          </div>
        </div>
      ) : (
        <p>{t('找不到这份素材', 'Media not found')}</p>
      )
      break
    case 'assets':
      content = (
        <>
          {!id && (
            <button
              className="minor block tm-private"
              style={{ marginBottom: 10 }}
              onClick={() => open({ type: 'storage' })}
            >
              <HardDrive />
              {t('素材空间', 'Media storage')}
            </button>
          )}
          {!replacing && (
            <button
              className="minor block tm-private"
              style={{ marginBottom: 10 }}
              onClick={() => open({ type: 'catalog', id: id || undefined })}
            >
              {t('项目资产 · 角色 / 场景', 'Project assets · Characters and scenes')}
            </button>
          )}
          <button className="primary block" onClick={addFiles}>
            <Upload />
            {t('上传素材', 'Upload media')}
          </button>
          <p>
            {replacing
              ? t(
                  '选择同类型素材替换「' + data!.title + '」，保留连线和编号',
                  'Choose a file of the same type to replace “' +
                    data!.title +
                    '”. Links and numbering stay intact.',
                )
              : id
                ? t('选择一份素材连接到当前生成节点', 'Choose a file to connect to the current generator.')
                : t(
                    '选择素材添加到画布，或直接拖入本地文件',
                    'Choose media to add to the canvas or drop local files here.',
                  )}
          </p>
          <input
            type="search"
            placeholder={t('搜索素材', 'Search media')}
            value={text}
            onChange={(e) => set(e.target.value)}
          />
          {!replacing && (
            <div className="tabs">
              {Object.entries(mediaTabs).map(([k, label]) => (
                <button key={k} className={k === tab ? 'active' : ''} onClick={() => choose(k)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="library">
            {filtered.map((a) => (
              <button key={a.id} onClick={() => addAsset(a)} title={a.name}>
                <div>
                  <Thumb asset={a} />
                  {a.duration && (
                    <small>{a.kind === 'audio' ? +a.duration.toFixed(2) + ' s' : timeText(a.duration)}</small>
                  )}
                </div>
                <span>{mediaName(a)}</span>
              </button>
            ))}
          </div>
          {!filtered.length && <p>{t('没有匹配的素材', 'No matching media')}</p>}
        </>
      )
      break
    case 'history':
      content = (
        <>
          {local && <RunHelp run={local} offline={offline} />}
          <ChannelSummary runs={history} />
          {!!takes.length && (
            <button className="minor block" onClick={() => open({ type: 'compare', id })}>
              <Columns2 />
              {t('双版本对比', 'Compare takes')}
            </button>
          )}
          {id && (
            <div className="row">
              <button className="minor" onClick={() => open({ type })}>
                {t('查看整个画布', 'All shots')}
              </button>
              {results[0]?.data.finalized && (
                <button className="minor" onClick={() => open({ type: 'shot', id })}>
                  {t('管理定稿', 'Manage final take')}
                </button>
              )}
              {results[0] && !results[0].data.finalized && pinned(results[0].data, runs) && (
                <button
                  className="minor"
                  onClick={() => {
                    edit(results[0].id, selectVersion())
                    close()
                  }}
                >
                  {t('跟随最新成片', 'Follow latest take')}
                </button>
              )}
            </div>
          )}
          {!local && !history.length && !originals.length && (
            <p>
              {t(
                '还没有生成记录。每次生成都会保留提示词、输入、参数和成片。',
                'No history yet. Each render saves the prompt, inputs, settings and video.',
              )}
            </p>
          )}
          {history.map((run) => (
            <Version
              key={run.id}
              take={numbered.get(run.id)}
              {...{ run, resume, locate, close, notify, refreshAssets }}
            />
          ))}
          {originals.map(({ node: result, asset: clip, current }) => (
            <section className="version" key={result.id}>
              <div className="row">
                <b className="version-number">{takeLabel('V0 原版')}</b>
                {current && <small className="in-use">{t('使用中', 'Active')}</small>}
                <span className="spacer" />
                <small>{t('导入成片', 'Imported video')}</small>
              </div>
              <button className="poster" onClick={() => open({ type: 'media', id: clip.id })}>
                <Thumb asset={clip} />
                <Play />
              </button>
              <p>
                {graph.nodes.find((n) => n.id === result.data.owner)?.data.title} · {clip.name}
              </p>
              <div className="row wrap">
                <Button
                  title={t('定位节点', 'Locate node')}
                  onClick={() => {
                    close()
                    locate(result.id)
                  }}
                >
                  <Crosshair />
                </Button>
                <button
                  className="minor"
                  onClick={() => {
                    if (result.data.finalized)
                      return open({ type: 'shot', id: result.data.owner, previewId: ORIGINAL })
                    edit(result.id, selectVersion(ORIGINAL))
                    close()
                    locate(result.id)
                  }}
                >
                  {result.data.finalized ? t('预览原版', 'Preview original') : t('使用原版', 'Use original')}
                </button>
                <Button
                  title={t('下载原版', 'Download original')}
                  onClick={() => download(clip.url, clip.name)}
                >
                  <ArrowDownToLine />
                </Button>
              </div>
            </section>
          ))}
        </>
      )
      break
    case 'context':
      content = <ContextPanel id={id} notify={notify} refreshAssets={refreshAssets} />
      break
    case 'presets':
      content = <PromptLibrary panel={panel} close={close} notify={notify} />
      break
    case 'prompt':
      content = (
        <>
          <Prompt id={id} large />
          <div className="modal-actions">
            <button className="minor" onClick={() => open({ type: 'context', id })}>
              {t('查看上下文', 'Inspect inputs')}
            </button>
            <button className="primary" onClick={close}>
              {t('完成', 'Done')}
            </button>
          </div>
        </>
      )
      break
    case 'rename':
    case 'new':
      content = (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (text.trim()) type === 'new' ? newProject('', text.trim()) : setName(text.trim())
          }}
        >
          <input
            maxLength={80}
            value={text}
            autoFocus
            onFocus={(e) => e.target.select()}
            placeholder={t('输入画布名称', 'Enter canvas name')}
            onChange={(e) => set(e.target.value)}
          />
          <div className="modal-actions">
            <button type="button" className="minor" onClick={close}>
              {t('取消', 'Cancel')}
            </button>
            <button className="primary" disabled={!text.trim()}>
              {type === 'new' ? t('创建', 'Create') : t('保存', 'Save')}
            </button>
          </div>
        </form>
      )
      break
    case 'params':
      content = (
        <form
          className="controls"
          onSubmit={(e) => {
            e.preventDefault()
            if (
              (canSetSeed && !Number.isSafeInteger(+seed)) ||
              (canSetSteps && !Number.isSafeInteger(+steps))
            )
              return notify(t('种子与步数必须为安全整数', 'Seed and steps must be safe integers.'))
            if (canSetRatio && !limits.ratios.includes(ratio))
              return notify(t('请选择模型支持的画幅。', 'Choose a supported aspect ratio.'))
            if (canSetDuration && !limits.durations.includes(duration))
              return notify(t('请选择模型支持的时长。', 'Choose a supported duration.'))
            if (resolutions.length && !resolutions.includes(resolution))
              return notify(t('请选择支持的分辨率', 'Choose a supported resolution.'))
            edit(id, {
              ...(protocol === msr
                ? { ltxResolution: resolution }
                : resolutions.length
                  ? { resolution }
                  : {}),
              ...(canSetSeed ? { seed: +seed } : {}),
              ...(canSetSteps ? { steps: +steps } : {}),
              ...(canSetRatio ? { ratio } : {}),
              ...(canSetDuration ? { duration } : {}),
            })
            close()
          }}
        >
          {vendor && (
            <p className="profile-cloud-note">
              {vendor.name} · {t(vendor.help, vendor.english)}
            </p>
          )}
          {resolutions.length > 0 && (
            <label>
              {t('输出分辨率', 'Output resolution')}
              <select value={resolution} onChange={(e) => setResolution(e.target.value)}>
                {!resolutions.includes(resolution) && (
                  <option disabled value={resolution}>
                    {resolution} · {t('不支持', 'Unsupported')}
                  </option>
                )}
                {resolutions.map((r) => (
                  <option key={r} value={r}>
                    {protocol === msr ? msrQuality(r) : r}
                  </option>
                ))}
              </select>
            </label>
          )}
          {sourceTiming ? (
            <p>
              {t('编辑时沿用原片的时长和画幅。', 'Editing keeps the original duration and aspect ratio.')}
            </p>
          ) : (
            !canSetDuration && data && <AudioSummary input={assemble(graph, id, assets, runs, protocol)} />
          )}
          {canSetRatio && (
            <label>
              {t('画幅比例', 'Aspect ratio')}
              <select value={ratio} onChange={(e) => setRatio(e.target.value)}>
                {!limits.ratios.includes(ratio) && (
                  <option disabled value={ratio}>
                    {ratio} · {t('不支持', 'Unavailable')}
                  </option>
                )}
                {limits.ratios.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
          )}
          {canSetDuration && (
            <label>
              {t('视频时长', 'Duration')}
              <span>
                {duration}
                {t(' 秒', ' s')}
              </span>
              {limits.durations.length === 12 &&
              limits.durations.every((n, i) => n === i + 4) &&
              limits.durations.includes(duration) ? (
                <input
                  type="range"
                  value={duration}
                  min="4"
                  max="15"
                  onChange={(e) => setDuration(+e.target.value)}
                />
              ) : (
                <select value={duration} onChange={(e) => setDuration(+e.target.value)}>
                  {!limits.durations.includes(duration) && (
                    <option disabled value={duration}>
                      {duration} s · {t('不支持', 'Unavailable')}
                    </option>
                  )}
                  {limits.durations.map((n) => (
                    <option key={n} value={n}>
                      {n} s
                    </option>
                  ))}
                </select>
              )}
            </label>
          )}
          {!!resolutions.length && data && (
            <CostPreview
              input={{ ...assemble(graph, id, assets, runs, protocol), ratio, duration, resolution }}
            />
          )}
          {canSetSteps && (
            <label>
              {t('推理步数', 'Steps')}
              <input
                type="number"
                min={limits.minSteps}
                max={limits.maxSteps}
                required
                step="1"
                value={steps}
                onChange={(e) => setSteps(e.target.value)}
              />
            </label>
          )}
          {canSetSeed && (
            <label>
              {t('随机种子', 'Random seed')}
              <div className="row">
                <input
                  type="number"
                  min="0"
                  max={vendor ? 2147483647 : undefined}
                  required
                  step="1"
                  value={seed}
                  onChange={(e) => setSeed(e.target.value)}
                />
                <Button
                  title={t('随机种子', 'Random seed')}
                  onClick={() => setSeed(String(Math.floor(Math.random() * 2147483647)))}
                >
                  <Dices />
                </Button>
              </div>
            </label>
          )}
          {protocol === msr ? (
            <p className="profile-cloud-note">
              {msrQuality(resolution)} · 24 fps
              <br />
              {resolution === '960p'
                ? t(
                    '先生成 480p，再放大精修，耗时和显存需求更高。',
                    'Renders at 480p, then upscales and refines. Uses more time and memory.',
                  )
                : t(
                    '建议先用 5 秒预览确认主体和音色，再选择 960p 精修。',
                    'Try 5 s first to check subjects and voices, then refine at 960p.',
                  )}
            </p>
          ) : (
            !vendor && (
              <p>
                {videoDescriptor(protocol).name}
                {t(' · 短边 768 像素 · 24 fps', ' · 768 px on the short side · 24 fps')}
                <br />
                {t('推理步数', 'Steps')}{' '}
                {limits.maxSteps === Number.MAX_SAFE_INTEGER
                  ? '≥ ' + limits.minSteps
                  : limits.minSteps + '–' + limits.maxSteps}
                {limits.maxPrompt < Number.MAX_SAFE_INTEGER &&
                  ' · ' + t('提示词上限 ', 'Prompt limit ') + limits.maxPrompt}
              </p>
            )
          )}
          <div className="modal-actions">
            <button type="button" className="minor" onClick={close}>
              {t('取消', 'Cancel')}
            </button>
            <button className="primary">{t('应用参数', 'Apply settings')}</button>
          </div>
        </form>
      )
      break
    case 'templates':
      content = (
        <>
          <Library place={placeTemplate} refresh={refreshAssets} />
          <h4>{t('从示例新建画布', 'Create a canvas from an example')}</h4>
          <p>
            {t(
              '新建独立画布，点击生成后才会提交任务。',
              'Opens a new canvas. Rendering starts only when you click Render.',
            )}
          </p>
          <div className="templates">
            {cases.map((c) => (
              <button key={c.key} onClick={() => newProject(c.key)}>
                <div>
                  {c.files.map((f) => (
                    <Thumb key={f} asset={samples.find((a) => a.name === f) as Asset} />
                  ))}
                </div>
                <strong>{t(c.title, exampleTitles[c.key] || c.title)}</strong>
              </button>
            ))}
          </div>
        </>
      )
      break
    case 'marker':
      content = <Marker ids={panel.ids || [id]} close={close} />
      break
    case 'impact':
      content = <Impact id={id} locate={locate} />
      break
    case 'paint':
      content = <ImageStudio id={id} connectShot={connectShot} />
      break
    case 'settings':
      content = (
        <Settings
          key={panel.initialProfileId ?? panel.initialProtocol ?? 'settings'}
          health={health}
          connect={connect}
          busy={busy}
          imageChanged={images.configure}
          initialProtocol={panel.initialProtocol}
          initialProfileId={panel.initialProfileId}
          initialTab={panel.imageSetup ? 'image' : 'video'}
        />
      )
      break
    case 'help':
      content = (
        <>
          <Guide
            demo={() => newProject('walkthrough', t('纸船 · 双镜练习', 'Paper boat · Two-shot practice'))}
          />
          {language === 'en' ? (
            <EnglishGuide />
          ) : (
            <>
              <h4>创建你的第一个镜头</h4>
              <p>
                把图片、视频、音频拖入画布。把卡片右侧的圆点拖到生成节点左侧，拖到空白处会新建生成分支。文本会加在提示词前，多个参考按连线顺序编号。
              </p>
              <p>
                点击「查看上下文」核对输入。点击「生成视频」后，请等到出现「模型已接收」。此时可以继续编辑或关闭网页，保持本机画布服务运行即可。点击「生成记录」可核对任务
                ID 和错误详情。
              </p>
              <p>
                没有百分比时请看已用时间和最近更新时间。遇到「查询暂停」或「请核对」，先在生成记录里恢复查询，避免重复生成。
              </p>
              <h4>保留原片与切换版本</h4>
              <p>
                导入的成片保存在「V0 原版」。点击「重新生成」，成功后会增加 V1、V2
                等版本。悬停可静音预览，点击切换下载、下游引用和时间线使用的版本。导出工程包会带上历史版本和参考素材。
              </p>
              <p>
                选定版本后，在镜头编辑器里点击「设为定稿」。再生成只增加候选，切换下拉框即可预览。确认更换定稿才会更新下游和时间线。星标和备注可逐版保存。
              </p>
              <h4>复用角色和场景</h4>
              <p>
                点击画布名称，打开「项目资产」。为角色、场景或道具保存多份参考。在提示词中输入 @
                加名称，选择要连接的文件。更换参考时可以逐镜核对影响范围。
              </p>
              <h4>连续审片</h4>
              <p>
                从顶栏「审片」进入。可按待定稿筛选，选择「定稿并下一镜」保存并继续，或等模型接收后自动进入下一镜。原片可在镜头检查里记录输入参照。场次栏的「资料」收起了没有镜头的分组。
              </p>
              <p>
                时间线中按 E 编辑当前镜头，按 Esc
                返回。用双镜循环检查衔接，裁切只调整入点和出点，原文件保持不变。
              </p>
              <h4>整集快照和素材空间</h4>
              <p>
                点击左上角画布名称，为当前进度保存快照，或查看全部画布占用的素材空间。批量生成、试片和恢复前会自动留一份快照。
              </p>
              <h4>生成参考图</h4>
              <p>
                按 I 创建图像生成卡。先在「模型连接 →
                图像服务」配置独立的文生图接口。生成第一版后点「接入新镜头」，也可拖动卡片右侧连线。再次生成会追加候选，主动选用后再更新引用。
              </p>
              <h4>取帧和组合试片</h4>
              <p>
                在成片卡点相机图标，截取首帧、尾帧或指定画面，接到下一镜。在生成卡点骰子图标，或打开「批量生成
                → 组合试片」对照提示词、参考图和种子，预检用量后确认提交，已有成片仍保持选中。
              </p>
              <h4>分镜批量制作</h4>
              <p>
                输入和历史版本相同时，可以直接用已有成片，或换个种子再生成。看到「输入已改」，说明当前成片还没反映最新改动。到「镜头检查」查看差异，或在「批量生成」里点击「选已改动」。
              </p>
              <p>
                打开「批量生成」，勾选镜头后先预检，再确认提交。队列逐镜运行，暂停或停止只影响后续镜头。使用「双版本对比」检查两个成片，再从「整集时间线」按顺序预览与导出。
              </p>
              {[
                ['搜索画布', '⌘ / Ctrl K'],
                ['编辑当前镜头', 'Enter'],
                ['编辑器中切镜（输入框外）', 'Alt + ← / →'],
                ['从镜头检查搜索框进入编辑', 'Shift + Enter'],
                ['返回上一层', 'Esc'],
                ['锁定或解锁所选位置', 'L'],
                ['拖动时暂停吸附', 'Alt'],
                ['创建或管理分组', '⌘ / Ctrl G'],
                ['平移画布', '空格 + 拖动 / H'],
                ['缩放', '滚轮 / 双指捏合'],
                ['框选 / 加选', 'V + 拖动 / Shift 点击'],
                ['新建文本 / 图像生成 / 视频生成', 'T / I / G'],
                ['适应画布 / 100%', 'F / 1'],
                ['生成当前节点', '⌘ Enter'],
                ['撤销 / 重做', '⌘ Z / ⌘ ⇧ Z'],
                ['复制 / 粘贴 / 创建副本', '⌘ C / ⌘ V / ⌘ D'],
                ['删除所选节点或连线', 'Delete / ⌫'],
                ['快捷键帮助', '?'],
              ].map(([k, v]) => (
                <div className="shortcut" key={k}>
                  <span>{k}</span>
                  <kbd>{v}</kbd>
                </div>
              ))}
            </>
          )}
        </>
      )
  }
  return (
    <div
      className={'shade ' + (side ? 'side' : '')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section role="dialog" aria-modal="true" aria-label={titles[type]} className={'dialog panel-' + type}>
        <header>
          <strong>
            {type === 'repeat' && inspections.get(id)?.otherModel
              ? t('相同输入 · 请核对模型', 'Same inputs · Check model')
              : type === 'shot' || type === 'script'
                ? data?.title
                : titles[type]}
          </strong>
          {parent ? (
            <button className="back-shot" onClick={close}>
              {t('返回', 'Back to ')}
              {titles[parent.type]}
            </button>
          ) : (
            data?.shot &&
            type !== 'shot' &&
            type !== 'rename' && (
              <button className="back-shot" onClick={() => open({ type: 'shot', id })}>
                {t('返回分镜', 'Back to shot')}
              </button>
            )
          )}
          <Button title={t('关闭', 'Close')} onClick={close}>
            <X />
          </Button>
        </header>
        <div className="panel-body">{content}</div>
      </section>
    </div>
  )
}
