import test from 'node:test'
import assert from 'node:assert/strict'
import { trialEstimate, trialPlan } from '../shared/trials.mjs'
import { samples, defaults, template } from '../shared/graph.mjs'
import { portableProject, restoreProject, remapPackage } from '../shared/archive.mjs'
import { writePackage, readPackage } from '../shared/package.mjs'

const input = {
  ...defaults,
  prompt: '原提示词',
  files: [
    { id: 'boat', label: '图1', title: '纸船' },
    { id: 'motion', label: '视频1', title: '运镜' },
  ],
}
const variants = { prompts: [input.prompt, '替换提示词'], seeds: [0, 1, 2], parallel: 1 }

test('two prompts × three seeds yield six jobs, 30 s and no shot mutations', () => {
  const original = structuredClone(input)
  const { trials, error } = trialPlan(input, variants, samples)
  assert.equal(error, '')
  assert.equal(trials.length, 6)
  assert.equal(
    trials.reduce((sum, t) => sum + t.input.duration, 0),
    30,
  )
  assert.deepEqual(
    trials.map((t) => t.input.seed),
    [0, 1, 2, 0, 1, 2],
  )
  assert.deepEqual(
    trials.map((t) => t.cell.index),
    [0, 1, 2, 3, 4, 5],
  )
  assert.deepEqual(
    trials.map((t) => t.cell.promptIndex),
    [0, 0, 0, 1, 1, 1],
  )
  assert.equal(trials[3].input.prompt, '替换提示词')
  assert.deepEqual(input, original)
})
test('image variations replace the chosen slot only and preserve prompt, other files and base labels', () => {
  const original = structuredClone(input)
  const options = { ...variants, imageLabel: '图1', images: ['boat', 'canal'] }
  const { trials, error } = trialPlan(input, options, samples)
  assert.equal(error, '')
  assert.equal(trials.length, 12)
  assert.deepEqual(trials.at(-1).input.files, [
    { id: 'canal', label: '图1', title: '江南水巷' },
    input.files[1],
  ])
  assert.deepEqual(trials[0].input, { ...original, seed: 0 })
  assert.equal(trials[3].cell.imageIndex, 1)
  assert.deepEqual(input, original)
  assert.equal(
    trialPlan(input, { ...options, seeds: [4], prompts: [input.prompt] }, samples).trials.length,
    2,
  )
  assert.equal(trialPlan(input, { ...options, seeds: [1, 2, 3, 4, 5, 6] }, samples).trials.length, 24)
})
test('no partial jobs survive invalid prompts, missing/wrong media, oversized batches or parallelism', () => {
  const options = { ...variants, imageLabel: '图1', images: ['boat', 'canal'] }
  for (const patch of [
    { prompts: null },
    { prompts: [] },
    { prompts: ['changed'] },
    { prompts: [input.prompt, ' '] },
    { prompts: [input.prompt, input.prompt] },
    { prompts: [input.prompt, '【缺少图1】'] },
    { prompts: [input.prompt, 'a', 'b', 'c', 'd'] },
    { prompts: [input.prompt, 'a'.repeat(20001)] },
    { images: [] },
    { images: null },
    { images: ['boat', 'lake'] },
    { images: ['boat', 'gone'] },
    { images: ['canal', 'boat'] },
    { images: ['boat', 'boat'] },
    { imageLabel: undefined },
    { imageLabel: '视频1' },
    { seeds: [0, 0] },
    { seeds: [0, NaN] },
    { seeds: [-1] },
    { seeds: null },
    { parallel: 4 },
    { prompts: [input.prompt, 'a', 'b'], seeds: [1, 2, 3, 4, 5] },
    { prompts: [input.prompt], seeds: [1], images: ['boat'] },
  ]) {
    const plan = trialPlan(input, { ...options, ...patch }, samples)
    assert.ok(plan.error, JSON.stringify(patch))
    assert.deepEqual(plan.trials, [])
  }
  const bigger = samples.map((a) => (a.id === 'canal' ? { ...a, size: 32 * 1024 * 1024 } : a))
  assert.match(trialPlan(input, options, bigger).error, /大小/)
})
test('old seed-only batches still accept 2–6 unique seeds and no cell ID', () => {
  const legacy = trialPlan(input, { seeds: [1, 2], parallel: 2 }, samples)
  assert.equal(legacy.trials.length, 2)
  assert.equal(legacy.trials[0].cell, undefined)
  assert.ok(trialPlan(input, { seeds: [1], parallel: 1 }, samples).error)
})

const connection = { base: 'http://example.invalid', id: 'ours', model: 'model', protocol: 'h3' }
const sample = {
  status: 'completed',
  created: 1000,
  startedAt: 3000,
  remoteCompletedAt: 12000,
  updated: 15000,
  endpoint: connection.base,
  profileId: connection.id,
  model: connection.model,
  input,
}
test('trial budget distinguishes cumulative inference and elapsed queue time using robust matching samples', () => {
  const runs = [
    sample,
    { ...sample, updated: 16000 },
    { ...sample, updated: 17000 },
    { ...sample, updated: 900000 },
    ...[
      { model: 'other' },
      { endpoint: 'another' },
      { profileId: 'another' },
      { protocol: 'other' },
      { updated: 1000 },
      { status: 'failed' },
      { input: { ...input, duration: 10 } },
      { input: { ...input, steps: 25 } },
      { input: { ...input, ratio: '9:16' } },
      { input: { ...input, files: [] } },
    ].map((change) => ({ ...sample, ...change })),
  ]
  const estimate = trialEstimate(runs, connection, input, 6, 2)
  assert.deepEqual(estimate, {
    samples: 4,
    observed: 4,
    inferenceSeconds: 54,
    waitSeconds: 47,
    serialSeconds: 93,
  })
  assert.equal(trialEstimate(runs, connection, input, 6, 1).waitSeconds, 93)
})
test('no invented estimates for sparse or pre-timing histories', () => {
  const recent = trialEstimate([sample, sample], connection, input, 6, 1)
  assert.equal(recent.waitSeconds, undefined)
  assert.equal(recent.inferenceSeconds, undefined)
  const older = trialEstimate([sample, sample, { ...sample, startedAt: undefined }], connection, input, 6, 1)
  assert.equal(older.waitSeconds, 84)
  assert.equal(older.inferenceSeconds, undefined)
  assert.equal(trialEstimate([sample, sample, sample], undefined, input, 6, 1).samples, 0)
})

function trialArchive() {
  const graph = template({ files: ['boat.png'], prompt: input.prompt, title: '试片' })
  const { trials } = trialPlan(input, { ...variants, images: ['boat', 'canal'], imageLabel: '图1' }, samples)
  const jobs = trials.map(({ cell, input }, index) => ({
    id: 'local-job-' + index,
    queueId: 'local-group',
    videoId: 'remote-id',
    endpoint: connection.base,
    profileId: 'private-profile',
    variant: true,
    status: 'completed',
    assetId: 'motion',
    created: 200 - index,
    nodeId: graph.nodes[1].id,
    input,
    cell,
  }))
  // Include a second legacy group and an ordinary take. Leave a gap for a skipped job.
  const latest = { ...jobs[0], id: 'latest', queueId: 'legacy', cell: undefined }
  const ordinary = { ...latest, id: 'single', variant: false, queueId: undefined }
  graph.nodes[2].data.runId = jobs[1].id
  graph.nodes[2].data.finalized = true
  return portableProject(graph, samples, [...jobs.filter((_, i) => i !== 4), latest, ordinary])
}
test('ZIP round-trip remaps trial groups, file references and approved versions without local/job identifiers', async () => {
  const doc = trialArchive()
  assert.doesNotMatch(
    JSON.stringify(doc),
    /local-job|local-group|remote-id|private-profile|example\.invalid|legacy|queueId|endpoint/,
  )
  const bytes = await writePackage(doc, async (m) => new Blob([m.id]))
  const copy = await readPackage(bytes, async (m, load) => {
    assert.equal(await (await load()).text(), m.id)
    return 'fresh-' + m.id
  })
  const assets = samples.map((a) => ({ ...a, id: 'fresh-' + a.id }))
  const { restored, graph } = restoreProject(copy, assets)
  const second = restoreProject(copy, assets)
  assert.notEqual(second.restored[0].queueId, restored[0].queueId)
  assert.equal(restored.length, 13)
  assert.equal(graph.nodes[2].data.finalized, true)
  assert.equal(graph.nodes[2].data.runId, restored[1].id)
  const group = restored.filter((r) => r.queueId === restored[0].queueId)
  assert.equal(group.length, 11)
  assert.ok(
    group.every(
      (r) => r.variant && r.cell.prompt === r.input.prompt && r.cell.imageId === r.input.files[0].id,
    ),
  )
  assert.deepEqual(group.at(-1).cell, {
    index: 11,
    promptIndex: 1,
    imageIndex: 1,
    seedIndex: 2,
    prompt: '替换提示词',
    imageId: 'fresh-canal',
    imageLabel: '图1',
  })
  assert.ok(restored[11].variant && restored[11].queueId && !restored[11].cell)
  assert.notEqual(restored[11].queueId, group[0].queueId)
  assert.equal(restored[12].variant, undefined)
  assert.equal(restored[12].queueId, undefined)
  assert.ok(restored.every((r) => r.status === 'completed' && !r.endpoint && !r.videoId && !r.updated))
  const again = portableProject(graph, assets, restored)
  assert.deepEqual(
    again.versions.map((v) => v.trial),
    doc.versions.map((v) => v.trial),
  )
})
test('archive trial coordinates are validated before file writes and independently on the server', async () => {
  const patchers = [
    (v) => (v[0].trial.group = 'remote-id'),
    (v) => (v[0].trial.index = 24),
    (v) => (v[0].trial.promptIndex = 9),
    (v) => (v[0].trial.imageSlot = -1),
    (v) => (v[0].trial.imageId = 'outside'),
    (v) => (v[1].trial.index = 0),
    (v) => (v[1].trial.seedIndex = 0),
    (v) => (v[1].input.prompt = 'inconsistent axis'),
    (v) => (v[1].input.files[0].id = 'canal'),
  ]
  for (const patch of patchers) {
    const doc = trialArchive()
    patch(doc.versions)
    assert.throws(() => remapPackage(structuredClone(doc), new Map(samples.map((a) => [a.id, a.id]))), /试片/)
    assert.throws(() => restoreProject(doc, samples), /试片/)
  }
  const doc = trialArchive()
  doc.versions[1].trial.index = 0
  const bytes = await writePackage(doc, async (m) => new Blob([m.id]))
  let saved = 0
  await assert.rejects(
    () =>
      readPackage(bytes, async (m) => {
        saved++
        return m.id
      }),
    /试片/,
  )
  assert.equal(saved, 0)
  const wrong = trialArchive()
  for (const v of wrong.versions.filter((v) => v.trial?.index !== undefined)) v.trial.imageSlot = 1
  assert.throws(() => restoreProject(wrong, samples), /试片/)
})
