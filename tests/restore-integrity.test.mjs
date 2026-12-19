import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { createStore } from '../server/store.mjs'
import { createCatalog } from '../server/catalog.mjs'
import { template, generator, edge, node, assemble } from '../shared/graph.mjs'

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'frameislet-recovery-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function fixture(t) {
  const root = workspace(t)
  for (const d of ['assets', 'media']) mkdirSync(join(root, d))
  function file(name, kind) {
    const id = createHash('sha256').update(name).digest('hex')
    const filename = id + '.' + name.split('.').at(-1)
    writeFileSync(join(root, 'media', filename), name)
    writeFileSync(
      join(root, 'assets', id + '.json'),
      JSON.stringify({ id, kind, filename, name, size: name.length, duration: 5 }),
    )
    return id
  }
  const keys = {
    v0: file('v0.mp4', 'video'),
    take: file('take.mp4', 'video'),
    image: file('img.png', 'image'),
    old: file('old.png', 'image'),
    source: file('source.mp4', 'video'),
    sound: file('bed.wav', 'audio'),
    clip: file('clip.mp4', 'video'),
  }
  const s = createStore(root),
    assets = s.allAssets()
  const paths = (id) => s.pathFor(assets.find((a) => a.id === id))
  const [a, r] = generator('a', 'r', 0, 0, '图1 图2 视频1 音频1')
  const [b, z] = generator('b', 'z', 0, 450, '图1')
  a.data.title = '镜头 A'
  a.data.shot = { code: 'K01', mode: 'test', sourceModel: 'local', start: 0, end: 5 }
  b.data.title = 'K02'
  r.data.assetId = keys.v0
  const paint = {
    prompt: 'P',
    size: '1024x1024',
    versions: [keys.image, keys.old].map((assetId) => ({
      assetId,
      prompt: 'P',
      model: 'local',
      size: '1024x1024',
    })),
  }
  const refs = [
    node('picture', -500, 0, { title: '图卡', kind: 'image', assetId: keys.image, paint }),
    node('still', -500, 400, {
      title: '取帧',
      kind: 'image',
      assetId: 'boat',
      extracted: { assetId: keys.source, time: 0, index: 0 },
    }),
    node('video', -500, 800, { title: '运动参考', kind: 'video', assetId: keys.clip }),
    node('audio', -500, 1200, { title: '背景声', kind: 'audio', assetId: keys.sound }),
  ]
  const graph = s.saveProject(
    {
      id: 'mock',
      name: 'Recovery',
      nodes: [a, r, b, z, ...refs],
      edges: [edge('a', 'r'), edge('b', 'z'), ...refs.map((n) => edge(n.id, 'a')), edge('picture', 'b')],
    },
    0,
  )
  s.jobs.save({
    id: 'render',
    projectId: graph.id,
    nodeId: 'a',
    status: 'completed',
    assetId: keys.take,
    created: 1,
    input: assemble(graph, 'a', assets, []),
  })
  const snap = s.snapshots.capture({ projectId: graph.id, revision: 1, name: 'Original' })
  const changed = structuredClone(graph)
  changed.nodes[0].data.prompt = '调整后'
  changed.nodes[1].data.runId = '@original'
  changed.nodes[1].data.assetId = 'motion'
  changed.nodes[2].data.prompt = '调整后'
  const current = s.saveProject(changed, 1)
  const body = { projectId: graph.id, id: snap.id, revision: current.revision }
  const one = (shotId = 'a', token) => s.snapshots.shotPlan({ ...body, shotId, token }, assets, !!token)
  return { s, keys, paths, current, body, one }
}

test('整集和单镜列出每个缺失文件与受影响镜号，包括选版、V0、图像历史、取帧源和音视频参考', async (t) => {
  const { s, keys, paths, body, one } = fixture(t)
  for (const id of Object.values(keys)) unlinkSync(paths(id))
  for (const result of [await one(), await s.snapshots.preview(body)]) {
    assert.deepEqual(new Set(result.missing.map((f) => f.id)), new Set(Object.values(keys)))
    assert.ok(result.missing.every((f) => f.shots.includes('K01') && f.name))
    assert.deepEqual(result.missing.find((f) => f.id === keys.old).shots, ['K01', 'K02'])
  }
  assert.deepEqual(new Set((await one('b')).missing.map((m) => m.id)), new Set([keys.image, keys.old]))
  assert.equal(s.snapshots.rows.length, 1)
})

test('预览后同大小文件损坏或删除，确认时阻止恢复且不产生备份；补回后可再次恢复', async (t) => {
  const { s, keys, paths, body, one, current } = fixture(t)
  const plan = await one()
  assert.deepEqual(plan.missing, [])
  assert.deepEqual((await s.snapshots.preview(body)).missing, [])
  writeFileSync(paths(keys.take), 'fake.mp4')
  unlinkSync(paths(keys.old))
  await assert.rejects(one('a', plan.token), { status: 409 })
  await assert.rejects(s.snapshots.restore(body), { status: 409 })
  assert.equal(s.snapshots.rows.length, 1)
  assert.deepEqual(s.publicGraph(s.projects.rows.find((p) => p.id === body.projectId)), current)
  assert.deepEqual(new Set((await one()).missing.map((f) => f.id)), new Set([keys.old, keys.take]))
  writeFileSync(paths(keys.take), 'take.mp4')
  writeFileSync(paths(keys.old), 'old.png')
  const ready = await one()
  assert.deepEqual(ready.missing, [])
  await one('a', ready.token)
  assert.equal(s.snapshots.rows.length, 2)
  assert.equal(s.projects.rows.find((p) => p.id === body.projectId).nodes[1].data.runId, 'render')
})

test('单镜不依赖其他镜头的文件，异步校验期间编辑会中止整集恢复', async (t) => {
  const { s, keys, paths, body, one, current } = fixture(t)
  unlinkSync(paths(keys.take))
  const ready = await one('b')
  assert.deepEqual(ready.missing, [])
  await one('b', ready.token)
  assert.equal(s.snapshots.rows.length, 2)
  writeFileSync(paths(keys.take), 'take.mp4')
  const later = s.snapshots.restore({ ...body, revision: 3 })
  s.saveProject({ ...current, name: '正在编辑' }, 3)
  await assert.rejects(later, { status: 409 })
  assert.equal(s.snapshots.rows.length, 2)
  assert.equal(s.projects.rows.find((p) => p.id === body.projectId).name, '正在编辑')
})

test('损坏记录只隔离单文件，原文件不改写，正常工程与快照可访问', (t) => {
  const root = workspace(t)
  const a = createStore(root),
    g = a.projects.rows[0]
  const snap = a.snapshots.capture({ projectId: g.id, revision: 1, name: '可用' })
  for (const folder of ['projects', 'snapshots', 'assets', 'queues', 'jobs']) {
    writeFileSync(join(root, folder, 'broken.json'), '{')
  }
  writeFileSync(join(root, 'snapshots', 'invalid.json'), JSON.stringify({ id: 'invalid', graph: {} }))
  const b = createStore(root)
  assert.equal(b.projects.rows[0].id, g.id)
  assert.equal(b.snapshots.list(g.id)[0].id, snap.id)
  assert.equal(b.storageIssues.length, 6)
  assert.ok(b.storageIssues.includes('snapshots/broken.json'))
  assert.throws(() => b.saveProject(template(undefined, 'broken'), 0), { status: 409 })
  assert.equal(readFileSync(join(root, 'projects', 'broken.json'), 'utf8'), '{')
})

test('所有项目文件均损坏时不创建示例，不抹去故障记录', (t) => {
  const root = workspace(t)
  mkdirSync(join(root, 'projects'))
  writeFileSync(join(root, 'projects', 'p.json'), '{')
  const store = createStore(root)
  assert.equal(store.projects.rows.length, 0)
  assert.deepEqual(store.storageIssues, ['projects/p.json'])
  assert.deepEqual(readdirSync(join(root, 'projects')), ['p.json'])
})

test('损坏的资产列表禁止保存覆盖，保留原文件供修复', (t) => {
  const root = workspace(t)
  writeFileSync(join(root, 'catalog.json'), '{')
  const catalog = createCatalog(root, () => [])
  assert.throws(() => catalog.list(), { status: 409 })
  assert.throws(() => catalog.save({}), { status: 409 })
  assert.equal(readFileSync(join(root, 'catalog.json'), 'utf8'), '{')
})

test('旧版追踪记录可以没有工程或镜头编号，重启后仍保留任务和连接绑定', (t) => {
  const root = workspace(t)
  const store = createStore(root)
  const records = [
    { id: 'legacy', status: 'uncertain' },
    { id: 'old-task', status: 'queued', videoId: 'test_1', endpoint: 'mock' },
  ]
  for (const row of records) store.jobs.save(row)
  writeFileSync(join(root, 'jobs', 'broken.json'), '{"id":"broken"}')
  const restarted = createStore(root)
  assert.deepEqual(restarted.jobs.rows, records)
  assert.deepEqual(restarted.storageIssues, ['jobs/broken.json'])
})
