export type TeamUser = { id: string; username: string; role: 'admin' | 'member'; disabled: boolean }
export type Share = {
  id: string
  projectId: string
  name: string
  owner: string
  permission: 'view' | 'edit'
}
type Current = { mode: 'personal' | 'team'; user: TeamUser | null; scope: string; share?: Share }
export const team: Current = { mode: 'personal', user: null, scope: '' }
export function workspaceKey(key: string) {
  return team.user ? 'frameislet:' + team.user.id + ':' + (team.share?.id || 'mine') + ':' + key : key
}
let exiting = false
function exitSharedOrSession(sharedOnly = false) {
  if (exiting) return
  exiting = true
  if (sharedOnly) location.replace('/')
  else location.reload()
}
export async function teamFetch(path: string, init: RequestInit = {}) {
  if (team.mode !== 'team') return fetch(path, init)
  const headers = new Headers(init.headers)
  if (team.scope) headers.set('X-FrameIslet-Scope', team.scope)
  if (team.share && !path.startsWith('/api/team/')) headers.set('X-FrameIslet-Share', team.share.id)
  const response = await fetch(path, { ...init, headers, cache: 'no-store', credentials: 'same-origin' })
  if (response.headers.has('X-FrameIslet-Share-Expired')) exitSharedOrSession(true)
  if (response.status === 401 && team.user && path !== '/api/team/password' && path !== '/api/team/login') {
    // A provider may reject a connection test too. Only leave on session expiry.
    const auth = await session()
    if (!auth.user || auth.scope !== team.scope) exitSharedOrSession()
  }
  return response
}
async function session(): Promise<Current> {
  const r = await fetch('/api/team/session', { cache: 'no-store', credentials: 'same-origin' })
  if (!r.ok) throw Error('无法获取团队登录状态 / Could not load session')
  return r.json()
}
let started = false
export async function initTeam() {
  if (!document.querySelector('meta[name="frameislet-mode"][content="team"]')) return
  const current = await session()
  if (current.mode !== 'team') throw Error('请刷新页面，检查服务模式 / Refresh and check the deployment mode')
  Object.assign(team, current, { share: undefined })
  if (!team.user) return
  const shareId = new URLSearchParams(location.search).get('share')
  if (shareId) {
    const r = await teamFetch('/api/team/shares')
    if (!r.ok) throw Error('共享画布加载失败 / Cannot load shared canvas')
    const data: { incoming: Share[] } = await r.json()
    const share = data.incoming.find((s) => s.id === shareId)
    if (!share) {
      history.replaceState(null, '', '/')
    } else team.share = share
  }
  if (started) return
  started = true
  let checking = false
  const check = async () => {
    if (checking || exiting) return
    checking = true
    try {
      const next = await session()
      if (!next.user || next.scope !== team.scope) {
        exitSharedOrSession()
        return
      }
      if (team.share) {
        const r = await teamFetch('/api/team/shares')
        if (r.ok && !(await r.json()).incoming.some((s: Share) => s.id === team.share?.id))
          exitSharedOrSession(true)
      }
    } catch {
      /* Retain pending edits during an ordinary network interruption. */
    } finally {
      checking = false
    }
  }
  window.setInterval(() => void check(), 20000)
  window.addEventListener('focus', check)
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) void check()
  })
}
