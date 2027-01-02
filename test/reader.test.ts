import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { jpeg, PARTS, Reader } from '../server/reader.ts'
import { start } from './help.ts'

const A = crypto.randomBytes(5000), B = crypto.randomBytes(300), sum = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex')
const parts = [{ name: 'a', url: 'https://x.test/a', bytes: A.length, sha256: sum(A) }, { name: 'b', url: 'https://x.test/b', bytes: B.length, sha256: sum(B) }]
type Serve = (u: string, from: number, signal: AbortSignal) => Response
function make(serve: Serve) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-reader-')), asked: string[] = []
  const get = (async (u: string, o: RequestInit) => { const range = (o.headers as Record<string, string>)?.range; asked.push(`${u.slice(-1)} ${range ?? ''}`.trim()); return serve(u, range ? +/\d+/.exec(range)![0] : 0, o.signal!) }) as unknown as typeof fetch
  const r = new Reader(dir, '/nowhere', parts, get), over = async () => { while (r.state().running) await new Promise((k) => setTimeout(k, 5)); return r.state() }
  return { r, dir, asked, over }
}
const whole: Serve = (u, from) => { const b = u.endsWith('a') ? A : B; return new Response(new Uint8Array(b.subarray(from)), { status: from ? 206 : 200 }) }

test('the model is fetched once, and checked', async () => {
  const { r, dir, asked, over } = make(whole)
  assert.equal(r.state().ready, false); r.fetch(); r.fetch(); assert.equal(r.state().running, true)
  const s = await over(); assert.deepEqual([s.ready, s.done, s.total, s.error], [true, 5300, 5300, undefined]); assert.deepEqual(asked, ['a', 'b']); assert.deepEqual(fs.readFileSync(path.join(dir, 'a')), A)
  r.fetch(); assert.equal(asked.length, 2); await r.remove(); assert.equal(r.state().ready, false); assert.deepEqual(fs.readdirSync(dir), [])
})
test('a download that is cut off carries on from where it got to', async () => {
  let n = 0
  const { r, dir, asked, over } = make((u, from, sig) => (n++ ? whole(u, from, sig) : new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(A.subarray(0, 2000))); c.close() } }))))
  r.fetch(); const s = await over(); assert.match(s.error!, /try again/); assert.equal(s.ready, false); assert.equal(fs.statSync(path.join(dir, 'a.part')).size, 2000)
  r.fetch(); assert.equal((await over()).ready, true); assert.deepEqual(asked, ['a', 'a bytes=2000-', 'b'])
  fs.rmSync(path.join(dir, 'b')); fs.writeFileSync(path.join(dir, 'b.part'), B.subarray(0, 100)) // and a server that won’t send only the rest
  const again = make(() => new Response(new Uint8Array(B))); fs.writeFileSync(path.join(again.dir, 'a'), A); fs.writeFileSync(path.join(again.dir, 'b.part'), B.subarray(0, 100)); again.r.fetch(); assert.equal((await again.over()).ready, true); assert.deepEqual(fs.readFileSync(path.join(again.dir, 'b')), B)
})
test('anything that isn’t exactly the model is thrown away', async () => {
  const odd = Buffer.from(A); odd[9] ^= 1
  for (const bad of [odd, Buffer.concat([A, A])]) { const { r, dir, over } = make(() => new Response(new Uint8Array(bad))); r.fetch(); const s = await over(); assert.match(s.error!, /thrown away/); assert.equal(s.ready, false); assert.deepEqual(fs.readdirSync(dir), []) }
  const gone = make(() => new Response('no', { status: 404 })); gone.r.fetch(); assert.match((await gone.over()).error!, /Check your connection/); assert.deepEqual(fs.readdirSync(gone.dir), [])
  const full = make(whole); fs.writeFileSync(path.join(full.dir, 'a.part'), Buffer.concat([odd])); full.r.fetch(); assert.match((await full.over()).error!, /thrown away/)
})
test('it can be stopped, and that isn’t a mistake', async () => {
  const { r, over } = make((_, __, sig) => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(A.subarray(0, 100))); sig.addEventListener('abort', () => c.error(new Error('stopped'))) } })))
  r.fetch(); await new Promise((k) => setTimeout(k, 40)); assert.equal(r.state().done, 100); r.stop(); const s = await over(); assert.deepEqual([s.error, s.ready], [undefined, false])
})
test('without the reader or the model it says so', async () => {
  const { r } = make(whole), g = { w: 10, h: 10, d: new Uint8ClampedArray(100) }; assert.equal(r.state().can, false); await assert.rejects(r.read(g), /can’t read photos/)
  assert.ok(PARTS.every((p) => p.url.startsWith('https://huggingface.co/') && /\/resolve\/[0-9a-f]{40}\//.test(p.url) && /^[0-9a-f]{64}$/.test(p.sha256)))
  await assert.rejects(jpeg(Buffer.from('not a photo at all')), /isn’t an iPhone photo/)
})
test('an iPhone photo becomes a JPEG', { skip: process.platform !== 'darwin' }, async () => {
  const { execFileSync } = await import('node:child_process'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-h-')), png = path.join(dir, 'a.png'), heic = path.join(dir, 'a.heic')
  fs.copyFileSync('docs/screenshot.png', png)
  execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', png, '--out', heic], { stdio: 'ignore' })
  const j = await jpeg(fs.readFileSync(heic)); assert.equal(j.readUInt16BE(0), 0xffd8); fs.rmSync(dir, { recursive: true })
})

// ----- the downloading, when things go wrong -----
test('stopped and started again straight away, it carries on', async () => {
  let n = 0
  const { r, over } = make((u, from, sig) => (n++ ? whole(u, from, sig) : new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(A.subarray(0, 100))); sig.addEventListener('abort', () => c.error(new Error('stopped'))) } }))))
  r.fetch(); await new Promise((k) => setTimeout(k, 30)); r.stop(); r.fetch(); const s = await over(); assert.deepEqual([s.ready, s.error], [true, undefined])
})
test('only what’s still to come has to fit on the disk, and a full disk is called that', async () => {
  const { default: fsp } = await import('node:fs/promises'), statfs = fsp.statfs, open = fsp.open, left = (n: number) => { fsp.statfs = (async () => ({ bavail: n, bsize: 1 })) as any }
  try {
    const a = make(whole); fs.writeFileSync(path.join(a.dir, 'a'), A); left(1000); a.r.fetch(); const sa = await a.over(); assert.deepEqual([sa.ready, sa.error], [true, undefined])
    const b = make(whole); left(1000); b.r.fetch(); assert.match((await b.over()).error!, /enough room/); left(1e6)
    fsp.open = (async (...x: any[]) => { const f = await (open as any)(...x), write = f.write.bind(f); let k = 0; f.write = async (c: Uint8Array) => { if (k++) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return write(c) }; return f }) as any
    const c = make(() => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(A.subarray(0, 2000))); c.enqueue(new Uint8Array(A.subarray(2000))); c.close() } }))), loud = console.error; console.error = () => {}; c.r.fetch(); const s = await c.over(); console.error = loud
    assert.match(s.error!, /enough room/); assert.doesNotMatch(s.error!, /connection/); assert.equal(s.done, 2000, 'what did arrive is kept')
  } finally { fsp.statfs = statfs; fsp.open = open }
})
test('how far it got is known after Photon is opened again, and forgotten once it’s deleted', async () => {
  const { r, dir } = make(whole); fs.writeFileSync(path.join(dir, 'a.part'), A.subarray(0, 2000)); assert.equal(r.state().done, 2000)
  await r.remove(); assert.equal(r.state().done, 0)
})
test('a page that says the site is blocked isn’t kept as part of the model', async () => {
  let n = 0
  const { r, dir, over } = make((u, from, sig) => (n++ ? whole(u, from, sig) : new Response('<h1>Blocked</h1>', { headers: { 'content-length': '16' } })))
  r.fetch(); assert.match((await over()).error!, /try again/); assert.deepEqual(fs.readdirSync(dir), []); r.fetch(); const s = await over(); assert.deepEqual([s.ready, s.error], [true, undefined])
})
test('deleted and asked for again straight away, it’s fetched afresh', async () => {
  const { r, over } = make((_u, from) => { const b = (_u.endsWith('a') ? A : B).subarray(from); return new Response(new ReadableStream({ async start(c) { for (let i = 0; i < b.length; i += 500) { c.enqueue(new Uint8Array(b.subarray(i, i + 500))); await new Promise((k) => setTimeout(k, 4)) } c.close() } }), { status: from ? 206 : 200 }) })
  r.fetch(); await new Promise((k) => setTimeout(k, 15)); const gone = r.remove(); r.fetch(); await gone; const s = await over(); assert.deepEqual([s.ready, s.error], [true, undefined])
})

// ----- the reading, with something standing in for the model -----
function pretend(code: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-read-')), app = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-app-'))
  fs.writeFileSync(path.join(dir, 'a'), A); fs.writeFileSync(path.join(dir, 'b'), B); for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) fs.writeFileSync(path.join(app, f), '')
  fs.writeFileSync(path.join(app, 'reader.cjs'), `const { parentPort } = require('node:worker_threads'), fs = require('node:fs'), dir = ${JSON.stringify(dir)};\n${code}`)
  return { r: new Reader(dir, app, parts), dir }
}
const shade = (v: number) => ({ w: 20, h: 20, d: new Uint8ClampedArray(400).fill(v) }), ANSWER = `{ tex: 'x', others: [], sure: true }`
const awake = async (f: () => Promise<void>) => { const t = setInterval(() => {}, 50), loud = console.error; console.error = () => {}; try { await f() } finally { clearInterval(t); console.error = loud } }
test('two photos at once each get their own answer', () => awake(async () => {
  const { r } = pretend(`let px; parentPort.on('message', async (m) => { px = m.px; await new Promise((k) => setTimeout(k, 40)); parentPort.postMessage({ id: m.id, reading: { tex: px[0] > 0 ? 'white' : 'black', others: [], sure: true } }) })`)
  const all = await Promise.all([r.read(shade(0)), r.read(shade(255)), r.read(shade(0))]); r.close(); assert.deepEqual(all.map((x) => x.tex), ['black', 'white', 'black'])
}))
test('a reader that didn’t start gets another go', () => awake(async () => {
  const { r, dir } = pretend(`const bad = !fs.existsSync(dir + '/tried'); fs.writeFileSync(dir + '/tried', ''); parentPort.on('message', (m) => parentPort.postMessage(bad ? { id: m.id, error: 'out of memory' } : { id: m.id, reading: ${ANSWER} }))`)
  await assert.rejects(r.read(shade(0)), /couldn’t read/); assert.ok(fs.existsSync(dir + '/tried')); assert.equal((await r.read(shade(0))).tex, 'x'); r.close()
}))
test('a reader that can’t be unpacked says so in plain words', { skip: process.platform === 'win32' }, () => awake(async () => {
  const { r, dir } = pretend(`parentPort.on('message', (m) => parentPort.postMessage({ id: m.id, reading: ${ANSWER} }))`); fs.chmodSync(dir, 0o500)
  try { await assert.rejects(r.read(shade(0)), /couldn’t start/) } finally { fs.chmodSync(dir, 0o700) }
  assert.equal((await r.read(shade(0))).tex, 'x'); r.close()
}))
test('putting the reader away doesn’t upset the next photo', () => awake(async () => {
  const { r } = pretend(`parentPort.on('message', (m) => setTimeout(() => parentPort.postMessage({ id: m.id, reading: ${ANSWER} }), 150))`)
  await r.read(shade(0)); r.close(); assert.equal((await r.read(shade(0))).tex, 'x')
  const late = r.read(shade(0)); setTimeout(() => r.close(), 40); await assert.rejects(late, /closed/); r.close()
}))
test('only the person at this computer can reach the reader', async () => {
  const mac = await start(5750), far = await start(5760, 'hosted'), app = { 'X-Photon-App': '1' }, asked: string[] = []
  for (const a of [mac.app, far.app]) Object.assign(a.reader, { fetch: () => { asked.push('get') }, stop: () => { asked.push('stop') }, remove: async () => { asked.push('remove') }, read: async () => { asked.push('read'); return { tex: 'x', others: [], sure: true } } }) // Nothing is downloaded, even if this goes wrong.
  const photo = new Uint8Array([2, 0, 2, 0, 9, 9, 9, 9])
  try {
    const p = (await mac.me.call('POST', '/api/projects', { name: 'Shared' })).json, url = (await mac.me.call('POST', `/api/p/${p.id}/share`, { role: 'edit' })).json.url as string
    const bo = mac.as((await mac.as().call('POST', '/api/join', { token: url.split('/').pop(), name: 'Bo', app: true }, app)).json.token)
    assert.equal((await bo.call('GET', `/api/p/${p.id}`)).status, 200, 'the friend couldn’t get in at all')
    await far.as().call('POST', '/api/signup', { name: 'zed', password: 'long enough pass', code: far.app.store.newCode() })
    const zed = far.as((await far.as().call('POST', '/api/login', { name: 'zed', password: 'long enough pass' }, app)).json.token)
    assert.equal((await zed.call('GET', '/api/projects')).status, 200)
    for (const [who, c] of [['a friend', bo], ['a stranger', mac.as()], ['somebody with an account', zed], ['a stranger on the server', far.as()]] as const) {
      for (const what of ['get', 'stop', 'remove']) assert.ok([401, 403].includes((await c.call('POST', '/api/reader', { what })).status), `${who} could ask for ${what}`)
      assert.ok([401, 403].includes((await c.call('GET', '/api/reader')).status), who)
      for (const r of ['/api/reader/read', '/api/jpeg']) assert.ok([401, 403].includes((await c.call('POST', r, photo)).status), `${who} ${r}`)
      assert.ok(!(await c.call('GET', '/api/me')).json?.reader, who)
    }
    assert.deepEqual(asked, [])
    assert.equal((await mac.me.call('POST', '/api/reader/read', photo)).json.tex, 'x')
    for (const bad of [new Uint8Array(0), new Uint8Array([2, 0, 2, 0, 9]), new Uint8Array([0, 0, 0, 0])]) assert.equal((await mac.me.call('POST', '/api/reader/read', bad)).status, 400)
    // Another website open in the same computer's browser
    assert.equal((await mac.as().call('POST', '/api/reader', { what: 'remove' }, { Origin: 'https://evil.example', Cookie: `photon_${new URL(mac.url).port}=${mac.app.localToken}` })).status, 403)
    assert.deepEqual(asked, ['read'])
  } finally { await mac.stop(); await far.stop() }
})
