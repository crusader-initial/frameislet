import { useContext, useState, type ReactNode } from 'react'
import {
  Columns2,
  ArrowDown,
  ArrowUp,
  ArrowDownToLine,
  Copy,
  Plus,
  Upload,
  X,
  Dices,
  Play,
  Crosshair,
} from 'lucide-react'
import {
  assemble,
  check,
  fields,
  fileKey,
  inputs,
  ratios,
  samples,
  ORIGINAL,
  pinned,
  selectVersion,
  shotVersions,
  type ShotVersion,
} from '../shared/graph.mjs'
import cases from '../shared/cases.json'
import {
  download,
  getAsset,
  kindName,
  shortName,
  nodeRun,
  timeText,
  type Asset,
  type Health,
  type Graph,
  type Overlay,
  type Run,
} from './model'
import { Button, Generate, Prompt, Studio, Thumb } from './Nodes'
import { describeRun, needsReview, isPending } from '../shared/generation.mjs'
import { RunHelp } from './Generation'

import { Settings } from './Settings'
import { Review } from './Review'
import { Library } from './Workspace'
import { clock } from './Scenes'
const titles = {
  queue: '批量生成',
  timeline: '整集时间线',
  compare: '双版本对比',
  shot: '分镜编辑',
  script: '场次剧本',
  history: '生成记录',
  review: '镜头检查',
  assets: '素材库',
  params: '生成参数',
  context: '生成上下文',
  settings: '模型连接',
  rename: '重命名',
  media: '素材预览',
  templates: '模板库',
  help: '画布指南',
  prompt: '编辑提示词',
  new: '新建画布',
}
type Props = {
  panel: Overlay
  health?: Health
  close: () => void
  placeTemplate: (graph: Graph) => void
  connect: () => void
  addAsset: (a: Asset) => void
  addFiles: () => void
  newProject: (key?: string, name?: string) => void
  setName: (value: string) => void
  resume: (run: Run, id?: string) => void
  locate: (id: string) => void
  notify: (msg: string) => void
}
function ContextPanel({ id, notify }: { id: string; notify: Props['notify'] }) {
  const { graph, assets, runs, order, disconnect, open } = useContext(Studio)
  const refs = inputs(graph, id, assets, runs)
  const input = assemble(graph, id, assets, runs)
  const error = check(input, assets)
  const body = fields(input)
  const key = fileKey(refs.filter((r) => r.kind !== 'text'))
  const preview = input.files
    .map((f) => key + ' = ' + (getAsset(assets, f.id)?.name || '缺失'))
    .concat(Object.entries(body).map(([k, v]) => k + ' = ' + v))
    .join('\n')
  return (
    <>
      {error && (
        <div role="alert" className="task-help" data-tone="bad">
          <strong>暂时无法生成</strong>
          <div>{error}</div>
        </div>
      )}
      <p>
        调整素材顺序时，镜头提示词里的编号会跟随素材更新。上游文本按列表顺序拼接在前，里面的编号需手动核对。
      </p>
      {refs.map((r, i) => (
        <div key={r.source} className="ref-row">
          <div className="mini">{r.kind === 'text' ? 'T' : <Thumb asset={r.asset} />}</div>
          <span>{r.label}</span>
          <strong>{r.title}</strong>
          <Button title="上移" disabled={!i} onClick={() => order(id, i, i - 1)}>
            <ArrowUp />
          </Button>
          <Button title="下移" disabled={i === refs.length - 1} onClick={() => order(id, i, i + 1)}>
            <ArrowDown />
          </Button>
          <Button title="移除引用" onClick={() => disconnect(r.source, id)}>
            <X />
          </Button>
        </div>
      ))}
      <button className="minor" onClick={() => open({ type: 'assets', id })}>
        <Plus />
        添加素材
      </button>
      <h4>最终提示词</h4>
      <p className="full-prompt">{input.prompt || '尚未填写'}</p>
      <details>
        <summary>POST /v1/videos · multipart/form-data</summary>
        <pre>{preview}</pre>
        <button
          className="minor"
          onClick={() =>
            navigator.clipboard
              .writeText(preview)
              .then(() => notify('已复制请求字段'))
              .catch(() => notify('无法访问剪贴板'))
          }
        >
          <Copy />
          复制字段
        </button>
      </details>
    </>
  )
}
function Version({
  run,
  take,
  resume,
  locate,
  close,
  notify,
}: Pick<Props, 'resume' | 'locate' | 'close' | 'notify'> & { run: Run; take?: ShotVersion }) {
  const { assets, graph, edit, open, restoreShot, offline, generate, busy, runs } = useContext(Studio)
  const info = describeRun(run, offline)
  const latest = nodeRun(runs, run.nodeId)?.id === run.id
  const shot = graph.nodes.find((n) => n.id === run.nodeId)
  const [videoId, set] = useState('')
  const node = graph.nodes.find((n) => n.data.owner === run.nodeId)
  const asset = getAsset(assets, run.assetId)
  const p = run.input
  return (
    <section className="version">
      <div className="row">
        {take && <span className="version-number">{take.label}</span>}
        <b title={shot?.data.title} className="task-name">
          {shot?.data.title || '已移除的镜头'}
        </b>
        {take?.current && <small className="in-use">使用中</small>}
        <span className="spacer" />
        <small>{new Date(run.created).toLocaleString('zh-CN', { hour12: false })}</small>
      </div>
      {!take && <RunHelp run={run} offline={offline} />}
      {run.videoId && (
        <div className="job-id">
          <span>任务 ID　{run.videoId}</span>
          <Button
            title="复制任务 ID"
            onClick={() =>
              navigator.clipboard
                .writeText(run.videoId!)
                .then(() => notify('已复制任务 ID'))
                .catch(() => notify('请选中任务 ID 手动复制'))
            }
          >
            <Copy />
          </Button>
        </div>
      )}
      {needsReview(run) && (
        <div className="task-recovery">
          {!run.videoId && (
            <input
              aria-label="远端任务 ID"
              placeholder="核对后填写远端任务 ID"
              value={videoId}
              onChange={(e) => set(e.target.value)}
            />
          )}
          <button
            className="minor"
            disabled={!run.videoId && !videoId.trim()}
            onClick={() => resume(run, videoId.trim())}
          >
            恢复查询
          </button>
          {latest && shot && !busy && (
            <details>
              <summary>需要重新生成？</summary>
              <p>请先确认原任务没有在运行。重新生成会使用当前镜头参数，再次占用算力。</p>
              <button className="minor" onClick={() => generate(run.nodeId, true)}>
                已核对，重新生成
              </button>
            </details>
          )}
        </div>
      )}
      {run.status === 'failed' && (
        <div className="row task-options">
          {info.action === 'settings' && (
            <button className="minor" onClick={() => open({ type: 'settings' })}>
              检查连接
            </button>
          )}
          {shot && (
            <button className="minor" onClick={() => open({ type: 'context', id: run.nodeId })}>
              检查输入
            </button>
          )}
          {shot && latest && (
            <button className="minor" disabled={!!busy} onClick={() => generate(run.nodeId)}>
              按当前设置重新生成
            </button>
          )}
        </div>
      )}
      {asset && (
        <button className="poster" onClick={() => open({ type: 'media', id: asset.id })}>
          <Thumb asset={asset} />
          <Play />
        </button>
      )}
      <p className="full-prompt">{p.prompt}</p>
      <div className="source-summary">
        {p.files.map((f) => (
          <button key={f.label} onClick={() => open({ type: 'media', id: f.id })} title={f.title}>
            {f.label} · {f.title}
          </button>
        ))}
      </div>
      <small>
        {p.ratio}　{p.duration}s　{p.steps} 步　种子 {p.seed}
      </small>
      <div className="row wrap">
        {node && (
          <Button
            title="定位节点"
            onClick={() => {
              close()
              locate(run.nodeId)
            }}
          >
            <Crosshair />
          </Button>
        )}
        {asset && node && (
          <button
            className="minor"
            onClick={() => {
              edit(node.id, selectVersion(run.id))
              close()
              locate(node.id)
            }}
          >
            使用该版本
          </button>
        )}
        {node && (
          <button
            className="minor"
            onClick={() => {
              const { files, ...settings } = p
              edit(run.nodeId, {
                ratio: settings.ratio,
                seed: settings.seed,
                steps: settings.steps,
                duration: settings.duration,
              })
              notify('已套用画幅、时长、步数和种子')
            }}
          >
            复用参数
          </button>
        )}
        <button
          className="minor"
          title="从本次的完整提示词、参考素材和参数创建新的镜头，不自动生成"
          onClick={() => restoreShot(run)}
        >
          还原为新镜头
        </button>
        {asset && (
          <Button title="下载本版本" onClick={() => download(asset.url, asset.name)}>
            <ArrowDownToLine />
          </Button>
        )}
      </div>
    </section>
  )
}
export function Panel({
  panel,
  health,
  close,
  connect,
  placeTemplate,
  addAsset,
  addFiles,
  newProject,
  setName,
  resume,
  locate,
  notify,
}: Props) {
  const { type, id = '' } = panel
  const { graph, edit, assets, runs, open, busy, attempt, offline } = useContext(Studio)
  const node = graph.nodes.find((n) => n.id === id)
  const data = node?.data
  const asset = getAsset(assets, id)
  const [text, set] = useState(type === 'rename' ? data?.title || graph.name : '')
  const [tab, choose] = useState('')
  const [steps, setSteps] = useState(String(data?.steps ?? 12))
  const [seed, setSeed] = useState(String(data?.seed ?? 3100))
  const [duration, setDuration] = useState(data?.duration ?? 5)
  const [ratio, setRatio] = useState(data?.ratio || '16:9')
  const replacing = data && ['image', 'audio', 'video'].includes(data.kind) ? data.kind : undefined
  const filtered = assets.filter(
    (a) =>
      (!replacing || replacing === a.kind) &&
      (!tab || a.kind === tab) &&
      [a.name, shortName(a)].join(' ').toLowerCase().includes(text.toLowerCase()),
  )
  const history =
    type === 'history'
      ? runs.filter((r) => !id || r.nodeId === id).sort((a, b) => Number(isPending(b)) - Number(isPending(a)))
      : []
  const local = attempt && (!id || attempt.nodeId === id) ? attempt : undefined
  const results =
    type === 'history'
      ? graph.nodes.filter((n) => n.data.kind === 'result' && (!id || n.data.owner === id))
      : []
  const takes = results.flatMap((n) => shotVersions(n.data, runs, assets).map((v) => ({ ...v, node: n })))
  const originals = takes.filter((v) => v.id === ORIGINAL)
  const numbered = new Map(takes.map((v) => [v.id, v]))
  const side = ['assets', 'history', 'review'].includes(type)
  let content: ReactNode
  switch (type) {
    case 'review':
      content = <Review focus={locate} close={close} />
      break
    case 'script':
      content = (
        <>
          <textarea
            aria-label="场次剧本"
            value={data?.text || ''}
            onChange={(e) => edit(id, { text: e.target.value }, true)}
          />
          <div className="modal-actions">
            <button className="primary" onClick={close}>
              完成
            </button>
          </div>
        </>
      )
      break
    case 'shot':
      if (data?.shot)
        content = (
          <>
            <div className="shot-details">
              {clock(data.shot.start)} – {clock(data.shot.end)}　·　原稿 {data.shot.sourceModel} /{' '}
              {data.shot.mode}
            </div>
            <Generate id={id} data={data} />
          </>
        )
      break
    case 'media':
      content = asset ? (
        <div className="lightbox">
          {asset.kind === 'image' ? (
            <img src={asset.url} alt={asset.title} />
          ) : asset.kind === 'audio' ? (
            <audio autoPlay controls src={asset.url} />
          ) : (
            <video autoPlay controls playsInline src={asset.url} />
          )}
          <div className="row">
            <span>{asset.name}</span>
            <div className="spacer" />
            <Button title="下载素材" onClick={() => download(asset.url, asset.name)}>
              <ArrowDownToLine />
            </Button>
          </div>
        </div>
      ) : (
        <p>找不到这份素材</p>
      )
      break
    case 'assets':
      content = (
        <>
          <button className="primary block" onClick={addFiles}>
            <Upload />
            上传素材
          </button>
          <p>
            {replacing
              ? '选择同类型素材替换「' + data!.title + '」，保留连线和编号'
              : id
                ? '选择一份素材连接到当前生成节点'
                : '选择素材添加到画布，或直接拖入本地文件'}
          </p>
          <input type="search" placeholder="搜索素材" value={text} onChange={(e) => set(e.target.value)} />
          {!replacing && (
            <div className="tabs">
              {['', 'image', 'video', 'audio'].map((k) => (
                <button key={k} className={k === tab ? 'active' : ''} onClick={() => choose(k)}>
                  {kindName[k as Asset['kind']] || '全部'}
                </button>
              ))}
            </div>
          )}
          <div className="library">
            {filtered.map((a) => (
              <button key={a.id} onClick={() => addAsset(a)} title={a.name}>
                <div>
                  <Thumb asset={a} />
                  {a.duration && <small>{timeText(a.duration)}</small>}
                </div>
                <span>{shortName(a)}</span>
              </button>
            ))}
          </div>
          {!filtered.length && <p>没有匹配的素材</p>}
        </>
      )
      break
    case 'history':
      content = (
        <>
          {local && <RunHelp run={local} offline={offline} />}
          {!!takes.length && (
            <button className="minor block" onClick={() => open({ type: 'compare', id })}>
              <Columns2 />
              双版本对比
            </button>
          )}
          {id && (
            <div className="row">
              <button className="minor" onClick={() => open({ type })}>
                查看整个画布
              </button>
              {results[0] && pinned(results[0].data, runs) && (
                <button
                  className="minor"
                  onClick={() => {
                    edit(results[0].id, selectVersion())
                    close()
                  }}
                >
                  跟随最新成片
                </button>
              )}
            </div>
          )}
          {!local && !history.length && !originals.length && (
            <p>还没有生成记录。每次生成都会保留提示词、输入、参数和成片。</p>
          )}
          {history.map((run) => (
            <Version key={run.id} take={numbered.get(run.id)} {...{ run, resume, locate, close, notify }} />
          ))}
          {originals.map(({ node: result, asset: clip, current }) => (
            <section className="version" key={result.id}>
              <div className="row">
                <b className="version-number">V0 原版</b>
                {current && <small className="in-use">使用中</small>}
                <span className="spacer" />
                <small>导入成片</small>
              </div>
              <button className="poster" onClick={() => open({ type: 'media', id: clip.id })}>
                <Thumb asset={clip} />
                <Play />
              </button>
              <p>
                {graph.nodes.find((n) => n.id === result.data.owner)?.data.title} · {clip.name}
              </p>
              <div className="row wrap">
                <Button
                  title="定位节点"
                  onClick={() => {
                    close()
                    locate(result.id)
                  }}
                >
                  <Crosshair />
                </Button>
                <button
                  className="minor"
                  onClick={() => {
                    edit(result.id, selectVersion(ORIGINAL))
                    close()
                    locate(result.id)
                  }}
                >
                  使用原版
                </button>
                <Button title="下载原版" onClick={() => download(clip.url, clip.name)}>
                  <ArrowDownToLine />
                </Button>
              </div>
            </section>
          ))}
        </>
      )
      break
    case 'context':
      content = <ContextPanel id={id} notify={notify} />
      break
    case 'prompt':
      content = (
        <>
          <Prompt id={id} large />
          <div className="modal-actions">
            <button className="minor" onClick={() => open({ type: 'context', id })}>
              查看上下文
            </button>
            <button className="primary" onClick={close}>
              完成
            </button>
          </div>
        </>
      )
      break
    case 'rename':
    case 'new':
      content = (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (text.trim()) type === 'new' ? newProject('', text.trim()) : setName(text.trim())
          }}
        >
          <input
            maxLength={80}
            value={text}
            autoFocus
            onFocus={(e) => e.target.select()}
            placeholder="输入画布名称"
            onChange={(e) => set(e.target.value)}
          />
          <div className="modal-actions">
            <button type="button" className="minor" onClick={close}>
              取消
            </button>
            <button className="primary" disabled={!text.trim()}>
              {type === 'new' ? '创建' : '保存'}
            </button>
          </div>
        </form>
      )
      break
    case 'params':
      content = (
        <form
          className="controls"
          onSubmit={(e) => {
            e.preventDefault()
            if (!Number.isSafeInteger(+seed) || !Number.isSafeInteger(+steps))
              return notify('种子与步数必须为安全整数')
            edit(id, { seed: +seed, steps: +steps, ratio, duration })
            close()
          }}
        >
          <label>
            画幅比例
            <select value={ratio} onChange={(e) => setRatio(e.target.value)}>
              {ratios.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <label>
            视频时长<span>{duration} 秒</span>
            <input
              type="range"
              value={duration}
              min="4"
              max="15"
              onChange={(e) => setDuration(+e.target.value)}
            />
          </label>
          <label>
            推理步数
            <input
              type="number"
              min="2"
              required
              step="1"
              value={steps}
              onChange={(e) => setSteps(e.target.value)}
            />
          </label>
          <label>
            随机种子
            <div className="row">
              <input
                type="number"
                min="0"
                required
                step="1"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
              />
              <Button
                title="随机种子"
                onClick={() => setSeed(String(Math.floor(Math.random() * 2147483647)))}
              >
                <Dices />
              </Button>
            </div>
          </label>
          <p>
            Ref2VA · 短边 768 像素 · 24 fps
            <br />
            默认 12 步。增加步数会延长生成时间。
          </p>
          <div className="modal-actions">
            <button type="button" className="minor" onClick={close}>
              取消
            </button>
            <button className="primary">应用参数</button>
          </div>
        </form>
      )
      break
    case 'templates':
      content = (
        <>
          <Library place={placeTemplate} />
          <h4>从示例新建画布</h4>
          <p>新建独立画布，点击生成后才会提交任务。</p>
          <div className="templates">
            {cases.map((c) => (
              <button key={c.key} onClick={() => newProject(c.key)}>
                <div>
                  {c.files.map((f) => (
                    <Thumb key={f} asset={samples.find((a) => a.name === f) as Asset} />
                  ))}
                </div>
                <strong>{c.title}</strong>
              </button>
            ))}
          </div>
        </>
      )
      break
    case 'settings':
      content = <Settings health={health} connect={connect} busy={busy} />
      break
    case 'help':
      content = (
        <>
          <h4>创建你的第一个镜头</h4>
          <p>
            把图片、视频、音频拖入画布。把卡片右侧的圆点拖到生成节点左侧，拖到空白处会新建生成分支。文本会加在提示词前，多个参考按连线顺序编号。
          </p>
          <p>
            点击「查看上下文」核对输入。点击「生成视频」后，请等到出现「模型已接收」。此时可以继续编辑或关闭网页，保持本机画布服务运行即可。点击「生成记录」可核对任务
            ID 和错误详情。
          </p>
          <p>
            没有百分比时请看已用时间和最近更新时间。遇到「查询暂停」或「请核对」，先在生成记录里恢复查询，避免重复生成。
          </p>
          <h4>保留原片与切换版本</h4>
          <p>
            导入的成片保存在「V0 原版」。点击「重新生成」，成功后会增加 V1、V2
            等版本。悬停可静音预览，点击切换下载、下游引用和时间线使用的版本。导出工程包会带上历史版本和参考素材。
          </p>
          <h4>分镜批量制作</h4>
          <p>
            打开「批量生成」，勾选镜头后先预检，再确认提交。队列逐镜运行，暂停或停止只影响后续镜头。使用「双版本对比」检查两个成片，再从「整集时间线」按顺序预览与导出。
          </p>
          {[
            ['搜索画布', '⌘ / Ctrl K'],
            ['创建或管理分组', '⌘ / Ctrl G'],
            ['平移画布', '空格 + 拖动 / H'],
            ['缩放', '滚轮 / 双指捏合'],
            ['框选 / 加选', 'V + 拖动 / Shift 点击'],
            ['新建文本 / 视频生成', 'T / G'],
            ['适应画布 / 100%', 'F / 1'],
            ['生成当前节点', '⌘ Enter'],
            ['撤销 / 重做', '⌘ Z / ⌘ ⇧ Z'],
            ['复制 / 粘贴 / 创建副本', '⌘ C / ⌘ V / ⌘ D'],
            ['删除所选节点或连线', 'Delete / ⌫'],
            ['快捷键帮助', '?'],
          ].map(([k, v]) => (
            <div className="shortcut" key={k}>
              <span>{k}</span>
              <kbd>{v}</kbd>
            </div>
          ))}
        </>
      )
  }
  return (
    <div
      className={'shade ' + (side ? 'side' : '')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section role="dialog" aria-label={titles[type]} className={'dialog panel-' + type}>
        <header>
          <strong>{type === 'shot' || type === 'script' ? data?.title : titles[type]}</strong>
          {data?.shot && type !== 'shot' && type !== 'rename' && (
            <button className="back-shot" onClick={() => open({ type: 'shot', id })}>
              返回分镜
            </button>
          )}
          <Button title="关闭" onClick={close}>
            <X />
          </Button>
        </header>
        <div className="panel-body">{content}</div>
      </section>
    </div>
  )
}
