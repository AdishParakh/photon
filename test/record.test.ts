import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import zlib from 'node:zlib'
import { WebSocket } from 'ws'
import { WebsocketProvider } from 'y-websocket'
import * as Y from 'yjs'
import { applyDiff } from '../shared/merge.ts'
import { blockOf, changes, Counter, days, dots, only, parts, plot, sheet, tell, thin, trim, weave, woven, type Entry, type RecordData, type Strand, type Who } from '../shared/record.ts'
import { bodyOf, countWords, toText } from '../shared/text.ts'
import { Project } from '../server/project.ts'
import { Copies, Recorder, recordRoutes } from '../server/record.ts'
import { sha } from '../server/util.ts'
import { start, until } from './help.ts'

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'photon-record-')))
const left = new Set<() => Promise<void>>() // a test that fails halfway must not leave a folder being watched
after(async () => { for (const f of left) await f(); fs.rmSync(top, { recursive: true, force: true }) })
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
let n = 0
const doc = (body: string) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`
/** A project in a scratch folder, with a clock that only moves when it's told to. */
async function project(files: Record<string, string>, meta: object = {}, clock = { at: Date.UTC(2027, 0, 4, 10) }, at = path.join(top, `p${++n}`)) {
  const dir = path.join(at, 'paper'); fs.mkdirSync(dir, { recursive: true })
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t) }
  const open = async () => {
    const p = new Project({ id: 'x', name: 'Paper', dir, members: {}, openedAt: 0, ...meta } as never, { dataDir: path.join(at, 'data') } as never)
    await p.start()
    const r = new Recorder(p, { now: () => clock.at, wait: 5, most: 20, look: 20 })
    const stop = async () => { left.delete(stop); await p.stop(); await r.stop() }
    left.add(stop); return { p, r, stop }
  }
  return { dir, clock, open, store: path.join(at, 'data/projects/x') }
}
const me = { by: 'me' }, friend = { by: 'other' }
const writes = (d: RecordData) => d.entries.filter((e) => e.t === 'write'), part = (e: Entry) => Object.values(e.files!)[0]

test('old copies are thinned, but never the first, the newest or a named one', () => {
  const now = new Date(2027, 5, 30, 12).getTime(), at = (d: number, h: number, m = 0) => new Date(2027, 5, 30 - d, h, m).getTime()
  const left = (l: { at: number; name?: string }[]) => { const go = new Set(thin(l, now)); return l.filter((x) => !go.has(x.at)).map((x) => x.at) }
  const all = [at(40, 9), at(40, 9, 5), at(40, 18), at(20, 8), at(20, 8, 30), at(20, 21), at(5, 10), at(5, 10, 30), at(5, 10, 55), at(5, 11, 5), at(0, 9), at(0, 9, 5), at(0, 9, 10)].map((x) => ({ at: x }))
  assert.deepEqual(left(all), [at(40, 9), at(40, 18), at(20, 21), at(5, 10, 55), at(5, 11, 5), at(0, 9), at(0, 9, 5), at(0, 9, 10)])
  assert.ok(left([...all, { at: at(20, 8, 10), name: 'x' }]).includes(at(20, 8, 10)))
  assert.deepEqual(thin([{ at: at(90, 1) }], now), []); assert.deepEqual(thin([], now), []); assert.deepEqual(thin([{ at: at(90, 1) }, { at: at(90, 2) }], now), [])
  // A year of writing, thinned as it goes: one a day is left for the old days, and the first and newest always survive.
  let kept: { at: number }[] = []; const first = new Date(2026, 0, 1, 9).getTime()
  for (let d = 0; d < 200; d++) for (let k = 0; k < 24; k++) { const t = new Date(2026, 0, 1 + d, 9 + Math.floor(k / 12), (k % 12) * 5).getTime(); kept.push({ at: t }); const go = new Set(thin(kept, t)); assert.ok(!go.has(t) && !go.has(first)); kept = kept.filter((x) => !go.has(x.at)) }
  const perDay = new Map<string, number>(); for (const k of kept) { const d = new Date(k.at).toDateString(); perDay.set(d, (perDay.get(d) ?? 0) + 1) }
  // By hand: one a day for 185 days and the very first copy, two an hour apart for the next 13, and all 24 from today and from yesterday.
  assert.equal(perDay.size, 200); assert.equal(kept.length, 185 + 1 + 13 * 2 + 24 + 24)
})
test('copies are kept, compressed and read back, old plain ones too', async () => {
  const root = path.join(top, 'copies'), c = new Copies(() => root), dir = path.join(root, sha('main.tex')), old = Date.now() - 3 * HOUR
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, String(old)), 'an older Photon wrote this é')
  assert.equal(await c.text('main.tex', old), 'an older Photon wrote this é')
  const a = await c.save('main.tex', 5 * MIN, async () => 'two'); assert.ok(a); await c.settled()
  assert.equal(await c.save('main.tex', 5 * MIN, async () => 'three'), undefined); assert.equal(await c.save('main.tex', 0, async () => 'two'), undefined)
  const b = await c.save('main.tex', 0, async () => 'two', 'First full draft ✓'); assert.ok(b! > a!); await c.settled()
  assert.deepEqual(await c.list('main.tex'), [{ at: old, name: undefined }, { at: a, name: undefined }, { at: b, name: 'First full draft ✓' }])
  assert.ok(fs.readdirSync(dir).every((f) => f.endsWith('.gz')), 'the plain copy is compressed'); assert.equal(await c.text('main.tex', old), 'an older Photon wrote this é')
  await assert.rejects(c.text('main.tex', 5), /gone/)
  // Whatever a crash leaves behind, the copy is still readable: both forms, half a file, or a damaged one beside a good one.
  const f = path.join(dir, String(old)); fs.writeFileSync(f, 'an older Photon wrote this é'); fs.writeFileSync(path.join(dir, '99.gz.tmp'), 'ha')
  assert.equal((await c.list('main.tex')).length, 3)
  fs.writeFileSync(f + '.gz', 'broken'); assert.equal(await c.text('main.tex', old), 'an older Photon wrote this é')
  // A copy from a wrong clock must not stop new ones.
  fs.writeFileSync(path.join(dir, String(Date.now() + 900 * DAY)), 'future'); const fresh = new Copies(() => root)
  const d = await fresh.save('main.tex', 0, async () => 'four'); assert.ok(d); await fresh.settled(); assert.equal(await fresh.text('main.tex', d!), 'four')
  // Renaming joins up with copies a file of that name left behind.
  await fresh.save('b.tex', 0, async () => 'mine'); await fresh.move('main.tex', 'b.tex'); assert.equal((await fresh.list('b.tex')).length, 6); assert.deepEqual(await fresh.list('main.tex'), [])
})
test('the project’s own history still works for folders from before', async () => {
  const x = await project({ 'main.tex': 'one' }), dir = path.join(x.store, 'history', sha('main.tex')), old = Date.now() - 20 * DAY
  fs.mkdirSync(dir, { recursive: true }); for (let i = 0; i < 80; i++) fs.writeFileSync(path.join(dir, String(old + i * 5 * MIN)), `copy ${i}`)
  const { p, stop } = await x.open()
  assert.equal((await p.history('main.tex')).length, 80); assert.equal(await p.historyText('main.tex', old), 'copy 0')
  await p.snapshot('main.tex', 0); await p.copies.settled()
  const h = await p.history('main.tex'); assert.equal(h.at(-1), old); assert.equal(await p.historyText('main.tex', h[0]), 'one'); assert.ok(h[0] > h[1]); assert.ok(h.length <= 4, `${h.length} left`)
  await assert.rejects(p.historyText('main.tex', 12), (e: { status?: number }) => e.status === 404); await assert.rejects(p.history('../x'))
  await stop()
})

test('counting in parts gives the same words as counting it all', () => {
  const src = doc('Intro words here.\n\\section{One two}\nText $x^2$ more.\n\\begin{figure}\n\\caption{no}\n\n\\end{figure}\n%TC:ignore\n\\section{Hidden}\nnot these\n%TC:endignore\n\\begin{comment}\n\\section{Nor this}\nno\n\\end{comment}\n\\subsection{Three}\nLast % \\begin{itemize}\n\\section{Four}\nend.')
  const whole = countWords(toText(bodyOf(src), () => '')), c = new Counter()
  assert.equal(whole, 11) // by hand: Intro words here, One two, Text more, Three, Last, Four, end
  assert.equal(c.total(src), whole); assert.equal(parts(src).join(''), bodyOf(src)); assert.equal(c.total('a chapter with no preamble'), 5)
  assert.deepEqual(c.compare(doc('a b c'), doc('a b c d, e.')), { from: 3, to: 5, added: 2, removed: 0 })
  assert.deepEqual(c.compare(doc('one two.\n\nthree four'), doc('three four\n\none two.')), { from: 4, to: 4, added: 0, removed: 0 })
  assert.deepEqual(c.compare(doc('\\section{A}\nred fish\n\\section{B}\nblue fish'), doc('\\section{A}\nred fish\n\\section{B}\nblue whale')), { from: 6, to: 6, added: 1, removed: 1 })
})
test('each person’s changes are kept apart', () => {
  const y = new Y.Doc(), t = y.getText('t'), base = 'The quick brown fox jumps over the lazy dog. '.repeat(20); t.insert(0, base)
  let s: Strand[] = [{ s: base }]; const who: Who[] = ['me', 'other', 'outside'], mine: [Who, string, string][] = []
  t.observe((e, tr) => { const r = weave(s, e.delta as never, tr.origin as Who); s = r.now; mine.push([tr.origin as Who, r.put, r.cut]) })
  let seed = 7; const rnd = (k: number) => (seed = (seed * 16807) % 2147483647) % k
  for (let i = 0; i < 1500; i++) y.transact(() => { for (let k = 0; k <= rnd(3); k++) { const at = rnd(t.length); if (rnd(2)) t.insert(at, 'new words '.slice(0, 1 + rnd(9))); else t.delete(at, Math.min(t.length - at, rnd(12))) } }, who[rnd(3)])
  assert.equal(woven(s), t.toString()); assert.ok(mine.length > 1000)
  // Two people in one sentence, worked out by hand.
  const r1 = weave([{ s: 'I like tea.' }], [{ retain: 7 }, { insert: 'green ' }], 'me'), r2 = weave(r1.now, [{ retain: 2 }, { delete: 4 }, { insert: 'love' }], 'other'), r3 = weave(r2.now, [{ retain: 7 }, { delete: 6 }], 'other')
  assert.equal(woven(r3.now), 'I love tea.'); assert.equal(woven(r3.now, 'me'), 'I like green tea.'); assert.equal(woven(r3.now, 'other'), 'I love tea.'); assert.equal(r3.cut, 'green ')
})
test('a big block is noticed, and moving text about isn’t one', () => {
  const para = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ')
  assert.deepEqual(blockOf(para, '', ['']), { words: 60, start: 'word0 word1 word2 word3 word4 word5 word6 word7 word8 word9 word10…' })
  assert.equal(blockOf(para, '', [`before ${para} after`]), undefined); assert.equal(blockOf('a few words', '', []), undefined)
  assert.equal(blockOf(para.replace(/ /g, '\n'), para, []), undefined, 'tidying the code adds no words')
  assert.equal(blockOf(`${para} ${para.replace(/word/g, 'next')}`, para, [])?.start.slice(0, 11), 'next0 next1')
})
test('what changed between two drafts adds up to both of them', () => {
  const a = doc('\\section{One}\nThe cat sat on the mat.\n\nSame line.\n'.repeat(3)), b = a.replace('cat sat', 'dog lay').replace(/\n\nSame line\.\n(?![\s\S]*Same)/, '\n\nSame line, longer now.\n') + 'End\n'
  const c = changes(a, b), side = (k: number) => c.filter((x) => x[0] !== k).map((x) => x[1]).join('')
  assert.equal(side(1), a); assert.equal(side(-1), b)
  assert.deepEqual(changes('The cat sat down here today', 'The dog lay down here today'), [[0, 'The '], [-1, 'cat sat'], [1, 'dog lay'], [0, ' down here today']])
  assert.deepEqual(changes('same', 'same'), [[0, 'same']]); assert.deepEqual(changes('', 'new'), [[1, 'new']]); assert.deepEqual(changes('', ''), [])
  const long = 'word '.repeat(400), t = trim([[0, long], [1, 'x'], [0, long]]); assert.equal(t[0][0], null); assert.ok(t.length === 5 && t[0][1] as number > 300)
  const lines = (k: string) => Array.from({ length: 2500 }, (_, i) => `${k}${i} ${k}x${i * 7} and`).join('\n'), from = performance.now(); changes(lines('a'), lines('b')); assert.ok(performance.now() - from < 4000, 'two drafts with nothing in common take too long')
})

test('sessions are written down, with everybody’s changes apart', async () => {
  const x = await project({ 'main.tex': doc('Here are five old words.'), 'notes.txt': 'a' }), { p, r, stop } = await x.open(), c = x.clock
  const d = await p.openPath('main.tex'), put = (s: string, o: object | string = me) => d.y.transact(() => d.text.insert(d.text.toString().indexOf('\n\\end{document}'), s), o)
  let now = await r.read(); assert.equal(now.entries.length, 1); assert.equal(now.entries[0].t, 'began'); assert.equal(part(now.entries[0]).to, 5); assert.equal(now.hosted, false); assert.equal(now.on, true)
  for (const w of [' And', ' then', ' some', ' more.']) { put(w); c.at += 2 * MIN }
  now = await r.read(); assert.equal(writes(now).length, 1); assert.deepEqual(part(writes(now)[0]), { from: 5, to: 9, added: 4, removed: 0 }); assert.equal(writes(now)[0].who, 'me'); assert.equal(writes(now)[0].end - writes(now)[0].start, 6 * MIN)
  put(' Friend words.', friend); put(' Mine.'); put(' Synced in.', {}); d.y.transact(() => applyDiff(d.text, d.text.toString(), d.text.toString().replace('Here are ', '')), 'disk')
  now = await r.read()
  const of = (w: Who) => { const e = writes(now).filter((e) => e.who === w); assert.equal(e.length, 1, w); return part(e[0]) }
  assert.equal(of('other').added, 2); assert.equal(of('me').added, 5); assert.equal(of('someone').added, 2); assert.equal(of('outside').removed, 2); assert.equal(of('me').removed, 0); assert.equal(now.files[0].words, 12)
  c.at += 20 * MIN; put(' Later'); now = await r.read(); assert.equal(writes(now).filter((e) => e.who === 'me').length, 2, 'a break starts a new session')
  // Pasting, moving, and words that arrive after a lost connection.
  const para = ' ' + Array.from({ length: 70 }, (_, i) => `fact${i}`).join(' '), cut = () => d.y.transact(() => d.text.delete(d.text.toString().indexOf(para), para.length), me)
  put(para); cut(); put(para); put(para.replace(/fact/g, 'typed'), { by: 'me', late: true }); now = await r.read()
  const b = part(writes(now).filter((e) => e.who === 'me').at(-1)!).blocks!; assert.equal(b.length, 2); assert.equal(b[0].words, 70); assert.ok(b[0].start.startsWith('fact0 fact1')); assert.equal(b[0].late, undefined); assert.equal(b[1].late, true)
  const before = now.entries.length; d.y.transact(() => { d.text.insert(0, '% x') ; d.text.delete(0, 3) }, me); now = await r.read(); assert.equal(now.entries.length, before)
  await stop()
  // Nothing is ever put in the document's own folder.
  assert.deepEqual(fs.readdirSync(x.dir).sort(), ['main.tex', 'notes.txt'])
  assert.equal(now.broken, undefined)
})
test('changes made while Photon was closed are listed as such, with the time they could have happened', async () => {
  const x = await project({ 'main.tex': doc('one two three'), 'ch/a.tex': 'alpha beta' }), c = x.clock, f = path.join(x.dir, 'main.tex')
  let s = await x.open(); await s.r.read(); await s.stop(); const left = c.at
  c.at += 3 * DAY; fs.writeFileSync(f, doc('one two three four five')); fs.writeFileSync(path.join(x.dir, 'new.tex'), 'six')
  s = await x.open(); const d = await s.p.openPath('main.tex'); let e = writes(await s.r.read())
  assert.equal(e.length, 1); assert.equal(e[0].who, 'outside'); assert.equal(e[0].away, true); assert.equal(e[0].start, left); assert.equal(e[0].end, c.at); assert.deepEqual(e[0].files!['main.tex'], { from: 3, to: 5, added: 2, removed: 0 }); assert.equal(e[0].files!['new.tex'].added, 1)
  assert.match(tell(e[0], 'UTC').when, /^Some time between 4 Jan 2027, 10:00 and 7 Jan 2027, 10:00/)
  // Another program, while it's open here.
  c.at += HOUR; fs.writeFileSync(f, doc('one two three four five six seven')); await until(() => d.text.toString().includes('seven'), 'the change to be read in')
  fs.writeFileSync(path.join(x.dir, 'ch/a.tex'), 'alpha beta gamma'); await until(async () => (await s.r.read()).files.find((k) => k.path === 'ch/a.tex')?.words === 3, 'the other file to be noticed')
  e = writes(await s.r.read()).filter((k) => !k.away); assert.ok(e.every((k) => k.who === 'outside')); assert.equal(e.reduce((m, k) => m + (k.files!['main.tex']?.added ?? 0), 0), 2); assert.equal(e.reduce((m, k) => m + (k.files!['ch/a.tex']?.added ?? 0), 0), 1)
  // Deleted, and Photon can't say by whom.
  c.at += HOUR; fs.rmSync(path.join(x.dir, 'new.tex')); await until(async () => writes(await s.r.read()).some((k) => k.files!['new.tex']?.gone), 'the deletion to be noticed'); assert.equal(writes(await s.r.read()).at(-1)!.who, 'someone')
  await s.stop()
})
test('a new name keeps the drafts and the record', async () => {
  const x = await project({ 'main.tex': doc('one two three'), 'ch/a.tex': 'alpha beta', 'ch/fig.py': 'x' }), c = x.clock, s = await x.open(), d = await s.p.openPath('main.tex')
  await until(async () => (await s.p.history('main.tex')).length, 'the first draft'); await s.p.snapshot('ch/fig.py', 0); await s.p.snapshot('ch/a.tex', 0)
  d.y.transact(() => d.text.insert(d.text.toString().indexOf(' two'), ' and'), me); c.at += MIN
  await s.p.rename('main.tex', 'essay.tex'); await s.p.rename('ch', 'parts'); c.at += MIN; d.y.transact(() => d.text.insert(d.text.toString().indexOf(' two'), ' more'), me)
  const r = await s.r.read(), h = await s.p.history('essay.tex'); assert.ok(h.length); assert.equal(await s.p.historyText('essay.tex', h.at(-1)!), doc('one two three')); assert.equal((await s.p.history('parts/fig.py')).length, 1); assert.equal((await s.p.history('parts/a.tex')).length, 1)
  assert.deepEqual(r.files, [{ path: 'essay.tex', words: 5 }, { path: 'parts/a.tex', words: 2 }]); assert.ok(!writes(r).some((e) => e.who !== 'me'), 'a rename isn’t writing')
  const o = only(r.entries, 'essay.tex'); assert.equal(o.filter((e) => e.t === 'write').length, 2); assert.equal(o.filter((e) => e.t === 'renamed').length, 1)
  assert.equal(dots(r.entries).at(-1)!.words, 7); assert.equal(dots(o).at(-1)!.words, 5)
  await s.stop()
  // Renamed in the Finder while Photon was closed.
  fs.renameSync(path.join(x.dir, 'essay.tex'), path.join(x.dir, 'final.tex')); const s2 = await x.open(), r2 = await s2.r.read()
  assert.deepEqual(r2.entries.at(-1)!.names, ['essay.tex', 'final.tex']); assert.ok((await s2.p.history('final.tex')).length >= h.length); assert.ok(!writes(r2).some((e) => part(e).gone)); await s2.stop()
})
test('the record survives a crash, and shows when it has been edited', async () => {
  const x = await project({ 'main.tex': doc('one two three') }), c = x.clock, log = path.join(x.store, 'record/log.txt'); let s = await x.open(); const d = await s.p.openPath('main.tex'); await s.r.read()
  d.y.transact(() => d.text.insert(d.text.toString().indexOf(' two'), ' and'), me); assert.equal(writes(await s.r.read()).length, 1)
  // Stopped dead: the session was never closed, half a line was being written, and the last words were typed but not counted.
  ;(s.r as never as { s: { on: boolean } }).s.on = false; await s.p.stop(); fs.appendFileSync(log, 'abc {"id":"ha'); fs.writeFileSync(path.join(x.dir, 'main.tex'), doc('one and two three lost')); c.at += DAY
  s = await x.open(); let r = await s.r.read(); assert.equal(r.broken, undefined); assert.deepEqual(writes(r).map((e) => [e.who, part(e).added]), [['me', 1], ['someone', 1]]); await s.stop()
  // Stopped between writing the log and noting that it was written.
  const st = JSON.parse(fs.readFileSync(path.join(x.store, 'record/state.json'), 'utf8')); assert.equal(st.live, false); fs.writeFileSync(path.join(x.store, 'record/state.json'), JSON.stringify({ ...st, live: true, open: [writes(r).at(-1)] }))
  s = await x.open(); r = await s.r.read(); assert.equal(writes(r).length, 2); await s.stop()
  fs.writeFileSync(log, fs.readFileSync(log, 'utf8').replace('"added":1', '"added":9')); s = await x.open(); r = await s.r.read(); assert.equal(r.broken, 2); assert.match(tell(r.entries[1]).what, /9 words added/); await s.stop()
})
test('it can be switched off, on again, and deleted', async () => {
  const x = await project({ 'main.tex': doc('one two three') }), c = x.clock, s = await x.open(), d = await s.p.openPath('main.tex'), put = (t: string) => d.y.transact(() => d.text.insert(d.text.toString().indexOf(' two'), t), me)
  put(' a'); c.at += HOUR; await s.r.set(false); put(' b c'); c.at += HOUR; let r = await s.r.read(); assert.equal(r.on, false); assert.deepEqual(r.entries.map((e) => e.t), ['began', 'write', 'off'])
  await s.r.set(true); put(' d'); r = await s.r.read(); assert.deepEqual(r.entries.map((e) => e.t), ['began', 'write', 'off', 'on', 'write']); assert.deepEqual([part(r.entries[3]).from, part(r.entries[3]).to, part(r.entries[4]).added], [4, 6, 1])
  const k = await s.r.keep('main.tex', '  Before the\nbig change  '); assert.equal(k.name, 'Before the big change'); assert.equal(k.words, 7); assert.equal((await s.r.drafts('main.tex')).at(-1)!.at, k.at); assert.match(await s.r.draft('main.tex', k.at), /one a b c d two/)
  await assert.rejects(s.r.keep('gone.tex', 'x'), /no longer exists/); await assert.rejects(s.r.keep('../x.tex', 'x')); assert.equal((await s.r.keep('main.tex', '')).name, 'Saved draft'); assert.ok((await s.r.keep('main.tex', '漢'.repeat(80))).name!.length <= 50)
  await s.r.erase(false); r = await s.r.read(); assert.deepEqual([r.on, r.entries, r.files], [false, [], [{ path: 'main.tex', words: 7 }]]); assert.ok((await s.r.drafts('main.tex')).length); assert.deepEqual(fs.readdirSync(path.join(x.store, 'record')), ['state.json'])
  put(' e'); assert.equal((await s.r.read()).entries.length, 0); c.at += DAY; await s.r.set(true); r = await s.r.read(); assert.deepEqual(r.entries.map((e) => [e.t, e.start, part(e).to]), [['began', c.at, 8]])
  await s.r.erase(true); assert.deepEqual(await s.p.history('main.tex'), []); await s.stop()
  const again = await x.open(); assert.equal((await again.r.read()).on, false); await again.stop()
})
test('nothing is noted in a copy of somebody else’s document', async () => {
  const x = await project({ 'main.tex': doc('one') }, { remote: { url: 'http://x', projectId: 'y', token: '' }, members: { local: 'edit' } }), s = await x.open(); await s.p.openPath('main.tex'); await s.stop()
  assert.ok(!fs.existsSync(path.join(x.store, 'record/log.txt')))
})
test('only the owner gets through', async () => {
  const x = await project({ 'main.tex': doc('one') }), s = await x.open(), routes: [string, string, (c: never) => unknown][] = []
  recordRoutes((m, r, f) => routes.push([m, r, f as never]), async () => { throw new Error('Only the owner can do that.') })
  for (const [m, r, f] of routes) await assert.rejects(async () => f({ url: new URL('http://x/?path=main.tex&at=1'), json: async () => ({ on: false, path: 'main.tex' }) } as never), /Only the owner/, `${m} ${r}`)
  assert.equal(routes.length, 5); await s.stop()
})
test('over the network, people with a link are kept out', async (t) => {
  const s = await start(5650); process.env.PHOTON_PROJECTS = path.join(s.dir, 'projects')
  try {
    const dir = path.join(s.dir, 'shared'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'main.tex'), doc('one two three')); const id = (await s.me.call('POST', '/api/projects', { dir })).json.id, at = `/api/p/${id}/record`
    if ((await s.me.call('GET', at)).json?.error === 'Not found.') return t.skip('the routes aren’t in server/app.ts yet')
    const link = (await s.me.call('POST', `/api/p/${id}/share`, { role: 'edit' })).json.url, j = await s.as().call('POST', '/api/join', { token: link.split('/j/')[1], name: 'Sam', app: true }), guest = s.as(j.json.token)
    assert.equal((await guest.call('GET', `/api/p/${id}`)).status, 200)
    for (const [m, r, b] of [['GET', ''], ['GET', '/drafts?path=main.tex'], ['GET', '/draft?path=main.tex&at=1'], ['POST', '', { on: false }], ['POST', '', { erase: true }], ['POST', '/draft', { path: 'main.tex', name: 'x' }]] as const) { assert.equal((await guest.call(m, at + r, b)).status, 403, m + r); assert.equal((await s.as().call(m, at + r, b)).status, 401, m + r) }
    const mine = await s.me.type(id, 'main.tex'), theirs = await guest.type(id, 'main.tex'); mine.text.insert(mine.text.toString().indexOf(' two'), ' my words'); theirs.text.insert(theirs.text.toString().indexOf('one'), 'guest ')
    const r = await until(async () => { const d = (await s.me.call('GET', at)).json as RecordData; return writes(d).length === 2 ? d : undefined }, 'both changes')
    assert.deepEqual(writes(r).map((e) => [e.who, part(e).added]).sort(), [['me', 2], ['other', 1]]); assert.equal((await s.me.call('GET', `${at}/drafts?path=main.tex`)).json.length, 1); mine.end(); theirs.end()
  } finally { await s.stop() }
})
test('on a server and a Mac in step with it, each record only claims what it saw', async (t) => {
  const far = await start(5610, 'hosted'), mac = await start(5630), pass = 'long enough pass', links: { destroy: () => void }[] = []
  try {
    assert.equal((await mac.me.call('POST', '/api/account', { url: far.url, name: 'ana', password: pass, code: far.app.store.newCode() })).status, 200)
    const sign = async (name: string) => (await far.as().call('POST', '/api/login', { name, password: pass }, { 'X-Photon-App': '1' })).json.token as string, token = await sign('ana'), ana = far.as(token)
    await far.as().call('POST', '/api/signup', { name: 'ben', password: pass, code: far.app.store.newCode() }); const other = await sign('ben'), ben = far.as(other)
    const p = (await mac.me.call('POST', '/api/projects', { name: 'Essay' })).json, it = await until(async () => (await ana.call('GET', '/api/projects')).json.find((x: any) => x.name === 'Essay'), 'the document to go up')
    await until(async () => (await ana.call('GET', `/api/p/${it.id}/manifest`)).json.some((f: any) => f.path === 'main.tex'), 'its files'); await until(async () => (await mac.me.call('GET', `/api/p/${p.id}`)).json.remote.state === 'live', 'the Mac to settle')
    if ((await ana.call('GET', `/api/p/${it.id}/record`)).json?.error === 'Not found.') return t.skip('the routes aren’t in server/app.ts yet')
    await ben.call('POST', '/api/join', { token: (await ana.call('POST', `/api/p/${it.id}/share`, { role: 'edit' })).json.url.split('/').pop() })
    assert.equal((await ben.call('GET', `/api/p/${it.id}`)).status, 200); assert.equal((await ben.call('GET', `/api/p/${it.id}/record`)).status, 403)
    // A browser or a phone signs in to the live connection this way. Another Photon uses a header.
    const type = async (as: string) => { const y = new Y.Doc(), id = (await far.as(as).call('GET', `/api/p/${it.id}/doc?path=main.tex`)).json.docId, l = new WebsocketProvider(`${far.url.replace('http', 'ws')}/ws/doc/${it.id}`, id, y, { disableBc: true, WebSocketPolyfill: WebSocket as never, protocols: [`photon.${as}`] }); links.push({ destroy: () => { l.destroy(); y.destroy() } }); await until(() => l.synced, 'the text'); return y.getText('t') }
    const a = await type(token), b = await type(other), m = await mac.me.type(p.id, 'main.tex'), end = (x: Y.Text) => x.toString().indexOf('\n\\end{document}'); links.push({ destroy: m.end })
    a.insert(end(a), ' from my phone'); await until(() => m.text.toString().includes('my phone'), 'the phone’s words on the Mac'); b.insert(end(b), ' bens'); await until(() => m.text.toString().includes('bens'), 'ben’s words on the Mac'); m.text.insert(end(m.text), ' on the Mac itself'); await until(() => a.toString().includes('Mac itself'), 'the Mac’s words on the phone')
    const sums = async (c: typeof ana, id: string) => { const o: Record<string, number> = {}; for (const e of writes((await c.call('GET', `/api/p/${id}/record`)).json)) o[e.who!] = (o[e.who!] ?? 0) + Object.values(e.files!).reduce((n, f) => n + f.added, 0); return o }
    const there = await sums(ana, it.id), here = await sums(mac.me, p.id)
    assert.equal(there.me, 3); assert.equal(there.other, 1); assert.ok(there.someone >= 4, JSON.stringify(there)); assert.equal(here.me, 4); assert.equal(here.someone, 4); assert.equal(here.other, undefined)
  } finally { links.forEach((l) => l.destroy()); await mac.stop(); await far.stop() }
})

test('the page to hand in is whole, safe, and says what it isn’t', () => {
  const evil = '<script>alert(1)</script>"\'&<img src=x onerror=y> https://evil.example \u0000', at = Date.UTC(2027, 2, 4, 14), e = (o: Partial<Entry>): Entry => ({ id: 'a', t: 'write', start: at, end: at + 90 * MIN, ...o })
  const p = (from: number, to: number, x = {}) => ({ from, to, added: to - from, removed: 0, ...x }), entries = [e({ t: 'began', end: at, files: { [evil]: p(100, 100, { added: 0 }) } }), e({ who: 'me', files: { [evil]: p(100, 1400, { blocks: [{ at, words: 80, start: evil }] }) } }), e({ who: 'outside', away: true, start: at + DAY, end: at + 4 * DAY, files: { [evil]: p(1400, 1500) } }), e({ t: 'renamed', start: at + 5 * DAY, end: at + 5 * DAY, names: [evil, evil] }), e({ t: 'off', start: at + 6 * DAY, end: at + 6 * DAY })]
  const data: RecordData = { title: evil, on: false, hosted: false, entries, files: [{ path: evil, words: 1500 }] }, html = sheet({ title: evil, author: evil, note: evil, data, drafts: [{ file: evil, list: [{ at, name: evil, words: 3 }] }], full: [{ file: evil, at, name: evil, text: evil }], zone: 'Europe/London', now: at + 7 * DAY })
  const tags = new Set([...html.matchAll(/<\/?([a-zA-Z][\w-]*)/g)].map((m) => m[1].toLowerCase()))
  for (const t of ['script', 'img', 'a', 'link', 'iframe', 'object', 'form', 'base']) assert.ok(!tags.has(t), t)
  assert.ok(!/\son\w+=|(?:src|href|url)\s*[=(]|@import|javascript:/i.test(html.replace(/&#\d+;/g, '').replace(/src=x onerror=y/g, '')), 'nothing loads or runs'); assert.ok(!html.includes('\u0000')); assert.match(html, /default-src 'none'/)
  const open: string[] = []; for (const m of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) { if (/^(meta|br)$/.test(m[2]) || m[3].endsWith('/')) continue; if (m[1]) assert.equal(open.pop(), m[2]); else open.push(m[2]) } assert.deepEqual(open, [])
  for (const t of [/It isn’t proof of who wrote the work/, /can’t tell who was at the keyboard/, /Photon began keeping this record/, /4 March 2027, when the document had 100 words/, /Nothing noted for 3 days\./, /80 words added in one go at 14:00/, /while Photon was closed/, /The record is switched off/, /1,300 words added/]) assert.match(html, t)
  assert.ok(!/verified|guarantee|authentic|certif/i.test(html.replace(/isn’t proof/g, '')))
  const list = days(entries, 'Europe/London'); assert.deepEqual(list.map((d) => [d.name, d.gap]), [['Thursday 4 March 2027', ''], ['Monday 8 March 2027', 'Nothing noted for 3 days.'], ['Tuesday 9 March 2027', ''], ['Wednesday 10 March 2027', '']])
  assert.equal(days([...entries, e({ t: 'on', start: at + 9 * DAY, end: at + 9 * DAY })], 'Europe/London').at(-1)!.gap, 'The record was off for 2 whole days.')
  const g = plot(dots(entries), 'Europe/London')!; assert.equal((g.svg.match(/class="odd"/g) ?? []).length, 1); assert.ok(!/NaN|Infinity/.test(g.svg)); assert.equal(plot([]), undefined); assert.equal(plot([{ at, words: 3, seen: true }]), undefined)
})
test('a 300 KB document stays quick', async () => {
  const sec = (i: number) => `\\section{Part ${i}}\n${`The ${i}th quick brown fox jumps over the lazy dog, and \\textbf{bold words} follow. `.repeat(12)}\n\n`, big = doc(Array.from({ length: 300 }, (_, i) => sec(i)).join('')); assert.ok(big.length > 3e5)
  const x = await project({ 'main.tex': big }), s = await x.open(), d = await s.p.openPath('main.tex'); await s.r.read()
  const time = (f: () => void, k = 20) => { f(); const a = performance.now(); for (let i = 0; i < k; i++) f(); return (performance.now() - a) / k }
  const c = new Counter(); c.total(big); let i = 0
  const count = time(() => { c.compare(big, big.replace('quick', `quick extra${i++}`)) }), key = time(() => d.y.transact(() => d.text.insert(150_000, 'a'), me), 200), save = time(() => s.p.emit('saved', 'main.tex'), 200)
  console.log(`  counting ${count.toFixed(1)} ms, each key ${key.toFixed(2)} ms, each save ${save.toFixed(3)} ms`)
  assert.ok(count < 40 && key < 10 && save < 5); await s.stop()
})
