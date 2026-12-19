import { useContext, useState } from 'react'
import { Studio, Thumb } from './Nodes'
import { getAsset } from './model'
import { dependencies } from '../shared/dependencies.mjs'
import { t } from './language'
export function Impact({ id, locate }: { id: string; locate: (id: string) => void }) {
  const { graph, takes, assets, open } = useContext(Studio)
  const { inputs, outputs, shots } = dependencies(graph, id)
  const card = graph.nodes.find((n) => n.id === id)
  return (
    <section className="impact">
      <strong>{card?.data.title}</strong>
      <p>
        {t(
          '箭头方向表示引用关系。直接引用会随选版更新，间接依赖只有在中间镜头更换成片后才可能变化。',
          'Direct references follow your selection. Later shots are affected only when an intermediate take changes.',
        )}
      </p>
      {shots.length > 0 && (
        <button
          className="minor"
          onClick={() =>
            open({ type: 'shot', id: shots[0].card.id, ids: shots.map((s) => s.card.id), desk: 'all' })
          }
        >
          {t('审查下游镜头', 'Review dependent shots')} · {shots.length}
        </button>
      )}
      {[inputs, outputs].map((list, i) => (
        <div key={i}>
          <h4>
            {i ? t('下游引用', 'Downstream') : t('上游来源', 'Upstream')} · {list.length}
          </h4>
          {list.map(({ card, depth }) => {
            const take = takes.get(card.data.owner || card.id)?.current
            const asset = getAsset(assets, card.data.assetId) || take?.asset
            return (
              <button key={card.id} onClick={() => locate(card.id)}>
                {asset && (
                  <i>
                    <Thumb asset={asset} />
                  </i>
                )}
                <span>
                  {card.data.title}
                  {take?.finalized && t(' · 定稿', ' · Approved')}
                </span>
                <small>{depth === 1 ? t('直接', 'Direct') : t('间接', 'Indirect') + ' · ' + depth}</small>
              </button>
            )
          })}
        </div>
      ))}
    </section>
  )
}
export function ComparePictures({ id, selected }: { id: string; selected: string }) {
  const { graph, assets } = useContext(Studio)
  const card = graph.nodes.find((n) => n.id === id)?.data
  const versions = card?.paint?.versions || []
  const [left, select] = useState('')
  const [pos, move] = useState(50)
  const ref = versions.filter((v) => v.assetId !== selected)
  const a = ref.find((v) => v.assetId === left) || ref.find((v) => v.assetId === card?.assetId) || ref[0],
    b = versions.find((v) => v.assetId === selected)
  if (!a || !b) return null
  const files = [a, b].map((v) => getAsset(assets, v.assetId))
  return (
    <details className="photo-compare">
      <summary>{t('滑动对比两个版本', 'Compare two images')}</summary>
      <div>
        <select
          aria-label={t('对照图片', 'Comparison image')}
          value={a.assetId}
          onChange={(e) => select(e.target.value)}
        >
          {ref.map((v) => (
            <option key={v.assetId} value={v.assetId}>
              V{versions.indexOf(v) + 1} · {v.model}
            </option>
          ))}
        </select>
        <b>
          V{versions.indexOf(b) + 1} · {b.model}
        </b>
      </div>
      <div className="photo-split">
        {files.map((file, i) => (
          <img
            key={i}
            alt={file?.title}
            src={file?.url}
            draggable={false}
            style={{ clipPath: i ? 'inset(0 0 0 ' + pos + '%)' : 'inset(0 ' + (100 - pos) + '% 0 0)' }}
          />
        ))}
        <span style={{ left: pos + '%' }} />
        <input
          aria-label={t('左右对比', 'Wipe')}
          type="range"
          min={0}
          max={100}
          value={pos}
          onChange={(e) => move(+e.target.value)}
        />
      </div>
      <div>
        {[a, b].map((v) => (
          <p key={v.assetId}>
            {v.size}
            <br />
            {v.prompt}
          </p>
        ))}
      </div>
    </details>
  )
}
