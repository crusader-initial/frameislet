// Separate route and label adapters. Only the top frame can be read. Never
// inject listeners, change the page or guess media links from proximity.
const adapters = [
  {
    source: 'xiaoyunque',
    name: '小云雀',
    domain: 'xiaoyunque.com',
    path: '/project',
    nodes:
      '[data-node-type^="biz/"], [data-type^="biz/"], [class*="canvas-node"], [class*="canvasNode"], [aria-roledescription="卡片"]',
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
  // The project canvas is a React Flow diagram. Read only rendered node metadata.
  // No React state, signed URL or plain node identifier leaves the source page.
  const xyq = domain === 'xiaoyunque.com'
  function nodeType(el) {
    if (!xyq || !el) return ''
    const marker = [
      el.getAttribute?.('class'),
      el.getAttribute?.('data-node-type'),
      el.getAttribute?.('data-type'),
    ].join(' ')
    return (
      /(?:^|\s)(?:react-flow__node-)?biz\/(image|video|audio|text)(?=\s|$)/.exec(marker)?.[1] ||
      (/(?:^|\s)react-flow__node-group(?=\s|$)/.test(marker) ? 'group' : '')
    )
  }
  async function opaque(s) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
    return Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('')
  }
  const candidates = [...document.querySelectorAll(selector)]
  const typed = new Map()
  const groups = []
  if (xyq) {
    const params = new URLSearchParams(location.search)
    const scope = [params.get('projectId'), params.get('canvasId')]
    for (const el of candidates) {
      const kind = nodeType(el)
      if (read && !read.startsWith(kind + '-')) continue
      if (!kind || !visible(el) || el.querySelector('input[type="password"]')) continue
      if (el.parentElement?.closest('.react-flow__node:not(.react-flow__node-group)')) continue
      const bounds = el.getBoundingClientRect()
      if (kind === 'group') {
        const name = safeText(el.innerText).split('\n')[0].trim().slice(0, 80)
        if (name) groups.push({ bounds, name })
        continue
      }
      const lines = safeText(read ? '' : el.innerText)
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
      const name =
        lines.find(
          (line) =>
            !/^(上传|资源库|上传视频|上传图片|从资源库选择|重新上传|选择文件|点击上传|添加素材|替换|下载|预览|播放|暂停|重试)$/.test(
              line,
            ),
        ) || ''
      const title = name.slice(0, 180)
      const id =
        el.getAttribute('data-id') ||
        el.getAttribute('data-node-id') ||
        el.querySelector('[data-canvas-node-id]')?.getAttribute('data-canvas-node-id')
      const nodeKey = id ? await opaque(JSON.stringify([...scope, id])) : undefined
      const emptySlot =
        kind === 'video' &&
        !el.querySelector('video,.xyq-video-node-static-cover-image,.xyq-video-node-static-cover') &&
        (lines.includes('上传') || !!el.querySelector('.xyq-video-node-input'))
      typed.set(el, { kind, bounds, title, nodeKey, lines, emptySlot })
    }
  }
  function groupFor(r) {
    // Only assign an unambiguous containing frame, never the closest shot.
    const matches = groups.filter(
      ({ bounds: g }) =>
        r.left >= g.left - 0.5 &&
        r.right <= g.right + 0.5 &&
        r.top >= g.top - 0.5 &&
        r.bottom <= g.bottom + 0.5,
    )
    return matches.length === 1 ? matches[0].name : undefined
  }
  const locator = (el) => el?.closest?.('.react-flow__node,[data-node-type^="biz/"],[data-type^="biz/"]')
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
    for (const el of candidates) {
      if (nodeType(el) === 'group') continue
      const entry = typed.get(el)
      if (entry) {
        const { kind, bounds, title, nodeKey, lines } = entry
        if (kind === 'audio' || kind === 'image') continue
        const meta = { nodeKey, group: groupFor(bounds), ...position(bounds) }
        if (kind === 'text') {
          const editor = el.querySelector('.xyq-text-node-editor')
          const text = safeText((editor && visible(editor) && editor.innerText) || el.innerText)
          if (!text) continue
          if (text.length > 32000) clipped = true
          add({ ...meta, title, text: text.slice(0, 32000), nodeKind: kind })
        } else {
          const field = [...el.querySelectorAll('textarea,[contenteditable="true"][class*="prompt" i]')].find(
            visible,
          )
          const prompt = safeText(
            field?.value ||
              field?.innerText ||
              lines.join('\n').match(/(?:视频提示词|提示词|Prompt)[：:\s]+([\s\S]+)/i)?.[1] ||
              '',
          )
          if (prompt.length > 32000) clipped = true
          add({
            ...meta,
            title: title || '视频镜头',
            text: prompt.slice(0, 32000),
            nodeKind: kind,
            emptySlot: entry.emptySlot,
          })
        }
        continue
      }
      if (nodeType(el) || el.parentElement?.closest(selector) || !visible(el)) continue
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
    }
  }
  const keys = new Set()
  const found = new Set()
  const limit = 16 * 1024 * 1024
  async function encoded(blob, ext, mime) {
    if (!blob?.size || blob.size > limit) return { error: '文件为空或超过 16 MiB，请使用本地原件' }
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const chunks = []
    for (let i = 0; i < bytes.length; i += 24576)
      chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))))
    return { ext, mime, bytes: chunks.join('') }
  }
  for (const el of document.querySelectorAll('img,video,audio')) {
    if (!visible(el) || !el.closest(selector + ', ' + containers)) continue
    const root = locator(el)
    const entry = typed.get(root)
    if (!entry && nodeType(root)) continue
    const type = el.localName === 'img' ? 'image' : el.localName
    const r = el.getBoundingClientRect()
    // In a zoomed-out canvas a full-size reference is only a few screen pixels.
    // A video cover is never a standalone image or the bytes of an MP4.
    if (entry) {
      if (type !== entry.kind || el.closest('button,[role="button"],[role="toolbar"]')) continue
      if (type === 'image' && (el.naturalWidth < 36 || el.naturalHeight < 36)) continue
    } else if (type === 'image' && (!el.naturalWidth || r.width < 36 || r.height < 36)) continue
    if (type !== 'image' && !el.readyState && !entry) continue
    const src = el.currentSrc || (entry && (el.src || el.querySelector?.('source[src]')?.src))
    if (!src) continue
    let url
    try {
      url = new URL(src)
    } catch {
      continue
    }
    const key = type + '-' + (await opaque((entry?.nodeKey || '') + '\n' + src))
    if (keys.has(key)) continue
    keys.add(key)
    found.add(root)
    const allowed = !url.username && !url.password
    // An anonymous CORS image can be copied from the existing, origin-clean bitmap.
    // Never request a CDN URL, add host permissions, or export credentials.
    const bitmap =
      allowed &&
      entry?.kind === 'image' &&
      url.protocol === 'https:' &&
      url.origin !== location.origin &&
      el.crossOrigin === 'anonymous' &&
      el.currentSrc === src &&
      el.naturalWidth > 0 &&
      el.naturalHeight > 0
    const accessible =
      allowed &&
      (bitmap ||
        (url.origin === location.origin && ['https:', 'blob:'].includes(url.protocol)) ||
        (url.protocol === 'data:' &&
          /^data:(?:image\/(?:png|jpeg|webp)|video\/(?:mp4|quicktime)|audio\/(?:mpeg|wav|x-wav));/i.test(
            src,
          )))
    if (!read) {
      const heading = el.closest(selector)?.querySelector('h1,h2,h3,h4,[role="heading"]')
      const title = safeText(
        entry?.title ||
          el.alt ||
          el.getAttribute('aria-label') ||
          (visible(heading) ? heading.innerText : ''),
      ).slice(0, 180)
      add({
        type,
        key,
        accessible: !!accessible,
        title,
        ...position(r),
        nodeKey: entry?.nodeKey,
        group: entry && groupFor(entry.bounds),
        ...(bitmap
          ? {
              previewSize: el.naturalWidth + ' × ' + el.naturalHeight,
              hint: '页面图片 · ' + el.naturalWidth + ' × ' + el.naturalHeight + ' 像素，可替换为本地原图',
            }
          : {}),
        ...(entry?.kind === 'video' ? { ownerKey: entry.nodeKey, role: 'original' } : {}),
      })
      continue
    }
    if (
      read !== key ||
      !accessible ||
      !visible(el) ||
      (el.currentSrc || el.src || el.querySelector?.('source[src]')?.src) !== src
    )
      continue
    if (bitmap) {
      try {
        if (
          el.naturalWidth * el.naturalHeight > 16 * 1024 * 1024 ||
          Math.max(el.naturalWidth, el.naturalHeight) > 16384
        )
          return { error: '图片尺寸过大，请补充本地原件' }
        const canvas = document.createElement('canvas')
        canvas.width = el.naturalWidth
        canvas.height = el.naturalHeight
        canvas.getContext('2d').drawImage(el, 0, 0)
        const file = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
        return await encoded(file, 'png', 'image/png')
      } catch {
        return { error: '浏览器未允许复制这张图片，请补充本地原件' }
      }
    }
    // Never fetch a URL supplied by the preview. Only the visible, loaded source,
    // with neither browser credentials nor redirects, can be requested.
    try {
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
      return await encoded(new Blob(parts), ext, mime)
    } catch {
      return { error: '读取失败，请使用本地原件' }
    }
  }
  if (read) return { error: '页面已变化或该素材不允许读取，请补充本地原件' }
  for (const [el, entry] of typed) {
    const { kind: type, title, bounds, nodeKey, emptySlot } = entry
    // 'Upload / Library' is the empty video input, not a missing exported clip.
    if (found.has(el) || type === 'text' || emptySlot) continue
    const key = type + '-slot-' + (nodeKey || (await opaque(type + '\n' + title)))
    const hint =
      type === 'video'
        ? '当前仅有封面或标题。可在原页加载视频后重读，或补充 MP4 原片。'
        : '当前只有素材卡，放大并等待加载后重读，或补充本地原件。'
    add({
      type,
      key,
      nodeKey,
      accessible: false,
      placeholder: true,
      hint,
      title,
      ...position(bounds),
      group: groupFor(bounds),
      ...(type === 'video' ? { role: 'original', ownerKey: nodeKey } : {}),
    })
  }
  return { items, clipped }
}

// A single text node may contain the cue sheet for a whole group. Only copy
// explicit shot headings with matching identifiers and a unique duration.
// Keep the source card, and never use generic button labels as a prompt.
function codeIn(label) {
  return label.match(/^([A-Z]{1,5}\d{1,5}[A-Z]?)(?:\s|[：:、·_-]|$)/i)?.[1] || ''
}
export function interpretAll(adapter, items) {
  const rows = items.map((item) => interpret(adapter, item))
  if (adapter.source !== 'xiaoyunque') return rows
  const entries = new Map()
  const indexKey = (r, c) => JSON.stringify([r.group, c.toUpperCase()])
  for (const r of rows) {
    if (r.kind !== 'text' || !r.group || r.nodeKind !== 'text') continue
    const lines = r.text
      .split(/\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    for (const [i, line] of lines.entries()) {
      const match = /^([a-z]{1,5}\d{1,5}[a-z]?)\s+(.{1,160}?)\s+(\d{1,2})\s*(?:秒|s)$/i.exec(line)
      if (!match) continue
      const key = indexKey(r, match[1])
      const next = lines[i + 1] || ''
      const dialogue = !codeIn(next) && /[「“]|^(?:对白|台词)[：:]/.test(next) ? next.slice(0, 8000) : ''
      entries.set(key, entries.has(key) ? null : { duration: Number(match[3]), line: dialogue })
    }
  }
  const counts = new Map()
  for (const r of rows)
    if (r.kind === 'shot' && r.code) {
      const key = indexKey(r, r.code)
      counts.set(key, (counts.get(key) || 0) + 1)
    }
  for (const r of rows) {
    if (r.kind !== 'shot' || r.nodeKind !== 'video' || !r.group || !r.code) continue
    const key = indexKey(r, r.code)
    const info = entries.get(key)
    if (!info || counts.get(key) !== 1 || info.duration < 1 || info.duration > 15) continue
    if (!r.line && info.line) r.line = info.line
    if (!r.text) r.duration = info.duration
    r.cue = true
  }
  return rows
}

export function interpret(adapter, item) {
  const { x, y, text, title, nodeKind, nodeKey, group } = item
  if (item.type) return { ...item, kind: 'media', role: item.role || 'asset' }
  if (
    nodeKind === 'text' ||
    (nodeKind !== 'video' && !adapter.shot.test(text) && !/(?:提示词|Prompt)[：:]/i.test(text))
  ) {
    return {
      kind: 'text',
      title: title || text.split('\n')[0].slice(0, 45),
      text,
      x,
      y,
      nodeKey,
      nodeKind,
      group,
    }
  }
  const label = title || text.split('\n')[0]
  const code = codeIn(label)
  const ratio = text.match(/(?:^|[\s：:·])(16:9|9:16|4:3|3:4|1:1)(?=[\s·]|$)/)?.[1]
  const duration = Number(text.match(/(?:^|[\s：:·])(\d{1,2})\s*(?:秒|s\b)/i)?.[1])
  const scene = text.match(/^场次[：:][ \t]*(.+)/m)?.[1]?.slice(0, 120)
  const line = text.match(/^(?:对白|台词)[：:][ \t]*(.+)/m)?.[1]?.slice(0, 8000)
  const prompt = text.match(/(?:视频提示词|提示词|镜头描述|分镜描述|Prompt)[：:\s]+([\s\S]+)/i)?.[1] || text
  return {
    kind: 'shot',
    code,
    nodeKind,
    nodeKey,
    group,
    emptySlot: item.emptySlot,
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
