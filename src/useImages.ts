import { team } from './team'
import { useEffect, useRef, useState } from 'react'
import { uid, paintVersionLimit } from '../shared/graph.mjs'
import { settleImage, trackImage } from '../shared/imageResults.mjs'
import type { useGraph } from './useGraph'
import { api, type Asset, type ImageJob } from './model'
import type { ImageSettings } from './imageSettings'
import { t, statusLabel } from './language'

type Editing = Pick<ReturnType<typeof useGraph>, 'live' | 'graph' | 'flush' | 'reconcile'>
type Task = {
  teamWaiting?: boolean
  teamPosition?: number
  id: string
  status?: 'completed' | 'pending' | 'failed' | 'uncertain'
  error?: string
  asset?: Asset
}
type Note = { tone: 'pending' | 'issue' | 'unknown' | 'ok'; text: string; request: string }
const report = (e: unknown) =>
  e instanceof Error ? statusLabel(e.message) : t('本机连接中断', 'Local connection interrupted')

// The job is durable before its first POST. Reopening the project only performs GETs.
export function useImages(
  { graph, live, flush, reconcile }: Editing,
  initial: ImageSettings | undefined,
  notify: (text: string) => void,
  accept: (asset: Asset) => void,
) {
  const [settings, configure] = useState(initial)
  const [notes, setNotes] = useState<Record<string, Note>>({})
  const active = useRef(new Set<string>()).current
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const card = (id: string) => live.current.nodes.find((n) => n.id === id)
  const note = (id: string, request: string, tone: Note['tone'], text: string) => {
    if (!alive.current) return
    setNotes((prev) => ({ ...prev, [id]: { tone, text, request } }))
    if (tone !== 'pending') notify(text)
  }
  function clear(id: string, request: string) {
    reconcile((g) => settleImage(g, id, request))
  }
  function finish(id: string, request: string, reply: Task) {
    if (!alive.current) return
    const paint = card(id)?.data.paint
    if (reply.id !== request) {
      note(
        id,
        request,
        'unknown',
        t('返回的任务编号不符，请核对图像记录。', 'Unexpected task ID. Check the image log.'),
      )
      return
    }
    if (reply.asset?.kind === 'image') {
      const asset = reply.asset
      accept(asset)
      const attached = paint?.job?.id === request
      const existed = paint?.versions.some((v) => v.assetId === asset.id)
      reconcile((g) => settleImage(g, id, request, asset.id))
      note(
        id,
        request,
        'ok',
        !attached
          ? t('图片已存入素材库。', 'Image saved in the library.')
          : existed
            ? t('返回的图片与已有版本相同，已保留原图。', 'An identical version already exists.')
            : paint.versions.length
              ? t('新图已加入候选，当前参考图未变。', 'New candidate saved. The active image is unchanged.')
              : t('第一版已选用，可以连接视频镜头了。', 'First image selected. Connect it to a shot.'),
      )
      return
    }
    if (paint?.job?.id !== request) return
    if (reply.status === 'pending') {
      note(
        id,
        request,
        'pending',
        reply.teamWaiting
          ? t(
              '团队排队中' +
                (reply.teamPosition ? ' · 第 ' + reply.teamPosition + ' 位' : '') +
                '，尚未向图像服务提交。',
              'Team queue' +
                (reply.teamPosition ? ' · #' + reply.teamPosition : '') +
                '. Not yet sent to the image service.',
            )
          : t('本机已接收，正在等待图像服务返回。', 'Accepted locally. Waiting for the image service.'),
      )
    } else if (reply.status === 'failed') {
      clear(id, request)
      note(
        id,
        request,
        'issue',
        statusLabel(reply.error) ||
          t('图像生成失败，请核对服务。', 'Image generation failed. Check the service.'),
      )
    } else
      note(
        id,
        request,
        'unknown',
        statusLabel(reply.error) ||
          t('尚未确认结果，未重复提交。', 'Outcome unknown. No automatic resubmission.'),
      )
  }
  async function check(id: string, request: string) {
    if (active.has(request)) return
    active.add(request)
    try {
      const reply = await api<Task>('images/' + encodeURIComponent(request))
      finish(id, request, reply)
    } catch (e) {
      if (card(id)?.data.paint?.job?.id === request)
        note(id, request, 'unknown', t('结果待核对。', 'Check the result. ') + report(e))
    } finally {
      active.delete(request)
    }
  }
  const waiting = graph.nodes
    .flatMap((n) => (n.data.paint?.job && notes[n.id]?.tone !== 'unknown' ? [n.data.paint.job.id] : []))
    .join(',')
  useEffect(() => {
    const tick = () => {
      for (const n of live.current.nodes) {
        const request = n.data.paint?.job?.id
        if (!request || active.has(request)) continue
        const info = notes[n.id]
        if (info?.request === request && info.tone === 'unknown') continue
        void check(n.id, request)
      }
    }
    if (team.share || !waiting) return
    const timer = window.setInterval(tick, 3000)
    const bootstrap = window.setTimeout(tick, 250)
    return () => {
      clearInterval(timer)
      clearTimeout(bootstrap)
    }
  }, [waiting])
  async function generate(id: string) {
    const current = card(id),
      paint = current?.data.paint
    if (
      !current ||
      !paint ||
      paint.job ||
      !settings?.enabled ||
      !paint.prompt.trim() ||
      paint.versions.length >= paintVersionLimit
    )
      return
    if (active.size || live.current.nodes.some((n) => n.data.paint?.job)) {
      return notify(t('请先核对进行中的图像任务。', 'Check the pending image job first.'))
    }
    const job: ImageJob = { id: uid(), model: settings.model, prompt: paint.prompt.trim(), size: paint.size }
    const request = job.id
    active.add(request)
    reconcile((g) => trackImage(g, id, job))
    note(id, request, 'pending', t('正在保存输入，尚未发送。', 'Saving inputs before sending.'))
    let sent = false
    try {
      await flush()
      if (!alive.current || card(id)?.data.paint?.job?.id !== request) {
        if (alive.current) clear(id, request)
        return
      }
      note(
        id,
        request,
        'pending',
        t(
          '已向本机提交。可以关闭面板，图片完成后会回到这张卡。',
          'Sent locally. You can close this panel while the image is generated.',
        ),
      )
      sent = true
      const result = await api<Task>('images', {
        id: request,
        prompt: job.prompt,
        size: job.size,
        revision: settings.revision,
      })
      finish(id, request, result)
    } catch (e) {
      if (!alive.current) return
      const status = (e as { status?: number }).status
      if (!sent || (status && status >= 400 && status < 500 && status !== 408)) {
        clear(id, request)
        note(id, request, 'issue', t('本次未提交。', 'Not submitted. ') + report(e))
      } else {
        active.delete(request)
        await check(id, request)
      }
    } finally {
      active.delete(request)
    }
  }
  function forget(id: string) {
    const job = card(id)?.data.paint?.job
    if (!job || active.has(job.id) || notes[id]?.tone !== 'unknown') return
    clear(id, job.id)
    note(
      id,
      job.id,
      'issue',
      t('已停止跟踪，未向服务发送取消或重试。', 'Tracking stopped. No cancel or retry sent.'),
    )
  }
  const labels: Record<string, string> = {}
  for (const [id, n] of Object.entries(notes))
    labels[id] =
      n.tone === 'unknown'
        ? t('待核对', 'Check')
        : n.tone === 'pending'
          ? t('生成中', 'Working')
          : n.tone === 'issue'
            ? t('查看提示', 'Details')
            : t('查看版本', 'Versions')
  return { settings, configure, notes, labels, generate, check, forget }
}
