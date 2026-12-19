import test from 'node:test'
import assert from 'node:assert/strict'
import { template, generator, validateGraph, edge, node } from '../shared/graph.mjs'
import { parseSheet, exportSheet, reviewSheet, commitSheet, rowValues } from '../shared/storyboard.mjs'
const records = Array.from({ length: 14 }, (_, i) => ({
  code: 'K' + String(i + 1).padStart(2, '0'),
  scene: i < 8 ? '门口' : '湖边',
  title: '第' + (i + 1) + '镜',
  line: '问，"何时"\n答，明日',
  prompt: '=hello, "world"\n@图1',
  duration: '5',
  ratio: '9:16',
}))
function setup() {
  const graph = template()
  return commitSheet(graph, reviewSheet(graph, records))
}
const gens = (g) => g.nodes.filter((n) => n.data.kind === 'generate')
test('14 镜导出重导只改两句对白，12 镜、全部选版、字幕、剪辑和连线均不变', () => {
  const g = setup()
  const shots = gens(g)
  assert.equal(shots.length, 14)
  assert.equal(g.edges.length, 14)
  const pic = node('ref', 0, 0, { kind: 'image', title: '参考', assetId: 'boat' })
  g.nodes.push(pic)
  for (const n of shots) {
    g.nodes.find((r) => r.data.owner === n.id).data.assetId = 'motion'
    n.data.cuts = [{ assetId: 'motion', start: 0, end: 2.5 }]
    n.data.caption = '单独指定的字幕'
    g.edges.push(edge(pic.id, n.id))
  }
  validateGraph(g)
  const csv = exportSheet(shots)
  assert.ok(csv.startsWith('\uFEFF'))
  assert.ok(csv.includes("'=hello"))
  const imported = parseSheet(csv)
  assert.equal(imported[1].line, records[1].line)
  assert.equal(imported[0].prompt, records[0].prompt)
  assert.equal(commitSheet(g, reviewSheet(g, imported)), g)
  imported[1].line = '今天'
  imported[13].line = '明天'
  const plan = reviewSheet(g, imported.reverse())
  assert.equal(plan.filter((row) => row.op === 'same').length, 12)
  assert.equal(plan.filter((row) => row.op === 'update').length, 2)
  const next = commitSheet(g, plan)
  assert.equal(next.edges, g.edges)
  assert.equal(next.shotOrder, g.shotOrder)
  for (const [i, n] of gens(next).entries()) {
    if (i !== 1 && i !== 13) assert.equal(n, shots[i])
    else
      assert.deepEqual(n.data, {
        ...shots[i].data,
        shot: { ...shots[i].data.shot, line: i === 1 ? '今天' : '明天' },
      })
    const owner = g.nodes.find((r) => r.data.owner === n.id)
    assert.equal(
      next.nodes.find((r) => r.id === owner.id),
      owner,
    )
  }
})
test('新建镜头有生成卡、配套结果、场次，已有场次沿用 ID', () => {
  const g = setup()
  const first = gens(g)[0]
  const changes = reviewSheet(g, parseSheet('code,场次,对白,时长（秒）\r\nK15,门口,"一,二",6'))
  const next = commitSheet(g, changes)
  const added = gens(next).at(-1)
  assert.equal(added.data.scene.id, first.data.scene.id)
  assert.equal(added.data.shot.line, '一,二')
  assert.equal(added.data.duration, 6)
  assert.equal(next.shotOrder.at(-1), added.id)
  assert.equal(next.nodes.find((n) => n.data.owner === added.id).data.scene.id, first.data.scene.id)
  assert.equal(gens(g).length, 14)
  validateGraph(next)
})
test('镜号不能代替 ID。重复、过期、未知、超限等任一行有冲突，整批不落盘', () => {
  const g = setup(),
    [first] = gens(g)
  const [item] = parseSheet(exportSheet([first]))
  const updated = commitSheet(g, reviewSheet(g, [{ id: item.id, line: '新对白' }]))
  for (const records of [
    [item],
    [{ ...item, id: '' }],
    [{ id: 'unknown' }],
    [{ code: 'k01' }],
    [{ id: item.id }, { id: item.id }],
    [{ code: 'K15' }, { code: 'k15' }],
    [{ title: 'A', duration: '0' }],
    [{ title: 'A', ratio: '100:1' }],
    [{}],
    [{ id: item.id, title: ' ' }],
  ]) {
    const plan = reviewSheet(updated, [...records, { title: 'ok' }])
    assert.ok(plan.some((r) => r.op === 'conflict'))
    assert.throws(() => commitSheet(updated, plan), /冲突/)
  }
  assert.throws(() => commitSheet(updated, reviewSheet(g, [{ id: item.id, line: '旧草稿' }])), /已修改/)
  assert.equal(gens(updated)[0].data.shot.line, '新对白')
  assert.equal(gens(updated).length, 14)
})
test('中英文表头、引号、公式前缀与非法 CSV', () => {
  assert.deepEqual(parseSheet('code,名称\nK01,"""晨"""'), [{ code: 'K01', title: '"晨"' }])
  for (const value of ['@图2', ' +1', '-12', '\tx', "'abc", "'=ok", "''abc", '=1+1']) {
    const g = setup(),
      [shot] = gens(g)
    shot.data.prompt = value
    assert.equal(parseSheet(exportSheet([shot]))[0].prompt, value)
  }
  for (const text of [
    '名称',
    '名称,名称\nA,B',
    'ID,镜头ID,名称\n1,2,A',
    '名称\n"abc',
    '名称\n"abc"x',
    '名称\nabc,b',
    'name\nbad',
    '名称\n' + 'x\n'.repeat(1001),
  ])
    assert.throws(() => parseSheet(text))
})
test('修改场次或时长只作用于指定镜头和所属结果，尊重服务能力', () => {
  const g = setup(),
    [first] = gens(g)
  const plan = reviewSheet(g, [{ id: first.id, scene: '新场', duration: '8' }])
  const next = commitSheet(g, plan)
  const n = gens(next)[0]
  assert.equal(n.data.shot.end, n.data.shot.start + 8)
  assert.equal(rowValues(n.data).scene, '新场')
  assert.equal(next.nodes.find((v) => v.data.owner === n.id).data.scene.id, n.data.scene.id)
  assert.equal(gens(next)[1], gens(g)[1])
  const limits = { ratios: ['1:1'], durations: [6] }
  assert.equal(reviewSheet(g, [{ id: first.id, line: '新' }], limits)[0].op, 'update')
  assert.equal(reviewSheet(g, [{ id: first.id, duration: '8' }], limits)[0].op, 'conflict')
  const v = reviewSheet(g, [{ title: '新镜' }], limits)[0].values
  assert.equal(v.duration, '6')
  assert.equal(v.ratio, '1:1')
})

test('未排过顺序的旧画布只给第二镜填对白或场次，也不能让第二镜自动插到开头', () => {
  const g = template()
  for (const id of ['one', 'two']) {
    g.nodes.push(...generator(id, id + '-result', 0, 0))
    g.edges.push(edge(id, id + '-result'))
  }
  const next = commitSheet(g, reviewSheet(g, [{ id: 'two', scene: '湖', line: '船' }]))
  assert.deepEqual(next.shotOrder, ['one', 'two'])
})
