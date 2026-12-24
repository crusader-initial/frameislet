import { zipSync } from 'fflate'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Only extension runtime files; never include test fixtures or page exports.
const files = ['manifest.json', 'open.js', 'popup.html', 'popup.css', 'popup.js', 'capture.js', 'transfer.js']
export function extensionBytes() {
  const entries = Object.fromEntries(
    files.map((name) => [name, readFileSync('extensions/frameislet-import/' + name)]),
  )
  return zipSync(entries, { level: 9, mtime: new Date(2000, 0, 1) })
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync('public/frameislet-import.zip', extensionBytes())
}
