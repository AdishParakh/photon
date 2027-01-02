import fsp from 'node:fs/promises'
import path from 'node:path'
import { WebSocket } from 'ws'
import { WebsocketProvider } from 'y-websocket'
import type { Doc, Project } from './project.ts'
import type { Remote } from './store.ts'
import { staysHere } from '../shared/merge.ts'
import { moved } from '../shared/typed.ts'
import { debounce, exists, HttpError, patiently, queue, readJson, sha, windowsName, writeJson } from './util.ts'

export interface ManifestFile { path: string; docId?: string; sha?: string }
export type MirrorState = 'connecting' | 'live' | 'offline' | 'denied' | 'paused'
/** How long to wait, in milliseconds: `quiet` before a silent connection counts as dead (a server says something every 30 s), looking every `look`. */
export const limits = { quiet: 70_000, look: 15_000, hello: 20_000, text: 15_000, ask: 60_000, file: 30 * 60_000, again: 30_000, size: 100e6 }

/**
 * Which of the other side's files can be kept here. To Windows and the Mac, Fig.png and fig.png are one file, and Windows refuses some names altogether.
 * A file that's left out is never touched on the other side either.
 */
export function keepable(theirs: string[], ours: (rel: string) => boolean, platform: string = process.platform): { left: Map<string, string> } {
  const left = new Map<string, string>()
  if (platform !== 'win32' && platform !== 'darwin') return { left }
  const taken = new Map<string, string>()
  for (const rel of [...theirs].sort((a, b) => +ours(b) - +ours(a) || (a < b ? -1 : 1))) {
    const why = platform === 'win32' ? windowsName(rel) : undefined, k = rel.toLowerCase(), twin = taken.get(k)
    if (why) left.set(rel, why)
    else if (twin) left.set(rel, `“${rel}” and “${twin}” differ only in their capitals, which this computer can’t tell apart.`)
    else taken.set(k, rel)
  }
  return { left }
}
/** If a path here is one of theirs with other capitals, what to rename, folder by folder: [what it's called here, what it's called there]. */
export function recased(rel: string, theirs: Map<string, string>): [string, string] | undefined {
  const to = theirs.get(rel.toLowerCase())
  if (!to || to === rel) return
  const a = rel.split('/'), b = to.split('/'), i = a.findIndex((x, n) => x !== b[n])
  return [a.slice(0, i + 1).join('/'), b.slice(0, i + 1).join('/')]
}

/** A picture on a slide can say which steps it's on: \includegraphics<2->. A command somebody made for their figures is known by the .pdf. */
const SHOWN = /\\(?:\w*includegraphics|includepdf|includestandalone|pgfimage|includesvg)\*?\s*(?:<[^>]*>\s*)?(?:\[[^\]]*\]\s*)*\{([^{}]*)\}|(?<!\\(?:href|url|nolinkurl)\s*)\{([^{}]*\.pdf)\s*\}/gi
const stem = (rel: string) => path.posix.basename(rel.trim()).replace(/\.pdf$/i, '')
/**
 * PDFs that were made from the .tex beside them, and `also` ones that were before. Everybody's own copy makes its own and no two are
 * alike, so they aren't passed on, unless the document uses one as a picture.
 */
export async function ownPdfs(names: Iterable<string>, read: (rel: string) => Promise<string | undefined>, also: string[] = []): Promise<Set<string>> {
  const all = new Set(names), own = new Set([...all].filter((n) => /\.pdf$/i.test(n) && all.has(n.replace(/\.pdf$/i, '.tex'))).concat(also))
  if (own.size) for (const n of all) if (/\.(tex|ltx)$/i.test(n)) {
    const used = new Set([...((await read(n).catch(() => undefined)) ?? '').matchAll(SHOWN)].map((m) => stem(m[1] ?? m[2])))
    for (const f of own) if (used.has(stem(f))) own.delete(f)
  }
  return own
}
const flat = (s: string) => s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
const under = (dir: string) => (rel: string) => rel === dir || rel.startsWith(dir + '/')
/** If a file's folder was renamed, which folder that was: a/x/1.tex to b/x/1.tex is a to b. */
function folders(from: string, to: string): [string, string] | undefined {
  const a = from.split('/'), b = to.split('/')
  while (a.length > 1 && b.length > 1 && a.at(-1) === b.at(-1)) { a.pop(); b.pop() }
  const x = a.join('/'), y = b.join('/')
  return x !== from && !under(x)(y) && !under(y)(x) ? [x, y] : undefined
}
/** Something else has to go first, so stop here and start again afterwards. */
const LATER = new Error('later')
/** A failure that's about one file, rather than about the connection. */
const aboutFile = (e: unknown) => e !== LATER && (e instanceof HttpError || !!(e as NodeJS.ErrnoException).syscall || (e as Error).name === 'TimeoutError')

/**
 * Keeps a local folder in step with a project on somebody else's Photon. Text merges letter by
 * letter, even after working offline; other files are compared by content.
 */
export class Mirror {
  state: MirrorState = 'connecting'
  /** What both sides last agreed on, by name: “text:” and its identity for a shared text, “own” for a PDF each side makes for itself, and otherwise what the file held, as a hash. */
  private known: Record<string, string>
  private file: string
  people: { id: string; name: string; role: string }[] = []
  private links = new Map<string, WebsocketProvider>()
  private events?: WebSocket
  private stopped = false
  private retry = 1000
  private q = queue()
  private waiting = new Set<string>()
  private soon = debounce(() => { void this.reconcile() }, 250, 1500)
  /** What a text held here when it was known to be the same on both sides, by identity, until the shared one has arrived. */
  private sent = new Map<string, string>()
  /** The texts that were sent up, by name. */
  private up = new Map<string, string>()
  /** Ends every request of a connection that's gone. */
  private cut = new AbortController()
  /** Ends whatever a rename would have to wait for and can be asked for again. */
  private long = new AbortController()
  private hurry = 0
  private idle = new Set<() => void>()
  private again?: NodeJS.Timeout
  private pause = limits.again
  /** Has everything been compared since the connection came back? */
  private met = false
  /** What each text held when the connection last ended, by identity, as a hash. One that was written in since isn't deleted because somebody deleted it on the other side. */
  private left: Record<string, string>
  /** What was deleted in Photon itself, and so on purpose. */
  private meant = new Set<string>()

  constructor(private p: Project, private remote: Remote, private onState: (s: MirrorState, note?: string) => void, private onPeople: () => void = () => {}) {
    this.file = path.join(p.store, 'mirror.json')
    this.known = readJson(this.file, {}); this.left = readJson(path.join(p.store, 'parted.json'), {})
    for (const k of Object.keys(this.known)) if (this.known[k] === 'text' && p.idOf(k)) this.known[k] = `text:${p.idOf(k)}`
    p.waitForRemote = (id) => this.waiting.has(id)
    p.on('external', () => this.soon())
    p.on('tree', () => this.soon())
    p.on('closed', (d: Doc) => this.unlink(d.id))
    p.on('removed', (rel: string) => this.meant.add(rel))
  }
  /** The connection is ending. */
  private part() {
    if (!this.met) return
    this.met = false; this.left = Object.fromEntries([...this.p.docs.values()].filter((d) => !d.waiting).map((d) => [d.id, sha(d.text.toString())]))
    try { writeJson(path.join(this.p.store, 'parted.json'), this.left) } catch (e) { console.error(e) }
  }
  /** Was this text written in while there was no connection? */
  private since(id: string | undefined, text: string | undefined) { const was = this.met || !id ? undefined : this.left[id]; return was !== undefined && text !== undefined && sha(text) !== was }
  private get no() { return this.remote.account ? 'This document isn’t in your account any more, or you need to sign in again. Your copy here is safe.' : 'The share link was switched off, or your access changed.' }
  private get headers() { return { Authorization: `Bearer ${this.remote.token}` } }
  private set(s: MirrorState, note?: string) { this.state = s; this.onState(s, note) }

  async api(method: string, route: string, body?: unknown, raw?: Buffer): Promise<Response> {
    const big = !!raw || route.startsWith('/raw'), ends = method === 'GET' || (raw?.length ?? 0) > 1e6
    const res = await fetch(`${this.remote.url}/api/p/${this.remote.projectId}${route}`, {
      method, headers: { ...this.headers, ...(raw ? { 'Content-Type': 'application/octet-stream' } : { 'Content-Type': 'application/json' }) },
      body: raw ? new Uint8Array(raw) : body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.any([this.cut.signal, AbortSignal.timeout(big ? limits.file : route === '/rename' ? limits.hello : limits.ask), ...(ends ? [this.long.signal] : [])]),
    })
    if (res.ok) return res
    // Some files only the owner may change. Being refused one of those says nothing about the rest.
    if (res.status === 401 || (res.status === 403 && method === 'GET')) { this.set('denied', this.no); throw new Error('denied') }
    const said = (await res.json().catch(() => undefined) as { error?: string } | undefined)?.error
    throw new HttpError(res.status, said ?? (res.status >= 500 ? 'The server is busy or restarting. Photon will try again soon.' : `The server refused this (${res.status}).`))
  }

  start() {
    if (this.stopped) return
    const ws = this.events = new WebSocket(`${this.remote.url.replace(/^http/, 'ws')}/ws/events/${this.remote.projectId}`, { headers: this.headers, handshakeTimeout: limits.hello })
    const cut = this.cut = new AbortController()
    // After a sleep or a change of Wi-Fi, the old connection never says another word, not even that it's gone.
    let heard = Date.now()
    // Asked as well, because something between the two may keep the server’s own pings to itself.
    const watch = setInterval(() => { if (Date.now() - heard > limits.quiet) ws.terminate(); else if (ws.readyState === WebSocket.OPEN) ws.ping() }, limits.look)
    for (const e of ['open', 'ping', 'pong', 'message']) ws.on(e, () => { heard = Date.now() })
    ws.on('open', () => { this.retry = 1000; this.soon() })
    ws.on('message', (d) => { try { const m = JSON.parse(String(d)); if (['tree', 'files', 'renamed'].includes(m.type)) this.soon(); else if (m.type === 'people') { this.people = m.people; this.onPeople() } } catch { /* not for us */ } })
    // Whoever listens for this has to end the request as well. Without that “close” never comes, and nothing tries again.
    ws.on('unexpected-response', (_r, res) => { if (res.statusCode === 401 || res.statusCode === 403) this.set('denied', this.no); res.resume(); ws.terminate() })
    ws.on('error', () => {})
    ws.on('close', () => {
      clearInterval(watch); cut.abort(); this.idle.forEach((f) => f()); if (!this.stopped) this.part()
      this.people = []; this.onPeople()
      if (this.stopped || this.state === 'denied') return
      this.set('offline')
      setTimeout(() => this.start(), this.retry)
      this.retry = Math.min(this.retry * 2, 20_000)
    })
  }

  private link(doc: Doc): Promise<boolean> {
    const had = this.links.get(doc.id)
    if (had?.synced || (had && !doc.waiting)) return Promise.resolve(true)
    if (had) this.unlink(doc.id)
    const headers = this.headers
    class AuthSocket extends WebSocket { constructor(url: string) { super(url, { headers }) } }
    const prov = new WebsocketProvider(`${this.remote.url.replace(/^http/, 'ws')}/ws/doc/${this.remote.projectId}`, doc.id, doc.y, {
      WebSocketPolyfill: AuthSocket as never, awareness: doc.awareness, disableBc: true,
    })
    this.links.set(doc.id, prov)
    return new Promise((resolve) => {
      const done = (ok: boolean) => { clearTimeout(t); this.idle.delete(stop); resolve(ok) }, stop = () => done(false), t = setTimeout(stop, limits.text)
      this.idle.add(stop)
      prov.on('sync', (ok: boolean) => { if (ok) done(true) })
      prov.on('connection-close', (e: { code?: number } | null) => {
        if (e?.code !== 4404 || this.links.get(doc.id) !== prov) return
        // The other side doesn't have it under this identity any more. Look what became of it.
        done(false); setTimeout(() => { if (this.links.get(doc.id) === prov) this.unlink(doc.id); this.soon() }, 0)
      })
    })
  }
  private unlink(id: string) { this.links.get(id)?.destroy(); this.links.delete(id) }

  private reconcile() {
    return this.q(async () => {
      if (this.stopped || this.events?.readyState !== WebSocket.OPEN) return
      clearTimeout(this.again)
      try { const note = await this.pass(); if (this.state !== 'paused') { this.met = true; this.set('live', note) } }
      catch (e) { if (this.stopped || this.events?.readyState !== WebSocket.OPEN) return; if (e === LATER || this.hurry) this.soon(); else if (this.state !== 'denied') { this.set('offline', String((e as Error).message)); setTimeout(() => this.soon(), 5000) } }
    })
  }
  private async localSha(rel: string) {
    const abs = path.join(this.p.dir, rel), st = await fsp.stat(abs).catch(() => undefined)
    if (!st?.isFile()) return
    const was = this.shas.get(rel), at = `${st.size}:${st.mtimeMs}`
    if (was?.at === at) return was.sum
    const sum = sha(await fsp.readFile(abs))
    this.shas.set(rel, { at, sum })
    return sum
  }
  private shas = new Map<string, { at: string; sum: string }>()
  /** Has somebody asked for a rename, or has the connection gone? */
  private step() { if (this.hurry || this.stopped || this.events?.readyState !== WebSocket.OPEN) throw LATER }
  private here() { return new Map(this.p.tree.filter((f) => !staysHere(f.path)).map((f) => [f.path, f])) }
  private move(from: string, to: string) { for (const k of Object.keys(this.known)) { const next = moved(k, from, to); if (next !== k) { const v = this.known[k]; delete this.known[k]; this.known[next] = v } } }

  /**
   * Files that were renamed on either side since the last time, or on both. A text is recognised by its identity and anything else by what
   * it holds. Taken as one file gone and another come, what somebody else wrote in it meanwhile would go with the old one.
   * `away` are the other side's texts whose names can't be used here. Returns the texts that go by another name here for now.
   */
  private async follow(theirs: Map<string, ManifestFile>, away: ManifestFile[], readOnly: boolean, notes: string[]): Promise<Map<string, ManifestFile>> {
    const { p, known } = this, stuck = new Set<string>()
    for (let n = 0; n < 9999; n++) {
      this.step()
      const ours = this.here(), at = new Map([...theirs.values()].flatMap((f) => (f.docId ? [[f.docId, f.path]] : []))), agreed = new Map(Object.entries(known).map(([k, v]) => [v, k]))
      let here = '', there = '', was = '', tell = false
      for (const k of ours.keys()) {
        const id = p.idOf(k), t = id && at.get(id)
        if (!t || t === k || stuck.has(k)) continue
        here = k; there = t; was = agreed.get(`text:${id}`) ?? (known[t] === 'text' ? t : known[k] ? k : '')
        tell = was === t && !readOnly
        break
      }
      if (!here) {
        const like = (rel: string) => (a: string, b: string) => +(path.posix.basename(b) === path.posix.basename(rel)) - +(path.posix.basename(a) === path.posix.basename(rel))
        const plain = (rel: string) => !this.own.has(rel) && !known[rel] && !stuck.has(rel), newHere = [...ours.keys()].filter((x) => plain(x) && !theirs.has(x)), newThere = [...theirs.values()].filter((f) => f.sha && plain(f.path) && !ours.has(f.path))
        for (const k of Object.keys(known)) {
          const v = known[k], o = ours.has(k), t = theirs.has(k)
          if (v === 'own' || v.startsWith('text') || stuck.has(k) || (o && t) || (!newHere.length && !newThere.length)) continue
          const far = t ? k : newThere.filter((f) => f.sha === v).map((f) => f.path).sort(like(k))[0]
          let near = o ? k : undefined
          if (!o && far) for (const x of newHere.sort(like(k))) if ((await this.localSha(x)) === v) { near = x; break }
          if (!near || !far || (!o && (await exists(path.join(p.dir, k))))) continue
          here = near; there = far; was = k; tell = t && !readOnly
          break
        }
      }
      if (!here) break
      try { await (tell ? this.tell(there, here, theirs, ours) : this.take(there, here, was, theirs, ours, at)) }
      catch (e) { if (!aboutFile(e)) throw e; stuck.add(here); notes.push(`“${here}” couldn’t be given the same name on both sides. ${(e as Error).message}`) }
    }
    const byId = new Map([...theirs.values(), ...away].flatMap((f) => (f.docId ? [[f.docId, f]] : [])))
    return new Map([...this.here().keys()].flatMap((k) => { const f = byId.get(p.idOf(k) ?? ''); return f && f.path !== k ? [[k, f]] : [] }))
  }
  /** It was renamed here, so the other side follows. */
  private async tell(there: string, here: string, theirs: Map<string, ManifestFile>, ours: Map<string, unknown>) {
    const all = folders(there, here)
    let done: [string, string] | undefined
    if (all && ![...ours.keys()].some(under(all[0])) && ![...theirs.keys()].some(under(all[1]))) done = await this.api('POST', '/rename', { from: all[0], to: all[1] }).then(() => all, (e) => { if (aboutFile(e)) return undefined; throw e })
    if (!done) {
      // Somebody made a new file there under that name. Keep both.
      if (theirs.has(here)) return this.p.rename(here, await this.p.spare(here))
      await this.api('POST', '/rename', { from: there, to: here }); done = [there, here]
    }
    const [a, b] = done
    for (const [k, f] of [...theirs]) { const next = moved(k, a, b); if (next !== k) { theirs.delete(k); theirs.set(next, { ...f, path: next }) } }
    this.move(a, b)
  }
  /** It was renamed on the other side, so this one follows. If it was renamed on both, the other side's name is the one that stays. */
  private async take(there: string, here: string, was: string, theirs: Map<string, ManifestFile>, ours: Map<string, unknown>, at: Map<string, string>) {
    const { p, known } = this, all = folders(here, there), v = theirs.get(there)!.docId ? `text:${theirs.get(there)!.docId}` : known[was]
    const mark = (rel: string) => { for (const f of p.tree) if (under(rel)(f.path)) p.markGuestEdit(f.path) } // a new name can turn a script into one that another script runs
    if (all && ![...theirs.keys()].some(under(all[0])) && !(await exists(p.abs(all[1])))) { await p.rename(...all); this.move(...all); mark(all[1]) }
    else {
      if (here.toLowerCase() !== there.toLowerCase() && (await exists(p.abs(there)))) {
        // Something here has that name already: one that's about to be renamed too, one that was deleted there, or a new one.
        const id = p.idOf(there), next = id && at.get(id), k = known[there]
        if (!next && k && ours.has(there) && (k.startsWith('text') ? k === `text:${id}` && !this.since(id, await p.read(there)) : (await this.localSha(there)) === k)) { delete known[there]; await p.remove(there) }
        else { if (!next) delete known[there]; await p.rename(there, await p.spare(there)) }
        return
      }
      await p.rename(here, there); await p.tidy(here); mark(there)
    }
    if (was) delete known[was]
    known[there] = v
  }

  private own = new Set<string>()
  private async pass() {
    const { p, known } = this, notes: string[] = [], meant = [...this.meant]
    if (!(await exists(p.dir))) throw new Error('The project folder is missing.')
    await p.scan()
    const theirs = new Map((await (await this.api('GET', '/manifest')).json() as ManifestFile[]).filter((f) => !staysHere(f.path)).map((f) => [f.path, f]))
    const here = () => this.here()
    const readOnly = p.meta.members.local === 'view'
    let ours = here()
    const { left } = keepable([...theirs.keys()], (rel) => ours.has(rel))
    const away = [...left.keys()].map((k) => theirs.get(k)!)
    for (const k of left.keys()) { theirs.delete(k); delete this.known[k] }
    const sortPdfs = async () => { this.own = await ownPdfs([...here().keys(), ...theirs.keys()], (f) => p.read(f), Object.keys(known).filter((k) => known[k] === 'own' && here().has(k))) }
    await sortPdfs()
    if (process.platform !== 'linux') {
      // Somebody changed only the capitals of a name. Follow them: taken as one file gone and another new, each side would delete the other's.
      const wanted = new Map([...theirs.keys()].map((k) => [k.toLowerCase(), k])), done = new Set<string>()
      for (;;) {
        const next = [...ours.keys()].filter((k) => !theirs.has(k)).map((k) => recased(k, wanted)).find((x) => x && !done.has(x[0]))
        if (!next) break
        const [from, to] = next; done.add(from)
        const knew = (name: string) => Object.keys(this.known).some((k) => k === name || k.startsWith(name + '/'))
        if (!readOnly && knew(to) && !knew(from)) {
          // It was renamed here, in the Finder or File Explorer, so it's the other side that follows.
          done.add(to)
          await this.api('POST', '/rename', { from: to, to: from }); this.move(to, from)
          for (const [k, f] of [...theirs]) if (k === to || k.startsWith(to + '/')) { theirs.delete(k); theirs.set(from + k.slice(to.length), { ...f, path: from + k.slice(to.length) }); wanted.set(k.toLowerCase(), from + k.slice(to.length)) }
          await this.p.rename(to, from) // the disk has it already. This is for what Photon keeps by name
        } else {
          await this.p.rename(from, to)
          this.move(from, to)
        }
        ours = here()
      }
    }

    const other = await this.follow(theirs, away, readOnly, notes)
    await sortPdfs()
    ours = here()
    for (const [k, f] of other) { ours.delete(k); theirs.delete(f.path) }
    const apart = new Set([...other].flatMap(([k, f]) => [k, f.path]))
    for (const k of this.own) { if (ours.delete(k)) known[k] = 'own'; theirs.delete(k) }
    let sent = false, failed = false
    const big: string[] = []
    /** One file that can't be done doesn't hold up the others. */
    const each = async (rel: string, job: () => Promise<unknown>) => {
      this.step()
      try { await job() } catch (e) {
        if (!aboutFile(e) || this.hurry) throw e === LATER || this.hurry ? LATER : e
        failed = true; notes.push(`“${rel}” couldn’t be brought up to date, so Photon will try again. ${e instanceof HttpError ? e.message : ''}`.trim())
      }
    }

    const gone: string[] = [], lost: string[] = []
    for (const [k, v] of Object.entries(known)) {
      if (apart.has(k)) continue
      const o = ours.has(k), t = theirs.get(k), id = v.startsWith('text:') ? v.slice(5) : undefined
      if (v === 'own') { if (!this.own.has(k)) { if (!o || !t) delete known[k] } }
      else if (!o && !t) delete known[k] // otherwise, one made later under this name would count as deleted here
      else if (!o) {
        if (v !== 'text' && (id ?? v) !== (t!.docId ?? t!.sha)) delete known[k] // what was deleted here isn't what's there now
        else if (await exists(path.join(p.dir, k))) continue
        else if (id && !this.met && this.left[id] && this.since(id, await this.theirText(k).catch((e) => { if (!aboutFile(e)) throw e; return '' }))) delete known[k] // somebody has written in it since, so it comes back
        else gone.push(k)
      } else if (!t) {
        if (id ? (p.idOf(k) && p.idOf(k) !== id) || this.since(id, await p.read(k)) : v !== 'text' && (await this.localSha(k)) !== v) delete known[k] // it was deleted there, but this is a newer one
        else lost.push(k)
      }
    }
    // A folder that suddenly looks empty is far more likely to be a mistake than a wish.
    const sudden = gone.filter((k) => !meant.some((m) => under(m)(k)))
    if (sudden.length > 5 && sudden.length > Object.keys(known).length / 2) {
      this.set('paused', `${sudden.length} files vanished from this folder. Syncing is paused so they aren’t deleted for everyone.`)
      return
    }
    // Somebody may well delete a folder with most of the files in it. Nothing at all being left is another matter.
    if (lost.length > 5 && !Object.keys(known).some((k) => theirs.has(k))) {
      this.set('paused', `${lost.length} files vanished from the shared copy. Syncing is paused so they aren’t deleted here too.`)
      return
    }
    if (this.state === 'paused') this.set('connecting')
    if (gone.length && !(await exists(p.dir))) throw new Error('The project folder is missing.') // the drive was pulled out just now
    for (const k of gone) {
      theirs.delete(k)
      await each(k, async () => { if (!readOnly) await this.api('POST', '/delete', { path: k, tidy: true }).catch((e) => { if (e.status !== 404) throw e }); delete known[k] })
    }
    if (readOnly && gone.length) this.soon() // they come back

    for (const [rel, f] of [...other, ...theirs]) if (f.docId) await each(rel, async () => {
      const id = f.docId!, mine = p.idOf(rel), local = await exists(path.join(p.dir, rel))
      if (local && (mine && mine !== id || !p.docs.has(id) && !p.hasState(id))) {
        // The same name on both sides, but not the same document. Unless they agree, ours is kept under another name rather than guess.
        const theirText = await this.theirText(f.path)
        if (mine) await p.docs.get(mine)?.flush()
        if (this.sent.has(id)) { /* it's what was sent from here, and the connection ended before that was done */ }
        else if ((await p.read(rel)) !== theirText && this.up.get(rel) !== theirText) { await p.rename(rel, await p.spare(rel)); delete known[rel]; sent = true }
        else this.sent.set(id, theirText)
      }
      const start = !p.docs.has(id) && !(local && p.hasState(id)) || this.sent.has(id)
      if (!start) p.setDocId(rel, id)
      const doc = start ? await this.begin(rel, id) : await p.openId(id, rel)
      if (doc.path !== rel) return void (sent = true)
      if (!local && this.own.size) sent = true // it may show one of those PDFs as a picture
      if (await this.link(doc)) {
        this.waiting.delete(id)
        if (doc.waiting) await doc.adopt(this.sent.get(id))
        this.sent.delete(id)
      }
      if (!doc.waiting && !apart.has(rel)) known[rel] = `text:${id}`
    })
    for (const [rel, f] of theirs) if (!f.docId) await each(rel, async () => {
      const mine = await this.localSha(rel), base = known[rel]
      if (mine === f.sha) known[rel] = f.sha!
      else if (mine && base && f.sha === base && !readOnly) { if (ours.get(rel)!.size > limits.size) big.push(rel); else await this.push(rel, f.sha) }
      else {
        const buf = Buffer.from(await (await this.api('GET', `/raw?path=${encodeURIComponent(rel)}`)).arrayBuffer())
        if ((await this.localSha(rel)) !== mine) return void (sent = true) // it was changed here in the meantime, so look at it again
        // A PDF made from a .tex can be made again, so there's no need for a second copy of one.
        if (mine && mine !== base && base !== 'own' && !(/\.pdf$/i.test(rel) && ours.has(rel.replace(/\.pdf$/i, '.tex')))) { await fsp.copyFile(path.join(p.dir, rel), path.join(p.dir, await p.spare(rel))); sent = true }
        const abs = p.abs(rel)
        await fsp.mkdir(path.dirname(abs), { recursive: true })
        await patiently(() => fsp.writeFile(abs, buf))
        p.markGuestEdit(rel) // a script from somebody else is looked at before it's run here
        known[rel] = sha(buf)
      }
    })
    for (const rel of lost) await each(rel, async () => {
      this.unlink(p.idOf(rel) ?? '')
      if (await exists(path.join(p.dir, rel))) { await p.remove(rel); await p.tidy(rel) }
      delete known[rel]
    })
    // The small ones first, so that they don't wait for a big one.
    for (const [rel, f] of [...ours].sort((a, b) => a[1].size - b[1].size)) if (!theirs.has(rel) && !(rel in known) && !readOnly) {
      if (f.size > limits.size) big.push(rel)
      else await each(rel, async () => { if (p.tree.some((t) => t.path === rel) && (await exists(path.join(p.dir, rel)))) { await this.push(rel); sent = true } })
    }
    meant.forEach((m) => this.meant.delete(m))
    writeJson(this.file, known)
    await p.scan()
    if (sent) this.soon() // pick up the shared ids for what we just sent, and whatever is new since
    if (failed) { this.again = setTimeout(() => this.soon(), this.pause); this.pause = Math.min(this.pause * 2, 10 * 60_000) } else this.pause = limits.again
    if (big.length) notes.unshift(big.length === 1 ? `“${big[0]}” is over 100 MB, so it stays only on this computer.` : `${big.length} files are over 100 MB, so they stay only on this computer: ${big.map((f) => `“${f}”`).join(', ')}.`)
    if (left.size) notes.push(`${left.size === 1 ? 'One file stays' : `${left.size} files stay`} only on the other side, because of the name. ${[...left.values()][0]} Renaming it there brings it here.`)
    return notes.length ? notes.slice(0, 3).join(' ') : undefined
  }
  private async theirText(rel: string) { return flat(await (await this.api('GET', `/raw?path=${encodeURIComponent(rel)}`)).text()) }
  /**
   * Take over a document from the other side. All of it is fetched first, so that the page here is never empty, not even if the connection
   * ends half way: what's typed on an empty page that is still waiting for its text can't be saved.
   */
  private async begin(rel: string, id: string): Promise<Doc> {
    const { p } = this
    const state = p.docs.has(id) && p.idOf(rel) === id && p.docs.get(id)!.waiting ? undefined : await this.api('GET', `/state?doc=${encodeURIComponent(id)}`).then((x) => x.arrayBuffer(), (e) => {
      if (e instanceof HttpError && e.message === 'Not found.') return undefined // Photon 0.2 and older can't do this
      throw e
    })
    if (!this.sent.has(id) && (await exists(path.join(p.dir, rel)))) throw LATER // something was made here under that name just now
    const mine = p.idOf(rel)
    if (mine && mine !== id) { await p.docs.get(mine)?.flush(); await p.release(mine) }
    if (state) { await p.docs.get(id)?.flush(); await p.seed(id, new Uint8Array(state)) }
    p.setDocId(rel, id); this.waiting.add(id)
    const doc = await p.openId(id, rel)
    if (state && doc.path === rel) { this.waiting.delete(id); await doc.adopt(this.sent.get(id)); this.sent.delete(id); this.up.delete(rel) }
    return doc
  }
  private refused = new Set<string>()
  private async push(rel: string, was = '') {
    const f = this.p.tree.find((t) => t.path === rel)
    await this.p.docs.get(this.p.idOf(rel) ?? '')?.flush()
    const body = await fsp.readFile(path.join(this.p.dir, rel))
    if (f?.text) this.up.set(rel, flat(body.toString('utf8')))
    await this.api('PUT', `/upload?path=${encodeURIComponent(rel)}&was=${was}`, undefined, body).catch((e) => {
      if (e.status !== 409 || this.refused.has(rel)) throw e
      this.refused.add(rel); throw LATER // somebody put one there just now, so look again, but only once
    })
    this.refused.delete(rel)
    if (f?.text) {
      // The copy on the other side becomes the shared original, so ours must start from it.
      const m = (await (await this.api('GET', '/manifest')).json() as ManifestFile[]).find((x) => x.path === rel)
      if (m?.docId) {
        // Whatever was typed while the file was on its way is written down first, and joins the shared one.
        this.sent.set(m.docId, body.toString('utf8'))
        const doc = await this.begin(rel, m.docId)
        this.known[rel] = `text:${m.docId}`
        if (await this.link(doc)) { this.waiting.delete(m.docId); if (doc.waiting) await doc.adopt(this.sent.get(m.docId)); this.sent.delete(m.docId); this.up.delete(rel) }
        return
      }
    }
    this.known[rel] = sha(body)
  }
  /**
   * Somebody renames a file here. The other side is told first, so that it stays one document. Without a connection, or if that fails,
   * only the name here changes, and follow() passes it on later.
   */
  async rename(from: string, to: string) {
    this.hurry++; this.long.abort(); this.idle.forEach((f) => f())
    try {
      await this.q(async () => {
        await this.p.mayRename(from, to)
        let told = false
        if (!this.stopped && this.events?.readyState === WebSocket.OPEN && !/paused|denied/.test(this.state) && !staysHere(to) && Object.keys(this.known).some(under(from))) {
          try { await this.api('POST', '/rename', { from, to }); told = true } catch (e) { if (e instanceof HttpError && e.status < 500 && e.status !== 404) throw e }
        }
        await this.p.rename(from, to)
        if (told) { this.move(from, to); writeJson(this.file, this.known) }
      })
    } finally { if (!--this.hurry) this.long = new AbortController(); this.soon() }
  }
  stop() {
    this.part()
    this.stopped = true
    this.soon.cancel(); clearTimeout(this.again)
    this.cut.abort(); this.idle.forEach((f) => f())
    this.events?.close()
    for (const id of [...this.links.keys()]) this.unlink(id)
  }
}
