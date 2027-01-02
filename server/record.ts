import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import { Counter, blockOf, thin, weave, woven, type Block, type Draft, type Entry, type Part, type RecordData, type Strand, type Who } from '../shared/record.ts'
import type { Doc, Project } from './project.ts'
import { cleanRel, debounce, exists, HttpError, newId, queue, readJson, replace, sha, writeJson } from './util.ts'

const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip)
/** Write a whole file or nothing: it only takes its name once every byte is on the disk. */
async function put(file: string, data: string | Buffer, sure = true) {
  await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const f = await fsp.open(file + '.tmp', 'w', 0o600)
  try { await f.writeFile(data); if (sure) await f.sync() } finally { await f.close() }
  await replace(file + '.tmp', file)
}

// ---------- copies of drafts ----------
interface Copy { at: number; name?: string; files: string[] }
/** A copy is named by its time, then by what the student called it, if they did. Older Photons kept them as plain text, without the .gz. */
const COPY = /^(\d+)(?:~([\w-]+))?(\.gz)?$/
/** Copies of each file as it was, for as long as the document is kept. One folder for each file, one file for each copy. */
export class Copies {
  private q = queue()
  private newest = new Map<string, number>()
  constructor(private root: () => string) {}
  private dir(rel: string) { return path.join(this.root(), sha(rel)) }
  private async all(rel: string): Promise<Copy[]> {
    const m = new Map<number, Copy>()
    for (const f of (await fsp.readdir(this.dir(rel)).catch(() => [] as string[])).sort().reverse()) {
      const x = COPY.exec(f); if (!x || !+x[1]) continue
      const c = m.get(+x[1]) ?? { at: +x[1], files: [] }
      if (x[2]) c.name = Buffer.from(x[2], 'base64url').toString()
      c.files.push(f); m.set(c.at, c) // the compressed one comes first, and it was only given its name once it was whole
    }
    return [...m.values()].sort((a, b) => a.at - b.at)
  }
  private async load(rel: string, c: Copy): Promise<string> {
    for (const f of c.files) try { const b = await fsp.readFile(path.join(this.dir(rel), f)); return (f.endsWith('.gz') ? await gunzip(b) : b).toString('utf8') } catch { /* try the other one */ }
    throw new HttpError(404, 'That version is gone.')
  }
  /** Keep a copy, unless one was kept less than `gap` ago or nothing changed. With a name, it's always kept. */
  save(rel: string, gap: number, read: () => Promise<string | undefined>, name?: string): Promise<number | undefined> {
    const was = this.newest.get(rel), age = Date.now() - (was ?? 0)
    if (!name && was && age >= 0 && age < gap) return Promise.resolve(undefined) // the usual case while typing: nothing to read or write
    return this.q(async () => {
      const now = Date.now(), all = await this.all(rel), last = all.filter((c) => c.at <= now).at(-1) // the clock may have been wrong once
      if (!name && last && now - last.at < gap) { this.newest.set(rel, last.at); return }
      const text = await read()
      if (text === undefined || (!name && last && (await this.load(rel, last).catch(() => undefined)) === text)) return
      let at = now; while (all.some((c) => c.at === at)) at++
      await put(path.join(this.dir(rel), `${at}${name ? `~${Buffer.from(name).toString('base64url')}` : ''}.gz`), await gzip(text))
      this.newest.set(rel, at)
      void this.q(() => this.tidy(rel)).catch(() => {}) // only ever after the new copy is safely on the disk
      return at
    })
  }
  /** Thin out old copies, and compress the ones an older Photon left as plain text. */
  private async tidy(rel: string) {
    const all = await this.all(rel), dir = this.dir(rel), go = new Set(thin(all, Date.now()))
    for (const c of all) {
      if (go.has(c.at)) for (const f of c.files) await fsp.rm(path.join(dir, f), { force: true })
      else for (const f of c.files) if (!f.endsWith('.gz')) {
        if (!c.files.includes(f + '.gz')) await put(path.join(dir, f + '.gz'), await gzip(await fsp.readFile(path.join(dir, f))))
        if ((await gunzip(await fsp.readFile(path.join(dir, f + '.gz')))).equals(await fsp.readFile(path.join(dir, f)))) await fsp.rm(path.join(dir, f))
      }
    }
  }
  list(rel: string): Promise<{ at: number; name?: string }[]> { return this.q(async () => (await this.all(rel)).map(({ at, name }) => ({ at, name }))) }
  text(rel: string, at: number): Promise<string> { return this.q(async () => { const c = (await this.all(rel)).find((x) => x.at === Math.floor(at)); if (!c) throw new HttpError(404, 'That version is gone.'); return this.load(rel, c) }) }
  /** The file has a new name. Its copies go with it, joining any that a file of that name left behind. */
  move(from: string, to: string): Promise<void> {
    return this.q(async () => {
      const a = this.dir(from), b = this.dir(to)
      if (a === b || !(await exists(a))) return
      this.newest.delete(from); this.newest.delete(to)
      if (!(await exists(b))) return fsp.rename(a, b)
      for (const f of await fsp.readdir(a)) if (!(await exists(path.join(b, f)))) await fsp.rename(path.join(a, f), path.join(b, f))
      await fsp.rm(a, { recursive: true, force: true })
    })
  }
  clear(): Promise<void> { return this.q(async () => { this.newest.clear(); await fsp.rm(this.root(), { recursive: true, force: true }) }) }
  /** Resolves when everything asked for so far is done. */
  settled(): Promise<void> { return this.q(async () => {}) }
}

// ---------- the record ----------
const TEX = /\.(tex|ltx)$/i, MAX = 2e6, FILES = 300, IDLE = 15 * 60_000
interface Known { words: number; sum: string; at: number; size?: number; mtime?: number }
/** `live` stays set while Photon is running, so that a crash can be told from a proper goodbye. */
interface State { on: boolean; live?: boolean; files: Record<string, Known>; open: Entry[] }
interface Track { doc: Doc; path: string; base: string; text: Strand[]; by: Map<Who, { start: number; end: number; blocks: Block[] }>; cuts: string[]; dirty: boolean; unsure: boolean; off: () => void }
export interface Timing { now: () => number; wait: number; most: number; look: number; rest: number }

/**
 * A light log of who wrote when, for the owner of a document and nobody else. It lives in Photon's own
 * folder for the project, is worked out a few seconds after typing stops, and is never sent anywhere.
 */
export class Recorder {
  private dir: string
  private s: State
  private tail = ''
  private lines = 0
  private loaded = false
  private looked = false
  private torn = new Set<string>()
  private tracks = new Map<Doc, Track>()
  private counters = new Map<string, Counter>()
  private sizes = new Map<string, number>()
  private touched = new Set<string>()
  private q = queue()
  private o: Timing
  private soon; private scanSoon; private rest

  constructor(private p: Project, o: Partial<Timing> = {}) {
    this.o = { now: Date.now, wait: 4000, most: 30_000, look: 1500, rest: 10 * 60_000, ...o }
    this.dir = path.join(p.store, 'record')
    this.s = { on: true, files: {}, open: [] }
    try { Object.assign(this.s, readJson<Partial<State>>(this.stateFile, {})) } catch { /* damaged: the files are looked at afresh, and the log is still there */ }
    this.soon = debounce(() => void this.job(() => this.measure()), this.o.wait, this.o.most)
    this.scanSoon = debounce(() => void this.job(() => this.scan()), this.o.look, this.o.look * 4)
    this.rest = debounce(() => void this.lastCopies(), this.o.rest)
    p.on('opened', (d: Doc) => this.watch(d))
    p.on('closed', (d: Doc) => this.leave(d))
    p.on('saved', (rel: string) => { this.touched.add(rel); this.rest() })
    p.on('renamed', (from: string, to: string) => void this.job(() => this.renamed(from, to)))
    p.on('tree', () => this.scanSoon()); p.on('external', () => this.scanSoon())
    void this.job(() => this.begin())
  }
  private get stateFile() { return path.join(this.dir, 'state.json') }
  private get logFile() { return path.join(this.dir, 'log.txt') }
  private lastFile(rel: string) { return path.join(this.dir, 'last', `${sha(rel)}.gz`) }
  /** On a copy of somebody else's document there's nothing to keep: the record belongs to its owner. */
  private get keeping() { return this.s.on && (!this.p.meta.remote || this.p.meta.members.local === 'owner') }
  /** Nothing here may ever get in the way of writing, so a failure is only noted. */
  private job<T>(f: () => Promise<T>): Promise<T | undefined> { return this.q(f).catch((e) => { console.error('The record of drafts:', (e as Error).message); return undefined }) }
  private save() { writeJson(this.stateFile, this.s) }
  private counter(rel: string) { let c = this.counters.get(rel); if (!c) this.counters.set(rel, c = new Counter()); return c }
  private track(rel: string) { for (const t of this.tracks.values()) if (t.path === rel) return t }

  // ----- the log: one line for each entry, which starts with a code made from the entry and the line before it -----
  private link(before: string, json: string) { return crypto.createHash('sha256').update(before + json).digest('hex') }
  private async load(): Promise<{ entries: Entry[]; broken?: number }> {
    const raw = await fsp.readFile(this.logFile, 'utf8').catch(() => ''), all = raw.split('\n'), cut = all.pop(), entries: Entry[] = []
    if (cut) await put(this.logFile, all.map((l) => l + '\n').join('')) // Photon stopped halfway through a line. Its entry is still in the other file
    let before = '', broken: number | undefined
    all.forEach((l, i) => {
      const k = l.indexOf(' '), json = l.slice(k + 1)
      if (l.slice(0, k) !== this.link(before, json)) broken ??= i + 1
      before = l.slice(0, k)
      try { entries.push(JSON.parse(json)) } catch { broken ??= i + 1 }
    })
    this.tail = before; this.lines = all.length; this.loaded = true
    return { entries, broken }
  }
  private async log(e: Entry) {
    const json = JSON.stringify(e), code = this.link(this.tail, json)
    await fsp.mkdir(this.dir, { recursive: true, mode: 0o700 })
    await fsp.appendFile(this.logFile, `${code} ${json}\n`, { mode: 0o600 })
    this.tail = code; this.lines++
  }
  /** Move a session from "still going" to the log. If Photon stops in between, its id shows that it's already there. */
  private async close(e: Entry) { await this.log(e); this.s.open = this.s.open.filter((x) => x !== e); this.save() }

  private async begin() {
    if (!this.keeping) { this.looked = true; return }
    const { entries } = await this.load(), done = new Set(entries.slice(-20).map((e) => e.id))
    if (this.s.live) for (const e of this.s.open) if (e.who === 'me') Object.keys(e.files ?? {}).forEach((f) => this.torn.add(f))
    for (const e of [...this.s.open]) if (done.has(e.id)) this.s.open = this.s.open.filter((x) => x !== e); else await this.close(e)
    this.s.live = true
    await this.scan(); this.looked = true; this.torn.clear()
  }
  private texs() { return this.p.tree.filter((f) => TEX.test(f.path) && f.size <= MAX).slice(0, FILES) }
  private async know(rel: string, text: string, words: number, more: Partial<Known> = {}) {
    this.s.files[rel] = { words, sum: sha(text), at: this.o.now(), ...more }
    await put(this.lastFile(rel), await gzip(text), false)
  }
  private async last(rel: string) { return gunzip(await fsp.readFile(this.lastFile(rel)).catch(() => Buffer.alloc(0))).then((b) => b.toString('utf8'), () => undefined) }

  /** Look for files that were changed, added, renamed or deleted while nobody had them open here. */
  private async scan() {
    if (!this.keeping || !(await exists(this.p.dir))) return
    if (!this.loaded) await this.load()
    const first = !this.lines, began: Record<string, Part> = {}, here = new Set(this.p.tree.map((f) => f.path))
    for (const f of this.texs()) {
      let t = this.track(f.path)
      const k = this.s.files[f.path], at = { size: f.size, mtime: f.mtime }
      if (t && (t.unsure || (this.looked && !first))) continue
      if (!first && k && k.size === f.size && k.mtime === f.mtime) continue
      const disk = t ? '' : await this.p.read(f.path)
      t = this.track(f.path) // it may have been opened just now
      const text = t ? t.base : disk
      if (text === undefined || t?.unsure) continue
      if (first) { const n = this.counter(f.path).total(text); began[f.path] = { from: n, to: n, added: 0, removed: 0 }; await this.know(f.path, text, n) }
      else await this.meet(f.path, text)
      Object.assign(this.s.files[f.path], at)
    }
    if (first) { const at = this.o.now(); await this.log({ id: newId(6), t: 'began', start: at, end: at, files: began }) }
    if (!this.p.truncated) for (const rel of Object.keys(this.s.files)) if (!here.has(rel) && !this.track(rel) && !(await this.there(rel))) {
      const n = this.s.files[rel].words
      if (n) this.add('someone', rel, { from: n, to: 0, added: 0, removed: n, gone: true }, this.s.files[rel].at)
      delete this.s.files[rel]; this.counters.delete(rel); await fsp.rm(this.lastFile(rel), { force: true })
    }
    await this.rests()
    this.save()
  }
  private there(rel: string) { return exists(path.join(this.p.dir, rel)) }
  /** Compare a file with how it was last seen. Any difference happened where Photon wasn't looking. */
  private async meet(rel: string, text: string, who: Who = this.torn.has(rel) ? 'someone' : 'outside') {
    const k = this.s.files[rel], sum = sha(text)
    if (k?.sum === sum) return
    // A new file that's the same as one that has just gone was renamed in the Finder.
    if (!k && text.trim()) for (const [f, x] of Object.entries(this.s.files)) if (x.sum === sum && !(await this.there(f))) return this.moved(f, rel)
    const old = k ? await this.last(rel) : '', c = this.counter(rel), to = c.total(text), d = to - (k?.words ?? 0)
    if (old !== text) this.add(who, rel, old === undefined ? { from: k!.words, to, added: Math.max(0, d), removed: Math.max(0, -d) } : c.compare(old, text), k?.at)
    await this.know(rel, text, to)
  }
  /** Put a change in the session it belongs to, starting a new one after a break. */
  private add(who: Who, rel: string, part: Part, since?: number, start = this.o.now(), end = start) {
    const away = !this.looked && who !== 'me'
    if (away && since) start = Math.min(since, end)
    let e = this.s.open.find((x) => x.who === who && !!x.away === away && (away || start - x.end <= IDLE))
    if (!e) this.s.open.push(e = { id: newId(6), t: 'write', who, start, end, files: {}, ...(away ? { away } : {}) })
    const f = e.files![rel]
    if (!f) e.files![rel] = part
    else { f.to = part.to; f.added += part.added; f.removed += part.removed; if (part.blocks) f.blocks = [...(f.blocks ?? []), ...part.blocks]; if (part.gone) f.gone = true; else delete f.gone }
    e.start = Math.min(e.start, start); e.end = Math.max(e.end, end)
  }
  /** Sessions end after a quarter of an hour without a change. What happened while Photon was closed is over already. */
  private async rests() { for (const e of [...this.s.open]) if (e.away || this.o.now() - e.end > IDLE) await this.close(e) }

  // ----- following a file that's open -----
  private watch(d: Doc) {
    if (!TEX.test(d.path) || d.text.length > MAX) return
    const base = d.text.toString(), t: Track = { doc: d, path: d.path, base, text: [{ s: base }], by: new Map(), cuts: [], dirty: d.waiting, unsure: d.waiting, off: () => d.text.unobserve(seen) }
    const seen = (e: { delta: unknown }, tr: { origin: unknown }) => {
      if (!this.keeping) return
      t.dirty = true; this.soon()
      if (t.unsure && !d.waiting) { // the text from the server is all here, and this is the first change since
        const came = woven(t.text); Object.assign(t, { base: came, text: [{ s: came }], by: new Map(), unsure: false })
        void this.job(() => this.meet(t.path, came, 'someone'))
      }
      const o = tr.origin as { by?: Who; late?: boolean } | string | null, who = o === 'disk' ? 'outside' : (typeof o === 'object' && o?.by) || 'someone', at = this.o.now()
      const r = weave(t.text, e.delta as never, who)
      if (t.unsure) { t.text = r.now; return }
      const b = t.by.get(who) ?? { start: at, end: at, blocks: [] }
      t.text = r.now; b.end = at; t.by.set(who, b)
      const big = who === 'me' ? blockOf(r.put, r.cut, [t.base, ...t.cuts]) : undefined
      if (big) b.blocks.push({ at, ...big, ...((o as { late?: boolean }).late ? { late: true } : {}) })
      if (r.cut.length > 100) t.cuts = [...t.cuts, r.cut].slice(-20) // so that pasting it back, or undoing, isn't taken for something new
    }
    d.text.observe(seen as never)
    this.tracks.set(d, t)
    if (d.waiting) this.soon()
    else { void this.job(async () => { if (this.keeping && !t.unsure) await this.meet(t.path, base) }); void this.p.history(d.path).then(async (h) => { if (!h.length) await this.p.snapshot(d.path, 0) }).catch(() => {}) }
  }
  private leave(d: Doc) {
    const t = this.tracks.get(d)
    if (!t) return
    t.off(); this.tracks.delete(d)
    void this.job(async () => { if (this.keeping && !(t.unsure && d.waiting)) { await this.take(t); this.save() } })
  }
  private async take(t: Track) {
    if (!t.dirty || !this.keeping) return
    if (t.unsure && t.doc.waiting) { if (!t.doc.closed) this.soon(); return }
    const real = t.doc.text.toString(), { base, text, by, path: rel } = t, whole = !t.unsure && woven(text) === real, c = this.counter(rel)
    Object.assign(t, { base: real, text: [{ s: real }], by: new Map(), dirty: false, unsure: false })
    if (!whole) return this.meet(rel, real, 'someone') // the text came from the server in one piece, so there's no telling who wrote it
    if (real === base) return
    const from = this.s.files[rel]?.words ?? c.total(base)
    const each = [...by].map(([who, b]) => ({ who, b, r: c.compare(base, by.size === 1 ? real : woven(text, who)) })), to = c.total(real)
    for (const { who, b, r } of each) this.add(who, rel, { from, to, added: r.added, removed: r.removed, ...(b.blocks.length ? { blocks: b.blocks } : {}) }, undefined, b.start, b.end)
    await this.know(rel, real, to)
  }
  private async measure() {
    if (!this.keeping) return
    if (!this.loaded || !this.lines) await this.scan()
    const some = [...this.tracks.values()].filter((t) => t.dirty && !(t.unsure && t.doc.waiting))
    for (const t of this.tracks.values()) await this.take(t)
    await this.rests()
    if (some.length) this.save()
  }
  private async renamed(from: string, to: string) {
    for (const f of this.p.tree) if (f.text && (f.path === to || f.path.startsWith(to + '/'))) {
      const old = from + f.path.slice(to.length)
      if (this.s.files[old] || this.track(old)) await this.moved(old, f.path); else await this.p.moveHistory(old, f.path)
    }
    if (this.keeping) this.save()
  }
  private async moved(old: string, now: string) {
    const t = this.track(old)
    if (t) { await this.take(t); t.path = now }
    await this.p.moveHistory(old, now)
    if (this.touched.delete(old)) this.touched.add(now)
    const k = this.s.files[old]
    if (!this.keeping || !k) return
    for (const e of [...this.s.open]) if (e.files?.[old]) await this.close(e)
    const at = this.o.now(); await this.log({ id: newId(6), t: 'renamed', start: at, end: at, names: [old, now] })
    delete this.s.files[old]; this.s.files[now] = k
    const c = this.counters.get(old); this.counters.delete(old); if (c) this.counters.set(now, c)
    await fsp.rename(this.lastFile(old), this.lastFile(now)).catch(() => {})
  }
  /** Copies are kept every few minutes, so the last words of a session could miss one. This catches them. */
  private async lastCopies() { const all = [...this.touched]; this.touched.clear(); for (const rel of all) await this.p.snapshot(rel, 0).catch(() => {}) }

  // ----- what the owner can do with it -----
  async read(): Promise<RecordData> {
    return this.q(async () => {
      await this.measure()
      const { entries, broken } = await this.load(), m = this.p.meta, files: RecordData['files'] = []
      for (const f of this.texs()) { const k = this.keeping ? this.s.files[f.path] : undefined, text = k ? '' : await this.p.read(f.path); if (text !== undefined) files.push({ path: f.path, words: k?.words ?? this.counter(f.path).total(text) }) }
      return { title: m.name, on: this.s.on, hosted: !!m.ownerId, entries: [...entries, ...this.s.open], files, root: m.root, broken }
    })
  }
  async set(on: boolean) {
    await this.q(async () => {
      if (on === this.s.on) return
      const at = this.o.now()
      if (!on) { await this.measure(); for (const e of [...this.s.open]) await this.close(e); await this.log({ id: newId(6), t: 'off', start: at, end: at }); this.s.on = false; this.s.live = false; return this.save() }
      this.s.on = true; this.s.live = true; this.looked = true
      if (!this.keeping) return this.save()
      await this.load()
      for (const t of this.tracks.values()) { const now = t.doc.text.toString(); Object.assign(t, { base: now, text: [{ s: now }], by: new Map(), cuts: [], dirty: t.unsure }) }
      if (!this.lines) return this.scan()
      const files: Record<string, Part> = {}
      for (const f of this.texs()) {
        const text = this.track(f.path)?.base ?? (await this.p.read(f.path)), k = this.s.files[f.path]
        if (text === undefined || k?.sum === sha(text)) continue
        const r = this.counter(f.path).compare(k ? (await this.last(f.path)) ?? '' : '', text); files[f.path] = { ...r, from: k?.words ?? 0 }; await this.know(f.path, text, r.to)
      }
      for (const rel of Object.keys(this.s.files)) if (!this.p.tree.some((f) => f.path === rel)) { const n = this.s.files[rel].words; files[rel] = { from: n, to: 0, added: 0, removed: n, gone: true }; delete this.s.files[rel] }
      await this.log({ id: newId(6), t: 'on', start: at, end: at, files })
      this.save()
    })
  }
  /** Delete the log, and the drafts too if asked. Nothing is noted again until it's switched back on. */
  async erase(drafts: boolean) {
    await this.q(async () => {
      this.soon.cancel()
      this.s = { on: false, files: {}, open: [] }; this.tail = ''; this.lines = 0; this.counters.clear()
      await fsp.rm(this.dir, { recursive: true, force: true })
      if (drafts) { this.touched.clear(); this.rest.cancel(); this.sizes.clear(); await this.p.clearHistory() }
      this.save()
    })
  }
  /** The drafts of one file, oldest first, with the words in each. */
  async drafts(rel: unknown): Promise<Draft[]> {
    const file = cleanRel(rel), c = new Counter(), out: Draft[] = []
    for (const d of await this.p.copies.list(file)) {
      const key = `${file}|${d.at}`; let words = this.sizes.get(key)
      if (words === undefined) { const t = await this.p.copies.text(file, d.at).catch(() => undefined); if (t === undefined) continue; this.sizes.set(key, words = c.total(t)) }
      out.push({ ...d, words })
    }
    return out
  }
  async draft(rel: unknown, at: number) { return this.p.copies.text(cleanRel(rel), at) }
  async keep(rel: unknown, name: unknown): Promise<Draft> {
    const file = cleanRel(rel)
    let n = String(name ?? '').replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 60)
    while (Buffer.byteLength(n) > 150) n = [...n].slice(0, -1).join('')
    if (!TEX.test(file)) throw new HttpError(400, 'Only .tex files have drafts here. Open one and try again.')
    const at = await this.p.snapshot(file, 0, n.trim() || 'Saved draft')
    if (!at) throw new HttpError(404, 'That file no longer exists.')
    return (await this.drafts(file)).find((d) => d.at === at)!
  }
  /** Write down everything up to now. Call it once the project itself has stopped, so that nothing typed in between is missed. */
  async stop() {
    this.soon.cancel(); this.scanSoon.cancel(); this.rest.cancel()
    await this.job(async () => {
      if (!this.keeping) return
      for (const t of this.tracks.values()) await this.take(t)
      for (const e of [...this.s.open]) await this.close(e)
      this.soon.cancel(); this.s.live = false; this.save()
    })
    await this.lastCopies()
    await this.p.copies.settled()
  }
}

/** The record's own addresses. `owner` must refuse everybody but the owner of the document, and every one of these goes through it. */
export function recordRoutes<C extends { url: URL; json: () => Promise<Record<string, unknown>> }>(on: (method: string, route: string, fn: (c: C) => unknown) => void, owner: (c: C) => Promise<Recorder>) {
  const at = (c: C, k: string) => c.url.searchParams.get(k)
  on('GET', '/api/p/:id/record', async (c) => (await owner(c)).read())
  on('POST', '/api/p/:id/record', async (c) => {
    const r = await owner(c), b = await c.json()
    if (b.erase === true) await r.erase(b.drafts === true)
    else if (typeof b.on === 'boolean') await r.set(b.on)
    else throw new HttpError(400, 'That request could not be read.')
    return r.read()
  })
  on('GET', '/api/p/:id/record/drafts', async (c) => (await owner(c)).drafts(at(c, 'path')))
  on('GET', '/api/p/:id/record/draft', async (c) => ({ text: await (await owner(c)).draft(at(c, 'path'), Number(at(c, 'at'))) }))
  on('POST', '/api/p/:id/record/draft', async (c) => { const r = await owner(c), b = await c.json(); return r.keep(b.path, b.name) })
}
