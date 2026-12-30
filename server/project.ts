import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import diff from 'fast-diff'
import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import type { Config } from './config.ts'
import type { ProjectMeta } from './store.ts'
import { cleanRel, debounce, exists, HttpError, newId, queue, readJson, sha, writeJson } from './util.ts'

const SKIP_DIRS = new Set(['node_modules', 'venv', '__pycache__', '__MACOSX', '$RECYCLE.BIN'])
const TEXT_EXT = new Set(('tex bib sty cls bst bbx cbx lbx clo def cfg txt md csv tsv dat json yaml yml toml ini opt py r jl m sql sh ' +
  'tikz pgf asy gp gnuplot xml html css js ts log ltx dtx ins rst').split(' '))
const CLUTTER = /\.(aux|fls|fdb_latexmk|synctex\.gz|synctex\(busy\)|out|toc|bbl|blg|bcf|run\.xml|lof|lot|nav|snm|vrb|log)$/
const MAX_TEXT = 4e6
const MAX_FILES = 8000

export interface TreeFile { path: string; size: number; mtime: number; text: boolean }
export const isRc = (rel: string) => /^\.?latexmkrc$/.test(path.posix.basename(rel))

export function applyDiff(text: Y.Text, from: string, to: string) {
  let i = 0
  for (const [op, s] of diff(from, to)) {
    if (op === 0) i += s.length
    else if (op === -1) text.delete(i, s.length)
    else { text.insert(i, s); i += s.length }
  }
}

function decode(buf: Buffer): string | undefined {
  if (buf.length > MAX_TEXT || buf.includes(0)) return
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf) } catch { return }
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
    if (!buf) { if (!waitForRemote) throw new HttpError(404, 'That file no longer exists.'); return }
    const raw = decode(buf)
    if (raw === undefined) throw new HttpError(415, 'That file is not readable as text.')
    this.note(raw)
    const disk = this.normalise(raw)
    this.onDisk = true
    if (waitForRemote) return
    const now = this.text.toString()
    if (disk !== now) this.y.transact(() => applyDiff(this.text, now, disk), 'disk')
    this.mark(disk)
  }
  private note(raw: string) { this.bom = raw.startsWith('\uFEFF'); this.crlf = /\r\n/.test(raw) }
  private normalise(raw: string) { return raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') }
  private mark(disk: string) { this.lastDisk = disk; this.base = Y.encodeStateAsUpdate(this.y) }

  /** Another program changed the file. Merge its change with whatever has been typed since. */
  private merge(disk: string) {
    if (disk === this.lastDisk) return false
    const fork = new Y.Doc()
    Y.applyUpdate(fork, this.base)
    const t = fork.getText('t')
    fork.transact(() => applyDiff(t, t.toString(), disk))
    Y.applyUpdate(this.y, Y.encodeStateAsUpdate(fork), 'disk')
    this.lastDisk = disk
    this.base = Y.encodeStateAsUpdate(fork)
    fork.destroy()
    return true
  }
  checkDisk() {
    return this.io(async () => {
      if (this.closed) return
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
      if (this.closed) return
      if (this.onDisk) {
        let buf = await fsp.readFile(this.abs).catch(() => undefined)
        if (!buf) { // some programs replace a file by deleting it first
          await new Promise((r) => setTimeout(r, 250))
          buf = await fsp.readFile(this.abs).catch(() => undefined)
          if (!buf) return // really deleted: don't bring it back
        }
        const raw = decode(buf)
        if (raw !== undefined) { this.note(raw); this.merge(this.normalise(raw)) }
      }
      const text = this.text.toString()
      if (this.onDisk && text === this.lastDisk) return
      this.saveState()
      const body = (this.bom ? '\uFEFF' : '') + (this.crlf ? text.replace(/\n/g, '\r\n') : text)
      await fsp.mkdir(path.dirname(this.abs), { recursive: true })
      await fsp.writeFile(this.abs, body)
      this.project.noteContent(this.path, body)
      this.onDisk = true
      this.mark(text)
      this.project.emit('saved', this.path)
    })
  }
  saveState() {
    this.stateSoon.cancel()
    fs.mkdirSync(path.dirname(this.stateFile), { recursive: true })
    const tmp = this.stateFile + '.tmp'
    fs.writeFileSync(tmp, Y.encodeStateAsUpdate(this.y), { mode: 0o600 })
    fs.renameSync(tmp, this.stateFile)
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
  truncated = false
  /** Python files changed by someone other than the owner since the owner last approved them. */
  guestEdits: Set<string>
  waitForRemote?: (id: string) => boolean

  constructor(public meta: ProjectMeta, private config: Config) {
    super()
    this.setMaxListeners(100)
    this.dir = fs.realpathSync(meta.dir)
    this.store = path.join(config.dataDir, 'projects', meta.id)
    this.ids = readJson(path.join(this.store, 'docs.json'), {})
    this.guestEdits = new Set(readJson<string[]>(path.join(this.store, 'guest-edits.json'), []))
  }
  async start() {
    await this.scan()
    try {
      this.watcher = fs.watch(this.dir, { recursive: true }, (_e, name) => {
        if (name) this.changed.add(String(name).split(path.sep).join('/'))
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

  async scan() {
    const out: TreeFile[] = []
    this.truncated = false
    const walk = async (rel: string) => {
      const items = await fsp.readdir(path.join(this.dir, rel), { withFileTypes: true }).catch(() => [])
      await Promise.all(items.map(async (e) => {
        const p = rel ? `${rel}/${e.name}` : e.name
        if (this.hidden(p) || e.isSymbolicLink()) return
        if (e.isDirectory()) return walk(p)
        if (!e.isFile()) return
        if (out.length >= MAX_FILES) { this.truncated = true; return }
        const st = await fsp.stat(path.join(this.dir, p)).catch(() => undefined)
        if (st) out.push({ path: p, size: st.size, mtime: st.mtimeMs, text: TEXT_EXT.has(path.extname(p).slice(1).toLowerCase()) || isRc(p) })
      }))
    }
    await walk('')
    out.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }))
    const before = this.tree
    this.tree = out
    if (before.length !== out.length || before.some((f, i) => f.path !== out[i].path)) this.emit('tree')
    for (const d of [...this.docs.values()]) if (d.onDisk && !(await exists(d.abs))) {
      await new Promise((r) => setTimeout(r, 300))
      if (!(await exists(d.abs))) await this.drop(d)
    }
  }

  /** Absolute path for a project file, checked against symlinks that point elsewhere. */
  abs(rel: string): string {
    const clean = cleanRel(rel)
    const full = path.join(this.dir, clean)
    let probe = full
    while (!fs.existsSync(probe)) probe = path.dirname(probe)
    const real = fs.realpathSync(probe)
    if (real !== this.dir && !real.startsWith(this.dir + path.sep)) throw new HttpError(400, 'That path is outside the project.')
    return full
  }
  rel(abs: string) { return abs.startsWith(this.dir + path.sep) ? abs.slice(this.dir.length + 1) : undefined }

  private saveIds() { writeJson(path.join(this.store, 'docs.json'), this.ids) }
  docId(rel: string) {
    if (!this.ids[rel]) { this.ids[rel] = newId(); this.saveIds() }
    return this.ids[rel]
  }
  setDocId(rel: string, id: string) { if (this.ids[rel] !== id) { this.ids[rel] = id; this.saveIds() } }
  private stateFile(id: string) { return path.join(this.store, 'docs', `${id}.bin`) }
  hasState(id: string) { return fs.existsSync(this.stateFile(id)) }

  async openPath(rel: string): Promise<Doc> {
    rel = cleanRel(rel)
    this.abs(rel)
    return this.openId(this.docId(rel), rel)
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
        const doc = new Doc(this, id, rel, this.stateFile(id))
        try { await doc.open(this.waitForRemote?.(id)) } catch (e) { await doc.close(false); throw e }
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
  async upload(rel: string, body: Buffer) {
    const abs = this.abs(rel)
    await fsp.mkdir(path.dirname(abs), { recursive: true })
    if (await exists(abs)) await this.bin(cleanRel(rel), true)
    await fsp.writeFile(abs, body)
    await this.docs.get(this.ids[cleanRel(rel)])?.checkDisk()
    await this.scan()
    this.emit('external', [cleanRel(rel)])
  }
  async rename(from: string, to: string) {
    from = cleanRel(from); to = cleanRel(to)
    const a = this.abs(from), b = this.abs(to)
    if (await exists(b) && a.toLowerCase() !== b.toLowerCase()) throw new HttpError(409, 'Something with that name is already there.')
    if (to.startsWith(from + '/')) throw new HttpError(400, 'A folder can’t be moved inside itself.')
    await this.flush()
    await fsp.mkdir(path.dirname(b), { recursive: true })
    await fsp.rename(a, b)
    for (const k of Object.keys(this.ids)) if (k === from || k.startsWith(from + '/')) {
      const next = to + k.slice(from.length)
      this.ids[next] = this.ids[k]
      delete this.ids[k]
      const d = this.docs.get(this.ids[next])
      if (d) d.path = next
    }
    this.saveIds()
    await this.scan()
    this.emit('renamed', from, to)
    this.emit('external', [from, to])
  }
  /** Nothing is ever erased outright: it goes to the Mac's Bin, or to a holding folder on a server. */
  private async bin(rel: string, copy = false) {
    const abs = this.abs(rel)
    const keep = path.join(this.store, 'deleted', new Date().toISOString().replace(/[:.]/g, '-'), rel)
    await fsp.mkdir(path.dirname(keep), { recursive: true })
    if (copy) return fsp.cp(abs, keep, { recursive: true })
    if (this.config.trash) return this.config.trash(abs)
    await fsp.cp(abs, keep, { recursive: true })
    await fsp.rm(abs, { recursive: true })
  }
  async remove(rel: string) {
    rel = cleanRel(rel)
    if (!(await exists(this.abs(rel)))) throw new HttpError(404, 'That file no longer exists.')
    await this.flush()
    await this.bin(rel)
    await this.scan()
    this.emit('external', [rel])
  }

  markGuestEdit(rel: string) {
    if (!rel.endsWith('.py') || this.guestEdits.has(rel)) return
    this.guestEdits.add(rel)
    this.saveGuestEdits()
  }
  clearGuestEdits() { this.guestEdits.clear(); this.saveGuestEdits() }
  private saveGuestEdits() { writeJson(path.join(this.store, 'guest-edits.json'), [...this.guestEdits]) }

  // Local history: a copy of each file as it was, at most one every few minutes while it's changing.
  private historyDir(rel: string) { return path.join(this.store, 'history', sha(rel)) }
  async snapshot(rel: string, minGap = 5 * 60_000) {
    const text = await this.read(rel)
    if (text === undefined) return
    const dir = this.historyDir(rel)
    await fsp.mkdir(dir, { recursive: true })
    const all = (await fsp.readdir(dir)).map(Number).filter(Boolean).sort((a, b) => a - b)
    const last = all.at(-1)
    if (last && Date.now() - last < minGap) return
    if (last && (await fsp.readFile(path.join(dir, String(last)), 'utf8')) === text) return
    await fsp.writeFile(path.join(dir, String(Date.now())), text)
    for (const old of all.slice(0, Math.max(0, all.length - 79))) await fsp.rm(path.join(dir, String(old)), { force: true })
  }
  async history(rel: string) {
    const all = await fsp.readdir(this.historyDir(cleanRel(rel))).catch(() => [])
    return all.map(Number).filter(Boolean).sort((a, b) => b - a)
  }
  historyText(rel: string, at: number) {
    return fsp.readFile(path.join(this.historyDir(cleanRel(rel)), String(Math.floor(at))), 'utf8').catch(() => { throw new HttpError(404, 'That version is gone.') })
  }

  async stop() {
    this.watcher?.close()
    this.settle.cancel()
    for (const d of [...this.docs.values()]) await d.close()
    this.docs.clear()
    this.emit('stopped')
    this.removeAllListeners()
  }
}
