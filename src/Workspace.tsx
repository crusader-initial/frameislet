import { useEffect, useState } from 'react'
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
  const frames = new Map<string, Card[]>()
  for (const n of nodes)
    if (n.data.frame) {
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
        const height = Math.max(...members.map((n) => n.position.y + (n.measured?.height ?? 260))) + 18 - top
        return (
          <section
            className={'group-frame ' + (members.every((n) => n.selected) ? 'chosen' : '')}
            key={frame.id}
            style={{ left, top, width, height }}
          >
            <div className="group-heading nodrag nopan">
              <button title="选中整组，拖动任一已选节点移动" onClick={() => pick(ids)}>
                <Group />
                <strong>{frame.name}</strong>
                <small>{members.length}</small>
              </button>
              <Button title="管理分组" onClick={() => manage(ids, frame)}>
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
  const [name, set] = useState(isGroup ? frame?.name || '新分组' : action.name.slice(0, 80))
  const [pending, wait] = useState(false)
  const [error, report] = useState('')
  const title = isGroup ? (frame ? '管理分组' : '创建分组') : '保存为模板'
  async function submit(value: string) {
    if (pending) return
    wait(true)
    try {
      await done(value)
      close()
    } catch (e) {
      report(e instanceof Error ? e.message : '操作未完成')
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
          <Button title="关闭" disabled={pending} onClick={close}>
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
            {isGroup ? '分组名称' : '模板名称'}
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
              ? '已选 ' + action.ids.length + ' 个节点。点击组名即可整组选中。分组不影响场次与引用。'
              : '自动包含上游文本、素材、生成参数与当前成片。模板仅保存在本机，可在任意画布中插入。'}
          </p>
          {error && <p className="warning">{error}</p>}
          <div className="modal-actions">
            {frame && (
              <button type="button" className="minor" disabled={pending} onClick={() => void submit('')}>
                <Ungroup />
                取消分组
              </button>
            )}
            <button type="button" className="minor" disabled={pending} onClick={close}>
              取消
            </button>
            <button className="primary" disabled={!name.trim() || pending}>
              {isGroup ? (frame ? '保存名称' : '创建分组') : '保存模板'}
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
  const message = (e: unknown) => fail(e instanceof Error ? e.message : '读取失败')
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
      <h4>我的模板</h4>
      {!items.length && !error && (
        <p>右键节点或框选多个节点，选择「保存为模板」。下次可以把同一组镜头和素材插入当前画布。</p>
      )}
      {items.map((item) => (
        <div className="local-template" key={item.id}>
          <Bookmark />
          <strong>{item.name}</strong>
          {confirm === item.id ? (
            <>
              <button className="minor" onClick={() => ask('')}>
                取消
              </button>
              <button disabled={busy} className="minor danger" onClick={() => void perform(item.id, true)}>
                确认删除
              </button>
            </>
          ) : (
            <>
              <small>{item.count} 个节点</small>
              <button className="minor" disabled={busy} onClick={() => void perform(item.id)}>
                <Plus />
                插入画布
              </button>
              <Button title="删除模板" onClick={() => ask(item.id)}>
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
