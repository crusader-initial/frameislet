// Separate route and label adapters. Only the top frame can be read. Never
// inject listeners, change the page or infer a relationship from proximity.
const adapters = [
  {
    source: 'xiaoyunque',
    name: '小云雀',
    domain: 'xiaoyunque.com',
    path: '/project',
    nodes: '[class*="canvas-node"], [class*="canvasNode"], [aria-roledescription="卡片"]',
    shot: /视频生成|生成视频|视频提示词|分镜\s*\d+|参考生视频|全参考|图生视频|文生视频|首尾帧生成/,
  },
  {
    source: 'libtv',
    name: 'LibTV',
    domain: 'liblib.tv',
    path: '/canvas',
    nodes: '[class*="storyboard-card"], [class*="canvas-item"], [aria-roledescription="镜头"]',
    shot: /视频生成|镜头描述|视频提示词|分镜描述|镜头\s*\d+|图生视频|文生视频|video generation/i,
  },
]

export function platform(url) {
  try {
    const { protocol, port, hostname, pathname, username, password } = new URL(url)
    if (protocol !== 'https:' || username || password || port) return
    return adapters.find(
      (a) =>
        (hostname === a.domain || hostname === 'www.' + a.domain) &&
        (pathname === a.path || pathname.startsWith(a.path + '/')),
    )
  } catch {
    return
  }
}

// Passed by value to chrome.scripting.executeScript in its default isolated world.
// Arguments are constructed entirely by the extension. No document URL or src
// leaves the page. Recheck both the origin and the loaded element on every read.
export async function capture({ domain, path, nodes, read }, page = window) {
  const { location, document } = page
  if (
    !['https://' + domain, 'https://www.' + domain].includes(location.origin) ||
    !(location.pathname === path || location.pathname.startsWith(path + '/'))
  )
    throw Error('请先在原标签页打开对应平台的画布。')
  const viewport = (r) =>
    r.width > 0 &&
    r.height > 0 &&
    r.right > 0 &&
    r.bottom > 0 &&
    r.left < page.innerWidth &&
    r.top < page.innerHeight
  function visible(el) {
    if (!el || el.closest('nav, aside, [role="navigation"], [aria-hidden="true"], [hidden], [inert]'))
      return false
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
      return false
    return viewport(el.getBoundingClientRect())
  }
  const position = (r) => ({ x: Math.round(r.left), y: Math.round(r.top) })
  const safeText = (s = '') =>
    s
      .replace(/(?:https?:\/\/|blob:|data:|www\.)\S+/gi, '[链接已省略]')
      .replace(/(?:authorization|cookie|api[_ -]?key|access[_ -]?token|password)\s*[:=].*/gi, '[已省略]')
      .trim()
  const common =
    '.react-flow__node, [aria-roledescription="node"], [aria-roledescription="节点"], [data-testid="canvas-node"], [aria-label="画布"] [role="group"]'
  const selector = common + ', ' + nodes
  const containers =
    '.react-flow__viewport, [aria-label="画布"], [aria-label="Canvas"], [data-testid="canvas"]'
  const items = []
  let clipped = false
  const add = (item) => {
    if (items.length < 300) items.push(item)
    else clipped = true
  }
  if (!read) {
    const selection = page.getSelection()
    if (
      selection?.rangeCount &&
      !selection.isCollapsed &&
      viewport(selection.getRangeAt(0).getBoundingClientRect())
    ) {
      const text = safeText(selection.toString())
      if (text.length > 32000) clipped = true
      if (text)
        add({
          text: text.slice(0, 32000),
          title: '',
          ...position(selection.getRangeAt(0).getBoundingClientRect()),
        })
    }
    for (const el of document.querySelectorAll(selector)) {
      if (el.parentElement?.closest(selector) || !visible(el)) continue
      if (el.querySelector('input[type="password"]')) continue
      const title = [...el.querySelectorAll('h1,h2,h3,h4,[role="heading"],[class*="title"]')].find(visible)
      const lines = [...el.querySelectorAll('textarea')].filter(visible).map((field) => field.value)
      const text = safeText([el.innerText, ...lines].filter(Boolean).join('\n'))
      if (!text) continue
      if (text.length > 32000) clipped = true
      add({
        text: text.slice(0, 32000),
        title: safeText(title?.innerText).slice(0, 200),
        ...position(el.getBoundingClientRect()),
      })
      if (items.length === 300) {
        clipped = true
        break
      }
    }
  }
  const keys = new Set()
  for (const el of document.querySelectorAll('img,video,audio')) {
    if (!visible(el) || !el.closest(selector + ', ' + containers)) continue
    const type = el.localName === 'img' ? 'image' : el.localName
    const r = el.getBoundingClientRect()
    if (type === 'image' && (!el.naturalWidth || r.width < 36 || r.height < 36)) continue
    if (type !== 'image' && !el.readyState) continue
    const src = el.currentSrc
    if (!src) continue
    // Opaque matching avoids exposing signed media paths to the preview page.
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(src))
    const key =
      type + '-' + Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('')
    if (keys.has(key)) continue
    keys.add(key)
    const url = new URL(src)
    const accessible =
      !url.username &&
      !url.password &&
      ((url.origin === location.origin && ['https:', 'blob:'].includes(url.protocol)) ||
        (url.protocol === 'data:' &&
          /^data:(?:image\/(?:png|jpeg|webp)|video\/(?:mp4|quicktime)|audio\/(?:mpeg|wav|x-wav));/i.test(
            src,
          )))
    if (!read) {
      const heading = el.closest(selector)?.querySelector('h1,h2,h3,h4,[role="heading"]')
      const title = safeText(
        el.alt || el.getAttribute('aria-label') || (visible(heading) ? heading.innerText : ''),
      ).slice(0, 160)
      add({ type, key, accessible, title, ...position(r) })
      if (items.length === 300) {
        clipped = true
        break
      }
      continue
    }
    if (read !== key || !accessible || !visible(el) || el.currentSrc !== src) continue
    // Never fetch a URL supplied by the preview. Only the visible, loaded source,
    // with neither browser credentials nor redirects, can be requested.
    try {
      const limit = 16 * 1024 * 1024
      if (src.length > limit * 1.5) return { error: '文件较大，请使用本地原件' }
      const response = await fetch(src, {
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(15000),
      })
      if (!response.ok || !response.body) throw Error()
      const mime = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase()
      const ext = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/webp': 'webp',
        'video/mp4': 'mp4',
        'video/quicktime': 'mov',
        'audio/mpeg': 'mp3',
        'audio/wav': 'wav',
        'audio/x-wav': 'wav',
      }[mime]
      if (!ext || !mime.startsWith(type + '/')) throw Error()
      const stream = response.body.getReader()
      const parts = []
      let size = 0
      for (;;) {
        const { value, done } = await stream.read()
        if (done) break
        size += value.byteLength
        if (size > limit) {
          await stream.cancel()
          return { error: '超过 16 MiB，请使用本地原件' }
        }
        parts.push(value)
      }
      if (!size) throw Error()
      const bytes = new Uint8Array(await new Blob(parts).arrayBuffer())
      const chunks = []
      for (let i = 0; i < size; i += 24576)
        chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))))
      return { ext, mime, bytes: chunks.join('') }
    } catch {
      return { error: '读取失败，请使用本地原件' }
    }
  }
  if (read) return { error: '页面已变化，请使用本地原件' }
  return { items, clipped }
}

export function interpret(adapter, item) {
  const { x, y, text, title } = item
  if (item.type) return { ...item, kind: 'media', role: 'asset' }
  if (!adapter.shot.test(text) && !/(?:提示词|Prompt)[：:]/i.test(text)) {
    return { kind: 'text', title: title || text.split('\n')[0].slice(0, 45), text, x, y }
  }
  const label = title || text.split('\n')[0]
  const code = label.match(/^([A-Z]{1,5}\d{1,5}[A-Z]?)(?:\s|[：:、·_-]|$)/i)?.[1] || ''
  const ratio = text.match(/(?:^|[\s：:·])(16:9|9:16|4:3|3:4|1:1)(?=[\s·]|$)/)?.[1]
  const duration = Number(text.match(/(?:^|[\s：:·])(\d{1,2})\s*(?:秒|s\b)/i)?.[1])
  const scene = text.match(/^场次[：:][ \t]*(.+)/m)?.[1]?.slice(0, 120)
  const line = text.match(/^(?:对白|台词)[：:][ \t]*(.+)/m)?.[1]?.slice(0, 8000)
  const prompt = text.match(/(?:视频提示词|提示词|镜头描述|分镜描述|Prompt)[：:\s]+([\s\S]+)/i)?.[1] || text
  return {
    kind: 'shot',
    code,
    title: label.slice(0, 180),
    text: prompt,
    scene,
    line,
    duration: duration || 5,
    ratio: ratio || '9:16',
    x,
    y,
  }
}
