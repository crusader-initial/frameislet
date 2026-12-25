import { test } from 'node:test'
import assert from 'node:assert/strict'
import { videoCost, planCosts, totalVideoCost } from '../shared/videoPricing.mjs'

const seedance = {
  protocol: 'seedance',
  model: 'doubao-seedance-2-0-260128',
  base: 'https://ark.cn-beijing.volces.com',
}
const fast = { ...seedance, model: 'doubao-seedance-2-0-fast-260128' }
const mini = { ...seedance, model: 'doubao-seedance-2-0-mini-260615' }
function happywan(model = 'happywan', region = 'cn-beijing') {
  return { protocol: 'happywan', model, base: `https://ws-demo.${region}.maas.aliyuncs.com` }
}
const draft = { duration: 5, ratio: '16:9', files: [] }
const ref = { ...draft, files: [{ id: 'clip', label: '视频1' }] }
const clip = { id: 'clip', kind: 'video', duration: 2 }

test('Seedance 5 秒 16:9 各档价格与方舟示例一致，Fast 和 Mini 无高清档', () => {
  for (const [connection, prices] of [
    [seedance, ['2.31', '4.97', '12.39', '25.27']],
    [fast, ['1.86', '4.00']],
    [mini, ['1.16', '2.48']],
  ]) {
    for (const [index, resolution] of ['480p', '720p', '1080p', '4K'].entries()) {
      const quote = videoCost(connection, { ...draft, resolution }, [])
      assert.equal(quote?.amount.toFixed(2), prices[index])
    }
  }
  assert.equal(videoCost(seedance, draft, [], 3).amount, 14.904)
  assert.equal(videoCost(seedance, { ...draft, ratio: '9:16' }, []).amount, 4.968)
  assert.equal(videoCost(seedance, { ...draft, ratio: '3:4', resolution: '480P' }, []).amount, 2.2701)
})

test('Seedance 根据视频参考时长、比例和输出时长估算最低 token 用量', () => {
  for (const [connection, price] of [
    [seedance, '5.44'],
    [fast, '4.28'],
    [mini, '2.72'],
  ]) {
    const quote = videoCost(connection, ref, [clip])
    assert.equal(quote.currency, 'CNY')
    assert.equal(quote.amount.toFixed(2), price)
    assert.match(quote.detail, /最低.*194400/)
    assert.match(quote.english, /Minimum.*194400/)
  }
  assert.equal(videoCost(seedance, { ...ref, duration: 10 }, [clip]).amount, 10.2816)
  assert.equal(videoCost(seedance, { ...ref, ratio: '4:3' }, [clip]).amount, 5.4775)
  assert.equal(videoCost(seedance, ref, [{ ...clip, duration: 15 }]).amount, 12.096)
})

test('百炼按输出分辨率分开计入全部参考视频和成片，图片和音频无需计时', () => {
  const assets = [
    clip,
    { ...clip, id: 'other', duration: 2.5 },
    { id: 'img', kind: 'image' },
    { id: 'bg', kind: 'audio' },
  ]
  const input = { ...draft, files: assets.map(({ id }) => ({ id })) }
  const quote = videoCost(happywan('happywan-prime'), input, assets, 2)
  assert.equal(quote.amount, 13.86)
  assert.equal(quote.currency, 'CNY')
  assert.match(quote.detail, /4\.5.*0\.54.*0\.9.*2 条/)
  assert.match(quote.english, /4\.5.*0\.54.*0\.9.*2 outputs/)
  assert.equal(videoCost(happywan(), input, assets).amount, 5.7)
  assert.equal(videoCost(happywan(), { ...draft, resolution: '1080P' }, assets).amount, 6)
  assert.equal(videoCost(happywan(), { ...draft, resolution: '4K' }, assets), undefined)
  assert.equal(videoCost(happywan('happywan-prime'), { ...draft, resolution: '4K' }, assets).amount, 16.5)
})

test('百炼新加坡和美国专属模型使用单独价格，弗吉尼亚可选全球部署', () => {
  for (const region of ['cn-beijing', 'cn-hongkong', 'eu-central-1', 'ap-northeast-1', 'us-east-1']) {
    assert.equal(videoCost(happywan('happywan-prime', region), ref, [clip]).amount, 5.58)
  }
  assert.equal(videoCost(happywan('happywan', 'ap-southeast-1'), draft, []).amount, 3.7471)
  assert.equal(videoCost(happywan('happywan-prime', 'ap-southeast-1'), ref, [clip]).amount, 6.329232)
  assert.equal(videoCost(happywan('happywan-prime-us', 'us-east-1'), ref, [clip]).amount, 6.329232)
  assert.equal(videoCost(happywan('happywan-prime-us'), ref, [clip]), undefined)
})

test('没有可靠价格、参考视频时长或生成数量时不报价', () => {
  for (const conn of [
    undefined,
    { protocol: 'custom' },
    { ...seedance, model: 'unknown' },
    { ...seedance, base: '' },
    happywan('happywan', 'unknown'),
  ])
    assert.equal(videoCost(conn, draft, []), undefined)
  for (const conn of [seedance, happywan()]) {
    assert.equal(videoCost(conn, ref, []), undefined)
    for (const duration of [0, undefined, NaN, -1, Infinity])
      assert.equal(videoCost(conn, ref, [{ ...clip, duration }]), undefined)
    assert.equal(videoCost(conn, { ...draft, resolution: 'auto' }, []), undefined)
    assert.equal(videoCost(conn, { ...draft, duration: -1 }, []), undefined)
    assert.equal(videoCost(conn, draft, [], 0), undefined)
  }
})

test('跨模型小计只按当前组收费，仍用其他组的上游视频时长估算输入', () => {
  const source = { nodeId: 'local', expected: draft, duration: 7 }
  const target = {
    nodeId: 'external',
    expected: { ...ref, files: [{ label: '视频1' }] },
    dependsOn: ['local'],
  }
  const plan = [source, target]
  assert.equal(totalVideoCost(happywan(), [target], []), undefined)
  assert.equal(planCosts(happywan(), [target], [], 1, plan)[0].amount, 7.2)
  assert.equal(totalVideoCost(happywan(), [target], [], 2, plan).amount, 14.4)
})
