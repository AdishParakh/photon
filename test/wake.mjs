// Stops the page's process, the way the system does when memory is short, and empties the page, then checks that both come back.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launch } from './drive.mjs'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-wake-')), doc = path.join(dir, 'projects/Wake'); process.env.PHOTON_PROJECTS = dir + '/projects'; fs.mkdirSync(doc, { recursive: true })
fs.writeFileSync(path.join(doc, 'main.tex'), '\\documentclass{article}\n\\begin{document}\nHello there.\n\\end{document}\n')
const { app, page, open } = await launch(dir, 5072, undefined, process.argv[2] && path.resolve(process.argv[2])), wait = (ms) => new Promise((r) => setTimeout(r, ms))
const ask = (js) => app.evaluate(({ BrowserWindow }, js) => Promise.race([BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(js), new Promise((r) => setTimeout(() => r('no answer'), 2000))]).catch(String), js)
const back = async (what) => { for (let i = 0; i < 60; i++) { if (/Hello there/.test(String(await ask('document.querySelector(".work .monaco-editor")?.innerText.replace(/\\u00a0/g, " ") ?? ""')))) return console.log('ok  ' + what); await wait(250) } throw new Error('stayed blank: ' + what) }
let failed = false
try {
  await open(doc); const at = await page.evaluate(() => location.hash)
  process.kill(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getOSProcessId()), 'SIGKILL'); await wait(500); await back('the same document comes back after the page is stopped'); assert.equal(await ask('location.hash'), at)
  await ask('document.getElementById("app").replaceChildren(); 1'); await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.minimize(); setTimeout(() => w.restore(), 800) }); await wait(1500); await back('an empty page is noticed when the window comes back')
  await app.evaluate(({ app, BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); setTimeout(() => app.emit('activate'), 500) }); await wait(3000); assert.match(String(await ask('document.body.innerText')), /Wake/); console.log('ok  closing the window and opening it again')
} catch (e) { failed = true; console.error(e) }
const over = new Promise((r) => app.process().once('exit', r)); app.process().kill('SIGKILL'); await over; await wait(1500) // its helpers take a moment to stop writing
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); process.exit(failed ? 1 : 0)
