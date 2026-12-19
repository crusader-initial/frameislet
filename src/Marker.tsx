import { useContext, useState } from 'react'
import { Check } from 'lucide-react'
import { Studio } from './Nodes'
import { t } from './language'

export default function Marker({ ids, close }: { ids: string[]; close: () => void }) {
  const { graph, patchGraph } = useContext(Studio)
  const targets = new Set(ids)
  const cards = graph.nodes.filter((n) => targets.has(n.id))
  const current = cards[0]?.data.marker
  const [label, setLabel] = useState(current?.label || '')
  const [color, setColor] = useState(current?.color || 'plum')
  const colors = [
    ['plum', t('紫', 'Purple')],
    ['amber', t('橙', 'Orange')],
    ['mint', t('绿', 'Green')],
    ['blue', t('蓝', 'Blue')],
    ['rose', t('红', 'Red')],
  ]
  function save(clear = false) {
    const marker = clear ? undefined : { label: label.trim(), color }
    patchGraph(
      {
        ...graph,
        nodes: graph.nodes.map((n) => (targets.has(n.id) ? { ...n, data: { ...n.data, marker } } : n)),
      },
      clear ? t('已移除标签', 'Label removed') : t('已更新标签', 'Label applied'),
    )
    close()
  }
  return (
    <form
      className="marker-editor"
      onSubmit={(e) => {
        e.preventDefault()
        if (label.trim()) save()
      }}
    >
      <label>
        {t('标签文字', 'Label')} · {cards.length} {t('个节点', 'nodes')}
        <input
          autoFocus
          maxLength={24}
          placeholder={t('例如 待补光', 'e.g. Relight')}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
      </label>
      <div className="marker-colors">
        {colors.map(([key, name]) => (
          <button
            key={key}
            data-marker={key}
            title={name}
            aria-label={name}
            aria-pressed={color === key}
            type="button"
            onClick={() => setColor(key)}
          >
            {color === key && <Check size={17} />}
          </button>
        ))}
      </div>
      <p>
        {t(
          '在画布搜索里输入标签文字，就能找到这些节点。每张卡片可以设置一个标签。',
          'Search for this text to find these cards. Each card can have one label.',
        )}
      </p>
      <div className="modal-actions">
        {cards.some((n) => n.data.marker) && (
          <button type="button" className="minor" onClick={() => save(true)}>
            {t('移除标签', 'Remove label')}
          </button>
        )}
        <button className="primary" disabled={!label.trim() || !cards.length}>
          {t('应用标签', 'Apply label')}
        </button>
      </div>
    </form>
  )
}
