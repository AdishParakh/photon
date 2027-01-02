// Starts the real app on scratch data, for scripted checks.
import { _electron } from 'playwright-core'
import fs from 'node:fs'
/** `built` is the path of a packaged Photon.app. Without it, the app in dist/ is used. */
export async function launch(dir, port, size = { width: 1440, height: 900 }, built) {
  fs.mkdirSync(dir, { recursive: true })
  const app = await _electron.launch({ ...(built ? { executablePath: built + '/Contents/MacOS/Photon', args: [] } : { args: ['.'] }), env: { ...process.env, PHOTON_UPDATES: 'http://127.0.0.1:9/', PHOTON_DATA: dir + '/data', PHOTON_CACHE: dir + '/cache', PORT: String(port) } })
  const page = await app.firstWindow(), errors = []
  page.on('pageerror', (e) => errors.push('page: ' + e.message.slice(0, 300)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300)) })
  await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0].setContentSize(s.width, s.height), size)
  await page.waitForSelector('.home', { timeout: 15000 })
  const api = (method, url, body) => page.evaluate(async ([m, u, b]) => { const r = await fetch(u, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); try { return JSON.parse(t) } catch { return t } }, [method, url, body])
  const open = async (d) => { const p = await api('POST', '/api/projects', { dir: d }); if (!p.id) throw new Error(JSON.stringify(p)); await page.evaluate((id) => { location.hash = '/p/' + id }, p.id); await page.waitForSelector('.work'); await page.waitForSelector('.page canvas', { timeout: 60000 }); return p.id }
  const settled = (ms = 30000) => page.waitForFunction(() => !document.querySelector('.lamp.busy') && document.querySelector('.lamp.good, .lamp.bad') && !document.querySelector('.live'), null, { timeout: ms })
  return { app, page, errors, api, open, settled }
}
