import { t, shotUnit } from './language'
import { BoardContext, FoldedGroup, GroupActions } from './BoardTools'
import { useContext, useEffect, useRef, useState } from 'react'
import { ViewportPortal } from '@xyflow/react'
import { ListVideo, Cable, Film, PanelsTopLeft } from 'lucide-react'
import type { Card, Info } from './model'

export const clock = (s: number) =>
  String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0')
type Scene = NonNullable<Info['scene']>
export function collectScenes(nodes: Card[]) {
  const groups = new Map<string, Scene & { members: Card[] }>()
  for (const n of nodes) {
    const g = n.data.scene
    if (!g) continue
    if (!groups.has(g.id)) groups.set(g.id, { ...g, members: [] })
    groups.get(g.id)!.members.push(n)
  }
  return [...groups.values()]
    .sort((a, b) => a.index - b.index)
    .map((g) => {
      const shots = g.members
        .filter((n) => n.data.shot)
        .sort((a, b) => a.data.shot!.start - b.data.shot!.start)
      const x = Math.min(...g.members.map((n) => n.position.x)) - 38
      const y = Math.min(...g.members.map((n) => n.position.y)) - 94
      const right = Math.max(...g.members.map((n) => n.position.x + (n.measured?.width ?? 380))) + 38
      const bottom = Math.max(...g.members.map((n) => n.position.y + (n.measured?.height ?? 596))) + 35
      return {
        ...g,
        shots,
        box: { x, y, width: right - x, height: bottom - y },
        duration: shots.reduce((sum, n) => sum + (n.data.duration || 0), 0),
      }
    })
}
export type Scenes = ReturnType<typeof collectScenes>
export function Chapters({
  scenes,
  current,
  visit,
  toggle,
  all,
}: {
  scenes: Scenes
  current: string
  visit: (id: string) => void
  toggle: () => void
  all: boolean
}) {
  const { folded } = useContext(BoardContext)
  const bar = useRef<HTMLElement>(null)
  const resources = scenes.filter((s) => !s.members.some((n) => n.data.kind === 'generate'))
  const separate = resources.length > 0 && resources.length < scenes.length
  const inLibrary = resources.some((s) => s.id === current)
  const [showAssets, setShowAssets] = useState(inLibrary)
  useEffect(() => setShowAssets(inLibrary), [current, inLibrary])
  const visible = separate ? (showAssets ? resources : scenes.filter((s) => !resources.includes(s))) : scenes
  useEffect(() => {
    const nav = bar.current
    const button = nav?.querySelector<HTMLElement>('[aria-current]')
    if (!nav || !button) return
    if (
      button.offsetLeft < nav.scrollLeft ||
      button.offsetLeft + button.offsetWidth > nav.scrollLeft + nav.clientWidth
    )
      nav.scrollLeft = button.offsetLeft - (nav.clientWidth - button.offsetWidth) / 2
  }, [current, showAssets])
  if (!scenes.length) return null
  return (
    <nav ref={bar} className="chapters floating" aria-label={t('场次导航', 'Scene navigation')}>
      <button
        aria-current={!current ? 'location' : undefined}
        className={!current ? 'active' : ''}
        onClick={() => visit('')}
        title={t('查看整集', 'View entire episode')}
      >
        <PanelsTopLeft />
        {t('全集', 'Episode')} {clock(scenes.reduce((a, g) => a + g.duration, 0))}
      </button>
      <span className="divider" />
      {separate && (
        <button
          className="chapter-library"
          aria-pressed={showAssets}
          onClick={() => {
            setShowAssets((v) => !v)
            if (bar.current) bar.current.scrollLeft = 0
          }}
        >
          {showAssets ? t('← 场次', '← Scenes') : t('资料', 'Library') + ' · ' + resources.length}
        </button>
      )}
      {visible.map((g) => (
        <button
          key={g.id}
          aria-current={current === g.id ? 'location' : undefined}
          className={g.id === current ? 'active' : ''}
          onClick={() => visit(g.id)}
          title={g.name + ' · ' + g.duration + t(' 秒', ' s')}
        >
          {folded.has('scene:' + g.id) && (
            <span aria-label={t('已折叠', 'Collapsed')} className="board-fold-dot">
              ▸
            </span>
          )}
          {g.name.split('｜')[0]}
        </button>
      ))}
      <span className="divider" />
      <button
        aria-pressed={all}
        className={all ? 'active' : ''}
        onClick={toggle}
        title={
          all
            ? t('只显示选中节点的引用线', 'Show links for selected nodes')
            : t('显示全部引用线', 'Show all links')
        }
      >
        <Cable />
        {all ? t('全部连线', 'All links') : t('选中连线', 'Selection links')}
      </button>
    </nav>
  )
}
export function SceneFrames({
  scenes,
  select,
  edit,
}: {
  scenes: Scenes
  select: (id: string) => void
  edit: (id: string) => void
}) {
  const { folded, hidden } = useContext(BoardContext)
  return (
    <ViewportPortal>
      {scenes.map((g) => {
        const { x, y, width, height } = g.box
        const group = 'scene:' + g.id
        if (folded.has(group))
          return (
            <FoldedGroup
              key={group}
              group={group}
              name={g.name}
              members={g.members}
              x={x}
              y={y}
              width={width}
            />
          )
        const script = g.members.find((n) => n.data.kind === 'text')
        const start = g.shots[0]?.data.shot?.start
        const end = g.shots.at(-1)?.data.shot?.end
        const showIndex =
          script &&
          !hidden.has(script.id) &&
          g.members.some((n) => n.data.kind === 'image') &&
          !g.members.some(
            (n) =>
              n !== script &&
              Math.abs(n.position.x - script.position.x) < 590 &&
              Math.abs(n.position.y - script.position.y - 690) < 510,
          )
        return (
          <section key={g.id} className="scene-frame" style={{ left: x, top: y, width, height }}>
            <div className="scene-label">
              <button
                className="nodrag nopan"
                onClick={() => select(g.id)}
                title={t('选中本组，拖动选区可整组移动', 'Select this group and drag to move it')}
              >
                <Film />
                {g.name}
              </button>
              {start !== undefined && end !== undefined && (
                <span>
                  {clock(start)} – {clock(end)}　·　{g.shots.length} {shotUnit(g.shots.length)}
                </span>
              )}
              <span className="spacer" />
              <GroupActions group={group} ids={g.members.map((n) => n.id)} />
              <small>
                {g.members.filter((n) => n.data.kind !== 'result').length} {t('个节点', 'nodes')}
              </small>
            </div>
            {showIndex && (
              <div
                className="shot-index"
                style={{ left: script.position.x - x, top: script.position.y - y + 686 }}
              >
                <div>
                  <ListVideo />
                  {t('分镜索引', 'Shot list')}
                </div>
                {g.shots.map((n) => (
                  <button key={n.id} className="nodrag nopan" onClick={() => edit(n.id)}>
                    <span>{clock(n.data.shot!.start)}</span>
                    <b>{n.data.title}</b>
                    <em>{n.data.duration}s</em>
                  </button>
                ))}
              </div>
            )}
          </section>
        )
      })}
    </ViewportPortal>
  )
}
