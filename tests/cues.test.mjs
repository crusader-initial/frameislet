import test from 'node:test'
import assert from 'node:assert/strict'
import { decisions, subtitles } from '../shared/finishing.mjs'
import {
  cueList,
  cueSrt,
  cueTrack,
  editCaption,
  shotCues,
  splitCaption,
  splitDefaults,
  validCues,
} from '../shared/cues.mjs'
import { template, validateGraph, samples } from '../shared/graph.mjs'
import { portableProject, remapPackage, restoreProject } from '../shared/archive.mjs'
import { findNodes } from '../shared/navigator.mjs'
import { reviewMatch } from '../shared/review.mjs'
import { snapshotDiff } from '../shared/snapshotDiff.mjs'
import { snapshot } from '../shared/workspace.mjs'

const item = { id: 'shot', title: 'K01', assetId: 'motion', source: 0, frames: 120, record: 0 }
const cue = (start, end, text) => ({ start, end, text })
const track = cueTrack(item, [cue(0, 30, '早上好。'), cue(30, 75, '想去哪里？'), cue(84, 120, '回家。')])

test('单镜字幕兼容旧对白回退、主动留空、缺片、空行和精确到末帧的时间码', () => {
  const video = { id: 'film', name: 'clip.mp4' }
  const items = decisions([
    { id: 'first', duration: 0.5, video },
    { id: 'gap', duration: 9 },
    { id: 'empty', duration: 0.5, video },
    { id: 'last', duration: 1 / 24, video },
  ])
  const nodes = [
    { id: 'first', data: { shot: { line: ' 默认对白\r\n\r\n下一行 ' } } },
    { id: 'gap', data: { caption: '缺片' } },
    { id: 'empty', data: { caption: '', shot: { line: '无视' } } },
    { id: 'last', data: { caption: ' 手动\0字幕 ', shot: { line: '默认' } } },
  ]
  const lines = cueList(items, nodes)
  assert.deepEqual(lines, [
    { id: 'first', ...cue(0, 12, '默认对白\n下一行') },
    { id: 'last', ...cue(24, 25, '手动 字幕') },
  ])
  assert.equal(
    cueSrt(lines),
    subtitles(
      items,
      new Map([
        ['first', nodes[0].data.shot.line],
        ['last', nodes[3].data.caption],
      ]),
    ),
  )
  assert.match(cueSrt(lines), /00:00:01,000 --> 00:00:01,042/)
  assert.equal(cueSrt([]), '')
})

test('同一源片按原始帧与裁切区间取交集，修改可见句后恢复原长不丢边界或隐藏句', () => {
  const cut = { ...item, source: 42, frames: 55, record: 12 }
  const data = { cues: track, caption: '旧版字幕' }
  const visible = shotCues(cut, data)
  assert.deepEqual(visible, [cue(0, 33, '想去哪里？'), cue(42, 55, '回家。')])
  assert.deepEqual(cueList([cut], [{ id: item.id, data }]), [
    { id: item.id, ...cue(12, 45, '想去哪里？') },
    { id: item.id, ...cue(54, 67, '回家。') },
  ])
  visible[0].text = '想去海边吗？'
  visible[1].start = 47
  const updated = cueTrack(cut, visible, track)
  assert.equal(validCues(updated), true)
  assert.deepEqual(shotCues(item, { cues: updated }), [
    cue(0, 30, '早上好。'),
    cue(30, 75, '想去海边吗？'),
    cue(89, 120, '回家。'),
  ])
  const gap = { ...item, source: 75, frames: 9 }
  assert.deepEqual(cueList([gap], [{ id: item.id, data }]), [])
  const added = cueTrack(gap, [cue(0, 8, '问好')], track)
  assert.equal(validCues(added), true)
  assert.equal(added.items.length, 4)
  assert.equal(track.items[1].text, '想去哪里？')
})

test('换版本按帧数缩放，短片不足时合并文字，切回原版仍保留打点', () => {
  const data = { cues: track }
  const take = { ...item, assetId: 'v2', source: 5, frames: 60 }
  assert.deepEqual(shotCues(take, data), [
    cue(0, 15, '早上好。'),
    cue(15, 38, '想去哪里？'),
    cue(42, 60, '回家。'),
  ])
  for (let frames = 1; frames <= 127; frames++) {
    const next = { ...take, frames }
    const split = shotCues(next, data)
    assert.equal(validCues(cueTrack(next, split)), true)
    assert.equal(
      split
        .map((c) => c.text)
        .join('')
        .replaceAll('\n', ''),
      '早上好。想去哪里？回家。',
    )
  }
  assert.deepEqual(shotCues(item, data), track.items)
})

test('中文引号、英文小数、换行与长句自动切分，按字数分配，帧数有限时不丢字', () => {
  const parts = splitCaption('“走吧！”\nA $3.50 ticket. Where now?', 120)
  assert.deepEqual(
    parts.map((c) => c.text),
    ['“走吧！”', 'A $3.50 ticket.', 'Where now?'],
  )
  assert.equal(parts[0].start, 0)
  assert.equal(parts[1].start, parts[0].end)
  assert.ok(parts[1].end - parts[1].start > parts[0].end)
  assert.equal(parts.at(-1).end, 120)
  const long = '天'.repeat(12) + '，' + '气'.repeat(14) + '。'
  assert.deepEqual(
    splitCaption(long, 47).map((c) => c.text),
    ['天'.repeat(12) + '，', '气'.repeat(14) + '。'],
  )
  const emoji = '👩🏽‍🎨'.repeat(48)
  assert.equal(
    splitCaption(emoji, 120)
      .map((c) => c.text)
      .join(''),
    emoji,
  )
  assert.deepEqual(splitCaption('甲。乙！丙？', 1), [cue(0, 1, '甲。 乙！ 丙？')])
  assert.deepEqual(splitCaption('  ', 120), [])
})

test('一键拆分选段只写默认对白，跳过手改字幕、主动清空、已有打点和选段外镜头', () => {
  const data = { shot: { line: '第一句。第二句！' } }
  const nodes = [
    data,
    { ...data, caption: '手动。改写。' },
    { ...data, caption: '' },
    { ...data, cues: track },
    { shot: { line: '不用分' } },
    data,
  ].map((d, i) => ({ id: String(i), data: d }))
  const items = nodes.slice(0, 5).map((n) => ({ ...item, id: n.id }))
  const changed = splitDefaults(items, nodes)
  assert.deepEqual([...changed.keys()], ['0'])
  assert.equal(changed.get('0').items.length, 2)
  assert.equal(nodes[0].data.cues, undefined)
})

test('校验拒绝越界、非整帧、重叠、超长字幕、非法来源及非镜头写入', () => {
  const g = template({ title: '字幕测试', prompt: '', files: [] })
  const data = g.nodes.find((n) => n.data.kind === 'generate').data
  data.cues = track
  validateGraph(g)
  for (const patch of [
    { frames: 119 },
    { source: -1 },
    { assetId: 'x/y' },
    { source: Number.MAX_SAFE_INTEGER },
    { items: [null] },
    { items: [cue(1, 1, '')] },
    { items: [cue(0, 0.1, '')] },
    { items: [cue(-1, 1, '')] },
    { items: [cue(2, 9, 'a'), cue(8, 24, 'b')] },
    { items: [cue(0, 1, 2)] },
    { items: [cue(0, 1, 'x'.repeat(4001))] },
    { items: [{ ...cue(0, 1, ''), secret: 1 }] },
    { frames: 250, items: Array.from({ length: 241 }, (_, i) => cue(i, i + 1, '')) },
  ]) {
    data.cues = { ...track, ...patch }
    assert.throws(() => validateGraph(g), /逐句字幕/)
  }
  delete data.cues
  g.nodes.find((n) => n.data.kind === 'result').data.cues = track
  assert.throws(() => validateGraph(g), /逐句字幕/)
})

test('字幕改字和旧版手动字幕均可在画布和审片中过滤，定时变化也能进入快照差异', () => {
  const graph = template({ title: '字幕测试', prompt: '', files: [] })
  const n = graph.nodes.find((n) => n.data.kind === 'generate')
  n.data.title = 'K01'
  n.data.caption = '旧版手写'
  const input = { prompt: '', files: [] }
  assert.equal(findNodes(graph.nodes, '旧版手写')[0].source, '字幕')
  assert.equal(reviewMatch(n.data, input, '旧版手写').snippet.label, '字幕')
  n.data.cues = track
  assert.equal(findNodes(graph.nodes, 'K01 哪里')[0].source, '字幕')
  assert.equal(reviewMatch(n.data, input, 'K1 哪里').snippet.label, '字幕')
  assert.deepEqual(findNodes(graph.nodes, '旧版手写'), [])
  const a = { graph, order: [] }
  const b = structuredClone(a)
  const changed = b.graph.nodes.find((x) => x.id === n.id)
  changed.data.cues.items[1].end = 70
  const fields = () => snapshotDiff(a, b, samples, []).rows[0].fields
  assert.equal(fields()[0].label, '字幕打点')
  assert.match(fields()[0].after, /30, 70/)
  changed.data.cues.items[1].text = '明白！'
  assert.match(fields()[0].after, /明白！/)
})

test('工程包重映射来源文件，字幕打点不额外依赖历史素材', () => {
  const g = template({ title: '字幕测试', prompt: '', files: [] })
  const node = g.nodes.find((n) => n.data.kind === 'generate')
  node.data.cues = track
  g.nodes.find((n) => n.data.kind === 'result').data.assetId = 'motion'
  const ids = new Map([['motion', 'new-file']])
  const doc = remapPackage(portableProject(g, samples, []), ids)
  const assets = [{ ...samples.find((a) => a.id === 'motion'), id: 'new-file' }]
  const { graph } = restoreProject(doc, assets)
  const data = graph.nodes.find((n) => n.id === node.id).data
  assert.equal(data.cues.assetId, 'new-file')
  assert.deepEqual(shotCues({ ...item, assetId: 'new-file', source: 30, frames: 4 }, data), [
    cue(0, 4, '想去哪里？'),
  ])
  node.data.cues = { ...track, assetId: 'retired' }
  const next = remapPackage(portableProject(g, samples, []), ids)
  assert.doesNotThrow(() => restoreProject(next, assets))
})

test('在其他成片上编辑、清空、恢复和拆句都不会改动原片隐藏的字幕及打点', () => {
  const data = { cues: track, caption: '旧版字幕', shot: { line: '第一句。第二句。' } }
  const cut = { ...item, source: 30, frames: 45 }
  const take = { ...item, assetId: 'alt', frames: 96 }
  const edit = (at, patch) => Object.assign(data, editCaption(data, at.assetId, patch))
  const original = shotCues(cut, data)
  const lines = shotCues(take, data).map((line, i) => (i === 1 ? { ...line, text: '去哪儿？' } : line))
  edit(take, { cues: cueTrack(take, lines, track) })
  assert.deepEqual(shotCues(cut, data), original)
  assert.equal(shotCues(item, data).length, 3)
  edit(cut, { cues: cueTrack(cut, [cue(0, 41, '去玩。')], track) })
  assert.deepEqual(shotCues(take, data), lines)
  assert.deepEqual(shotCues(cut, data), [cue(0, 41, '去玩。')])
  edit(take, { caption: '', cues: undefined })
  const nodes = [{ id: item.id, data }]
  assert.deepEqual(cueList([take], nodes), [])
  assert.equal(cueList([cut], nodes)[0].text, '去玩。')
  assert.equal(splitDefaults([take], nodes).size, 0)
  edit(take, { caption: undefined })
  assert.equal(shotCues(take, data)[0].text, '第一句。第二句。')
  assert.equal(splitDefaults([take], nodes).size, 1)
  assert.equal(splitDefaults([cut], nodes).size, 0)
  assert.equal(track.items[1].text, '想去哪里？')
})
test('字幕按成片校验，归档重映射，模板只携带当前版本，快照能识别另一版调整', () => {
  const g = template({ title: '字幕', prompt: '', files: [] })
  const shot = g.nodes.find((n) => n.data.kind === 'generate')
  const result = g.nodes.find((n) => n.data.kind === 'result')
  result.data.assetId = 'motion'
  const data = shot.data
  data.cueVariants = [
    { assetId: 'motion', cues: track },
    { assetId: 'alt', caption: '另一版私有字幕' },
  ]
  validateGraph(g)
  const before = structuredClone(g)
  data.cueVariants[1].caption = '修订本'
  const rows = snapshotDiff({ graph: before, order: [] }, { graph: g, order: [] }, samples, []).rows
  assert.equal(rows.length, 1)
  assert.match(rows[0].fields[0].after, /修订本/)
  const copy = snapshot(g, [shot.id], [], '镜头模板')
  const copied = copy.nodes.find((n) => n.id === shot.id).data
  assert.equal(copied.cueVariants, undefined)
  assert.deepEqual(shotCues(item, copied), track.items)
  assert.ok(!JSON.stringify(copy).includes('修订本'))
  const doc = remapPackage(portableProject(g, samples, []), new Map([['motion', 'new-id']]))
  const resized = doc.graph.nodes.find((n) => n.id === shot.id).data.cueVariants
  assert.equal(resized.length, 1)
  assert.equal(resized[0].assetId, 'new-id')
  assert.equal(resized[0].cues.assetId, 'new-id')
  validateGraph(doc.graph)
  for (const bad of [
    null,
    { assetId: 'motion' },
    { assetId: 'bad/id' },
    { assetId: 'x', cues: track },
    { assetId: 'x', secret: 1 },
    { assetId: 'x', caption: 'a'.repeat(1001) },
  ]) {
    data.cueVariants = [{ assetId: 'motion', cues: track }, bad]
    assert.throws(() => validateGraph(g), /版本字幕/)
  }
})
