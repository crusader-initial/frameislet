import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  Download,
  FileArchive,
  FolderOpen,
  HardDrive,
  Import,
  LoaderCircle,
  Pause,
  Puzzle,
  RefreshCw,
  Table2,
  X,
} from 'lucide-react'
import { t } from './language'
import { openImport, importSession, sampleCSV, sampleManifest } from '../shared/importSource.mjs'
import { writePackage } from '../shared/package.mjs'
import { forLegacy } from '../shared/legacyTransfer.mjs'
import './import-center.css'

type Source = Awaited<ReturnType<typeof openImport>>
type AssetFile = { id: string; name: string; path: string; size: number; generated?: boolean }
type Plan = {
  doc: {
    graph: {
      name: string
      nodes: { data: { kind: string; title: string; shot?: { code?: string }; prompt?: string } }[]
      edges: unknown[]
    }
    media: AssetFile[]
    versions?: { sourceOnly?: boolean }[]
  }
  matches: { path: string; code: string; role: string }[]
  warnings: string[]
  missing: string[]
}
type Picked = { source: Source; plan: Plan; bindings: Record<string, string> }
type Progress = { phase: string; name?: string; index: number; count: number; bytes: number; total: number }
type Target = {
  flush: () => Promise<unknown>
  request: <T>(path: string, body?: unknown, keepalive?: boolean, signal?: AbortSignal) => Promise<T>
  load: (id: string, notice?: string) => Promise<void>
}
const formats = '.zip,.json,.csv,.png,.jpg,.jpeg,.webp,.mp4,.mov,.wav,.mp3'
const labels: Record<string, string> = {
  frameislet: 'FrameIslet',
  csv: t('分镜表', 'Storyboard'),
  generic: t('通用清单', 'Manifest'),
  files: t('素材', 'Media'),
  xiaoyunque: t('小云雀', 'Xiaoyunque'),
  libtv: 'LibTV',
  check: t('校验本地文件', 'Checking files'),
  verify: t('比对已有素材', 'Checking duplicates'),
  space: t('核对存储空间', 'Checking space'),
  upload: t('上传素材', 'Uploading'),
  uploaded: t('已处理', 'Processed'),
  commit: t('保存新画布', 'Saving canvas'),
  pack: t('打包工程', 'Packaging'),
}
function size(n: number) {
  if (n < 1024) return n + ' B'
  const unit = n < 1024 ** 2 ? 1 : n < 1024 ** 3 ? 2 : 3
  return (n / 1024 ** unit).toFixed(1) + ' ' + ['', 'KiB', 'MiB', 'GiB'][unit]
}
function saveAs(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.download = name
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
function message(error: unknown) {
  const detail = error instanceof Error ? error.message : t('操作未完成', 'Operation failed')
  if (/Failed to fetch|network error|timeout|timed out/i.test(detail))
    return t(
      '连接中断，请检查网络后继续导入。已完成的文件会复用。',
      'Connection interrupted. Check your network and resume. Completed files will be reused.',
    )
  if (/end of central directory|invalid zip/i.test(detail))
    return t('ZIP 不完整或格式有误，请检查文件后重新选择。', 'Invalid ZIP. Check the file and try again.')
  return detail
}
export default function ImportCenter({
  initial,
  target,
  close,
}: {
  initial?: File[]
  target?: Target
  close?: () => void
}) {
  const modal = useRef<HTMLDialogElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const extra = useRef<HTMLInputElement>(null)
  const [picked, preview] = useState<Picked>()
  const [error, report] = useState('')
  const [name, rename] = useState('')
  const [working, busy] = useState(false)
  const [progress, track] = useState<Progress>()
  const [ack, accept] = useState(false)
  const [legacy, compat] = useState(true)
  const [done, finished] = useState(false)
  const [capacity, quota] = useState<number | null>()
  const [drag, highlight] = useState(false)
  const [help, showHelp] = useState(false)
  const [filter, search] = useState('')
  const [editingMapping, editMapping] = useState('')
  const [paused, setPause] = useState(false)
  const files = useRef<File[]>([])
  const selection = useRef<Source | undefined>(undefined)
  const request = useRef<ReturnType<typeof importSession> | undefined>(undefined)
  const controller = useRef<AbortController | undefined>(undefined)
  const pending = useRef(false)
  const committed = useRef<string | undefined>(undefined)
  const generation = useRef(0)
  const { source, plan, bindings } = picked || {}
  const doc = plan?.doc
  const list = doc?.media || []
  const bytes = list.reduce((n, m) => n + m.size, 0)
  const shots = doc?.graph.nodes.filter((n) => n.data.kind === 'generate') || []
  const matches = plan?.matches || []
  const mediaRows = matches.length
    ? matches
    : list.map((m) => ({ path: m.name, role: t('工程素材', 'Media'), code: '' }))
  const filtered = mediaRows.filter(
    (m) => !filter || [m.path, m.code, m.role].join(' ').toLowerCase().includes(filter.toLowerCase()),
  )
  const needsAck = !!plan?.warnings.length
  const legacyLoss = !target && legacy && doc?.versions?.some((v) => v.sourceOnly)
  const change = () => {
    request.current = undefined
    setPause(false)
    committed.current = undefined
    report('')
    track(undefined)
    finished(false)
  }
  const reset = () => {
    change()
    accept(false)
    preview(undefined)
    search('')
    editMapping('')
    files.current = []
    void selection.current?.close()
    selection.current = undefined
  }
  async function inspect(batch: File[]) {
    if (!batch.length || pending.current) return
    const id = ++generation.current
    busy(true)
    report('')
    let opened: Source | undefined
    try {
      opened = await openImport(batch)
      if (generation.current !== id) {
        void opened.close()
        return
      }
      const p = opened.plan() as Plan
      reset()
      files.current = batch
      selection.current = opened
      preview({ source: opened, plan: p, bindings: {} })
      rename((p.doc.graph.name || t('新画布', 'New canvas')).slice(0, 95))
    } catch (err) {
      void opened?.close()
      if (generation.current === id) report(message(err))
    } finally {
      if (generation.current === id) busy(false)
    }
  }
  useEffect(() => {
    const el = modal.current!
    el.showModal()
    if (initial?.length) void inspect(initial)
    if (target)
      void target
        .request<{ availableBytes: number | null }>('storage/quota')
        .then((q) => quota(q.availableBytes))
        .catch(() => {})
    return () => {
      generation.current++
      controller.current?.abort()
      void selection.current?.close()
      el.close()
    }
  }, [])
  function relink(path: string, replacement: string) {
    if (!source || working) return
    const updated = { ...bindings, [path]: replacement }
    if (!replacement) delete updated[path]
    try {
      const next = source.plan(updated) as Plan
      change()
      accept(false)
      editMapping('')
      preview({ source, plan: next, bindings: updated })
    } catch (err) {
      report(message(err))
    }
  }
  async function run() {
    if (
      !source ||
      !plan ||
      pending.current ||
      working ||
      !name.trim() ||
      !doc?.graph.nodes.length ||
      (needsAck && !ack)
    )
      return
    pending.current = true
    busy(true)
    report('')
    setPause(false)
    finished(false)
    const abort = new AbortController()
    controller.current = abort
    try {
      if (!target) {
        const local = legacy ? forLegacy(doc) : structuredClone(doc)
        local.graph.name = name.trim()
        const localPaths = new Map<string, string>(local.media.map((m: AssetFile) => [m.id, m.path]))
        local.media = local.media.map(({ id, name, generated }: AssetFile) => ({ id, name, generated }))
        const blob = await writePackage(
          local,
          (m: AssetFile) => source.read(localPaths.get(m.id)!),
          (i: number, n: number) => track({ phase: 'pack', index: i, count: n, total: 0, bytes: 0 }),
        )
        saveAs(blob, name.trim().replace(/[\\/:*?"<>|]/g, '-') + '.h3.zip')
        finished(true)
      } else {
        await target.flush()
        if (!committed.current) {
          request.current ??= importSession(source, plan, name.trim())
          const send = (path: string, body?: unknown) => {
            const timeout = AbortSignal.timeout(180000)
            const signal =
              path === 'import-project'
                ? timeout
                : typeof AbortSignal.any === 'function'
                  ? AbortSignal.any([timeout, abort.signal])
                  : abort.signal
            return target.request(path, body, false, signal)
          }
          const graph = await request.current.transfer(send, track, abort.signal)
          committed.current = graph.id
        }
        await target.load(committed.current!, t('已导入新画布，原工程保留。', 'Imported into a new canvas.'))
      }
    } catch (err) {
      setPause(true)
      report(
        committed.current
          ? t('画布已保存。请重试打开，无需重新导入。', 'Canvas saved. Retry opening it.')
          : abort.signal.aborted
            ? t(
                '已暂停。点击继续将核对已传素材，并从上次完成的分片继续。',
                'Paused. Resume from the last completed chunk.',
              )
            : message(err),
      )
    } finally {
      busy(false)
      pending.current = false
      controller.current = undefined
    }
  }
  const disabled = working || !doc?.graph.nodes.length || !name.trim() || (needsAck && !ack)
  const phase = progress?.phase
  const ratio =
    progress &&
    (phase === 'commit'
      ? 1
      : phase === 'check' || phase === 'pack'
        ? progress.index / Math.max(1, progress.count)
        : progress.bytes / Math.max(1, progress.total))
  const noCancel = working && (!target || phase === 'commit' || !controller.current)
  const title = target
    ? t('导入中心', 'Import center')
    : t('帧屿 · 离线工程转换', 'FrameIslet · Offline converter')
  return (
    <dialog
      ref={modal}
      className="dialog import-center"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        if (!working) close?.()
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        highlight(false)
        if (!working && !picked) void inspect(Array.from(e.dataTransfer.files))
      }}
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!picked) highlight(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) highlight(false)
      }}
    >
      <header>
        <span>
          <Import />
          {title}
        </span>
        <div className="ic-steps">
          <b className={!doc ? 'on' : ''}>{t('1 选择来源', '1 Source')}</b>
          <i />
          <b className={doc && !working ? 'on' : ''}>{t('2 核对内容', '2 Preview')}</b>
          <i />
          <b className={working && doc ? 'on' : ''}>
            {target ? t('3 导入', '3 Import') : t('3 打包', '3 Package')}
          </b>
        </div>
        {close && (
          <button className="icon" aria-label={t('关闭', 'Close')} disabled={working} onClick={close}>
            <X />
          </button>
        )}
      </header>
      <input
        type="file"
        hidden
        multiple
        ref={picker}
        accept={formats}
        onChange={(e) => {
          void inspect(Array.from(e.target.files || []))
          e.target.value = ''
        }}
      />
      <input
        type="file"
        hidden
        multiple
        ref={(el) => {
          folder.current = el
          el?.setAttribute('webkitdirectory', '')
        }}
        onChange={(e) => {
          void inspect(Array.from(e.target.files || []))
          e.target.value = ''
        }}
      />
      <input
        type="file"
        hidden
        multiple
        ref={extra}
        accept=".png,.jpg,.jpeg,.webp,.mp4,.mov,.wav,.mp3"
        onChange={(e) => {
          if (e.target.files?.length) void inspect([...files.current, ...Array.from(e.target.files)])
          e.target.value = ''
        }}
      />
      <div className="ic-scroll">
        {!doc ? (
          <>
            <div className={'ic-drop' + (drag ? ' hovering' : '')}>
              <span className="ic-mark">{working ? <LoaderCircle className="spin" /> : <FileArchive />}</span>
              <h2>
                {working
                  ? t('读取文件中…', 'Reading files…')
                  : t('拖入工程包，或选择分镜和素材', 'Drop a project, or choose shots and media')}
              </h2>
              <p>
                {t(
                  '帧屿 .h3.zip、迁移 ZIP、通用 JSON、CSV 或多份媒体 · 合计 2 GiB 以内',
                  'FrameIslet .h3.zip, transfer ZIP, JSON, CSV or media · 2 GiB total',
                )}
              </p>
              <div className="ic-line">
                <button className="primary" disabled={working} onClick={() => picker.current?.click()}>
                  {t('选择文件', 'Choose files')}
                  <ArrowRight />
                </button>
                <button className="minor" disabled={working} onClick={() => folder.current?.click()}>
                  <FolderOpen />
                  {t('选择文件夹', 'Choose folder')}
                </button>
              </div>
            </div>
            <div className="ic-sources">
              <section>
                <h3>
                  <Puzzle />
                  {t('小云雀 / LibTV', 'Xiaoyunque / LibTV')}
                </h3>
                <p>
                  {t(
                    '在原画布用 Chrome 扩展整理可见卡片，导出迁移 ZIP，再到这里选择。',
                    'Use the Chrome extension to review visible cards and export a ZIP, then select it here.',
                  )}
                </p>
                <button className="ic-link" onClick={() => showHelp(!help)} aria-expanded={help}>
                  {t('查看扩展用法', 'Extension guide')} ›
                </button>
              </section>
              <section>
                <h3>
                  <Table2 />
                  {t('分镜表 + 素材', 'Storyboard + media')}
                </h3>
                <p>
                  {t(
                    '按镜号自动匹配。K01_角色.png 用作参考，K01_V0.mp4 为原片，V1、V2 为其他版本。',
                    'Match by shot code. K01_ref.png is a reference, K01_V0.mp4 the original, V1 and V2 other takes.',
                  )}
                </p>
                <button className="ic-link" onClick={() => saveAs(new Blob([sampleCSV]), 'storyboard.csv')}>
                  <Download />
                  {t('CSV 模板', 'CSV template')}
                </button>
              </section>
              <section>
                <h3>
                  <FileArchive />
                  {t('通用工程包', 'Generic package')}
                </h3>
                <p>
                  {t(
                    '使用 manifest.json 和本地媒体描述镜头、位置、分组与连线。可选整个文件夹。',
                    'Describe shots, layout, groups and connections using manifest.json and local media.',
                  )}
                </p>
                <button
                  className="ic-link"
                  onClick={() => saveAs(new Blob([JSON.stringify(sampleManifest, null, 2)]), 'manifest.json')}
                >
                  <Download />
                  {t('清单示例', 'JSON example')}
                </button>
              </section>
            </div>
            {help && (
              <aside className="ic-guide">
                {target && (
                  <a download href="/frameislet-import.zip">
                    <Download />
                    {t('下载 Chrome 扩展', 'Download Chrome extension')}
                  </a>
                )}
                <p>
                  {t(
                    '解压扩展包，在 chrome://extensions 开启开发者模式，点「加载已解压的扩展程序」并选择含 manifest.json 的扩展目录。打开已登录的源画布，选中要迁移的内容，点扩展图标，检查后导出。',
                    'Unzip the extension. In chrome://extensions enable developer mode and load the unpacked folder. Open the source canvas, select content, click the extension and review before export.',
                  )}
                </p>
                <p>
                  {t(
                    '仅处理有权迁移的内容。画布绘制层、未加载的卡片和受限视频可能无法读取，请在扩展里补充文件。无需提交第三方账号密码。',
                    'Only migrate content you can use. Canvas graphics, unloaded cards or restricted media may require adding files manually. No third-party credentials are needed.',
                  )}
                </p>
              </aside>
            )}
          </>
        ) : (
          <>
            <div className="ic-name">
              <span>{labels[source!.source] || 'FrameIslet'}</span>
              <input
                aria-label={t('新画布名称', 'New canvas name')}
                value={name}
                maxLength={95}
                disabled={working || !!committed.current}
                onChange={(e) => {
                  change()
                  rename(e.target.value)
                }}
              />
            </div>
            <div className="ic-metrics">
              {[
                [shots.length, t('镜头', 'Shots')],
                [doc.graph.nodes.length, t('卡片', 'Cards')],
                [doc.graph.edges.length, t('连线', 'Links')],
                [list.length, t('媒体文件', 'Media')],
                [size(bytes), t('素材总量', 'Total size')],
              ].map(([v, label]) => (
                <div key={label}>
                  <b>{v}</b>
                  <small>{label}</small>
                </div>
              ))}
            </div>
            <div className="ic-line ic-stats">
              {[/\.(png|jpe?g|webp)$/i, /\.(mp4|mov)$/i, /\.(wav|mp3)$/i].map((re, i) => (
                <span key={i}>
                  {[t('图片', 'Images'), t('视频', 'Videos'), t('音频', 'Audio')][i]}{' '}
                  {list.filter((f) => re.test(f.name)).length}
                </span>
              ))}
              {typeof capacity === 'number' && (
                <span className={capacity < bytes ? 'ic-amber' : ''}>
                  <HardDrive />
                  {t('配额剩余 ', 'Available ')}
                  {size(capacity)}
                  {capacity < bytes ? t(' · 重复文件不计入', ' · duplicates excluded') : ''}
                </span>
              )}
              {!source!.native && !working && !committed.current && (
                <button className="ic-link" onClick={() => extra.current?.click()}>
                  + {t('追加文件', 'Add files')}
                </button>
              )}
            </div>
            {plan && (
              <button
                className="ic-link"
                onClick={() =>
                  saveAs(
                    new Blob([
                      JSON.stringify(
                        {
                          name,
                          source: source?.source,
                          shots: shots.length,
                          cards: doc.graph.nodes.length,
                          links: doc.graph.edges.length,
                          files: list.length,
                          bytes,
                          matches: mediaRows,
                          missing: plan.missing,
                          warnings: plan.warnings,
                        },
                        null,
                        2,
                      ),
                    ]),
                    'import-review.json',
                  )
                }
              >
                <Download />
                {t('保存核对清单', 'Save review')}
              </button>
            )}
            {!!plan?.warnings.length && (
              <details open className="ic-warnings">
                <summary>
                  <AlertTriangle />
                  {t('请核对', 'Review')} · {plan.warnings.length}
                </summary>
                <ul>
                  {plan.warnings.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
                {Array.from(new Set([...plan.missing, ...Object.keys(bindings || {})])).map((path) => (
                  <div className="ic-bind" key={path}>
                    {path}
                    {editingMapping === path ? (
                      <select
                        aria-label={path}
                        disabled={working || !!committed.current}
                        value={bindings?.[path] || ''}
                        onChange={(e) => relink(path, e.target.value)}
                      >
                        <option value="">{t('跳过或选择替代文件', 'Skip or map to a file')}</option>
                        {source!.paths.map((path) => (
                          <option key={path}>{path}</option>
                        ))}
                      </select>
                    ) : (
                      <button
                        className="minor"
                        disabled={working || !!committed.current || !source!.paths.length}
                        onClick={() => editMapping(path)}
                      >
                        {bindings?.[path] || t('选择替代文件', 'Choose replacement')}
                      </button>
                    )}
                  </div>
                ))}
              </details>
            )}
            {bindings && !!Object.keys(bindings).length && (
              <button
                className="ic-link"
                disabled={working || !!committed.current}
                onClick={() => {
                  change()
                  accept(false)
                  preview({ source: source!, plan: source!.plan() as Plan, bindings: {} })
                }}
              >
                {t('清除手动匹配', 'Clear manual mappings')}
              </button>
            )}
            {!!shots.length && (
              <details className="ic-list" open={!list.length}>
                <summary>
                  {t('镜头与提示词', 'Shots and prompts')} · {shots.length}
                </summary>
                <div>
                  {shots.map(({ data: d }, i) => (
                    <p key={i}>
                      <b>
                        {d.shot?.code || i + 1}　{d.title}
                      </b>{' '}
                      {d.prompt}
                    </p>
                  ))}
                </div>
              </details>
            )}
            {!!mediaRows.length && (
              <section className="ic-media">
                <div className="ic-line">
                  <strong>{t('素材匹配', 'Media mapping')}</strong>
                  <input
                    type="search"
                    placeholder={t('搜索镜号、文件名或用途', 'Search media or shots')}
                    value={filter}
                    onChange={(e) => search(e.target.value)}
                  />
                </div>
                <div className="ic-table">
                  <table>
                    <thead>
                      <tr>
                        <th>{t('镜号', 'Shot')}</th>
                        <th>{t('文件', 'File')}</th>
                        <th>{t('用途', 'Role')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((m, i) => (
                        <tr key={i}>
                          <td>{m.code || '—'}</td>
                          <td>{m.path}</td>
                          <td>{m.role}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!filtered.length && <p>{t('没有匹配的文件', 'No matches')}</p>}
                </div>
              </section>
            )}
            {!target && (
              <label className="ic-agree">
                <input
                  type="checkbox"
                  checked={legacy}
                  disabled={working}
                  onChange={(e) => {
                    change()
                    compat(e.target.checked)
                  }}
                />
                {t('兼容帧屿 1.18', 'Support FrameIslet 1.18')}
                {legacyLoss &&
                  t(
                    ' · 当前选版转为 V0，其余版本保留为独立视频卡。',
                    ' · Active version becomes V0. Others become video cards.',
                  )}
              </label>
            )}
          </>
        )}
      </div>
      <div className="ic-bottom">
        {error && (
          <div className="ic-error" role="alert">
            <AlertTriangle />
            {error}
          </div>
        )}
        {done && (
          <div className="ic-ok" role="status">
            <CheckCircle2 />
            {t(
              '已开始下载。请在帧屿的画布菜单导入 .h3.zip。',
              'Download started. Import the .h3.zip from your project menu.',
            )}
          </div>
        )}
        {progress && (working || paused) && (
          <div className="ic-progress" role="status">
            <span>
              {labels[progress.phase]}{' '}
              {progress.count > 0 && progress.index > 0 ? progress.index + ' / ' + progress.count : ''}　
              {progress.name}
            </span>
            <progress value={ratio} max="1" />
            {!!progress.total && phase?.startsWith('upload') && (
              <small>
                {size(progress.bytes)} / {size(progress.total)}
              </small>
            )}
          </div>
        )}
        {needsAck && !working && (
          <label className="ic-agree">
            <input type="checkbox" checked={ack} onChange={(e) => accept(e.target.checked)} />
            {t(
              '已核对提示，允许跳过缺失项并保留其余内容',
              'I reviewed the warnings and accept missing items',
            )}
          </label>
        )}
        <footer>
          {!picked ? (
            <>
              <small>
                {target
                  ? t('确认前仅在本机预览，不上传素材。', 'Files stay local until confirmed.')
                  : t('离线处理，文件不会上传。', 'All files stay on this device.')}
              </small>
              <button
                className="minor"
                disabled={working}
                onClick={() => void inspect([new File([sampleCSV], '夜班电梯.csv')])}
              >
                {t('预览两镜示例', 'Preview example')}
              </button>
            </>
          ) : (
            <>
              <button className="minor" disabled={working} onClick={reset}>
                <ChevronLeft />
                {t('重新选择', 'Choose again')}
              </button>
              <small>
                {target
                  ? t('新建画布，保留当前工程，不触发生成。', 'Creates a new canvas. No renders.')
                  : t('仅保存到本机', 'Local download only')}
              </small>
              {working ? (
                <button className="minor" disabled={noCancel} onClick={() => controller.current?.abort()}>
                  {noCancel ? <LoaderCircle className="spin" /> : <Pause />}
                  {noCancel ? t('处理中', 'Working') : t('暂停', 'Pause')}
                </button>
              ) : (
                <button className="primary" disabled={disabled} onClick={() => void run()}>
                  {paused ? <RefreshCw /> : target ? <Import /> : <Download />}
                  {committed.current
                    ? t('重新打开', 'Reopen')
                    : !target
                      ? t('下载 .h3.zip', 'Save .h3.zip')
                      : paused
                        ? t('继续导入', 'Resume import')
                        : t('确认导入', 'Import canvas')}
                </button>
              )}
            </>
          )}
        </footer>
      </div>
    </dialog>
  )
}
