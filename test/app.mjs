// Drives the real app the way a person would: npm run test:app, or node test/app.mjs path/to/Photon.app
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launch } from './drive.mjs'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-app-')), built = process.argv[2] && path.resolve(process.argv[2])
process.env.PHOTON_PROJECTS = dir + '/projects'; fs.mkdirSync(process.env.PHOTON_PROJECTS)
const { app, page, errors, settled } = await launch(dir, 5071, undefined, built)
const done = (n) => console.log('ok  ' + n), btn = (n) => page.getByRole('button', { name: n, exact: true }), ribbon = (n) => page.locator('.ribbon button', { hasText: n }).click()
const read = (f = 'main.tex') => fs.readFileSync(path.join(dir, 'projects/Lab report', f), 'utf8'), until = async (f, what) => { for (let i = 0; i < 80; i++) { if (f()) return; await page.waitForTimeout(100) } throw new Error('never happened: ' + what) }
// Scripted clicks go straight to the page, so they can't notice clicks that macOS keeps for dragging the window. This works out where those would be.
const reachable = async (where) => assert.deepEqual(await page.evaluate(() => {
  const areas = [...document.querySelectorAll('*')].map((e) => [getComputedStyle(e).webkitAppRegion, e.getBoundingClientRect()]).filter(([r]) => r === 'drag' || r === 'no-drag')
  const taken = (x, y) => areas.reduce((was, [r, b]) => (x >= b.left && x < b.right && y >= b.top && y < b.bottom ? r === 'drag' : was), false)
  return [...document.querySelectorAll('button, input, select, textarea, a[href]')].filter((e) => { const b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2; return b.width && e.contains(document.elementFromPoint(x, y)) && [[x, y], [b.left + 3, y], [b.right - 3, y]].some(([p, q]) => taken(p, q)) }).map((e) => e.textContent || e.id || e.placeholder)
}), [], 'macOS would swallow clicks here: ' + where)
let failed = false
try {
  await reachable('start screen'); await page.getByText('Bring in a document').click(); await page.waitForTimeout(200); await reachable('bring in a document dialog'); await page.keyboard.press('Escape')
  await page.getByText('New document').click(); await page.waitForTimeout(200); await reachable('new document dialog'); await btn('Study').click(); await page.locator('.picks button', { hasText: 'Lab report' }).click()
  assert.ok(await page.locator('.picks').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'the template list scrolls sideways')
  await btn('Create').click(); await page.waitForSelector('.page canvas', { timeout: 60000 }); await settled(60000); done('a new document builds'); await reachable('project')
  await page.waitForTimeout(2000); const here = await page.evaluate(() => location.hash); await page.evaluate(() => { location.hash = '/' }); await page.waitForSelector('.shelf .cover img', { timeout: 15000 }); await reachable('start screen with documents'); await page.locator('.doc').first().click(); await page.waitForSelector('.page canvas', { timeout: 60000 }); assert.equal(await page.evaluate(() => location.hash), here); await settled(60000); done('the start screen shows its first page, and opens it')

  await page.evaluate(() => { for (const b of document.querySelectorAll('.ribbon button, .files button')) b.dataset.same = '1' }); await page.locator('.monaco-editor').first().click({ position: { x: 300, y: 300 } }); await page.keyboard.press('Meta+ArrowDown'); await page.keyboard.type(' '); await page.waitForTimeout(1500); await settled(60000)
  assert.equal(await page.locator('.ribbon .big:not([data-same]), .ribbon .small:not([data-same]), .files button:not([data-same])').count(), 0, 'buttons were replaced during an update'); done('buttons stay put while the page updates')
  const ghosts = async (why) => { await page.waitForTimeout(2500); await settled(60000); assert.equal(await page.locator('.live').count(), 0, `the quick preview was left on the page ${why}`) }
  await page.keyboard.press('Meta+ArrowUp'); for (let i = 0; i < 31; i++) await page.keyboard.press('ArrowDown'); await page.keyboard.press('Meta+ArrowRight'); await page.keyboard.type('x'); await page.keyboard.press('Backspace'); await ghosts('after a letter was typed and taken back'); done('the quick preview goes away again')
  await btn('More').click(); const item = await page.getByText('Keyboard shortcuts').boundingBox(); await page.mouse.move(item.x + 20, item.y + 8); await page.mouse.down(); await page.waitForTimeout(600); await page.mouse.up(); await page.waitForSelector('.modal'); await reachable('shortcuts dialog'); await page.keyboard.press('Escape'); done('a slow press on a menu item still counts')

  await ribbon('Graph'); await page.locator('#gdata').fill('Length (m)\tPeriod (s)\t\t\n0.2\t0.90\t0.01\t0.03\n0.4\t1.27\t0.01\t0.03\n0.6\t1.55\t0.01\t0.04\n0.8\t1.79\t0.01\t0.04\n1.0\t2.01\t0.01\t0.05')
  await page.locator('#gcap').fill('Period against length'); assert.match(await page.locator('.facts').innerText(), /1\.4 ± 0\.1/); await btn('Insert graph').click()
  await until(() => /Photon graph:/.test(read()), 'the graph is saved'); assert.ok(read().indexOf('\\addplot') < read().indexOf('\\printbibliography')); await page.waitForTimeout(800); await settled(60000); done('a graph goes in before the references')

  const sketch = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 800; c.height = 400; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 800, 400); g.lineWidth = 5; g.strokeRect(50, 80, 220, 140); g.beginPath(); g.arc(620, 150, 80, 0, 7); g.stroke(); g.font = 'italic 34px serif'; g.fillStyle = '#000'; g.fillText('m', 145, 160); return c.toDataURL().split(',')[1] })
  const end = read().split('\n').findIndex((l) => /\\printbibliography/.test(l)); await page.locator('.monaco-editor').first().click({ position: { x: 300, y: 300 } }); await page.keyboard.press('Control+g'); await page.waitForTimeout(300); await page.keyboard.type(String(end)); await page.keyboard.press('Enter')
  await ribbon('Drawing'); await page.locator('.bigdrop input').setInputFiles({ name: 'sketch.png', mimeType: 'image/png', buffer: Buffer.from(sketch, 'base64') }); await page.locator('.todos input').first().fill('$m$'); await reachable('drawing dialog')
  await page.locator('#dcap').fill('A box and a ball'); await btn('Insert drawing').click(); await until(() => /Photon drawing:/.test(read()), 'the drawing is saved'); for (const x of [/rectangle/, /ellipse/, /\{\$m\$\}/]) assert.match(read(), x); await page.waitForTimeout(800); await settled(60000); assert.match(await page.locator('.status').innerText(), /No errors/); done('a picture turns into a drawing')
  await page.getByLabel('Font', { exact: true }).selectOption('times'); await until(() => /Photon font: times/.test(read()), 'the font is saved'); await page.waitForTimeout(800); await settled(60000); assert.match(await page.locator('.status').innerText(), /No errors/); done('the font changes')

  await page.locator('.monaco-editor').first().click({ position: { x: 300, y: 300 } }); await page.keyboard.press('Meta+ArrowDown'); await page.getByText('Edit this figure').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
  const near = (await read()).split('\n').findIndex((l) => /\\end\{figure\}/.test(l)) + 1
  await page.keyboard.press('Control+g'); await page.waitForTimeout(300); await page.keyboard.type(String(near)); await page.keyboard.press('Enter'); await page.keyboard.press('Meta+ArrowRight')
  await ribbon('Cite'); await btn('Add a new source').click(); const f = page.locator('.modal .form label'); await f.nth(0).locator('select').selectOption('book')
  for (const [i, v] of ['Galilei, Galileo', 'Two New Sciences', 'Elzevir', '1638'].entries()) await f.nth(i + 1).locator('input').fill(v)
  await btn('Add and cite').click(); await until(() => /Galilei/.test(read('references.bib')) && /\\end\{figure\}\n\n\\\w*cite\{/.test(read()), 'the source is cited on its own line'); await page.waitForTimeout(800); await settled(60000); await ghosts('after a source was added'); done('a source is added and cited')

  await ribbon('Check'); await page.waitForSelector('.finds'); assert.match(await page.locator('.finds').first().innerText(), /grey template note/); assert.equal(await page.locator('#as').inputValue(), 'lab-report'); await btn('Done').click(); done('the check finds the unfinished parts')
  assert.match(await page.locator('.status').innerText(), /No errors/)
  if (process.env.SHOT) { await page.locator('.page').nth(1).scrollIntoViewIfNeeded(); await page.waitForTimeout(900); await page.screenshot({ path: process.env.SHOT }) }
  assert.deepEqual(errors, []); done('nothing went wrong behind the scenes')
} catch (e) { failed = true; console.error(e); await page.screenshot({ path: path.join(os.tmpdir(), 'photon-app-failed.png') }).catch(() => {}); console.error('Picture: ' + path.join(os.tmpdir(), 'photon-app-failed.png')) }
await app.close(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(failed ? 1 : 0)
