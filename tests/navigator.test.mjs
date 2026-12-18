import test from 'node:test'
import assert from 'node:assert/strict'
import { node } from '../shared/graph.mjs'
import { arrangeSelection, findNodes, recentNodeIds, highlightParts } from '../shared/navigator.mjs'

test('按中文剧本、分组、场次、提示词和分镜号组合搜索，类型过滤不影响原顺序', () => {
  const nodes = [
    node('script', 10, 10, { title: '剧本', kind: 'text', text: '序幕'.repeat(75) + '雨中的 S01E03' }),
    node('shot', 20, 10, {
      title: '河畔',
      kind: 'generate',
      shot: { code: 'S01E03', line: '快走', staging: '伞下', direction: '推镜' },
      scene: { name: '第二场' },
      frame: { name: '开场组' },
      prompt: '夜雨过桥',
    }),
    node('bridge', 30, 10, { kind: 'image', title: '石桥' }),
  ]
  const ids = (q, kind) => findNodes(nodes, q, kind).map((r) => r.node.id)
  assert.deepEqual(ids('ｓ０１Ｅ０３'), ['shot', 'script'])
  assert.deepEqual(ids('S1E3　开场组 第二场 过桥 伞下 快走 推镜'), ['shot'])
  assert.deepEqual(ids('桥', 'image'), ['bridge'])
  assert.deepEqual(ids('雨', 'audio'), [])
  assert.deepEqual(ids(' '), ['script', 'shot', 'bridge'])
  assert.match(findNodes(nodes, '雨中')[0].preview, /雨中/)
})

test('按场次与类型组合筛选，用镜号也能找到对应成片', () => {
  const cards = [
    node('generate', 0, 0, {
      kind: 'generate',
      title: '河边',
      shot: { code: 'K01' },
      scene: { id: 'first', name: '序幕' },
    }),
    node('out', 0, 0, { kind: 'result', title: '定稿', owner: 'generate' }),
    node('other', 0, 0, { kind: 'result', title: '定稿', scene: { id: 'last', name: '尾声' } }),
  ]
  const results = findNodes(cards, 'ｋ１ 定稿', 'result', 'first')
  assert.equal(results.length, 1)
  assert.equal(results[0].node.id, 'out')
  assert.equal(results[0].title, 'K01 定稿')
  assert.equal(results[0].scene, '序幕')
  assert.deepEqual(
    highlightParts(results[0].title, results[0].terms)
      .filter((s) => s.hit)
      .map((s) => s.text),
    ['K01', '定稿'],
  )
  assert.deepEqual(
    findNodes(cards, '定稿', '', 'last').map((r) => r.node.id),
    ['other'],
  )
})

test('标题、场次和命中片段保留关键词，区分台词与提示词来源', () => {
  const cards = [
    node('shot', 0, 0, {
      kind: 'generate',
      title: '桥'.repeat(90) + '风景',
      scene: { name: '晨'.repeat(84) + '早市' },
      shot: { code: 'K11', line: '别走' },
      prompt: '雨'.repeat(200) + '转场',
    }),
  ]
  const [result] = findNodes(cards, '风景 早市 转场')
  assert.match(result.title, /….*风景/)
  assert.match(result.scene, /….*早市/)
  assert.match(result.preview, /….*转场/)
  assert.equal(result.source, '提示词')
  assert.equal(findNodes(cards, '别走')[0].source, '台词')
  assert.equal(findNodes(cards, 'K11 提示词不存在').length, 0)
})

test('高亮支持重叠、全角、组合字符和正则符号，保留原文', () => {
  const text = 'ＡＰＩ.* ﬃ[🐟] é 风景色'
  const parts = highlightParts(text, ['api', '.*', 'ffi', '[🐟]', 'é', '风景', '景色'])
  assert.equal(parts.map((s) => s.text).join(''), text)
  assert.equal(
    parts
      .filter((s) => s.hit)
      .map((s) => s.text)
      .join(''),
    'ＡＰＩ.*ﬃ[🐟]é风景色',
  )
  assert.deepEqual(highlightParts(text, []), [{ text, hit: false }])
})

test('最近定位保留最新的五个有效 ID，去掉重复项、跨画布和已删除节点', () => {
  const cards = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) =>
    node(id, 0, 0, { kind: 'text', title: '草稿', text: '' }),
  )
  const history = ['d', 'missing', 'b', 'd', null, 2, 'c', 'f', 'e', 'a']
  assert.deepEqual(recentNodeIds(cards, history), ['d', 'b', 'c', 'f', 'e'])
  assert.deepEqual(recentNodeIds(cards.slice(0, 2), history), ['b', 'a'])
  assert.deepEqual(recentNodeIds(cards, { id: 'a' }), [])
  assert.deepEqual(recentNodeIds([], history), [])
})

function fixture() {
  const card = (id, x, y, width, height) => ({
    ...node(id, x, y, { title: id, kind: 'text', text: '' }),
    selected: true,
    measured: { width, height },
  })
  return {
    id: 'scene',
    name: '画布',
    nodes: [
      card('middle', 80, 60, 110, 50),
      card('first', -100, -40, 90, 60),
      card('last', 400, 250, 120, 100),
      { ...card('other', 2000, 2000, 120, 50), selected: false },
    ],
    edges: [{ source: 'first', target: 'last', id: 'edge' }],
  }
}

test('六种对齐使用实测边界，保持未选项、连接、节点顺序与可撤销的旧坐标', () => {
  const graph = fixture()
  const saved = structuredClone(graph)
  for (const axis of ['x', 'y']) {
    const orthogonal = axis === 'x' ? 'y' : 'x'
    const size = axis === 'x' ? 'width' : 'height'
    const [min, max] = axis === 'x' ? [-100, 520] : [-40, 350]
    for (const mode of ['start', 'center', 'end']) {
      const next = arrangeSelection(graph, axis, mode)
      const fraction = { start: 0, center: 0.5, end: 1 }[mode]
      for (const [i, n] of next.nodes.entries()) {
        assert.equal(n.id, graph.nodes[i].id)
        assert.equal(n.position[orthogonal], graph.nodes[i].position[orthogonal])
        if (!n.selected) assert.equal(n, graph.nodes[i])
        else assert.equal(n.position[axis] + n.measured[size] * fraction, min + (max - min) * fraction)
      }
      assert.equal(next.edges, graph.edges)
      assert.equal(arrangeSelection(next, axis, mode), next)
    }
  }
  assert.deepEqual(graph, saved)
})

test('不同尺寸等间距排列保留首尾位置，原跨度不足时展开重叠卡片', () => {
  const graph = fixture()
  const row = arrangeSelection(graph, 'x', 'space')
  assert.equal(row.nodes[0].position.x, 140)
  assert.equal(row.nodes[1], graph.nodes[1])
  assert.equal(row.nodes[2], graph.nodes[2])
  assert.equal(arrangeSelection(row, 'x', 'space'), row)
  const column = arrangeSelection(graph, 'y', 'space')
  assert.equal(column.nodes[0].position.y, 110)
  for (const n of graph.nodes) n.position.x = 0
  const spread = arrangeSelection(graph, 'x', 'space')
  assert.deepEqual(
    spread.nodes.map((n) => n.position.x),
    [0, 134, 248, 0],
  )
})

test('未完成测量、选择不足或布局未变时不创建历史记录', () => {
  const graph = fixture()
  graph.nodes[0].measured = undefined
  assert.equal(arrangeSelection(graph, 'x', 'start'), graph)
  graph.nodes[0].selected = false
  assert.equal(arrangeSelection(graph, 'x', 'space'), graph)
  graph.nodes[1].selected = false
  assert.equal(arrangeSelection(graph, 'y', 'end'), graph)
})
