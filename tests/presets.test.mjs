import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createCatalog, createPresets } from '../server/catalog.mjs'
import { storageReport } from '../server/media.mjs'
import { insertPreset, presetEntry, presetLimit, presetTarget } from '../shared/presets.mjs'

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'frameislet-presets-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('历史角色版本归服务端维护，旧资产升级、恢复和跨窗口冲突都保留历史', (t) => {
  const dir = folder(t)
  const assets = () => [{ id: 'garment1' }, { id: 'garment2' }]
  const older = {
    id: 'character',
    revision: 5,
    name: '主角',
    category: '角色',
    items: [{ id: 'garment1', label: '白衣' }],
  }
  writeFileSync(join(dir, 'catalog.json'), JSON.stringify([older]))
  const catalog = createCatalog(dir, assets)
  const [updated] = catalog.save({
    ...older,
    versionName: ' 雨夜 ',
    items: [{ id: 'garment2', label: '蓑衣' }],
    history: [{ revision: 1, items: [{ id: 'intruder' }] }],
  })
  assert.equal(updated.revision, 6)
  assert.equal(updated.versionName, '雨夜')
  assert.deepEqual(
    updated.history.map((h) => h.revision),
    [5],
  )
  assert.deepEqual(updated.history[0].items, older.items)
  assert.deepEqual(catalog.save(updated), [updated])
  assert.throws(() => catalog.save(older), { status: 409 })
  assert.throws(() => catalog.save({ ...updated, versionName: 'X'.repeat(49) }), /版本名/)
  const [restored] = catalog.save({ ...older, revision: updated.revision })
  assert.equal(restored.revision, 7)
  assert.deepEqual(restored.items, older.items)
  assert.deepEqual(
    restored.history.map((h) => h.revision),
    [6, 5],
  )
  assert.deepEqual(restored.history[0].items, updated.items)
  assert.ok(restored.history.every((v) => !('history' in v || 'id' in v)))
  assert.deepEqual(createCatalog(dir, assets).list(), [restored])
  const fake = {
    media: dir,
    allAssets: assets,
    pathFor: (a) => join(dir, a.id),
    projects: { rows: [] },
    snapshots: { rows: [] },
    queues: { rows: [] },
  }
  const report = storageReport(fake, { list: () => [] }, [restored])
  assert.ok(report.items.find((i) => i.id === 'garment2').refs.some((n) => n.includes('V6')))
  assert.throws(() => catalog.remove(updated), { status: 409 })
  assert.deepEqual(catalog.remove(restored), [])
})

test('本机预设只保存文字字段，限制重名并阻止旧窗口覆盖或删除', (t) => {
  const dir = folder(t)
  const drafts = createPresets(dir)
  const item = { name: 'Tilt', category: '运镜', text: '先近景\n再远景' }
  const [saved] = drafts.save({
    ...item,
    files: [{ id: 'fake' }],
    history: [{}],
    revision: 88,
    token: 'ignore',
  })
  assert.deepEqual(saved, { ...item, id: saved.id, revision: 1 })
  assert.deepEqual(createPresets(dir).list(), [saved])
  assert.deepEqual(createCatalog(dir, () => []).list(), [])
  assert.throws(() => drafts.save({ ...item, name: ' tilt ' }), /同名/)
  for (const bad of [
    { name: ' ' },
    { category: '无效' },
    { text: '' },
    { text: 'X'.repeat(presetLimit + 1) },
    { text: {} },
  ])
    assert.throws(() => presetEntry({ ...item, ...bad }), /预设/)
  const [next] = drafts.save({ ...saved, text: ' 近景 ' })
  assert.deepEqual(next, { ...saved, text: '近景', revision: 2 })
  assert.throws(() => drafts.save(saved), { status: 409 })
  assert.throws(() => drafts.remove(saved), { status: 409 })
  assert.deepEqual(drafts.remove(next), [])
})

test('预设插入区分光标、选区、追加，选区失效后不覆盖编辑', () => {
  const text = '图1 主角向左走'
  const target = presetTarget(text, { selectionStart: 3, selectionEnd: 5 })
  assert.equal(insertPreset(text, '骑士', target), '图1 骑士向左走')
  assert.equal(insertPreset(text, '低机位', target, true), text + '\n低机位')
  assert.equal(insertPreset(text, '慢慢', { ...target, start: 5 }), '图1 主角慢慢向左走')
  assert.equal(insertPreset('', '起始', presetTarget('', null)), '起始')
  assert.throws(() => insertPreset(text + '。', '替换', target), /变化/)
  assert.throws(() => insertPreset(text, '替换', { ...target, end: 999 }), /位置/)
})
