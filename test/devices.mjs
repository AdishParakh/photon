// Puts a document that's open on the Mac in an account, and checks the editor keeps up: npm run build, then node --experimental-transform-types test/devices.mjs
import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path'
import { launch } from './drive.mjs'; import { start, until } from './help.ts'
const far = await start(5165, 'hosted')
process.env.PHOTON_PROJECTS = path.join(far.dir, 'macprojects'); fs.mkdirSync(process.env.PHOTON_PROJECTS)
const { app, page } = await launch(path.join(far.dir, 'mac'), 5185); page.setDefaultTimeout(9000)
let bad
const call = (r, b) => page.evaluate(([r, b]) => fetch(r, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((x) => x.json()), [r, b]), lines = () => page.locator('.view-lines').first().innerText().catch(() => '')
try {
  await page.getByText('New document').waitFor()
  const p = await call('/api/projects', { name: 'Essay' }); await page.evaluate((i) => { location.hash = '/p/' + i }, p.id)
  await until(async () => (await lines()).includes('documentclass'), 'the text', 9000)
  await page.locator('.view-lines').first().click(); await page.keyboard.press('Meta+ArrowUp'); await page.keyboard.type('% before\n')
  await call('/api/account', { url: far.url, name: 'ana', password: 'long enough pass', code: far.app.store.newCode() })
  await call(`/api/p/${p.id}/cloud`, {})
  const server = Object.values(far.app.store.data.projects)[0]
  await until(() => { try { return fs.readFileSync(path.join(server.dir, 'main.tex'), 'utf8').includes('% before') } catch { return false } }, 'the document to go up', 9000)
  await page.waitForTimeout(1500)
  await until(async () => (await lines()).includes('documentclass'), 'the text to still be in the editor', 6000); console.log('ok  the open document stays on screen')
  await page.locator('.view-lines').first().click(); await page.keyboard.press('Meta+ArrowUp'); await page.keyboard.type('% after\n')
  await until(() => fs.readFileSync(path.join(server.dir, 'main.tex'), 'utf8').includes('% after'), 'later typing to go up', 9000); console.log('ok  typing goes on reaching the server')
  assert.equal(fs.readdirSync(server.dir).length, 1)
} catch (e) { bad = e; console.error('FAILED', e.message, JSON.stringify((await lines()).slice(0, 200)), await page.locator('.tabs').innerText().catch(() => ''), await page.locator('.toasts').innerText().catch(() => '')) }
await app.close(); await far.stop(); process.exit(bad ? 1 : 0)
