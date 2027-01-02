import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import { applyDiff, copyName } from '../shared/merge.ts'
import { moved } from '../shared/typed.ts'
import type { Config } from './config.ts'
import { Copies } from './record.ts'
import type { ProjectMeta } from './store.ts'
import { cleanRel, debounce, exists, fold, HttpError, kindOf, newId, patiently, patientlySync, putAside, queue, readJson, realDir, replace, replaceSync, sha, within, writeJson } from './util.ts'

const SKIP_DIRS = new Set(['node_modules', 'venv', '__pycache__', '__MACOSX', '$RECYCLE.BIN'])
const TEXT_EXT = new Set(('tex bib sty cls bst bbx cbx lbx clo def cfg txt md csv tsv dat json yaml yml toml ini opt py r jl m sql sh ' +
  'tikz pgf asy gp gnuplot xml html css js ts log ltx dtx ins rst').split(' '))
const CLUTTER = /\.(aux|fls|fdb_latexmk|synctex\.gz|synctex\(busy\)|out|toc|bbl|blg|bcf|run\.xml|lof|lot|nav|snm|vrb|log)$/
/** What the system leaves in folders by itself. */
const JUNK = /^(\.DS_Store|Thumbs\.db|desktop\.ini)$/i
const MAX_TEXT = 4e6
const MAX_FILES = 8000

export interface TreeFile { path: string; size: number; mtime: number; text: boolean }
export const isRc = (rel: string) => /^\.?latexmkrc$/.test(fold(path.posix.basename(rel))) // however a Mac or Windows would read the name

function decode(buf: Buffer): string | undefined {
  if (buf.length > MAX_TEXT || buf.includes(0)) return
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf) } catch { return }
}
/** What LaTeX calls the ways of writing accents from before UTF-8, and what everybody else calls them. */
const OLD: Record<string, string> = { latin1: 'windows-1252', ansinew: 'windows-1252', cp1252: 'windows-1252', latin2: 'iso-8859-2', latin9: 'iso-8859-15', cp1250: 'windows-1250', cp1251: 'windows-1251', 'koi8-r': 'koi8-r', applemac: 'macintosh' }
const INPUTENC = /^([^%\n]*?\\(?:(?:usepackage|RequirePackage)\s*\[\s*|inputencoding\s*\{\s*))([\w-]+)(?=\s*(?:\]\s*\{inputenc\}|\}))/gm
/** A text file that isn't in UTF-8. Most often it's from an old Windows program. */
function older(buf: Buffer, set = 'windows-1252'): string | undefined {
  const wide = buf[0] === 0xff && buf[1] === 0xfe ? 'utf-16le' : buf[0] === 0xfe && buf[1] === 0xff ? 'utf-16be' : ''
  if (buf.length > MAX_TEXT || decode(buf) !== undefined || (!wide && buf.includes(0))) return
  return new TextDecoder(wide || set).decode(buf)
}

/** Two changed versions of one text, put together so that nothing typed in either is lost. */
function merged(was: string, a: string, b: string): string {
  const docs = [0, 1, 2].map(() => new Y.Doc()), [x, y, z] = docs, t = (d: Y.Doc) => d.getText('t')
  t(x).insert(0, was)
  for (const [d, to] of [[y, a], [z, b]] as const) { Y.applyUpdate(d, Y.encodeStateAsUpdate(x)); applyDiff(t(d), was, to); }
  Y.applyUpdate(y, Y.encodeStateAsUpdate(z))
  const out = t(y).toString()
  docs.forEach((d) => d.destroy())
  return out
}

/** One open text file: a shared document kept in step with the file on disk, in both directions. */
export class Doc {
  y = new Y.Doc()
  text = this.y.getText('t')
  awareness = new Awareness(this.y)
  private lastDisk = ''            // what the file held when we last read or wrote it
  private base: Uint8Array         // the shared state that matched it
  private crlf = false
  private bom = false
  private io = queue()
  closed = false
  onDisk = false
  /** Holding back until the text has arrived from the server. Until then the file on disk is neither read in nor written. */
  waiting = false
  editedAt = 0
  private flushSoon = debounce(() => { void this.flush() }, 130, 350)
  private stateSoon = debounce(() => this.saveState(), 1500, 5000)

  constructor(public project: Project, public id: string, public path: string, private stateFile: string) {
    this.awareness.setLocalState(null)
    if (fs.existsSync(stateFile)) Y.applyUpdate(this.y, fs.readFileSync(stateFile), 'load')
    this.base = Y.encodeStateAsUpdate(this.y)
    this.y.on('update', (_u, origin) => {
      if (origin === 'load') return
      this.stateSoon()
      if (origin !== 'disk') { this.editedAt = Date.now(); this.flushSoon() }
      this.project.emit('edit', this.path)
    })
  }
  get abs() { return path.join(this.project.dir, this.path) }

  /** Bring the document up to date with the file. A brand-new shared copy waits for its first sync instead. */
  async open(waitForRemote = false) {
    const buf = await fsp.readFile(this.abs).catch(() => undefined)
    this.waiting = waitForRemote
    if (!buf) { if (!waitForRemote) throw new HttpError(404, 'That file no longer exists.'); return }
    const raw = decode(buf)
    if (raw === undefined && older(buf) !== undefined) throw new HttpError(415, `“${path.posix.basename(this.path)}” was saved in an older text format.`, { need: 'older' })
    if (raw === undefined) throw new HttpError(415, 'That file is not readable as text.')
    this.note(raw)
    const disk = this.normalise(raw)
    this.onDisk = true
    if (waitForRemote) return
    const now = this.text.toString()
    if (disk !== now) this.y.transact(() => applyDiff(this.text, now, disk), 'disk')
    this.mark(disk)
  }
  /** The server's text has arrived. `sent` is what this file held when it was sent up, so later changes to it are merged in, once. */
  async adopt(sent?: string) {
    const buf = await fsp.readFile(this.abs).catch(() => undefined), raw = buf && decode(buf), disk = raw === undefined ? '' : this.normalise(raw)
    const now = this.text.toString(), was = sent === undefined ? disk : this.normalise(sent)
    this.onDisk = !!buf
    this.lastDisk = was
    // Both sides have moved on since, so put the two together.
    if (buf && disk !== was && now !== was) { const both = merged(was, now, disk); this.y.transact(() => applyDiff(this.text, now, both), 'disk'); this.lastDisk = disk }
    this.base = Y.encodeStateAsUpdate(this.y)
    this.waiting = false
    this.saveState()
    await this.flush()
  }
  private note(raw: string) { this.bom = raw.startsWith('\uFEFF'); this.crlf = /\r\n/.test(raw) }
  private normalise(raw: string) { return raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') }
  private mark(disk: string) { this.lastDisk = disk; this.base = Y.encodeStateAsUpdate(this.y) }

  /** Put a change that was made to an older state of the text into the text as it is now. */
  private weave(base: Uint8Array, to: string) {
    const fork = new Y.Doc()
    Y.applyUpdate(fork, base)
    const t = fork.getText('t')
    fork.transact(() => applyDiff(t, t.toString(), to))
    const state = Y.encodeStateAsUpdate(fork)
    Y.applyUpdate(this.y, state, 'disk')
    fork.destroy()
    return state
  }
  /** Another program changed the file. Merge its change with whatever has been typed since. */
  private merge(disk: string) {
    if (disk === this.lastDisk) return false
    this.base = this.weave(this.base, disk)
    this.lastDisk = disk
    return true
  }
  private dress(text: string) { return (this.bom ? '\uFEFF' : '') + (this.crlf ? text.replace(/\n/g, '\r\n') : text) }
  /** What the file holds at this moment, for somebody who'll bring back a changed version of it later. */
  async take() {
    await this.flush()
    return this.io(async () => (this.closed || this.waiting || !this.onDisk ? undefined : { body: this.dress(this.lastDisk), text: this.lastDisk, base: this.base }))
  }
  /** Bring that changed version in, around everything typed since. */
  async bring(base: Uint8Array, raw: string) {
    await this.io(async () => { if (!this.closed) this.weave(base, this.normalise(raw)) })
    await this.flush()
  }
  /** What the file held when it was last read or written. */
  get saved() { return this.lastDisk }
  /** Nothing is read from or written to the file while `job` runs. */
  hold<T>(job: () => Promise<T>) { return this.io(job) }
  checkDisk() {
    return this.io(async () => {
      if (this.closed || this.waiting) return
      const buf = await fsp.readFile(this.abs).catch(() => undefined)
      const raw = buf && decode(buf)
      if (raw === undefined) return
      this.note(raw)
      if (this.merge(this.normalise(raw)) && this.text.toString() !== this.lastDisk) this.flushSoon()
    })
  }
  flush() {
    this.flushSoon.cancel()
    return this.io(async () => {
      if (this.closed || this.waiting) return
      if (this.onDisk) {
        let buf = await fsp.readFile(this.abs).catch(() => undefined)
        if (!buf) { // some programs replace a file by deleting it first
          await new Promise((r) => setTimeout(r, 250))
          buf = await fsp.readFile(this.abs).catch(() => undefined)
          if (!buf) return // really deleted: don't bring it back
        }
        const raw = decode(buf)
        if (raw !== undefined) { this.note(raw); this.merge(this.normalise(raw)) }
        else if (this.text.toString() !== this.lastDisk) await this.project.keep(this.path) // another program left something here that can't be read, and it's about to be written over
      }
      const text = this.text.toString()
      if (this.onDisk && text === this.lastDisk) return
      const state = Y.encodeStateAsUpdate(this.y) // now, and not once it's written: with a word typed in between, that word would look deleted by whoever changes the file next
      this.saveState()
      const body = this.dress(text)
      await fsp.mkdir(path.dirname(this.abs), { recursive: true })
      await patiently(() => fsp.writeFile(this.abs, body))
      this.project.noteContent(this.path, body)
      this.onDisk = true
      this.lastDisk = text; this.base = state
      this.project.emit('saved', this.path)
    })
  }
  saveState() {
    this.stateSoon.cancel()
    if (this.waiting) return
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true })
    const tmp = this.stateFile + '.tmp'
    fs.writeFileSync(tmp, Y.encodeStateAsUpdate(this.y), { mode: 0o600 })
    replaceSync(tmp, this.stateFile)
  }
  async close(save = true) {
    if (this.closed) return
    if (save) { if (this.flushSoon.pending()) await this.flush(); this.saveState() }
    this.closed = true
    this.flushSoon.cancel(); this.stateSoon.cancel()
    this.awareness.destroy()
    this.y.destroy()
  }
}

/** A folder of files, watched for changes, with a shared document for each file somebody has open. */
export class Project extends EventEmitter {
  dir: string
  store: string
  docs = new Map<string, Doc>()
  private opening = new Map<string, Promise<Doc>>()
  private ids: Record<string, string>
  private watcher?: fs.FSWatcher
  private changed = new Set<string>()
  tree: TreeFile[] = []
  /** Every folder worth showing, empty ones included. The tree itself is files only. */
  dirs: string[] = []
  truncated = false
  /** Python files changed by someone other than the owner since the owner last approved them. */
  guestEdits: Set<string>
  waitForRemote?: (id: string) => boolean

  constructor(public meta: ProjectMeta, private config: Config) {
    super()
    this.setMaxListeners(100)
    this.dir = realDir(meta.dir)
    this.store = path.join(config.dataDir, 'projects', meta.id)
    this.ids = readJson(path.join(this.store, 'docs.json'), {})
    this.guestEdits = new Set(readJson<string[]>(path.join(this.store, 'guest-edits.json'), []))
  }
  async start() {
    await this.scan()
    try {
      this.watcher = fs.watch(this.dir, { recursive: true }, (_e, name) => {
        // Windows gives no name when more changed than it could keep track of, so look at everything that's open.
        if (name) this.changed.add(String(name).split(path.sep).join('/')); else for (const d of this.docs.values()) this.changed.add(d.path)
        this.settle()
      })
      this.watcher.on('error', () => {})
    } catch { /* no watching on this system: our own edits still work */ }
  }
  private settle = debounce(async () => {
    const names = [...this.changed].filter((n) => !this.skipped(n))
    this.changed.clear()
    if (!names.length) return
    for (const n of names) for (const d of this.docs.values()) if (d.path === n) void d.checkDisk()
    await this.scan()
    // Builds often rewrite a file with exactly what it already held. Only real changes count.
    const real: string[] = []
    for (const n of names) if (await this.contentChanged(n)) real.push(n)
    if (real.length) this.emit('external', real)
  }, 120, 600)
  private hashes = new Map<string, string>()
  private async contentChanged(rel: string) {
    const abs = path.join(this.dir, rel)
    const st = await fsp.stat(abs).catch(() => undefined)
    if (st?.isDirectory()) return false
    const now = !st ? 'gone' : st.size > 30e6 ? `${st.size}:${st.mtimeMs}` : sha(await fsp.readFile(abs).catch(() => Buffer.alloc(0)))
    if (this.hashes.get(rel) === now) return false
    this.hashes.set(rel, now)
    return true
  }
  noteContent(rel: string, body: string) { this.hashes.set(rel, sha(body)) }

  private skipped(rel: string) {
    return rel.split('/').some((s) => SKIP_DIRS.has(s) || (s.startsWith('.') && !isRc(s)))
  }
  hidden(rel: string) { return this.skipped(rel) || CLUTTER.test(rel) }

  private scans = queue()
  private next?: Promise<void>
  /** One at a time, because a slow look that ended after a newer one would bring back names that are gone. Whoever asks while one is waiting its turn shares that one. */
  scan(): Promise<void> { return this.next ??= this.scans(() => { this.next = undefined; return this.look() }) }
  private async look() {
    const out: TreeFile[] = [], dirs: string[] = []
    let cut = false
    /** Is there something in this folder to show, or nothing at all? One with only LaTeX's leftovers in it stays out of sight. */
    const walk = async (rel: string): Promise<boolean> => {
      const items = await fsp.readdir(path.join(this.dir, rel), { withFileTypes: true }).catch(() => [])
      const seen = await Promise.all(items.map(async (e) => {
        const p = rel ? `${rel}/${e.name}` : e.name
        if (this.hidden(p)) return false
        const what = await kindOf(e, path.join(this.dir, p)) // in OneDrive, ordinary files are listed as links
        if (what.isSymbolicLink()) return false
        if (what.isDirectory()) { const show = await walk(p); if (show && dirs.length < MAX_FILES) dirs.push(p); return show }
        if (!what.isFile()) return false
        if (out.length >= MAX_FILES) return (cut = true)
        const st = await fsp.stat(path.join(this.dir, p)).catch(() => undefined)
        if (st) out.push({ path: p, size: st.size, mtime: st.mtimeMs, text: TEXT_EXT.has(path.extname(p).slice(1).toLowerCase()) || isRc(p) })
        return true
      }))
      return seen.includes(true) || items.every((e) => JUNK.test(e.name))
    }
    await walk('')
    out.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true })); dirs.sort()
    const before = this.tree, had = this.dirs
    this.tree = out; this.dirs = dirs; this.truncated = cut
    if (before.length !== out.length || before.some((f, i) => f.path !== out[i].path) || had.join('\n') !== dirs.join('\n')) this.emit('tree')
    await this.trace()
  }
  private untraced = new Set<string>()
  /** What's being deleted in Photon itself. An older copy with the same text isn't a new name for it. */
  private binned = new Set<string>()
  /**
   * Files that are gone. If a new one turned up with the same text, another program renamed it: it stays the same document, so that
   * what others write in it under the old name still arrives.
   */
  private async trace() {
    if (!(await exists(this.dir))) return // on a drive that was pulled out, say. Let go of now, what's typed until it's back would be lost
    const meant = (rel: string) => [...this.binned].some((b) => rel === b || rel.startsWith(b + '/')), names = new Set(this.tree.map((f) => f.path)), open = new Map([...this.docs.values()].map((d) => [d.path, d])), lost: string[] = []
    for (const k of new Set([...Object.keys(this.ids), ...open.keys()])) {
      if (names.has(k)) this.untraced.delete(k)
      else if (!this.untraced.has(k) && open.get(k)?.onDisk !== false && !(await exists(path.join(this.dir, k)))) lost.push(k)
    }
    if (!lost.length) return
    if (this.watcher && !lost.every(meant)) await new Promise((r) => setTimeout(r, 300)) // some programs replace a file by deleting it first
    const fresh = this.tree.filter((f) => f.text && f.size && f.size <= MAX_TEXT && !this.ids[f.path]), moves: [string, string][] = []
    for (const k of lost) {
      if (await exists(path.join(this.dir, k))) { void this.scan(); continue }
      const d = [...this.docs.values()].find((x) => x.path === k), id = this.ids[k], was = d ? d.saved : id ? this.stateText(id) : undefined
      let to: string | undefined
      if (id && was?.trim() && !meant(k)) {
        const n = Buffer.byteLength(was), lines = was.split('\n').length + 3, name = path.posix.basename(k)
        for (const f of fresh.filter((f) => f.size >= n && f.size <= n + lines).sort((a, b) => +(path.posix.basename(b.path) === name) - +(path.posix.basename(a.path) === name))) if (!this.ids[f.path] && (await this.read(f.path)) === was) { to = f.path; break }
      }
      if (to && this.ids[k] === id) { this.reid(k, to); moves.push([k, to]); void d?.flush() }
      else if (d && d.path === k) await this.drop(d)
      else this.untraced.add(k)
    }
    for (const [a, b] of moves) this.emit('renamed', a, b)
    if (moves.length) this.emit('external', moves.flat())
  }
  private stateText(id: string) {
    const y = new Y.Doc()
    try { Y.applyUpdate(y, fs.readFileSync(this.stateFile(id))); return y.getText('t').toString() } catch { return undefined } finally { y.destroy() }
  }

  /** Absolute path for a project file, checked against symlinks that point elsewhere. */
  abs(rel: string): string {
    const clean = cleanRel(rel)
    const full = path.join(this.dir, clean)
    let probe = full
    while (!fs.existsSync(probe)) { const up = path.dirname(probe); if (up === probe) throw new HttpError(404, `The folder ${this.dir} is missing. It may be on a drive that isn’t connected.`); probe = up }
    const real = fs.realpathSync(probe)
    if (real !== this.dir && within(this.dir, real) === undefined) throw new HttpError(400, 'That path is outside the project.')
    return full
  }
  rel(abs: string) { return within(this.dir, abs) }

  private saveIds() { writeJson(path.join(this.store, 'docs.json'), this.ids, true) }
  /** The identity a file has already, if it has one. */
  idOf(rel: string): string | undefined { return this.ids[rel] }
  docId(rel: string) {
    if (!this.ids[rel]) { this.ids[rel] = newId(); this.saveIds() }
    return this.ids[rel]
  }
  setDocId(rel: string, id: string) {
    if (this.ids[rel] === id) return
    for (const k of Object.keys(this.ids)) if (this.ids[k] === id) delete this.ids[k]
    this.ids[rel] = id
    this.saveIds()
  }
  private stateFile(id: string) { return path.join(this.store, 'docs', `${id}.bin`) }
  hasState(id: string) { return fs.existsSync(this.stateFile(id)) && this.sound(id) }
  /**
   * Can what was saved of this document be read? If it was cut short it's put aside, and the file becomes a new document made from
   * what's on the disk. Under its old identity, everybody else's copy of the same words would be added to these.
   */
  private sound(id: string) {
    const f = this.stateFile(id)
    if (this.docs.has(id) || !fs.existsSync(f)) return true
    const y = new Y.Doc(), raw = patientlySync(() => fs.readFileSync(f))
    try { Y.applyUpdate(y, raw); return true } catch {
      putAside(f)
      for (const k of Object.keys(this.ids)) if (this.ids[k] === id) delete this.ids[k]
      this.saveIds()
      return false
    } finally { y.destroy() }
  }

  async openPath(rel: string): Promise<Doc> {
    rel = cleanRel(rel)
    this.abs(rel)
    const id = this.docId(rel)
    return this.openId(this.sound(id) ? id : this.docId(rel), rel)
  }
  openId(id: string, rel?: string): Promise<Doc> {
    const have = this.docs.get(id)
    if (have) return Promise.resolve(have)
    let p = this.opening.get(id)
    if (!p) {
      p = (async () => {
        rel ??= Object.keys(this.ids).find((k) => this.ids[k] === id)
        if (!rel) throw new HttpError(404, 'That file is no longer in the project.')
        this.abs(rel)
        if (!this.sound(id)) { this.emit('tree'); throw new HttpError(404, 'That file is no longer in the project.') } // whoever asked finds it again under its new identity
        const doc = new Doc(this, id, rel, this.stateFile(id))
        try { await doc.open(this.waitForRemote?.(id)) } catch (e) { await doc.close(false); throw e }
        doc.path = Object.keys(this.ids).find((k) => this.ids[k] === id) ?? rel // it may have been renamed while it was being read
        this.docs.set(id, doc)
        this.emit('opened', doc)
        return doc
      })().finally(() => this.opening.delete(id))
      this.opening.set(id, p)
    }
    return p
  }
  private async drop(d: Doc) {
    if (!this.docs.delete(d.id)) return
    this.emit('closed', d)
    await d.close(false)
    await fsp.rm(this.stateFile(d.id), { force: true })
    if (this.ids[d.path] === d.id) { delete this.ids[d.path]; this.saveIds() }
  }
  /** Let go of an open document without touching its file. */
  async release(id: string) {
    const d = this.docs.get(id)
    if (!d) return
    this.docs.delete(id); this.emit('closed', d)
    await d.close(false)
  }
  /** Start a document from what another Photon holds of it, in place of anything that was kept of it here. */
  async seed(id: string, state: Uint8Array) {
    await this.release(id)
    const f = this.stateFile(id)
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f + '.tmp', state, { mode: 0o600 }); replaceSync(f + '.tmp', f)
  }
  async flush() { await Promise.all([...this.docs.values()].map((d) => d.flush())) }

  async read(rel: string): Promise<string | undefined> {
    const d = this.docs.get(this.ids[rel])
    if (d) return d.text.toString()
    const buf = await fsp.readFile(this.abs(rel)).catch(() => undefined)
    return buf && decode(buf)?.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  }

  private textual = new Map<string, boolean>()
  /** Text by name and by content: a .dat full of binary shouldn't be opened as a document. */
  async isText(f: TreeFile) {
    if (!f.text || f.size > MAX_TEXT) return false
    const k = `${f.path}|${f.mtime}`
    if (!this.textual.has(k)) this.textual.set(k, (await this.read(f.path)) !== undefined)
    return this.textual.get(k)!
  }

  async create(rel: string, dir: boolean) {
    const abs = this.abs(rel)
    if (await exists(abs)) throw new HttpError(409, 'Something with that name is already there.')
    if (dir) await fsp.mkdir(abs, { recursive: true })
    else { await fsp.mkdir(path.dirname(abs), { recursive: true }); await fsp.writeFile(abs, '', { flag: 'wx' }) }
    await this.scan()
  }
  /** `was` is what the sender thinks is there: '' for nothing. If it's something else by now, they have to look again first. */
  async upload(rel: string, body: Buffer, was?: string) {
    const abs = this.abs(rel), now = await fsp.readFile(abs).catch(() => undefined), other = () => new HttpError(409, 'Something with that name is already there.')
    if (was !== undefined && (now ? sha(now) : '') !== was) throw other()
    await fsp.mkdir(path.dirname(abs), { recursive: true })
    if (now || await exists(abs)) await this.bin(cleanRel(rel), true)
    await fsp.writeFile(abs, body, { flag: was === '' ? 'wx' : 'w' }).catch((e) => { throw e.code === 'EEXIST' ? other() : e })
    await this.docs.get(this.ids[cleanRel(rel)])?.checkDisk()
    await this.scan()
    this.emit('external', [cleanRel(rel)])
  }
  /** Is there a file to rename, and room for it under the new name? */
  async mayRename(from: string, to: string) {
    const a = this.abs(from), b = this.abs(to)
    if (!(await exists(a))) throw new HttpError(404, 'That file no longer exists.')
    if (await exists(b) && a.toLowerCase() !== b.toLowerCase()) throw new HttpError(409, 'Something with that name is already there.')
    if (to.startsWith(from + '/')) throw new HttpError(400, 'A folder can’t be moved inside itself.')
    return [a, b]
  }
  private renames = queue()
  rename(from: string, to: string) {
    from = cleanRel(from); to = cleanRel(to)
    return this.renames(async () => {
      const [a, b] = await this.mayRename(from, to)
      await this.flush()
      const open = [...this.docs.values()].filter((d) => moved(d.path, from, to) !== d.path)
      // A save that began under the old name and ended after the rename would bring the old file back.
      await open.reduce<() => Promise<unknown>>((job, d) => () => d.hold(job), async () => {
        await fsp.mkdir(path.dirname(b), { recursive: true })
        await replace(a, b)
        this.reid(from, to)
      })()
      for (const d of open) void d.flush()
      await this.scan()
      this.emit('renamed', from, to)
      this.emit('external', [from, to])
    })
  }
  /** What Photon keeps by name follows a rename. */
  private reid(from: string, to: string) {
    for (const k of Object.keys(this.ids)) {
      const next = moved(k, from, to), id = this.ids[k]
      if (next === k) continue
      delete this.ids[k]; this.ids[next] = id
      const d = this.docs.get(id)
      if (d) d.path = next
    }
    this.saveIds()
    const edits = [...this.guestEdits]
    if (edits.some((f) => moved(f, from, to) !== f)) { this.guestEdits = new Set(edits.map((f) => moved(f, from, to))); this.saveGuestEdits() }
  }
  /** A free name for a second copy. */
  async spare(rel: string) {
    const first = copyName(rel.replace(/ \(my copy(?: \d+)?\)(?=(\.[^./]*)?$)/, ''))
    let to = first
    for (let n = 2; await exists(path.join(this.dir, to)); n++) to = first.replace(/ \(my copy\)(?=(\.[^./]*)?$)/, ` (my copy ${n})`)
    return to
  }
  /** Others took the last file out of a folder, so it goes too. */
  async tidy(rel: string) {
    for (let d = path.posix.dirname(rel); d !== '.'; d = path.posix.dirname(d)) {
      const at = this.abs(d), items = await fsp.readdir(at).catch(() => ['?'])
      if (!items.every((n) => JUNK.test(n))) return
      for (const n of items) await fsp.rm(path.join(at, n), { force: true })
      await fsp.rmdir(at).catch(() => {})
    }
  }
  /** Nothing is ever erased outright: it goes to the Mac's Bin, or to a holding folder on a server. */
  /** Save every text file that's in an older format as UTF-8, and say so at the top of the document. The old ones are kept. */
  async modernise(): Promise<string[]> {
    const done: string[] = [], all: { rel: string; buf: Buffer; now?: string }[] = []
    for (const f of this.tree) if (f.text && /\.(tex|ltx|bib|sty|cls|bst|txt|md|csv)$/i.test(f.path)) { await this.docs.get(this.ids[f.path])?.flush(); const buf = await fsp.readFile(this.abs(f.path)).catch(() => undefined); if (buf) all.push({ rel: f.path, buf, now: decode(buf) }) }
    if (!all.some((f) => f.now === undefined && older(f.buf) !== undefined)) return done
    const set = all.flatMap((f) => [...(f.now ?? f.buf.toString('latin1')).matchAll(INPUTENC)].map((m) => OLD[m[2]])).find(Boolean)
    for (const { rel, buf, now } of all) {
      const was = now ?? older(buf, set), to = was?.replace(/^\uFEFF/, now === undefined ? '' : '$&').replace(INPUTENC, (all, a, n) => (OLD[n] ? `${a}utf8` : all))
      if (to === undefined || to === now) continue
      await this.bin(rel, true)
      await patiently(() => fsp.writeFile(this.abs(rel), to)); await this.docs.get(this.ids[rel])?.checkDisk(); done.push(rel)
    }
    await this.scan(); this.emit('external', done)
    return done
  }
  /** Put a copy of a file aside, as it is on the disk. */
  keep(rel: string) { return this.bin(cleanRel(rel), true).catch(() => {}) }
  private async bin(rel: string, copy = false) {
    const abs = this.abs(rel)
    const keep = path.join(this.store, 'deleted', new Date().toISOString().replace(/[:.]/g, '-'), rel)
    await fsp.mkdir(path.dirname(keep), { recursive: true })
    if (copy) return fsp.cp(abs, keep, { recursive: true })
    // A network drive or a USB stick has no Recycle Bin on Windows, so those fall through to the holding folder.
    if (this.config.trash) try { return await this.config.trash(abs) } catch (e) { if (process.platform !== 'win32') throw e }
    await fsp.cp(abs, keep, { recursive: true })
    await patiently(() => fsp.rm(abs, { recursive: true }))
  }
  async remove(rel: string) {
    rel = cleanRel(rel)
    if (!(await exists(this.abs(rel)))) throw new HttpError(404, 'That file no longer exists.')
    await this.flush()
    this.binned.add(rel)
    try { await this.bin(rel); this.emit('removed', rel); await this.scan() } finally { this.binned.delete(rel) }
    this.emit('external', [rel])
  }

  /** Anything Python would run when a script here imports it: besides .py that's also .pyc, and .so or .pyd, which stand in for a module of the same name. */
  markGuestEdit(rel: string) {
    if (!/\.(py[cdw]?|so)$/.test(fold(rel))) return
    // On a disk that ignores capitals, PLOT.PY is plot.py, so mark the file under the name it really has too.
    const all = [rel, ...this.tree.map((f) => f.path).filter((p) => fold(p) === fold(rel))].filter((p) => !this.guestEdits.has(p))
    if (!all.length) return
    for (const p of all) this.guestEdits.add(p)
    this.saveGuestEdits()
  }
  clearGuestEdits() { this.guestEdits.clear(); this.saveGuestEdits() }
  private saveGuestEdits() { writeJson(path.join(this.store, 'guest-edits.json'), [...this.guestEdits]) }

  // Local history: copies of each file as it was, kept for as long as the document is. See Copies for what's kept when.
  copies = new Copies(() => path.join(this.store, 'history'))
  snapshot(rel: string, minGap = 5 * 60_000, name?: string) { return this.copies.save(rel, minGap, async () => (this.docs.get(this.ids[rel])?.waiting ? undefined : this.read(rel)), name) }
  async history(rel: string) { return (await this.copies.list(cleanRel(rel))).map((c) => c.at).reverse() }
  async historyText(rel: string, at: number) { return this.copies.text(cleanRel(rel), at) }
  moveHistory(from: string, to: string) { return this.copies.move(from, to) }
  clearHistory() { return this.copies.clear() }

  async stop() {
    this.watcher?.close()
    this.settle.cancel()
    for (const d of [...this.docs.values()]) await d.close()
    this.docs.clear()
    this.emit('stopped')
    this.removeAllListeners()
  }
}
