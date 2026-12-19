import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStore } from '../server/store.mjs'
import { createCatalog } from '../server/catalog.mjs'
import { catalogUsage } from '../server/catalogUsage.mjs'
import { edge, node, generator, assemble, ORIGINAL } from '../shared/graph.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'catalog-review-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createStore(root)
  const catalog = createCatalog(root, store.allAssets)
  const [one] = catalog.save({
    name: '阿舟',
    category: '角色',
    versionName: '旧服装',
    items: [{ id: 'boat', label: '正面' }],
  })
  const [two] = catalog.save({ ...one, versionName: '旧版复用' })
  const [three] = catalog.save({ ...two, versionName: '新服装', items: [{ id: 'canal', label: '新正面' }] })
  for (const id of ['ep1', 'ep2']) {
    const [a, r] = generator('a', 'r', 0, 0, '图1 保持动作')
    const [b, s] = generator('b', 's', 0, 520, '图1 不动')
    const [c, f] = generator('c', 'f', 0, 1040, '图1 定稿')
    for (const [i, n] of [a, b, c].entries()) {
      n.data.title = '角色镜头 ' + i
      n.data.shot = {
        code: 'K0' + (i + 1),
        start: i * 5,
        end: i * 5 + 5,
        mode: 'manual',
        sourceModel: 'demo',
      }
      n.data.scene = { id: 'scene', name: '桥边', index: 1, x: 0, y: 0 }
    }
    b.data.usage = 'trial'
    Object.assign(f.data, { assetId: 'motion', finalized: true, runId: ORIGINAL })
    r.data.assetId = 'motion'
    a.data.cuts = [{ assetId: 'motion', start: 0, end: 2 }]
    const pic = node('pic', -600, 0, {
      kind: 'image',
      assetId: 'boat',
      title: '阿舟',
      marker: { label: '初稿', color: 'blue' },
    })
    if (id === 'ep1')
      pic.data.paint = {
        size: '1024x1024',
        prompt: '旧服装',
        versions: [{ assetId: 'boat', prompt: '角色原图', size: '1024x1024', model: 'demo' }],
      }
    const graph = {
      id,
      name: id === 'ep1' ? '第一集' : '第二集',
      nodes: [pic, a, r, b, s, c, f],
      edges: [
        edge('pic', 'a'),
        edge('a', 'r'),
        edge('pic', 'b'),
        edge('b', 's'),
        edge('pic', 'c'),
        edge('c', 'f'),
      ],
    }
    store.saveProject(graph, 0)
  }
  const api = catalogUsage(store, catalog, () => false)
  const body = {
    entryId: three.id,
    revision: three.revision,
    from: { revision: 1, assetId: 'boat' },
    to: { revision: 3, assetId: 'canal' },
  }
  const plan = api.preview(body)
  const request = (shot = 'a') => ({
    ...body,
    projects: plan.projects
      .filter((p) => p.id.startsWith('ep'))
      .map(({ id, token, revision }) => ({ id, token, revision, shots: [shot] })),
  })
  const get = (id = 'ep1') => store.projects.rows.find((g) => g.id === id)
  const read = (id, shot) => assemble(get(id), shot, store.allAssets(), store.projectRuns(id))
  return { root, store, api, body, plan, request, get, read, catalog, three }
}

test('按素材文件列出跨集镜号、用途、定稿、共享文件版本和动态图片来源，预览只读', (t) => {
  const { store, api, body, plan } = fixture(t)
  assert.deepEqual(plan.sameFile, [2, 1])
  const p = plan.projects.find((p) => p.id === 'ep1')
  assert.deepEqual(
    p.shots.map((s) => s.code),
    ['K01', 'K02', 'K03'],
  )
  assert.equal(p.shots[0].fixedImage, true)
  assert.equal(p.shots[0].scene, '桥边')
  assert.equal(p.shots[1].usage, 'trial')
  assert.equal(p.shots[2].reason, 'final')
  assert.equal(store.snapshots.rows.length, 0)
  assert.equal(api.preview({ ...body, to: undefined }).projects.length, plan.projects.length)
})

test('只改勾选镜头，保留动态图片卡、旧文件、历史和编号，重启后可按原版和新版追溯及恢复', async (t) => {
  const { root, store, api, body, request, get, read, catalog } = fixture(t)
  const first = structuredClone(get('ep1'))
  const second = structuredClone(get('ep2'))
  const subset = request()
  subset.projects = subset.projects.filter((p) => p.id === 'ep1')
  const done = await api.apply(subset)
  assert.deepEqual(done.projects, ['ep1'])
  assert.equal(done.shots, 1)
  assert.deepEqual(get('ep2'), second)
  assert.equal(read('ep1', 'a').prompt, '图1 保持动作')
  assert.equal(read('ep1', 'a').files[0].id, 'canal')
  assert.equal(read('ep1', 'a').files[0].label, '图1')
  assert.equal(read('ep1', 'b').files[0].id, 'boat')
  assert.equal(read('ep1', 'c').files[0].id, 'boat')
  assert.deepEqual(get().nodes.slice(0, first.nodes.length), first.nodes)
  assert.equal(get().nodes.at(-1).data.paint, undefined)
  assert.equal(get().nodes.at(-1).data.title, '阿舟 · 新正面')
  const restarted = createStore(root)
  const reopened = catalogUsage(restarted, catalog, () => false)
  const history = reopened.preview(body).history
  assert.deepEqual(history[0].codes, ['K01'])
  assert.equal(history[0].from, 1)
  assert.equal(history[0].to, 3)
  assert.deepEqual(reopened.preview({ ...body, from: body.to, to: undefined }).history, history)
  await restarted.snapshots.restore({ id: done.backups[0], projectId: 'ep1', revision: 2 })
  assert.equal(restarted.projects.rows.find((p) => p.id === 'ep1').nodes.length, first.nodes.length)
  assert.equal(store.jobs.rows.length, 0)
})

test('两集同号可分别选择，替换前均有备份，重复提交自动拒绝', async (t) => {
  const { store, api, request, read } = fixture(t)
  const req = request()
  req.projects[1].shots = ['b']
  const done = await api.apply(req)
  assert.equal(done.shots, 2)
  assert.equal(done.backups.length, 2)
  assert.equal(
    store.snapshots.rows.every((s) => s.source === 'catalog'),
    true,
  )
  for (const p of req.projects) {
    assert.equal(read(p.id, p.shots[0]).files[0].id, 'canal')
    assert.equal(read(p.id, p.shots[0] === 'a' ? 'b' : 'a').files[0].id, 'boat')
    assert.equal(read(p.id, 'c').files[0].id, 'boat')
  }
  await assert.rejects(api.apply(req), { status: 409 })
})

test('定稿、重复镜头、未预览或冲突的项目、变更的资产版本都不能提交', async (t) => {
  const { store, get, api, request, catalog, three } = fixture(t)
  await assert.rejects(api.apply(request('c')), /定稿/)
  const repeated = request()
  repeated.projects[1].shots = ['a', 'a']
  await assert.rejects(api.apply(repeated), /重复/)
  const wrong = request()
  wrong.projects[1].token = 'wrong'
  await assert.rejects(api.apply(wrong), { status: 409 })
  store.saveProject({ ...get('ep2'), name: '其他窗口' }, 1)
  await assert.rejects(api.apply(request()), { status: 409 })
  assert.equal(get().revision, 1)
  catalog.save({ ...three, versionName: '更新' })
  await assert.rejects(api.apply(request()), /资产版本/)
  assert.equal(store.snapshots.rows.length, 0)
})

test('目标文件丢失或生成队列活动期间拒绝批量替换', async (t) => {
  const { store, api, catalog, request } = fixture(t)
  await assert.rejects(catalogUsage(store, catalog, () => true).apply(request()), /队列/)
  store.inspectMedia = async () => [{ id: 'canal' }]
  await assert.rejects(api.apply(request()), /目标素材/)
  assert.equal(store.snapshots.rows.length, 0)
})

test('第二集保存失败后回滚前一集，重启后保持原内容与修订号，备份可用', async (t) => {
  const { root, store, api, request } = fixture(t)
  const before = JSON.parse(JSON.stringify(store.projects.rows))
  const save = store.saveProject
  store.saveProject = (g, r) => {
    if (g.id === 'ep2') throw Error('模拟磁盘写失败')
    return save(g, r)
  }
  await assert.rejects(api.apply(request()), /模拟磁盘写失败/)
  const reopened = createStore(root)
  for (const g of before)
    assert.deepEqual(
      reopened.projects.rows.find((p) => p.id === g.id),
      g,
    )
  assert.equal(reopened.snapshots.rows.filter((s) => s.source === 'catalog').length, 2)
})

test('引用上游成片只能查看，移除原片后引用列表与实际选中视频同步', (t) => {
  const { store, catalog, get, api } = fixture(t)
  const old = structuredClone(get('ep1'))
  const [shot, result] = generator('next', 'next-out', 1500, 500, '视频1')
  old.nodes.push(shot, result)
  old.edges.push(edge('r', 'next'), edge('next', 'next-out'))
  store.saveProject(old, 1)
  const [group] = catalog.save({ category: '角色', name: '运镜', items: [{ id: 'motion', label: '动作' }] })
  const body = {
    entryId: group.id,
    revision: group.revision,
    from: { revision: group.revision, assetId: 'motion' },
  }
  const plan = api.preview(body)
  const row = plan.projects.find((p) => p.id === 'ep1')
  assert.equal(row.shots.find((s) => s.id === 'next').reason, 'upstream')
  assert.equal(row.shots.find((s) => s.id === 'next').labels[0], '视频1')
  const later = structuredClone(get('ep1'))
  delete later.nodes.find((n) => n.id === 'r').data.assetId
  delete later.nodes.find((n) => n.id === 'r').data.originalReference
  store.saveProject(later, 2)
  assert.equal(
    api.preview(body).projects.some((p) => p.id === 'ep1'),
    false,
  )
})

test('确认期间其他窗口编辑后冲突检测中止，不会覆盖更改或留下半成品', async (t) => {
  const { api, store, get, request } = fixture(t)
  const req = request()
  const normal = store.inspectMedia
  store.inspectMedia = async (files) => {
    const result = await normal(files)
    store.saveProject({ ...get('ep1'), name: '已改名' }, 1)
    return result
  }
  await assert.rejects(api.apply(req), { status: 409 })
  assert.equal(get().name, '已改名')
  assert.equal(get('ep2').revision, 1)
  assert.equal(store.snapshots.rows.length, 0)
})
