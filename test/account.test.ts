import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { newer } from '../server/update.ts'
import { start, until } from './help.ts'

// A server on the internet, and a Mac signed in to it. The phone is played by a client that only talks to the server.
let far: Awaited<ReturnType<typeof start>>, mac: Awaited<ReturnType<typeof start>>, phone: ReturnType<typeof far.as>
const app = { 'X-Photon-App': '1' }, pass = 'long enough pass'
const onDisk = (id: string, f: string) => { try { return fs.readFileSync(path.join(mac.app.store.data.projects[id].dir, f), 'utf8') } catch { return '' } }
before(async () => {
  far = await start(5160, 'hosted'); mac = await start(5180)
  const r = await mac.me.call('POST', '/api/account', { url: far.url, name: 'ana', password: pass, code: far.app.store.newCode() })
  assert.equal(r.status, 200, r.json?.error)
  phone = far.as((await far.as().call('POST', '/api/login', { name: 'ana', password: pass }, { ...app, Origin: 'https://phone.example' })).json.token)
})
after(async () => { await mac.stop(); await far.stop() })

test('a document made on the Mac opens on the phone, and phone edits reach the Mac after it was off', async () => {
  const p = (await mac.me.call('POST', '/api/projects', { name: 'Essay' })).json
  const it = await until(async () => (await phone.call('GET', '/api/projects')).json.find((x: any) => x.name === 'Essay'), 'the document to go up')
  await until(async () => (await phone.call('GET', `/api/p/${it.id}/manifest`)).json.some((f: any) => f.path === 'main.tex'), 'its files')
  await until(async () => (await mac.me.call('GET', `/api/p/${p.id}`)).json.remote.state === 'live', 'the Mac to settle')
  assert.equal((await mac.me.call('GET', `/api/p/${p.id}`)).json.role, 'owner')

  // The Mac's copy of Photon goes away. Its folder is changed by another program meanwhile, and so is the phone's text.
  const live = await mac.app.live.get(p.id)!; await live.stop(); mac.app.live.delete(p.id)
  const t = await phone.type(it.id, 'main.tex')
  t.text.insert(0, '% from the phone\n')
  await phone.call('PUT', `/api/p/${it.id}/upload?path=figures/a.png`, new Uint8Array([137, 80, 0, 1]))
  const f = path.join(mac.app.store.data.projects[p.id].dir, 'main.tex')
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('\\end{document}', 'From the Mac.\n\\end{document}'))
  assert.ok(!onDisk(p.id, 'main.tex').includes('from the phone'))

  await mac.app.catchUp() // what happens when Photon starts, before anything is opened
  await until(() => onDisk(p.id, 'main.tex').includes('% from the phone') && onDisk(p.id, 'main.tex').includes('From the Mac.'), 'both edits on the Mac')
  await until(() => t.text.toString().includes('From the Mac.'), 'the Mac’s edit on the phone')
  await until(() => fs.existsSync(path.join(path.dirname(f), 'figures/a.png')), 'the picture')
  assert.equal(t.text.toString().match(/from the phone/g)!.length, 1)
  t.end()
})
test('typing while a document goes up is neither lost nor doubled', async () => {
  await mac.me.call('POST', '/api/account', { auto: false })
  const p = (await mac.me.call('POST', '/api/projects', { name: 'Busy' })).json, t = await mac.me.type(p.id, 'main.tex')
  await mac.me.call('POST', '/api/account', { auto: true })
  t.link.shouldConnect = true; let typed = 0, going = true
  t.link.on('connection-close', () => { going = false })
  try {
  const put = mac.me.call('POST', `/api/p/${p.id}/cloud`, {})
  while (going && typed < 400) { t.text.insert(0, `%${String(typed++).padStart(3, '0')}\n`); await new Promise((r) => setTimeout(r, 4)) }
  await put
  const server = far.app.store.data.projects[mac.app.store.data.projects[p.id].remote!.projectId], there = () => { try { return fs.readFileSync(path.join(server.dir, 'main.tex'), 'utf8') } catch { return '' } }
  await until(async () => (await mac.app.live.get(p.id))!.mirrorState?.state === 'live', 'it to settle')
  await until(() => there() && there() === onDisk(p.id, 'main.tex'), 'both sides to agree')
  assert.equal(there().match(/documentclass/g)!.length, 1, 'the text was doubled')
  // The last few keystrokes can still be on their way to Photon when the file is swapped. The rest must all be there, once.
  const got = [...there().matchAll(/^%(\d{3})$/gm)].map((m) => +m[1])
  assert.equal(new Set(got).size, got.length); assert.ok(got.length >= typed - 5, `${got.length} of ${typed} kept`)
  } finally { t.end() }
})
test('a document made on the phone shows up on the Mac', async () => {
  const id = (await phone.call('POST', '/api/projects', { name: 'Phone notes', empty: true })).json.id
  await phone.call('PUT', `/api/p/${id}/upload?path=main.tex`, new TextEncoder().encode('\\documentclass{article}\\begin{document}Hi\\end{document}'))
  assert.ok((await mac.me.call('GET', '/api/account/projects')).json.some((x: any) => x.id === id))
  const p = (await mac.me.call('POST', '/api/account/open', { id })).json
  await until(() => onDisk(p.id, 'main.tex').includes('Hi'), 'its text')
  assert.equal((await mac.me.call('POST', '/api/account/open', { id })).json.id, p.id, 'opening it twice made two folders')
  assert.ok(!(await mac.me.call('GET', '/api/account/projects')).json.some((x: any) => x.id === id))
})
test('build settings stay on the Mac and don’t set off endless syncing', async () => {
  const p = (await mac.me.call('POST', '/api/projects', { name: 'Settings' })).json, far1 = mac.app.store.data.projects[p.id].remote!.projectId
  fs.writeFileSync(path.join(mac.app.store.data.projects[p.id].dir, 'latexmkrc'), '$pdf_mode = 1;')
  await until(async () => (await mac.app.live.get(p.id))!.mirrorState?.state === 'live', 'the first sync')
  let n = 0; const m = (await mac.app.live.get(p.id))!.mirror!, was = m.api.bind(m); m.api = (...a) => { n++; return was(...a) }
  await new Promise((r) => setTimeout(r, 2500))
  assert.ok(n < 5, `${n} requests while nothing changed`)
  assert.ok(onDisk(p.id, 'latexmkrc')); assert.ok(!fs.existsSync(path.join(far.app.store.data.projects[far1].dir, 'latexmkrc')))
})
test('links made on the Mac come from the server, and a friend needs no account', async () => {
  const p = Object.values(mac.app.store.data.projects).find((x) => x.name === 'Essay')!
  const url = (await mac.me.call('POST', `/api/p/${p.id}/share`, { role: 'edit' })).json.url
  assert.ok(url.startsWith(far.url), url)
  const j = (await far.as().call('POST', '/api/join', { token: url.split('/').pop(), name: 'Bo', app: true }, app)).json, bo = far.as(j.token), t = await bo.type(j.projectId, 'main.tex')
  t.text.insert(0, '% bo was here\n'); await until(() => onDisk(p.id, 'main.tex').includes('% bo was here'), 'the friend’s words on the Mac')
  assert.notEqual((await bo.call('POST', `/api/p/${j.projectId}/share`, { role: 'edit' })).status, 200)
  assert.equal((await bo.call('GET', '/api/projects')).json.length, 1)
  await mac.me.call('POST', `/api/p/${p.id}/unshare`, {}); assert.equal((await bo.call('GET', `/api/p/${j.projectId}`)).status, 401); t.end()
})
test('other websites get nothing without a token, and secrets don’t leak', async () => {
  const from = { Origin: 'https://evil.example' }, code = far.app.store.newCode(), c = await far.as().call('POST', '/api/signup', { name: 'zed', password: pass, code }), cookie = { Cookie: `photon_${new URL(far.url).port}=${c.cookie}` }
  assert.equal((await far.as().call('GET', '/api/projects', undefined, cookie)).status, 200)
  assert.equal((await far.as().call('POST', '/api/projects', { name: 'x' }, { ...from, ...cookie })).status, 403)
  assert.notEqual((await far.as().call('POST', '/api/projects', { name: 'x' }, { ...from, ...cookie, ...app })).status, 200, 'a cookie worked from another site')
  const r = await fetch(`${mac.url}/api/me`, { headers: from }); assert.equal(r.headers.get('access-control-allow-origin'), null)
  assert.ok(!JSON.stringify((await mac.me.call('GET', '/api/me')).json).includes(mac.app.store.data.account!.token))
  assert.equal((await mac.me.call('POST', '/api/account', { url: 'http://example.com', name: 'a', password: 'b' })).status, 400)
})
test('signing out keeps the files and says why syncing stopped', async () => {
  const p = Object.values(mac.app.store.data.projects).find((x) => x.name === 'Essay')!
  await mac.me.call('POST', '/api/account', { out: true })
  assert.equal((await mac.me.call('GET', `/api/p/${p.id}`)).json.remote.state, 'denied'); assert.ok(onDisk(p.id, 'main.tex'))
  await mac.me.call('POST', '/api/account', { url: far.url, name: 'ana', password: pass })
  await until(async () => (await mac.me.call('GET', `/api/p/${p.id}`)).json.remote.state === 'live', 'syncing to start again')
})
test('an old version hears about a new one, and only from the right place', async () => {
  assert.ok(newer('v0.10.0', '0.9.9')); assert.ok(!newer('0.2.0', '0.2.0')); assert.ok(!newer('v0.1.9', '0.2.0')); assert.ok(!newer('v1.0.0-beta', '0.2.0'))
  let out: object = {}; const feed = http.createServer((_q, s) => s.end(JSON.stringify(out))).listen(5199)
  const u = mac.app.updates as any; u.version = '0.2.0'; u.feed = 'http://127.0.0.1:5199'
  const own = 'https://github.com/AdishParakh/photon/releases/'
  out = { tag_name: 'v0.3.0', html_url: `${own}tag/v0.3.0`, body: 'News', assets: [{ name: 'Photon-for-Mac.zip', browser_download_url: `${own}download/v0.3.0/Photon-for-Mac.zip` }] }
  assert.equal((await mac.me.call('POST', '/api/update')).json.update.version, '0.3.0')
  assert.equal((await mac.me.call('GET', '/api/me')).json.update.version, '0.3.0')
  out = { ...out, html_url: 'https://evil.example/' }; assert.equal((await mac.me.call('POST', '/api/update')).json.update, undefined)
  out = { tag_name: 'v0.2.0', html_url: `${own}tag/v0.2.0` }; assert.equal((await mac.me.call('POST', '/api/update')).json.update, undefined)
  feed.close()
})
