import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { samples, template, assemble, node, validateGraph } from '../shared/graph.mjs'
import { templatePackage } from '../shared/templatePackage.mjs'
import { inspectTemplate, readPackage, writePackage } from '../shared/package.mjs'
import { portableProject } from '../shared/archive.mjs'
import { createStore } from '../server/store.mjs'
import { library } from '../server/library.mjs'

function fixture() {
  const graph = template({ title: '试拍', prompt: '图1 随风轻摇', files: ['boat.png'] })
  const [image, generator, result] = graph.nodes
  const size = '1024x1024'
  image.data.paint = {
    prompt: '纸船草稿',
    size,
    job: { id: 'private-id', size, prompt: 'private-job', model: 'private-profile' },
    versions: ['canal', 'boat'].map((assetId) => ({
      assetId,
      model: 'demo',
      prompt: assetId === 'canal' ? 'private-prompt' : '红色纸船',
      size,
    })),
  }
  generator.data.usage = 'trial'
  generator.data.branchOf = 'private-branch'
  generator.data.extra = 'private-local-setting'
  generator.data.shot = {
    code: 'S1',
    sourceModel: 'demo',
    mode: '视频',
    line: '你好',
    start: 1,
    end: 3,
    sourcePics: ['/private-path/boat.png'],
  }
  generator.data.frame = { id: 'frame', name: '试拍' }
  generator.data.caption = '字幕'
  generator.data.cuts = [{ assetId: 'motion', start: 0.3, end: 2.8 }]
  result.data.assetId = 'motion'
  // Match createStore's runtime metadata. Fresh installs synthesize their own
  // examples with FFmpeg, so the static sample sizes may differ.
  const assets = samples.map((a) => ({
    ...a,
    name: 'private-name-' + a.name,
    size: statSync(join('public/samples', a.name)).size,
  }))
  return { graph, assets }
}

const raw = ({ id }) => new Blob([readFileSync('public/samples/' + samples.find((a) => a.id === id).name)])

test('模板包只携带选中素材、可编辑提示词与成片编辑，不泄漏任务、原始文件名或未选中版本', async () => {
  const { graph, assets } = fixture()
  const { doc, summary } = templatePackage(graph, assets)
  assert.equal(doc.kind, 'frameislet-template')
  assert.deepEqual(doc.versions, [])
  assert.deepEqual(
    doc.media.map((m) => m.id),
    ['boat', 'motion'],
  )
  assert.doesNotMatch(JSON.stringify(doc), /private-|canal/)
  assert.equal(graph.nodes[0].data.paint.versions.length, 2)
  assert.equal(graph.nodes[0].data.paint.job.id, 'private-id')
  const zip = await writePackage(doc, raw)
  assert.equal(
    summary.size,
    doc.media.reduce((total, m) => total + raw(m).size, 0),
  )
  assert.deepEqual(await inspectTemplate(zip), summary)
  assert.equal(summary.shots, 1)
  assert.equal(summary.count, 3)
  const { graph: g } = await readPackage(zip, (m) => 'new-' + m.id, undefined, undefined, true)
  assert.notEqual(g.id, doc.graph.id)
  validateGraph(g)
  assert.equal(g.nodes[0].data.paint.versions[0].assetId, 'new-boat')
  assert.equal(g.nodes[1].data.cuts[0].assetId, 'new-motion')
  assert.equal(g.nodes[1].data.caption, '字幕')
  assert.equal(g.nodes[1].data.usage, 'trial')
  assert.equal(g.nodes[1].data.frame.name, '试拍')
  assert.equal(g.nodes[2].data.assetId, 'new-motion')
})

test('跨素材库导入同一模板生成独立条目，素材去重，既有画布与任务不变', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'template-share-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = createStore(root)
  const lib = library(root, store.allAssets)
  const { graph, assets } = fixture()
  const { doc } = templatePackage(graph, assets)
  const zip = await writePackage(doc, raw)
  const before = structuredClone(store.projects.rows)
  const importFile = async () => {
    const payload = await readPackage(
      zip,
      async (m, read) => {
        const blob = await read()
        return (await store.addAsset(Buffer.from(await blob.arrayBuffer()), m.name, !!m.generated)).id
      },
      undefined,
      store.verifyAssets,
      true,
    )
    return lib.save(payload.graph)
  }
  const first = await importFile()
  const copy = lib.get(first.id)
  const total = store.allAssets().length
  const second = await importFile()
  assert.notEqual(first.id, second.id)
  assert.equal(lib.list().length, 2)
  assert.equal(store.allAssets().length, total)
  assert.deepEqual(store.projects.rows, before)
  assert.equal(store.jobs.rows.length, 0)
  assert.equal(assemble(copy, copy.nodes[1].id, store.allAssets(), []).prompt, '图1 随风轻摇')
})

test('模板不打包取帧源视频，纯文字模板也可分享', async () => {
  const g = template(undefined, undefined, '一帧')
  g.nodes.push(
    node('a', 0, 0, {
      kind: 'image',
      title: '帧',
      assetId: 'boat',
      extracted: { assetId: 'motion', index: 1, time: 1 },
    }),
  )
  const { doc } = templatePackage(g, samples)
  assert.deepEqual(
    doc.media.map((m) => m.id),
    ['boat'],
  )
  assert.doesNotMatch(JSON.stringify(doc), /motion/)
  g.nodes = [node('b', 0, 0, { kind: 'text', title: '文本', text: '草稿' })]
  const zip = await writePackage(templatePackage(g, []).doc, () => assert.fail('不应读取素材'))
  assert.equal((await inspectTemplate(zip)).media, 0)
  const { graph } = await readPackage(zip, () => assert.fail('不应上传素材'), undefined, undefined, true)
  assert.equal(graph.nodes[0].data.text, '草稿')
})

test('防止导错包或夹带无关媒体，校验失败不写素材', async () => {
  const { graph, assets } = fixture()
  const { doc } = templatePackage(graph, assets)
  const noWrite = () => assert.fail('不应上传素材')
  const project = await writePackage(portableProject(graph, assets, []), raw)
  await assert.rejects(() => inspectTemplate(project), /请选择模板包/)
  const zip = await writePackage(doc, raw)
  await assert.rejects(() => readPackage(zip, noWrite), /模板库/)
  const unused = await writePackage(
    { ...doc, media: [...doc.media, { id: 'canal', name: 'extra.png' }] },
    raw,
  )
  await assert.rejects(() => readPackage(unused, noWrite, undefined, undefined, true), /未使用/)
  const malformed = await writePackage({ ...doc, versions: [{ id: 'other' }] }, raw)
  await assert.rejects(() => inspectTemplate(malformed), /模板包格式/)
  const wrong = structuredClone(doc)
  wrong.media[0].name = 'invalid.mp4'
  await assert.rejects(() => inspectTemplatePromise(wrong), /类型不匹配/)
})
async function inspectTemplatePromise(doc) {
  return inspectTemplate(await writePackage(doc, raw))
}

test('模板保留可搬运的生成模式、分辨率和角色，永不指定接收方或携带断线角色', async () => {
  const { graph, assets } = fixture()
  const [image, shot] = graph.nodes
  Object.assign(shot.data, {
    videoProfileId: 'private-original',
    videoMode: 'reference',
    resolution: '1080p',
    videoRoles: { [image.id]: 'style', 'private-deleted': 'character1' },
  })
  const { doc } = templatePackage(graph, assets)
  assert.doesNotMatch(JSON.stringify(doc), /private-|videoProfileId/)
  assert.equal(shot.data.videoProfileId, 'private-original')
  doc.graph.nodes[1].data.videoProfileId = 'default'
  const { graph: copy } = await readPackage(
    await writePackage(doc, raw),
    (m) => 'import-' + m.id,
    undefined,
    undefined,
    true,
  )
  assert.equal(copy.nodes[1].data.videoProfileId, undefined)
  assert.equal(copy.nodes[1].data.videoMode, 'reference')
  assert.equal(copy.nodes[1].data.resolution, '1080p')
  assert.deepEqual(copy.nodes[1].data.videoRoles, { [copy.nodes[0].id]: 'style' })
  assert.equal(copy.nodes[0].data.assetId, 'import-boat')
})
