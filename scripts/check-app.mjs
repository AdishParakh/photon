// Opens the packaged app once, on scratch data, and checks that it really starts: node scripts/check-app.mjs <Photon.exe or Photon.app> [latex]
// With “latex” it also has Photon install its own LaTeX, which downloads about 300 MB, and waits for a finished page.
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const [given, what] = process.argv.slice(2), at = path.resolve(given ?? '.'), exe = at.endsWith('.app') ? path.join(at, 'Contents/MacOS/Photon') : at
// “native” writes short Windows names such as RUNNER~1 out in full. Watching a folder by its short name stops the whole app.
const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'photon-check-'))), latex = what === 'latex', done = (x) => console.log('ok  ' + x)
const env = { ...process.env, PHOTON_UPDATES: 'http://127.0.0.1:9/', PHOTON_DATA: path.join(dir, 'data'), PHOTON_CACHE: path.join(dir, 'cache'), PHOTON_PROJECTS: path.join(dir, 'My documents'), PORT: '5197', ...(latex ? { PHOTON_TOOLS: path.join(dir, 'tools'), PHOTON_OWN_TEX: '1', PHOTON_TEX_INSTALL: '1' } : {}) }
fs.mkdirSync(env.PHOTON_PROJECTS)
const app = await _electron.launch(fs.statSync(exe).isDirectory() ? { args: [exe], env } : { executablePath: exe, args: [], env })
let failed = false, page
try {
  page = await app.firstWindow()
  const errors = []; page.on('pageerror', (e) => errors.push(e.message))
  await page.waitForSelector('.home', { timeout: 60_000 }); done('it opens')
  const api = (method, url, body) => page.evaluate(async ([m, u, b]) => { const r = await fetch(u, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: r.status, json: await r.json().catch(() => undefined) } }, [method, url, body])
  if (latex) {
    assert.equal((await api('POST', '/api/setup', { what: 'tex' })).status, 200)
    for (let now, was; ; await page.waitForTimeout(3000)) { now = (await api('GET', '/api/setup')).json; if (now.step !== was) console.log(`    ${was = now.step}`); if (!now.running) { assert.equal(now.error, undefined); assert.ok(now.tex); break } }
    done('it installs LaTeX')
    await page.reload(); await page.waitForSelector('.home', { timeout: 60_000 }) // installed without the window's own button, so it has to be told
  }
  const p = (await api('POST', '/api/projects', { name: 'First try' })).json, file = path.join(env.PHOTON_PROJECTS, 'First try', 'main.tex')
  assert.match(fs.readFileSync(file, 'utf8'), /\\documentclass/); done('a new document is written to the disk')
  const made = await api('POST', `/api/p/${p.id}/create`, { path: 'parts/one.tex' }); assert.equal(made.status, 200)
  assert.ok((await api('GET', `/api/p/${p.id}/tree`)).json.tree.some((f) => f.path === 'parts/one.tex')); done('files inside folders are listed with /')
  await page.evaluate((id) => { location.hash = '/p/' + id }, p.id); await page.waitForSelector('.monaco-editor', { timeout: 60_000 })
  await page.locator('.view-lines').first().getByText('documentclass').first().waitFor({ timeout: 30_000 }); done('the document opens in the editor')
  if (latex) { await page.waitForSelector('.page canvas', { timeout: 180_000 }); await page.waitForFunction(() => /No errors/.test(document.querySelector('.status')?.textContent ?? ''), null, { timeout: 180_000 }); done('its page appears') }
  assert.deepEqual(errors, []); done('no errors on the page')
} catch (e) { failed = true; console.error(e); console.error('The status bar says:', await page?.locator('.status').innerText({ timeout: 2000 }).catch(() => 'nothing')); for (const f of fs.readdirSync(dir, { recursive: true }).filter((f) => /cache.*fast[\\/][^\\/]*\.log$/.test(f))) console.error(f + '\n' + fs.readFileSync(path.join(dir, f), 'latin1').slice(-3000)); await page?.screenshot({ path: process.env.PHOTON_SHOT ?? path.join(os.tmpdir(), 'photon-check-failed.png') }).catch(() => {}) }
await app.close().catch(() => {})
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
process.exit(failed ? 1 : 0)
