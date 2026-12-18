import { EMPTY, ORIGINAL, inputs, shotVersions } from './graph.mjs'
import { timeline } from './timeline.mjs'

/** @typedef {{ graph: import('../src/model').Graph, order:string[] }} Snapshot */
/** @typedef {import('../src/model').Asset} Asset */
/** @typedef {import('../src/model').Run} Run */
/** @typedef {{label:string,before:string,after:string}} Field */
/** @typedef {{id:string,title:string,position:number,kind:'新增'|'移除'|'修改',fields:Field[]}} Difference */

/** @param {Snapshot} snapshot @param {Asset[]} assets @param {Run[]} runs */
function collect({ graph, order }, assets, runs) {
  const shots = timeline(graph, assets, runs, order).shots
  const results = new Map(graph.nodes.filter((n) => n.data.owner).map((n) => [n.data.owner, n.data]))
  const byId = new Map(graph.nodes.map((n) => [n.id, n.data]))
  return new Map(
    shots.map((shot, i) => {
      const data = byId.get(shot.id)
      const result = results.get(shot.id)
      const runId = result?.runId || EMPTY
      const version = result && shotVersions(result, runs, assets).find((v) => v.id === runId)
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
      const cut = shot.cut
      return /** @type {const} */ ([
        shot.id,
        {
          title: shot.title,
          position: i + 1,
          prompt,
          caption: data?.caption?.trim() || '',
          memo: [version?.favorite ? '已收藏' : '', version?.note].filter(Boolean).join(' · '),
          refs,
          ratio: data?.ratio,
          duration: data?.duration,
          steps: data?.steps,
          seed: data?.seed,
          selected,
          runId,
          file: version?.asset.id,
          finalized: !!result?.finalized,
          cut: cut ? cut.start.toFixed(3) + ' – ' + cut.end.toFixed(3) + ' 秒' : '原长',
        },
      ])
    }),
  )
}

/** @param {string|undefined} file */
function suffix(file) {
  return file ? ' · ' + file.slice(0, 10) : ' · 无文件'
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
      rows.push({ id, title, position, kind: y ? '新增' : '移除', fields })
      continue
    }
    const add = (label, left, right) => {
      if (left !== right) fields.push({ label, before: String(left ?? ''), after: String(right ?? '') })
    }
    add('镜头名称', x.title, y.title)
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
    add('画幅', x.ratio, y.ratio)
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
    add('裁切', x.cut, y.cut)
    add('选版备注', x.memo, y.memo)
    if (fields.length) rows.push({ id, title, position, kind: '修改', fields })
  }
  return {
    rows,
    before: a.size,
    after: b.size,
    unchanged: b.size - rows.filter((r) => r.kind !== '移除').length,
  }
}
