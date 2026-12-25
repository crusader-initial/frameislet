import { validateGraph } from './graph.mjs'
import { snapshot } from './workspace.mjs'
import { portableProject } from './archive.mjs'

export const templateKind = 'frameislet-template'
const types = {
  jpg: 'image',
  jpeg: 'image',
  png: 'image',
  webp: 'image',
  mp4: 'video',
  mov: 'video',
  wav: 'audio',
  mp3: 'audio',
}
function extension(name) {
  const ext = name.split('.').at(-1)?.toLowerCase()
  if (!Object.hasOwn(types, ext)) throw Error('模板中的素材格式不受支持')
  return ext
}

// Share only the explicitly saved nodes, their visible files and their editable
// inputs. A captured frame must not silently bring along its source movie.
// Apply the same projection on import so a ZIP cannot attach remote jobs.
function shareable(source) {
  validateGraph(source)
  if (!source.nodes.length || source.name.trim().length > 80) throw Error('请检查模板名称与节点')
  const ids = new Set(source.nodes.map((n) => n.id))
  const graph = snapshot(source, ids, [], source.name)
  for (const n of graph.nodes) {
    const d = n.data
    const { kind, title, assetId, frame, shot, paint } = d
    const data = { kind, title }
    if (d.marker) data.marker = { label: d.marker.label, color: d.marker.color }
    if (frame) data.frame = { id: frame.id, name: frame.name }
    if (['image', 'audio', 'video', 'result'].includes(kind) && assetId) data.assetId = assetId
    if (kind === 'result') data.owner = d.owner
    if (kind === 'text') data.text = d.text
    if (paint) data.paint = { ...paint, versions: paint.versions.filter((v) => v.assetId === assetId) }
    if (kind === 'generate') {
      const { prompt, ratio, steps, duration, seed, usage, caption, cues } = d
      Object.assign(data, { prompt, ratio, steps, duration, seed, usage, caption, cues })
      if (d.videoMode) data.videoMode = d.videoMode
      if (d.videoRoles) data.videoRoles = { ...d.videoRoles }
      if (d.resolution) data.resolution = d.resolution
      if (d.ltxResolution) data.ltxResolution = d.ltxResolution
      if (d.ltxBackground) data.ltxBackground = true
      if (d.branchOf && ids.has(d.branchOf)) data.branchOf = d.branchOf
      if (d.cuts) data.cuts = d.cuts.map(({ assetId, start, end }) => ({ assetId, start, end }))
      if (shot) {
        const { code, start, end, mode, sourceModel } = shot
        const text = (s) => (typeof s === 'string' ? s : '')
        data.shot = {
          code,
          start,
          end,
          mode,
          sourceModel,
          line: text(shot.line),
          staging: text(shot.staging),
          direction: text(shot.direction),
          sourcePics: [],
        }
      }
    }
    n.position = { x: n.position.x, y: n.position.y }
    n.data = data
  }
  validateGraph(graph)
  return graph
}

export function templateSummary(graph, media, size) {
  return {
    name: graph.name,
    count: graph.nodes.length,
    shots: graph.nodes.filter((n) => n.data.kind === 'generate').length,
    media,
    size,
  }
}

export function templatePackage(source, assets) {
  const graph = shareable(source)
  const project = portableProject(graph, assets, [])
  const sizes = new Map(assets.map((a) => [a.id, a.size]))
  let bytes = 0
  const media = project.media.map((m, i) => {
    bytes += sizes.get(m.id)
    return { ...m, name: 'media-' + (i + 1) + '.' + extension(m.name) }
  })
  const doc = { ...project, kind: templateKind, media }
  checkMedia(graph, media)
  return { doc, summary: templateSummary(graph, media.length, bytes) }
}

function checkMedia(graph, media) {
  const kinds = new Map(media.map((m) => [m.id, types[extension(m.name)]]))
  const required = new Set()
  for (const { data } of graph.nodes) {
    if (!data.assetId) continue
    required.add(data.assetId)
    if (kinds.get(data.assetId) !== (data.kind === 'result' ? 'video' : data.kind))
      throw Error('模板素材缺失或类型不匹配')
  }
  if (required.size !== media.length || media.some((m) => m.generated && kinds.get(m.id) !== 'video'))
    throw Error('模板包包含未使用或无效的素材')
}

// The new local template id comes from snapshot(), never the incoming file.
export function validateTemplatePackage(doc) {
  if (doc.kind !== templateKind || doc.version !== 2 || doc.versions?.length !== 0)
    throw Error('模板包格式不正确')
  const graph = shareable(doc.graph)
  checkMedia(graph, doc.media)
  return graph
}
