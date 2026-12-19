import { useState, useRef } from 'react'
import { Download, Upload } from 'lucide-react'
import { download, type VideoLimits } from './model'
import { t, statusLabel } from './language'
import { parseAdapter, sampleAdapter } from '../shared/videoLimits.mjs'
import './video-adapters.css'

type Entry = ReturnType<typeof parseAdapter>
export type AdapterAction = { action: 'add'; manifest: Entry } | { action: 'remove'; id: string }
export function CapabilitySummary({ limits, discovered }: { limits: VideoLimits; discovered: boolean }) {
  const { durations, ratios, minSteps, maxSteps, maxImages, maxVideos, maxAudio, maxReferences, maxPrompt } =
    limits
  const lastDuration = durations[durations.length - 1]
  const seconds =
    durations.length === lastDuration - durations[0] + 1 && durations.length > 1
      ? durations[0] + '–' + lastDuration
      : durations.join(' / ')
  return (
    <details className="video-caps">
      <summary>
        {discovered ? t('模型报告的能力', 'Discovered limits') : t('协议默认能力', 'Protocol defaults')} ·{' '}
        {seconds} s · {ratios.length} {t('种画幅', ratios.length === 1 ? 'ratio' : 'ratios')}
      </summary>
      <small>{ratios.join(' · ')}</small>
      <small>
        {t('推理步数', 'Steps')}{' '}
        {maxSteps === Number.MAX_SAFE_INTEGER ? '≥ ' + minSteps : minSteps + '–' + maxSteps}{' '}
        {maxPrompt < Number.MAX_SAFE_INTEGER && ' · ' + t('提示词上限 ', 'Prompt limit ') + maxPrompt}
      </small>
      <small>
        {t('参考上限', 'Reference limits')} · {t('图片', 'Images')} {maxImages} · {t('视频', 'Video')}{' '}
        {maxVideos} · {t('声音', 'Audio')} {maxAudio} · {t('共', 'Total')} {maxReferences}
      </small>
      <small>
        {discovered
          ? t(
              '已与协议上限合并。切换模型后请重新测试，已写入的镜头参数不会自动改动。',
              'Combined with protocol limits. Retest after changing models. Existing shots stay unchanged.',
            )
          : t(
              '测试连接可读取模型声明的能力。没有声明时沿用协议默认值。',
              'Test the connection to discover model limits. Protocol defaults apply when no limits are advertised.',
            )}
      </small>
    </details>
  )
}

function save(entry: Entry) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(entry, null, 2)], { type: 'application/json' }))
  download(url, entry.id + '.json')
  setTimeout(() => URL.revokeObjectURL(url), 15000)
}
export function VideoAdapters({
  items,
  disabled,
  select,
  apply,
}: {
  items: Entry[]
  disabled: boolean
  select: (id: string) => void
  apply: (action: AdapterAction) => Promise<void>
}) {
  const file = useRef<HTMLInputElement>(null)
  const [prepared, set] = useState<AdapterAction>()
  const [error, report] = useState('')
  const [message, show] = useState('')
  async function load(input: File) {
    set(undefined)
    report('')
    show('')
    try {
      if (input.size > 16384)
        throw Error(t('请使用 16 KiB 内的适配器 JSON。', 'Choose a JSON file under 16 KiB.'))
      const draft = parseAdapter(JSON.parse(await input.text()))
      set({ action: 'add', manifest: draft })
    } catch (e) {
      report(e instanceof SyntaxError ? t('无法读取 JSON 文件。', 'Cannot read JSON.') : (e as Error).message)
    }
  }
  async function confirm(change: AdapterAction) {
    report('')
    show('')
    try {
      await apply(change)
      set(undefined)
      show(
        change.action === 'add'
          ? t('已安装。请选用协议，填写服务地址并测试。', 'Installed. Choose the protocol and test your URL.')
          : t('已移除适配器。', 'Adapter removed.'),
      )
    } catch (e) {
      report((e as Error).message)
    }
  }
  return (
    <details className="adapter-tools">
      <summary>
        {t('本地协议适配器', 'Local protocol adapters')} · {items.length}
      </summary>
      <p>
        {t(
          '仅导入可信的 JSON 声明。适配器可以调整请求路径、字段名和模型限制。服务地址与密钥在连接中单独填写。',
          'Use trusted JSON only. Adapters change the request path, field names and limits. URLs and credentials stay in connection settings.',
        )}
      </p>
      <input
        ref={file}
        type="file"
        hidden
        accept=".json,application/json"
        aria-label={t('选择适配器 JSON', 'Adapter JSON')}
        onChange={(e) => {
          const input = e.target.files?.[0]
          e.target.value = ''
          if (input) void load(input)
        }}
      />
      <div className="adapter-actions">
        <button className="minor" type="button" onClick={() => save(sampleAdapter)}>
          <Download />
          {t('示例 JSON', 'Sample JSON')}
        </button>
        <button className="minor" type="button" onClick={() => file.current?.click()} disabled={disabled}>
          <Upload />
          {t('导入适配器', 'Import adapter')}
        </button>
      </div>
      {items.map((item) => (
        <div className="adapter-item" key={item.id}>
          <div>
            <b>{item.name}</b>
            <small>
              {item.codec} · {item.path}
            </small>
          </div>
          <div className="adapter-actions">
            <button type="button" onClick={() => select(item.id)}>
              {t('选用', 'Select')}
            </button>
            <button type="button" onClick={() => save(item)}>
              {t('导出', 'Export')}
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                report('')
                show('')
                set({ action: 'remove', id: item.id })
              }}
            >
              {t('移除', 'Remove')}
            </button>
          </div>
        </div>
      ))}
      {prepared && (
        <div className="adapter-stage">
          {prepared.action === 'add' ? (
            <>
              <b>{t('核对适配器', 'Review adapter')}</b>
              <pre>{JSON.stringify(prepared.manifest, null, 2)}</pre>
            </>
          ) : (
            <p>
              {t('移除适配器', 'Remove adapter')} · {prepared.id}
            </p>
          )}
          <div className="adapter-actions">
            <button
              className="minor"
              type="button"
              onClick={() => {
                set(undefined)
                report('')
              }}
            >
              {t('取消', 'Cancel')}
            </button>
            <button
              className="primary"
              type="button"
              disabled={disabled}
              onClick={() => void confirm(prepared)}
            >
              {prepared.action === 'add' ? t('确认安装', 'Install') : t('确认移除', 'Confirm removal')}
            </button>
          </div>
        </div>
      )}
      {message && (
        <p role="status" className="positive">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="warning">
          {statusLabel(error)}
        </p>
      )}
    </details>
  )
}
