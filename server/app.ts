import { safe } from '../shared/college.ts'
import { files, findTemplate, plain } from '../shared/ib.ts'
import { checkDoc } from '../shared/check.ts'
import { fill, findMore } from '../shared/templates.ts'
import { isLive } from '../shared/livedata.ts'
import { lookup } from './lookup.ts'
import { zotero } from './zotero.ts'
import { jpeg, Reader } from './reader.ts'
import { Setup } from './setup.ts'
import { fromDocx, googleDoc, type Imported } from './docx.ts'
import { readPdf } from './pdf.ts'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import { WebsocketProvider } from 'y-websocket'
import * as Y from 'yjs'
import * as awarenessProtocol from 'y-protocols/awareness'
import * as syncProtocol from 'y-protocols/sync'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import { Builder, type BuildInfo } from './compile.ts'
import { findTool, projectsDir, toolEnv, type Config } from './config.ts'
import { buildIndex, findRoot, packageCommands, type DocIndex, includes } from './intel.ts'
import { refsTo } from './refs.ts'
import { Mirror, type MirrorState } from './mirror.ts'
import { Overleaf } from './overleaf.ts'
import { isRc, Project, type Doc } from './project.ts'
import { interpreters, PythonRunner } from './python.ts'
import { Recorder, recordRoutes } from './record.ts'
import { Updates } from './update.ts'
import { Store, type Principal, type ProjectMeta, type Remote, type Role } from './store.ts'
import { forward, inverse } from './synctex.ts'
import { cleanRel, debounce, exists, fullName, HttpError, lanAddress, newId, pathKey, queue, readJson, realDir, replace, run, safeName, sha, windowsName, within, writeJson } from './util.ts'
import { zip } from './zip.ts'

interface Client { ws: WebSocket; who: Principal; role: Role; root?: string }

const STARTER = String.raw`\documentclass[a4paper, 11pt]{article}
\usepackage[T1]{fontenc}
\usepackage{amsmath, amssymb}
\usepackage{graphicx}
\usepackage[hidelinks]{hyperref}

\title{Untitled}
\author{}
\date{\today}

\begin{document}
\maketitle

\section{Introduction}
Start writing here. The page on the right follows as you type.

\begin{equation}
  E = mc^2
  \label{eq:energy}
\end{equation}

\end{document}
`

/** Where the phone app lives. Share links opened on a phone offer it. */
const PHONE = process.env.PHOTON_PHONE ?? 'https://adishparakh.github.io/photon-phone/'

/**
 * May Photon save its page over this PDF? One made by something else, such as Word, is somebody's work and stays. LaTeX leaves its name in the ones it makes.
 * Programs that save highlights and notes into it mostly add them at the end, after a second startxref, and those are somebody's work too.
 */
const oursToReplace = (had: string) => !had || (had.startsWith('%PDF') && !had.includes('%%EOF')) || (/pdfTeX|xdvipdfmx|XeTeX|LuaH?B?TeX|dvips|dvipdfm/i.test(had) && (had.match(/[\r\n]startxref/g)?.length ?? 0) < 2)

/** Everything running for one open project. */
class Live {
  builders = new Map<string, Builder>()
  clients = new Set<Client>()
  python: PythonRunner
  overleaf: Overleaf
  record: Recorder
  mirror?: Mirror
  mirrorState?: { state: MirrorState; note?: string }
  private overleafTimer?: NodeJS.Timeout
  overleafState: { busy: boolean; error?: string; conflicts?: string[] } = { busy: false }
  private indexCache = new Map<string, Promise<DocIndex>>()

  constructor(public project: Project, private app: App) {
    this.python = new PythonRunner(project, (e) => this.send(e, (c) => c.role === 'owner' || c.who.kind === 'local'))
    this.overleaf = new Overleaf(project)
    this.record = new Recorder(project)
    const touched = debounce(() => { this.indexCache.clear(); this.send({ type: 'index' }) }, 250, 1200)
    project.on('edit', touched)
    project.on('saved', (rel: string) => { this.build(rel); void project.snapshot(rel).catch(() => {}) })
    project.on('external', (names: string[]) => { names.forEach((n) => this.build(n)); touched(); this.send({ type: 'files', names }) })
    project.on('tree', () => this.send({ type: 'tree' }))
    project.on('renamed', (from: string, to: string) => this.send({ type: 'renamed', from, to }))
    project.on('closed', (d: Doc) => this.app.closeDoc(d))
    project.on('opened', (d: Doc) => d.y.on('update', (_u, origin) => { if (origin instanceof WebsocketProvider) project.markGuestEdit(d.path) }))
    if (project.meta.remote) this.startMirror()
    this.overleafAuto()
  }
  startMirror() {
    this.mirror?.stop()
    const r = this.project.meta.remote!, a = r.account ? this.app.store.data.account : undefined
    if (r.account && a?.url !== r.url) { this.mirrorState = { state: 'denied', note: 'Sign in to your Photon account to keep this in step.' }; return }
    this.mirror = new Mirror(this.project, a ? { ...r, token: a.token } : r, (state, note) => { this.mirrorState = { state, note }; this.send({ type: 'mirror', state, note }) }, () => this.send({ type: 'people', people: this.people() }))
    this.mirror.start()
  }
  overleafAuto() {
    clearInterval(this.overleafTimer)
    if (this.project.meta.overleaf?.auto) this.overleafTimer = setInterval(() => {
      if (this.clients.size && !this.overleafState.conflicts) void this.syncOverleaf().catch(() => {})
    }, 60_000)
  }
  async syncOverleaf(prefer?: 'mine' | 'theirs') {
    this.overleafState = { busy: true }
    this.send({ type: 'overleaf', ...this.overleafState })
    try {
      const r = await this.overleaf.sync(prefer)
      this.overleafState = { busy: false, conflicts: r.conflicts.length ? r.conflicts : undefined }
      this.app.store.save()
      return r
    } catch (e) {
      this.overleafState = { busy: false, error: (e as Error).message }
      throw e
    } finally { this.send({ type: 'overleaf', ...this.overleafState, lastSync: this.project.meta.overleaf?.lastSync }) }
  }
  private build(rel: string) { for (const b of this.builders.values()) if (this.watched(b.root) && b.affects(rel)) b.trigger(rel) }
  private watched(root: string) { return [...this.clients].some((c) => c.root === root) }

  builder(root: string): Builder {
    root = cleanRel(root)
    let b = this.builders.get(root)
    if (!b) {
      if (!/\.tex$/i.test(root) || !this.project.tree.some((f) => f.path === root)) throw new HttpError(404, 'That document isn’t in this project.')
      b = new Builder(this.project, root, this.app.config.cacheDir, () => this.app.safety(this.project),
        (info) => { this.send({ type: 'build', info, pub: b!.publishedId }); this.indexCache.delete(root); if (info.hasPdf && !info.held) { this.covered = b; this.cover() } if (info.ok && !info.held) this.copyPdf(b!) },
        (id) => this.send({ type: 'building', root, id }))
      this.builders.set(root, b)
      if (this.builders.size > 6) for (const [r, old] of this.builders) if (r !== root && !this.watched(r)) { old.stop(); this.builders.delete(r); this.pdfs.get(old)?.later.cancel(); void this.lastPdf(old).then(() => this.pdfs.delete(old)); break }
    }
    return b
  }
  private covered?: Builder
  /** Keep the latest pages for the pictures on the start screen, which are drawn without opening the project. */
  private cover = debounce(() => void (async () => {
    const pdf = this.covered?.pdfPath(), id = this.project.meta.id, to = this.app.coverPath(id)
    if (!pdf || !this.app.store.data.projects[id]) return
    await fsp.mkdir(path.dirname(to), { recursive: true })
    await fsp.copyFile(pdf, to + '.new', fs.constants.COPYFILE_FICLONE); await replace(to + '.new', to)
  })().catch(() => {}), 1200, 10_000)
  private pdfs = new Map<Builder, { id: number; saved: number; mark: string; rough: boolean; later: ReturnType<typeof debounce>; turn: ReturnType<typeof queue> }>()
  /** Leave an up-to-date PDF beside the .tex, as VS Code does, once typing pauses on a page without errors. */
  private copyPdf(b: Builder) {
    if (this.app.config.mode !== 'desktop') return
    let p = this.pdfs.get(b)
    if (!p) this.pdfs.set(b, p = { id: 0, saved: 0, mark: '', rough: true, later: debounce(() => { if (!b.settling) void this.writePdf(b) }, 2500, 15_000), turn: queue() }) // a full build on its way will ask again
    if (b.publishedId === p.saved) return
    p.id = b.publishedId; p.rough = b.rough; p.later()
  }
  /** On the way out, a page whose full build never came is still better than an old one. */
  private async lastPdf(b: Builder) { const p = this.pdfs.get(b); if (p && p.id !== p.saved && !p.rough) await this.writePdf(b) }
  private writePdf(b: Builder) { const p = this.pdfs.get(b)!; return p.turn(() => this.putPdf(b, p)).catch((e) => console.error(e)) }
  private async putPdf(b: Builder, p: NonNullable<ReturnType<typeof this.pdfs.get>>) {
    const pdf = b.pdfPath(p.id), to = path.join(this.project.dir, b.root.replace(/\.tex$/i, '.pdf')), mark = () => fsp.stat(to).then((s) => `${s.size} ${s.mtimeMs}`, () => '')
    if (!pdf || p.id === p.saved || this.app.store.data.settings.savePdf === false || !(await exists(path.join(this.project.dir, b.root)))) return // it may have been renamed since
    const now = await mark(), id = p.id
    if (now && now !== p.mark && !oursToReplace(await fsp.readFile(to, 'latin1').catch(() => '-'))) return
    // Put in place whole, so that a crash or a full disk never leaves half a page behind.
    const real = await fsp.realpath(to).catch(() => to), tmp = path.join(path.dirname(real), `.${path.basename(real)}.new`)
    try { await fsp.copyFile(pdf, tmp); await replace(tmp, real); p.saved = id; p.mark = await mark() } catch { await fsp.rm(tmp, { force: true }).catch(() => {}) }
  }
  index(root: string): Promise<DocIndex> {
    let p = this.indexCache.get(root)
    if (!p) {
      p = buildIndex(this.project, root, this.builders.get(root)?.auxText ?? '', this.builders.get(root)?.used())
      p.catch(() => this.indexCache.delete(root))
      this.indexCache.set(root, p)
    }
    return p
  }
  send(e: Record<string, unknown>, only?: (c: Client) => boolean) {
    const s = JSON.stringify(e)
    for (const c of this.clients) if (c.ws.readyState === 1 && (!only || only(c))) c.ws.send(s)
  }
  people() {
    const m = new Map<string, { id: string; name: string; role: Role }>()
    for (const c of this.clients) m.set(c.who.id, { id: c.who.id, name: c.who.name, role: c.role })
    // On a shared copy, everybody else is on the server rather than here.
    const me = this.app.store.data.account?.id
    if (this.project.meta.remote) for (const x of this.mirror?.people ?? []) if (x.id !== me) m.set(x.id, x as { id: string; name: string; role: Role })
    return [...m.values()]
  }
  async stop() {
    clearInterval(this.overleafTimer)
    this.mirror?.stop()
    this.python.stop()
    for (const [b, p] of this.pdfs) { p.later.cancel(); await this.lastPdf(b) }
    this.builders.forEach((b) => b.stop())
    await this.project.stop()
    await this.record.stop() // after the project, so that nothing typed in between is missed
  }
}

type Handler = (c: Ctx) => unknown
interface Ctx {
  req: http.IncomingMessage; res: http.ServerResponse; url: URL; who?: Principal; params: string[]
  json: () => Promise<Record<string, unknown>>; body: (limit?: number) => Promise<Buffer>; origin: string
}

export class App {
  store: Store
  live = new Map<string, Promise<Live>>()
  private routes: { method: string; re: RegExp; fn: Handler }[] = []
  private wss = new WebSocketServer({ noServer: true, maxPayload: 16e6 })
  private lan?: http.Server
  private docConns = new Map<Doc, Map<WebSocket, Set<number>>>()
  private tries = new Map<string, { n: number; at: number }>()
  private tools!: Setup
  private imports = new Map<string, { who: string; at: number; doc: Imported }>()
  localToken = ''
  updates: Updates
  reader: Reader
  server: http.Server

  constructor(public config: Config) {
    this.tools = new Setup(path.join(config.cacheDir, 'setup'))
    this.reader = new Reader(path.join(config.dataDir, 'handwriting'), path.join(config.webDir, '../desktop'))
    fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o711 })
    fs.mkdirSync(config.cacheDir, { recursive: true })
    this.store = new Store(config.dataDir)
    this.updates = new Updates(config.mode === 'desktop' ? config.version : undefined, this.store, (u) => void this.tellAll({ type: 'update', update: u }), undefined, config.place)
    if (config.mode === 'desktop') {
      for (const [k, s] of Object.entries(this.store.data.sessions)) if (s.local) delete this.store.data.sessions[k]
      this.localToken = this.store.createSession({ local: true })
    }
    this.server = http.createServer((q, s) => void this.handle(q, s))
    this.server.on('upgrade', (q, sock, head) => void this.upgrade(q, sock as never, head))
    this.setup()
  }

  safety(p: Project) {
    const hosted = this.config.mode === 'hosted'
    const shared = hosted || !!p.meta.remote || !!p.meta.foreign || this.store.data.invites.some((i) => i.projectId === p.meta.id)
    let uid: number | undefined
    if (hosted && process.platform === 'linux' && process.getuid?.() === 0) uid = 20000 + (parseInt(sha(p.meta.id).slice(0, 7), 16) % 1_000_000)
    return { sandbox: shared, trustRc: !hosted && !p.meta.remote && !p.meta.foreign, uid, trusted: !hosted && p.meta.trusted }
  }

  async open(id: string): Promise<Live> {
    let l = this.live.get(id)
    if (!l) {
      const meta = this.store.data.projects[id]
      if (!meta) throw new HttpError(404, 'That project isn’t here.')
      l = (async () => {
        if (!(await exists(meta.dir))) throw new HttpError(404, `The folder ${meta.dir} is missing. It may have been moved or renamed.`)
        const p = new Project(meta, this.config)
        const { uid } = this.safety(p)
        if (uid) { await fsp.chown(p.dir, 0, uid); await fsp.chmod(p.dir, 0o750) } // only this project's TeX user may look inside
        await p.start()
        return new Live(p, this)
      })()
      this.live.set(id, l)
      l.catch(() => this.live.delete(id))
    }
    return l
  }
  addProject(dir: string, name: string, extra: Partial<ProjectMeta> = {}): ProjectMeta {
    const real = realDir(dir)
    const have = Object.values(this.store.data.projects).find((p) => pathKey(p.dir) === pathKey(real))
    if (have) { have.openedAt = Date.now(); this.store.save(); return have }
    const meta: ProjectMeta = { id: newId(), name, dir: real, members: {}, openedAt: Date.now(), ...extra }
    this.store.data.projects[meta.id] = meta
    this.store.save()
    return meta
  }

  // ---------- requests ----------
  private on(method: string, route: string, fn: Handler) {
    // The first would silently take the place of the second, and do something else altogether.
    if (this.routes.some((r) => r.method === method && r.re.source === new RegExp(`^${route.replace(/:\w+/g, '([\\w-]+)')}$`).source)) throw new Error(`Two things answer to ${method} ${route}`)
    this.routes.push({ method, re: new RegExp(`^${route.replace(/:\w+/g, '([\\w-]+)')}$`), fn })
  }
  /** The phone app and other people's Photons live at other addresses. They sign in with a token and never with a cookie. */
  private fromApp(req: http.IncomingMessage) { return this.config.mode === 'hosted' && !!req.headers['x-photon-app'] }
  private cookieName(req: http.IncomingMessage) { return `photon_${(req.headers.host ?? '').split(':')[1] ?? '0'}` }
  private who(req: http.IncomingMessage): Principal | undefined {
    const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1]
    const cookie = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(this.cookieName(req) + '='))?.split('=')[1]
    // A browser can't add a header to a live connection, so there the token comes in place of a protocol name.
    const line = this.config.mode === 'hosted' ? /^photon\.([\w-]+)$/.exec(req.headers['sec-websocket-protocol'] ?? '')?.[1] : undefined
    const p = this.store.principal(line ?? bearer ?? (this.fromApp(req) ? undefined : cookie))
    if (p?.kind === 'local' && !/^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress ?? '')) return
    return p
  }
  private setCookie(c: Ctx, token: string) {
    const secure = c.origin.startsWith('https:') ? '; Secure' : ''
    c.res.setHeader('Set-Cookie', `${this.cookieName(c.req)}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${token ? 7776000 : 0}${secure}`)
  }
  /** Finish signing in: a token for an app, a cookie for a browser. */
  private signedIn(c: Ctx, u: { id: string; name: string }) {
    const token = this.store.createSession({ userId: u.id })
    if (this.fromApp(c.req)) return { token, id: u.id, name: u.name }
    this.setCookie(c, token)
  }
  private async tellAll(e: Record<string, unknown>) { for (const l of this.live.values()) (await l.catch(() => undefined))?.send(e) }
  private limit(req: http.IncomingMessage) {
    const ip = (this.config.trustProxy && String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim()) || req.socket.remoteAddress || ''
    const t = this.tries.get(ip)
    if (!t || Date.now() - t.at > 60_000) { this.tries.set(ip, { n: 1, at: Date.now() }); if (this.tries.size > 5000) this.tries.clear(); return }
    if (++t.n > 12) throw new HttpError(429, 'Too many tries. Wait a minute and try again.')
  }
  private sameOrigin(req: http.IncomingMessage) {
    const o = req.headers.origin
    if (!o) return true
    try { return new URL(o).host === req.headers.host } catch { return false }
  }

  async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const proto = (this.config.trustProxy && req.headers['x-forwarded-proto']) || 'http'
    const origin = this.config.publicUrl ?? `${proto}://${req.headers.host}`
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    try {
      const url = new URL(req.url ?? '/', 'http://x')
      const body = async (limit = 2e6) => {
        const parts: Buffer[] = []
        let n = 0
        for await (const c of req) { n += (c as Buffer).length; if (n > limit) throw new HttpError(413, 'That file is too large.'); parts.push(c as Buffer) }
        return Buffer.concat(parts)
      }
      const json = async () => {
        if (!/^application\/json/.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Expected JSON.')
        try { const v = JSON.parse((await body()).toString() || '{}'); if (v && typeof v === 'object') return v } catch (e) { if (e instanceof HttpError) throw e }
        throw new HttpError(400, 'That request could not be read.')
      }
      // Any page may ask, because without a token there's nothing to be had. Cookies are never sent along with these.
      if (this.config.mode === 'hosted' && url.pathname.startsWith('/api/')) {
        res.setHeader('Access-Control-Allow-Origin', '*')
        if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, PUT', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Photon-App', 'Access-Control-Max-Age': '86400' }); return void res.end() }
      }
      const ctx: Ctx = { req, res, url, who: this.who(req), params: [], json, body, origin }
      if (!url.pathname.startsWith('/api/')) return await this.statics(ctx)
      if (req.method !== 'GET' && !this.fromApp(req) && !this.sameOrigin(req)) throw new HttpError(403, 'Blocked: that request came from another site.')
      const at = decodeURIComponent(url.pathname)
      for (const r of this.routes) {
        const m = r.method === req.method && r.re.exec(at)
        if (!m) continue
        ctx.params = m.slice(1)
        const out = await r.fn(ctx)
        if (!res.headersSent && !res.writableEnded) {
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify(out ?? { ok: true }))
        }
        return
      }
      throw new HttpError(404, 'Not found.')
    } catch (e) {
      const err = e instanceof HttpError ? e : undefined
      if (!err) console.error(req.method, req.url?.split('?')[0], e)
      if (res.headersSent) return void res.end()
      res.statusCode = err?.status ?? 500
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ error: err?.message ?? 'Something went wrong inside Photon.', ...err?.extra }))
    }
  }

  private async statics(c: Ctx) {
    const t = c.url.searchParams.get('t')
    if (t && this.store.principal(t)?.kind === 'local') {
      this.setCookie(c, t)
      c.res.statusCode = 302
      c.res.setHeader('Location', c.url.searchParams.get('p') ? `/#/p/${encodeURIComponent(c.url.searchParams.get('p')!)}` : '/')
      return void c.res.end()
    }
    const rel = path.posix.normalize(decodeURIComponent(c.url.pathname)).replace(/^\/+/, '')
    let file = path.join(this.config.webDir, rel)
    if (!file.startsWith(this.config.webDir) || !rel || !(await fsp.stat(file).then((s) => s.isFile(), () => false))) {
      if (path.extname(rel)) throw new HttpError(404, 'Not found.')
      file = path.join(this.config.webDir, 'index.html')
    }
    const type: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.wasm': 'application/wasm', '.json': 'application/json' }
    c.res.setHeader('Content-Type', type[path.extname(file)] ?? 'application/octet-stream')
    c.res.setHeader('Cache-Control', rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
    c.res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
    c.res.end(await fsp.readFile(file))
  }

  /** Look up a project and check what this person may do in it. */
  coverPath(id: string) { return path.join(this.config.dataDir, 'covers', `${id}.pdf`) }
  /** The PDF to picture on the start screen: the last one built here, or one already beside its .tex in a folder on this computer. */
  private async findCover(p: ProjectMeta, local: boolean) {
    const at = async (f: string) => { const st = await fsp.stat(f).catch(() => undefined); return st?.isFile() && st.size && st.size < 80e6 ? { file: f, at: Math.floor(st.mtimeMs) } : undefined }
    const own = await at(this.coverPath(p.id))
    if (own || !local) return own
    const names = new Set(await fsp.readdir(p.dir).catch(() => [])), pdfs = [...names].filter((f) => /\.pdf$/i.test(f) && names.has(f.replace(/\.pdf$/i, '.tex'))).sort((a, b) => +(b === 'main.pdf') - +(a === 'main.pdf') || a.localeCompare(b))
    return pdfs.length ? at(path.join(p.dir, pdfs[0])) : undefined
  }
  private async access(c: Ctx, need: Role = 'view'): Promise<{ live: Live; role: Role }> {
    if (!c.who) throw new HttpError(401, 'Sign in first.')
    const meta = this.store.data.projects[c.params[0]]
    const role = meta && this.store.role(c.who, meta)
    if (!role) throw new HttpError(404, 'That project isn’t here, or you don’t have access to it.')
    const rank = { view: 0, edit: 1, owner: 2 }
    if (rank[role] < rank[need]) throw new HttpError(403, need === 'owner' ? 'Only the owner can do that.' : 'You can view this project but not change it.')
    return { live: await this.open(meta.id), role }
  }
  private local(c: Ctx) { if (c.who?.kind !== 'local') throw new HttpError(403, 'That only works in the app on your own computer.') }
  /** latexmkrc files are programs that run during a build, so only the owner may touch them. */
  private guardRc(c: Ctx, role: Role, ...rels: unknown[]) {
    if (role === 'owner' || (c.who?.kind === 'local')) return
    for (const r of rels) if (cleanRel(r).split('/').some((s) => s.startsWith('.')) || isRc(cleanRel(r))) throw new HttpError(403, 'Only the owner can change build settings files.')
  }

  private setup() {
    const A = this.on.bind(this)
    const s = this.store

    A('GET', '/api/me', (c) => ({
      mode: this.config.mode,
      who: c.who && { id: c.who.id, name: c.who.name, kind: c.who.kind, admin: c.who.admin },
      phone: this.config.mode === 'hosted' ? PHONE : undefined,
      version: this.config.version, update: c.who?.kind === 'local' && s.data.settings.updates !== false ? this.updates.found : undefined,
      account: c.who?.kind === 'local' && s.data.account ? { url: s.data.account.url, name: s.data.account.name, auto: s.data.account.auto } : undefined,
      news: c.who?.kind === 'local' ? this.updates.news : undefined, canDelete: c.who?.kind === 'local' && !!this.config.trash,
      firstRun: this.config.mode === 'hosted' && !s.data.users.length,
      settings: c.who?.kind === 'local' ? s.data.settings : undefined,
      home: c.who?.kind === 'local' ? os.homedir() : undefined, os: c.who?.kind === 'local' ? process.platform : undefined,
      tex: !!findTool('pdflatex'),
      reader: c.who?.kind === 'local' && this.reader.can, canInstall: c.who?.kind === 'local' && this.tools.canInstall, ownTex: c.who?.kind === 'local' && this.tools.ours,
    }))
    // ----- installing tools: only ever for the person at this computer, and only when they press the button -----
    A('GET', '/api/setup', (c) => { this.local(c); return { ...this.tools.now, tex: !!findTool('pdflatex'), git: !!findTool('git'), python: !!findTool('python3') } })
    A('POST', '/api/setup', async (c) => {
      this.local(c)
      const b = await c.json()
      if (b.cancel) return this.tools.cancel()
      if (b.what === 'tex') return this.tools.installTex()
      if (b.what === 'package') return this.tools.addPackage(String(b.name))
      if (b.what === 'python') return this.tools.addModule(String(b.name), () => {})
      if (b.what === 'apple') return this.tools.apple()
      throw new HttpError(400, 'Photon can’t install that.')
    })
    A('GET', '/api/reader', (c) => { this.local(c); return this.reader.state() })
    A('POST', '/api/reader', async (c) => { this.local(c); const { what } = await c.json(); if (what === 'get') this.reader.fetch(); else if (what === 'stop') this.reader.stop(); else if (what === 'remove') await this.reader.remove(); return this.reader.state() })
    // The writing alone, as its width and height (two bytes each) and then a byte for each pixel.
    A('POST', '/api/reader/read', async (c) => {
      this.local(c)
      const b = await c.body(20e6), w = b.length > 4 ? b.readUInt16LE(0) : 0, h = b.length > 4 ? b.readUInt16LE(2) : 0
      if (!w || !h || b.length !== 4 + w * h || Math.max(w, h) > 200 * Math.min(w, h)) throw new HttpError(400, 'Photon couldn’t read that photo.')
      return this.reader.read({ w, h, d: new Uint8ClampedArray(b.subarray(4)) })
    })
    A('POST', '/api/jpeg', async (c) => { this.local(c); const j = await jpeg(await c.body(60e6)); c.res.setHeader('Content-Type', 'image/jpeg'); c.res.end(j) })
    A('PUT', '/api/settings', async (c) => { this.local(c); Object.assign(s.data.settings, await c.json()); s.save() })
    A('POST', '/api/signup', async (c) => {
      if (this.config.mode !== 'hosted') throw new HttpError(404, 'Not found.')
      this.limit(c.req)
      const b = await c.json()
      return this.signedIn(c, s.signup(b.name as string, b.password as string, b.code as string))
    })
    A('POST', '/api/login', async (c) => { this.limit(c.req); const b = await c.json(); return this.signedIn(c, s.login(b.name as string, b.password as string)) })
    A('POST', '/api/logout', (c) => { const b = /^Bearer (\S+)$/.exec(c.req.headers.authorization ?? '')?.[1]; if (b) return s.endSession(b); const t = (c.req.headers.cookie ?? '').split(/;\s*/).find((x) => x.startsWith(this.cookieName(c.req) + '='))?.split('=')[1]; if (t) s.endSession(t); this.setCookie(c, '') })
    A('POST', '/api/codes', (c) => { if (!c.who?.admin || this.config.mode !== 'hosted') throw new HttpError(403, 'Only the server owner can invite people.'); return { code: s.newCode() } })

    // ----- projects -----
    A('GET', '/api/projects', async (c) => {
      if (!c.who) throw new HttpError(401, 'Sign in first.')
      return Promise.all(Object.values(s.data.projects).filter((p) => s.role(c.who!, p)).sort((a, b) => b.openedAt - a.openedAt)
        .map(async (p) => ({ id: p.id, name: p.name, role: s.role(c.who!, p), openedAt: p.openedAt, dir: c.who!.kind === 'local' ? p.dir : undefined, remote: p.remote?.url, synced: p.remote?.account, overleaf: !!p.overleaf, missing: !fs.existsSync(p.dir), cover: (await this.findCover(p, c.who!.kind === 'local'))?.at })))
    })
    A('GET', '/api/p/:id/cover', async (c) => {
      const p = s.data.projects[c.params[0]]
      const f = c.who && p && s.role(c.who, p) ? await this.findCover(p, c.who.kind === 'local') : undefined
      if (!f) throw new HttpError(404, 'There’s no picture of this document yet.')
      c.res.setHeader('Content-Type', 'application/pdf'); c.res.end(await fsp.readFile(f.file))
    })
    const keep = (who: string, doc: Imported) => {
      for (const [k, v] of this.imports) if (v.who === who || Date.now() - v.at > 1800e3) this.imports.delete(k)
      const id = newId()
      this.imports.set(id, { who, at: Date.now(), doc })
      return { id, title: doc.title.replace(/\\text(?:asciicircum|(asciitilde))\{\}/g, (_m, t) => (t ? '~' : '^')).replace(/\\([&%$#_{}])/g, '$1').replace(/\\[a-zA-Z]+\s*|[{}$]/g, '').slice(0, 200), count: doc.count, notes: doc.notes }
    }
    // A Word file, or a link to a Google Doc, turned into LaTeX and kept for a while until a project is made from it.
    A('POST', '/api/import', async (c) => {
      if (!c.who || c.who.kind === 'guest') throw new HttpError(403, 'Sign in to bring in a document.')
      const link = c.url.searchParams.has('link')
      const doc = await fromDocx(link ? await googleDoc(String((await c.json()).link ?? '')) : await c.body(100e6)).catch((e) => { throw e instanceof HttpError ? e : new HttpError(400, 'That document couldn’t be read. In Google Docs, use File, Download, Microsoft Word (.docx), and try that file.') })
      return keep(c.who.id, doc)
    })
    // The same for a PDF. The app reads it, and sends the text and where it sits on the page.
    A('POST', '/api/import/pdf', async (c) => {
      if (!c.who || c.who.kind === 'guest') throw new HttpError(403, 'Sign in to bring in a document.')
      return keep(c.who.id, readPdf(await c.body(150e6)))
    })
    A('POST', '/api/projects', async (c) => {
      const b = await c.json()
      if (c.who?.kind === 'local' && b.dir) { // open a folder that's already there
        const dir = path.resolve(String(b.dir).replace(/^~(?=[\\/]|$)/, () => os.homedir()))
        const st = await fsp.stat(dir).catch(() => undefined)
        if (!st?.isDirectory()) throw new HttpError(404, 'There’s no folder at that path.')
        if ([os.homedir(), path.dirname(os.homedir()), path.parse(dir).root, '/Users'].some((d) => pathKey(d) === pathKey(dir))) throw new HttpError(400, 'Pick the folder that holds your document, not your whole home folder.')
        return this.addProject(dir, path.basename(dir))
      }
      if (!c.who || c.who.kind === 'guest') throw new HttpError(403, 'Sign in to create a project.')
      const name = String(b.name ?? '').trim()
      if (!name || name.length > 80 || /[/\\:\0]/.test(name) || name.startsWith('.')) throw new HttpError(400, !name ? 'Give it a name.' : name.length > 80 ? 'That name is too long. Keep it under 80 letters.' : name.startsWith('.') ? 'A name can’t start with a dot.' : 'Pick a name without slashes or colons.')
      const bad = process.platform === 'win32' && c.who.kind === 'local' ? windowsName(name) : undefined
      if (bad) throw new HttpError(400, bad)
      const dir = c.who.kind === 'local' ? path.join(projectsDir(), name) : path.join(this.config.dataDir, 'files', newId())
      if (await exists(dir)) throw new HttpError(409, 'There’s already a project with that name.')
      const from = b.import ? this.imports.get(String(b.import)) : undefined
      if (b.import && (!from || from.who !== c.who.id)) throw new HttpError(410, 'That import has expired. Bring the document in again.')
      const t = b.template ? findTemplate(String(b.template)) : undefined, more = b.template ? findMore(String(b.template)) : undefined
      if (more && from && !more.takes) throw new HttpError(400, 'That template can’t take an imported document. Pick another, or Plain.')
      if (b.template && !t && !more) throw new HttpError(400, 'That template doesn’t exist.')
      await fsp.mkdir(dir, { recursive: true })
      if (t || from || more) {
        const opt = more?.options?.[1].find(([o]) => o === b.option)?.[0]
        const made: Record<string, string | Buffer> = { ...(more ? (from ? fill(more, name, opt, from.doc) : more.make(name, opt)) : t ? files(t, name, from?.doc) : plain(name, from!.doc)), ...from?.doc.files }
        for (const [f, data] of Object.entries(made)) { await fsp.mkdir(path.dirname(path.join(dir, f)), { recursive: true }); await fsp.writeFile(path.join(dir, f), data) }
        if (b.import) this.imports.delete(String(b.import))
      }
      else if (b.empty !== true) await fsp.writeFile(path.join(dir, 'main.tex'), STARTER.replace('{Untitled}', () => `{${safe(name)}}`))
      const made = this.addProject(dir, name, c.who.kind === 'local' ? {} : { ownerId: c.who.id })
      // Without a connection it simply stays here, and can be put in the account later.
      if (c.who.kind === 'local' && s.data.account?.auto) await this.toCloud(made).catch(() => {})
      return made
    })
    // What a folder holds, so that nobody deletes more than they meant to.
    const mine = (c: Ctx) => { this.local(c); const p = s.data.projects[c.params[0]]; if (!p) throw new HttpError(404, 'That project isn’t here.'); if (!fs.existsSync(p.dir)) throw new HttpError(404, `The folder ${p.dir} is missing. It may have been moved or renamed.`); return p }
    const inside = (p: ProjectMeta) => Object.values(s.data.projects).filter((x) => x !== p && within(p.dir, x.dir) !== undefined)
    const holds = async (dir: string) => {
      let files = 0, bytes = 0; const todo = [dir]
      for (let d; files < 20_000 && (d = todo.pop()); ) for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) { const f = path.join(d, e.name); if (e.isDirectory()) todo.push(f); else if (!/^(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(e.name)) { files++; bytes += await fsp.lstat(f).then((x) => x.size, () => 0) } }
      return { files, bytes }
    }
    A('GET', '/api/p/:id/about', async (c) => {
      const p = mine(c), top = (await fsp.readdir(p.dir)).filter((f) => !f.startsWith('.')).sort()
      return { dir: p.dir, ...(await holds(p.dir)), top: top.slice(0, 8), more: Math.max(0, top.length - 8), others: inside(p).map((x) => x.name) }
    })
    A('POST', '/api/p/:id/duplicate', async (c) => {
      const p = mine(c), { files, bytes } = await holds(p.dir)
      if (files > 5000 || bytes > 2e9) throw new HttpError(413, 'That folder is very big, so Photon won’t copy it. Copy it yourself, then press Open a folder.')
      const l = await this.live.get(p.id)?.catch(() => undefined); await l?.project.flush()
      const up = path.dirname(p.dir), home = await fsp.access(up, fs.constants.W_OK).then(() => up, () => projectsDir()), base = path.basename(p.dir).replace(/ copy( \d+)?$/, '')
      await fsp.mkdir(home, { recursive: true })
      let dir = '', end = ''
      for (let n = 1; ; n++) { end = n > 1 ? ` copy ${n}` : ' copy'; dir = path.join(home, base + end); try { await fsp.mkdir(dir); break } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n > 500) throw e } }
      try { await fsp.cp(p.dir, dir, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, mode: fs.constants.COPYFILE_FICLONE }) } catch (e) { await fsp.rm(dir, { recursive: true, force: true }); throw e }
      // The copy stands by itself, linked to nobody. But whatever others wrote in it is still theirs.
      const others = !!p.remote || !!p.foreign || s.data.invites.some((i) => i.projectId === p.id)
      const made = this.addProject(dir, p.name.replace(/ copy( \d+)?$/, '') + end, { root: p.root, python: p.python, dictionary: p.dictionary && [...p.dictionary], ...(others ? { foreign: true, trusted: p.trusted } : {}) })
      const edits = l ? [...l.project.guestEdits] : readJson<string[]>(path.join(this.config.dataDir, 'projects', p.id, 'guest-edits.json'), [])
      if (edits.length) { await fsp.mkdir(path.join(this.config.dataDir, 'projects', made.id), { recursive: true }); writeJson(path.join(this.config.dataDir, 'projects', made.id, 'guest-edits.json'), edits) }
      if (s.data.account?.auto) await this.toCloud(made).catch(() => {})
      return { id: made.id, name: made.name, dir: made.dir }
    })
    /** Takes it off the list. The files stay where they are. */
    const forget = async (id: string) => {
      const l = await this.live.get(id)?.catch(() => undefined)
      await l?.stop(); this.live.delete(id)
      s.revoke(id); delete s.data.projects[id]; s.save()
      if (/^[\w-]+$/.test(id)) await fsp.rm(this.coverPath(id), { force: true })
    }
    A('POST', '/api/p/:id/trash-document', async (c) => { // the whole folder goes to the Trash, from where it can be put back
      const p = mine(c), home = os.homedir(), others = inside(p)
      if (!this.config.trash) throw new HttpError(501, 'Photon can’t move things to the Trash here. Delete the folder yourself.')
      if (others.length) throw new HttpError(409, `That folder also holds ${others.length > 1 ? `${others.length} other documents` : `“${others[0].name}”`} from your list, so Photon won’t delete it.`)
      if ([home, path.parse(p.dir).root, projectsDir(), ...['Documents', 'Desktop', 'Downloads', 'OneDrive'].map((d) => path.join(home, d)), this.config.dataDir].some((d) => { try { d = realDir(d) } catch { return false } return within(p.dir, d) !== undefined || pathKey(d) === pathKey(p.dir) })) throw new HttpError(409, 'That folder holds more than this document, so Photon won’t delete it.')
      const l = await this.live.get(p.id)?.catch(() => undefined)
      await l?.stop(); this.live.delete(p.id) // first, so that other people’s copies aren’t emptied along with it
      try { await this.config.trash(p.dir) } catch (e) { console.error('trash', e); throw new HttpError(500, 'The folder couldn’t be moved to the Trash, so nothing was deleted.') }
      await forget(p.id)
    })
    A('POST', '/api/p/:id/forget', async (c) => { // takes it off the list. The files stay where they are.
      await this.access(c, c.who?.kind === 'local' ? 'view' : 'owner').catch((e) => { if (e.status !== 404 || c.who?.kind !== 'local') throw e })
      await forget(c.params[0])
    })
    A('GET', '/api/p/:id', async (c) => {
      const { live, role } = await this.access(c)
      const m = live.project.meta, mine = c.who!.kind === 'local' || role === 'owner'
      m.openedAt = Date.now(); s.save()
      return {
        id: m.id, name: m.name, role, tree: live.project.tree, dirs: live.project.dirs, truncated: live.project.truncated, people: live.people(), root: m.root,
        dictionary: [...new Set([...(m.dictionary ?? []), ...(await this.vscodeWords(live.project))])],
        dir: c.who!.kind === 'local' ? m.dir : undefined,
        python: this.config.mode === 'desktop' && c.who!.kind === 'local' ? interpreters(live.project) : undefined,
        remote: m.remote && mine ? { url: m.remote.url, account: m.remote.account, ...live.mirrorState } : undefined,
        overleaf: m.overleaf && mine ? { ...m.overleaf, ...live.overleafState } : undefined,
      }
    })
    A('GET', '/api/p/:id/tree', async (c) => { const { live } = await this.access(c); return { tree: live.project.tree, dirs: live.project.dirs, truncated: live.project.truncated } })
    A('GET', '/api/p/:id/manifest', async (c) => {
      const { project } = (await this.access(c)).live
      if (!(await exists(project.dir))) throw new HttpError(404, 'The folder is missing on the other side. It may be on a drive that isn’t connected.') // an empty list would read as “all deleted”
      await project.flush(); await project.scan()
      return Promise.all(project.tree.filter((f) => !isRc(f.path)).map(async (f) => (await project.isText(f)) ? { path: f.path, docId: project.docId(f.path) }
        : { path: f.path, sha: sha(await fsp.readFile(path.join(project.dir, f.path))) }))
    })
    A('GET', '/api/p/:id/doc', async (c) => { const { live, role } = await this.access(c); const d = await live.project.openPath(c.url.searchParams.get('path')!); return { docId: d.id, path: d.path, readOnly: role === 'view' } })
    /** Everything ever typed in one file, so that an app can go on working on it with no connection. */
    A('GET', '/api/p/:id/state', async (c) => { const { live } = await this.access(c); const d = await live.project.openId(c.url.searchParams.get('doc') ?? ''); c.res.setHeader('Content-Type', 'application/octet-stream'); c.res.end(Y.encodeStateAsUpdate(d.y)) })
    A('POST', '/api/p/:id/create', async (c) => { const { live, role } = await this.access(c, 'edit'); const b = await c.json(); this.guardRc(c, role, b.path); await live.project.create(b.path as string, b.dir === true) })
    A('POST', '/api/p/:id/rename', async (c) => {
      const { live, role } = await this.access(c, 'edit'); const b = await c.json()
      this.guardRc(c, role, b.from, b.to)
      const from = cleanRel(b.from), to = cleanRel(b.to)
      // Only the app where somebody did the renaming says `refs`, so that the same words aren't changed twice.
      const fix = b.refs === true ? await refsTo(live.project, from, to) : undefined
      await (live.mirror ?? live.project).rename(from, to)
      if (c.who!.kind !== 'local') live.project.markGuestEdit(to)
      return { changed: await fix?.() ?? [] }
    })
    A('POST', '/api/p/:id/modernise', async (c) => { const { live } = await this.access(c, 'edit'); return { changed: await live.project.modernise() } })
    A('POST', '/api/p/:id/delete', async (c) => { const { live, role } = await this.access(c, 'edit'); const b = await c.json(); this.guardRc(c, role, b.path); await live.project.remove(b.path as string); if (b.tidy === true) await live.project.tidy(cleanRel(b.path)) })
    A('PUT', '/api/p/:id/upload', async (c) => {
      const { live, role } = await this.access(c, 'edit'); const rel = c.url.searchParams.get('path')!
      this.guardRc(c, role, rel)
      await live.project.upload(rel, await c.body(100e6), c.url.searchParams.get('was') ?? undefined)
      if (c.who!.kind !== 'local') live.project.markGuestEdit(cleanRel(rel))
    })
    A('GET', '/api/p/:id/raw', async (c) => {
      const { live } = await this.access(c)
      const rel = cleanRel(c.url.searchParams.get('path'))
      if (live.project.hidden(rel)) throw new HttpError(404, 'Not found.')
      const data = await fsp.readFile(live.project.abs(rel)).catch(() => { throw new HttpError(404, 'That file no longer exists.') })
      const types: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf' }
      const type = types[path.extname(rel).slice(1).toLowerCase()]
      c.res.setHeader('Content-Type', type ?? 'application/octet-stream')
      c.res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'")
      if (!type || c.url.searchParams.has('download')) c.res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(rel))}`)
      c.res.end(data)
    })
    A('GET', '/api/p/:id/zip', async (c) => {
      const { project } = (await this.access(c)).live
      await project.flush()
      const files = project.tree.filter((f) => !isRc(f.path))
      if (files.reduce((n, f) => n + f.size, 0) > 400e6) throw new HttpError(413, 'This project is too large to download in one go.')
      const data = zip(await Promise.all(files.map(async (f) => ({ path: f.path, data: await fsp.readFile(path.join(project.dir, f.path)), mtime: f.mtime }))))
      c.res.setHeader('Content-Type', 'application/zip')
      c.res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(project.meta.name)}.zip`)
      c.res.end(data)
    })
    A('GET', '/api/p/:id/search', async (c) => {
      const { project } = (await this.access(c)).live
      const q = c.url.searchParams.get('q') ?? '', cs = c.url.searchParams.has('case')
      if (q.length < 2) return []
      const out: { path: string; line: number; col: number; text: string }[] = []
      const plain = (t: string) => (cs ? t : t.toLowerCase()).normalize('NFC'), needle = plain(q) // é can be stored as one letter or two
      for (const f of project.tree) {
        if (!f.text || f.size > 2e6) continue
        const text = await project.read(f.path)
        if (!text || !plain(text).includes(needle)) continue
        const lines = text.split('\n')
        for (let i = 0; i < lines.length; i++) {
          const at = plain(lines[i]).indexOf(needle)
          if (at >= 0) out.push({ path: f.path, line: i + 1, col: at + 1, text: lines[i].slice(Math.max(0, at - 40), at + 120) })
          if (out.length >= 500) return out
        }
      }
      return out
    })
    recordRoutes<Ctx>(A, async (c) => (await this.access(c, 'owner')).live.record)
    // It goes back to the first draft, so it isn’t for people who can only look at the document.
    A('GET', '/api/p/:id/history', async (c) => { const { live } = await this.access(c, 'edit'); const p = c.url.searchParams.get('path')!, at = c.url.searchParams.get('at'); return at ? { text: await live.project.historyText(p, +at) } : live.project.history(p) })
    A('POST', '/api/p/:id/dictionary', async (c) => { const { live } = await this.access(c, 'edit'); const w = String((await c.json()).word ?? '').slice(0, 60); const m = live.project.meta; if (w) { m.dictionary = [...new Set([...(m.dictionary ?? []), w])]; s.save(); live.send({ type: 'dictionary', word: w }) } })

    // ----- documents and building -----
    A('GET', '/api/p/:id/root', async (c) => { const { live } = await this.access(c); return { root: await findRoot(live.project, cleanRel(c.url.searchParams.get('path'))) } })
    A('POST', '/api/p/:id/build', async (c) => { const { live } = await this.access(c); await live.project.flush(); live.builder((await c.json()).root as string).trigger('x.bib') })
    A('GET', '/api/p/:id/status', async (c) => { const { live } = await this.access(c); const b = live.builder(c.url.searchParams.get('root')!); return { info: b.last, pub: b.publishedId } })
    A('GET', '/api/p/:id/pdf', async (c) => {
      const { live } = await this.access(c)
      const root = c.url.searchParams.get('root')!, id = c.url.searchParams.get('id')
      const b = live.builder(root), f = b.pdfPath(id ? Math.floor(+id) : undefined) ?? b.pdfPath()
      if (!f) throw new HttpError(404, 'This document hasn’t been built yet.')
      c.res.setHeader('Content-Type', 'application/pdf')
      if (c.url.searchParams.has('download')) c.res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(root).replace(/\.tex$/i, '.pdf'))}`)
      c.res.end(await fsp.readFile(f))
    })
    A('GET', '/api/p/:id/forward', async (c) => {
      const { live } = await this.access(c); const q = c.url.searchParams
      const b = live.builder(q.get('root')!)
      return { rect: b.sync && forward(b.sync, live.project.abs(q.get('path')!), +q.get('from')!, +(q.get('to') ?? q.get('from'))!), pub: b.publishedId }
    })
    A('GET', '/api/p/:id/inverse', async (c) => {
      const { live } = await this.access(c); const q = c.url.searchParams
      const b = live.builder(q.get('root')!)
      const hit = b.sync && inverse(b.sync, +q.get('page')!, +q.get('x')!, +q.get('y')!)
      const rel = hit && live.project.rel(hit.file)
      return rel ? { path: rel, line: hit.line } : {}
    })
    A('GET', '/api/p/:id/index', async (c) => { const { live } = await this.access(c); 
      const root = cleanRel(c.url.searchParams.get('root')), ix = await live.index(root)
      return { ...ix, loaded: (await live.builders.get(root)?.inputs() ?? []).filter((f) => /\.(sty|cls)$/.test(f)).map((f) => path.basename(f).replace(/\.\w+$/, '')) }
    })
    A('GET', '/api/p/:id/commands', async (c) => { const { live } = await this.access(c); return packageCommands(await live.builder(c.url.searchParams.get('root')!).inputs()) })
    A('GET', '/api/p/:id/check', async (c) => {
      const { live } = await this.access(c); const root = cleanRel(c.url.searchParams.get('root')), p = live.project
      await p.flush()
      const b = live.builder(root), ix = await live.index(root), order = [...new Set([...(await includes(p, root)), ...b.used()])].filter((f) => /\.tex$/.test(f))
      const all = async (l: string[]) => Object.fromEntries((await Promise.all(l.map(async (f) => [f, (await p.read(f)) ?? ''] as const))).filter(([, t]) => !isLive(t)))
      const local = c.who!.kind === 'local', names = [String(local ? s.data.settings.displayName ?? '' : c.who!.name)]
      if (local) names.push(await fullName())
      return checkDoc({ files: await all(order), order, root, bib: await all(ix.bibFiles), template: c.url.searchParams.get('as') || b.last?.template, names, words: b.last?.words, pages: b.last?.pages, problems: b.last?.diagnostics })
    })
    A('GET', '/api/p/:id/sources', async (c) => {
      const { live } = await this.access(c); const root = cleanRel(c.url.searchParams.get('root')), p = live.project
      await p.flush()
      const all = [...new Set([root, ...(await includes(p, root)), ...live.builder(root).used()])].filter((f) => /\.tex$/.test(f)), texts = await Promise.all(all.map(async (f) => [f, (await p.read(f)) ?? ''] as const)), own = texts.filter(([, t]) => !isLive(t))
      return { root, order: own.map(([f]) => f), files: Object.fromEntries(own) }
    })
    A('POST', '/api/lookup', async (c) => {
      if (!c.who || c.who.kind === 'guest' && this.config.mode === 'desktop') throw new HttpError(403, 'Only the owner’s app can look things up. Fill the boxes in by hand.')
      return lookup(String((await c.json()).id ?? '').slice(0, 2000), c.who.kind === 'local')
    })
    // Zotero runs on this computer, so only the person at it may look inside.
    A('POST', '/api/zotero', async (c) => { this.local(c); return zotero(await c.json()) })
    A('POST', '/api/p/:id/snippet', async (c) => {
      const { live } = await this.access(c, 'edit'); const b = await c.json()
      const pdf = await live.builder(b.root as string).snippet(String(b.code ?? '').slice(0, 50_000))
      if (!pdf) { c.res.statusCode = 204; return void c.res.end() }
      c.res.setHeader('Content-Type', 'application/pdf'); c.res.end(pdf)
    })
    A('POST', '/api/p/:id/format', async (c) => {
      const { live } = await this.access(c, 'edit')
      const text = String((await c.json()).text ?? '')
      const tool = findTool('latexindent', [String(s.data.settings.latexindent ?? ''), path.join(os.homedir(), 'perl5/bin/latexindent')].filter(Boolean))
      if (!tool) throw new HttpError(500, 'latexindent isn’t installed.')
      const tmp = await fsp.mkdtemp(path.join(this.config.cacheDir, 'fmt-'))
      try {
        await fsp.writeFile(path.join(tmp, 'in.tex'), text)
        const r = await run(tool, [`-c=${tmp}`, '-o=out.tex', 'in.tex'], { cwd: tmp, env: toolEnv(), timeout: 20_000 }).done
        const out = await fsp.readFile(path.join(tmp, 'out.tex'), 'utf8').catch(() => undefined)
        if (r.code !== 0 || !out?.trim()) throw new HttpError(500, `latexindent couldn’t format this file. ${r.out.trim().split('\n')[0] ?? ''}`)
        return { text: out }
      } finally { await fsp.rm(tmp, { recursive: true, force: true }) }
    })

    // ----- Python: only on your own Mac, only started by you -----
    A('POST', '/api/p/:id/python', async (c) => {
      this.local(c)
      const { live } = await this.access(c); const b = await c.json()
      if (b.stop) return live.python.stop()
      if (b.interpreter) { if (!fs.existsSync(String(b.interpreter))) throw new HttpError(404, 'There’s no Python at that path.'); live.project.meta.python = String(b.interpreter); s.save(); return { interpreters: interpreters(live.project) } }
      const edited = [...live.project.guestEdits]
      if (edited.length && b.approve !== true) throw new HttpError(409, 'Someone else has changed Python files in this project.', { guestEdits: edited })
      if (edited.length) live.project.clearGuestEdits()
      await live.python.start(b.path as string)
    })

    // ----- sharing -----
    A('GET', '/api/p/:id/share', async (c) => {
      const { live } = await this.access(c, 'owner'); const id = live.project.meta.id
      if (live.project.meta.remote?.account) return { ...(await this.account('GET', `/api/p/${live.project.meta.remote.projectId}/share`) as object), people: live.people() }
      const links = s.data.invites.filter((i) => i.projectId === id).map((i) => ({ role: i.role, url: `${this.shareBase(c)}/j/${i.token}` }))
      return { links, people: live.people() }
    })
    A('POST', '/api/p/:id/share', async (c) => {
      const { live } = await this.access(c, 'owner'); const b = await c.json(), far = live.project.meta.remote
      if (far?.account) return this.account('POST', `/api/p/${far.projectId}/share`, { role: b.role })
      const inv = s.invite(live.project.meta.id, b.role === 'view' ? 'view' : 'edit')
      if (this.config.mode === 'desktop') await this.listenLan()
      return { role: inv.role, url: `${this.shareBase(c)}/j/${inv.token}` }
    })
    /** Only the person at this computer can agree to this, and only for this document. That includes one they joined, which somebody else owns. */
    A('POST', '/api/p/:id/trust', async (c) => { this.local(c); const { live } = await this.access(c); live.project.meta.trusted = true; s.save(); return { ok: true } })
    A('POST', '/api/p/:id/unshare', async (c) => {
      const { live } = await this.access(c, 'owner'), far = live.project.meta.remote
      if (far?.account) return this.account('POST', `/api/p/${far.projectId}/unshare`, {})
      s.revoke(live.project.meta.id); delete live.project.meta.trusted; s.save()
      for (const cl of live.clients) if (cl.who.kind === 'guest') cl.ws.close(4403)
      for (const m of this.docConns.values()) for (const ws of m.keys()) if ((ws as never as { guest?: boolean }).guest) ws.close(4403)
      if (!s.data.invites.length) { this.lan?.close(); this.lan?.closeAllConnections(); this.lan = undefined }
    })
    A('GET', '/api/invite/:token', (c) => { this.limit(c.req); const i = s.findInvite(c.params[0]); if (!i) throw new HttpError(404, 'This link has been switched off, or was copied wrong.'); return { project: s.data.projects[i.projectId]?.name, role: i.role } })
    A('POST', '/api/join', async (c) => {
      this.limit(c.req)
      const b = await c.json(); const i = s.findInvite(String(b.token ?? ''))
      if (!i) throw new HttpError(404, 'This link has been switched off, or was copied wrong.')
      const p = s.data.projects[i.projectId]
      if (c.who?.kind === 'user') { if (p.ownerId !== c.who.id && p.members[c.who.id] !== 'edit') { p.members[c.who.id] = i.role; s.save() } return { projectId: p.id, name: p.name, role: s.role(c.who, p) } }
      if (c.who?.kind === 'local') return { projectId: p.id, name: p.name, role: 'owner' }
      const name = String(b.name ?? '').trim().slice(0, 40)
      if (!name) throw new HttpError(400, 'Enter your name so others know who’s typing.')
      const token = s.createSession({ guest: { id: newId(), name, projectId: p.id, role: i.role, inviteId: i.id } })
      if (b.app !== true) this.setCookie(c, token)
      return { projectId: p.id, name: p.name, role: i.role, token: b.app === true ? token : undefined }
    })
    /** Join somebody else's project from this app: it becomes a folder on this Mac that stays in step. */
    A('POST', '/api/join-remote', async (c) => {
      this.local(c)
      const b = await c.json()
      const r = await this.redeem(String(b.link ?? ''), String(b.name || s.data.settings.displayName || os.userInfo().username))
      const into = b.projectId ? s.data.projects[String(b.projectId)] : undefined
      if (into) { // send a folder that's already here up to an empty project on a server
        const m = await fetch(`${r.url}/api/p/${r.projectId}/manifest`, { headers: { Authorization: `Bearer ${r.token}` } }).then((x) => x.json()) as unknown[]
        if (r.role === 'view') throw new HttpError(400, 'That link only allows viewing. Ask for an editing link.')
        if (m.length) throw new HttpError(409, 'That project already has files in it. Create an empty one on the server, or join it as a new folder instead.')
        into.remote = { url: r.url, projectId: r.projectId, token: r.token, account: r.account }
        s.save()
        ;(await this.open(into.id)).startMirror()
        return into
      }
      return this.fromCloud(r.name, { url: r.url, projectId: r.projectId, token: r.token, account: r.account }, r.role)
    })

    // ----- updates, and the account that puts documents on the person's other devices -----
    A('POST', '/api/update/seen', (c) => { this.local(c); this.updates.news = undefined; return { ok: true } })
    A('POST', '/api/update/restart', (c) => { this.local(c); if (!this.config.restart) throw new HttpError(501, 'Quit Photon and open it again.'); setTimeout(this.config.restart, 200); return { ok: true } })
    A('POST', '/api/update', async (c) => { this.local(c); return { version: this.config.version, update: await this.updates.check().catch(() => { throw new HttpError(502, 'Couldn’t reach GitHub to check. Try again when you’re online.') }) } })
    A('POST', '/api/account', async (c) => {
      this.local(c)
      const b = await c.json(), a = s.data.account
      if (typeof b.auto === 'boolean' && a) { a.auto = b.auto; s.save(); return }
      if (b.out) {
        if (a) await this.account('POST', '/api/logout', {}).catch(() => {})
        delete s.data.account; s.save()
        return this.relink()
      }
      const url = String(b.url ?? '').trim().replace(/\/+$/, '').replace(/^(?!https?:\/\/)/, 'https://')
      let at: URL; try { at = new URL(url) } catch { throw new HttpError(400, 'That server address doesn’t look right.') }
      if (at.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(at.hostname)) throw new HttpError(400, 'The server’s address has to start with https, so your password can’t be read on the way.')
      const r = await fetch(`${at.origin}/api/${b.code ? 'signup' : 'login'}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Photon-App': '1' }, body: JSON.stringify({ name: b.name, password: b.password, code: b.code }), signal: AbortSignal.timeout(15_000) }).catch(() => { throw new HttpError(502, 'Couldn’t reach that server. Check the address and your connection.') })
      const j = await r.json().catch(() => ({})) as Record<string, string>
      if (!r.ok || !j.token) throw new HttpError(400, j.error ?? 'There’s no Photon server at that address.')
      s.data.account = { url: at.origin, token: j.token, name: j.name, id: j.id, auto: a?.auto ?? true }
      s.save()
      await this.relink()
    })
    A('GET', '/api/account/projects', async (c) => {
      this.local(c)
      const have = new Set(Object.values(s.data.projects).filter((p) => p.remote?.url === s.data.account?.url).map((p) => p.remote!.projectId))
      return (await this.account('GET', '/api/projects') as { id: string; name: string; role: Role; openedAt: number }[]).filter((p) => !have.has(p.id)).map(({ id, name, role, openedAt }) => ({ id, name, role, openedAt }))
    })
    A('POST', '/api/account/open', async (c) => {
      this.local(c)
      const id = String((await c.json()).id), p = (await this.account('GET', '/api/projects') as { id: string; name: string; role: Role }[]).find((x) => x.id === id)
      if (!p) throw new HttpError(404, 'That document isn’t in your account any more.')
      return this.fromCloud(p.name, { url: s.data.account!.url, projectId: p.id, token: '', account: true }, p.role)
    })
    A('POST', '/api/p/:id/cloud', async (c) => { this.local(c); const { live } = await this.access(c, 'owner'); await this.toCloud(live.project.meta) })
    A('POST', '/api/p/:id/unlink-remote', async (c) => { this.local(c); const { live } = await this.access(c); live.mirror?.stop(); live.mirror = undefined; live.mirrorState = undefined; delete live.project.meta.remote; delete live.project.meta.trusted; live.project.meta.members = {}; s.save() })

    // ----- Overleaf -----
    A('POST', '/api/p/:id/overleaf', async (c) => {
      this.local(c)
      const { live } = await this.access(c); const b = await c.json(); const m = live.project.meta
      if (b.unlink) { delete m.overleaf; s.save(); live.overleafAuto(); return }
      if (typeof b.auto === 'boolean' && m.overleaf) { m.overleaf.auto = b.auto; s.save(); live.overleafAuto(); return }
      if (b.url) {
        const url = Overleaf.checkUrl(String(b.url))
        if (m.overleaf && m.overleaf.url !== url) await fsp.rm(path.join(live.project.store, 'overleaf'), { recursive: true, force: true })
        if (b.token) await live.overleaf.saveToken(url, String(b.token).trim())
        const before = m.overleaf
        m.overleaf = { url, auto: before?.auto ?? true }
        try { const r = await live.syncOverleaf(b.prefer as never); s.save(); live.overleafAuto(); return r }
        catch (e) { m.overleaf = before; s.save(); throw e }
      }
      return live.syncOverleaf(b.prefer === 'mine' || b.prefer === 'theirs' ? b.prefer : undefined)
    })
  }

  /** Ask the server this Mac is signed in to. */
  private async account(method: string, route: string, body?: unknown): Promise<unknown> {
    const a = this.store.data.account
    if (!a) throw new HttpError(400, 'Sign in to your Photon account first.')
    const r = await fetch(a.url + route, { method, headers: { Authorization: `Bearer ${a.token}`, 'X-Photon-App': '1', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15_000) }).catch(() => { throw new HttpError(502, 'Couldn’t reach your Photon server. Check your connection.') })
    const j = await r.json().catch(() => ({})) as { error?: string }
    if (!r.ok) throw new HttpError(r.status === 401 ? 400 : r.status, r.status === 401 ? 'You’ve been signed out. Sign in to your Photon account again.' : j.error ?? 'Your Photon server didn’t answer properly.')
    return j
  }
  /** Put a folder that's on this Mac in the person's account. Its files go up in the background. */
  private async toCloud(m: ProjectMeta) {
    if (m.remote) throw new HttpError(409, 'That document is already shared from somewhere else.')
    const live = await this.open(m.id), size = live.project.tree.reduce((n, f) => n + f.size, 0)
    if (live.project.truncated || live.project.tree.length > 1500 || size > 300e6) throw new HttpError(413, `“${m.name}” is too big to keep on your other devices. Open just the folder with your document in it.`)
    const r = await this.account('POST', '/api/projects', { name: m.name.replace(/[/\\:\0]/g, '-').replace(/^\.+/, '').slice(0, 80).trim() || 'Untitled', empty: true }) as { id: string }
    m.remote = { url: this.store.data.account!.url, projectId: r.id, token: '', account: true }
    m.members = { local: 'owner' }
    this.store.save()
    live.startMirror()
  }
  /** Make a folder on this Mac that stays in step with a document that's somewhere else. */
  private async fromCloud(name: string, remote: Remote, role: Role) {
    const had = Object.values(this.store.data.projects).find((p) => p.remote?.url === remote.url && p.remote.projectId === remote.projectId)
    if (had) return had
    const first = path.join(projectsDir(), safeName(name.replace(/[/\\:\0]/g, '-').replace(/^\.+/, '')) || 'Shared project')
    let dir = first
    for (let n = 2; await exists(dir); n++) dir = `${first} ${n}`
    await fsp.mkdir(dir, { recursive: true })
    const m = this.addProject(dir, name, { remote, members: { local: role } })
    // Wait a moment for the files, so that the document opens with its text in it.
    const live = await this.open(m.id)
    for (let i = 0; i < 100 && !live.project.tree.length && !/live|denied/.test(live.mirrorState?.state ?? ''); i++) await new Promise((ok) => setTimeout(ok, 100))
    return m
  }
  /** After signing in or out, start every connection again with whoever is signed in now. */
  private async relink() { for (const l of this.live.values()) { const x = await l.catch(() => undefined); if (x?.project.meta.remote?.account) x.startMirror() } }
  /** Bring in what was written elsewhere while this Mac was off, without waiting for each document to be opened. */
  async catchUp() {
    const far = Object.values(this.store.data.projects).filter((p) => p.remote?.account).sort((a, b) => b.openedAt - a.openedAt).slice(0, 12)
    for (const p of far) await this.open(p.id).catch(() => {})
  }

  private async vscodeWords(p: Project): Promise<string[]> {
    if (this.config.mode !== 'desktop') return []
    const out: string[] = []
    for (const d of [p.dir, path.dirname(p.dir), path.dirname(path.dirname(p.dir)), path.dirname(path.dirname(path.dirname(p.dir)))]) {
      const t = await fsp.readFile(path.join(d, '.vscode/settings.json'), 'utf8').catch(() => '')
      const list = /"cSpell\.words"\s*:\s*\[([^\]]*)\]/.exec(t)?.[1]
      if (list) for (const m of list.matchAll(/"([^"]+)"/g)) out.push(m[1])
    }
    return out
  }
  private async redeem(link: string, name: string) {
    const m = /(?:^|[\s<(])(https?:\/\/[^/\s<>]+)\/j\/([\w-]+)/.exec(link) // often pasted with words round it
    if (!m) throw new HttpError(400, 'That doesn’t look like a Photon share link. It should contain /j/ near the end.')
    const a = this.store.data.account?.url === new URL(m[1]).origin ? this.store.data.account : undefined
    const res = await fetch(`${m[1]}/api/join`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(a ? { Authorization: `Bearer ${a.token}`, 'X-Photon-App': '1' } : {}) }, body: JSON.stringify({ token: m[2], name, app: true }), signal: AbortSignal.timeout(10_000) })
      .catch(() => { throw new HttpError(502, 'Couldn’t reach that computer. Check it’s switched on, sharing, and on the same network as you.') })
    const b = await res.json().catch(() => ({})) as Record<string, string>
    if (!res.ok) throw new HttpError(res.status === 404 ? 404 : 502, b.error ?? 'That link didn’t work.')
    return { url: a?.url ?? m[1], token: b.token ?? '', account: !!a, projectId: b.projectId, name: b.name, role: b.role as Role }
  }
  private lanPort() { return this.config.port + 1 }
  private shareBase(c: Ctx) {
    if (this.config.mode === 'hosted') return c.origin
    return `http://${lanAddress(os.networkInterfaces())}:${this.lanPort()}`
  }
  async listenLan() {
    if (this.lan) return
    const srv = http.createServer((q, r) => void this.handle(q, r))
    srv.on('upgrade', (q, sock, head) => void this.upgrade(q, sock as never, head))
    await new Promise<void>((ok, no) => { srv.once('error', () => no(new HttpError(500, `Port ${this.lanPort()} is in use by another program, so sharing couldn’t start.`))); srv.listen(this.lanPort(), '0.0.0.0', ok) })
    this.lan = srv
  }

  // ---------- live connections ----------
  private async upgrade(req: http.IncomingMessage, socket: import('node:net').Socket, head: Buffer) {
    const deny = (code: number) => { socket.write(`HTTP/1.1 ${code} Denied\r\nConnection: close\r\n\r\n`); socket.destroy() }
    socket.on('error', () => {})
    try {
      const at = new URL(req.url ?? '/', 'http://x').pathname.split('/').map(decodeURIComponent)
      const who = this.who(req)
      if (!who || !(this.config.mode === 'hosted' && /^photon\./.test(req.headers['sec-websocket-protocol'] ?? '')) && !this.sameOrigin(req)) return deny(401)
      const meta = at[1] === 'ws' ? this.store.data.projects[at[3]] : undefined
      const role = meta && this.store.role(who, meta)
      if (!meta || !role) return deny(403)
      const live = await this.open(meta.id)
      if (at[2] === 'events') return this.wss.handleUpgrade(req, socket, head, (ws) => this.events(ws, live, who, role))
      if (at[2] === 'doc') {
        const doc = await live.project.openId(at[4]).catch(() => undefined)
        this.wss.handleUpgrade(req, socket, head, (ws) => (doc ? this.join(ws, live, doc, who, role, !!req.headers.authorization) : ws.close(4404, 'gone')))
        return
      }
      deny(404)
    } catch { deny(500) }
  }
  private keepAlive(ws: WebSocket) {
    let ok = true
    ws.on('pong', () => { ok = true })
    ws.on('error', () => {})
    const t = setInterval(() => { if (!ok) return ws.terminate(); ok = false; ws.ping() }, 30_000)
    ws.on('close', () => clearInterval(t))
  }
  private events(ws: WebSocket, live: Live, who: Principal, role: Role) {
    const c: Client = { ws, who, role }
    live.clients.add(c)
    this.keepAlive(ws)
    const people = () => live.send({ type: 'people', people: live.people() })
    people()
    ws.on('message', (d) => {
      try {
        const m = JSON.parse(String(d))
        if (m.type === 'root' && typeof m.root === 'string') {
          c.root = cleanRel(m.root)
          const b = live.builder(c.root)
          if (b.last) ws.send(JSON.stringify({ type: 'build', info: b.last, pub: b.publishedId }))
          b.trigger()
        }
      } catch { /* ignore malformed messages */ }
    })
    ws.on('close', () => {
      live.clients.delete(c)
      people()
      if (!live.clients.size) setTimeout(() => { if (!live.clients.size) void live.project.flush() }, 1000)
    })
  }

  /** The Yjs wire protocol: merges everyone's typing and passes cursors around. */
  private join(ws: WebSocket, live: Live, doc: Doc, who: Principal, role: Role, app = false) {
    ws.binaryType = 'arraybuffer'
    ;(ws as never as { guest: boolean }).guest = who.kind === 'guest'
    // Whose writing it is, for the record of drafts. Another Photon keeping in step passes on changes from anywhere, so there’s no telling.
    ;(ws as never as { by: string }).by = who.kind === 'local' ? 'me' : role !== 'owner' ? 'other' : app ? 'someone' : 'me'
    this.keepAlive(ws)
    let conns = this.docConns.get(doc)
    if (!conns) {
      const m = conns = new Map()
      this.docConns.set(doc, m)
      const all = (buf: Uint8Array) => { for (const c of m.keys()) if (c.readyState === 1) c.send(buf) }
      doc.y.on('update', (u: Uint8Array) => {
        const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); syncProtocol.writeUpdate(e, u); all(encoding.toUint8Array(e))
      })
      doc.awareness.on('update', ({ added, updated, removed }: Record<string, number[]>, origin: unknown) => {
        const mine = m.get(origin as WebSocket)
        if (mine) { added.forEach((i) => mine.add(i)); removed.forEach((i) => mine.delete(i)) }
        const e = encoding.createEncoder(); encoding.writeVarUint(e, 1)
        encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(doc.awareness, [...added, ...updated, ...removed]))
        all(encoding.toUint8Array(e))
      })
    }
    conns.set(ws, new Set())
    const locked = role === 'view' || (isRc(doc.path) && role !== 'owner')
    ws.on('message', (data) => {
      try {
        const d = decoding.createDecoder(new Uint8Array(data as ArrayBuffer))
        const type = decoding.readVarUint(d)
        if (type === 0) {
          const kind = decoding.peekVarUint(d)
          if (kind !== 0 && locked) return // viewers can ask for the text but never change it
          const e = encoding.createEncoder(); encoding.writeVarUint(e, 0)
          const before = kind !== 0 && who.kind !== 'local' ? doc.text.toString() : ''
          ;(ws as never as { late: boolean }).late = kind === 1 // everything written while the connection was down, in one go
          syncProtocol.readSyncMessage(d, e, doc.y, ws)
          if (kind !== 0 && who.kind !== 'local' && /\.py$/i.test(doc.path) && doc.text.toString() !== before) live.project.markGuestEdit(doc.path)
          if (encoding.length(e) > 1) ws.send(encoding.toUint8Array(e))
        } else if (type === 1) awarenessProtocol.applyAwarenessUpdate(doc.awareness, decoding.readVarUint8Array(d), ws)
      } catch (e) { console.error('bad message', (e as Error).message); ws.close(1003) }
    })
    ws.on('close', () => {
      const ids = conns!.get(ws)
      conns!.delete(ws)
      if (ids?.size && !doc.closed) awarenessProtocol.removeAwarenessStates(doc.awareness, [...ids], null)
    })
    const e = encoding.createEncoder(); encoding.writeVarUint(e, 0); syncProtocol.writeSyncStep1(e, doc.y); ws.send(encoding.toUint8Array(e))
    const states = [...doc.awareness.getStates().keys()]
    if (states.length) { const a = encoding.createEncoder(); encoding.writeVarUint(a, 1); encoding.writeVarUint8Array(a, awarenessProtocol.encodeAwarenessUpdate(doc.awareness, states)); ws.send(encoding.toUint8Array(a)) }
  }
  closeDoc(d: Doc) { for (const ws of this.docConns.get(d)?.keys() ?? []) ws.close(4404, 'gone'); this.docConns.delete(d) }

  async listen(): Promise<number> {
    for (let port = this.config.port, n = 0; ; port += 10, n++) {
      try {
        await new Promise<void>((ok, no) => { this.server.once('error', no); this.server.listen(port, this.config.host, () => { this.server.off('error', no); ok() }) })
        this.config.port = port
        break
      } catch (e) { if (!(process.platform === 'win32' ? ['EADDRINUSE', 'EACCES'] : ['EADDRINUSE']).includes((e as NodeJS.ErrnoException).code ?? '') || // Windows keeps whole ranges of ports for Hyper-V and WSL, and refuses those with EACCES
        n > 20 || this.config.mode === 'hosted') throw e }
    }
    if (this.config.mode === 'desktop' && this.store.data.invites.length) await this.listenLan().catch(() => {})
    if (this.config.mode === 'desktop') { this.updates.start(); void this.catchUp() }
    return this.config.port
  }
  async close() {
    this.tools.cancel(); this.updates.stop()
    this.lan?.close(); this.lan?.closeAllConnections()
    this.server.close()
    for (const l of this.live.values()) await l.then((x) => x.stop(), () => {})
    this.wss.clients.forEach((c) => c.terminate())
    this.server.closeAllConnections()
  }
}
