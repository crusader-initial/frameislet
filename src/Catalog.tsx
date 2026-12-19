import { t, shotUnit, statusLabel } from './language'
import { useState, useContext, useRef, useEffect, useMemo } from 'react'
import {
  FolderHeart,
  Upload,
  Trash2,
  X,
  Plus,
  PencilLine,
  ArrowLeft,
  Replace,
  Check,
  Search,
} from 'lucide-react'
import { Button, Studio, Thumb } from './Nodes'
import {
  api,
  upload,
  shortName,
  kindName,
  type Asset,
  type CatalogEntry,
  type Graph,
  type Overlay,
} from './model'
import {
  categories,
  consumers,
  replaceReferences,
  replacementIssues,
  upstreamReferences,
} from '../shared/catalog.mjs'
import './catalog.css'
import CatalogUsage from './CatalogUsage'

const categoryNames: Record<string, string> = {
  角色: 'Characters',
  场景: 'Scenes',
  道具: 'Props',
  风格: 'Style',
  声音: 'Audio',
}
const categoryLabel = (key: string) => t(key, categoryNames[key] || key)
type Props = {
  load: (id: string, notice?: string) => Promise<void>
  panel: Overlay
  close: () => void
  refresh: () => Promise<void>
  sync: (rows: CatalogEntry[]) => void
  use: (row: CatalogEntry, ids: string[], target: string, follow: Map<string, string>) => void
  replace: (g: Graph, msg: string) => void
}
type Draft = Omit<CatalogEntry, 'revision' | 'id'> & Partial<Pick<CatalogEntry, 'revision' | 'id'>>
const norm = (s: string) => s.trim().normalize('NFKC').toLowerCase()
function matches(a: Asset, q: string) {
  return norm(a.name + ' ' + a.title + ' ' + kindName[a.kind]).includes(norm(q))
}
function message(e: unknown) {
  return e instanceof Error ? e.message : t('请重试', 'Please try again.')
}
export default function Catalog({ panel, close, refresh, sync, use: insert, replace, load }: Props) {
  const { graph, catalog, assets, takes, runs } = useContext(Studio)
  const cardId = panel.replaceCardId
  const card = cardId && graph.nodes.find((n) => n.id === cardId)
  const [target, selectTarget] = useState(panel.id || '')
  const [q, search] = useState(panel.query || '')
  const [kind, filter] = useState('')
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const [view, show] = useState<'list' | 'use' | 'edit' | 'swap'>(cardId ? 'swap' : 'list')
  const [latest, choose] = useState<CatalogEntry>()
  const [revision, selectRevision] = useState(0)
  const [usage, trace] = useState('')
  const [restore, askRestore] = useState(false)
  const previous = latest?.history?.find((v) => v.revision === revision)
  const current = latest && previous ? { ...previous, id: latest.id } : latest
  const [draft, setDraft] = useState<Draft>({ category: '角色', name: '', items: [] })
  const [picked, pick] = useState<string[]>([])
  const [follow, setFollow] = useState(new Map<string, string>())
  const [mediaQuery, find] = useState('')
  const [mediaType, selectMedia] = useState('')
  const [old, source] = useState((card && card.data.assetId) || '')
  const [dest, to] = useState(panel.previewId || '')
  const [ids, selectShots] = useState<string[]>(() =>
    cardId ? consumers(graph, old, cardId).map((n) => n.id) : [],
  )
  const [removing, confirm] = useState(false)
  const [limit, more] = useState(40)
  const uploadRef = useRef<HTMLInputElement>(null)
  const mediaById = new Map(assets.map((a) => [a.id, a]))
  const shots = graph.nodes.filter((n) => n.data.kind === 'generate')
  const affected = old ? consumers(graph, old, cardId) : []
  const replacement = mediaById.get(dest)
  const issues = useMemo(
    () =>
      view === 'swap' && replacement
        ? replacementIssues(graph, old, replacement, assets, runs, cardId)
        : new Map<string, string>(),
    [graph, old, replacement, assets, runs, view, cardId],
  )
  const blocked = ids.filter((id) => issues.has(id))
  const finals = ids.filter((id) => takes.get(id)?.current?.finalized).length
  const upstream = target && view === 'use' ? upstreamReferences(graph, target, assets, runs) : []
  const shot = shots.find((s) => s.id === target)
  const scene = shot?.data.scene
  const type = view === 'swap' ? mediaById.get(old)?.kind : mediaType
  const media = assets.filter((a) => a.id !== old && (!type || type === a.kind) && matches(a, mediaQuery))
  const list = catalog.filter(
    (e) =>
      (!kind || kind === e.category) &&
      norm(
        e.name +
          ' ' +
          categoryLabel(e.category) +
          ' ' +
          e.category +
          ' ' +
          [e, ...(e.history || [])]
            .flatMap((v) => [v.name, v.versionName, ...v.items.map((i) => i.label)])
            .join(' '),
      ).includes(norm(q)),
  )
  useEffect(() => {
    if (cardId) return
    let live = true
    api<CatalogEntry[]>('catalog')
      .then((rows) => {
        if (live) {
          sync(rows)
          const chosen = rows.find((r) => r.id === panel.entryId)
          if (chosen) browse(chosen)
        }
      })
      .catch((e) => {
        if (live) report(message(e))
      })
    void refresh().catch(() => {})
    return () => {
      live = false
    }
  }, [])
  function go(page: typeof view) {
    show(page)
    report('')
    confirm(false)
    askRestore(false)
    find('')
    selectMedia('')
    more(40)
  }
  function browse(row: CatalogEntry, group = row) {
    choose(group)
    selectRevision(row.revision)
    pick(row.items.map((i) => i.id))
    setFollow(new Map())
    go('use')
  }
  function start(entry?: CatalogEntry) {
    const selected = graph.nodes.filter(
      (n) => n.selected && n.data.assetId && ['image', 'audio', 'video'].includes(n.data.kind),
    )
    setDraft(
      entry
        ? {
            id: entry.id,
            revision: latest?.revision,
            category: entry.category,
            name: entry.name,
            versionName: entry.versionName,
            items: entry.items,
          }
        : {
            category: kind || '角色',
            name: q,
            items: Array.from(new Set(selected.map((n) => n.data.assetId!))).map((id) => ({ id, label: '' })),
          },
    )
    go('edit')
  }
  function toggle(value: string, list: string[]) {
    return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
  }
  function chooseMedia(a: Asset) {
    if (view === 'swap') {
      report('')
      to(a.id)
      return
    }
    setDraft((d) => ({
      ...d,
      items: d.items.some((i) => i.id === a.id)
        ? d.items.filter((i) => i.id !== a.id)
        : [...d.items, { id: a.id, label: '' }],
    }))
  }
  async function save(remove = false, changes = draft) {
    if (busy) return
    wait(true)
    try {
      const rows = await api<CatalogEntry[]>(remove ? 'catalog/remove' : 'catalog', changes)
      sync(rows)
      if (remove) {
        choose(undefined)
        go('list')
      } else {
        search('')
        filter('')
        browse(rows[0])
      }
    } catch (e) {
      report(message(e))
    } finally {
      wait(false)
    }
  }
  async function add(files: File[]) {
    if (!files.length || busy) return
    wait(true)
    const errors: string[] = []
    try {
      for (const f of files) {
        try {
          const a = await upload(f)
          if (view === 'swap') {
            if (a.kind === type && a.id !== old) to(a.id)
            else errors.push(t('请选择不同的同类型素材', 'Choose a different file of the same type.'))
          } else
            setDraft((d) =>
              d.items.some((i) => i.id === a.id) ? d : { ...d, items: [...d.items, { id: a.id, label: '' }] },
            )
        } catch (e) {
          errors.push(message(e))
        }
      }
      await refresh()
      report(errors.join(' / '))
    } catch (e) {
      report(message(e))
    } finally {
      wait(false)
    }
  }
  function swap(id: string) {
    source(id)
    to('')
    const uses = consumers(graph, id)
    selectShots(uses.some((s) => s.id === target) ? [target] : [])
    go('swap')
  }
  function commit() {
    try {
      if (view === 'edit') {
        void save()
        return
      }
      if (view === 'use' && current) {
        insert(current, picked, target, follow)
        return
      }
      const asset = mediaById.get(dest)
      if (view === 'swap' && asset) {
        const changed = replaceReferences(graph, old, asset, ids, { assets, runs, sourceId: cardId })
        replace(
          changed,
          t(
            '已更换 ' + ids.length + ' 镜的参考，未改成片或项目资产',
            'Updated references in ' +
              ids.length +
              ' ' +
              shotUnit(ids.length) +
              '. Clips and groups are unchanged.',
          ),
        )
        close()
      }
    } catch (e) {
      report(message(e))
    }
  }
  function back() {
    if (busy) return
    if (view === 'list' || cardId) close()
    else if (view === 'use' || !current || (view === 'edit' && !draft.id)) go('list')
    else go('use')
  }
  if (usage && latest)
    return (
      <CatalogUsage entry={latest} source={usage} revision={revision} load={load} back={() => trace('')} />
    )
  const picker = (
    <div className="catalog-picker">
      <div className="cat-tools">
        <input
          type="search"
          placeholder={t('搜索本机素材', 'Search local files')}
          value={mediaQuery}
          onChange={(e) => find(e.target.value)}
        />
        {view === 'edit' && (
          <select
            aria-label={t('素材类型', 'Media type')}
            value={mediaType}
            onChange={(e) => selectMedia(e.target.value)}
          >
            <option value="">{t('全部类型', 'All types')}</option>
            <option value="image">{t('图片', 'Images')}</option>
            <option value="audio">{t('声音', 'Audio')}</option>
            <option value="video">{t('视频', 'Video')}</option>
          </select>
        )}
        <button className="minor" disabled={busy} onClick={() => uploadRef.current?.click()}>
          <Upload />
          {t('上传', 'Upload')}
        </button>
        <input
          hidden
          ref={uploadRef}
          type="file"
          multiple={view === 'edit'}
          accept=".png,.jpg,.jpeg,.webp,.mov,.mp4,.wav,.mp3"
          onChange={(e) => {
            void add(Array.from(e.target.files || []))
            e.target.value = ''
          }}
        />
      </div>
      <div className="catalog-files">
        {media.slice(0, limit).map((a) => (
          <button
            key={a.id}
            aria-pressed={view === 'swap' ? dest === a.id : draft.items.some((i) => i.id === a.id)}
            title={a.name}
            onClick={() => chooseMedia(a)}
          >
            <div>
              <Thumb asset={a} />
              <Check />
            </div>
            <span>{shortName(a)}</span>
          </button>
        ))}
        {!media.length && <small>{t('没有匹配的素材', 'No matching files')}</small>}
        {media.length > limit && (
          <button onClick={() => more(limit + 40)}>{t('显示更多', 'Show more')}</button>
        )}
      </div>
    </div>
  )
  const label =
    view === 'list'
      ? t('项目资产', 'Asset groups')
      : view === 'edit'
        ? draft.id
          ? t('编辑资产', 'Edit group')
          : t('新建资产', 'New group')
        : view === 'swap'
          ? t('更换镜头参考', 'Replace references')
          : current?.name
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (view === 'list' && e.target === e.currentTarget) close()
      }}
    >
      <section
        className="dialog catalog"
        role="dialog"
        aria-modal="true"
        aria-label={t('项目资产', 'Asset groups')}
      >
        <header>
          <div className="row">
            {view !== 'list' && !cardId ? (
              <Button title={t('上一级', 'Back')} onClick={back}>
                <ArrowLeft />
              </Button>
            ) : (
              <FolderHeart />
            )}
            <strong>{label}</strong>
          </div>
          <Button title={t('关闭', 'Close')} onClick={close} disabled={busy}>
            <X />
          </Button>
        </header>
        <div key={view} className="cat-body">
          {view === 'list' && (
            <>
              <div className="cat-tools">
                <Search />
                <input
                  type="search"
                  value={q}
                  aria-label={t('搜索项目资产', 'Search asset groups')}
                  placeholder={t('查找角色、地点或用途', 'Search by name, category or label')}
                  onChange={(e) => search(e.target.value)}
                />
                <button className="primary" onClick={() => start()}>
                  <Plus />
                  {t('新建资产', 'New group')}
                </button>
              </div>
              <nav>
                {['', ...categories].map((k) => (
                  <button key={k} aria-pressed={k === kind} onClick={() => filter(k)}>
                    {categoryLabel(k) || t('全部', 'All')}
                  </button>
                ))}
              </nav>
              {!list.length ? (
                <div className="cat-empty">
                  <FolderHeart />
                  <h3>
                    {catalog.length
                      ? t('没有符合条件的资产', 'No matches')
                      : t('把同一角色的形象和声音放在一起', 'Keep a character’s look and voice together')}
                  </h3>
                  <p>
                    {catalog.length
                      ? t('试试其他分类或名称。', 'Try another name or category.')
                      : t(
                          '新建一组，标明正面、服装或声线。在任意画布的提示词中输入 @ 就能引用。',
                          'Group references and label each one. Type @ in a prompt to use them on any board.',
                        )}
                  </p>
                </div>
              ) : (
                <div className="cat-groups">
                  {list.map((row) => (
                    <button key={row.id} onClick={() => browse(row)}>
                      <div className="cat-covers">
                        {row.items.slice(0, 3).map((i) => (
                          <div key={i.id}>
                            <Thumb asset={mediaById.get(i.id)} />
                          </div>
                        ))}
                      </div>
                      <strong>{row.name}</strong>
                      <small>
                        {categoryLabel(row.category)} · {row.items.length}{' '}
                        {t('份素材', row.items.length === 1 ? 'file' : 'files')}
                        {' · V' + row.revision}
                        {row.versionName && ' ' + row.versionName}
                      </small>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          {view === 'edit' && (
            <>
              <div className="cat-tools">
                <select
                  aria-label={t('分类', 'Category')}
                  value={draft.category}
                  onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                >
                  {categories.map((k) => (
                    <option key={k} value={k}>
                      {categoryLabel(k)}
                    </option>
                  ))}
                </select>
                <input
                  aria-label={t('资产名称', 'Group name')}
                  placeholder={t('资产名称，如主角成年期', 'Group name, e.g. Adult hero')}
                  maxLength={48}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </div>
              <div className="cat-tools cat-version">
                <small>{t('版本名', 'Version name')}</small>
                <input
                  aria-label={t('版本名', 'Version name')}
                  placeholder={t('可选，如夜戏服装、少年时期', 'Optional, e.g. Evening outfit')}
                  maxLength={48}
                  value={draft.versionName || ''}
                  onChange={(e) => setDraft({ ...draft, versionName: e.target.value })}
                />
              </div>
              <p>
                {draft.id
                  ? t(
                      '基于 V' + revision + ' 编辑。保存改动会新增版本并设为默认，已有镜头保持不变。',
                      'Editing V' +
                        revision +
                        '. Changes create a new default version. Existing shots stay intact.',
                    )
                  : t('勾选下方素材，为每份参考标注用途。', 'Choose files below and label their roles.')}
              </p>
              {draft.items.map((item) => (
                <div className="cat-item" key={item.id}>
                  <div>
                    <Thumb asset={mediaById.get(item.id)} />
                  </div>
                  <label>
                    {mediaById.get(item.id)?.title}
                    <input
                      value={item.label}
                      maxLength={40}
                      placeholder={t('用途，如正面、日常声线', 'Role, e.g. front view or voice')}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          items: draft.items.map((i) => (i === item ? { ...i, label: e.target.value } : i)),
                        })
                      }
                    />
                  </label>
                  <Button
                    title={t('移除此项', 'Remove item')}
                    onClick={() => setDraft({ ...draft, items: draft.items.filter((i) => i !== item) })}
                  >
                    <X />
                  </Button>
                </div>
              ))}
              {picker}
              {draft.id && !previous && (
                <button className="cat-remove" onClick={() => (removing ? void save(true) : confirm(true))}>
                  <Trash2 />
                  {removing
                    ? t(
                        '确认移除此组和全部版本，保留源文件和已连接的镜头',
                        'Remove this group and all versions. Files and linked shots will be kept.',
                      )
                    : t('移除此组', 'Remove group')}
                </button>
              )}
            </>
          )}
          {view === 'use' && current && latest && (
            <>
              <div className="cat-tools">
                <small>
                  {categoryLabel(current.category)} · {t('已选', 'Selected')} {picked.length} /{' '}
                  {current.items.length} {t('份', '')}
                </small>
                <span className="spacer" />
                <button className="minor" onClick={() => start(current)}>
                  <PencilLine />
                  {t('编辑资产', 'Edit group')}
                </button>
              </div>
              <div className="cat-tools cat-version">
                <small>{t('资产版本', 'Version')}</small>
                <select
                  aria-label={t('资产版本', 'Asset version')}
                  value={revision}
                  disabled={busy}
                  onChange={(e) => {
                    const old = latest.history?.find((v) => v.revision === Number(e.target.value))
                    browse(old ? { ...old, id: latest.id } : latest, latest)
                  }}
                >
                  {[latest, ...(latest.history || [])].map((v) => (
                    <option key={v.revision} value={v.revision}>
                      V{v.revision} · {v.versionName || v.name}
                      {v.revision === latest.revision ? t('（默认）', ' (default)') : ''}
                    </option>
                  ))}
                </select>
                {previous && (
                  <button className="minor" disabled={busy} onClick={() => askRestore(!restore)}>
                    {restore ? t('取消', 'Cancel') : t('设为默认', 'Set default')}
                  </button>
                )}
              </div>
              {previous && restore && (
                <div className="cat-restore">
                  <p>
                    {t(
                      '把 V' +
                        revision +
                        ' 的名称、分类和素材另存为新版。保留所有历史版本，已有镜头保持不变。',
                      'Save the name, category and files from V' +
                        revision +
                        ' as a new version. All previous versions and existing shots are kept.',
                    )}
                  </p>
                  <button
                    className="minor"
                    disabled={busy}
                    onClick={() => void save(false, { ...current, revision: latest.revision })}
                  >
                    {t('确认另存为新版', 'Save as new version')}
                  </button>
                </div>
              )}
              <p>
                {t(
                  '默认固定文件，沿用已有固定引用的编号。上游生成的图片或视频也可以选择跟随，换版时会同步更新。',
                  'Fixed files reuse existing reference numbers. Choose Follow to track version changes on an upstream image or video.',
                )}
              </p>
              {current.items.map((i) => {
                const a = mediaById.get(i.id)
                const count = consumers(graph, i.id).length
                const links = upstream.filter((r) => r.asset?.id === i.id)
                const bound = follow.get(i.id)
                return (
                  <div className="cat-item" key={i.id}>
                    <input
                      type="checkbox"
                      aria-label={t('引用 ', 'Reference ') + (i.label || a?.title)}
                      checked={picked.includes(i.id)}
                      onChange={() => pick(toggle(i.id, picked))}
                    />
                    <div>
                      <Thumb asset={a} />
                    </div>
                    <label>
                      {i.label || a?.title}
                      <small>{a ? kindName[a.kind] + ' · ' + a.name : t('素材不可用', 'Unavailable')}</small>
                      {(links.length > 0 || bound) && (
                        <select
                          className="cat-source"
                          aria-label={t('引用方式 · ', 'Source · ') + (i.label || a?.title)}
                          value={bound || ''}
                          disabled={!picked.includes(i.id)}
                          onChange={(e) => {
                            report('')
                            const next = new Map(follow)
                            if (e.target.value) next.set(i.id, e.target.value)
                            else next.delete(i.id)
                            setFollow(next)
                          }}
                        >
                          <option value="">{t('固定此文件', 'Keep this file')}</option>
                          {bound && !links.some((r) => r.source === bound) && (
                            <option disabled value={bound}>
                              {t('上游已变化，请重选', 'Source changed. Choose again.')}
                            </option>
                          )}
                          {links.map((r) => (
                            <option key={r.source} value={r.source}>
                              {t('跟随上游 · ', 'Follow · ') + r.label + ' ' + r.title}
                            </option>
                          ))}
                        </select>
                      )}
                    </label>
                    <button
                      className="minor cat-cross"
                      disabled={busy || !a}
                      onClick={() => trace(i.id)}
                      title={t('查看跨集引用与替换', 'Review references across projects')}
                    >
                      {t('跨集引用', 'Across projects')}
                    </button>
                    {count > 0 && (
                      <button
                        className="minor"
                        onClick={() => swap(i.id)}
                        title={t('查看影响范围并替换', 'Review affected shots and replace')}
                      >
                        <Replace />
                        {t('更换', 'Replace')} · {count} {shotUnit(count)}
                      </button>
                    )}
                  </div>
                )
              })}
              {!panel.id && (
                <select
                  aria-label={t('目标镜头', 'Target shot')}
                  value={target}
                  onChange={(e) => {
                    selectTarget(e.target.value)
                    setFollow(new Map())
                  }}
                >
                  <option value="">{t('只添加到画布', 'Add to board only')}</option>
                  {shots.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.data.title}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}
          {view === 'swap' && (
            <>
              <p>
                {cardId
                  ? t(
                      '只检查这张卡片连接的镜头，其他同文件卡片保持不变。可撤销，成片保留。',
                      'Only this card’s connections can change. Other cards using the file and rendered clips stay intact. You can undo this.',
                    )
                  : t(
                      '按源文件查找本画布内的直接引用。只改勾选的镜头，保留提示词编号、成片与其他画布，操作可撤销。',
                      'Only selected shots on this board will change. Numbers, clips and other boards stay intact. You can undo this.',
                    )}
              </p>
              {graph.nodes.some(
                (n) => n.data.paint && n.data.assetId === old && (!cardId || n.id === cardId),
              ) && (
                <p>
                  {t(
                    '生成图片的版本会保留在原卡，选中的镜头将改连新的固定图片卡。',
                    'Generated images and their versions stay on the original card. Selected shots will use a new fixed image card.',
                  )}
                </p>
              )}
              <div className="cat-tools">
                <b>
                  {(card && card.data.title) || mediaById.get(old)?.title} →{' '}
                  {mediaById.get(dest)?.title || t('选择新参考', 'Choose replacement')}
                </b>
              </div>
              <nav>
                {shot && affected.some((n) => n.id === target) && (
                  <button onClick={() => selectShots([target])}>{t('仅此镜', 'Only this shot')}</button>
                )}
                {scene && (
                  <button
                    onClick={() =>
                      selectShots(affected.filter((n) => n.data.scene?.id === scene.id).map((n) => n.id))
                    }
                  >
                    {t('当前场次', 'This scene')}
                  </button>
                )}
                <button onClick={() => selectShots(affected.map((n) => n.id))}>
                  {t('全部', 'All')} {affected.length} {shotUnit(affected.length)}
                </button>
                <button onClick={() => selectShots([])}>{t('清空', 'Clear')}</button>
              </nav>
              <div className="cat-impact" role="status">
                <span>
                  {t(
                    '已选 ' + ids.length + ' / ' + affected.length + ' 镜 · 含 ' + finals + ' 镜定稿',
                    ids.length + ' / ' + affected.length + ' selected · ' + finals + ' final',
                  )}
                </span>
                {!!blocked.length && (
                  <button className="minor" onClick={() => selectShots(ids.filter((id) => !issues.has(id)))}>
                    {t('排除 ' + blocked.length + ' 镜问题项', 'Exclude ' + blocked.length + ' invalid')}
                  </button>
                )}
              </div>
              <div className="cat-affected">
                {affected.map((n) => (
                  <label key={n.id} data-error={issues.has(n.id)}>
                    <input
                      type="checkbox"
                      checked={ids.includes(n.id)}
                      onChange={() => selectShots(toggle(n.id, ids))}
                    />
                    <span>
                      {n.data.title}
                      {issues.has(n.id) && <small>{statusLabel(issues.get(n.id))}</small>}
                    </span>
                    {takes.get(n.id)?.current?.finalized && <small>{t('定稿', 'Final')}</small>}
                  </label>
                ))}
              </div>
              {picker}
            </>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        <footer>
          <small>
            {busy
              ? t('处理中…', 'Working…')
              : view === 'list'
                ? t('本机所有画布共用 · 按 @ 引用', 'Shared across local boards · Type @ to use')
                : view === 'use'
                  ? shot?.data.title || t('添加独立素材卡', 'Add standalone cards')
                  : view === 'swap'
                    ? blocked.length
                      ? t('请先排除问题镜头或更换文件', 'Exclude invalid shots or change file')
                      : !dest
                        ? t('请选择新参考', 'Choose a replacement')
                        : t('只替换画布中的引用', 'Change references on this board only')
                    : t('已选 ' + draft.items.length + ' / 24 份', draft.items.length + ' / 24 selected')}
          </small>
          {view !== 'list' && (
            <button
              className="primary"
              onClick={commit}
              disabled={
                busy ||
                (view === 'use' && !picked.length) ||
                (view === 'swap' && (!replacement || !ids.length || blocked.length > 0)) ||
                (view === 'edit' && (!draft.name.trim() || !draft.items.length))
              }
            >
              {view === 'edit'
                ? draft.id
                  ? t('保存为新版', 'Save new version')
                  : t('保存资产', 'Save group')
                : view === 'use'
                  ? target
                    ? t('引用到此镜', 'Use in shot')
                    : t('添加到画布', 'Add to board')
                  : t(
                      '确认替换 ' + ids.length + ' 镜',
                      'Replace in ' + ids.length + ' ' + shotUnit(ids.length),
                    )}
            </button>
          )}
        </footer>
      </section>
    </div>
  )
}
