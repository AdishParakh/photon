import fsp from 'node:fs/promises'
import path from 'node:path'
import { WebSocket } from 'ws'
import { WebsocketProvider } from 'y-websocket'
import type { Doc, Project } from './project.ts'
import type { Remote } from './store.ts'
import { debounce, exists, queue, readJson, sha, writeJson } from './util.ts'

export interface ManifestFile { path: string; docId?: string; sha?: string }
export type MirrorState = 'connecting' | 'live' | 'offline' | 'denied' | 'paused'

/**
 * Keeps a local folder in step with a project on somebody else's Photon. Text merges letter by
 * letter, even after working offline; other files are compared by content.
 */
export class Mirror {
  state: MirrorState = 'connecting'
  private known: Record<string, string>
  private file: string
  private links = new Map<string, WebsocketProvider>()
  private events?: WebSocket
  private stopped = false
  private retry = 1000
  private q = queue()
  private waiting = new Set<string>()
  private soon = debounce(() => { void this.reconcile() }, 250, 1500)

  constructor(private p: Project, private remote: Remote, private onState: (s: MirrorState, note?: string) => void) {
    this.file = path.join(p.store, 'mirror.json')
    this.known = readJson(this.file, {})
    p.waitForRemote = (id) => this.waiting.has(id)
    p.on('external', () => this.soon())
    p.on('tree', () => this.soon())
  }
  private get headers() { return { Authorization: `Bearer ${this.remote.token}` } }
  private set(s: MirrorState, note?: string) { this.state = s; this.onState(s, note) }

  async api(method: string, route: string, body?: unknown, raw?: Buffer): Promise<Response> {
    const res = await fetch(`${this.remote.url}/api/p/${this.remote.projectId}${route}`, {
      method, headers: { ...this.headers, ...(raw ? { 'Content-Type': 'application/octet-stream' } : { 'Content-Type': 'application/json' }) },
      body: raw ? new Uint8Array(raw) : body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60_000),
    })
    if (res.status === 401 || res.status === 403) { this.set('denied', 'The share link was switched off, or your access changed.'); throw new Error('denied') }
    if (!res.ok) throw new Error(`${method} ${route}: ${res.status}`)
    return res
  }

  start() {
    if (this.stopped) return
    const ws = this.events = new WebSocket(`${this.remote.url.replace(/^http/, 'ws')}/ws/events/${this.remote.projectId}`, { headers: this.headers })
    ws.on('open', () => { this.retry = 1000; this.soon() })
    ws.on('message', (d) => { try { if (['tree', 'files'].includes(JSON.parse(String(d)).type)) this.soon() } catch { /* not for us */ } })
    ws.on('unexpected-response', (_r, res) => { if (res.statusCode === 401 || res.statusCode === 403) this.set('denied', 'The share link was switched off, or your access changed.') })
    ws.on('error', () => {})
    ws.on('close', () => {
      if (this.stopped || this.state === 'denied') return
      this.set('offline')
      setTimeout(() => this.start(), this.retry)
      this.retry = Math.min(this.retry * 2, 20_000)
    })
  }

  private link(doc: Doc): Promise<boolean> {
    if (this.links.has(doc.id)) return Promise.resolve(true)
    const headers = this.headers
    class AuthSocket extends WebSocket { constructor(url: string) { super(url, { headers }) } }
    const prov = new WebsocketProvider(`${this.remote.url.replace(/^http/, 'ws')}/ws/doc/${this.remote.projectId}`, doc.id, doc.y, {
      WebSocketPolyfill: AuthSocket as never, awareness: doc.awareness, disableBc: true,
    })
    this.links.set(doc.id, prov)
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), 15_000)
      prov.on('sync', (ok: boolean) => { if (ok) { clearTimeout(t); resolve(true) } })
    })
  }
  private unlink(id: string) { this.links.get(id)?.destroy(); this.links.delete(id) }

  private reconcile() {
    return this.q(async () => {
      if (this.stopped || this.events?.readyState !== WebSocket.OPEN) return
      try { await this.pass(); if (this.state !== 'paused') this.set('live') }
      catch (e) { if (this.state !== 'denied') { this.set('offline', String((e as Error).message)); setTimeout(() => this.soon(), 5000) } }
    })
  }
  private async localSha(rel: string) { return sha(await fsp.readFile(path.join(this.p.dir, rel))) }

  private async pass() {
    if (!(await exists(this.p.dir))) throw new Error('The project folder is missing.')
    await this.p.scan()
    const theirs = new Map((await (await this.api('GET', '/manifest')).json() as ManifestFile[]).map((f) => [f.path, f]))
    const ours = new Map(this.p.tree.map((f) => [f.path, f]))
    const readOnly = this.p.meta.members.local === 'view'

    // A folder that suddenly looks empty is far more likely to be a mistake than a wish.
    const gone = Object.keys(this.known).filter((k) => !ours.has(k) && theirs.has(k))
    if (gone.length > 5 && gone.length > Object.keys(this.known).length / 2) {
      this.set('paused', `${gone.length} files vanished from this folder. Syncing is paused so they aren’t deleted for everyone.`)
      return
    }
    if (this.state === 'paused') this.set('connecting')
    for (const k of gone) { if (!readOnly) await this.api('POST', '/delete', { path: k }); theirs.delete(k); delete this.known[k] }

    for (const [rel, f] of theirs) {
      const local = ours.get(rel)
      if (f.docId) {
        if (local && !(rel in this.known) && !this.p.hasState(f.docId)) {
          // Same name on both sides, never linked: keep ours under another name rather than guess.
          const ext = path.extname(rel), alt = `${rel.slice(0, rel.length - ext.length)} (my copy)${ext}`
          if (!(await exists(path.join(this.p.dir, alt)))) await fsp.rename(path.join(this.p.dir, rel), path.join(this.p.dir, alt))
          else await fsp.rm(path.join(this.p.dir, rel))
        }
        this.p.setDocId(rel, f.docId)
        const first = !this.p.hasState(f.docId)
        if (first) this.waiting.add(f.docId)
        const doc = await this.p.openId(f.docId, rel)
        if (await this.link(doc)) {
          this.waiting.delete(f.docId)
          if (first) { doc.saveState(); await doc.flush() }
          this.known[rel] = 'text'
        }
      } else {
        const mine = local ? await this.localSha(rel) : undefined
        const base = this.known[rel]
        if (mine === f.sha) { this.known[rel] = f.sha! }
        else if (mine && base && f.sha === base && !readOnly) { await this.push(rel); this.known[rel] = mine }
        else {
          if (mine && mine !== base) { const ext = path.extname(rel); await fsp.copyFile(path.join(this.p.dir, rel), path.join(this.p.dir, `${rel.slice(0, rel.length - ext.length)} (my copy)${ext}`)) }
          const buf = Buffer.from(await (await this.api('GET', `/raw?path=${encodeURIComponent(rel)}`)).arrayBuffer())
          const abs = this.p.abs(rel)
          await fsp.mkdir(path.dirname(abs), { recursive: true })
          await fsp.writeFile(abs, buf)
          this.known[rel] = sha(buf)
        }
      }
    }
    let sent = false
    for (const [rel] of ours) if (!theirs.has(rel)) {
      if (rel in this.known) {
        const id = this.p.docId(rel)
        this.unlink(id)
        if (await exists(path.join(this.p.dir, rel))) await this.p.remove(rel)
        delete this.known[rel]
      } else if (!readOnly && (await exists(path.join(this.p.dir, rel)))) { await this.push(rel); sent = true }
    }
    writeJson(this.file, this.known)
    await this.p.scan()
    if (sent) this.soon() // pick up the shared ids for what we just sent
  }
  private async push(rel: string) {
    const f = this.p.tree.find((t) => t.path === rel)
    await this.p.docs.get(this.p.docId(rel))?.flush()
    const body = await fsp.readFile(path.join(this.p.dir, rel))
    await this.api('PUT', `/upload?path=${encodeURIComponent(rel)}`, undefined, body)
    if (f?.text) {
      // The copy on the other side becomes the shared original, so ours must start from it.
      const d = this.p.docs.get(this.p.docId(rel))
      const m = (await (await this.api('GET', '/manifest')).json() as ManifestFile[]).find((x) => x.path === rel)
      if (m?.docId) {
        if (d) { this.p.docs.delete(d.id); this.p.emit('closed', d); await d.close(false) }
        this.p.setDocId(rel, m.docId)
        this.waiting.add(m.docId)
        const doc = await this.p.openId(m.docId, rel)
        if (await this.link(doc)) { this.waiting.delete(m.docId); doc.saveState(); await doc.flush() }
        this.known[rel] = 'text'
      }
    } else this.known[rel] = sha(body)
  }
  async rename(from: string, to: string) {
    await this.api('POST', '/rename', { from, to })
    for (const k of Object.keys(this.known)) if (k === from || k.startsWith(from + '/')) { this.known[to + k.slice(from.length)] = this.known[k]; delete this.known[k] }
    writeJson(this.file, this.known)
  }
  stop() {
    this.stopped = true
    this.soon.cancel()
    this.events?.close()
    for (const id of [...this.links.keys()]) this.unlink(id)
  }
}
