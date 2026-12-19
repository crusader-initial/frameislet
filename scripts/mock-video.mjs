// Local protocol example. No model, credentials, uploads to disk or external network.
import express from 'express'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { videoProblem } from '../shared/protocols.mjs'

export function mockGateway() {
  const image = readFileSync(new URL('../public/samples/boat.png', import.meta.url)).toString('base64')
  const video = readFileSync(new URL('../public/samples/motion.mp4', import.meta.url))
  const jobs = new Map()
  const app = express()
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    if (req.headers.origin || !['localhost', '127.0.0.1'].includes(req.headers.host?.split(':')[0]))
      return res.sendStatus(403)
    next()
  })
  app.use(express.json({ limit: '24mb', inflate: false }))
  app.get('/health', (_, res) => res.json({ status: 'ok' }))
  app.get('/v1/models', (_, res) =>
    res.json({
      data: [
        { id: 'demo-video', default: true },
        {
          id: 'storyboard-mini',
          frameislet: {
            ratios: ['16:9', '9:16'],
            durations: [5, 8],
            minSteps: 4,
            maxSteps: 24,
            maxImages: 2,
            maxVideos: 0,
            maxAudio: 0,
            maxPrompt: 500,
          },
        },
      ],
    }),
  )
  app.post('/v1/images/generations', (req, res) => {
    const { model, prompt, size, n } = req.body || {}
    if (!model || !prompt || !size || n !== 1)
      return res.status(422).json({ detail: 'Expected model, prompt, size and n=1' })
    res.json({ data: [{ b64_json: image }] })
  })
  app.post(['/video/jobs', '/storyboard/jobs'], (req, res) => {
    const custom = req.path === '/storyboard/jobs'
    const raw = req.body || {}
    const {
      prompt,
      aspect_ratio: ratio,
      duration,
      steps,
      seed,
      fps,
      short_edge,
      references,
    } = custom ? { ...raw, prompt: raw.description, references: raw.images } : raw
    if (!Array.isArray(references) || references.length > 4 || fps !== 24 || short_edge !== 768)
      return res.status(422).json({ detail: 'Expected up to 4 images, 24 fps and a short edge of 768' })
    const assets = []
    for (const ref of references) {
      if (typeof ref?.label !== 'string' || typeof ref.b64_json !== 'string' || !ref.b64_json)
        return res.status(422).json({ detail: 'Each image requires label, mime and b64_json' })
      assets.push({
        id: String(assets.length),
        mime: ref.mime,
        kind: 'image',
        size: Buffer.byteLength(ref.b64_json, 'base64'),
      })
    }
    const issue = videoProblem(
      { prompt, ratio, duration, steps, seed, files: assets },
      assets,
      'frameislet-json',
    )
    if (issue) return res.status(422).json({ detail: issue })
    const id = randomUUID()
    jobs.set(id, Date.now())
    if (jobs.size > 256) jobs.delete(jobs.keys().next().value)
    res.status(202).json(custom ? { task_id: id, state: 'queued', percent: 0 } : { id, status: 'queued' })
  })
  app.get(['/video/jobs/:id', '/storyboard/jobs/:id'], (req, res) => {
    const start = jobs.get(req.params.id)
    if (!start) return res.sendStatus(404)
    const progress = Math.min(100, Math.floor((Date.now() - start) / 10))
    const status = progress === 100 ? 'completed' : 'in_progress'
    res.json(
      req.path.startsWith('/storyboard/')
        ? { task_id: req.params.id, state: status, percent: progress }
        : { status, progress },
    )
  })
  app.get(['/video/jobs/:id/content', '/storyboard/jobs/:id/content'], (req, res) => {
    if (!jobs.has(req.params.id)) return res.sendStatus(404)
    res.type('video/mp4').send(video)
  })
  app.use((err, _req, res, _next) => res.status(err.status || 400).json({ detail: 'Invalid JSON request' }))
  return app
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = mockGateway().listen(Number(process.env.MOCK_VIDEO_PORT || 4389), '127.0.0.1', () => {
    console.log('FrameIslet JSON demo · http://127.0.0.1:' + server.address().port)
  })
}
