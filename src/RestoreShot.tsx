import { useContext, useEffect, useRef, useState } from 'react'
import { ArchiveRestore, ArrowLeft, LoaderCircle } from 'lucide-react'
import { t } from './language'
import { api } from './model'
import { Studio } from './Nodes'
import { Details } from './SnapshotDiff'
import { RepairFiles, type MissingFile } from './StorageWarnings'
import type { snapshotDiff } from '../shared/snapshotDiff.mjs'
type Entry = { id: string; name: string }
type Shot = { id: string; title: string; code?: string; usage?: 'trial' | 'off' }
type Plan = {
  id: string
  token: string
  copies: number
  frozen: number
  added: boolean
  changed: boolean
  downstream: string[]
  missing?: MissingFile[]
  diff?: ReturnType<typeof snapshotDiff>['rows'][number]
}
type Props = { entry: Entry; back: () => void; load: (id: string, msg?: string) => Promise<void> }
const message = (e: unknown) =>
  e instanceof Error ? e.message : t('无法读取恢复预览', 'Could not preview this restore.')

export default function RestoreShot({ entry, back, load }: Props) {
  const { graph, flush, busy } = useContext(Studio)
  const [shots, list] = useState<Shot[]>([])
  const [params, setParams] = useState<{ projectId: string; id: string; revision: number }>()
  const [selected, choose] = useState('')
  const [q, query] = useState('')
  const [plan, setPlan] = useState<Plan>()
  const [error, report] = useState('')
  const [saving, setSaving] = useState(false)
  const [refresh, retry] = useState(0)
  const submitting = useRef(false)
  const find = q.trim().toLowerCase()
  const visible = shots.filter((s) => [s.code, s.title].join(' ').toLowerCase().includes(find))
  const id = visible.find((s) => s.id === selected)?.id || visible[0]?.id
  const active = plan?.id === id ? plan : undefined
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
      e.preventDefault()
      e.stopPropagation()
      if (!submitting.current) back()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [back])
  useEffect(() => {
    let canceled = false
    list([])
    setPlan(undefined)
    setParams(undefined)
    report('')
    void flush()
      .then(async (revision) => {
        if (canceled) return
        const body = { projectId: graph.id, id: entry.id, revision }
        const r = await api<{ shots: Shot[] }>('snapshots/shot-plan', body)
        if (!canceled) {
          list(r.shots)
          setParams(body)
        }
      })
      .catch((e) => {
        if (!canceled) report(message(e))
      })
    return () => {
      canceled = true
    }
  }, [entry.id, graph.id, refresh])
  useEffect(() => {
    if (!params) return
    let canceled = false
    report('')
    setPlan(undefined)
    if (!id) return
    void api<Plan>('snapshots/shot-plan', { ...params, shotId: id })
      .then((p) => {
        if (!canceled) setPlan(p)
      })
      .catch((e) => {
        if (!canceled) report(message(e))
      })
    return () => {
      canceled = true
    }
  }, [id, params])
  async function restore() {
    if (!params || !active?.changed || active.missing?.length || busy || submitting.current) return
    submitting.current = true
    setSaving(true)
    report('')
    try {
      if ((await flush()) !== params.revision)
        throw Error(t('画布已变化，请重新预览。', 'The canvas changed. Preview again.'))
      const result = await api<{ id: string; shotId: string }>('snapshots/restore-shot', {
        ...params,
        shotId: active.id,
        token: active.token,
      })
      const name = shots.find((s) => s.id === result.shotId)?.title || ''
      await load(
        result.id,
        t('已恢复「' + name + '」，恢复前的整集已备份。', 'Restored ' + name + '. A backup was saved first.'),
      )
    } catch (e) {
      report(message(e))
      setPlan(undefined)
    } finally {
      submitting.current = false
      setSaving(false)
    }
  }
  return (
    <section className="snap-diff shot-restore" aria-label={t('单镜恢复', 'Restore one shot')}>
      <div className="snap-diff-head">
        <button className="minor" onClick={back} disabled={saving}>
          <ArrowLeft />
          {t('返回快照', 'Back to snapshots')}
        </button>
        <strong>
          {t('单镜恢复 · ', 'Restore one shot · ')}
          {entry.name}
        </strong>
      </div>
      <p>
        {t(
          '只恢复所选镜头的提示词、引用、参数、成片选版、备注、裁切和字幕。已有镜头保留当前用途、排版和顺序。',
          'Restore this shot’s prompt, references, settings, take, notes, trims and captions. Existing shots keep their roles, layout and order.',
        )}
      </p>
      <div className="shot-restore-select">
        <input
          type="search"
          placeholder={t('筛选镜号或标题', 'Find a shot')}
          aria-label={t('筛选镜头', 'Filter shots')}
          value={q}
          disabled={saving}
          onChange={(e) => query(e.target.value)}
        />
        <select
          aria-label={t('快照中的镜头', 'Shot in snapshot')}
          value={id || ''}
          disabled={saving || !visible.length}
          onChange={(e) => choose(e.target.value)}
        >
          {!visible.length && <option value="">{t('没有匹配镜头', 'No matching shots')}</option>}
          {visible.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
              {s.usage === 'trial'
                ? t(' · 试验', ' · Trial')
                : s.usage === 'off'
                  ? t(' · 停用', ' · Muted')
                  : ''}
            </option>
          ))}
        </select>
      </div>
      {error ? (
        <p className="studio-error" role="alert">
          {error}{' '}
          <button className="minor" onClick={() => retry((n) => n + 1)}>
            {t('重新预览', 'Retry preview')}
          </button>
        </p>
      ) : !params || (id && !active) ? (
        <p className="studio-empty" role="status">
          <LoaderCircle className="spin" />
          {t('正在核对改动…', 'Checking changes…')}
        </p>
      ) : (
        active && (
          <>
            {active.diff ? (
              <>
                <p>{t('A · 当前画布　B · 恢复后', 'A · Current board　B · After restore')}</p>
                <Details key={active.id} item={active.diff} initial />
              </>
            ) : (
              <p className="studio-note">
                {active.changed
                  ? t(
                      '可见内容一致，恢复后将固定快照选版及引用。',
                      'Visible contents match. Restore to pin the saved take and references.',
                    )
                  : t('当前镜头与快照相同。', 'This shot already matches the snapshot.')}
              </p>
            )}
            {active.added && (
              <p className="studio-note">
                {t('此镜头已移除，将重新加入画布末尾。', 'This deleted shot will be appended to the board.')}
              </p>
            )}
            {(active.copies > 0 || active.frozen > 0) && (
              <p className="studio-note">
                {t(
                  '新增 ' +
                    active.copies +
                    ' 张独立参考卡。快照中的 ' +
                    active.frozen +
                    ' 条上游视频引用会固定到当时的文件，原卡不变。',
                  'Create ' +
                    active.copies +
                    ' private reference cards. Freeze ' +
                    active.frozen +
                    ' upstream video references to the saved files. Original cards stay unchanged.',
                )}
              </p>
            )}
            {active.downstream.length > 0 && (
              <p className="studio-note">
                {t(
                  '下游镜头将改接当前视频文件，保留现有输入。以后此镜头换版时它们不会自动跟随。',
                  'Downstream shots will keep their existing inputs via a fixed clip. They will stop following future takes.',
                )}{' '}
                {active.downstream.join(' · ')}
              </p>
            )}
            {!!active.missing?.length && (
              <RepairFiles missing={active.missing} recheck={() => retry((n) => n + 1)} />
            )}
            {active.changed && !active.missing?.length && (
              <p>
                {t(
                  '确认后先备份整集，再恢复此镜头。此操作不会发起生成。',
                  'A full backup is saved first. No render requests will be sent.',
                )}
              </p>
            )}
            <div className="row">
              <button className="minor" onClick={back} disabled={saving}>
                {t('取消', 'Cancel')}
              </button>
              <button
                className="primary"
                disabled={saving || !!busy || !active.changed || !!active.missing?.length}
                onClick={restore}
              >
                {saving ? <LoaderCircle className="spin" /> : <ArchiveRestore />}
                {t('确认恢复此镜', 'Restore this shot')}
              </button>
            </div>
          </>
        )
      )}
    </section>
  )
}
