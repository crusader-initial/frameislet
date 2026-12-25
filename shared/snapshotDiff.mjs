import { modeName, roleName } from './videoRoles.mjs'
import { EMPTY, ORIGINAL, inputs, shotVersions } from './graph.mjs'
import { timeline } from './timeline.mjs'
import { inputChanges } from './takes.mjs'

/** @typedef {{ graph: import('../src/model').Graph, order:string[] }} Snapshot */
/** @typedef {import('../src/model').Asset} Asset */
/** @typedef {import('../src/model').Run} Run */
/** @typedef {{label:string,before:string,after:string,version?:string}} Field */
/** @typedef {{id:string,title:string,position:number,kind:'新增'|'移除'|'修改',fields:Field[],image?:boolean}} Difference */

function markerText(data) {
  return data?.marker ? data.marker.label + ' · ' + data.marker.color : ''
}

/** @param {Snapshot} snapshot @param {Asset[]} assets @param {Run[]} runs */
function collect({ graph, order }, assets, runs) {
  const shots = timeline(graph, assets, runs, order, 'all').shots
  const results = new Map(graph.nodes.filter((n) => n.data.owner).map((n) => [n.data.owner, n.data]))
  const byId = new Map(graph.nodes.map((n) => [n.id, n.data]))
  return new Map(
    shots.map((shot, i) => {
      const data = byId.get(shot.id)
      const result = results.get(shot.id)
      const runId = result?.runId || EMPTY
      const versions = result ? shotVersions(result, runs, assets) : []
      const version = versions.find((v) => v.id === runId)
      const selected =
        runId === EMPTY ? '无成片' : version?.label || (runId === ORIGINAL ? 'V0 原版' : '版本不可用')
      const items = inputs(graph, shot.id, assets, runs)
      const prompt = [
        ...items.filter((r) => r.kind === 'text').map((r) => r.text?.trim()),
        data?.prompt?.trim(),
      ]
        .filter(Boolean)
        .join('\n\n')
      const refs = items.map((item) => {
        const id = item.kind === 'text' ? item.source : item.asset?.id
        return { id, title: item.label + ' · ' + item.title }
      })
      const paintings = new Map()
      for (const r of items) {
        const paint = byId.get(r.source)?.paint
        if (paint) paintings.set(r.label, paint)
      }
      return /** @type {const} */ ([
        shot.id,
        {
          title: shot.title,
          position: i + 1,
          usage: data?.usage === 'trial' ? '试验' : data?.usage === 'off' ? '停用' : '正片',
          branch: data?.branchOf,
          marker: markerText(data),
          resultMarker: markerText(result),
          prompt,
          caption: data?.caption ?? data?.shot?.line ?? '',
          cues: data?.cues,
          cueVariants: new Map((data?.cueVariants || []).map((v) => [v.assetId, v])),
          captionSource:
            data?.caption === undefined ? '默认对白' : data.caption.trim() ? '手动字幕' : '留空跳过',
          versions,
          reviews: new Map(Object.entries(result?.takeNotes || {})),
          notes: new Map(Object.entries(result?.timeNotes || {})),
          original: result?.originalReference,
          cuts: new Map((data?.cuts || []).map((cut) => [cut.assetId, cut])),
          refs,
          paintings,
          pin: data?.videoProfileId,
          mode: modeName(data?.videoMode || 'auto'),
          roles: items
            .flatMap((r) =>
              data?.videoRoles && Object.hasOwn(data.videoRoles, r.source)
                ? [r.label + ' · ' + roleName(data.videoRoles[r.source])]
                : [],
            )
            .join('、'),
          resolution: data?.resolution || '720p',
          ltxResolution: data?.ltxResolution || '480p',
          ltxBackground: data?.ltxBackground ? '末图作背景' : '默认',
          ratio: data?.ratio,
          duration: data?.duration,
          steps: data?.steps,
          seed: data?.seed,
          selected,
          runId,
          file: version?.asset.id,
          finalized: !!result?.finalized,
        },
      ])
    }),
  )
}

/** @param {string|undefined} file */
function suffix(file) {
  return file ? ' · ' + file.slice(0, 10) : ' · 无文件'
}

function comparePainting(a, b, key, fields) {
  const draft = (p) => (p ? p.size + '\n' + p.prompt : '')
  if (draft(a) !== draft(b)) fields.push({ label: '参考', version: key, before: draft(a), after: draft(b) })
  const count = Math.max(a?.versions.length || 0, b?.versions.length || 0)
  for (let i = 0; i < count; i++) {
    const left = a?.versions[i],
      right = b?.versions[i]
    const describe = (v) => (v ? v.model + ' · ' + v.size + '\n' + v.prompt : '')
    const different = left?.assetId !== right?.assetId
    if (!different && describe(left) === describe(right)) continue
    const value = (v) => describe(v) + (v && different ? '\n' + v.assetId : '')
    fields.push({
      label: '参考',
      version: (key ? key + ' · ' : '') + 'V' + (i + 1),
      before: value(left),
      after: value(right),
    })
  }
}

// Linked images are already compared within their shots. Keep independent
// cards in a separate section so image edits do not inflate shot counts.
/** @param {Snapshot['graph']} a @param {Snapshot['graph']} b */
export function imageDifferences(a, b) {
  const index = (g) => new Map(g.nodes.filter((n) => n.data.paint).map((n) => [n.id, n.data]))
  const before = index(a),
    after = index(b)
  const links = (g) => new Set(g.edges.map((e) => e.source))
  const oldLinks = links(a),
    newLinks = links(b)
  const selected = (d) =>
    !d?.assetId
      ? ''
      : 'V' + (d.paint.versions.findIndex((v) => v.assetId === d.assetId) + 1) + ' · ' + d.assetId
  /** @type {(Difference & {linked:boolean,removed:number})[]} */
  const changes = []
  for (const id of new Set([...after.keys(), ...before.keys()])) {
    const x = before.get(id),
      y = after.get(id)
    const fields = []
    if (markerText(x) !== markerText(y))
      fields.push({ label: '颜色标签', before: markerText(x), after: markerText(y) })
    if (x?.title !== y?.title)
      fields.push({ label: '图卡名称', before: x?.title || '', after: y?.title || '' })
    if (selected(x) !== selected(y)) fields.push({ label: '选版', before: selected(x), after: selected(y) })
    comparePainting(x?.paint, y?.paint, undefined, fields)
    if (!fields.length) continue
    const files = new Set(y?.paint.versions.map((v) => v.assetId))
    const removed = x?.paint.versions.filter((v) => !files.has(v.assetId)).length || 0
    changes.push({
      id,
      title: (y || x).title,
      kind: !x ? '新增' : !y ? '移除' : '修改',
      position: changes.length + 1,
      fields,
      image: true,
      linked: (!x || oldLinks.has(id)) && (!y || newLinks.has(id)),
      removed,
    })
  }
  return changes
}

// Reviews belong to take IDs, cuts to files. Two takes of the same video
// have independent notes but share one trim on the same shot.
/** @param {ReturnType<typeof collect> extends Map<string,infer S> ? S | undefined : never} x
 * @param {typeof x} y
 * @param {Field[]} fields */
function compareVersions(x, y, fields) {
  for (const key of new Set([...(x?.paintings.keys() || []), ...(y?.paintings.keys() || [])])) {
    comparePainting(x?.paintings.get(key), y?.paintings.get(key), key, fields)
  }
  const describe = (track, other) => {
    if (!track) return ''
    const source = track.assetId === other?.assetId ? '' : track.assetId + ' · '
    return [
      source + '[' + track.source + ', ' + (track.source + track.frames) + ') @ 24 fps',
      ...track.items.map((c, i) => i + 1 + ' · [' + c.start + ', ' + c.end + ') ' + c.text),
    ].join('\n')
  }
  const before = describe(x?.cues, y?.cues)
  const after = describe(y?.cues, x?.cues)
  if (before !== after) fields.push({ label: '字幕打点', before, after })
  for (const file of new Set([...(x?.cueVariants.keys() || []), ...(y?.cueVariants.keys() || [])])) {
    const a = x?.cueVariants.get(file),
      b = y?.cueVariants.get(file)
    const variant = (v) =>
      v
        ? [v.caption === undefined ? '默认对白' : v.caption || '留空跳过', describe(v.cues, v.cues)]
            .filter(Boolean)
            .join('\n')
        : ''
    if (variant(a) === variant(b)) continue
    const versions = [...(x?.versions || []), ...(y?.versions || [])]
    const labels = new Set(versions.filter((v) => v.asset.id === file).map((v) => v.label))
    fields.push({
      label: '字幕打点',
      version: [...labels].join(' / ') || file.slice(0, 10),
      before: variant(a),
      after: variant(b),
    })
  }
  for (const key of new Set([...(x?.notes.keys() || []), ...(y?.notes.keys() || [])])) {
    const describeNotes = (items) =>
      items?.map((n) => '[' + n.frame + '] ' + (n.done ? '已解决' : '待返工') + ' · ' + n.text).join('\n') ||
      ''
    const before = describeNotes(x?.notes.get(key)),
      after = describeNotes(y?.notes.get(key))
    if (before === after) continue
    const version =
      y?.versions.find((v) => v.id === key)?.label || x?.versions.find((v) => v.id === key)?.label || key
    fields.push({ label: '画面批注', version, before, after })
  }
  const note = (v) => [v?.favorite ? '已收藏' : '', v?.note].filter(Boolean).join(' · ')
  for (const id of new Set([...(x?.reviews.keys() || []), ...(y?.reviews.keys() || [])])) {
    const a = x?.reviews.get(id),
      b = y?.reviews.get(id)
    if (!!a?.favorite === !!b?.favorite && (a?.note || '') === (b?.note || '')) continue
    const version =
      y?.versions.find((v) => v.id === id)?.label || x?.versions.find((v) => v.id === id)?.label || id
    const same = note(a) === note(b)
    // A note can itself contain the localized word for "favorite".
    const value = (v) => (same ? (v?.favorite ? '★ ' : '☆ ') + (v?.note || '') : note(v))
    fields.push({ label: '选版备注', version, before: value(a), after: value(b) })
  }
  const trim = (c, raw = false) =>
    !c ? '原长' : (raw ? c.start : c.start.toFixed(3)) + ' – ' + (raw ? c.end : c.end.toFixed(3)) + ' 秒'
  for (const file of new Set([...(x?.cuts.keys() || []), ...(y?.cuts.keys() || [])])) {
    const a = x?.cuts.get(file),
      b = y?.cuts.get(file)
    if (a?.start === b?.start && a?.end === b?.end) continue
    const takes = [...(x?.versions || []), ...(y?.versions || [])]
    const labels = new Set(takes.filter((v) => v.asset.id === file).map((v) => v.label))
    const version = [...labels].join(' / ') || file.slice(0, 10)
    const raw = trim(a) === trim(b)
    fields.push({ label: '裁切', version, before: x ? trim(a, raw) : '', after: y ? trim(b, raw) : '' })
  }
}

/**
 * Compare shot ids, never display names or physical positions. New/deleted shots
 * don't count as moves for all the unchanged shots that follow them.
 * @param {Snapshot} before @param {Snapshot} after @param {Asset[]} assets @param {Run[]} runs
 */
export function snapshotDiff(before, after, assets, runs) {
  const a = collect(before, assets, runs),
    b = collect(after, assets, runs)
  const base = [...a.keys()].filter((id) => b.has(id)),
    target = [...b.keys()].filter((id) => a.has(id))
  const moved = new Set(base.filter((id, i) => id !== target[i]))
  /** @type {Difference[]} */
  const rows = []
  for (const id of new Set([...b.keys(), ...a.keys()])) {
    const x = a.get(id),
      y = b.get(id)
    const shot = y || x
    if (!shot) continue
    const { title, position } = shot
    /** @type {Field[]} */
    const fields = []
    if (!x || !y) {
      const summary = [
        shot.selected,
        shot.ratio,
        shot.duration + ' 秒',
        shot.steps + ' 步',
        '种子 ' + shot.seed,
      ].join(' · ')
      fields.push({ label: '镜头', before: x ? summary : '', after: y ? summary : '' })
      if (shot.prompt)
        fields.push({ label: '提示词', before: x ? shot.prompt : '', after: y ? shot.prompt : '' })
      if (shot.caption)
        fields.push({ label: '字幕', before: x ? shot.caption : '', after: y ? shot.caption : '' })
      compareVersions(x, y, fields)
      rows.push({ id, title, position, kind: y ? '新增' : '移除', fields })
      continue
    }
    const add = (label, left, right) => {
      if (left !== right) fields.push({ label, before: String(left ?? ''), after: String(right ?? '') })
    }
    add('镜头名称', x.title, y.title)
    add('颜色标签', x.marker, y.marker)
    add('成片标签', x.resultMarker, y.resultMarker)
    add('用途', x.usage, y.usage)
    add('分支来源', x.branch, y.branch)
    if (moved.has(id)) {
      // If insertions mask a change in absolute index, explain relative order.
      const relative = x.position === y.position
      const context = relative ? '共同镜头中第 ' : '第 '
      add(
        '顺序',
        context + (relative ? base.indexOf(id) + 1 : x.position) + ' 镜',
        context + (relative ? target.indexOf(id) + 1 : y.position) + ' 镜',
      )
    }
    add('提示词', x.prompt, y.prompt)
    add('字幕', x.caption, y.caption)
    add('字幕来源', x.captionSource, y.captionSource)
    const origin = (ref) => (!ref ? '未设参照' : ref.source === 'import' ? '导入时' : '手动确认')
    const changed = x.original && y.original ? inputChanges(x.original, y.original) : []
    add(
      '原片参照',
      origin(x.original),
      origin(y.original) + (changed.length ? ' · ' + changed.join('、') : ''),
    )
    if (
      x.refs.length !== y.refs.length ||
      x.refs.some((r, i) => r.id !== y.refs[i].id || r.title !== y.refs[i].title)
    ) {
      const describe = (refs, peer) =>
        refs
          .map((r, i) => r.title + (r.title === peer[i]?.title && r.id !== peer[i]?.id ? suffix(r.id) : ''))
          .join('\n')
      const left = describe(x.refs, y.refs),
        right = describe(y.refs, x.refs)
      if (left === right) {
        const full = (refs) => refs.map((r) => r.title + ' · ' + (r.id || '缺失')).join('\n')
        add('参考', full(x.refs), full(y.refs))
      } else add('参考', left, right)
    }
    if (x.pin !== y.pin)
      add(
        '视频模型',
        x.pin ? '已固定 · ' + x.pin.slice(-6) : '跟随默认',
        y.pin ? '已固定 · ' + y.pin.slice(-6) : '跟随默认',
      )
    add('生成模式', x.mode, y.mode)
    add('素材用途', x.roles || '自动', y.roles || '自动')
    add('画幅', x.ratio, y.ratio)
    add('分辨率', x.resolution, y.resolution)
    add('MSR 分辨率', x.ltxResolution, y.ltxResolution)
    add('MSR 背景', x.ltxBackground, y.ltxBackground)
    add('时长', x.duration + ' 秒', y.duration + ' 秒')
    add('步数', x.steps, y.steps)
    add('种子', x.seed, y.seed)
    if (x.runId !== y.runId || x.file !== y.file) {
      const same = x.selected === y.selected
      const left = x.selected + (same ? suffix(x.file) : ''),
        right = y.selected + (same ? suffix(y.file) : '')
      if (left !== right) add('选版', left, right)
      else add('选版', x.selected + ' · ' + (x.file || x.runId), y.selected + ' · ' + (y.file || y.runId))
    }
    add('定稿', x.finalized ? '已定稿' : '未定稿', y.finalized ? '已定稿' : '未定稿')
    compareVersions(x, y, fields)
    if (fields.length) rows.push({ id, title, position, kind: '修改', fields })
  }
  const images = imageDifferences(before.graph, after.graph).filter((item) => !item.linked)
  return {
    rows,
    ...(images.length && { images }),
    before: a.size,
    after: b.size,
    unchanged: b.size - rows.filter((r) => r.kind !== '移除').length,
  }
}
