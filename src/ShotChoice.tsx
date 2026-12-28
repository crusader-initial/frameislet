import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CircleCheck,
  CircleMinus,
  CopyPlus,
  Film,
  Image as ImageIcon,
  LoaderCircle,
  Mic,
  Pin,
  Settings2,
  Undo2,
} from 'lucide-react'
import { inputs, validateGraph } from '../shared/graph.mjs'
import { providerFor, usesVideoField, videoResolution } from '../shared/providers.mjs'
import {
  adaptVideo,
  compatibility,
  modeName,
  modesFor,
  resolveMode,
  resolveRoles,
  roleName,
  rolesFor,
} from '../shared/videoModes.mjs'
import {
  api,
  type Asset,
  type Connection,
  type Graph,
  type Health,
  type Info,
  type Run,
  type VideoChoiceState,
} from './model'
import { connectionLimits } from './connectionLimits'
import { t, statusLabel, language } from './language'
import { msr, msrGuide } from './ltx'
import { spaceLabel } from './XyqCredits'
import {
  PlatformMark,
  PickerFilters,
  accountKey,
  identity,
  matchesModel,
  modelTitle,
  platformName,
  platformOf,
  type ModelFilters,
} from './ModelPicker'

export type ShotSelection = {
  graph: Graph
  nodeId: string
  assets: Asset[]
  runs: Run[]
  healthById?: Record<string, Health>
  save: (next: Graph, focusId: string) => void
}
type Props = {
  shot: ShotSelection
  state: VideoChoiceState
  changed: boolean
  health?: Health
  busy: boolean
  canManage: boolean
  editConnection: (entry: Connection) => void
  cancel: () => void
  filters: ModelFilters
  setFilters: (next: ModelFilters) => void
}
type Refs = ReturnType<typeof inputs>
type CopyPreview = Partial<ReturnType<typeof adaptVideo>> & {
  target?: Info
  review?: ReturnType<typeof compatibility>
  prompts?: { key: string; title: string; initial: string }[]
  labels?: Record<string, string>
  error: string
}
const modeText = (id: string) => modeName(id, language === 'en')
const roleText = (id?: string) => (id ? roleName(id, language === 'en') : t('未分配', 'Unassigned'))
const external = (connection: Connection) => connection.external || !!providerFor(connection.protocol)
function withData(graph: Graph, nodeId: string, data: Info): Graph {
  return { ...graph, nodes: graph.nodes.map((n) => (n.id === nodeId ? { ...n, data } : n)) }
}
function summarize(refs: Refs) {
  const count = (kind: string) => refs.filter((r) => r.kind === kind).length
  const i = count('image'),
    v = count('video'),
    a = count('audio')
  return (
    [
      i && t(i + ' 张图', i + (i > 1 ? ' images' : ' image')),
      v && t(v + ' 段视频', v + (v > 1 ? ' clips' : ' clip')),
      a && t(a + ' 段音频', a + (a > 1 ? ' audio clips' : ' audio clip')),
    ]
      .filter(Boolean)
      .join(' · ') || t('未连接参考素材', 'No reference media')
  )
}
function thumbnail(ref: Refs[number]) {
  const Icon = ref.kind === 'video' ? Film : ref.kind === 'audio' ? Mic : ImageIcon
  const url = ref.asset?.url
  return (
    <span className="vcs-thumb">
      {url && ref.kind === 'image' && /^(\/(media|samples)\/|blob:)/.test(url) ? (
        <img src={url} alt="" loading="lazy" />
      ) : (
        <Icon size={17} />
      )}
    </span>
  )
}
const levels = [
  { title: t('可直接使用', 'Ready'), Icon: CircleCheck },
  { title: t('请先核对', 'Review first'), Icon: AlertTriangle },
  { title: t('需要调整', 'Needs changes'), Icon: CircleMinus },
]

// Editing happens on a preview graph. Only the final save creates a single undo step.
export function ShotChoice({
  shot,
  state,
  health,
  changed,
  busy,
  canManage,
  editConnection,
  cancel,
  filters,
  setFilters,
}: Props) {
  const { graph, nodeId, assets, runs, healthById } = shot
  const { connection, videoChoices: list } = state
  const original = graph.nodes.find((n) => n.id === nodeId && n.data.kind === 'generate')?.data
  const [choice, choose] = useState(original?.videoProfileId || '')
  const [overrides, change] = useState<Partial<Info>>({})
  const [copy, setCopy] = useState(false)
  const [keep, setKeep] = useState<string[]>()
  const [copyText, editCopyText] = useState<Record<string, string>>({})
  const [rankFilter, setRankFilter] = useState<number>()
  const [failure, report] = useState('')
  const [probes, setProbes] = useState<Record<string, Health>>({})
  const detail = useRef<HTMLDivElement>(null)
  const optionsRef = useRef<HTMLDivElement>(null)
  const fallback = list.unavailable ? undefined : connection
  const byId = (id?: string) => (id ? list.items.find((c) => c.id === id) : fallback)
  const previous = byId(original?.videoProfileId)
  const selected = byId(choice)
  const healthOf = (c: Connection) => {
    const result = healthById?.[c.id] || (c.id === connection.id ? health : undefined) || probes[c.id]
    if (!result?.connection || (result.connection.id === c.id && result.connection.revision === c.revision))
      return result
  }
  const check = selected && healthOf(selected)
  const probing = !!selected && !check && !external(selected) && !changed
  // Only probe the chosen self-hosted service. No asset or prompt leaves the workspace.
  useEffect(() => {
    if (!probing || !selected) return
    const controller = new AbortController()
    const { id } = selected
    const timer = setTimeout(async () => {
      const result = await api<Health>(
        'health?profileId=' + encodeURIComponent(id),
        undefined,
        false,
        AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
      ).catch(() => ({ ok: false, error: t('暂时无法检查服务', 'Service check unavailable') }))
      if (!controller.signal.aborted) setProbes((old) => ({ ...old, [id]: result }))
    }, 200)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [probing, selected])
  const scope = useMemo(() => {
    const edges = graph.edges.filter((e) => e.target === nodeId)
    const sources = new Set(edges.map((e) => e.source))
    sources.add(nodeId)
    return { ...graph, edges, nodes: graph.nodes.filter((n) => sources.has(n.id)) }
  }, [graph, nodeId])
  const refs = useMemo(
    () => inputs(scope, nodeId, assets, runs).filter((r) => r.kind !== 'text'),
    [scope, nodeId, assets, runs],
  )
  const oldProtocol = previous?.protocol || 'h3'
  const oldMode = resolveMode(oldProtocol, original?.videoMode, refs)
  const oldRoles = previous
    ? resolveRoles(oldProtocol, oldMode, refs, original?.videoRoles, original?.ltxBackground)
    : {}
  // Retain compatible explicit assignments. Surface every change from the original
  // shot, even when the target’s input validation succeeds without a warning.
  function inspect(c: Connection, patch: Partial<Info>) {
    const protocol = c.protocol || 'h3'
    const limits = connectionLimits(c, healthOf(c))
    const modes = modesFor(protocol, limits)
    const data = { ...original!, ...patch }
    if (data.videoMode && !modes.includes(data.videoMode)) delete data.videoMode
    const mode = resolveMode(protocol, data.videoMode, refs)
    const roles: Record<string, string> = Object.create(null)
    for (const { source } of refs) {
      const wanted = data.videoRoles?.[source]
      if (wanted && rolesFor(protocol, mode, refs, source).includes(wanted)) roles[source] = wanted
    }
    if (Object.keys(roles).length) data.videoRoles = roles
    else delete data.videoRoles
    if (choice) data.videoProfileId = c.id
    else delete data.videoProfileId
    const result = compatibility(withData(scope, nodeId, data), nodeId, assets, runs, c, limits)
    const changedRoles = refs.filter(({ source }) => previous && oldRoles[source] !== result.roles[source])
    const modeChanged = !!previous && oldMode !== result.mode && refs.length > 0
    const needsReview = modeChanged || changedRoles.length > 0
    const shift = modeChanged
      ? modeText(oldMode) + ' → ' + modeText(result.mode)
      : changedRoles.map(({ source, label }) => label + ' → ' + roleText(result.roles[source])).join(' · ')
    const warning =
      shift ||
      result.warning ||
      (healthOf(c)?.ok === false ? t('连接检查未通过', 'Service check failed') : '')
    const level = result.error ? 2 : warning ? 1 : 0
    return { c, protocol, limits, modes, data, result, level, shift, needsReview, warning }
  }
  const entries = useMemo(
    () => (original ? list.items.map((c) => inspect(c, c.id === selected?.id ? overrides : {})) : []),
    [
      list.items,
      scope,
      nodeId,
      assets,
      runs,
      previous,
      healthById,
      health,
      probes,
      original,
      selected,
      choice,
      overrides,
    ],
  )
  const active = entries.find((item) => item.c.id === selected?.id)
  const draft = useMemo(
    () => (active ? withData(graph, nodeId, active.data) : undefined),
    [graph, nodeId, active],
  )
  const adapted = useMemo(() => {
    if (!copy || !selected || !active || !draft) return
    try {
      return adaptVideo(draft, nodeId, assets, runs, selected, active.limits, keep)
    } catch (err) {
      return { error: err instanceof Error ? err.message : t('未能创建副本', 'Cannot create copy') }
    }
  }, [copy, selected, draft, nodeId, assets, runs, keep, active])
  const proposal = useMemo<CopyPreview | undefined>(() => {
    if (!adapted || !selected || !active) return
    if ('error' in adapted) return { error: adapted.error }
    // An edit belongs only to this set of retained references. Changing which
    // image is kept re-numbers the prompt and must not reuse an unrelated edit.
    const prompts: NonNullable<CopyPreview['prompts']> = []
    const next = withData(adapted.graph, nodeId, original!)
    const restored = {
      ...next,
      nodes: next.nodes.map((node, index) => {
        if (index < graph.nodes.length || !['generate', 'text'].includes(node.data.kind)) return node
        const main = node.id === adapted.nodeId
        const field = main ? 'prompt' : 'text'
        const initial = node.data[field] || ''
        const key = JSON.stringify([selected.id, adapted.removed, index, initial])
        prompts.push({ key, initial, title: main ? t('副本提示词', 'Copy prompt') : node.data.title })
        const value = copyText[key]
        // Clearing the field restores the marked prompt rather than hiding missing references.
        return value?.trim() ? { ...node, data: { ...node.data, [field]: value } } : node
      }),
    }
    const target = restored.nodes.find((n) => n.id === adapted.nodeId)!.data
    const review = compatibility(restored, adapted.nodeId, assets, runs, selected, active.limits)
    const labels = Object.fromEntries(
      inputs(restored, adapted.nodeId, assets, runs).map((r) => [r.source, r.label]),
    )
    return { ...adapted, graph: restored, target, review, prompts, labels, error: '' }
  }, [adapted, selected, active, nodeId, original, graph.nodes.length, assets, runs, copyText])
  const included = keep ?? refs.map((r) => r.source).filter((id) => !proposal?.removed?.includes(id))
  useEffect(() => {
    if (copy) detail.current?.querySelector('.vcs-copy')?.scrollIntoView({ block: 'nearest' })
  }, [copy])
  const filtered = entries.filter(({ c, result }) => matchesModel(c, filters, modeText(result.mode)))
  const visible = filtered.filter((item) => rankFilter === undefined || item.level === rankFilter)
  const hidden = !!choice && !!active && !visible.includes(active)
  const editName =
    selected && accountKey(selected) ? t('编辑账号', 'Edit account') : t('编辑连接', 'Edit connection')
  useEffect(() => {
    setRankFilter(undefined)
  }, [list])
  const stale =
    changed ||
    !!check?.changed ||
    (!!selected &&
      !!probes[selected.id]?.connection &&
      probes[selected.id].connection?.revision !== selected.revision)
  const blocked = stale || busy || !selected || !original
  const mismatch = !!active?.result.error
  const copyReady = !!proposal?.graph && !proposal.error
  const protocol = active?.protocol || 'h3'
  const provider = providerFor(protocol)
  const notice = !original
    ? t('原镜头已移除，请关闭后重试。', 'This shot has been removed.')
    : stale
      ? t('连接列表已变化，请刷新后核对模型。', 'Connections changed. Refresh and check the model.')
      : busy
        ? t('生成任务结束后可修改本镜头。', 'Wait for the current render to finish.')
        : !selected
          ? t(
              '原模型已失效。请选择可用连接，系统不会自动改投其他模型。',
              'Model unavailable. Choose a connection to continue.',
            )
          : ''
  function pick(id: string) {
    if (byId(id)?.id !== selected?.id) change({})
    choose(id)
    report('')
    setCopy(false)
    setKeep(undefined)
    if (detail.current) detail.current.scrollTop = 0
  }
  function patch(fields: Partial<Info>) {
    change((old) => ({ ...old, ...fields }))
    report('')
    setKeep(undefined)
  }
  function setRole(source: string, value: string) {
    const roles = { ...active?.data.videoRoles }
    if (value) roles[source] = value
    else delete roles[source]
    patch({
      videoRoles: roles,
      ...(active?.protocol === msr &&
        refs.some((r) => r.source === source && r.kind === 'image') && { ltxBackground: false }),
    })
  }
  function toggle(source: string, on: boolean) {
    const onlyImage =
      (active?.limits.maxImages === 1 || active?.result.mode === 'first') &&
      refs.some((r) => r.source === source && r.kind === 'image')
    setKeep(
      on
        ? [
            ...included.filter((id) => !onlyImage || refs.find((r) => r.source === id)?.kind !== 'image'),
            source,
          ]
        : included.filter((id) => id !== source),
    )
  }
  function save() {
    if (!active || !draft || blocked) return
    try {
      const next = copy ? proposal?.graph : draft
      const id = copy ? proposal?.nodeId : nodeId
      if (!next || !id) return
      validateGraph(next)
      shot.save(next, id)
    } catch (err) {
      report(err instanceof Error ? err.message : t('无法保存镜头', 'Unable to save shot'))
    }
  }
  const detailData = copy && proposal?.target ? proposal.target : active?.data
  const review = copy && proposal?.review ? proposal.review : active?.result
  const duration = detailData?.duration || 5
  const ratio = detailData?.ratio || '16:9'
  const resolution = videoResolution(protocol, {
    resolution: protocol === msr ? detailData?.ltxResolution : detailData?.resolution,
  })
  const invalid = proposal?.error || review?.error
  const occupied = new Map<string, string>()
  for (const { source } of refs) {
    const role = review?.roles[source]
    if (!role || ['reference', 'video', 'sound', 'scene', 'style'].includes(role)) continue
    if (!occupied.has(role) || detailData?.videoRoles?.[source] === role) occupied.set(role, source)
  }
  const notices = [
    !copy && active?.needsReview && t('请核对素材用途', 'Check reference roles') + ' · ' + active.shift,
    invalid && statusLabel(invalid),
    review?.warning && statusLabel(review.warning),
    invalid && copy && t('副本仍需调整才能生成。', 'Adjust the copy before rendering.'),
    invalid &&
      !copy &&
      t('可先存为草稿，或为此模型创建适配副本。', 'Save a draft or adapt a copy for this model.'),
  ].filter(Boolean)
  const followRatio =
    protocol === 'happywan' && ['edit', 'extend', 'first', 'frames'].includes(review?.mode || '')
  const followDuration = protocol === 'happywan' && review?.mode === 'edit'
  return (
    <>
      <div className="vcs-summary">
        <strong>{original?.title}</strong>
        <span>{summarize(refs)}</span>
        <span>
          {original?.duration} s · {original?.ratio}
        </span>
      </div>
      {(notice || failure) && (
        <div className="vcs-notice" role="alert">
          {statusLabel(failure || notice)}
        </div>
      )}
      <div className="vcs-panes">
        <div className="vcs-picker">
          <PickerFilters items={list.items} filters={filters} setFilters={setFilters} />
          <div className="vcs-ranks" role="group" aria-label={t('按兼容性筛选', 'Filter by compatibility')}>
            {levels.map(({ title, Icon }, rank) => {
              const count = filtered.filter((item) => item.level === rank).length
              const current = rankFilter === rank
              return (
                <button
                  type="button"
                  key={rank}
                  data-level={rank}
                  aria-pressed={current}
                  title={title}
                  aria-label={title + ' · ' + count}
                  disabled={!count && !current}
                  onClick={() => {
                    setRankFilter(current ? undefined : rank)
                    if (optionsRef.current) optionsRef.current.scrollTop = 0
                  }}
                >
                  <Icon />
                  {[t('可用', 'Ready'), t('核对', 'Review'), t('调整', 'Adjust')][rank]}
                  <span>{count}</span>
                </button>
              )
            })}
          </div>
          <button
            className="vcs-follow"
            data-picked={!choice}
            disabled={!fallback}
            aria-pressed={!choice}
            onClick={() => pick('')}
          >
            <Undo2 />
            <span>
              {t('跟随工作区', 'Follow workspace')} ·{' '}
              {fallback ? modelTitle(fallback) + ' · ' + platformName(fallback) : t('不可用', 'Unavailable')}
            </span>
            {!choice && <Check />}
          </button>
          <div
            ref={optionsRef}
            className="vcs-options"
            role="radiogroup"
            aria-label={t('为此镜头指定模型', 'Pin a model to this shot')}
          >
            {levels.map(({ title, Icon }, rank) => {
              const group = visible.filter((item) => item.level === rank)
              if (!group.length) return null
              return (
                <div key={rank} data-level={rank}>
                  <div className="vcs-group">
                    <Icon size={14} />
                    {title}
                    <span>{group.length}</span>
                  </div>
                  {group.map(({ c, result, warning, shift }) => {
                    const line = result.error
                      ? [shift, statusLabel(result.error)].filter(Boolean).join(' · ')
                      : statusLabel(warning || modeText(result.mode))
                    const isCloud = external(c)
                    return (
                      <label className="vc-entry" key={c.id} data-picked={choice === c.id}>
                        <input
                          type="radio"
                          name="shot-profile"
                          checked={choice === c.id}
                          onChange={() => pick(c.id)}
                        />
                        <PlatformMark id={platformOf(c)} />
                        <span>
                          <strong>
                            {modelTitle(c)}
                            {isCloud && (
                              <b>{c.protocol === 'xyq' ? t('积分', 'Credits') : t('外部', 'External')}</b>
                            )}
                          </strong>
                          <small className="vcs-source">
                            {platformName(c)} · {identity(c)}
                          </small>
                          <small title={line}>{line}</small>
                        </span>
                        {choice === c.id && <Check />}
                      </label>
                    )
                  })}
                </div>
              )
            })}
            {!visible.length && (
              <div className="vc-notfound">
                <span>{t('没有匹配的模型', 'No matching models')}</span>
                <button
                  type="button"
                  onClick={() => {
                    setFilters({})
                    setRankFilter(undefined)
                  }}
                >
                  {t('显示全部', 'Show all')}
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="vcs-detail" ref={detail}>
          {selected && active && review && (
            <>
              <div className="vcs-title">
                <div>
                  <strong>{modelTitle(selected)}</strong>
                  <span>
                    {platformName(selected)} · {identity(selected, false)}
                    {selected.source &&
                      ' · ' +
                        (selected.source === 'account'
                          ? t('平台返回', 'Platform list')
                          : t('内置目录，尚未核实权限', 'Built-in list. Access unverified.'))}
                  </span>
                  <span>
                    {protocol === 'xyq'
                      ? spaceLabel(selected)
                      : [selected.model !== modelTitle(selected) && selected.model, selected.base]
                          .filter(Boolean)
                          .join(' · ')}
                  </span>
                </div>
                {choice || copy ? (
                  <span>
                    <Pin />
                    {t('仅此镜头', 'This shot')}
                  </span>
                ) : (
                  <span>{t('跟随工作区', 'Following workspace')}</span>
                )}
              </div>
              {hidden && (
                <button
                  className="vcs-hidden"
                  type="button"
                  onClick={() => {
                    setFilters({})
                    setRankFilter(undefined)
                  }}
                >
                  {t('当前选择不在筛选结果内，显示全部', 'Your selection is filtered out. Show all.')}
                </button>
              )}
              {external(selected) && (
                <p className="vcs-external">
                  {protocol === 'xyq'
                    ? t(
                        '生成时素材将上传至小云雀，并使用以上空间积分。',
                        'Generation uploads media to Xiaoyunque and uses this space’s credits.',
                      )
                    : t(
                        '生成时提示词和素材会发给外部服务，可能产生费用。',
                        'Rendering sends the prompt and media to an external service and may incur charges.',
                      )}
                </p>
              )}
              {probing ? (
                <small className="row">
                  <LoaderCircle size={14} className="spin" />
                  {t('检查服务能力…', 'Checking capabilities…')}
                </small>
              ) : (
                check?.ok === false && (
                  <p className="vcs-external">
                    {statusLabel(check.error || t('服务未连接', 'Service unavailable'))}
                  </p>
                )
              )}
              <div className="vcs-fields">
                <label>
                  {t('生成模式', 'Mode')}
                  <select
                    value={active.data.videoMode || 'auto'}
                    onChange={(e) =>
                      patch({
                        videoMode: e.target.value === 'auto' ? undefined : e.target.value,
                        videoRoles: undefined,
                      })
                    }
                  >
                    <option value="auto">
                      {t('自动', 'Auto')} ·{' '}
                      {modeText(
                        copy && !active.data.videoMode ? review.mode : resolveMode(protocol, undefined, refs),
                      )}
                    </option>
                    {active.modes.map((m) => (
                      <option key={m} value={m}>
                        {modeText(m)}
                      </option>
                    ))}
                  </select>
                </label>
                {usesVideoField(protocol, 'duration') && !followDuration && (
                  <label>
                    {t('时长', 'Duration')}
                    <select
                      value={duration}
                      disabled={copy}
                      onChange={(e) => patch({ duration: Number(e.target.value) })}
                    >
                      {!active.limits.durations.includes(duration) && (
                        <option value={duration} disabled>
                          {duration}s ×
                        </option>
                      )}
                      {active.limits.durations.map((n) => (
                        <option key={n} value={n}>
                          {n}s
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {usesVideoField(protocol, 'ratio') && !followRatio && (
                  <label>
                    {t('画幅', 'Ratio')}
                    <select value={ratio} disabled={copy} onChange={(e) => patch({ ratio: e.target.value })}>
                      {!active.limits.ratios.includes(ratio) && (
                        <option value={ratio} disabled>
                          {ratio} ×
                        </option>
                      )}
                      {active.limits.ratios.map((r) => (
                        <option key={r}>{r}</option>
                      ))}
                    </select>
                  </label>
                )}
                {active.limits.resolutions?.length ? (
                  <label>
                    {t('分辨率', 'Size')}
                    <select
                      value={resolution}
                      disabled={copy}
                      onChange={(e) =>
                        patch({ [protocol === msr ? 'ltxResolution' : 'resolution']: e.target.value })
                      }
                    >
                      {!active.limits.resolutions.includes(resolution) && (
                        <option value={resolution} disabled>
                          {resolution} ×
                        </option>
                      )}
                      {active.limits.resolutions.map((r) => (
                        <option key={r}>{r}</option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
              <div
                className="vcs-check"
                data-level={invalid ? 2 : (!copy && active.needsReview) || review.warning ? 1 : 0}
                role="status"
              >
                {invalid ? (
                  <CircleMinus />
                ) : (!copy && active.needsReview) || review.warning ? (
                  <AlertTriangle />
                ) : (
                  <CircleCheck />
                )}
                <div>
                  {notices.length > 0
                    ? notices.map((line, index) => <div key={index}>{line}</div>)
                    : t('当前素材与参数兼容', 'Media and settings are compatible')}
                </div>
              </div>
              {copy && (
                <div className="vcs-copy">
                  <strong>{t('预览适配副本', 'Preview adapted copy')}</strong>
                  <span>
                    {t(
                      '勾选副本要保留的素材。原镜头、连线和版本不会改变。',
                      'Select media to keep. The original shot, links and takes stay intact.',
                    )}
                  </span>
                  {proposal?.changes?.map((item: string, i: number) => (
                    <span key={i}>{statusLabel(item)}</span>
                  ))}
                  {keep !== undefined && (
                    <button onClick={() => setKeep(undefined)}>
                      <Undo2 />
                      {t('恢复自动选择', 'Reset selection')}
                    </button>
                  )}
                </div>
              )}
              {!!refs.length && (
                <>
                  <div className="vcs-section">
                    {t('素材用途', 'Media roles')}
                    {!copy && !!active.data.videoRoles && (
                      <button onClick={() => patch({ videoRoles: undefined })}>
                        {t('恢复自动分配', 'Reset roles')}
                      </button>
                    )}
                  </div>
                  {refs.map((ref) => {
                    const { source } = ref
                    const options = rolesFor(protocol, review.mode, refs, source)
                    const role = review.roles[source]
                    const before = oldRoles[source]
                    const value = active.data.videoRoles?.[source] || ''
                    const shown = !copy || included.includes(source)
                    const excess = occupied.has(role) && occupied.get(role) !== source && !value
                    const newLabel = proposal?.labels?.[source]
                    return (
                      <div className="vcs-ref" key={source} data-included={shown}>
                        {copy && (
                          <input
                            aria-label={t('保留 ', 'Keep ') + ref.label + ' ' + ref.title}
                            type="checkbox"
                            checked={shown}
                            onChange={(e) => toggle(source, e.target.checked)}
                          />
                        )}
                        {thumbnail(ref)}
                        <span title={ref.title}>
                          <strong>{ref.title || ref.asset?.name || ref.label}</strong>
                          <small>
                            {ref.label}
                            {newLabel && newLabel !== ref.label ? ' → ' + newLabel : ''}
                            {before && before !== role && shown
                              ? ' · ' + t('原为', 'Was ') + roleText(before)
                              : ''}
                          </small>
                        </span>
                        {shown && excess ? (
                          <small className="vc-alert">{t('已超出可用位置', 'No free slot')}</small>
                        ) : copy || !options.length ? (
                          <small>{shown ? roleText(role) : t('不使用', 'Excluded')}</small>
                        ) : (
                          <select
                            aria-label={ref.label + ' ' + ref.title + ' ' + t('素材用途', 'role')}
                            value={value}
                            onChange={(e) => setRole(source, e.target.value)}
                          >
                            <option value="">
                              {t('自动', 'Auto')}
                              {!value && ' · ' + roleText(role)}
                            </option>
                            {options.map((name) => (
                              <option key={name} value={name}>
                                {roleText(name)}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    )
                  })}
                  <small className="vcs-explain">
                    {review.mode === 'reference' &&
                      protocol !== msr &&
                      t(
                        '角色、场景及声音关系会写入发送给模型的提示词。原提示词保持不变。',
                        'Character, scene and voice assignments are included in the submitted prompt. Your original prompt is preserved.',
                      )}
                  </small>
                </>
              )}
              {proposal?.prompts?.map(({ key, initial, title }) => (
                <div key={key} className="vcs-prompt">
                  <div className="vcs-section">
                    <strong>{title}</strong>
                    {copyText[key] !== undefined && (
                      <button
                        onClick={() =>
                          editCopyText((text) => {
                            const updated = { ...text }
                            delete updated[key]
                            return updated
                          })
                        }
                      >
                        {t('恢复适配文本', 'Restore adapted text')}
                      </button>
                    )}
                  </div>
                  <textarea
                    aria-label={title}
                    rows={3}
                    value={copyText[key] ?? initial}
                    placeholder={initial || t('填写此副本的提示词', 'Write a prompt for the copy')}
                    onChange={(e) => {
                      const value = e.target.value
                      editCopyText((old) => ({ ...old, [key]: value }))
                    }}
                  />
                  <small>
                    {copyText[key] !== undefined && !copyText[key].trim() && initial
                      ? t('留空时沿用适配文本。', 'An empty field keeps the adapted prompt.')
                      : t(
                          '仅修改当前勾选组合的副本，保存前会重新检查。',
                          'Edits apply only to this copy and its selected references.',
                        )}
                  </small>
                </div>
              ))}
              <div className="vcs-help">
                {protocol === msr
                  ? msrGuide
                  : provider
                    ? t(provider.help, provider.english)
                    : t(
                        '最多连接 ' +
                          active.limits.maxReferences +
                          ' 份素材，图片、视频、音频上限分别为 ' +
                          [active.limits.maxImages, active.limits.maxVideos, active.limits.maxAudio].join(
                            ' / ',
                          ) +
                          '。',
                        'Up to ' +
                          active.limits.maxReferences +
                          ' references. Image, video and audio limits are ' +
                          [active.limits.maxImages, active.limits.maxVideos, active.limits.maxAudio].join(
                            ' / ',
                          ) +
                          '.',
                      )}
              </div>
            </>
          )}
        </div>
      </div>
      <footer>
        {selected && (selected.personal || canManage) && (
          <button className="vc-config" onClick={() => editConnection(selected)} aria-label={editName}>
            <Settings2 />
            <span>{editName}</span>
          </button>
        )}
        <span className="spacer" />
        <button className="minor" onClick={cancel}>
          {t('取消', 'Cancel')}
        </button>
        {selected && (
          <button
            className="minor"
            disabled={blocked}
            onClick={() => {
              setCopy(!copy)
              setKeep(undefined)
              report('')
            }}
          >
            {copy ? (
              <>
                <Undo2 />
                {t('返回', 'Back')}
              </>
            ) : (
              <>
                <CopyPlus />
                {t('适配副本', 'Adapt copy')}
              </>
            )}
          </button>
        )}
        <button className="primary" onClick={save} disabled={blocked || (copy && !copyReady)}>
          {copy
            ? invalid
              ? t('创建待调整副本', 'Create draft copy')
              : t('创建适配副本', 'Create copy')
            : mismatch
              ? t('暂存待调整', 'Save draft')
              : active?.needsReview
                ? t('确认用途并应用', 'Accept roles')
                : t('应用到此镜头', 'Apply to shot')}
        </button>
      </footer>
    </>
  )
}

export type WorkspaceSelection = Pick<ShotSelection, 'graph' | 'assets' | 'runs' | 'healthById'>

// A workspace switch changes only unpinned shots. Use a small subgraph per shot
// so reviewing a large canvas doesn't repeatedly scan all of its nodes and edges.
export function WorkspaceImpact({
  workspace,
  selected,
  previous,
}: {
  workspace: WorkspaceSelection
  selected: Connection
  previous?: Connection
}) {
  const { graph, assets, runs, healthById } = workspace
  const { pinned, total, issues } = useMemo(() => {
    const limits = connectionLimits(selected, healthById?.[selected.id])
    const nodes = new Map(graph.nodes.map((n) => [n.id, n]))
    const incoming = new Map<string, Graph['edges']>()
    for (const e of graph.edges) {
      if (!incoming.has(e.target)) incoming.set(e.target, [])
      incoming.get(e.target)!.push(e)
    }
    let pinned = 0,
      total = 0
    const issues: { id: string; title: string; reason: string; blocked: boolean }[] = []
    for (const n of graph.nodes) {
      if (n.data.kind !== 'generate') continue
      if (n.data.videoProfileId) {
        pinned++
        continue
      }
      total++
      const edges = incoming.get(n.id) || []
      const scope = { ...graph, nodes: [n, ...edges.map((e) => nodes.get(e.source)!)], edges }
      const result = compatibility(scope, n.id, assets, runs, selected, limits, previous)
      const reason = result.error || result.warning
      if (reason) issues.push({ id: n.id, title: n.data.title, reason, blocked: !!result.error })
    }
    return { pinned, total, issues }
  }, [graph, assets, runs, healthById, selected, previous])
  const blocked = issues.filter((i) => i.blocked).length
  if (!total && !pinned) return null
  return (
    <div className="vc-impact" aria-live="polite">
      <span>
        {t(
          '当前画布 · ' + total + ' 镜跟随，' + pinned + ' 镜固定',
          'This canvas · ' + total + ' following, ' + pinned + ' pinned',
        )}
      </span>
      {issues.length ? (
        <details>
          <summary>
            {[
              blocked && t(blocked + ' 镜需调整', blocked + ' need changes'),
              issues.length - blocked &&
                t(issues.length - blocked + ' 镜需核对', issues.length - blocked + ' to review'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </summary>
          {issues.map((i) => (
            <div key={i.id}>
              <strong>{i.title}</strong> · {statusLabel(i.reason)}
            </div>
          ))}
        </details>
      ) : (
        total > 0 && (
          <span className="vc-impact-ok">{t('素材与参数兼容', 'Media and settings compatible')}</span>
        )
      )}
      <small>
        {t(
          '其他画布中跟随工作区的镜头也会切换。只检查了当前画布。',
          'Following shots on other canvases also switch. Only this canvas was checked.',
        )}
      </small>
    </div>
  )
}
