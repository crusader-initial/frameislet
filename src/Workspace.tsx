import { t } from './language'
import { BoardContext, FoldedGroup, GroupActions } from './BoardTools'
import { useContext, useEffect, useState, useRef } from 'react'
import { ViewportPortal } from '@xyflow/react'
import {
  Maximize2,
  Bookmark,
  Download,
  Group,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
  Ungroup,
  Upload,
  X,
} from 'lucide-react'
import { api, downloadBundle, uploadBundle, type Graph, type Card, type Project, type Info } from './model'
import { Button, Studio } from './Nodes'
import type { templatePackage, templateSummary } from '../shared/templatePackage.mjs'

type Frame = NonNullable<Info['frame']>
export type WorkspaceAction =
  | { type: 'group'; ids: string[]; frame?: Frame; enter?: boolean; more?: Card[] }
  | { type: 'outside'; ids: string[]; outside: Card[]; room: boolean }
  | { type: 'save'; ids: string[]; name: string }

export function Frames({
  nodes,
  pick,
  manage,
  enter,
}: {
  nodes: Card[]
  pick: (ids: string[]) => void
  enter: (id: string) => void
  manage: (ids: string[], frame: Frame) => void
}) {
  const { folded } = useContext(BoardContext)
  const frames = new Map<string, Card[]>()
  for (const n of nodes)
    if (n.data.frame && !(n.data.scene && folded.has('scene:' + n.data.scene.id))) {
      const id = n.data.frame.id
      if (!frames.has(id)) frames.set(id, [])
      frames.get(id)!.push(n)
    }
  if (!frames.size) return null
  return (
    <ViewportPortal>
      {[...frames.values()].map((members) => {
        const ids = members.map((n) => n.id)
        const frame = members[0].data.frame!
        const left = Math.min(...members.map((n) => n.position.x)) - 18
        const top = Math.min(...members.map((n) => n.position.y)) - 24
        const width = Math.max(...members.map((n) => n.position.x + (n.measured?.width ?? 320))) + 18 - left
        const group = 'frame:' + frame.id
        if (folded.has(group))
          return (
            <FoldedGroup
              key={group}
              group={group}
              name={frame.name}
              members={members}
              x={left}
              y={top}
              width={width}
            />
          )
        const height = Math.max(...members.map((n) => n.position.y + (n.measured?.height ?? 260))) + 18 - top
        return (
          <section
            className={'group-frame ' + (members.every((n) => n.selected) ? 'chosen' : '')}
            key={frame.id}
            style={{ left, top, width, height }}
          >
            <div className="group-heading nodrag nopan">
              <button
                title={t(
                  '选中整组，拖动任一已选节点移动',
                  'Select the group and drag any selected node to move it',
                )}
                onClick={() => pick(ids)}
              >
                <Group />
                <strong>{frame.name}</strong>
                <small>{members.length}</small>
              </button>
              <Button title={t('进入子画布', 'Enter subcanvas')} onClick={() => enter(frame.id)}>
                <Maximize2 />
              </Button>
              <GroupActions group={group} ids={ids} />
              <Button
                title={t('管理分组', 'Manage group')}
                onClick={() =>
                  manage(
                    nodes.filter((n) => n.data.frame?.id === frame.id).map((n) => n.id),
                    frame,
                  )
                }
              >
                <Pencil />
              </Button>
            </div>
          </section>
        )
      })}
    </ViewportPortal>
  )
}

export function WorkspaceDialog({
  action,
  close,
  done,
}: {
  action: WorkspaceAction
  close: () => void
  done: (value: string, more?: boolean) => Promise<void>
}) {
  const isGroup = action.type === 'group'
  const extra = isGroup ? action.more || [] : []
  const [include, choose] = useState(() => extra.length > 0 && !extra.some((n) => n.data.frame))
  const frame = isGroup ? action.frame : undefined
  const [name, set] = useState(
    isGroup
      ? frame?.name || t('新分组', 'New group')
      : action.type === 'save'
        ? action.name.slice(0, 80)
        : '',
  )
  const [pending, wait] = useState(false)
  const [error, report] = useState('')
  if (action.type === 'outside')
    return (
      <div
        className="shade"
        onMouseDown={(e) => {
          if (e.currentTarget === e.target) close()
        }}
      >
        <section
          className="dialog workspace-dialog"
          role="alertdialog"
          aria-label={t('还有关联卡片', 'Linked cards')}
        >
          <header>
            <strong>
              {action.room
                ? t('成对卡片分处不同画布区域', 'Linked cards outside this group')
                : t('部分关联卡片已折叠', 'Some linked cards are collapsed')}
            </strong>
            <Button title={t('关闭', 'Close')} onClick={close}>
              <X />
            </Button>
          </header>
          <div className="panel-body">
            <p>
              {t(
                '生成卡和成片卡会一起移除。以下卡片当前不可见，尚未删除任何内容。',
                'A generator and its output are removed together. These cards are hidden. Nothing has been deleted.',
              )}
            </p>
            <ul className="pair-list">
              {action.outside.map((n) => (
                <li key={n.id}>
                  {n.data.title} · {n.data.frame?.name || t('主画布', 'Canvas')}
                </li>
              ))}
            </ul>
            <div className="modal-actions">
              <button className="minor" onClick={close} autoFocus>
                {t('取消', 'Cancel')}
              </button>
              <button
                className="primary"
                onClick={() => {
                  void done('')
                  close()
                }}
              >
                {t('定位并选中', 'Reveal and select')} · {action.ids.length}
              </button>
            </div>
          </div>
        </section>
      </div>
    )
  const title = isGroup
    ? action.enter
      ? t('创建子画布', 'Create subcanvas')
      : frame
        ? t('管理分组', 'Manage group')
        : t('创建分组', 'Create group')
    : t('保存为模板', 'Save as template')
  async function submit(value: string) {
    if (pending) return
    wait(true)
    try {
      await done(value, include)
      close()
    } catch (e) {
      report(e instanceof Error ? e.message : t('操作未完成', 'Could not complete the action'))
      wait(false)
    }
  }
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (!pending && e.currentTarget === e.target) close()
      }}
    >
      <section className="dialog workspace-dialog" role="dialog" aria-label={title}>
        <header>
          <strong>{title}</strong>
          <Button title={t('关闭', 'Close')} disabled={pending} onClick={close}>
            <X />
          </Button>
        </header>
        <form
          className="panel-body"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim()) void submit(name.trim())
          }}
        >
          <label>
            {isGroup ? t('分组名称', 'Group name') : t('模板名称', 'Template name')}
            <input
              maxLength={80}
              value={name}
              autoFocus
              onFocus={(e) => e.target.select()}
              onChange={(e) => set(e.target.value)}
            />
          </label>
          <p>
            {isGroup
              ? t(
                  '已选 ' + action.ids.length + ' 个节点。可以从组名旁进入子画布单独编辑。跨组引用仍然生效。',
                  action.ids.length +
                    ' selected. Open a subcanvas from the group header. References still work across groups.',
                )
              : t(
                  '自动包含上游文本、素材、生成参数与当前成片。保存后可从模板库插入任意画布或导出分享。',
                  'Includes upstream text, media, generation settings and active takes. Insert from the library or export a template to share.',
                )}
          </p>
          {!!extra.length && (
            <div className="pair-hint">
              <label>
                <input type="checkbox" checked={include} onChange={(e) => choose(e.target.checked)} />
                {t('一并纳入关联卡片', 'Include paired cards')} · {extra.length}
              </label>
              <ul className="pair-list">
                {extra.map((n) => (
                  <li key={n.id}>
                    {n.data.title}
                    {n.data.frame ? ' · ' + n.data.frame.name : ''}
                  </li>
                ))}
              </ul>
              <small>
                {include
                  ? t('勾选的卡片将移入新组。', 'The listed cards will move into this group.')
                  : t('这些卡片保留在组外，引用不变。', 'These stay outside. References are preserved.')}
              </small>
            </div>
          )}
          {error && <p className="warning">{error}</p>}
          <div className="modal-actions">
            {frame && (
              <button type="button" className="minor" disabled={pending} onClick={() => void submit('')}>
                <Ungroup />
                {t('取消分组', 'Ungroup')}
              </button>
            )}
            <button type="button" className="minor" disabled={pending} onClick={close}>
              {t('取消', 'Cancel')}
            </button>
            <button className="primary" disabled={!name.trim() || pending}>
              {isGroup
                ? frame
                  ? t('保存名称', 'Save name')
                  : action.enter
                    ? t('创建并进入', 'Create and enter')
                    : t('创建分组', 'Create group')
                : t('保存模板', 'Save template')}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

type Transfer = { summary: ReturnType<typeof templateSummary> } & (
  | { type: 'import'; file: File }
  | { type: 'export'; doc: ReturnType<typeof templatePackage>['doc'] }
)
const templateSize = (bytes: number) =>
  bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(1) + ' MiB' : Math.ceil(bytes / 1024) + ' KiB'

export function Library({ place, refresh }: { place: (g: Graph) => void; refresh: () => Promise<void> }) {
  const { assets } = useContext(Studio)
  const input = useRef<HTMLInputElement>(null)
  const header = useRef<HTMLDivElement>(null)
  const [transfer, preview] = useState<Transfer>()
  const [name, rename] = useState('')
  const [status, report] = useState('')
  const [items, set] = useState<Project[]>([])
  const [error, fail] = useState('')
  const [confirm, ask] = useState('')
  const [busy, wait] = useState(false)
  const message = (e: unknown) =>
    fail(e instanceof Error ? e.message : t('读取失败', 'Could not load templates'))
  useEffect(() => {
    void api<Project[]>('templates').then(set).catch(message)
  }, [])
  async function run(action: () => Promise<void>) {
    if (busy) return
    wait(true)
    fail('')
    report('')
    try {
      await action()
    } catch (e) {
      report('')
      message(e)
    } finally {
      wait(false)
    }
  }
  const perform = (id: string, remove = false) =>
    run(async () => {
      if (remove) {
        await api('templates/remove', { id })
        set((list) => list.filter((p) => p.id !== id))
        ask('')
      } else place(await api<Graph>('templates/' + id))
    })
  function inspect(source: string | File) {
    ask('')
    header.current?.scrollIntoView({ block: 'nearest' })
    void run(async () => {
      report(t('正在核对模板…', 'Checking template…'))
      if (typeof source === 'string') {
        const { templatePackage } = await import('../shared/templatePackage.mjs')
        const graph = await api<Graph>('templates/' + source)
        preview({ type: 'export', ...templatePackage(graph, assets) })
      } else {
        const { inspectTemplate } = await import('../shared/package.mjs')
        const summary = await inspectTemplate(source)
        const base = summary.name
        let title = base
        for (let i = 2; items.some((p) => p.name === title); i++) title = base.slice(0, 70) + ' · ' + i
        rename(title)
        preview({ type: 'import', file: source, summary })
      }
      report('')
    })
  }
  function confirmTransfer() {
    if (!transfer) return
    void run(async () => {
      const progress = (i: number, n: number) =>
        report(t('正在处理素材 ', 'Processing media ') + i + ' / ' + n)
      report(t('正在处理模板…', 'Processing template…'))
      if (transfer.type === 'export') {
        const file = transfer.summary.name.replace(/[/\\:*?"<>|]/g, '_') + '.frameislet-template.zip'
        await downloadBundle(transfer.doc, assets, file, progress)
        report(t('已开始下载 ', 'Downloading ') + file)
      } else {
        const { doc, repaired } = await uploadBundle(transfer.file, assets, progress, true)
        const saved = await api<Project>('templates', { ...doc.graph, name: name.trim() })
        set((list) => [saved, ...list.filter((p) => p.id !== saved.id)])
        preview(undefined)
        await refresh().catch(() =>
          fail(t('模板已保存。请刷新画布后再插入。', 'Saved. Reload the canvas before inserting.')),
        )
        report(
          t(
            '已导入「' + saved.name + '」，可插入当前画布。',
            'Imported ' + saved.name + '. Ready to insert.',
          ) + (repaired ? t(' 同时修复 ' + repaired + ' 份素材。', ' Repaired ' + repaired + ' files.') : ''),
        )
      }
      preview(undefined)
    })
  }
  return (
    <>
      <div className="template-toolbar" ref={header}>
        <h4>{t('我的模板', 'My templates')}</h4>
        <input
          ref={input}
          hidden
          type="file"
          accept=".zip,application/zip"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) inspect(file)
          }}
        />
        {!transfer && (
          <button className="minor" disabled={busy} onClick={() => input.current?.click()}>
            <Upload />
            {t('导入模板', 'Import template')}
          </button>
        )}
      </div>
      {transfer && (
        <section className="template-transfer">
          <strong>
            {transfer.type === 'export'
              ? t('导出模板 · ', 'Export template · ')
              : t('导入模板 · ', 'Import template · ')}
            {transfer.type === 'export' ? transfer.summary.name : transfer.file.name}
          </strong>
          <div>
            {t(
              transfer.summary.count +
                ' 个节点 · ' +
                transfer.summary.shots +
                ' 个镜头 · ' +
                transfer.summary.media +
                ' 份素材',
              transfer.summary.count +
                ' nodes · ' +
                transfer.summary.shots +
                ' shots · ' +
                transfer.summary.media +
                ' assets',
            )}{' '}
            · {templateSize(transfer.summary.size)}
          </div>
          {transfer.type === 'import' ? (
            <>
              <label>
                {t('模板名称', 'Template name')}
                <input value={name} maxLength={80} disabled={busy} onChange={(e) => rename(e.target.value)} />
              </label>
              <p>
                {t(
                  '将另存为本机模板。不会替换同名模板、修改当前画布或提交生成任务。',
                  'Save a new local template. Existing templates and the current canvas stay unchanged. No renders will start.',
                )}
              </p>
            </>
          ) : (
            <p>
              {t(
                '包含文本、提示词、参考素材、当前选中的图片与成片、裁切和字幕。不会附带其他版本、取帧源视频或连接配置。分享前请检查内容。',
                'Includes text, prompts, references, selected images and clips, trims and captions. Excludes other takes, frame source clips and connection settings. Review before sharing.',
              )}
            </p>
          )}
          <div className="row">
            <button
              className="minor"
              disabled={busy}
              onClick={() => {
                preview(undefined)
                fail('')
                report('')
              }}
            >
              {t('取消', 'Cancel')}
            </button>
            <button
              className="primary"
              disabled={busy || (transfer.type === 'import' && !name.trim())}
              onClick={confirmTransfer}
            >
              {busy ? (
                <LoaderCircle className="spin" />
              ) : transfer.type === 'import' ? (
                <Upload />
              ) : (
                <Download />
              )}
              {transfer.type === 'import' ? t('确认导入', 'Import') : t('下载模板包', 'Download template')}
            </button>
          </div>
        </section>
      )}
      {status && (
        <p className="template-status" role="status">
          {status}
        </p>
      )}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      {!transfer && (
        <>
          {!items.length && !error && (
            <p>
              {t(
                '右键节点或框选多个节点，选择「保存为模板」。下次可以把同一组镜头和素材插入当前画布。',
                'Right-click a node or select several nodes and choose Save as template to reuse shots and media.',
              )}
            </p>
          )}
          {items.map((item) => (
            <div className="local-template" key={item.id}>
              <Bookmark />
              <strong>{item.name}</strong>
              {confirm === item.id ? (
                <>
                  <button className="minor" onClick={() => ask('')}>
                    {t('取消', 'Cancel')}
                  </button>
                  <button
                    disabled={busy}
                    className="minor danger"
                    onClick={() => void perform(item.id, true)}
                  >
                    {t('确认删除', 'Delete')}
                  </button>
                </>
              ) : (
                <>
                  <small>
                    {item.count} {t('个节点', item.count === 1 ? 'node' : 'nodes')}
                  </small>
                  <button className="minor" disabled={busy} onClick={() => void perform(item.id)}>
                    <Plus />
                    {t('插入画布', 'Insert')}
                  </button>
                  <Button
                    title={t('导出模板', 'Export template')}
                    disabled={busy || !item.count}
                    onClick={() => inspect(item.id)}
                  >
                    <Download />
                  </Button>
                  <Button
                    title={t('删除模板', 'Delete template')}
                    disabled={busy}
                    onClick={() => ask(item.id)}
                  >
                    <Trash2 />
                  </Button>
                </>
              )}
            </div>
          ))}
        </>
      )}
    </>
  )
}
