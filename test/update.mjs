// Lets a packaged Photon update itself for real, from a pretend release on this computer, over a connection that breaks halfway:
//   node test/update.mjs <Photon.app, or the folder with Photon.exe in it> [quit]
// With “quit”, the person just quits Photon and opens it again later, and doesn't press Restart now.
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
const win = process.platform === 'win32', from = path.resolve(process.argv[2]), dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'photon-up-'))), done = (x) => console.log('ok  ' + x), nap = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (f, what, s = 90) => { for (const end = Date.now() + s * 1000; Date.now() < end; await nap(250)) { const v = await Promise.resolve().then(f).catch(() => {}); if (v) return v } throw new Error('never happened: ' + what) }
const copy = (a, b) => (win ? fs.cpSync(a, b, { recursive: true }) : execFileSync('ditto', ['--norsrc', '--noextattr', '--noqtn', a, b]))
const exe = (a) => (win ? path.join(a, 'Photon.exe') : path.join(a, 'Contents/MacOS/Photon')), asar = (a) => path.join(a, win ? 'resources/app.asar' : 'Contents/Resources/app.asar')
const now = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version, next = '9' + now.slice(1), says = (a) => fs.readFileSync(asar(a)).includes(`"version": "${next}"`)
// The new one is the same app calling itself by a later number of the same length.
const home = path.join(dir, 'Apps'), mine = path.join(home, win ? 'Photon here' : 'Photon.app'), pack = path.join(dir, win ? 'Photon for Windows' : 'Photon for Mac'), later = win ? pack : path.join(pack, 'Photon.app')
fs.mkdirSync(home); if (!win) fs.mkdirSync(pack); copy(from, mine); copy(from, later)
const b = fs.readFileSync(asar(later)), at = b.indexOf(`"version": "${now}"`, b.indexOf('"productName": "Photon"')); assert.ok(at > 0); b.write(`"version": "${next}"`, at); fs.writeFileSync(asar(later), b)
const name = win ? 'Photon-for-Windows.zip' : 'Photon-for-Mac.zip', zip = path.join(dir, name)
if (win) { fs.writeFileSync(path.join(mine, 'my notes.txt'), 'mine'); execFileSync(path.join(process.env.SystemRoot, 'System32/tar.exe'), ['-a', '-cf', zip, '-C', dir, path.basename(pack)]) }
else { execFileSync('codesign', ['--force', '--deep', '--sign', '-', later], { stdio: 'ignore' }); execFileSync('ditto', ['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--keepParent', pack, zip]) }
const k = crypto.generateKeyPairSync('ed25519'), pem = path.join(dir, 'key.pem'); fs.writeFileSync(pem, k.privateKey.export({ type: 'pkcs8', format: 'pem' }))
execFileSync(process.execPath, [new URL('../scripts/sign.mjs', import.meta.url).pathname.replace(/^\/(?=\w:)/, '').replace(/%20/g, ' '), next, zip], { env: { ...process.env, PHOTON_SIGN_KEY: pem } })
done('a later version is packed and signed')
const size = fs.statSync(zip).size, ranges = []
const feed = http.createServer((q, r) => {
  const own = `http://127.0.0.1:${feed.address().port}/`
  if (q.url === '/') return r.end(JSON.stringify({ tag_name: 'v' + next, html_url: own + 'page', body: 'News', assets: [name, 'photon-update.json'].map((n) => ({ name: n, browser_download_url: own + n })) }))
  if (q.url === '/photon-update.json') return fs.createReadStream(path.join(dir, 'photon-update.json')).pipe(r)
  const start = +(/bytes=(\d+)-/.exec(q.headers.range ?? '')?.[1] ?? 0); ranges.push(start)
  r.writeHead(start ? 206 : 200, { 'content-length': size - start })
  if (ranges.length === 1) fs.createReadStream(zip, { end: size >> 1 }).on('end', () => setTimeout(() => r.destroy(), 300)).pipe(r, { end: false }); else fs.createReadStream(zip, { start }).pipe(r)
})
await new Promise((ok) => feed.listen(0, '127.0.0.1', ok))
const quit = process.argv[3] === 'quit', port = quit ? 5184 : 5183, env = { ...process.env, PHOTON_DATA: path.join(dir, 'data'), PHOTON_CACHE: path.join(dir, 'cache'), PHOTON_PROJECTS: path.join(dir, 'docs'), PORT: String(port), PHOTON_UPDATES: `http://127.0.0.1:${feed.address().port}/`, PHOTON_UPDATE_KEY: k.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') }
fs.mkdirSync(env.PHOTON_PROJECTS)
const stage = win ? path.join(mine, '.update') : path.join(env.PHOTON_DATA, 'update'), pids = () => (win ? execFileSync('powershell', ['-NoProfile', '-Command', `Get-Process Photon -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '${home}*' } | ForEach-Object { $_.Id }; exit 0`]) : spawnSync('/usr/bin/pgrep', ['-f', home]).stdout).toString().split(/\s+/).filter(Boolean).map(Number).filter((p) => p !== process.pid)
const answering = () => fetch(`http://127.0.0.1:${port}/api/me`).then((r) => r.json()).then((m) => m.version, () => undefined)
let failed = false, app
const state = () => { for (const f of ['log.txt', 'result.json', 'tries.json']) try { console.error(f, fs.readFileSync(path.join(stage, f), 'utf8')) } catch { /* not there */ } try { console.error('running', pids(), 'stage', fs.readdirSync(stage), 'app', fs.readdirSync(mine).length) } catch (e) { console.error(e.message) } }
setTimeout(() => { console.error('It hangs.'); state(); for (const p of pids()) try { process.kill(p, 'SIGKILL') } catch { /* gone */ } process.exit(1) }, 240_000).unref()
try {
  app = await _electron.launch({ executablePath: exe(mine), args: [], env }); let page = await app.firstWindow(); await page.waitForSelector('.home', { timeout: 60_000 })
  assert.equal(await answering(), now)
  const post = (u, body) => page.evaluate(([u, b]) => fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b ?? {}) }).then((r) => r.json()), [u, body])
  await post('/api/projects', { name: 'Kept' })
  await until(() => ranges.length === 1 && fs.readdirSync(stage).some((f) => f.endsWith('.part')), 'the download to start'); await nap(2500)
  assert.equal(await page.locator('.update').count(), 0); assert.ok(!fs.existsSync(path.join(stage, 'ready.json')))
  await until(async () => (await post('/api/update')).update.step === 'ready', 'the update to be ready', 180)
  assert.ok(ranges[1] > size / 4, `it began again from ${ranges[1]}`); done('it downloads by itself, and carries on after the connection breaks')
  await page.reload(); await page.getByText(`Photon ${next} is ready.`).waitFor({ timeout: 60_000 }); done('it says so when it’s ready')
  for (let i = 0; i < 6 && !(await page.locator('.scrim').count()); i++) await page.waitForTimeout(250); if (await page.locator('.scrim').count()) { await page.keyboard.press('Escape'); await page.locator('.scrim').waitFor({ state: 'detached' }) } // a computer without LaTeX is first asked about that
  assert.ok(!says(mine))
  const proc = app.process(); let gone = false; proc.on('exit', () => { gone = true }) // not “close”, which also waits for whatever the new one holds on to
  if (quit) await app.evaluate(({ app }) => { setTimeout(() => app.quit(), 50) }); else await page.getByRole('button', { name: 'Restart now' }).click(); await until(() => gone, 'Photon to quit', 30); app = undefined
  const t = Date.now()
  if (quit) { await until(() => fs.existsSync(path.join(stage, 'result.json')) && !pids().length, 'the swap'); assert.equal(await answering(), undefined); done(`quitting puts it in, after ${((Date.now() - t) / 1000).toFixed(1)} s, and it stays closed`) }
  else { await until(async () => (await answering()) === next, 'the new Photon to open by itself', 120); done(`the new one opens by itself, after ${((Date.now() - t) / 1000).toFixed(1)} s`) }
  assert.ok(says(mine)); if (win) assert.equal(fs.readFileSync(path.join(mine, 'my notes.txt'), 'utf8'), 'mine'); else execFileSync('codesign', ['--verify', '--deep', '--strict', mine])
  for (const p of pids()) try { process.kill(p, 'SIGKILL') } catch { /* already gone with its parent */ }
  await until(() => !pids().length, 'it to close')
  app = await _electron.launch({ executablePath: exe(mine), args: [], env }); page = await app.firstWindow(); await page.waitForSelector('.home', { timeout: 60_000 })
  assert.equal(await answering(), next); await page.getByText('Kept').first().waitFor({ timeout: 10_000 }); if (quit) await page.getByText(`Photon is now version ${next}.`).waitFor({ timeout: 10_000 }); assert.equal(await page.locator('.update').count(), 0); done('the documents are still there, and it has nothing more to say')
  const left = fs.existsSync(stage) ? fs.readdirSync(stage).filter((f) => !['result.json', 'log.txt', ...(win ? ['old'] : [])].includes(f)) /* Windows can hold on to the old one for a while, and it goes a minute later */ : []; assert.deepEqual(left, [], 'left behind: ' + left); done('nothing is left behind'); console.log(fs.readFileSync(path.join(stage, 'log.txt'), 'utf8').replace(/^/gm, '    '))
} catch (e) { failed = true; console.error(e); state() }
await Promise.race([app?.close().catch(() => {}), nap(10_000)]); for (const p of pids()) try { process.kill(p, 'SIGKILL') } catch { /* gone */ }
feed.closeAllConnections(); feed.close(); await nap(1000)
try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }) } catch (e) { console.error('left', dir, e.code) }
process.exit(failed ? 1 : 0)
