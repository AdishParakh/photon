// Two real Photons with a small switchboard between them, so that the connection can be cut, frozen or refused.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { pathToFileURL } from 'node:url'
import * as M from '../server/mirror.ts'
import { Overleaf } from '../server/overleaf.ts'
import { sha } from '../server/util.ts'
import { start, until } from './help.ts'

type Server = Awaited<ReturnType<typeof start>>
interface Side { s: Server; dir: string; id: string }
let own: Server, friend: Server, line: Awaited<ReturnType<typeof switchboard>>
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function switchboard(port: number, to: number) {
  process.setMaxListeners(100)
  const open = new Set<net.Socket>(), on = { mode: 'on' as 'on' | 'off' | '503', docs: true }
  const srv = net.createServer((a) => {
    a.on('error', () => {})
    if (on.mode === 'off') return void a.destroy()
    if (on.mode === '503') return void a.once('data', () => a.end('HTTP/1.1 503 Busy\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'))
    const b = net.connect(to, '127.0.0.1'); a.once('data', (d) => { if (!on.docs && /^GET \/ws\/doc/.test(String(d))) return void a.destroy(); b.write(d); a.pipe(b) })
     b.on('error', () => a.destroy()); a.on('close', () => b.destroy()); b.on('close', () => a.destroy())
    b.pipe(a); open.add(a); a.on('close', () => open.delete(a))
    a.on('frozen', () => { a.unpipe(b); b.unpipe(a); a.pause(); b.pause() })
  })
  while (!(await new Promise((ok) => { srv.once('error', () => ok(false)); srv.listen(port, '127.0.0.1', () => ok(true)) }))) port++
  return { at: `http://127.0.0.1:${port}`, off: () => { on.mode = 'off'; for (const a of open) a.destroy() }, busy: () => { on.mode = '503'; for (const a of open) a.destroy() }, on: () => { on.mode = 'on' }, docs: (yes: boolean) => { on.docs = yes }, freeze: () => { for (const a of open) a.emit('frozen') }, end: () => { on.mode = 'off'; for (const a of open) a.destroy(); srv.close() } }
}
const put = (dir: string, files: Record<string, string>) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t) } }
const look = (dir: string): Record<string, string> => Object.fromEntries(!fs.existsSync(dir) ? [] : fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/')).sort().flatMap((f) => { try { return [[f, fs.readFileSync(path.join(dir, f), 'utf8')]] } catch { return [] } }))
const live = async (x: Side) => (await x.s.app.live.get(x.id))!
/** A folder on the owner's side and its copy on the friend's, in step. */
async function pair(name: string, files: Record<string, string>, role = 'edit'): Promise<[Side, Side]> {
  const dir = path.join(own.dir, name); fs.mkdirSync(dir); put(dir, files)
  const id = (await own.me.call('POST', '/api/projects', { dir })).json.id as string, token = (await own.me.call('POST', `/api/p/${id}/share`, { role })).json.url.split('/').pop()
  process.env.PHOTON_PROJECTS = path.join(friend.dir, 'projects')
  own.app['tries'].clear()
  const got = (await friend.me.call('POST', '/api/join-remote', { link: `${line.at}/j/${token}`, name: 'Friend' })).json; assert.ok(got.id, got.error); const b = { s: friend, dir: path.join(friend.dir, 'projects', name), id: got.id as string }
  await friend.me.call('GET', `/api/p/${b.id}`)
  await until(async () => JSON.stringify(look(b.dir)) === JSON.stringify(look(dir)) && (await live(b)).mirrorState?.state === 'live', `${name} to copy across`)
  return [{ s: own, dir, id }, b]
}
const rename = async (x: Side, from: string, to: string, more: object = {}) => { const r = await x.s.me.call('POST', `/api/p/${x.id}/rename`, { from, to, ...more }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json }
const write = async (x: Side, f: string, words: string) => { const t = await x.s.me.type(x.id, f); try { t.text.insert(t.text.length, words); await until(() => look(x.dir)[f]?.includes(words.trim()), `“${words.trim()}” to be saved`) } finally { t.end() } }
const offline = async (b: Side) => { line.off(); await until(async () => (await live(b)).mirrorState?.state === 'offline', 'it to be offline') }
/** Both folders hold exactly this, and go on doing so. */
async function both(a: Side, b: Side, want: Record<string, string | RegExp>) {
  const ok = (d: string) => { const now = look(d); return Object.keys(now).join() === Object.keys(want).sort().join() && Object.entries(want).every(([f, t]) => (typeof t === 'string' ? now[f] === t : t.test(now[f]))) }
  const say = (e?: Error) => new Error(`${e?.message ?? 'It didn’t last'}\nowner: ${JSON.stringify(look(a.dir))}\nfriend: ${JSON.stringify(look(b.dir))}`)
  const same = () => ok(a.dir) && ok(b.dir) && JSON.stringify(look(a.dir)) === JSON.stringify(look(b.dir))
  await until(same, 'both sides to agree', 12_000).catch((e) => { throw say(e) })
  await wait(1800); if (!same()) throw say()
}
before(async () => {
  Object.assign(M.limits, { look: 300, hello: 2000 })
  process.env.PHOTON_TEST_GIT = '1'
  own = await start(5740); friend = await start(5760); line = await switchboard(5790, own.app.config.port + 1); await own.app.listenLan()
})
after(async () => { line.end(); await friend.stop(); await own.stop() })

test('a rename while both are connected', { concurrency: true }, async (t) => {
  const main = '\\input{intro}\n'
  await Promise.all([
    t.test('of a text, by the owner', async () => {
      const [a, b] = await pair('on-text', { 'main.tex': main, 'intro.tex': 'hello\n' })
      assert.deepEqual((await rename(a, 'intro.tex', 'introduction.tex', { refs: true })).changed, ['main.tex'])
      await both(a, b, { 'main.tex': '\\input{introduction}\n', 'introduction.tex': 'hello\n' })
      await write(b, 'introduction.tex', 'more\n'); await both(a, b, { 'main.tex': '\\input{introduction}\n', 'introduction.tex': 'hello\nmore\n' })
    }),
    t.test('of a text, by the friend', async () => {
      const [a, b] = await pair('on-back', { 'main.tex': main, 'intro.tex': 'hello\n' })
      await rename(b, 'intro.tex', 'introduction.tex', { refs: true }); await both(a, b, { 'main.tex': '\\input{introduction}\n', 'introduction.tex': 'hello\n' })
    }),
    t.test('of a picture', async () => {
      const [a, b] = await pair('on-pic', { 'main.tex': 'x\n', 'pic.png': 'PNG' })
      await rename(a, 'pic.png', 'figures/photo.png'); await both(a, b, { 'main.tex': 'x\n', 'figures/photo.png': 'PNG' })
    }),
    t.test('of a folder with many files', async () => {
      const inside = (d: string) => Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [[`${d}/s${n}.tex`, `part ${n}\n`], [`${d}/p${n}.png`, `PNG${n}`]]))
      const [a, b] = await pair('on-folder', { 'main.tex': 'x\n', ...inside('parts/a') })
      await rename(a, 'parts/a', 'chapters/b'); await both(a, b, { 'main.tex': 'x\n', ...inside('chapters/b') })
      assert.notEqual((await live(b)).mirrorState?.state, 'paused')
      await rename(b, 'chapters', 'sections'); await both(a, b, { 'main.tex': 'x\n', ...inside('sections/b') })
      for (const d of [a, b]) assert.ok(!fs.existsSync(path.join(d.dir, 'chapters')))
    }),
    t.test('and then a new file under the old name', async () => {
      const [a, b] = await pair('on-again', { 'main.tex': 'x\n', 'intro.tex': 'first\n', 'pic.png': 'PNG' })
      await rename(a, 'intro.tex', 'old.tex'); await a.s.me.call('PUT', `/api/p/${a.id}/upload?path=intro.tex`, Buffer.from('second\n'))
      await rename(a, 'pic.png', 'old.png'); await a.s.me.call('PUT', `/api/p/${a.id}/upload?path=pic.png`, Buffer.from('NEW'))
      await both(a, b, { 'main.tex': 'x\n', 'old.tex': 'first\n', 'intro.tex': 'second\n', 'old.png': 'PNG', 'pic.png': 'NEW' })
    }),
    t.test('of two files to each other’s names', async () => {
      const [a, b] = await pair('on-swap', { 'a.tex': 'this was a\n', 'b.tex': 'this was b\n' })
      await rename(a, 'a.tex', 't.tex'); await rename(a, 'b.tex', 'a.tex'); await rename(a, 't.tex', 'b.tex')
      await both(a, b, { 'a.tex': 'this was b\n', 'b.tex': 'this was a\n' })
    }),
    t.test('onto the name of one that was deleted', async () => {
      const [a, b] = await pair('on-over', { 'main.tex': 'old\n', 'draft.tex': 'new\n' })
      await a.s.me.call('POST', `/api/p/${a.id}/delete`, { path: 'main.tex' }); await rename(a, 'draft.tex', 'main.tex')
      await both(a, b, { 'main.tex': 'new\n' })
    }),
    t.test('by another program, on either side', async () => {
      const [a, b] = await pair('on-finder', { 'main.tex': 'x\n', 'one.tex': 'text one\n', 'two.tex': 'text two\n' }), id = async (x: Side, f: string) => (await x.s.me.call('GET', `/api/p/${x.id}/doc?path=${f}`)).json.docId
      const one = await id(a, 'one.tex'), two = await id(a, 'two.tex')
      fs.renameSync(path.join(a.dir, 'one.tex'), path.join(a.dir, 'uno.tex')); fs.mkdirSync(path.join(b.dir, 'd')); fs.renameSync(path.join(b.dir, 'two.tex'), path.join(b.dir, 'd/due.tex'))
      await both(a, b, { 'main.tex': 'x\n', 'uno.tex': 'text one\n', 'd/due.tex': 'text two\n' })
      for (const x of [a, b]) { assert.equal(await id(x, 'uno.tex'), one); assert.equal(await id(x, 'd/due.tex'), two) }
    }),
    t.test('of capitals only', async () => {
      const [a, b] = await pair('on-caps', { 'main.tex': 'x\n', 'Intro.tex': 'hello\n' })
      await rename(a, 'Intro.tex', 'intro.tex'); await both(a, b, { 'main.tex': 'x\n', 'intro.tex': 'hello\n' })
      await rename(b, 'intro.tex', 'INTRO.tex'); await both(a, b, { 'main.tex': 'x\n', 'INTRO.tex': 'hello\n' })
    }),
    t.test('while the other person is typing in it', async () => {
      const [a, b] = await pair('on-typing', { 'main.tex': 'x\n', 'intro.tex': 'start\n' }), y = await b.s.me.type(b.id, 'intro.tex')
      let n = 0, going = true
      const typing = (async () => { while (going) { y.text.insert(y.text.length, `w${n++}\n`); await wait(25) } })()
      await wait(400); await rename(a, 'intro.tex', 'moved.tex'); await wait(1500); going = false; await typing
      await both(a, b, { 'main.tex': 'x\n', 'moved.tex': 'start\n' + Array.from({ length: n }, (_, i) => `w${i}\n`).join('') }); y.end()
    }),
  ])
})
test('a rename with no connection', { concurrency: true }, async (t) => {
  const many = (d: string) => Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [`${d}/s${n}.tex`, `part ${n}\n`]))
  const cases: [string, Record<string, string>, (a: Side, b: Side) => Promise<unknown>, Record<string, string | RegExp>][] = [
    ['there, while writing in it here', { 'e.tex': 'start\n' }, async (a, b) => { await rename(a, 'e.tex', 'final.tex'); await write(a, 'final.tex', 'OWNER\n'); await write(b, 'e.tex', 'FRIEND\n') }, { 'final.tex': /^start\n(OWNER\nFRIEND\n|FRIEND\nOWNER\n)$/ }],
    ['here, while somebody writes in it there', { 'e.tex': 'start\n', 'main.tex': '\\input{e}\n' }, async (a, b) => { await write(a, 'e.tex', 'A PARAGRAPH THE OWNER WROTE\n'); await rename(b, 'e.tex', 'final.tex', { refs: true }) }, { 'final.tex': 'start\nA PARAGRAPH THE OWNER WROTE\n', 'main.tex': '\\input{final}\n' }],
    ['on both sides, to different names', { 'e.tex': 'start\n', 'p.png': 'PNG' }, async (a, b) => { await rename(a, 'e.tex', 'one.tex'); await write(a, 'one.tex', 'OWNER\n'); await rename(b, 'e.tex', 'two.tex'); await write(b, 'two.tex', 'FRIEND\n'); await rename(a, 'p.png', 'p1.png'); await rename(b, 'p.png', 'p2.png') }, { 'one.tex': /^start\n(OWNER\nFRIEND\n|FRIEND\nOWNER\n)$/, 'p1.png': 'PNG' }],
    ['on both sides, to the same name', { 'e.tex': 'start\n' }, async (a, b) => { await rename(a, 'e.tex', 'same.tex'); await rename(b, 'e.tex', 'same.tex'); await write(b, 'same.tex', 'FRIEND\n') }, { 'same.tex': 'start\nFRIEND\n' }],
    ['there, and a new file under the old name, written in here', { 'e.tex': 'start\n' }, async (a, b) => { await rename(a, 'e.tex', 'old.tex'); await a.s.me.call('PUT', `/api/p/${a.id}/upload?path=e.tex`, Buffer.from('brand new\n')); await write(b, 'e.tex', 'FRIEND\n') }, { 'old.tex': 'start\nFRIEND\n', 'e.tex': 'brand new\n' }],
    ['here, and a new file there under the old name', { 'e.tex': 'start\n' }, async (a, b) => { await rename(b, 'e.tex', 'mine.tex'); await a.s.me.call('POST', `/api/p/${a.id}/delete`, { path: 'e.tex' }); await a.s.me.call('PUT', `/api/p/${a.id}/upload?path=e.tex`, Buffer.from('brand new\n')) }, { 'mine.tex': 'start\n', 'e.tex': 'brand new\n' }],
    ['of a folder here, with a new file in the old one there', { 'main.tex': 'x\n', ...many('a') }, async (a, b) => { await rename(b, 'a', 'b'); await write(a, 'a/s1.tex', 'OWNER\n'); await a.s.me.call('PUT', `/api/p/${a.id}/upload?path=a/new.tex`, Buffer.from('new\n')) }, { 'main.tex': 'x\n', ...many('b'), 'b/s1.tex': 'part 1\nOWNER\n', 'b/new.tex': 'new\n' }],
    ['of a folder there, with a new file in the old one here', { 'main.tex': 'x\n', ...many('a') }, async (a, b) => { await rename(a, 'a', 'b'); await write(b, 'a/s1.tex', 'FRIEND\n'); put(b.dir, { 'a/new.tex': 'new\n' }) }, { 'main.tex': 'x\n', ...many('b'), 'b/s1.tex': 'part 1\nFRIEND\n', 'b/new.tex': 'new\n' }],
    ['there, to a name that was made here meanwhile', { 'e.tex': 'start\n', 'p.png': 'PNG' }, async (a, b) => { await rename(a, 'e.tex', 'n.tex'); put(b.dir, { 'n.tex': 'the friend’s own\n', 'q.png': 'OTHER' }); await rename(a, 'p.png', 'q.png') }, { 'n.tex': 'start\n', 'n (my copy).tex': 'the friend’s own\n', 'q.png': 'PNG', 'q (my copy).png': 'OTHER' }],
    ['here, to a name that was made there meanwhile', { 'e.tex': 'start\n' }, async (a, b) => { await rename(b, 'e.tex', 'n.tex'); put(a.dir, { 'n.tex': 'the owner’s own\n' }) }, { 'n.tex': 'the owner’s own\n', 'n (my copy).tex': 'start\n' }],
    ['by another program here, while somebody writes there', { 'e.tex': 'start\n', 'f.tex': 'else\n' }, async (a, b) => { await write(a, 'e.tex', 'OWNER\n'); fs.renameSync(path.join(b.dir, 'e.tex'), path.join(b.dir, 'g.tex')) }, { 'f.tex': 'else\n', 'g.tex': 'start\nOWNER\n' }],
    ['of a picture there, changed here', { 'p.png': 'PNG', 'r.png': 'RED' }, async (a, b) => { await rename(a, 'p.png', 'q.png'); put(b.dir, { 'p.png': 'BETTER' }); await rename(b, 'r.png', 's.png'); put(a.dir, { 'r.png': 'REDDER' }) }, { 'q.png': 'BETTER', 's.png': 'REDDER' }],
    ['not at all: deleted on both sides, then made again there', { 'main.tex': 'x\n', 'e.tex': 'start\n', 'p.png': 'PNG' }, async (a, b) => { for (const x of [a, b]) for (const f of ['e.tex', 'p.png']) await x.s.me.call('POST', `/api/p/${x.id}/delete`, { path: f }); put(a.dir, { 'e.tex': 'again\n', 'p.png': 'AGAIN' }) }, { 'main.tex': 'x\n', 'e.tex': 'again\n', 'p.png': 'AGAIN' }],
  ]
  // Once with the connection coming back by itself, and once with Photon started afresh.
  cases.push(...cases.map(([name, ...x]) => [`${name}, then started again`, ...x] as typeof cases[0])); const half = cases.length / 2
  const made: [Side, Side][] = []; for (const [i, [, files]] of cases.entries()) made.push(await pair(`off-${i}`, files))
  line.off(); await until(async () => (await Promise.all(made.map(([, b]) => live(b)))).every((l) => l.mirrorState?.state === 'offline'), 'everything to be offline')
  const did = await Promise.all(cases.map(([, , act], i) => act(...made[i]).then(() => undefined, (e: Error) => e)))
  const stopped = await Promise.all(made.slice(half).map(async ([, b]) => { const l = await live(b); l.mirror!.stop(); return l }))
  line.on(); for (const l of stopped) l.startMirror()
  await Promise.all(cases.map(([name, , , want], i) => t.test(name, async () => { if (did[i]) throw did[i]; await both(...made[i], want) })))
})
test('a rename made on the phone reaches the Mac, and one made on the Mac reaches the server', async () => {
  const far = await start(5650, 'hosted'), mac = await start(5670), pass = 'long enough pass'
  try {
    assert.equal((await mac.me.call('POST', '/api/account', { url: far.url, name: 'ana', password: pass, code: far.app.store.newCode() })).status, 200)
    const phone = far.as((await far.as().call('POST', '/api/login', { name: 'ana', password: pass }, { 'X-Photon-App': '1' })).json.token)
    process.env.PHOTON_PROJECTS = path.join(mac.dir, 'projects')
    const dir = path.join(mac.dir, 'notes'); fs.mkdirSync(dir); put(dir, { 'main.tex': '\\input{intro}\n', 'intro.tex': 'hello\n', 'pic.png': 'PNG' })
    const b = { s: mac, dir, id: (await mac.me.call('POST', '/api/projects', { dir })).json.id as string }; assert.equal((await mac.me.call('POST', `/api/p/${b.id}/cloud`, {})).status, 200)
    const on = mac.app.store.data.projects[b.id].remote!.projectId, a = { s: far, dir: far.app.store.data.projects[on].dir, id: on }
    await both(a, b, { 'main.tex': '\\input{intro}\n', 'intro.tex': 'hello\n', 'pic.png': 'PNG' })
    const t = await phone.type(on, 'intro.tex')
    assert.equal((await phone.call('POST', `/api/p/${on}/rename`, { from: 'intro.tex', to: 'start.tex', refs: true })).status, 200); t.text.insert(0, 'phone ')
    await both(a, b, { 'main.tex': '\\input{start}\n', 'start.tex': 'phone hello\n', 'pic.png': 'PNG' })
    await rename(b, 'start.tex', 'parts/one.tex', { refs: true }); await rename(b, 'pic.png', 'parts/pic.png'); t.text.insert(0, 'still ')
    await both(a, b, { 'main.tex': '\\input{parts/one}\n', 'parts/one.tex': 'still phone hello\n', 'parts/pic.png': 'PNG' }); t.end()
  } finally { await mac.stop(); await far.stop() }
})
test('a taken name is explained on the joined side too, and nothing is renamed', async () => {
  const [a, b] = await pair('taken', { 'ch.tex': 'one\n', 'notes.tex': 'two\n' })
  for (const x of [a, b]) { const r = await x.s.me.call('POST', `/api/p/${x.id}/rename`, { from: 'ch.tex', to: 'notes.tex' }); assert.equal(r.status, 409); assert.equal(r.json.error, 'Something with that name is already there.') }
  // Taken on the owner's side only, by something that hasn't crossed over.
  fs.mkdirSync(path.join(a.dir, 'plans')); const r = await b.s.me.call('POST', `/api/p/${b.id}/rename`, { from: 'ch.tex', to: 'plans' }); assert.equal(r.status, 409); assert.equal(r.json.error, 'Something with that name is already there.')
  await both(a, b, { 'ch.tex': 'one\n', 'notes.tex': 'two\n' })
})
test('a name the other side can’t give is kept here, and the text stays shared', async () => {
  const [a, b] = await pair('apart', { 'main.tex': 'x\n', 'ch.tex': 'one\n' })
  line.off(); await until(async () => (await live(b)).mirrorState?.state === 'offline', 'it to be offline')
  fs.mkdirSync(path.join(a.dir, 'new.tex')); await rename(b, 'ch.tex', 'new.tex'); line.on()
  await until(async () => /new\.tex.*already there/.test((await live(b)).mirrorState?.note ?? ''), 'a word about it')
  await write(a, 'ch.tex', 'OWNER\n'); await write(b, 'new.tex', 'FRIEND\n')
  await until(() => look(b.dir)['new.tex'] === 'one\nOWNER\nFRIEND\n' && look(a.dir)['ch.tex'] === look(b.dir)['new.tex'], 'the words to cross'); assert.deepEqual(Object.keys(look(a.dir)), ['ch.tex', 'main.tex'])
  fs.rmdirSync(path.join(a.dir, 'new.tex')); await both(a, b, { 'main.tex': 'x\n', 'new.tex': 'one\nOWNER\nFRIEND\n' })
})
test('somebody who can only look gets the owner’s names and files back', async () => {
  const [a, b] = await pair('reader', { 'main.tex': 'x\n', 'ch.tex': 'one\n', 'pic.png': 'PNG' }, 'view')
  fs.renameSync(path.join(b.dir, 'ch.tex'), path.join(b.dir, 'mine.tex')); fs.renameSync(path.join(b.dir, 'pic.png'), path.join(b.dir, 'mine.png')); fs.rmSync(path.join(b.dir, 'main.tex'))
  await both(a, b, { 'main.tex': 'x\n', 'ch.tex': 'one\n', 'pic.png': 'PNG' })
  await rename(a, 'ch.tex', 'two.tex'); await both(a, b, { 'main.tex': 'x\n', 'two.tex': 'one\n', 'pic.png': 'PNG' })
})
test('syncing picks up by itself after the server was busy', async () => {
  const [a, b] = await pair('busy', { 'main.tex': 'x\n' })
  line.busy(); await until(async () => (await live(b)).mirrorState?.state === 'offline', 'it to notice'); await wait(1500); line.on()
  put(a.dir, { 'there.png': 'THERE' }); put(b.dir, { 'here.png': 'HERE' })
  await both(a, b, { 'main.tex': 'x\n', 'there.png': 'THERE', 'here.png': 'HERE' }); assert.equal((await live(b)).mirrorState?.state, 'live')
})
test('a connection that died without a word is noticed', async () => {
  const [a, b] = await pair('sleep', { 'main.tex': 'x\n' })
  // Only here: everywhere else, starting afresh every few seconds would hide whatever isn’t passed on by itself.
  const { quiet } = M.limits; M.limits.quiet = 2500
  try { await wait(3000); line.freeze(); put(a.dir, { 'photo.png': 'PHOTO' }); await both(a, b, { 'main.tex': 'x\n', 'photo.png': 'PHOTO' }) } finally { M.limits.quiet = quiet }
})
test('a file that’s too big stays here and holds nothing else up', async () => {
  const [a, b] = await pair('big', { 'main.tex': 'x\n' })
  fs.closeSync(fs.openSync(path.join(b.dir, 'data.zip'), 'w')); fs.truncateSync(path.join(b.dir, 'data.zip'), 101e6); put(b.dir, { 'photo.png': 'PHOTO' })
  await until(() => look(a.dir)['photo.png'] === 'PHOTO', 'the picture to cross', 10_000)
  const s = await until(async () => { const m = (await live(b)).mirrorState; return m?.note ? m : undefined }, 'a word about it'); assert.equal(s.state, 'live'); assert.match(s.note!, /“data\.zip” is over 100 MB, so it stays only on this computer\./)
  assert.ok(!fs.existsSync(path.join(a.dir, 'data.zip')))
  fs.rmSync(path.join(b.dir, 'data.zip')); await until(async () => !(await live(b)).mirrorState?.note, 'the note to go')
})
test('each side keeps its own PDF of the document, but one that’s used as a picture goes across', async () => {
  const [a, b] = await pair('pdfs', { 'main.tex': '\\includegraphics[width=1cm]{figures/plot.pdf}\n', 'figures/plot.tex': 'plot\n' })
  put(a.dir, { 'main.pdf': 'made here', 'figures/plot.pdf': 'a plot', 'other.pdf': 'a scan' }); put(b.dir, { 'main.pdf': 'made there' })
  await until(() => look(b.dir)['figures/plot.pdf'] === 'a plot' && look(b.dir)['other.pdf'] === 'a scan', 'the pictures'); await wait(2000)
  const names = ['figures/plot.pdf', 'figures/plot.tex', 'main.pdf', 'main.tex', 'other.pdf']
  for (const [x, t] of [[a, 'made here'], [b, 'made there']] as const) { assert.deepEqual(Object.keys(look(x.dir)), names); assert.equal(look(x.dir)['main.pdf'], t) }
  await rename(a, 'main.tex', 'essay.tex'); await until(() => look(b.dir)['essay.tex'], 'the rename'); await wait(1500)
  for (const x of [a, b]) assert.ok(!Object.keys(look(x.dir)).some((f) => /my copy/.test(f)), Object.keys(look(x.dir)).join())
})
test('empty folders are listed', async () => {
  const dir = path.join(own.dir, 'folders'); fs.mkdirSync(dir); put(dir, { 'main.tex': 'x\n', 'build/main.aux': 'x' })
  const id = (await own.me.call('POST', '/api/projects', { dir })).json.id, e = own.me.events(id); await e.open(); await wait(400); const n = e.seen.length
  assert.equal((await own.me.call('POST', `/api/p/${id}/create`, { path: 'figures/raw', dir: true })).status, 200)
  for (const r of ['', '/tree']) { const j = (await own.me.call('GET', `/api/p/${id}${r}`)).json; assert.deepEqual(j.dirs, ['figures', 'figures/raw']); assert.deepEqual(j.tree.map((f: any) => f.path), ['main.tex']) }
  await until(() => e.seen.slice(n).some((m) => m.type === 'tree'), 'the page to hear of it'); e.end()
})
test('a folder that others emptied or deleted goes here too', async () => {
  const [a, b] = await pair('emptied', { 'main.tex': 'x\n', 'figs/p.png': 'PNG', 'parts/one.tex': 'one\n' })
  await a.s.me.call('POST', `/api/p/${a.id}/delete`, { path: 'figs' }); await b.s.me.call('POST', `/api/p/${b.id}/delete`, { path: 'parts' })
  await both(a, b, { 'main.tex': 'x\n' }); for (const x of [a, b]) assert.deepEqual((await x.s.me.call('GET', `/api/p/${x.id}/tree`)).json.dirs, [])
})

test('a new file whose text can’t be followed yet is all here, and so is what’s typed in it', async () => {
  const [a, b] = await pair('halfway', { 'main.tex': 'x\n' }); line.docs(false)
  try {
    put(b.dir, { 'new.tex': 'a chapter\n' }); await until(() => look(a.dir)['new.tex'], 'it to go up'); await wait(1500)
    const y = await b.s.me.type(b.id, 'new.tex'), shown = y.text.toString(); y.end(); assert.equal(shown, 'a chapter\n')
    await write(b, 'new.tex', 'typed on the train\n'); await write(a, 'new.tex', 'OWNER\n')
    const l = await live(b); await l.stop(); b.s.app.live.delete(b.id)
  } finally { line.docs(true) }
  await b.s.me.call('GET', `/api/p/${b.id}`); await both(a, b, { 'main.tex': 'x\n', 'new.tex': /^a chapter\n(OWNER\ntyped on the train\n|typed on the train\nOWNER\n)$/ })
})
test('a name used again after both sides deleted it starts a new text, once', async () => {
  const [a, b] = await pair('reused', { 'main.tex': 'x\n', 'ch.tex': 'old words\n' }); await offline(b)
  for (const x of [a, b]) { await (await live(x)).stop(); x.s.app.live.delete(x.id) } // so that nobody has it open
  for (const x of [a, b]) { await x.s.me.call('GET', `/api/p/${x.id}`); await x.s.me.call('POST', `/api/p/${x.id}/delete`, { path: 'ch.tex' }) }
  line.on(); await until(async () => (await live(b)).mirrorState?.state === 'live', 'the connection')
  await b.s.me.call('POST', `/api/p/${b.id}/create`, { path: 'ch.tex' }); await write(b, 'ch.tex', 'hello there\n'); await both(a, b, { 'main.tex': 'x\n', 'ch.tex': 'hello there\n' })
})
test('a file one side deleted comes back if the other wrote in it with no connection', async () => {
  const [a, b] = await pair('doubt', { 'main.tex': 'x\n', 'e.tex': 'start\n', 'f.tex': 'start\n', 'g.tex': 'g\n', 'h.tex': 'h\n' }); await offline(b); const bin = (x: Side, f: string) => x.s.me.call('POST', `/api/p/${x.id}/delete`, { path: f })
  await bin(a, 'e.tex'); await bin(a, 'g.tex'); await write(b, 'e.tex', 'FRIEND\n'); await bin(b, 'f.tex'); await bin(b, 'h.tex'); await write(a, 'f.tex', 'OWNER\n'); line.on()
  await both(a, b, { 'main.tex': 'x\n', 'e.tex': 'start\nFRIEND\n', 'f.tex': 'start\nOWNER\n' })
  await bin(a, 'e.tex'); await both(a, b, { 'main.tex': 'x\n', 'f.tex': 'start\nOWNER\n' }) // with a connection, deleted is deleted
})
test('a folder with most of the files in it can be deleted, but a folder that’s suddenly empty is a mistake', async () => {
  const figs = (d: string) => Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [`${d}/p${n}.png`, `PNG${n}`]))
  const [a, b] = await pair('most', { 'main.tex': 'x\n', ...figs('one') }), paused = async () => (await live(b)).mirrorState?.state === 'paused'
  await a.s.me.call('POST', `/api/p/${a.id}/delete`, { path: 'one' }); await both(a, b, { 'main.tex': 'x\n' })
  put(a.dir, figs('two')); await both(a, b, { 'main.tex': 'x\n', ...figs('two') })
  await b.s.me.call('POST', `/api/p/${b.id}/delete`, { path: 'two' }); await both(a, b, { 'main.tex': 'x\n' })
  put(a.dir, figs('three')); await both(a, b, { 'main.tex': 'x\n', ...figs('three') })
  for (const f of ['main.tex', 'three']) fs.renameSync(path.join(a.dir, f), path.join(own.dir, `away-${f}`))
  await until(paused, 'syncing to pause'); await wait(1000); assert.equal(Object.keys(look(b.dir)).length, 9)
  for (const f of ['main.tex', 'three']) fs.renameSync(path.join(own.dir, `away-${f}`), path.join(a.dir, f))
  await both(a, b, { 'main.tex': 'x\n', ...figs('three') }); assert.ok(!(await paused()))
})
test('which PDFs are made from the .tex beside them', async () => {
  const own = async (main: string) => [...await M.ownPdfs(['main.tex', 'main.pdf', 'f/a b.tex', 'f/a b.pdf', 'scan.pdf'], async (f) => (f === 'main.tex' ? main : 'x'))].sort()
  assert.deepEqual(await own('\\href{https://x.org/main.pdf}{here}'), ['f/a b.pdf', 'main.pdf'])
  for (const t of ['\\includegraphics<2->[width=1cm]{f/a b}', '\\includegraphics[a=1][b]{f/a b.pdf}', '\\adjincludegraphics{a b}', '\\myfigure{f/a b.pdf}{A caption}', '\\includepdf[pages={1,2}]{f/a b.pdf}']) assert.deepEqual(await own(t), ['main.pdf'], t)
})
test('a word typed while the file is being written isn’t taken for one that another program removed', async () => {
  const dir = path.join(own.dir, 'slow'); fs.mkdirSync(dir); put(dir, { 'main.tex': 'hello\n' }); const id = (await own.me.call('POST', '/api/projects', { dir })).json.id; await own.me.call('GET', `/api/p/${id}`)
  const d = await (await live({ s: own, dir, id })).project.openPath('main.tex'), at = path.join(dir, 'main.tex'), write = fs.promises.writeFile
  fs.promises.writeFile = (async (...x: Parameters<typeof write>) => { await write(...x); if (x[0] === at) await wait(200) }) as typeof write
  try {
    d.text.insert(0, 'one '); const saving = d.flush(); await until(() => look(dir)['main.tex'] === 'one hello\n', 'the first word'); d.text.insert(0, 'two '); await saving
    assert.equal(d.saved, 'one hello\n'); fs.writeFileSync(at, 'one hello\nfrom elsewhere\n'); await d.checkDisk()
    assert.equal(d.text.toString(), 'two one hello\nfrom elsewhere\n'); await until(() => look(dir)['main.tex'] === d.text.toString(), 'all of it to be saved')
  } finally { fs.promises.writeFile = write }
})
test('a rename while the file is being opened, a folder that goes away for a while, and an older copy of a deleted file', async (x) => {
  const mk = async (n: string, files: Record<string, string>) => { const dir = path.join(own.dir, n); fs.mkdirSync(dir); put(dir, files); const x = { s: own, dir, id: (await own.me.call('POST', '/api/projects', { dir })).json.id as string }; await own.me.call('GET', `/api/p/${x.id}`); return { ...x, p: (await live(x)).project } }
  const late = await mk('late', { 'a.tex': 'hello\n' }), read = fs.promises.readFile // the disk is slow just when it’s opened
  fs.promises.readFile = (async (...x: Parameters<typeof read>) => { const r = await read(...x); if (x[0] === path.join(late.dir, 'a.tex')) await wait(300); return r }) as typeof read
  try { const opening = late.p.openPath('a.tex'); await wait(50); await late.p.rename('a.tex', 'b.tex'); const d = await opening; d.text.insert(0, 'oh '); await until(() => look(late.dir)['b.tex'] === 'oh hello\n', 'the words under the new name'); assert.deepEqual(Object.keys(look(late.dir)), ['b.tex']) } finally { fs.promises.readFile = read }
  const drive = await mk('drive', { 'main.tex': 'hello\n' }), y = await own.me.type(drive.id, 'main.tex'); x.after(y.end)
  fs.renameSync(drive.dir, `${drive.dir}-out`); y.text.insert(0, 'while it was out, '); await drive.p.scan(); await wait(600); fs.renameSync(`${drive.dir}-out`, drive.dir); y.text.insert(0, 'then back, ')
  await until(() => look(drive.dir)['main.tex'] === 'then back, while it was out, hello\n', 'both to be saved')
  const two = await mk('older', { 'main.tex': 'hello\n', 'backup.tex': 'hello\n' }), t = await own.me.type(two.id, 'main.tex'), said: string[] = []; x.after(t.end); two.p.on('renamed', (...x: string[]) => said.push(x.join()))
  await own.me.call('POST', `/api/p/${two.id}/delete`, { path: 'main.tex' }); await wait(600); assert.deepEqual(said, [])
})
test('damaged data files don’t stop Photon or a document', async () => {
  const s = await start(5710), { dir } = s, { App } = await import('../server/app.ts'); let app = s.app, me = s.me
  try {
    const d = path.join(dir, 'doc'); fs.mkdirSync(d); put(d, { 'main.tex': 'hello\n' }); const id = (await me.call('POST', '/api/projects', { dir: d })).json.id, data = path.join(dir, 'data'), main = path.join(data, 'photon.json'), store = path.join(data, 'projects', id)
    await me.call('GET', `/api/p/${id}`); const t = await me.type(id, 'main.tex'); t.text.insert(0, 'oh '); await until(() => look(d)['main.tex'] === 'oh hello\n', 'the words'); t.end()
    for (const half of [false, true]) {
      await app.close()
      const cut = (f: string) => fs.writeFileSync(f, half ? fs.readFileSync(f).subarray(0, Math.floor(fs.statSync(f).size / 2)) : '')
      const states = path.join(store, 'docs'); for (const f of fs.readdirSync(states)) if (f.endsWith('.bin')) cut(path.join(states, f))
      fs.writeFileSync(path.join(store, 'guest-edits.json'), '["a'); cut(path.join(store, 'docs.json')); cut(main)
      app = new App({ ...s.app.config, port: app.config.port + 20 }); const at = `http://127.0.0.1:${await app.listen()}`; me = s.as(app.localToken, at)
      assert.ok((await me.call('GET', '/api/projects')).json.some((p: any) => p.id === id), 'the list of documents was lost')
      assert.equal((await me.call('GET', `/api/p/${id}`)).status, 200)
      const x = await me.type(id, 'main.tex'); assert.equal(x.text.toString(), 'oh hello\n'); x.end()
      assert.ok(fs.readdirSync(data).some((f) => /^photon\.json\.damaged-/.test(f)), 'the damaged file was thrown away'); assert.equal(fs.statSync(main).mode & 0o77, 0); assert.equal(fs.statSync(`${main}.bak`).mode & 0o77, 0)
    }
  } finally { await app.close(); fs.rmSync(dir, { recursive: true, force: true }) }
})
test('a damaged editing state on either side neither doubles nor loses the text', async () => {
  const [a, b] = await pair('torn', { 'main.tex': 'hello\n' })
  for (const [n, x] of [a, b].entries()) {
    const l = await live(x); await l.stop(); x.s.app.live.delete(x.id)
    const docs = path.join(l.project.store, 'docs'); for (const f of fs.readdirSync(docs)) fs.truncateSync(path.join(docs, f), 9)
    fs.appendFileSync(path.join(x.dir, 'main.tex'), `offline ${n}\n`)
    assert.equal((await x.s.me.call('GET', `/api/p/${x.id}/doc?path=main.tex`)).status, 200)
    await until(() => { const all = [look(a.dir), look(b.dir)].map((f) => JSON.stringify(f)); return all[0] === all[1] && all[0].includes(`offline ${n}`) }, `both sides to agree: ${JSON.stringify([look(a.dir), look(b.dir)])}`, 15_000)
    await wait(1500); for (const y of [a, b]) for (const text of Object.values(look(y.dir))) assert.equal(text.match(/hello/g)?.length, 1, text)
  }
})

const git = (cwd: string, ...x: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...x], { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString()
test('words typed while Overleaf syncs are kept, and the PDF isn’t sent', async (stop) => {
  const bare = path.join(own.dir, 'ol.git'), far = path.join(own.dir, 'far'), dir = path.join(own.dir, 'lap'); git(own.dir, 'init', '-q', '--bare', '-b', 'master', bare); git(own.dir, 'clone', '-q', bare, far); fs.mkdirSync(dir)
  put(dir, { 'main.tex': Array.from({ length: 30 }, (_, i) => `line ${i + 1}\n`).join(''), 'main.pdf': 'PDF', 'notes.txt': 'a\nb\nc\nd\ne\n' }); for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(dir, `p${i}.png`), Buffer.alloc(1e6, `${i}-`))
  const id = (await own.me.call('POST', '/api/projects', { dir })).json.id, sync = (x: object = {}) => own.me.call('POST', `/api/p/${id}/overleaf`, x), main = () => look(dir)['main.tex']
  assert.equal((await sync({ url: pathToFileURL(bare).href })).json.status, 'synced'); git(far, 'pull', '-q', 'origin', 'master')
  assert.ok(!fs.existsSync(path.join(far, 'main.pdf')), 'the PDF went to Overleaf'); assert.ok(fs.existsSync(path.join(far, 'p1.png')))
  const t = await own.me.type(id, 'main.tex'); let n = 0, going = false; stop.after(() => { going = false; t.end() })
  for (let round = 1; round <= 3; round++) {
    put(far, { 'main.tex': fs.readFileSync(path.join(far, 'main.tex'), 'utf8').replace(/^line 2.*$/m, `line 2 round ${round}`) }); git(far, 'commit', '-qam', 'x'); git(far, 'push', '-q', 'origin', 'HEAD:master')
    going = true; const typing = (async () => { while (going) { const s = t.text.toString(), at = s.indexOf('\n', s.indexOf('line 25')); t.text.insert(at, ` w${n++}`); await wait(40) } })()
    await wait(300); const r = await sync(); going = false; await typing
    assert.equal(r.json.status, 'synced', JSON.stringify(r.json)); await until(() => main().includes(`line 2 round ${round}\n`) && main().includes(`w${n - 1}\n`), 'the friend’s change and the last word')
    assert.deepEqual([...main().matchAll(/w(\d+)/g)].map((m) => +m[1]), Array.from({ length: n }, (_, i) => i)); assert.equal(t.text.toString(), main())
    await sync(); git(far, 'pull', '-q', 'origin', 'master'); assert.equal(fs.readFileSync(path.join(far, 'main.tex'), 'utf8'), main())
  }
  // The same for a file nobody has open, changed by another program in the middle of it.
  put(far, { 'notes.txt': 'a far\nb\nc\nd\ne\n' }); git(far, 'commit', '-qam', 'x'); git(far, 'push', '-q', 'origin', 'HEAD:master')
  const o = (await own.app.live.get(id))!.overleaf as any, must = o.must.bind(o); let once = false
  o.must = async (x: string[]) => { const r = await must(x); if (x[0] === 'rev-parse' && !once) { once = true; fs.writeFileSync(path.join(dir, 'notes.txt'), 'a\nb\nc\nd\ne near\n') } return r }
  assert.equal((await sync()).json.status, 'synced'); assert.ok(once); assert.equal(look(dir)['notes.txt'], 'a far\nb\nc\nd\ne near\n')
  git(far, 'pull', '-q', 'origin', 'master'); assert.equal(fs.readFileSync(path.join(far, 'notes.txt'), 'utf8'), 'a far\nb\nc\nd\ne near\n'); assert.ok(!fs.existsSync(path.join(far, 'main.pdf')))
})

test('two people’s new files with one name are both kept, however close together', async () => {
  const [a, b] = await pair('one-name', { 'main.tex': 'x\n', 'pic.png': 'one' })
  // Somebody else's file lands after the friend's Photon has read the list and before its own goes up.
  const m = (await live(b)).mirror as any, api = m.api.bind(m), met: string[] = []
  m.api = async (...x: any[]) => { const f = /^\/upload\?path=([^&]+)/.exec(x[1])?.[1]; if (f && !/my/.test(f) && !met.includes(f)) { met.push(f); put(a.dir, { [f]: `owner’s ${f}\n` }) } return api(...x) }
  put(b.dir, { 'notes.tex': 'friend’s notes.tex\n', 'data.csv': 'friend’s data.csv\n' }); await (await live(b)).project.scan()
  const mine = (f: string) => `friend’s ${f}\n`, theirs = (f: string) => `owner’s ${f}\n`
  await both(a, b, { 'main.tex': 'x\n', 'pic.png': 'one', 'notes.tex': theirs('notes.tex'), 'notes (my copy).tex': mine('notes.tex'), 'data.csv': theirs('data.csv'), 'data (my copy).csv': mine('data.csv') })
  m.api = api; assert.deepEqual(met.slice(0, 2).sort(), ['data.csv', 'notes.tex'])
  // What the upload itself promises.
  const up = (was: string | undefined, body: string) => own.me.call('PUT', `/api/p/${a.id}/upload?path=pic.png${was === undefined ? '' : `&was=${was}`}`, Buffer.from(body)).then((r) => r.status)
  assert.equal(await up('', 'two'), 409); assert.equal(await up(sha('old'), 'two'), 409); assert.equal(look(a.dir)['pic.png'], 'one')
  assert.equal(await up(sha('one'), 'two'), 200); assert.equal(await up(undefined, 'three'), 200); assert.equal(look(a.dir)['pic.png'], 'three')
})

test('the address of an Overleaf project is read however it was copied', () => {
  const id = '0123456789abcdef01234567', git = `https://git.overleaf.com/${id}`, no = (s: string, m: RegExp) => assert.throws(() => Overleaf.checkUrl(s), m)
  for (const s of [git, ` git clone ${git} `, `git.overleaf.com/${id}`, `https://www.overleaf.com/project/${id}`, `www.overleaf.com/project/${id}`, `overleaf.com/project/${id}#abc`, `https://git@git.overleaf.com/${id}`]) assert.equal(Overleaf.checkUrl(s), git, s)
  no('https://www.overleaf.com/read/abcdefghjkmn', /link for sharing/); no('www.overleaf.com/1234567890abcdefgh', /link for sharing/); no('my project', /Paste the Git address/); no(`http://git.overleaf.com/${id}`, /https/); no(`https://git:secret@git.overleaf.com/${id}`, /token/)
})
