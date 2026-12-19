import { assemble } from './graph.mjs'
import { videoProblem } from './protocols.mjs'
import { unresolvedRun } from './generation.mjs'

/**
 * A selected shot normally supplies its new output to this batch. A finalized
 * shot produces a candidate only. Dependants continue to use its approved take.
 * @param {import('../src/model').Graph} graph
 * @param {string[]} nodeIds
 * @param {import('../src/model').Asset[]} assets
 * @param {import('../src/model').Run[]} runs
 * @param {string} [protocol]
 * @param {ReturnType<typeof import('./protocols.mjs').videoLimits>} [limits]
 * @returns {Array<{nodeId:string,title:string,duration:number,dependsOn:string[],expected:import('../src/model').Input,error:string}>}
 */
export function planQueue(graph, nodeIds, assets, runs, protocol = 'h3', limits) {
  const selected = new Set(nodeIds)
  if (selected.size !== nodeIds.length) throw Error('队列中存在重复镜头')
  const nodes = new Map(graph.nodes.map((n) => [n.id, n.data]))
  const waiting = nodeIds.map((nodeId) => {
    const data = nodes.get(nodeId)
    if (data?.kind !== 'generate') throw Error('队列只能包含现有生成节点')
    const expected = assemble(graph, nodeId, assets, runs)
    const dependsOn = []
    const future = []
    let index = 0
    const files = []
    for (const edge of graph.edges) {
      if (edge.target !== nodeId) continue
      const ref = nodes.get(edge.source)
      if (ref.kind === 'text') continue
      const file = expected.files[index++]
      if (ref.kind === 'result' && !ref.finalized && selected.has(ref.owner)) {
        dependsOn.push(ref.owner)
        // Only the preflight check uses planned durations. Before upload, the
        // server checks the actual size and duration of newly rendered files.
        const id = 'planned:' + ref.owner
        future.push({ id, kind: 'video', duration: nodes.get(ref.owner).duration, size: 0 })
        delete file.id
        files.push({ ...file, id })
      } else files.push(file)
    }
    const previous = unresolvedRun(runs, nodeId)
    return {
      nodeId,
      title: data.title,
      duration: data.duration,
      dependsOn,
      expected,
      error: previous
        ? previous.status === 'download_failed'
          ? '成片尚未保存，请先重新下载'
          : '请先核对上次任务，避免重复生成'
        : videoProblem({ ...expected, files }, [...assets, ...future], protocol, limits),
    }
  })
  const ordered = []
  const done = new Set()
  while (waiting.length) {
    const index = waiting.findIndex((item) => item.dependsOn.every((id) => done.has(id)))
    if (index < 0) throw Error('镜头之间存在循环引用')
    const [item] = waiting.splice(index, 1)
    ordered.push(item)
    done.add(item.nodeId)
  }
  return ordered
}
