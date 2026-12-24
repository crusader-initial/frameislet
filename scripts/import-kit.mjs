import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { build } from 'vite'
import { zipSync, strToU8 } from 'fflate'
import { extensionBytes } from './extension.mjs'
import { sampleCSV, sampleManifest } from '../shared/importSource.mjs'

const built = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    target: 'es2022',
    rollupOptions: { input: 'src/OfflineImport.tsx', output: { format: 'iife', inlineDynamicImports: true } },
  },
})
const scripts = built.output.filter((f) => f.type === 'chunk')
const css = built.output.filter((f) => f.type === 'asset' && f.fileName.endsWith('.css'))
if (scripts.length !== 1 || css.length !== 1 || built.output.length !== 2) throw Error('离线版必须为单文件')
const html =
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'\">" +
  '<title>帧屿 · 离线工程转换</title><style>' +
  css[0].source +
  '</style></head><body><div id="root"></div><script>' +
  scripts[0].code.replace(/<\/script/gi, '<\\/script') +
  '</script></body></html>'
const dir = 'output/release/'
mkdirSync(dir, { recursive: true })
const version = JSON.parse(readFileSync('package.json')).version
const kit = {
  'FrameIslet.html': strToU8(html),
  'frameislet-import.zip': extensionBytes(),
  'storyboard.csv': strToU8(sampleCSV),
  'examples/manifest.json': strToU8(JSON.stringify(sampleManifest, null, 2)),
  'README.md': readFileSync('docs/IMPORT.md'),
  'EXTENSION.md': readFileSync('extensions/frameislet-import/README.md'),
  LICENSE: readFileSync('LICENSE'),
}
for (const pkg of ['react', 'react-dom', 'scheduler', 'lucide-react', '@noble/hashes', '@zip.js/zip.js']) {
  const license = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENSE.TXT', 'LICENSE-MIT'].find((file) => {
    try {
      readFileSync('node_modules/' + pkg + '/' + file)
      return true
    } catch {
      return false
    }
  })
  if (!license) throw Error('Missing license for ' + pkg)
  kit['licenses/' + pkg.replace('/', '-') + '.txt'] = readFileSync('node_modules/' + pkg + '/' + license)
}
const name = 'frameislet-' + version + '-import-kit.zip'
const bytes = zipSync(kit, { level: 9, mtime: new Date(2000, 0, 1) })
const checksum = createHash('sha256').update(bytes).digest('hex') + '  ' + name
writeFileSync(dir + name, bytes)
writeFileSync(dir + name + '.sha256', checksum + '\n')
console.log(dir + name + ' · ' + bytes.length + ' bytes\n' + checksum)
writeFileSync(dir + 'FrameIslet.html', html)
writeFileSync(dir + 'frameislet-import.zip', kit['frameislet-import.zip'])
