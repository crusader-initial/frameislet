import { t } from './language'
import { BoardContext, FoldedGroup, GroupActions } from './BoardTools'
import { useContext, useEffect, useState } from 'react'
import { ViewportPortal } from '@xyflow/react'
import { Bookmark, Group, Pencil, Plus, Trash2, Ungroup, X } from 'lucide-react'
import { api, type Graph, type Card, type Project, type Info } from './model'
import { Button } from './Nodes'

type Frame = NonNullable<Info['frame']>
export type WorkspaceAction =
  | { type: 'group'; ids: string[]; frame?: Frame }
  | { type: 'save'; ids: string[]; name: string }

export function Frames({
  nodes,
  pick,
  manage,
}: {
  nodes: Card[]
  pick: (ids: string[]) => void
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
  done: (value: string) => Promise<void>
}) {
  const isGroup = action.type === 'group'
  const frame = isGroup ? action.frame : undefined
  const [name, set] = useState(isGroup ? frame?.name || t('新分组', 'New group') : action.name.slice(0, 80))
  const [pending, wait] = useState(false)
  const [error, report] = useState('')
  const title = isGroup
    ? frame
      ? t('管理分组', 'Manage group')
      : t('创建分组', 'Create group')
    : t('保存为模板', 'Save as template')
  async function submit(value: string) {
    if (pending) return
    wait(true)
    try {
      await done(value)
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
                  '已选 ' + action.ids.length + ' 个节点。点击组名即可整组选中。分组不影响场次与引用。',
                  action.ids.length +
                    ' selected. Click the group name to select all its nodes. Scenes and references stay intact.',
                )
              : t(
                  '自动包含上游文本、素材、生成参数与当前成片。模板仅保存在本机，可在任意画布中插入。',
                  'Includes upstream text, media, generation settings and active takes. Local templates work across canvases.',
                )}
          </p>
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
                  : t('创建分组', 'Create group')
                : t('保存模板', 'Save template')}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

export function Library({ place }: { place: (g: Graph) => void }) {
  const [items, set] = useState<Project[]>([])
  const [error, fail] = useState('')
  const [confirm, ask] = useState('')
  const [busy, wait] = useState(false)
  const message = (e: unknown) =>
    fail(e instanceof Error ? e.message : t('读取失败', 'Could not load templates'))
  useEffect(() => {
    void api<Project[]>('templates').then(set).catch(message)
  }, [])
  async function perform(id: string, remove = false) {
    if (busy) return
    wait(true)
    fail('')
    try {
      if (remove) {
        await api('templates/remove', { id })
        set((list) => list.filter((p) => p.id !== id))
        ask('')
      } else place(await api<Graph>('templates/' + id))
    } catch (e) {
      message(e)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <h4>{t('我的模板', 'My templates')}</h4>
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
              <button disabled={busy} className="minor danger" onClick={() => void perform(item.id, true)}>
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
              <Button title={t('删除模板', 'Delete template')} onClick={() => ask(item.id)}>
                <Trash2 />
              </Button>
            </>
          )}
        </div>
      ))}
      {error && <p className="warning">{error}</p>}
    </>
  )
}
