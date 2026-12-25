import { useEffect, useMemo, useState } from 'react'
import { connectionLimits } from './connectionLimits'
export { connectionLimits }
import { videoDescriptor, videoLimits } from '../shared/protocols.mjs'
import { t, statusLabel } from './language'
import { shortModelName, externalVideo } from './VideoChoice'
import { api, type Connection, type Graph, type Health, type VideoChoices } from './model'

export const missingModel = t('原模型已不可用，请重新选择。', 'Model unavailable. Choose another model.')
export function displayName(c: Connection, h?: Health) {
  return shortModelName(c, c.model || h?.model || videoDescriptor(c.protocol).fallback)
}

// A pin is an opaque profile ID. A missing profile must never turn into a default upload.
export function useShotRouting(
  graph: Graph,
  receiver: Connection,
  choices: VideoChoices | undefined,
  health: Health | undefined,
  shared: boolean,
) {
  const [pinnedHealth, update] = useState<Record<string, Health>>({})
  const profileIds = [
    ...new Set(graph.nodes.flatMap((n) => (n.data.videoProfileId ? [n.data.videoProfileId] : []))),
  ]
    .filter((id) => id !== receiver?.id && choices?.items.some((c) => c.id === id))
    .sort()
    .join(',')
  useEffect(() => {
    if (!profileIds || shared || !receiver) return
    const cancel = new AbortController()
    let pending = false
    const probe = async () => {
      if (document.hidden || pending) return
      pending = true
      try {
        await Promise.all(
          profileIds.split(',').map(async (id) => {
            const result = await api<Health>(
              'health?profileId=' + encodeURIComponent(id),
              undefined,
              false,
              AbortSignal.any([cancel.signal, AbortSignal.timeout(25000)]),
            ).catch(() => ({
              ok: false,
              error: t('模型连接检查失败', 'Model check failed'),
              connection: choices?.items.find((c) => c.id === id),
            }))
            if (cancel.signal.aborted || !result.connection) return
            update((previous) => ({
              ...previous,
              [id]: { ...result, changed: result.connection?.revision !== receiver.revision },
            }))
          }),
        )
      } finally {
        pending = false
      }
    }
    void probe()
    const timer = window.setInterval(probe, 60000)
    window.addEventListener('focus', probe)
    return () => {
      cancel.abort()
      clearInterval(timer)
      window.removeEventListener('focus', probe)
    }
  }, [profileIds, receiver, choices, shared])
  return useMemo(() => {
    const healthById: Record<string, Health> = {}
    for (const [id, h] of Object.entries(pinnedHealth))
      if (h.connection?.revision === receiver?.revision && id !== receiver?.id) healthById[id] = h
    if (receiver && health) healthById[receiver.id] = health
    const profiles = new Map(choices?.items.map((c) => [c.id, c]))
    const pins = new Map(
      graph.nodes.filter((n) => n.data.videoProfileId).map((n) => [n.id, n.data.videoProfileId!]),
    )
    const resolve = (id: string) =>
      pins.has(id) ? profiles.get(pins.get(id)!) : choices?.unavailable ? undefined : receiver
    const route = (id: string) => {
      const videoConnection = resolve(id)
      const shotHealth = videoConnection && healthById[videoConnection.id]
      const error =
        !videoConnection && !shared
          ? missingModel
          : health?.changed || shotHealth?.changed
            ? t('模型配置已更新，请重新核对', 'Model settings changed. Review your choice.')
            : ''
      const model =
        error || (videoConnection ? displayName(videoConnection, shotHealth) : t('视频模型', 'Video model'))
      const prefix = pins.has(id) ? t('本镜固定', 'Pinned') : t('跟随默认', 'Default')
      const title = [
        prefix,
        model,
        videoConnection?.model !== model ? videoConnection?.model : '',
        shotHealth?.error && statusLabel(shotHealth.error),
      ]
        .filter(Boolean)
        .join(' · ')
      return {
        protocol: videoConnection?.protocol || 'h3',
        videoConnection,
        videoModel: videoConnection?.model,
        videoBase: videoConnection?.base,
        videoExternal: externalVideo(videoConnection),
        limits: videoConnection ? connectionLimits(videoConnection, shotHealth) : videoLimits(),
        model,
        selectionTitle: t('选择本镜模型', 'Choose shot model') + ' · ' + title,
        health: shotHealth,
        error,
        pinned: pins.has(id),
      }
    }
    return { healthById, resolve, route }
  }, [graph.nodes, choices, receiver, health, pinnedHealth, shared])
}
export type ShotRoute = ReturnType<typeof useShotRouting>['route']
