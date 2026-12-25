import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  catalogEntry,
  mentionAt,
  attachEntry,
  consumers,
  replaceReferences,
  replacementIssues,
  upstreamReferences,
} from '../shared/catalog.mjs'
import { samples, template, assemble, edge, generator, node, uid } from '../shared/graph.mjs'
import { createCatalog } from '../server/catalog.mjs'
import { changeBatch, batchEstimate } from '../shared/batch-edit.mjs'

const draft = {
  category: '场景',
  name: '水乡',
  items: [
    { id: 'canal', label: '远景' },
    { id: 'boat', label: '特写' },
  ],
}
const sample = () => template({ title: '测试', prompt: '图1 驶入 @水乡，远景', files: ['boat.png'] })
const asset = (a, title) => node(uid(), 1, 1, { kind: a.kind, assetId: a.id, title })
test('命名资产保存在本机，校验重复项、跨窗口更新、缺失文件与移除', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'frameislet-catalog-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const catalog = createCatalog(dir, () => samples)
  const [saved] = catalog.save(draft)
  assert.equal(saved.revision, 1)
  assert.deepEqual(createCatalog(dir, () => samples).list(), [saved])
  assert.throws(() => catalog.save(draft), /同名/)
  assert.throws(() => catalogEntry({ ...draft, items: draft.items.concat(draft.items) }, samples), /重复/)
  assert.throws(() => catalogEntry(draft, []), /缺失/)
  assert.throws(() => catalogEntry({ ...draft, category: '无效' }, samples), /分类/)
  const [later] = catalog.save({ ...saved, name: '雨夜' })
  assert.throws(() => catalog.remove(saved), /刷新/)
  assert.deepEqual(catalog.remove(later), [])
})
test('提示词按插入位置解析，已连接参考复用原编号', () => {
  const g = sample(),
    s = g.nodes[1]
  const pos = mentionAt(s.data.prompt, s.data.prompt.indexOf('，'))
  assert.equal(pos.query, '水乡')
  const { next, added } = attachEntry(g, s.id, draft, ['boat', 'canal'], samples, [], asset, pos)
  assert.equal(added, 1)
  assert.equal(assemble(next, s.id, samples, []).prompt, '图1 驶入 水乡（图2 远景、图1 特写），远景')
  assert.deepEqual(
    assemble(next, s.id, samples, []).files.map((r) => r.id),
    ['boat', 'canal'],
  )
  assert.throws(() => attachEntry(next, s.id, draft, ['boat'], samples, [], asset, pos), /变化/)
  assert.equal(g.nodes.length, 3)
})
test('更改共享卡片的一处引用时拆分卡片，全量替换时保留卡片和编号', () => {
  const g = sample(),
    [src, first] = g.nodes
  const [second, out] = generator('second', 'out', 480, 500, '图1 进入')
  g.nodes.push(second, out)
  g.edges.push(edge(src.id, second.id), edge(second.id, out.id))
  const refs = consumers(g, 'boat').map((n) => n.id)
  const canal = samples.find((a) => a.id === 'canal')
  const next = replaceReferences(g, 'boat', canal, [second.id])
  assert.equal(next.nodes.length, 6)
  assert.equal(assemble(next, first.id, samples, []).files[0].id, 'boat')
  assert.equal(assemble(next, second.id, samples, []).files[0].id, 'canal')
  assert.equal(assemble(next, second.id, samples, []).prompt, '图1 进入')
  assert.equal(assemble(g, second.id, samples, []).files[0].id, 'boat')
  assert.throws(
    () =>
      replaceReferences(
        g,
        'boat',
        samples.find((a) => a.kind === 'video'),
        refs,
      ),
    /同类型/,
  )
  assert.throws(() => replaceReferences(g, 'boat', canal, ['missing']), /重新/)
  const all = replaceReferences(g, 'boat', canal, refs)
  assert.equal(all.nodes.length, g.nodes.length)
  assert.deepEqual(all.edges, g.edges)
  assert.equal(consumers(all, 'canal').length, 2)
})

test('@ 视频默认引用固定文件，只有显式跟随才复用上游动态连线', () => {
  const g = sample()
  const [, first, result] = g.nodes
  result.data.assetId = 'motion'
  const [shot, out] = generator('second', 'out', 460, 520, '视频1 接上镜')
  g.nodes.push(shot, out)
  g.edges.push(edge(result.id, shot.id), edge(shot.id, out.id))
  const entry = { name: '动作', items: [{ id: 'motion', label: '转身' }] }
  const assets = [...samples, { ...samples.find((a) => a.id === 'motion'), id: 'new-file' }]
  const runs = [{ id: 'take1', status: 'completed', assetId: 'new-file', nodeId: first.id }]
  const add = (graph, follow, r = []) =>
    attachEntry(graph, shot.id, entry, ['motion'], assets, r, asset, undefined, follow)
  const fixed = add(g)
  assert.equal(fixed.added, 1)
  assert.equal(fixed.text, '动作（视频2 转身）')
  assert.deepEqual(
    assemble(fixed.next, shot.id, assets, runs).files.map((f) => f.id),
    ['new-file', 'motion'],
  )
  assert.deepEqual(
    consumers(fixed.next, 'motion').map((s) => s.id),
    [shot.id],
  )
  assert.equal(add(fixed.next).added, 0)
  assert.equal(add(fixed.next).text, fixed.text)
  const live = upstreamReferences(g, shot.id, assets, [])
  assert.equal(live.length, 1)
  const follow = new Map([['motion', live[0].source]])
  const dynamic = add(g, follow)
  assert.equal(dynamic.added, 0)
  assert.equal(dynamic.text, '动作（视频1 转身）')
  assert.equal(assemble(dynamic.next, shot.id, assets, runs).files[0].id, 'new-file')
  assert.throws(() => add(g, follow, runs), /上游成片已变化/)
})

test('右键替换仅作用于指定卡片，同文件的其他卡片即使在同一镜也保持不变', () => {
  const g = sample()
  const [src, first] = g.nodes
  const clone = node('another', 0, 300, { ...src.data })
  const [second, out] = generator('second', 'out', 480, 500, '图1')
  g.nodes.push(clone, second, out)
  g.edges.push(edge(clone.id, first.id), edge(clone.id, second.id), edge(second.id, out.id))
  const canal = samples.find((a) => a.id === 'canal')
  const options = { sourceId: src.id, assets: samples, runs: [] }
  assert.deepEqual(
    consumers(g, 'boat', src.id).map((n) => n.id),
    [first.id],
  )
  assert.throws(() => replaceReferences(g, 'boat', canal, [second.id], options), /重新/)
  const next = replaceReferences(g, 'boat', canal, [first.id], options)
  assert.deepEqual(
    assemble(next, first.id, samples, []).files.map((f) => f.id),
    ['canal', 'boat'],
  )
  assert.equal(assemble(next, second.id, samples, []).files[0].id, 'boat')
})

test('共享参考替换前逐镜检查合计时长与文件大小，可排除不兼容镜头', () => {
  const g = template({ title: '参考', prompt: '视频1 视频2', files: ['motion.mp4'] })
  const [src, first] = g.nodes
  const [second, out] = generator('second', 'out', 480, 500, '视频1')
  const motion = samples.find((a) => a.id === 'motion')
  const other = { ...motion, id: 'nine', duration: 9 }
  const replacement = { ...motion, id: 'seven', duration: 7 }
  const extra = asset(other, '备用')
  const tooLarge = { ...motion, id: 'huge', size: 16 * 1024 ** 2 }
  const assets = [...samples, other, replacement, tooLarge]
  g.nodes.push(extra, second, out)
  g.edges.push(edge(extra.id, first.id), edge(src.id, second.id), edge(second.id, out.id))
  const issues = replacementIssues(g, 'motion', replacement, assets, [])
  assert.equal(issues.size, 1)
  assert.match(issues.get(first.id), /15 秒/)
  assert.equal(replacementIssues(g, 'motion', tooLarge, assets, []).size, 2)
  const options = { assets, runs: [] }
  assert.throws(() => replaceReferences(g, 'motion', replacement, [first.id, second.id], options), /15 秒/)
  const next = replaceReferences(g, 'motion', replacement, [second.id], options)
  assert.equal(assemble(next, first.id, assets, []).files[0].id, 'motion')
  assert.equal(assemble(next, second.id, assets, []).files[0].id, 'seven')
})
test('批量参数按已选列表递增，未选镜头与历史记录保持不变', () => {
  const g = sample(),
    a = g.nodes[1]
  g.nodes.push(...generator('b', 'b-out', 0, 0), ...generator('c', 'c-out', 0, 0))
  const fields = { mode: 'increment', seed: '11', steps: '16', ratio: '9:16' }
  const { graph, changes } = changeBatch(g, ['c', a.id], fields)
  assert.equal(changes, 2)
  assert.equal(graph.nodes[1].data.seed, 12)
  assert.equal(graph.nodes[5].data.seed, 11)
  assert.equal(graph.nodes[1].data.steps, 16)
  assert.equal(graph.nodes[1].data.ratio, '9:16')
  assert.equal(graph.nodes[3], g.nodes[3])
  assert.notEqual(a.data.seed, 12)
  assert.throws(() => changeBatch(g, [a.id], { ...fields, steps: '1' }))
  assert.throws(() => changeBatch(g, [a.id, 'b'], { ...fields, seed: String(Number.MAX_SAFE_INTEGER) }))
  assert.throws(() => changeBatch(g, ['no'], fields))
})
test('批量改分辨率仅更新有变化的镜头，旧画布沿用隐式 720p', () => {
  const g = sample()
  const first = g.nodes[1]
  const [second, result] = generator('second', 'out', 0, 0)
  second.data.resolution = '480p'
  g.nodes.push(second, result)
  const ids = [first.id, second.id]
  const fields = { mode: 'keep', seed: '', steps: '', ratio: '', resolution: '720p', protocol: 'happywan' }
  const { graph, changes } = changeBatch(g, ids, fields)
  assert.equal(changes, 1)
  assert.equal(graph.nodes[1], first)
  assert.equal(graph.nodes[3].data.resolution, '720p')
  assert.equal(graph.nodes[4], result)
  assert.equal(second.data.resolution, '480p')
  assert.equal(changeBatch(graph, ids, fields).graph, graph)
  const mixed = changeBatch(g, ids, { ...fields, ratio: '9:16', resolution: '' })
  assert.equal(mixed.graph.nodes[1].data.resolution, undefined)
  assert.equal(mixed.graph.nodes[3].data.resolution, '480p')
  assert.equal(mixed.graph.nodes[3].data.ratio, '9:16')
})
test('批量分辨率校验跟随当前模型，拒绝不支持的档位', () => {
  const g = sample()
  const ids = [g.nodes[1].id]
  const fields = { mode: 'keep', seed: '', steps: '', ratio: '', resolution: '1080p', protocol: 'seedance' }
  const { graph } = changeBatch(g, ids, { ...fields, model: 'doubao-seedance-2-0-260128' })
  assert.equal(assemble(graph, ids[0], samples, []).resolution, '1080p')
  for (const model of ['doubao-seedance-2-0-fast-260128', 'doubao-seedance-2-0-mini-260615']) {
    assert.throws(() => changeBatch(g, ids, { ...fields, model }), /分辨率/)
    assert.equal(changeBatch(graph, ids, { ...fields, model, resolution: '480p' }).changes, 1)
  }
  assert.throws(() => changeBatch(g, ids, { ...fields, protocol: 'h3' }), /分辨率/)
  assert.throws(() => changeBatch(g, ids, { ...fields, resolution: 'invalid' }), /分辨率/)
})
test('估时只取同模型、同端点成功样本，过滤导入、失败、试片与其他服务，抵抗异常值', () => {
  const job = {
    model: 'A',
    endpoint: 'host',
    created: 50,
    status: 'completed',
    input: { steps: 10, duration: 5 },
  }
  const jobs = [10000, 15000, 1800000].map((t) => ({ ...job, updated: t + 50 }))
  const request = [{ steps: 20, duration: 5 }]
  const config = { base: 'host', model: 'A' }
  assert.equal(batchEstimate(jobs.slice(0, 2), config, request), undefined)
  assert.deepEqual(
    batchEstimate(
      [
        ...jobs,
        { ...jobs[1], status: 'failed' },
        { ...jobs[1], endpoint: 'h2' },
        { ...jobs[1], model: 'B' },
        { ...jobs[1], variant: true },
      ],
      config,
      request,
    ),
    { seconds: 30, samples: 3 },
  )
})
