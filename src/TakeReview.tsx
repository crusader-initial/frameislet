import { t, takeLabel } from './language'
import { useContext, useId, useState } from 'react'
import { BadgeCheck, Check, LockKeyhole, MessageSquare, Star, Undo2, UnlockKeyhole } from 'lucide-react'
import { finalizeVersion, reviewTake, TAKE_NOTE_LIMIT, type ShotVersion } from '../shared/graph.mjs'
import { Studio } from './Nodes'
import type { Info } from './model'
import './take-review.css'

type Props = {
  id: string
  previewId?: string
  preview: (id?: string) => void
}

export function TakeReview({ id, previewId, preview }: Props) {
  const { graph, takes } = useContext(Studio)
  const take = takes.get(id)
  const shown = take?.versions.find((v) => v.id === previewId) || take?.current
  const result = graph.nodes.find((n) => n.id === take?.resultId)
  if (!take || !shown || !result) return null
  return (
    <ReviewControls
      key={JSON.stringify([shown.id, take.current?.id, !!take.current?.finalized])}
      resultId={result.id}
      data={result.data}
      shown={shown}
      current={take.current}
      reset={() => preview(undefined)}
    />
  )
}

function ReviewControls({
  resultId,
  data,
  shown,
  current,
  reset,
}: {
  resultId: string
  data: Info
  shown: ShotVersion
  current?: ShotVersion
  reset: () => void
}) {
  const { edit, forkTake } = useContext(Studio)
  const noteId = useId()
  const [expanded, setExpanded] = useState<'note' | 'confirm'>()
  const reviewing = !shown.current
  const locked = !!current?.finalized
  const favoriteLabel = shown.favorite ? t('取消收藏', 'Remove favorite') : t('收藏此版', 'Add to favorites')
  function apply() {
    edit(resultId, finalizeVersion(shown.id, !shown.finalized))
    reset()
  }
  return (
    <section
      className="take-review"
      aria-label={t('选版与定稿', 'Review and finalize')}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if ((e.key === 'Escape' && expanded) || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
          e.stopPropagation()
          e.preventDefault()
          setExpanded(undefined)
        }
      }}
    >
      <div className="take-review-bar">
        <button
          type="button"
          title={t('从此版本创建试验分支', 'Create a trial from this take')}
          onClick={() => data.owner && forkTake(data.owner, shown.id)}
        >
          {t('分支', 'Branch')}
        </button>
        {reviewing && current ? (
          <button
            type="button"
            className="return-cut"
            onClick={reset}
            title={t('结束预览，返回当前成片', 'Return to current take')}
          >
            <Undo2 />
            {t('返回', 'Back')} {current.label.split(' ')[0]}
          </button>
        ) : (
          <span
            className={locked ? 'cut-locked' : ''}
            role="status"
            title={
              locked
                ? t(
                    '重新生成只会新增候选，时间线和下游引用继续使用定稿',
                    'New takes are candidates. The timeline and linked shots use the final take.',
                  )
                : t('定稿后，重新生成只会新增候选', 'Once finalized, new takes are added as candidates.')
            }
          >
            {locked && <BadgeCheck />}
            {shown.label.split(' ')[0]} {locked ? t('已定稿', 'Final') : t('使用中', 'Active')}
          </span>
        )}
        <button
          type="button"
          className="review-star"
          title={favoriteLabel}
          aria-label={favoriteLabel}
          aria-pressed={!!shown.favorite}
          onClick={() => edit(resultId, reviewTake(data, shown.id, { favorite: !shown.favorite }))}
        >
          <Star fill={shown.favorite ? 'currentColor' : 'none'} />
        </button>
        <button
          type="button"
          className={'review-note' + (shown.note ? ' has-note' : '')}
          title={shown.note || t('添加版本备注', 'Add a note to this take')}
          aria-label={t('版本备注', 'Take note')}
          aria-expanded={expanded === 'note'}
          aria-controls={expanded === 'note' ? noteId : undefined}
          onClick={() => setExpanded(expanded === 'note' ? undefined : 'note')}
        >
          <MessageSquare />
          <span>{t('备注', 'Note')}</span>
        </button>
        <button
          type="button"
          className="review-finalize"
          title={
            shown.finalized
              ? t(
                  '解除定稿后，下一次生成成功会自动采用新片',
                  'Release the final take to select the next successful render automatically.',
                )
              : t(
                  '定稿后，时间线和下游引用持续使用此版',
                  'Keep this take in the timeline and all linked shots.',
                )
          }
          onClick={() => {
            if (locked) setExpanded(expanded === 'confirm' ? undefined : 'confirm')
            else apply()
          }}
        >
          {shown.finalized ? <UnlockKeyhole /> : <LockKeyhole />}
          {shown.finalized
            ? t('解除定稿', 'Unfinalize')
            : reviewing && locked
              ? t('更换定稿', 'Replace final')
              : t('设为定稿', 'Set final')}
        </button>
      </div>
      {expanded === 'note' && (
        <div className="take-review-memo" id={noteId}>
          <textarea
            aria-label={takeLabel(shown.label) + t(' 版本备注', ' Take note')}
            value={shown.note || ''}
            autoFocus
            rows={2}
            maxLength={TAKE_NOTE_LIMIT}
            placeholder={
              t('给 ', 'Note for ') +
              takeLabel(shown.label) +
              t(
                ' 记一句，例如「表情自然，最后半秒需裁掉」',
                ' — e.g. Nice expression, trim the last half second',
              )
            }
            onChange={(e) =>
              edit(resultId, reviewTake(data, shown.id, { note: e.currentTarget.value }), true)
            }
          />
          <div>
            <small>
              {shown.note?.length || 0}/{TAKE_NOTE_LIMIT}
            </small>
            <button type="button" onClick={() => setExpanded(undefined)}>
              <Check />
              {t('完成', 'Done')}
            </button>
          </div>
        </div>
      )}
      {expanded === 'confirm' && (
        <div className="take-review-confirm">
          <p>
            {reviewing
              ? t('将 ', 'Set ') +
                takeLabel(shown.label) +
                t(
                  ' 设为新定稿，时间线和下游引用会随之更新，原版仍保留。',
                  ' as final? The timeline and linked shots will update. The previous version will remain available.',
                )
              : t('解除后仍选用 ', 'Keep ') +
                takeLabel(shown.label) +
                t('，下次生成成功时会自动采用新片。', ' selected until the next successful render?')}
          </p>
          <div>
            <button type="button" onClick={() => setExpanded(undefined)}>
              {t('取消', 'Cancel')}
            </button>
            <button type="button" className="confirm-cut" onClick={apply}>
              {reviewing ? t('确认更换', 'Replace') : t('确认解除', 'Unfinalize')}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
