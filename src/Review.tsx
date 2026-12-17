import { useContext, useMemo, useState } from 'react'
import { Clapperboard, Layers3, Play, ListVideo, GalleryHorizontalEnd } from 'lucide-react'
import { assemble, check, output } from '../shared/graph.mjs'
import { getAsset, isPending, nodeRun } from './model'
import { describeRun } from '../shared/generation.mjs'
import { Studio, Thumb } from './Nodes'
import { clock } from './Scenes'
import './review.css'

const filters = {
  all: '全部',
  changed: '输入已改',
  issue: '需修复',
  ready: '可生成',
  done: '有成片',
  running: '运行中',
}
type Filter = keyof typeof filters

export function Review({ focus, close }: { focus: (id: string) => void; close: () => void }) {
  const { graph, assets, runs, open, offline, takes } = useContext(Studio)
  const [filter, select] = useState<Filter>('all')
  const shots = useMemo(() => {
    const results = new Map(
      graph.nodes.filter((n) => n.data.kind === 'result').map((n) => [n.data.owner, n.data]),
    )
    return graph.nodes
      .filter((n) => n.data.kind === 'generate')
      .sort(
        (a, b) =>
          (a.data.scene?.index ?? Infinity) - (b.data.scene?.index ?? Infinity) ||
          (a.data.shot?.start ?? Infinity) - (b.data.shot?.start ?? Infinity),
      )
      .map(({ id, data }) => {
        const take = takes.get(id)
        const input = assemble(graph, id, assets, runs)
        const error = check(input, assets)
        const result = results.get(id)
        const resultId = result && (output(result, runs)?.assetId || result.assetId)
        const asset = getAsset(assets, resultId)
        const video = asset?.kind === 'video' ? asset : undefined
        const latest = nodeRun(runs, id)
        const info = latest && describeRun(latest, offline)
        const running = !!isPending(latest)
        const failed = latest && !running && latest.status !== 'completed'
        const problem = failed
          ? info?.hint
          : !video && (resultId || latest?.status === 'completed')
            ? '找不到成片素材，请核对生成记录'
            : ''
        const issue = !!(error || problem)
        const done = !!video
        const ready = !issue && !running && !done
        const refs = input.files.map((f) => getAsset(assets, f.id))
        const cover = video || refs.find((a) => a?.kind === 'image') || refs.find((a) => a?.kind === 'video')
        const title = data.title || '未命名镜头'
        const code = data.shot?.code
        const name = code && !title.includes(code) ? code + ' · ' + title : title
        const task = info && info.label + (info.progress ? ' ' + info.progress + '%' : '')
        return {
          id,
          name,
          scene: data.scene,
          duration: input.duration,
          cover,
          video,
          error,
          problem,
          task,
          changed: !!take?.changes.length,
          take,
          all: true,
          ready,
          issue,
          done,
          running,
        }
      })
  }, [graph, assets, runs, offline, takes])

  if (!shots.length)
    return (
      <div className="review-empty">
        <Clapperboard />
        <strong>画布上还没有镜头</strong>添加视频生成节点后，在这里检查素材和提示词。
      </div>
    )
  const visible = shots.filter((s) => s[filter])
  const completed = shots.filter((s) => s.done).length
  const duration = shots.reduce((sum, s) => sum + s.duration, 0)
  return (
    <>
      <div className="review-summary">
        <div>
          <strong>{shots.length} 个镜头</strong>
          <span>计划 {clock(duration)}</span>
        </div>
        <div>
          <span>
            有成片 {completed} / {shots.length}
          </span>
          <progress aria-label="已完成镜头" max={shots.length} value={completed} />
        </div>
      </div>
      <div className="review-shortcuts">
        <button className="minor" onClick={() => open({ type: 'queue' })}>
          <ListVideo />
          批量生成
        </button>
        <button className="minor" onClick={() => open({ type: 'timeline' })}>
          <GalleryHorizontalEnd />
          整集时间线
        </button>
      </div>
      <div className="review-filters" role="group" aria-label="筛选镜头">
        {(Object.keys(filters) as Filter[]).map((key) => (
          <button
            key={key}
            aria-pressed={filter === key}
            onClick={(e) => {
              select(key)
              e.currentTarget.closest('.panel-body')?.scrollTo({ top: 0 })
            }}
          >
            {filters[key]} <b>{shots.filter((s) => s[key]).length}</b>
          </button>
        ))}
      </div>
      {!visible.length && <div className="review-empty">暂无「{filters[filter]}」镜头</div>}
      {visible.map(
        (
          {
            id,
            scene,
            name,
            duration,
            video,
            cover,
            issue,
            error,
            problem,
            task,
            running,
            done,
            take,
            changed,
          },
          i,
        ) => {
          const locate = () => {
            focus(id)
            close()
          }
          const status = running
            ? task
            : issue
              ? '需修复'
              : done
                ? take?.current?.label || '有成片'
                : '可生成'
          return (
            <section className="review-shot" key={id} data-node-id={id}>
              {(!i || visible[i - 1].scene?.id !== scene?.id) && (scene || shots.some((s) => s.scene)) && (
                <h4>{scene?.name || '未分场镜头'}</h4>
              )}
              <div className="review-line">
                <button
                  className="review-cover"
                  title={video ? '预览成片' : '定位镜头'}
                  onClick={video ? () => open({ type: 'media', id: video.id }) : locate}
                >
                  {cover?.kind === 'image' ? (
                    <img src={cover.url} alt="" loading="lazy" decoding="async" />
                  ) : cover ? (
                    <Thumb asset={cover} />
                  ) : (
                    <Clapperboard />
                  )}
                  {video && <Play fill="currentColor" />}
                </button>
                <button className="review-locate" onClick={locate} title={'定位镜头 · ' + name}>
                  <strong>{name}</strong>
                  <small>
                    <b className={running ? 'running' : issue ? 'issue' : done ? 'done' : ''}>{status}</b> ·{' '}
                    {duration} 秒
                  </small>
                </button>
                <button
                  className="review-context"
                  title="查看生成上下文"
                  onClick={() => open({ type: 'context', id })}
                >
                  <Layers3 />
                  上下文
                </button>
              </div>
              {error && <div className="review-problem">{error}</div>}
              {problem && <div className="review-problem">{problem}</div>}
              {changed && (
                <button className="review-change" onClick={() => open({ type: 'context', id })}>
                  {take?.changes.join('、')}已变化 · 核对输入
                </button>
              )}
              {task && (
                <button className="review-history" onClick={() => open({ type: 'history', id })}>
                  最近任务 · {task}　查看记录
                </button>
              )}
            </section>
          )
        },
      )}
    </>
  )
}
