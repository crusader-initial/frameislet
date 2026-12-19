import { useContext, useState, useEffect, useRef } from 'react'
import {
  BookMarked,
  Check,
  Clapperboard,
  ImagePlay,
  LoaderCircle,
  Maximize2,
  RefreshCw,
  Settings2,
} from 'lucide-react'
import { ComparePictures } from './Impact'
import { dependencies } from '../shared/dependencies.mjs'
import { Studio, Thumb } from './Nodes'
import { getAsset } from './model'
import { paintSizes, paintPromptLimit, paintVersionLimit } from '../shared/graph.mjs'
import { t } from './language'
import { presetTarget } from '../shared/presets.mjs'

export default function ImageStudio({ id, connectShot }: { id: string; connectShot: (id: string) => void }) {
  const { graph, edit, assets, open, images } = useContext(Studio)
  const data = graph.nodes.find((n) => n.id === id)?.data
  const paint = data?.paint
  const [focus, preview] = useState(data?.assetId)
  const [confirm, ask] = useState<'choose' | 'stop' | 'reuse'>()
  const last = paint?.versions.at(-1)?.assetId
  const previous = useRef(last)
  const feedback = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const tone = images.notes[id]?.tone
  useEffect(() => {
    if (previous.current !== last) preview(last)
    previous.current = last
    ask(undefined)
  }, [last])
  useEffect(() => {
    if ((tone === 'unknown' || tone === 'issue') && innerWidth <= 710)
      feedback.current?.scrollIntoView({ block: 'center' })
  }, [tone])
  if (!paint) return <p>{t('未找到图像生成卡', 'Image card unavailable')}</p>
  const { settings } = images,
    info = images.notes[id]
  const { job, versions } = paint
  const index = versions.findIndex((v) => v.assetId === (focus || last))
  const current = versions[index]
  const asset = getAsset(assets, current?.assetId)
  const active = current && current.assetId === data.assetId
  const downstream = dependencies(graph, id).shots
  const linked = graph.edges.filter((e) => e.source === id).length
  const enabled = !!settings?.enabled
  const full = versions.length >= paintVersionLimit
  const unknown = job && info?.tone === 'unknown'
  const other = graph.nodes.find((n) => n.id !== id && n.data.paint?.job)
  function choose() {
    if (!current) return
    if (linked && confirm !== 'choose') return ask('choose')
    edit(id, { assetId: current.assetId })
    ask(undefined)
  }
  const setup = () => open({ type: 'settings', imageSetup: true })
  return (
    <div className="image-studio">
      <div className="image-proof">
        <div className="image-preview">
          {asset ? (
            <button
              aria-label={t('放大预览', 'Full preview')}
              onClick={() => open({ type: 'media', id: asset.id })}
            >
              <Thumb asset={asset} />
              <Maximize2 />
            </button>
          ) : (
            <div>
              {job && !unknown ? <LoaderCircle className="spin" /> : <ImagePlay />}
              <strong>
                {job
                  ? t('等待图像结果', 'Waiting for an image')
                  : t('为镜头制作参考图', 'Create an image for your shot')}
              </strong>
              <span>
                {t(
                  '第一版会自动选用。以后生成的新图只加入候选。',
                  'The first image is selected. Later renders are added as candidates.',
                )}
              </span>
            </div>
          )}
        </div>
        {current && (
          <>
            <div className="image-strip" aria-label={t('图片版本', 'Image versions')}>
              {versions.map((v, i) => (
                <button
                  key={i}
                  aria-pressed={index === i}
                  ref={(el) => {
                    if (el && i === index && el.parentElement)
                      el.parentElement.scrollLeft =
                        el.offsetLeft - el.parentElement.clientWidth / 2 + el.offsetWidth / 2
                  }}
                  onClick={() => {
                    preview(v.assetId)
                    ask(undefined)
                  }}
                  title={v.prompt}
                >
                  <Thumb asset={getAsset(assets, v.assetId)} />
                  <span>
                    V{i + 1}
                    {data.assetId === v.assetId && <Check />}
                  </span>
                </button>
              ))}
            </div>
            <div className="image-chosen">
              <strong>
                V{index + 1} · {active ? t('当前参考', 'In use') : t('候选', 'Candidate')}
              </strong>
              <small>
                {linked ? t(linked + ' 个镜头引用', linked + ' linked shots') : t('尚未连线', 'No links yet')}
              </small>
              {active ? (
                <button className="minor image-link" onClick={() => connectShot(id)}>
                  <Clapperboard />
                  {t('接入新镜头', 'Connect new shot')}
                </button>
              ) : (
                <button className="minor image-choose" disabled={!!job || !asset} onClick={choose}>
                  <Check />
                  {confirm === 'choose' ? t('确认更换', 'Confirm change') : t('选用此版', 'Use this version')}
                </button>
              )}
            </div>
            {confirm === 'choose' && (
              <p className="image-warn" role="alert">
                {t(
                  '更换后，连接这张卡的 ' + linked + ' 个镜头会改用此图。已有成片会保留。',
                  'This changes the reference for ' +
                    linked +
                    ' linked shots. Existing videos are preserved.',
                )}{' '}
                <span>{downstream.map((s) => s.card.data.title).join(' · ')}</span>
                <button onClick={() => ask(undefined)}>{t('取消', 'Cancel')}</button>
              </p>
            )}
            <details key={current.assetId}>
              <summary>
                {t('查看这版的输入', 'View inputs')} · {current.size.replace('x', ' × ')}
              </summary>
              <p>{current.model}</p>
              <p className="image-original">{current.prompt}</p>
              <button
                className="minor"
                disabled={!!job}
                onClick={() => {
                  if (paint.prompt.trim() && paint.prompt !== current.prompt && confirm !== 'reuse')
                    return ask('reuse')
                  edit(id, { paint: { ...paint, prompt: current.prompt, size: current.size } })
                  ask(undefined)
                }}
              >
                {confirm === 'reuse'
                  ? t('确认覆盖当前草稿', 'Confirm replacing draft')
                  : t('复用提示词和尺寸', 'Reuse prompt & size')}
              </button>
            </details>
            {versions.length > 1 && <ComparePictures id={id} selected={current.assetId} />}
          </>
        )}
      </div>
      <div className="image-input">
        <button className="image-config" onClick={setup}>
          <span>
            <small>{t('图像服务', 'Image service')}</small>
            <strong>{enabled ? settings.model : t('尚未启用 · 去配置', 'Disabled · Set up')}</strong>
            {enabled && <small>{settings.base}</small>}
          </span>
          <Settings2 />
        </button>
        <div className="image-prompt-heading">
          <label htmlFor="image-prompt">
            {t('提示词', 'Prompt')}
            <small>
              {paint.prompt.length} / {paintPromptLimit}
            </small>
          </label>
          <button
            type="button"
            className="preset-open"
            disabled={!!job}
            onClick={() => open({ type: 'presets', id, preset: presetTarget(paint.prompt, field.current) })}
          >
            <BookMarked />
            {t('提示词库', 'Presets')}
          </button>
        </div>
        <textarea
          ref={field}
          autoFocus={!job && !current}
          id="image-prompt"
          value={paint.prompt}
          maxLength={paintPromptLimit}
          disabled={!!job}
          placeholder={t(
            '例如，一只折纸船漂在山间湖面，低机位近景，夕阳逆光…',
            'A paper boat on a mountain lake, close-up at water level, backlit by the sunset…',
          )}
          onChange={(e) => {
            edit(id, { paint: { ...paint, prompt: e.target.value } }, true)
            ask(undefined)
          }}
        />
        <label>
          {t('图片尺寸', 'Size')}
          <select
            value={paint.size}
            disabled={!!job}
            onChange={(e) => edit(id, { paint: { ...paint, size: e.target.value } })}
          >
            {paintSizes.map((size) => (
              <option value={size} key={size}>
                {size.replace('x', ' × ')}
              </option>
            ))}
          </select>
        </label>
        <p>
          {enabled
            ? t(
                '只发送当前提示词、模型和尺寸。每次生成一张，可能产生费用。',
                'Only this prompt, model and size are sent. Each request generates one image and may incur charges.',
              )
            : t(
                '图像服务单独配置。现在可以先写提示词，草稿随画布保存。',
                'Configure the image service separately. Drafts are saved with the canvas.',
              )}
        </p>
        {info && (
          <div ref={feedback} className={'image-feedback ' + info.tone} role="status">
            {info.text}
          </div>
        )}
        {unknown && job ? (
          <>
            <small>
              {t('任务编号', 'Job ID')} · {job.id}
            </small>
            {confirm === 'stop' && (
              <p className="image-warn">
                {t(
                  '停止跟踪不会取消服务端任务。再次生成可能重复计费。',
                  'Stopping tracking will not cancel the job. Another request may incur a second charge.',
                )}
              </p>
            )}
            <div className="image-actions">
              <button
                className="minor"
                onClick={() => (confirm === 'stop' ? images.forget(id) : ask('stop'))}
              >
                {confirm === 'stop' ? t('确认停止跟踪', 'Confirm stop') : t('停止跟踪', 'Stop tracking')}
              </button>
              <button
                className="primary"
                onClick={() => {
                  ask(undefined)
                  void images.check(id, job.id)
                }}
              >
                <RefreshCw />
                {t('核对结果', 'Check status')}
              </button>
            </div>
          </>
        ) : job ? (
          <button className="primary" disabled>
            <LoaderCircle className="spin" />
            {t('正在生成', 'Generating')}
          </button>
        ) : !enabled ? (
          <button className="primary" onClick={setup}>
            <Settings2 />
            {t('配置图像服务', 'Set up image service')}
          </button>
        ) : full ? (
          <p>{t('已存满 50 版，请新建图像生成卡。', '50 versions saved. Create a new image card.')}</p>
        ) : other ? (
          <button className="minor" onClick={() => open({ type: 'paint', id: other.id })}>
            {t('查看进行中的图像任务', 'View the pending image job')}
          </button>
        ) : (
          <button
            className="primary image-submit"
            disabled={!paint.prompt.trim()}
            onClick={() => void images.generate(id)}
          >
            <ImagePlay />
            {current ? t('再生成一版', 'Generate another') : t('生成一张', 'Generate image')}
          </button>
        )}
      </div>
    </div>
  )
}
