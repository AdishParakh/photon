// Clicks through the install prompts in the real app. It downloads for real, so it isn't part of npm test.
//   node test/setup.mjs prompt            a Mac with no LaTeX: the prompt, starting, stopping
//   node test/setup.mjs full <tools>       the whole install into an empty folder, until a page appears (about 6 minutes)
//   node test/setup.mjs add <tools>       with Photon's LaTeX already in <tools>: a missing LaTeX package and a missing Python one
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launch } from './drive.mjs'
const [what, tools, built] = process.argv.slice(2), dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'photon-setup-')))
Object.assign(process.env, { PHOTON_OWN_TEX: '1', PHOTON_PROJECTS: dir + '/projects', PHOTON_TOOLS: tools ? path.resolve(tools) : dir + '/tools' }); fs.mkdirSync(process.env.PHOTON_PROJECTS)
const { app, page, errors, api, settled } = await launch(dir, { prompt: 5081, add: 5091, full: 5101 }[what], undefined, built)
const btn = (n) => page.getByRole('button', { name: n, exact: true }), done = (n) => console.log('ok  ' + n), shot = (n) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${n}.png` })
let failed = false
try {
  if (what === 'prompt') {
    await page.getByRole('heading', { name: 'Photon needs LaTeX' }).waitFor(); await shot('ask'); assert.ok(!fs.existsSync(dir + '/tools/texlive') && !fs.existsSync(dir + '/cache/setup'), 'nothing may be fetched before the answer'); done('it asks first')
    await btn('Not now').click(); await page.waitForTimeout(1500); assert.ok(!fs.existsSync(dir + '/cache/setup')); await page.locator('.note').getByText('Install LaTeX').waitFor(); done('“Not now” installs nothing, and leaves a button')
    await page.getByText('New document').click(); await btn('Study').click(); await page.locator('.picks button', { hasText: 'Lab report' }).first().click(); await page.locator('#newname').fill('First try'); await btn('Create').click(); await page.locator('.over').getByText('Install LaTeX').waitFor(); await shot('page'); assert.match(await page.locator('.status').innerText(), /No LaTeX yet/); assert.equal(await page.locator('.held').count(), 0, 'a missing LaTeX isn’t the writer’s mistake'); done('a document can still be written')
    await page.locator('.over').getByText('Install LaTeX').click(); await btn('Install LaTeX').last().click(); await page.getByText(/^Downloading \d+%/).first().waitFor({ timeout: 60000 }); await page.waitForTimeout(3000); await shot('busy')
    await btn('Carry on in the background').click(); await page.locator('.status').getByText(/Downloading/).click(); await btn('Stop').click(); await page.getByText(/Stopped\. What’s already downloaded/).waitFor(); await shot('stopped')
    const n = fs.readdirSync(dir + '/cache/setup/repo/archive').length; assert.ok(n > 0); await page.waitForTimeout(1500); assert.equal(fs.readdirSync(dir + '/cache/setup/repo/archive').length, n, 'it kept downloading'); done('it shows progress, and Stop stops it')
  } else if (what === 'full') {
    await btn('Install LaTeX').last().click(); await btn('Carry on in the background').click(); const t = Date.now()
    await page.getByText('New document').click(); await btn('Study').click(); await page.locator('.picks button', { hasText: 'Lab report' }).first().click(); await page.locator('#newname').fill('First try'); await btn('Create').click()
    await page.locator('.page canvas').first().waitFor({ timeout: 1200_000 }); done(`LaTeX installed and the page appeared by itself, after ${Math.round((Date.now() - t) / 1000)}s`); await settled(60000); assert.match(await page.locator('.status').innerText(), /No errors/); assert.ok(!fs.existsSync(dir + '/cache/setup'), 'the downloads are cleared away'); await shot('done')
  } else {
    assert.equal(await page.getByRole('heading', { name: 'Photon needs LaTeX' }).count(), 0)
    const p = dir + '/projects/Chess'; fs.mkdirSync(p)
    fs.writeFileSync(p + '/main.tex', '\\documentclass{article}\n\\usepackage{skak}\n\\begin{document}\nHello \\newgame\n\\end{document}\n'); fs.writeFileSync(p + '/sum.py', 'import openpyxl\nprint("got", openpyxl.__name__)\n')
    const made = await api('POST', '/api/projects', { dir: p }); await page.evaluate((id) => { location.hash = '/p/' + id }, made.id); await page.locator('.held').getByText(/skak\.sty isn’t installed/).waitFor({ timeout: 60000 }); await shot('missing'); await page.locator('.held').click(); await btn('Add it').click()
    await page.locator('.page canvas').first().waitFor({ timeout: 90000 }); await settled(60000); done('a missing LaTeX package is offered, added, and the page appears')
    await page.keyboard.press('Escape'); await page.locator('.files').getByText('sum.py').click(); await page.getByText('Run this script').click()
    const add = page.locator('.panel').getByText('Install it'); await add.waitFor({ timeout: 30000 }); await shot('module'); await add.click(); await btn('Add it').click(); await page.getByText('All set').waitFor({ timeout: 90000 }); await btn('Done').click()
    await page.getByText('Run this script').click(); await page.locator('.panel pre').getByText(/got openpyxl/).waitFor({ timeout: 30000 }); done('a missing Python package is offered, added, and the script runs')
  }
  const real = errors.filter((e) => !/4\d\d \(/.test(e)); assert.deepEqual(real, []); done('no errors in the console')
} catch (e) { failed = true; console.error(e); await page.screenshot({ path: dir + '/failed.png' }); console.error('screenshot: ' + dir + '/failed.png'); console.error(errors) } finally { await app.close(); if (!failed) fs.rmSync(dir, { recursive: true, force: true }) }
process.exit(failed ? 1 : 0)
