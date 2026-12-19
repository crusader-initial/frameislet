import { useEffect, useRef, useState } from 'react'
import { useReactFlow, type Viewport } from '@xyflow/react'
import { saveProblem } from '../shared/experience.mjs'
import { t } from './language'
import { api, clean, type Graph, type Info } from './model'

export function useGraph(initial: Graph, notify: (message: string) => void) {
  const [graph, setGraph] = useState(initial)
  const live = useRef(initial)
  const flow = useReactFlow()
  const changeNumber = useRef(0)
  type Entry = { graph: Graph; view?: Viewport }
  const past = useRef<Entry[]>([]),
    future = useRef<Entry[]>([])
  const merge = useRef({ key: '', time: 0 })
  const [failure, setFailure] = useState<ReturnType<typeof saveProblem>>()
  const [saved, status] = useState('已保存')
  const state = useRef({
    revision: initial.revision || 0,
    dirty: false,
    timer: 0,
    busy: null as Promise<void> | null,
  }).current
  async function flush(closing = false): Promise<number> {
    clearTimeout(state.timer)
    if (state.busy) await state.busy
    if (!state.dirty) return state.revision
    const payload = { graph: clean(live.current), revision: state.revision }
    state.dirty = false
    state.busy = api<Graph>('projects', payload, closing && JSON.stringify(payload).length < 19000)
      .then((g) => {
        state.revision = g.revision!
        setFailure(undefined)
        if (!state.dirty) status('已保存')
      })
      .catch((e) => {
        state.dirty = true
        status('保存失败')
        setFailure(saveProblem(e))
        throw e
      })
      .finally(() => {
        state.busy = null
      })
    await state.busy
    return state.dirty ? flush(closing) : state.revision
  }
  function apply(g: Graph, mode: 'edit' | 'ui' | 'travel' = 'edit', key = '', trackView = false) {
    if (mode === 'edit') {
      if (!key || key !== merge.current.key || Date.now() - merge.current.time > 750) {
        past.current.push({ graph: live.current, view: trackView ? flow.getViewport() : undefined })
        if (past.current.length > 75) past.current.shift()
      }
      merge.current = { key, time: Date.now() }
      future.current = []
    }
    live.current = g
    setGraph(g)
    if (mode !== 'ui') {
      changeNumber.current++
      state.dirty = true
      status('保存中')
      clearTimeout(state.timer)
      state.timer = window.setTimeout(() => void flush().catch(() => {}), 420)
    }
  }
  // Apply an asynchronous job result to snapshots that also contain that exact job.
  // Undoing an unrelated edit must never restore a finished request as pending.
  function reconcile(update: (g: Graph) => Graph) {
    for (const entry of [...past.current, ...future.current]) entry.graph = update(entry.graph)
    const next = update(live.current)
    if (next !== live.current) apply(next, 'travel')
  }
  function travel(undo: boolean) {
    const [a, b] = undo ? [past.current, future.current] : [future.current, past.current]
    const prev = a.at(-1)
    if (!prev) return
    if (
      live.current.nodes.some(
        (n) =>
          n.data.paint?.job &&
          !prev.graph.nodes.some(
            (old) => old.id === n.id && old.data.paint?.job?.id === n.data.paint?.job?.id,
          ),
      )
    ) {
      notify(
        t('这一步会移除正在跟踪的图像任务，请先核对结果。', 'Check the image job before removing its card.'),
      )
      return
    }
    a.pop()
    b.push({ graph: live.current, view: prev.view ? flow.getViewport() : undefined })
    if (prev.view) void flow.setViewport(prev.view, { duration: 180 })
    merge.current.key = ''
    apply({ ...prev.graph, nodes: prev.graph.nodes.map((n) => ({ ...n, dragging: false })) }, 'travel')
  }
  function edit(id: string, patch: Partial<Info>, typing = false) {
    const g = live.current
    apply(
      { ...g, nodes: g.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n)) },
      'edit',
      typing ? id + Object.keys(patch)[0] : '',
    )
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden) void flush(true).catch(() => {})
    }
    const warn = (e: BeforeUnloadEvent) => {
      if (state.dirty || state.busy) {
        void flush(true).catch(() => {})
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('visibilitychange', hide)
    return () => {
      clearTimeout(state.timer)
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [])
  return {
    graph,
    live,
    flush,
    apply,
    edit,
    saved,
    failure,
    travel,
    changeNumber,
    reconcile,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
  }
}
