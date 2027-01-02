// The menu on a document on the home page, in the real app: node test/home.mjs [Photon.app] [picture.png]
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launch } from './drive.mjs'
const [built, shot] = process.argv.slice(2), dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'photon-home-'))), docs = path.join(dir, 'projects'), done = (n) => console.log('ok  ' + n)
process.env.PHOTON_PROJECTS = docs; fs.mkdirSync(docs)
const { app, page, errors } = await launch(dir, 5075, undefined, built && path.resolve(built))
let failed = false
try {
  await page.waitForSelector('.home'); await page.evaluate(async () => { for (const name of ['Essay', 'Notes']) await fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) }) }); await page.reload(); await page.waitForSelector('.home')
  for (let i = 0; i < 6 && !(await page.locator('.scrim').count()); i++) await page.waitForTimeout(250); if (await page.locator('.scrim').count()) { await page.keyboard.press('Escape'); await page.locator('.scrim').waitFor({ state: 'detached' }) } // a computer without LaTeX is first asked about that
  // Nothing in this test may reach the real Trash, clipboard or Finder.
  await app.evaluate(({ shell }, bin) => { globalThis.shown = []; shell.showItemInFolder = (p) => { globalThis.shown.push(p) }; shell.trashItem = async (p) => { globalThis.process.getBuiltinModule('fs').renameSync(p, bin) } }, path.join(dir, 'binned'))
  const card = (n) => page.locator('.shelf article', { has: page.locator('b', { hasText: new RegExp(`^${n}$`) }) }), menu = page.locator('.docmenu'), item = (n) => menu.getByRole('menuitem', { name: n, exact: true })
  const shut = () => menu.waitFor({ state: 'detached', timeout: 3000 })
  const dots = async (n) => { await card(n).hover(); await card(n).getByRole('button', { name: `More for ${n}` }).click(); await menu.waitFor() }
  await dots('Essay'); if (shot) { await page.waitForTimeout(300); await page.screenshot({ path: shot }) }
  assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), ['Open', process.platform === 'darwin' ? 'Show in Finder' : 'Show in File Explorer', 'Copy file path', 'Duplicate', 'Remove from this list', 'Delete…']); done('the … button opens the menu')
  const box = await menu.boundingBox(), size = await page.evaluate(() => [innerWidth, innerHeight]); assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size[0] && box.y + box.height <= size[1])
  await item(process.platform === 'darwin' ? 'Show in Finder' : 'Show in File Explorer').click(); await page.waitForTimeout(200); assert.deepEqual(await app.evaluate(() => globalThis.shown), [path.join(docs, 'Essay')]); await shut(); done('it shows the folder')
  await page.evaluate(() => { navigator.clipboard.writeText = async (t) => { window.copied = t } }); await dots('Essay'); await item('Copy file path').click(); assert.equal(await page.evaluate(() => window.copied), path.join(docs, 'Essay')); done('it copies the path')
  await card('Essay').locator('.doc').click({ button: 'right' }); await menu.waitFor(); await page.keyboard.press('Escape'); await shut(); await dots('Notes'); await page.mouse.click(size[0] - 20, size[1] - 20); await shut(); await dots('Notes'); await card('Notes').getByRole('button', { name: 'More for Notes' }).click(); await shut(); done('a right-click opens it too, and it closes again')
  await dots('Essay'); await item('Duplicate').click(); await card('Essay copy').waitFor(); assert.ok(fs.existsSync(path.join(docs, 'Essay copy/main.tex'))); done('it duplicates')
  await dots('Essay'); await item('Delete…').click(); const ask = page.locator('.modal'); await ask.waitFor(); assert.match(await ask.innerText(), /whole folder[\s\S]*1 file[\s\S]*main\.tex/); if (shot) await page.screenshot({ path: shot.replace('.png', '-delete.png') })
  await ask.getByRole('button', { name: 'Cancel' }).click(); assert.ok(fs.existsSync(path.join(docs, 'Essay')))
  await dots('Essay'); await item('Delete…').click(); await ask.getByRole('button', { name: /^Move to/ }).click(); await card('Essay').waitFor({ state: 'detached' }); assert.ok(!fs.existsSync(path.join(docs, 'Essay'))); assert.ok(fs.existsSync(path.join(dir, 'binned/main.tex'))); assert.ok(fs.existsSync(path.join(docs, 'Essay copy/main.tex'))); done('it asks first, then moves the folder to the Trash')
  await card('Notes').locator('.doc').click(); await page.waitForSelector('.monaco-editor', { timeout: 60_000 }); done('an ordinary click still opens the document')
  assert.deepEqual(errors, [])
} catch (e) { failed = true; console.error(e); await page.screenshot({ path: path.join(os.tmpdir(), 'photon-home-failed.png') }).catch(() => {}) }
await app.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); process.exit(failed ? 1 : 0)
