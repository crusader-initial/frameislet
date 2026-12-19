import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'

export async function mockH3() {
  const requests = []
  const state = { polls: 0, posts: 0, downloads: 0, mode: 'normal' }
  const server = createServer(async (req, res) => {
    const json = (data, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    if (req.url === '/health') return json({ status: 'healthy' })
    if (req.url === '/v1/models') return json({ data: [{ id: 'Mock H3' }] })
    if (req.method === 'POST' && req.url === '/v1/videos') {
      const form = await new Request('http://localhost/', {
        method: 'POST',
        headers: req.headers,
        body: req,
        duplex: 'half',
      }).formData()
      requests.push(form)
      state.posts++
      if (state.mode === 'disconnect') return req.socket.destroy()
      if (state.mode === 'invalid') return json({ detail: 'bad parameters' }, 422)
      state.polls = 0
      return json({ id: 'mock_' + state.posts, status: 'queued', progress: 0 })
    }
    if (req.url.endsWith('/content')) {
      state.downloads++
      if (state.mode === 'missingContent') return json({ detail: 'No video available yet' }, 404)
      res.writeHead(200, { 'content-type': 'video/mp4' })
      return res.end(readFileSync('public/samples/motion.mp4'))
    }
    if (/^\/v1\/videos\/mock_\d+$/.test(req.url)) {
      state.polls++
      if ((state.mode === 'delayedVisibility' && state.polls < 3) || state.mode === 'missingJob')
        return json({ detail: 'not found yet' }, 404)
      if (state.mode === 'failed404') return json({ status: 'failed', detail: 'remote failure' }, 404)
      if (state.mode === 'failure')
        return json({ status: 'failed', error: { message: 'sample failure' } }, 500)
      if (state.mode === 'unavailable') return json({ detail: 'temporary' }, 503)
      return json(
        state.polls === 1 || state.mode === 'waiting'
          ? { status: 'in_progress', progress: 33 }
          : { status: 'completed', progress: 100 },
      )
    }
    json({ detail: 'unknown route' }, 404)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  return {
    base,
    requests,
    state,
    close: () => {
      server.close()
      server.closeAllConnections()
    },
  }
}
