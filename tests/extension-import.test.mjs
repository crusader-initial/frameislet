import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { capture, interpret, platform } from '../extensions/frameislet-import/capture.js'
import { archive, localMedia, prepare } from '../extensions/frameislet-import/transfer.js'
import { openImport } from '../shared/importSource.mjs'

const xyq = platform('https://www.xiaoyunque.com/project')
const tv = platform('https://www.liblib.tv/canvas')
const shot = {
  kind: 'shot',
  title: '夜景',
  code: 'K01',
  text: '图1 里的路灯亮起。',
  duration: 5,
  ratio: '9:16',
}
const image = () => localMedia(new File([new Uint8Array([1, 2, 3])], 'img.png'))
const cut = (name) => localMedia(new File([name], name + '.mp4'))
const request = (adapter, read) => ({
  domain: adapter.domain,
  path: adapter.path,
  nodes: adapter.nodes,
  read,
})

// Tiny synthetic fixtures for the two visible node layouts:
// <article class="canvas-node"><h3>K01 夜景</h3>视频提示词：静物</article>
// <article class="storyboard-card"><h3>K02 海面</h3>镜头描述：浪花</article>
function fixture(adapter, title, text) {
  const rect = { left: 12, top: 20, width: 250, height: 100, right: 262, bottom: 120 }
  const base = { closest: () => null, getBoundingClientRect: () => rect, parentElement: null }
  const article = {
    ...base,
    innerText: text,
    querySelector: () => null,
    querySelectorAll: (q) => (q.includes('heading') ? [{ ...base, innerText: title }] : []),
  }
  const hidden = { ...article, innerText: '不在屏幕', getBoundingClientRect: () => ({ ...rect, top: 1234 }) }
  const media = []
  const document = {
    querySelectorAll: (q) =>
      q === 'img,video,audio' ? media : q.includes(adapter.nodes) ? [article, hidden] : [],
  }
  return {
    document,
    media,
    location: new URL('https://www.' + adapter.domain + adapter.path),
    getSelection: () => null,
    innerWidth: 1280,
    innerHeight: 720,
  }
}

test('采集扩展只使用 activeTab 和 scripting，限制来源、协议和路由', () => {
  const pkg = JSON.parse(
    readFileSync(new URL('../extensions/frameislet-import/manifest.json', import.meta.url)),
  )
  assert.equal(pkg.manifest_version, 3)
  assert.deepEqual(pkg.permissions, ['activeTab', 'scripting'])
  for (const key of [
    'host_permissions',
    'content_scripts',
    'optional_host_permissions',
    'externally_connectable',
  ])
    assert.equal(pkg[key], undefined)
  assert.equal(xyq.source, 'xiaoyunque')
  assert.equal(tv.source, 'libtv')
  for (const url of [
    'http://xiaoyunque.com/project',
    'https://xiaoyunque.com.example.org/project',
    'https://liblib.tv/account',
    'https://www.liblib.tv/canvases',
    'file:///canvas',
    'https://www.liblib.tv:444/canvas',
  ])
    assert.equal(platform(url), undefined)
})

test('两个来源按可见卡片识别镜头、保留屏幕坐标，略过隐藏文字和链接', async () => {
  for (const [adapter, title, prompt] of [
    [xyq, 'K01 夜景', '视频提示词：静物'],
    [tv, 'K02 海面', '镜头描述：浪花'],
  ]) {
    const screen = fixture(
      adapter,
      title,
      '时长：6 秒 · 画幅：16:9\n场次：外景\n对白：晚安。\n' + prompt + ' https://example.org/private',
    )
    const result = await capture(request(adapter), screen)
    assert.equal(result.items.length, 1)
    const row = interpret(adapter, result.items[0])
    assert.equal(row.kind, 'shot')
    assert.equal(row.code, title.slice(0, 3))
    assert.equal(row.duration, 6)
    assert.equal(row.ratio, '16:9')
    assert.equal(row.scene, '外景')
    assert.equal(row.line, '晚安。')
    assert.equal(row.text, prompt.split('：')[1] + ' [链接已省略]')
    assert.deepEqual([row.x, row.y], [12, 20])
    screen.location = new URL('https://example.org/other')
    await assert.rejects(capture(request(adapter), screen), /原标签页/)
  }
})

test('合成媒体只按当前可见元素取回，拒绝跨域及已变化的地址，输出无源地址', async (t) => {
  const screen = fixture(xyq, '题头', '一句短句')
  const img = {
    localName: 'img',
    naturalWidth: 80,
    currentSrc: 'https://cdn.example.org/a.png',
    getAttribute: () => null,
    getBoundingClientRect: () => ({ left: 5, top: 5, width: 80, height: 80, right: 85, bottom: 85 }),
    closest: (q) => (q.includes('react-flow') ? { querySelector: () => null } : null),
  }
  screen.media.push(img)
  const mocked = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/png' } }),
  )
  const first = await capture(request(xyq), screen)
  assert.equal(first.items[1].accessible, false)
  assert.ok((await capture(request(xyq, first.items[1].key), screen)).error)
  assert.equal(mocked.mock.calls.length, 0)
  img.currentSrc = screen.location.origin + '/visible.jpg'
  const second = await capture(request(xyq), screen)
  assert.equal(mocked.mock.calls.length, 0)
  assert.ok(!JSON.stringify(second).includes('visible.jpg'))
  const response = await capture(request(xyq, second.items[1].key), screen)
  assert.equal(response.bytes, 'AQID')
  const options = mocked.mock.calls[0].arguments[1]
  assert.equal(options.credentials, 'omit')
  assert.equal(options.redirect, 'error')
  assert.equal(options.referrerPolicy, 'no-referrer')
  img.currentSrc = screen.location.origin + '/other.jpg'
  assert.ok((await capture(request(xyq, second.items[1].key), screen)).error)
  assert.equal(mocked.mock.calls.length, 1)
})

test('扩展 ZIP 由真正的帧屿导入器读取，保留原片、版本、文本、参考、上游和可选布局', async () => {
  const pkg = prepare({
    name: '测试画布',
    source: 'xiaoyunque',
    preserve: true,
    rows: [
      { ...shot, x: 1000, y: 50, group: '夜景' },
      { ...shot, code: 'K02', from: 'K01', text: '接着上一镜。' },
      { kind: 'text', title: '场记', text: '开灯', to: 'K01' },
      { ...image(), role: 'reference', to: 'K01,K02' },
      { ...cut('v0'), role: 'original', to: 'K01' },
      { ...cut('v1'), role: 'version', to: 'K01', selected: true },
      { ...shot, include: false, text: '已取消' },
    ],
  })
  const blob = await archive(pkg)
  const source = await openImport([new File([blob], 'preview.frameislet-transfer.zip')])
  try {
    assert.equal(source.source, 'xiaoyunque')
    const { doc, missing } = source.plan()
    assert.deepEqual(missing, [])
    assert.equal(doc.media.length, 3)
    assert.equal(doc.versions.length, 1)
    assert.equal(pkg.manifest.shots[0].selected, 1)
    const output = doc.graph.nodes.find((n) => n.data.owner === doc.graph.nodes[0].id)
    assert.equal(output.data.runId, doc.versions[0].id)
    assert.equal(output.data.assetId, doc.media.find((m) => m.path === pkg.manifest.shots[0].original).id)
    assert.equal(
      doc.versions[0].assetId,
      doc.media.find((m) => m.path === pkg.manifest.shots[0].versions[0]).id,
    )
    assert.equal(doc.graph.nodes.length, 6)
    assert.equal(doc.graph.edges.length, 6)
    assert.equal(doc.graph.nodes[0].data.frame.name, '夜景')
    assert.deepEqual(doc.graph.nodes[0].position, { x: 1000, y: 50 })
    assert.ok(!JSON.stringify(doc).includes('已取消'))
    assert.equal(await (await source.read(pkg.manifest.shots[0].original)).text(), 'v0')
  } finally {
    await source.close()
  }
})

test('缺失素材可显式占位，禁止重复镜号、多个原片、危险路径和超额文件', async () => {
  const pkg = prepare({
    name: '测试画布',
    source: 'libtv',
    rows: [shot, { kind: 'media', title: '../x.png', type: 'image', role: 'reference', to: 'K01' }],
  })
  assert.equal(pkg.missing, 1)
  assert.equal(pkg.manifest.shots[0].refs[0], 'media/0001-image.png')
  assert.throws(() => prepare({ name: 'X', rows: [shot, shot] }), /重复镜号/)
  assert.throws(
    () => prepare({ name: 'X', rows: [shot, { ...image(), to: 'K02', role: 'reference' }] }),
    /找不到关联/,
  )
  assert.throws(
    () =>
      prepare({
        name: 'X',
        rows: [shot, ...['a', 'b'].map((s) => ({ ...cut(s), role: 'original', to: 'K01' }))],
      }),
    /多个原片/,
  )
  assert.throws(
    () =>
      prepare({
        name: 'X',
        rows: [shot, ...['a', 'b'].map((s) => ({ ...cut(s), role: 'version', to: 'K01', selected: true }))],
      }),
    /多个当前版本/,
  )
  assert.throws(() => localMedia({ name: 'script.html', size: 5 }), /请选择/)
  assert.throws(() => localMedia({ name: 'file.mov', size: 16 * 1024 ** 2 }), /超过/)
})
