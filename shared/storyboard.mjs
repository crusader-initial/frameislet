import { changeToken } from './takes.mjs'
import { generator, edge, uid, validateGraph, ratios } from './graph.mjs'
import { timeline } from './timeline.mjs'

const names = {
  id: '镜头ID',
  base: '基线',
  code: '镜号',
  title: '名称',
  scene: '场次',
  line: '对白',
  duration: '时长',
  ratio: '画幅',
  prompt: '提示词',
}
export const shotColumns = Object.keys(names).slice(2)
const csvKeys = Object.keys(names)
const labels = new Map([
  ...Object.entries(names).map(([key, value]) => [value, key]),
  ...csvKeys.map((k) => [k, k]),
  ['镜头名称', 'title'],
  ['时长(秒)', 'duration'],
  ['时长（秒）', 'duration'],
  ['镜头id', 'id'],
])
const stamp = (row) => 'r' + changeToken(JSON.stringify(shotColumns.map((key) => row[key])))
/** @param {import('../src/model').Info} data */
export function rowValues(data) {
  return {
    code: data.shot?.code || '',
    title: data.title,
    scene: data.scene?.name || '',
    line: data.shot?.line || '',
    duration: String(data.duration),
    ratio: data.ratio || '',
    prompt: data.prompt || '',
  }
}
function csvCell(input) {
  let value = String(input ?? '')
  if (/^(?:\s*[=+@-]|['\t\r])/.test(value)) value = "'" + value
  return '"' + value.replaceAll('"', '""') + '"'
}
export function exportSheet(nodes) {
  return (
    '\uFEFF' +
    [
      Object.values(names),
      ...nodes.map((n) => {
        const values = rowValues(n.data)
        return [n.id, stamp(values), ...shotColumns.map((k) => values[k])]
      }),
    ]
      .map((row) => row.map(csvCell).join(','))
      .join('\r\n') +
    '\r\n'
  )
}
export function parseSheet(csv) {
  if (csv.length > 4 * 1024 * 1024) throw Error('CSV 文件超过 4 MiB')
  const rows = []
  let row = [],
    field = '',
    quoted = false,
    closed = false
  const end = () => {
    row.push(field.replace(/^'(?=\s*[=+@-]|['\t\r])/, ''))
    if (row.length > 40) throw Error('CSV 列数过多')
    field = ''
    closed = false
  }
  const line = () => {
    end()
    if (row.some((s) => s.trim())) rows.push(row)
    row = []
    if (rows.length > 1001) throw Error('每次最多导入 1000 镜')
  }
  const text = csv.replace(/^\uFEFF/, '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') field += c
      else if (text[i + 1] === '"') {
        field += '"'
        i++
      } else {
        quoted = false
        closed = true
      }
    } else if (c === ',') end()
    else if (c === '\n' || c === '\r') {
      line()
      if (c === '\r' && text[i + 1] === '\n') i++
    } else if (c === '"' && !field && !closed) quoted = true
    else if (closed || c === '"') throw Error('CSV 引号格式有误')
    else field += c
  }
  if (quoted) throw Error('CSV 引号未闭合')
  if (row.length || field || closed) line()
  if (rows.length < 2) throw Error('CSV 缺少表头或数据')
  const keys = rows.shift().map((name) => labels.get(name.trim().toLowerCase()))
  if (
    keys.includes(undefined) ||
    new Set(keys).size !== keys.length ||
    !keys.some((key) => shotColumns.includes(key))
  )
    throw Error('请使用导出的 CSV 表头，勿重复或添加未知列')
  return rows.map((fields, i) => {
    if (fields.length !== keys.length) throw Error('第 ' + (i + 2) + ' 行与表头列数不同')
    return Object.fromEntries(keys.map((key, j) => [key, fields[j]]))
  })
}

const empty = { code: '', title: '', scene: '', line: '', duration: '5', ratio: '16:9', prompt: '' }
const normalize = (v) =>
  String(v || '')
    .trim()
    .toLowerCase()
function frequencies(items) {
  const map = new Map()
  for (const item of items) if (item) map.set(item, (map.get(item) || 0) + 1)
  return map
}

/** Preview only. Missing rows never mean delete and a shot number never substitutes for an ID.
 * @param {import('../src/model').Graph} graph
 * @param {Record<string,string>[]} records
 * @param {Pick<import('../src/model').VideoLimits,'ratios'|'durations'>} [limits] */
export function reviewSheet(
  graph,
  records,
  limits = { ratios, durations: Array.from({ length: 12 }, (_, i) => i + 4) },
) {
  const nodes = graph.nodes.filter((n) => n.data.kind === 'generate')
  const found = new Map(nodes.map((n) => [n.id, n]))
  const ids = frequencies(records.map((r) => r.id?.trim()))
  const codes = frequencies(records.map((r) => normalize(r.code)))
  const taken = new Set(nodes.map((n) => normalize(n.data.shot?.code)).filter(Boolean))
  return records.map((record, i) => {
    const id = record.id?.trim() || ''
    const n = found.get(id)
    /** @type {Record<string,string>} */
    const before = n
      ? rowValues(n.data)
      : {
          ...empty,
          duration: String(limits.durations.includes(5) ? 5 : limits.durations[0]),
          ratio: limits.ratios[0],
        }
    /** @type {Record<string,string>} */
    const values = { ...before }
    for (const key of shotColumns) if (Object.hasOwn(record, key)) values[key] = String(record[key])
    if (!n) {
      if (!values.title.trim()) values.title = values.code.trim()
      if (!values.duration) values.duration = before.duration
      if (!values.ratio) values.ratio = before.ratio
    }
    const currentCode = normalize(values.code)
    const changed = shotColumns.filter((k) => before[k] !== values[k])
    let error = ''
    if (id && !n) error = '找不到镜头 ID，请核对画布'
    else if (!id && record.base) error = '带有旧基线的行必须提供镜头 ID'
    else if (id && ids.get(id) > 1) error = '镜头 ID 重复'
    else if (n && changed.length && record.base && record.base !== stamp(before))
      error = '导出后画布已修改，请重新导出'
    else if (!n && !currentCode && !values.title.trim()) error = '新镜头需要镜号或名称'
    else if (!values.title.trim() && changed.includes('title')) error = '名称不能为空'
    else if (
      currentCode &&
      (!n || currentCode !== normalize(before.code)) &&
      (taken.has(currentCode) || codes.get(currentCode) > 1)
    )
      error = '镜号重复，请使用新镜号或已有镜头 ID'
    else if (
      (!n || changed.includes('duration')) &&
      (!/^\d+$/.test(values.duration) || !limits.durations.includes(Number(values.duration)))
    )
      error = '时长不在模型支持范围内'
    else if ((!n || changed.includes('ratio')) && !limits.ratios.includes(values.ratio))
      error = '画幅不在模型支持范围内'
    else if (
      values.code.length > 80 ||
      values.title.length > 200 ||
      values.scene.length > 120 ||
      values.line.length > 8000 ||
      values.prompt.length > 32000
    )
      error = '字段太长，请缩短后重试'
    else if (Object.values(values).some((v) => v.includes('\u0000'))) error = '含有无效字符'
    return {
      id,
      row: i + 2,
      values,
      before,
      changed,
      error,
      op: error ? 'conflict' : !n ? 'add' : changed.length ? 'update' : 'same',
    }
  })
}

/** @param {import('../src/model').Graph} graph @param {ReturnType<typeof reviewSheet>} plan */
export function commitSheet(graph, plan) {
  if (plan.some((r) => r.error)) throw Error('请先处理冲突行')
  const edits = plan.filter((r) => r.op !== 'same')
  if (!edits.length) return graph
  const original = new Map(graph.nodes.map((n) => [n.id, n]))
  const generated = new Map(),
    paired = new Map(),
    scenes = new Map()
  let index = 0,
    y = 0
  for (const n of graph.nodes) {
    const scene = n.data.scene
    if (scene) {
      scenes.set(scene.name, scene)
      index = Math.max(index, scene.index)
    }
    if (n.data.owner) paired.set(n.data.owner, n)
    y = Math.max(y, n.position.y + (n.measured?.height || 640) + 120)
  }
  const order = timeline(graph, [], [], graph.shotOrder, 'all').shots.map((s) => s.id)
  const startAt = new Map()
  let seconds = 0
  for (const id of order) {
    const data = original.get(id).data
    startAt.set(id, seconds)
    seconds += Number(data.duration || 5)
  }
  const added = [],
    links = []
  for (const row of edits) {
    const v = row.values
    const id = row.id || uid()
    let shot = original.get(id),
      result = paired.get(id)
    if (row.id) {
      if (!shot || stamp(rowValues(shot.data)) !== stamp(row.before)) throw Error('画布已修改，请重新预览')
    } else {
      ;[shot, result] = generator(id, uid(), 424, y, v.prompt, v.ratio)
      links.push(edge(id, result.id))
      order.push(id)
      startAt.set(id, seconds)
      seconds += Number(v.duration)
      y += 760
    }
    const data = {
      ...shot.data,
      title: v.title,
      prompt: v.prompt,
      duration: Number(v.duration),
      ratio: v.ratio,
    }
    if (
      !row.id ||
      row.changed.some((k) => ['code', 'line'].includes(k)) ||
      (data.shot && row.changed.includes('duration'))
    ) {
      const prev = data.shot || {
        sourceModel: '',
        mode: '',
        start: startAt.get(id) || 0,
        staging: '',
        direction: '',
        sourcePics: [],
      }
      data.shot = {
        ...prev,
        code: v.code,
        line: v.line,
        end: !data.shot || row.changed.includes('duration') ? prev.start + data.duration : prev.end,
      }
    }
    shot = { ...shot, data }
    if (!row.id || row.changed.includes('scene')) {
      const name = v.scene
      if (name && !scenes.has(name))
        scenes.set(name, { id: uid(), name, index: ++index, canvas: '', project: graph.id })
      const at = (n) => (name ? { ...scenes.get(name), x: n.position.x, y: n.position.y } : undefined)
      data.scene = at(shot)
      if (result) result = { ...result, data: { ...result.data, scene: at(result) } }
    }
    if (row.id) {
      generated.set(id, shot)
      if (result) generated.set(result.id, result)
    } else added.push(shot, result)
  }
  const next = {
    ...graph,
    // Adding a first scene or dialogue may change the default scene/start sort.
    // Keep the existing order even on a canvas without an explicit timeline.
    shotOrder:
      !added.length &&
      graph.shotOrder?.length === order.length &&
      graph.shotOrder.every((id, i) => id === order[i])
        ? graph.shotOrder
        : order,
    nodes: [...graph.nodes.map((n) => generated.get(n.id) || n), ...added],
    edges: links.length ? [...graph.edges, ...links] : graph.edges,
  }
  validateGraph(next)
  if (new TextEncoder().encode(JSON.stringify(next)).length > 8 * 1024 * 1024 - 512)
    throw Error('画布将超过保存限制，请拆分导入')
  return next
}
