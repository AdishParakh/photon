// Writes dist/web/notices.txt: the licences of the software that Photon is built with, read from what the builds really put in.
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
const web = 'dist/web', list = path.join(web, 'packages.json'), names = new Set(JSON.parse(fs.readFileSync(list, 'utf8'))), home = (f) => /^.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(f.replaceAll('\\', '/'))?.[1]
fs.rmSync(list)
const entries = ['server/main.ts', 'desktop/main.ts', 'desktop/preload.ts', ...(fs.existsSync('dist/desktop/reader.cjs') ? ['server/reader.worker.ts'] : [])]
const { metafile } = await build({ entryPoints: entries, outdir: 'nowhere', bundle: true, platform: 'node', format: 'esm', external: ['electron'], write: false, metafile: true, logLevel: 'error' })
for (const f of Object.keys(metafile.inputs)) { const n = home(f); if (n) names.add(n) }
const MIT = (who) => `MIT License\n\nCopyright (c) ${who}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`
const parts = [...names].sort((a, b) => a.localeCompare(b)).map((n) => {
  const d = path.join('node_modules', n), p = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')), files = fs.readdirSync(d).filter((f) => /^(licen[cs]e|copying|notice|thirdpartynotices)/i.test(f) && fs.statSync(path.join(d, f)).isFile()), who = typeof p.author === 'string' ? p.author : p.author?.name ?? 'its authors'
  const text = files.map((f) => fs.readFileSync(path.join(d, f), 'utf8').trim()).join('\n\n') || (p.license === 'MIT' ? MIT(/^onnxruntime/.test(n) ? 'Microsoft Corporation' : who.replace(/\s*[<(].*$/, '')) : '')
  if (!text) console.warn(`No licence text for ${n} (${p.license})`)
  return `${n} ${p.version}\nLicence: ${typeof p.license === 'string' ? p.license : p.license?.type ?? 'see below'}\n\n${text}`
})
const electron = 'node_modules/electron/dist/LICENSE'
if (fs.existsSync(electron)) parts.push(`Electron\nLicence: MIT\n\n${fs.readFileSync(electron, 'utf8').trim()}\n\nElectron includes Chromium and Node.js, whose licences come with the app in LICENSES.chromium.html.`)
fs.writeFileSync(path.join(web, 'notices.txt'), `Photon is built with this software by other people. Thank you to all of them.\n\n${parts.join(`\n\n${'-'.repeat(60)}\n\n`)}\n`)
console.log(`Licences of ${parts.length} packages written`)
