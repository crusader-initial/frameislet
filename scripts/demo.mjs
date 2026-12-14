// Draw the distributable fixtures locally. No network calls or model inference.
// The working studio may already have its own media with these filenames.
import { existsSync, mkdirSync, mkdtempSync, copyFileSync, rmSync, constants } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { list } from '../shared/graph.mjs'

const dir = 'public/samples'
mkdirSync(dir, { recursive: true })
const missing = Object.values(list)
  .map((x) => x.name)
  .filter((name) => !existsSync(join(dir, name)))
if (!missing.length) process.exit(0)
const temp = mkdtempSync(join(dir, '.demo-'))
function encode(name, input, ...args) {
  const file = join(temp, name)
  const p = spawnSync(
    'ffmpeg',
    [
      '-v',
      'error',
      ...args.slice(0, args.indexOf('|')),
      '-i',
      'pipe:0',
      ...args.slice(args.indexOf('|') + 1),
      file,
    ],
    { input },
  )
  if (p.error || p.status !== 0)
    throw Error('请安装带 libx264 的 FFmpeg。' + (p.error?.message || p.stderr.toString()))
  copyFileSync(file, join(dir, name), constants.COPYFILE_EXCL)
}
const mix = (a, b, t) => a.map((v, i) => Math.round(v * (1 - t) + b[i] * t))
const rgb = (n) => [n >> 16, (n >> 8) & 255, n & 255]
function render(w, h, night, t = 0) {
  // Logical coordinates run from 0 to 1000, with a horizon at y=304.
  const out = Buffer.alloc(w * h * 3)
  const sx = w / 1000,
    sy = h / 562
  function bar(y, l, r, c) {
    const start = Math.max(0, Math.round(l * sx)),
      end = Math.min(w, Math.round(r * sx))
    if (start < end && y >= 0 && y < h) out.fill(c, (w * y + start) * 3, (w * y + end) * 3)
  }
  function poly(color, ...points) {
    const c = Buffer.from(rgb(color))
    const ys = points.map((p) => p[1] * sy)
    for (let y = Math.max(0, Math.ceil(Math.min(...ys))); y < Math.max(...ys) && y < h; y++) {
      const xs = []
      points.forEach(([x1, y1], i) => {
        const [x2, y2] = points[(i + 1) % points.length]
        const z = y / sy
        if ((y1 <= z && z < y2) || (y2 <= z && z < y1)) xs.push(x1 + ((x2 - x1) * (z - y1)) / (y2 - y1))
      })
      xs.sort((a, b) => a - b)
      for (let i = 0; i < xs.length; i += 2) bar(y, xs[i], xs[i + 1], c)
    }
  }
  function oval(x, y, a, b, color) {
    const c = Buffer.from(rgb(color))
    for (let j = Math.ceil((y - b) * sy); j < (y + b) * sy; j++) {
      const dx = a * Math.sqrt(Math.max(0, 1 - ((j / sy - y) / b) ** 2))
      bar(j, x - dx, x + dx, c)
    }
  }
  const top = rgb(night ? 0x162650 : 0x71bed1),
    end = rgb(night ? 0xeb9277 : 0xffe5b9)
  const water = Math.round(304 * sy)
  for (let y = 0; y < water; y++) bar(y, 0, 1000, Buffer.from(mix(top, end, y / water)))
  oval(650, 147, 62, 62, night ? 0xffe4b1 : 0xfff4c8)
  poly(
    night ? 0x5f5a87 : 0x91bcc0,
    [0, 280],
    [185, 75],
    [315, 206],
    [390, 139],
    [520, 244],
    [762, 98],
    [1000, 240],
    [1000, 308],
    [0, 308],
  )
  if (!night) poly(0xf3efe1, [115, 153], [185, 75], [260, 150], [192, 117], [169, 148], [178, 112])
  poly(
    night ? 0x39385f : 0x467f91,
    [0, 112],
    [110, 161],
    [262, 250],
    [335, 234],
    [488, 286],
    [570, 264],
    [679, 273],
    [890, 160],
    [1000, 166],
    [1000, 310],
    [0, 310],
  )
  poly(
    night ? 0x202548 : 0x205768,
    [0, 174],
    [121, 231],
    [215, 278],
    [406, 304],
    [594, 304],
    [808, 260],
    [1000, 202],
    [1000, 310],
    [0, 310],
  )
  if (night) {
    for (let i = 0; i < 8; i++) {
      const x = i < 4 ? i * 72 : 1000 - (i - 4) * 72,
        y = 90 + (i % 4) * 39
      poly(0x182743, [x - 40, 305], [x - 40, y], [x + 40, y], [x + 40, 305])
      poly(0x0f1a34, [x - 63, y + 5], [x - 24, y - 22], [x + 26, y - 22], [x + 65, y + 5])
      for (let k = -2; k <= 2; k++)
        poly(
          0xf6a751,
          [x + 12 * k, y + 16],
          [x + 12 * k + 6, y + 16],
          [x + 12 * k + 6, y + 38],
          [x + 12 * k, y + 38],
        )
      oval(x + 17, 272, 10, 14, 0xff724b)
      oval(x + 17, 272, 5, 12, 0xffd571)
    }
    const arch = (r, y) =>
      Array.from({ length: 61 }, (_, i) => [
        500 + r * Math.cos((i * Math.PI) / 60),
        y - r * 0.52 * Math.sin((i * Math.PI) / 60),
      ])
    poly(0x182542, ...arch(244, 320), ...arch(153, 312).reverse())
    poly(0xfba55c, ...arch(246, 316), ...arch(244, 317).reverse())
    for (let k = -4; k <= 4; k++)
      oval(500 + k * 49, 303 - Math.sqrt(244 ** 2 - (k * 49) ** 2) * 0.52, 5, 8, 0xffc160)
  }
  const bx = 420 + t * 35,
    by = 403 + Math.sin(t * 3.1) * 3
  function boat(x, y) {
    const p = (c, ...a) => poly(c, ...a.map(([u, v]) => [x + u, y + v]))
    p(0xc72e27, [-156, -74], [-84, -6], [92, -6], [159, -74], [0, -27])
    p(0xff633c, [-92, -25], [0, -126], [74, -23])
    p(0x93242b, [0, -126], [-5, -23], [78, -22])
    p(0xf44528, [-156, -74], [-78, 1], [83, 1], [159, -74], [0, -34])
    p(0xff8050, [-156, -74], [0, -34], [83, 1], [-27, -17])
    p(0xa71c2b, [159, -74], [-78, 1], [83, 1])
    p(0xdb2924, [159, -74], [-4, -1], [83, 1])
  }
  // Reflect each scan line with a travelling displacement and depth falloff.
  for (let y = water; y < h; y++) {
    const v = y / sy - 304,
      j = Math.max(0, water - 1 - Math.round(v * sy * 0.74))
    const offset = Math.round(sx * (2 + v * 0.04) * (Math.sin(v * 1.24 + t * 3) + Math.cos(v * 0.38 - t * 2)))
    const opacity = 0.65 - v * 0.0017
    const base = mix(rgb(night ? 0x374878 : 0x7cbdc1), rgb(night ? 0x101931 : 0x095e79), v / 260)
    for (let k = 0; k < w; k++) {
      const i = (w * y + k) * 3,
        q = (w * j + Math.min(w - 1, Math.max(0, k + offset))) * 3
      for (let b = 0; b < 3; b++) out[i + b] = base[b] * (1 - opacity) + opacity * out[q + b]
    }
  }
  if (!night) {
    oval(bx, by + 6, 114, 10, 0x1a6270)
    boat(bx, by)
    const l = Math.round(by * sy)
    for (let y = l + 1; y < Math.min(h, l + Math.round(109 * sy)); y++) {
      const shift = Math.round(7 * sx * Math.sin(y * 1.42 + t * 4))
      for (let k = Math.round((bx - 180) * sx); k < (bx + 180) * sx; k++) {
        const i = 3 * (w * y + k),
          j = 3 * ((l - Math.round((y - l) * 1.2)) * w + k + shift)
        if (out[j] > out[j + 1] * 1.5)
          for (let b = 0; b < 3; b++) out[i + b] = Math.round(0.59 * out[i + b] + 0.41 * out[j + b])
      }
    }
  }
  for (let i = 0; i < 120; i++) {
    const x = (i * 653.1 + Math.cos(i + 2 * t) * 11) % 1000,
      y = 309 + ((i * 91.42) % 244)
    if (!night && Math.abs(bx - x) < 180 && y < by + 4) continue
    oval(x, y, 2 + (i % 19), 0.81, night ? (i % 4 ? 0x486090 : 0xffc077) : 0xabe1d7)
  }
  return out
}
try {
  for (const name of missing) {
    if (name === 'lake.wav') {
      const sound = Buffer.alloc(5 * 44100 * 2)
      let state = 41,
        level = 0
      for (let i = 0; i < sound.length / 2; i++) {
        const t = i / 44100
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        level = 0.95 * level + 0.05 * (state / 2147483648 - 1)
        const fade = Math.min(1, t * 5, (5 - t) * 5)
        sound.writeInt16LE(
          Math.round(14500 * fade * level * (0.65 + 0.3 * Math.sin(4 * t) + 0.05 * Math.cos(24 * t))),
          i * 2,
        )
      }
      encode(name, sound, '-f', 's16le', '-ar', '44100', '-ac', '1', '|', '-c:a', 'pcm_s16le')
    } else if (name === 'motion.mp4') {
      const frames = Buffer.alloc(672 * 384 * 3 * 120)
      for (let i = 0; i < 120; i++) render(672, 384, false, i / 24).copy(frames, i * 672 * 384 * 3)
      encode(
        name,
        frames,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        '672x384',
        '-r',
        '24',
        '|',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
      )
    } else
      encode(
        name,
        render(1672, 941, name === 'canal.png'),
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        '1672x941',
        '|',
        '-frames:v',
        '1',
      )
    console.log('已生成本地示例', name)
  }
} finally {
  rmSync(temp, { recursive: true, force: true })
}
