import { Bird, Cable, Cloud, Film, Layers, ScanLine, Search, Server, Triangle, Waves, X } from 'lucide-react'
import { accountProviders } from '../shared/videoAccounts.mjs'
import { providerFor } from '../shared/providers.mjs'
import { videoDescriptor } from '../shared/protocols.mjs'
import { t } from './language'
import { msr } from './ltx'
import { usesStartupName, type Connection } from './model'
import { team } from './team'
import { spaceLabel } from './XyqCredits'

const icons: Record<string, typeof Cloud> = {
  xyq: Bird,
  happywan: Cloud,
  seedance: Triangle,
  hailuo: Waves,
  siliconflow: Layers,
  wavespeed: ScanLine,
  ltx: Film,
  self: Server,
  custom: Cable,
}
export function PlatformMark({ id }: { id: string }) {
  const Icon = icons[id] || Cloud
  return (
    <span className="pv-mark" data-provider={id}>
      <Icon aria-hidden />
    </span>
  )
}

const labels: Record<string, string> = {
  ...Object.fromEntries(accountProviders.map((p) => [p.id, t(p.name, p.english)])),
  happywan: t('阿里云百炼', 'Alibaba Cloud'),
  seedance: t('即梦 · 火山方舟', 'Volcengine Ark'),
  hailuo: t('海螺视频', 'Hailuo'),
  ltx: t('LTX 云服务', 'LTX Cloud'),
  self: t('自部署', 'Self-hosted'),
  custom: t('自定义网关', 'Custom gateway'),
}
const models = accountProviders.flatMap((p) => p.models)
export function platformOf(c: Connection) {
  const vendor = providerFor(c.protocol)
  if (vendor && c.protocol) return vendor.family || c.protocol
  return !c.external && ['h3', msr].includes(c.protocol || 'h3') ? 'self' : 'custom'
}
export const platformName = (c: Connection) => labels[platformOf(c)]
export const modelId = (c: Connection) =>
  c.model || providerFor(c.protocol)?.model || videoDescriptor(c.protocol).fallback
export function modelTitle(c: Connection) {
  // Different protocols can share a model ID, e.g. LTX image and audio.
  const match = models.find((m) => m.protocol === c.protocol && m.model === c.model)
  return match ? t(match.name, match.english) : modelId(c)
}
export function accountName(c: Connection) {
  return c.accountName || c.platformName || (usesStartupName(c) ? '' : c.name || '')
}
export function sourceLabel(c: Connection) {
  if (c.personal) return t('个人', 'Personal')
  if (team.mode !== 'team') return t('本机', 'Local')
  return c.teamVisible === false ? t('仅管理员', 'Admins only') : t('团队共享', 'Team')
}
export function identity(c: Connection, includeSpace = true) {
  const name = accountName(c)
  const info = [sourceLabel(c), name && name !== platformName(c) && name !== modelTitle(c) && name]
  if (includeSpace && c.protocol === 'xyq') info.push(spaceLabel(c))
  return info.filter(Boolean).join(' · ')
}
export const accountKey = (c: Connection) => c.accountId || c.platformId
export function matchesModel(c: Connection, filters: ModelFilters, extra?: string) {
  if (filters.platform && platformOf(c) !== filters.platform) return false
  if (filters.source && ![accountKey(c), sourceLabel(c)].includes(filters.source)) return false
  const query = filters.query?.toLowerCase().trim()
  if (!query) return true
  const vendor = providerFor(c.protocol)
  const descriptor = videoDescriptor(c.protocol)
  const terms = [
    c.name,
    modelId(c),
    modelTitle(c),
    c.protocol,
    c.base,
    c.teamName,
    c.teamId,
    platformName(c),
    accountName(c),
    sourceLabel(c),
    c.personal && t('我的账号', 'My accounts'),
    c.protocol === 'xyq' && spaceLabel(c),
    c.protocol === 'seedance' && '即梦 火山方舟 Volcengine Ark',
    c.protocol === 'happywan' && '阿里云百炼 Alibaba Model Studio',
    vendor?.service,
    vendor?.name,
    vendor?.referenceVideos && t('全模态参考', 'Mixed references'),
    vendor?.family === 'wavespeed' &&
      (vendor.maxAudio === 2 ? t('双人对白', 'Two speakers') : t('单人对白', 'One speaker')),
    vendor?.family === 'ltx' &&
      (vendor.maxAudio ? t('音频驱动', 'Audio to video') : t('图生视频', 'Image to video')),
    !vendor && descriptor.name,
    !vendor && descriptor.badge?.join(' '),
    c.protocol === msr && 'ComfyUI LTX MSR 多图与音色 images voices',
    extra,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return query.split(/\s+/).every((word) => terms.includes(word))
}

// A filter narrows the list only. The saved model is always an opaque profile ID.
export type ModelFilters = { platform?: string; source?: string; query?: string }
type Props = {
  items: Connection[]
  filters: ModelFilters
  setFilters: (next: ModelFilters) => void
}
export function PickerFilters({ items, filters, setFilters }: Props) {
  const platforms = new Map<string, number>()
  const accounts = new Map<string, Connection>()
  const sources = new Set<string>()
  let ungrouped = false
  for (const c of items) {
    const id = platformOf(c)
    platforms.set(id, (platforms.get(id) || 0) + 1)
    if (filters.platform && id !== filters.platform) continue
    sources.add(sourceLabel(c))
    const key = accountKey(c)
    if (key) accounts.set(key, c)
    else ungrouped = true
  }
  const showAccounts =
    accounts.size > 1 || (ungrouped && accounts.size > 0) || (filters.source && accounts.has(filters.source))
  const scoped = sources.size > 1 || showAccounts
  const filled = !!(filters.query || filters.source || filters.platform)
  return (
    <div className="vc-filters">
      <label className="vcs-search">
        <Search size={15} aria-hidden />
        <input
          type="search"
          aria-label={t('搜索模型', 'Search models')}
          placeholder={t('搜索模型、平台或账号', 'Search models or accounts')}
          value={filters.query || ''}
          onChange={(e) => setFilters({ ...filters, query: e.target.value })}
        />
      </label>
      {(platforms.size > 1 || scoped || filters.platform) && (
        <div className="vc-selects">
          {(platforms.size > 1 || filters.platform) && (
            <select
              aria-label={t('按平台筛选', 'Filter by platform')}
              value={filters.platform || ''}
              data-on={!!filters.platform}
              onChange={(e) => setFilters({ query: filters.query, platform: e.target.value })}
            >
              <option value="">
                {t('全部平台', 'All platforms')} · {platforms.size}
              </option>
              {[...platforms].map(([id, count]) => (
                <option key={id} value={id}>
                  {labels[id]} · {count}
                </option>
              ))}
            </select>
          )}
          {scoped && (
            <select
              aria-label={t('按来源筛选', 'Filter by source')}
              value={filters.source || ''}
              data-on={!!filters.source}
              onChange={(e) => setFilters({ ...filters, source: e.target.value })}
            >
              <option value="">{t('全部来源', 'All sources')}</option>
              {sources.size > 1 &&
                [...sources].map((source) => (
                  <option key={source} value={source}>
                    {source}
                  </option>
                ))}
              {showAccounts && (
                <optgroup label={t('按账号筛选', 'By account')}>
                  {[...accounts].map(([id, c]) => (
                    <option key={id} value={id}>
                      {sourceLabel(c)} · {accountName(c)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          )}
          {filled && (
            <button
              type="button"
              className="vc-clear"
              onClick={() => setFilters({})}
              aria-label={t('清除筛选', 'Clear filters')}
              title={t('清除筛选', 'Clear filters')}
            >
              <X />
            </button>
          )}
        </div>
      )}
    </div>
  )
}
