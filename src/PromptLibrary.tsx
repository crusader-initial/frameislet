import { useContext, useEffect, useState } from 'react'
import { BookmarkPlus, Check, ChevronDown, PencilLine, Trash2 } from 'lucide-react'
import { inputs, paintPromptLimit } from '../shared/graph.mjs'
import { insertPreset, presetCategories, presetLimit } from '../shared/presets.mjs'
import { Studio } from './Nodes'
import { api, type Overlay } from './model'
import { t } from './language'

type Props = { panel: Overlay; close: () => void; notify: (text: string) => void }
type Draft = { id?: string; revision?: number; name: string; category: string; text: string }
type Saved = Required<Draft>
const labels: Record<string, string> = {
  通用: 'General',
  角色: 'Character',
  运镜: 'Camera',
  动作: 'Action',
  光影: 'Lighting',
  风格: 'Style',
  声音: 'Sound',
}
const label = (key: string) => t(key, labels[key] || key)
const examples: Saved[] = [
  {
    id: 'motion',
    revision: 0,
    category: '运镜',
    name: t('缓慢推近', 'Slow push-in'),
    text: t(
      '镜头从中景缓慢推近到眼部特写，焦点始终落在人物双眼，背景逐渐虚化。',
      'Push in slowly from a medium shot to a close-up of the eyes. Keep the eyes sharp as the background falls out of focus.',
    ),
  },
  {
    id: 'light',
    revision: 0,
    category: '光影',
    name: t('傍晚窗光', 'Evening light'),
    text: t(
      '傍晚的暖光从左侧窗户斜照进来，人物发梢带一圈金色轮廓光，暗部保留细节。',
      'Warm evening light rakes across the room from a window on the left. Golden rim light catches the hair, with detail in the shadows.',
    ),
  },
  {
    id: 'sound',
    revision: 0,
    category: '声音',
    name: t('雨夜街道', 'Rain at night'),
    text: t(
      '近处是雨滴打在伞面的声音，远处有车轮驶过积水的声音。对白清晰，环境音在对白时减弱。',
      'Close raindrops hit the umbrella. Distant tires splash through puddles. Keep dialogue clear and lower the ambience during speech.',
    ),
  },
]

export default function PromptLibrary({ panel, close, notify }: Props) {
  const { graph, edit, assets, runs } = useContext(Studio)
  const { id = '', preset: target } = panel
  const data = graph.nodes.find((n) => n.id === id)?.data
  const paint = data?.paint
  const value = paint?.prompt ?? data?.prompt ?? ''
  const selected = target?.prompt.slice(target.start, target.end) || ''
  const refs = data?.kind === 'generate' ? inputs(graph, id, assets, runs) : []
  const [rows, setRows] = useState<Saved[]>([])
  const [busy, wait] = useState(true)
  const [error, report] = useState('')
  const [category, filter] = useState('')
  const [query, search] = useState('')
  const [preview, show] = useState('')
  const [draft, change] = useState<Draft>()
  const [removing, confirm] = useState(false)
  const [message, say] = useState('')
  const visible = [...rows, ...examples].filter(
    (r) =>
      (!category || r.category === category) &&
      (r.name + ' ' + r.text + ' ' + label(r.category)).toLowerCase().includes(query.trim().toLowerCase()),
  )
  const problem = (e: unknown) => report(e instanceof Error ? e.message : t('请重试', 'Please try again.'))
  useEffect(() => {
    let live = true
    api<Saved[]>('presets')
      .then((list) => {
        if (live) setRows(list)
      })
      .catch((e) => {
        if (live) problem(e)
      })
      .finally(() => {
        if (live) wait(false)
      })
    return () => {
      live = false
    }
  }, [])
  function form(row?: Draft) {
    change(row)
    report('')
    say('')
    confirm(false)
  }
  async function save(remove = false) {
    if (busy || !draft) return
    wait(true)
    report('')
    try {
      const rows = await api<Saved[]>(remove ? 'presets/remove' : 'presets', draft)
      setRows(rows)
      form()
      search('')
      filter('')
      show(remove ? '' : rows[0].id)
      say(
        remove
          ? t('已删除预设，已有提示词保持不变。', 'Deleted. Existing prompts stay intact.')
          : t('已保存到本机，所有画布均可使用。', 'Saved for all boards on this device.'),
      )
    } catch (e) {
      problem(e)
    } finally {
      wait(false)
    }
  }
  function insert(row: Saved, append: boolean) {
    try {
      if ((!paint && data?.kind !== 'generate') || paint?.job)
        throw Error(t('当前卡片不可编辑，请稍后重试。', 'This card is unavailable. Try again later.'))
      const prompt = insertPreset(value, row.text, target, append)
      if (paint && prompt.length > paintPromptLimit)
        throw Error(
          t(
            '插入后超过图片提示词的 4000 字上限，请缩短文本。',
            'Shorten the text to fit the 4,000 character image prompt limit.',
          ),
        )
      if (prompt !== value) edit(id, paint ? { paint: { ...paint, prompt } } : { prompt })
      close()
      notify(
        prompt === value
          ? t('提示词未变化', 'Prompt unchanged')
          : t('已插入「' + row.name + '」，未提交生成', 'Inserted “' + row.name + '”. No job submitted.'),
      )
    } catch (e) {
      problem(e)
    }
  }
  if (draft)
    return (
      <form
        className="presets"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <h4>{draft.id ? t('编辑预设', 'Edit preset') : t('新建预设', 'New preset')}</h4>
        <div className="preset-tools">
          <select
            aria-label={t('预设分类', 'Category')}
            value={draft.category}
            onChange={(e) => change({ ...draft, category: e.target.value })}
          >
            {presetCategories.map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </select>
          <input
            autoFocus
            required
            aria-label={t('预设名称', 'Preset name')}
            placeholder={t('预设名称，如缓慢摇镜', 'Preset name, e.g. Slow pan')}
            maxLength={48}
            value={draft.name}
            onChange={(e) => change({ ...draft, name: e.target.value })}
          />
        </div>
        <textarea
          required
          aria-label={t('预设内容', 'Preset text')}
          maxLength={presetLimit}
          value={draft.text}
          onChange={(e) => change({ ...draft, text: e.target.value })}
        />
        <small>
          {draft.text.length} / {presetLimit} ·{' '}
          {t(
            '只保存文字，所有本机画布共用。素材编号需要在使用时核对。',
            'Text only, shared across local boards. Verify reference numbers when inserting.',
          )}
        </small>
        {error && <p role="alert">{error}</p>}
        {removing && (
          <p role="alert">
            {t(
              '删除后无法恢复预设。已插入的文字保留。',
              'Deleting this preset is permanent. Inserted text is kept.',
            )}
          </p>
        )}
        <div className="preset-actions">
          {draft.id && (
            <button
              type="button"
              className="minor preset-delete"
              disabled={busy}
              onClick={() => (removing ? void save(true) : confirm(true))}
            >
              <Trash2 />
              {removing ? t('确认删除', 'Delete permanently') : t('删除', 'Delete')}
            </button>
          )}
          <button
            className="minor"
            type="button"
            disabled={busy}
            onClick={() => (removing ? confirm(false) : form())}
          >
            {t('取消', 'Cancel')}
          </button>
          {!removing && (
            <button
              className="primary"
              type="submit"
              disabled={busy || !draft.name.trim() || !draft.text.trim() || draft.text.length > presetLimit}
            >
              <Check />
              {t('保存预设', 'Save preset')}
            </button>
          )}
        </div>
      </form>
    )
  return (
    <div className="presets">
      <div className="preset-tools">
        <input
          type="search"
          aria-label={t('搜索预设', 'Search presets')}
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder={t('搜索名称或内容', 'Find by name or text')}
        />
        <select
          aria-label={t('筛选分类', 'Filter category')}
          value={category}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">{t('全部分类', 'All categories')}</option>
          {presetCategories.map((k) => (
            <option key={k} value={k}>
              {label(k)}
            </option>
          ))}
        </select>
      </div>
      <div className="preset-toolbar">
        <small>
          {t('本机预设 ', 'Local presets ')}
          {rows.length} · {t('图像和视频共用', 'Images & videos')}
        </small>
        <button
          className="minor"
          disabled={busy}
          onClick={() =>
            form({ category: category || '通用', name: '', text: selected || target?.prompt || '' })
          }
        >
          <BookmarkPlus />
          {selected
            ? t('保存选中片段', 'Save selection')
            : value.trim()
              ? t('保存当前提示词', 'Save current prompt')
              : t('新建预设', 'New preset')}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {message && <small role="status">{message}</small>}
      {busy ? (
        <p role="status">{t('读取中…', 'Loading…')}</p>
      ) : (
        !visible.length && (
          <p>
            {t(
              '没有匹配的预设，请调整搜索词或分类。',
              'No matching presets. Try a different name or category.',
            )}
          </p>
        )
      )}
      {visible.map((row) => {
        const expanded = preview === row.id
        const markers = expanded ? [...new Set(row.text.match(/(?:图|视频|音频)\d+/g) || [])] : []
        return (
          <section className="preset-row" key={row.id}>
            <button
              className="preset-summary"
              aria-expanded={expanded}
              onClick={() => {
                show(expanded ? '' : row.id)
                report('')
                say('')
              }}
            >
              <small>
                {row.revision ? '' : t('示例 · ', 'Sample · ')}
                {label(row.category)}
              </small>
              <strong>{row.name}</strong>
              <ChevronDown />
            </button>
            {expanded && (
              <>
                <p className="full-prompt">{row.text}</p>
                {markers.length > 0 && (
                  <p className="preset-warn">
                    {paint
                      ? t(
                          '图片生成只接收文本，预设中的编号不会携带素材。',
                          'Image prompts contain text only. Files will not be included.',
                        )
                      : t(
                          '请核对本镜引用，预设只插入文字。',
                          'Check shot references. Only text will be inserted.',
                        ) +
                        '\n' +
                        markers
                          .map(
                            (m) =>
                              m +
                              ' · ' +
                              (refs.find((r) => r.label === m && r.asset)?.title || t('未连接', 'Missing')),
                          )
                          .join(' / ')}
                  </p>
                )}
                {selected && (
                  <small className="preset-selection">
                    {t('当前选区 · ', 'Selection · ')}
                    {selected}
                  </small>
                )}
                <div className="preset-actions">
                  <button
                    className="minor"
                    onClick={() =>
                      form(row.revision ? row : { category: row.category, name: row.name, text: row.text })
                    }
                  >
                    <PencilLine />
                    {row.revision ? t('编辑', 'Edit') : t('另存', 'Save copy')}
                  </button>
                  {target && (target.start !== value.length || !!selected) && (
                    <button className="minor" onClick={() => insert(row, false)}>
                      {selected ? t('替换选区', 'Replace selection') : t('在光标处插入', 'At cursor')}
                    </button>
                  )}
                  <button className="primary" onClick={() => insert(row, true)}>
                    {value ? t('追加到末尾', 'Append') : t('插入提示词', 'Insert')}
                  </button>
                </div>
              </>
            )}
          </section>
        )
      })}
    </div>
  )
}
