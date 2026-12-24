import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  Position,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from '@xyflow/react'
import { ArrowLeft, Search, Eye, RefreshCw, X, Film, Maximize2 } from 'lucide-react'
import { api, type Asset, type Initial, type Info } from './model'
import { output } from '../shared/graph.mjs'
import { team } from './team'
import { Thumb } from './Nodes'
import { t } from './language'
import './shared-view.css'

type ReadNode = Node<
  { title: string; detail: string; asset?: Asset; kind: string; selected: boolean },
  'view'
>
const kinds: Record<string, string> = {
  generate: t('分镜', 'Shot'),
  result: t('成片', 'Take'),
  text: t('文本', 'Text'),
  audio: t('音频', 'Audio'),
  image: t('图片', 'Image'),
  video: t('视频', 'Video'),
}
function Card({ data }: NodeProps<ReadNode>) {
  return (
    <article className="view-card" data-selected={data.selected}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <header>
        <small>{kinds[data.kind]}</small>
        <strong>{data.title}</strong>
      </header>
      {data.asset ? (
        <div>
          <Thumb asset={data.asset} />
        </div>
      ) : (
        <p>{data.detail || '—'}</p>
      )}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </article>
  )
}
const types = { view: Card }
function description(d: Info) {
  return [d.scene?.name, d.shot?.line, d.text, d.prompt, d.paint?.prompt]
    .filter((v) => typeof v === 'string' && v)
    .join('\n\n')
}
export default function SharedViewer() {
  const [data, show] = useState<Initial>()
  const [message, report] = useState('')
  const [busy, wait] = useState(false)
  const [flow, set] = useState<ReactFlowInstance<ReadNode>>()
  const [selected, pick] = useState('')
  const [query, find] = useState('')
  const load = useCallback(async () => {
    wait(true)
    try {
      show(await api<Initial>('state'))
      report('')
    } catch (e) {
      report(e instanceof Error ? e.message : String(e))
    } finally {
      wait(false)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  const nodes = useMemo(() => {
    if (!data) return []
    const assets = new Map(data.assets.map((a) => [a.id, a]))
    const results = new Map(data.graph.nodes.filter((n) => n.data.owner).map((n) => [n.data.owner, n.data]))
    return data.graph.nodes.map<ReadNode>((n) => {
      const d = n.data
      const card = results.get(n.id) ?? d
      const file = (card.owner && output(card, data.runs)?.assetId) || card.assetId
      return {
        id: n.id,
        position: n.position,
        type: 'view',
        data: {
          title: d.title,
          kind: d.kind,
          detail: description(d),
          asset: file ? assets.get(file) : undefined,
          selected: selected === n.id,
        },
      }
    })
  }, [data, selected])
  const current = nodes.find((n) => n.id === selected)?.data
  const asset = current?.asset
  const matches = nodes.filter((n) =>
    (n.data.title + ' ' + n.data.detail).toLowerCase().includes(query.toLowerCase()),
  )
  function locate(id: string) {
    pick(id)
    const n = nodes.find((n) => n.id === id)
    if (n) void flow?.setCenter(n.position.x + 155, n.position.y + 100, { zoom: 0.92, duration: 220 })
  }
  return (
    <div className="shared-view">
      <header>
        <a href="/">
          <ArrowLeft />
          {t('我的画布', 'My canvas')}
        </a>
        <b>{data?.graph.name || team.share?.name}</b>
        <span>
          <Eye />
          {team.share?.owner} · {t('仅查看', 'View only')}
        </span>
        <button disabled={busy} aria-label={t('刷新画布', 'Refresh canvas')} onClick={() => void load()}>
          <RefreshCw />
        </button>
      </header>
      {message && <p role="alert">{message}</p>}
      <div className="view-body">
        <div className="view-stage">
          {data && (
            <ReactFlow<ReadNode>
              nodes={nodes}
              edges={data.graph.edges}
              nodeTypes={types}
              minZoom={0.01}
              maxZoom={2}
              onInit={set}
              fitView
              fitViewOptions={{ padding: 0.12 }}
              onNodeClick={(_, n) => pick(n.id)}
              onPaneClick={() => pick('')}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              deleteKeyCode={null}
              colorMode="dark"
            >
              <Background color="#44444b" gap={20} />
              <Controls showInteractive={false} />
            </ReactFlow>
          )}
        </div>
        <aside>
          {current ? (
            <>
              <header>
                <strong>{current.title}</strong>
                <button onClick={() => pick('')} aria-label={t('返回列表', 'Back to list')}>
                  <X />
                </button>
              </header>
              {asset && (
                <div className="view-preview" key={asset.url}>
                  {asset.kind === 'image' ? (
                    <img src={asset.url} alt={current.title} />
                  ) : asset.kind === 'audio' ? (
                    <audio src={asset.url} controls />
                  ) : (
                    <video controls playsInline preload="metadata" src={asset.url} />
                  )}
                </div>
              )}
              <button onClick={() => locate(selected)}>
                <Maximize2 />
                {t('定位到卡片', 'Locate card')}
              </button>
              <p>{current.detail}</p>
            </>
          ) : (
            <>
              <label>
                <Search />
                <input
                  type="search"
                  value={query}
                  placeholder={t('搜索卡片和提示词', 'Search cards and prompts')}
                  onChange={(e) => find(e.target.value)}
                />
              </label>
              <small>
                {t('卡片', 'Cards')} · {matches.length}
              </small>
              <nav>
                {matches.map((n) => (
                  <button key={n.id} onClick={() => locate(n.id)}>
                    {n.data.kind === 'generate' ? <Film /> : <small>{kinds[n.data.kind]}</small>}
                    <span>{n.data.title}</span>
                  </button>
                ))}
              </nav>
            </>
          )}
        </aside>
      </div>
    </div>
  )
}
