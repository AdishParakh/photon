import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { findTool, texDir, toolEnv } from './config.ts'
import { COUNT_RULES } from './count.ts'
import { includes } from './intel.ts'
import { isRc, type Project } from './project.ts'
import { lineSpacing, parseSynctex, plainSpacing, rehome, type SyncMap } from './synctex.ts'
import { parseLog, type Diagnostic } from './texlog.ts'
import { debounce, exists, HttpError, patiently, pathKey, replace, run, sha, within, type Running, type RunResult } from './util.ts'

/** Full builds take turns: they're heavy, and two copies of biber starting together break each other on a Mac. */
let turn: Promise<unknown> = Promise.resolve()

export interface Safety {
  /** Lock TeX into the project folder: on whenever anyone but the owner can edit. */
  sandbox: boolean
  /** Let the project's own latexmkrc run (it is a program). Only for the owner's own folders. */
  trustRc: boolean
  uid?: number
  /** The owner has said they trust everyone who can edit, knowing that LaTeX can't be locked in on this computer. */
  trusted?: boolean
}
export interface BuildInfo {
  root: string; id: number; ok: boolean; pages: number; ms: number; kind: 'fast' | 'full'
  diagnostics: Diagnostic[]; hasPdf: boolean; held: boolean; words?: { text: number; headers: number; other: number }; template?: string
  /** Something the person has to do before this can build: install 'tex', or say that they 'trust' everyone who can edit. */
  need?: string
}

const AUX = /\.(aux|bbl|toc|lof|lot|out|bcf|run\.xml|ind|gls|acr|glo|idx|nav|snm|loa|lol)$/
const TRACK = /\.(aux|toc|lof|lot|out|bcf|idx|glo)$/

/**
 * When to give up on TeX. It names every page and file as it gets to it, so a long document keeps talking and most endless loops fall silent.
 * `quiet` is how long it may say nothing, `first` and `least` how long once there's newer text waiting: before this document has ever been built, and after.
 */
export const PATIENCE = { quiet: 90_000, first: 30_000, least: 8000, longest: 30 * 60_000, pages: 10_000, said: 50e6 }
/** How a run of TeX is getting on. */
interface Progress { quiet: number; gap: number; pages: number; said: number }
/** What a good run of this document looks like: its longest silence, its pages, and how much it prints. */
type Usual = Pick<Progress, 'gap' | 'pages' | 'said'>

/** Files that LaTeX and its helpers write for the next run to read. */
const MADE = /^(?:[^\n]*[\\/])?[^\\/\n]*\.(aux|bbl|toc|lof|lot|out|ind|gls|acr|nav|snm|loa|lol):\d+: [^\n]*/gm
/** Who wrote an .aux. What these packages put there means nothing, or something else, to a document without them. Beamer brings hyperref with it. */
const writers = (aux: string) => ({ biblatex: /\\abx@aux@/.test(aux), links: /\\hyper@newdestlabel|\\HyPL@Entry/.test(aux), natbib: /\\bibcite\{/.test(aux) ? /\\bibcite\{[^}]*\}\{\{/.test(aux) : undefined })

/** Every source the text asks for. */
const cites = (aux: string) => [...new Set(aux.match(/\\(?:citation|abx@aux@cite)\{.*/g))].sort()

const WIN = process.platform === 'win32'
/** LaTeX wants / between folders, even on Windows. */
const forTex = (p: string) => (WIN ? p.replace(/\\/g, '/') : p)
/** MiKTeX is the other LaTeX people have on Windows. Its options differ here and there, and its helpers written in Perl need a Perl of their own. */
export const isMiktex = (tool = '') => /[\\/]miktex[\\/]/i.test(tool)
/** latexmk is a Perl script. TeX Live brings Perl along, MiKTeX doesn't, so without one Photon does latexmk's work itself. */
export const byHand = (latexmk: string | undefined, perl: string | undefined) => !latexmk || (isMiktex(latexmk) && !perl)
let fetching: { at: number; ok: Promise<boolean> } | undefined
/** MiKTeX can download a missing package halfway through a build, and it may ask first, in a window nobody is expecting. So it only may if its owner chose “always”. */
function mayFetch(): Promise<boolean> {
  if (fetching && Date.now() - fetching.at < 60_000) return fetching.ok
  const t = findTool('initexmf'), ok = t ? run(t, ['--show-config-value=[MPM]AutoInstall'], { cwd: os.homedir(), env: toolEnv(), timeout: 15_000 }).done.then((r) => r.code === 0 && r.out.trim() === '1') : Promise.resolve(false)
  fetching = { at: Date.now(), ok }
  return ok
}

const sandboxOk = process.platform === 'darwin' && fs.existsSync('/usr/bin/sandbox-exec')
/** Is there a way to lock TeX in on this machine? Without one, a shared server refuses to start. */
export const canIsolate = () => sandboxOk || (process.platform === 'linux' && process.getuid?.() === 0)

/** LaTeX can read any file its user can, so what other people write is only built where it's locked in, or where the owner has said it's fine. */
export function refusal(s: Safety, isolated = canIsolate()): HttpError | undefined {
  if (!s.sandbox || isolated || s.trusted || process.env.PHOTON_ALLOW_UNSANDBOXED === '1') return
  return new HttpError(403, `This isn’t being built yet. Other people can edit it, and on ${WIN ? 'Windows' : 'this computer'} Photon can’t lock LaTeX into the document’s folder as it does on a Mac. Something they write could make LaTeX read your other files and put them in the PDF. If you trust everyone who can edit it, say so and it will build as usual.`, { need: 'trust' })
}

function sandboxed(project: string, cache: string, cmd: string, args: string[]): [string, string[]] {
  if (!sandboxOk) return [cmd, args]
  const q = (s: string) => JSON.stringify(s)
  const home = os.homedir()
  const profile = `(version 1)(allow default)(deny network*)
(deny file-read-data (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/private/etc"))
(allow file-read-data (subpath ${q(project)}) (subpath ${q(cache)}) (subpath ${q(home + '/Library/texlive')}) (subpath ${q(texDir())}) (subpath ${q(home + '/Library/texmf')}))
(deny file-write*)
(allow file-write* (subpath ${q(project)}) (subpath ${q(cache)}) (literal "/dev/null") (literal "/dev/tty"))`
  return ['/usr/bin/sandbox-exec', ['-p', profile, cmd, ...args]]
}

/** Sources in a folder above the document (../refs) are only found from the document’s own folder, not from where BibTeX usually runs. */
const ABOVE = /\\bibdata\{[^}]*\.\.\//
/** Builds one document. A quick single pass follows every edit; a full latexmk run settles references when typing stops. */
export class Builder {
  private cache: string
  private name: string
  private cwd: string
  private busy = false
  private again = false
  private full?: Running
  private fullWanted = true
  private seq = 0
  private published = 0
  private deps = new Map<string, string>() // how a path is compared, and how TeX wrote it
  private presetDeps: string[] = []
  private badPreamble = ''
  private presetKey = ''
  private presetJob?: Promise<void>
  private lastErrors = ''
  private holdTimer?: NodeJS.Timeout
  private snippetRun?: Running
  private engine = 'pdflatex'
  private runs = new Set<Running>()
  private stopped = false
  sync?: SyncMap
  last?: BuildInfo
  auxText = ''
  private idle = debounce(() => { void this.runFull().catch((e) => this.failed(e)) }, 1300)
  private usual?: Usual
  /** Doubles each time a run is dropped, so that a document that only looked stuck gets its turn. */
  private patience = 1
  /** The quick pass never ended by itself, so a full run wouldn't either. */
  private endless = false
  /** Passes since everything was wiped. The contents and the numbers need three to come right again. */
  private passes = Infinity
  /** A finished list of sources that has mistakes of its own, and the sources it was asked for. */
  private faulty = ''
  private cited = ''
  private had = '' // the .aux the last pass began with
  private cleanedFor = ''
  private torn = 0
  private cleanedAt = -Infinity

  constructor(private project: Project, public root: string, cacheDir: string, private safety: () => Safety, private publish: (b: BuildInfo) => void, private started: (id: number) => void) {
    this.cache = path.join(cacheDir, sha(project.meta.id).slice(0, 12), sha(root).slice(0, 12))
    this.name = path.posix.basename(root).replace(/\.tex$/i, '')
    this.cwd = path.join(project.dir, path.posix.dirname(root))
    for (const d of ['fast', 'full', 'aux', 'pub', 'snip']) fs.mkdirSync(this.dir(d), { recursive: true })
    this.cache = fs.realpathSync(this.cache)
  }
  /** Windows won't have a folder called aux. */
  private dir(k: string) { return path.join(this.cache, WIN && k === 'aux' ? 'refs' : k) }

  affects(rel: string) {
    if (/\.(aux|log|synctex\.gz|fls|fdb_latexmk|out|toc|bbl|blg|bcf)$/.test(rel)) return false
    // Sources are read by Biber or BibTeX, not by TeX.
    if (/\.(bib|bst|bbx|cbx)$/i.test(rel) && (!this.last?.ok || /\\bibdata\{|\\abx@aux@/.test(this.auxText))) return true
    const key = pathKey(path.join(this.project.dir, rel))
    if (rel === this.root || this.deps.has(key) || this.presetDeps.some((f) => pathKey(f) === key)) return true
    // After an error, a file that was missing may just have turned up.
    return !this.deps.size || (!!this.last && !this.last.ok && /\.(tex|bib|sty|cls|png|jpe?g|pdf|eps|csv|dat)$/i.test(rel))
  }
  trigger(rel?: string) {
    if (rel && /\.(bib|bst|bbx|cbx)$/i.test(rel) || (rel && isRc(rel))) this.fullWanted = true
    this.full?.kill()
    this.idle.cancel()
    if (this.busy) { this.again = true; return }
    void this.loop()
  }
  /** Reuse the references from the last build outside Photon, so the first page shown already has its numbers. */
  private async seed() {
    if (this.seeded) return
    this.seeded = true
    if ((await fsp.readdir(this.dir('aux'))).length) return
    for (const d of [this.cwd, path.join(this.cwd, 'build')]) for (const e of await fsp.readdir(d).catch(() => []))
      if (AUX.test(e) && e.startsWith(`${this.name}.`)) await fsp.copyFile(path.join(d, e), path.join(this.dir('aux'), e)).catch(() => {})
  }
  private seeded = false
  /** Project files TeX actually read, including ones pulled in by macros that can't be followed by reading the source. */
  used() {
    const rels = [...this.deps.values()].map((f) => within(this.project.dir, f)).filter((r): r is string => !!r && r.endsWith('.tex'))
    // TeX writes a name the way the document does, and on Windows its capitals may not be the file's.
    return WIN ? rels.map((r) => this.project.tree.find((f) => pathKey(f.path) === pathKey(r))?.path ?? r) : rels
  }

  private async loop() {
    this.busy = true
    try {
      await this.seed()
      do { this.again = false; await this.fast() } while (this.again && !this.stopped)
    } catch (e) {
      this.failed(e)
    } finally { this.busy = false }
    // A page held back for an error gets its say first. A full run would only hit the same error, slowly.
    if (this.last?.held || this.stopped || this.endless) return
    this.settle()
  }
  /** A build that couldn't even start. */
  private failed(e: unknown) {
    if (this.stopped) return
    if (e instanceof HttpError && e.extra.need) this.publish((this.last = { need: String(e.extra.need), root: this.root, id: ++this.seq, ok: false, pages: 0, ms: 0, kind: 'fast', diagnostics: e.extra.need === 'tex' ? [] : [{ file: this.root, line: 1, severity: 'error', message: e.message }], hasPdf: false, held: false }))
    else {
      console.error('build failed', e)
      const diagnostics: Diagnostic[] = [{ file: this.root, line: 1, severity: 'error', message: `The page couldn’t be built. ${e instanceof HttpError ? e.message : 'Try again, and if it goes on, close the document and open it again.'}`, raw: String((e as Error)?.message ?? e) }]
      this.publish((this.last = { root: this.root, pages: 0, ms: 0, kind: 'full', hasPdf: false, ...this.last, id: ++this.seq, ok: false, held: false, diagnostics }))
    }
  }
  private settle() {
    void this.countWords()
    if (this.fullWanted || (this.safety().trustRc && this.hasRc())) this.idle()
  }
  private hasRc() { return ['latexmkrc', '.latexmkrc'].some((f) => fs.existsSync(path.join(this.cwd, f))) }

  private exec(cmd: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeout?: number; watch?: 'quick' | 'full' } = {}): Running {
    const s = this.safety(), no = refusal(s)
    if (no) throw no
    const bin = findTool(cmd)
    if (!bin) throw new HttpError(500, `${cmd === 'xelatex' || cmd === 'lualatex' ? cmd : 'LaTeX'} isn’t installed.`, { need: cmd === 'xelatex' ? 'xelatex' : 'tex' })
    const [c, a] = s.sandbox ? sandboxed(this.project.dir, this.cache, bin, args) : [bin, args]
    const env: NodeJS.ProcessEnv = { ...toolEnv(), ...opts.env }
    if (s.sandbox) {
      // The Mac's temporary folder holds other apps' files, so shared projects get one of their own.
      const tmp = path.join(this.cache, 'tmp'); fs.mkdirSync(tmp, { recursive: true })
      env.TMPDIR = env.TMP = env.TEMP = env.PAR_GLOBAL_TEMP = tmp
      env.openout_any = 'p'; for (const k of Object.keys(env)) if (/^(PHOTON|GALLEY)_|TOKEN|SECRET|PASSWORD|_KEY$/.test(k)) delete env[k] }
    if (s.uid) execFileSync('chown', ['-R', `${s.uid}:${s.uid}`, this.cache]) // each project's TeX runs as its own user
    // Time is added up in small steps, so that waking from sleep, or Photon being busy itself, never looks like a long silence.
    const p: Progress = { quiet: 0, gap: 0, pages: 0, said: 0 }
    let at = performance.now(), awake = 0
    const tick = () => { const now = performance.now(), step = Math.min(now - at, 1000); at = now; awake += step; p.quiet += step; p.gap = Math.max(p.gap, p.quiet) }
    const r = run(c, a, { cwd: opts.cwd ?? this.cwd, env, timeout: opts.timeout ?? (opts.watch ? undefined : 90_000), uid: s.uid,
      onData: opts.watch && ((d) => { tick(); p.quiet = 0; p.said += d.length; p.pages += d.match(/\[\d/g)?.length ?? 0 }) })
    this.runs.add(r); void r.done.then(() => this.runs.delete(r))
    if (this.stopped) r.kill() // closed while this was being got ready
    if (!opts.watch || opts.timeout) return r
    let over = false
    const look = setInterval(() => {
      tick()
      if (p.quiet > PATIENCE.quiet * (opts.watch === 'full' ? 2 : 1) || awake > PATIENCE.longest || p.pages > PATIENCE.pages || p.said > PATIENCE.said) { over = true; r.kill() }
      else if (opts.watch === 'quick' && this.again && this.stuck(p)) { this.patience *= 2; r.kill() }
    }, 300)
    return { ...r, done: r.done.then((d) => { clearInterval(look); tick(); if (opts.watch === 'quick') this.pace = p; return over ? { ...d, timedOut: true } : d }) }
  }
  private pace?: Progress
  /** Newer text is waiting. Is this run of the old text still worth waiting for? Only said of one that behaves nothing like this document does, never just because it's slow. */
  private stuck(p: Progress) {
    const u = this.usual
    if (p.quiet > this.patience * (u ? Math.max(PATIENCE.least, 5 * u.gap) : PATIENCE.first)) return true
    return !!u && (p.pages > this.patience * (100 + 3 * u.pages) || p.said > this.patience * (1e6 + 10 * u.said))
  }

  private async source() {
    const text = await fsp.readFile(path.join(this.project.dir, this.root), 'utf8').catch(() => '')
    const m = /^(?:[^%\n]|\\%)*?\\begin\s*\{document\}/m.exec(text)
    const magic = /^%\s*!\s*T[Ee]X\s+(?:TS-)?program\s*=\s*(\w+)/m.exec(text.slice(0, 2000))?.[1].toLowerCase()
    const preamble = m ? text.slice(0, m.index) : ''
    this.engine = magic && ['pdflatex', 'xelatex', 'lualatex'].includes(magic) ? magic
      : /^[^%\n]*\\usepackage(\[[^\]]*\])?\{[^}]*(fontspec|unicode-math)/m.test(preamble) ? 'xelatex' : 'pdflatex'
    // LuaTeX documents are programs with full access, so they need the owner's trust.
    if (this.engine === 'lualatex' && this.safety().sandbox && !sandboxOk) this.engine = 'xelatex'
    return { text, preamble }
  }

  /** Load every package once and save the result, so later passes start at \begin{document}. */
  private async preset(preamble: string): Promise<string | undefined> {
    if (this.engine !== 'pdflatex' || !preamble || this.miktex) return // MiKTeX makes its shortcuts another way
    const stamp = this.presetDeps.map((f) => { try { return f + fs.statSync(f).mtimeMs } catch { return f } }).join('|')
    const key = sha(preamble + stamp)
    if (key === this.presetKey && fs.existsSync(path.join(this.dir('fast'), 'photonpre.fmt'))) return 'photonpre'
    if (key === this.badPreamble || this.presetJob) return
    this.presetJob = (async () => {
      const out = this.dir('snip')
      const r = await this.exec('pdflatex', ['-ini', '-recorder', '-interaction=nonstopmode', '-jobname=photonpre', `-output-directory=${forTex(out)}`,
        '&pdflatex', 'mylatexformat.ltx', `"${this.name}.tex"`], { timeout: 60_000 }).done
      const fmt = path.join(out, 'photonpre.fmt')
      if (r.code === 0 && fs.existsSync(fmt)) {
        this.presetDeps = (await this.readFls(path.join(out, 'photonpre.fls'))).filter((f) => within(this.project.dir, f) && pathKey(f) !== pathKey(path.join(this.project.dir, this.root)))
        await replace(fmt, path.join(this.dir('fast'), 'photonpre.fmt'))
        const st = this.presetDeps.map((f) => { try { return f + fs.statSync(f).mtimeMs } catch { return f } }).join('|')
        this.presetKey = sha(preamble + st)
      } else { this.badPreamble = key; await fsp.rm(fmt, { force: true }) }
    })().catch(() => { this.badPreamble = key }).finally(() => { this.presetJob = undefined })
  }

  private async readFls(file: string) {
    const t = await fsp.readFile(file, 'utf8').catch(() => '')
    const out = new Set<string>()
    let pwd = this.cwd
    for (const l of t.split(/\r?\n/)) {
      if (l.startsWith('PWD ')) pwd = WIN ? this.cwd : l.slice(4) // the folder it was started in. On Windows, TeX can't always write its name
      else if (l.startsWith('INPUT ')) out.add(path.resolve(pwd, l.slice(6)))
    }
    return [...out]
  }
  /** Every file TeX read for this document, used to offer the commands its packages define. */
  async inputs() {
    const a = await this.readFls(path.join(this.dir('fast'), `${this.name}.fls`))
    const b = await this.readFls(path.join(this.dir('snip'), 'photonpre.fls'))
    return [...new Set([...a, ...b])]
  }

  private async copyAux(from: string, to: string) {
    const walk = async (rel: string): Promise<void> => {
      for (const e of await fsp.readdir(path.join(from, rel), { withFileTypes: true }).catch(() => [])) {
        const p = path.join(rel, e.name)
        if (e.isDirectory()) await walk(p)
        else if (AUX.test(e.name)) {
          await fsp.mkdir(path.join(to, rel), { recursive: true })
          await fsp.copyFile(path.join(from, p), path.join(to, p))
        }
      }
    }
    await walk('')
  }
  private async auxHash(dir: string) {
    let all = ''
    const walk = async (d: string): Promise<void> => {
      for (const e of (await fsp.readdir(d, { withFileTypes: true }).catch(() => [])).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (e.isDirectory()) await walk(path.join(d, e.name))
        else if (TRACK.test(e.name)) all += e.name + sha(await fsp.readFile(path.join(d, e.name)))
      }
    }
    await walk(dir)
    return sha(all)
  }
  private async mirrorDirs(out: string) {
    const base = path.posix.dirname(this.root)
    const dirs = new Set(this.project.tree.filter((f) => f.path.endsWith('.tex')).map((f) => path.posix.dirname(f.path)))
    for (const d of dirs) {
      const r = path.posix.relative(base, d)
      if (r && !r.startsWith('..')) await fsp.mkdir(path.join(out, r), { recursive: true })
    }
  }

  private async pass(preset?: string): Promise<RunResult> {
    const F = this.dir('fast')
    await this.copyAux(this.dir('aux'), F)
    await this.clearLog('fast')
    this.had = await this.readAux(F)
    const r = await (await this.tex(F, preset, 'quick')).done
    this.passes++
    if (r.killed) { await this.wipe(F); if (this.passes < 4) this.passes = 0 } // whatever it was writing is only half there
    return r
  }
  /** Takes away what earlier runs left in a folder for the next one, apart from the finished list of sources if that's still good. */
  private async wipe(dir: string, keep = false) {
    for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const f = path.join(dir, e.name)
      if (e.isDirectory()) await this.wipe(f, keep)
      else if (keep && /\.(bbl|bcf|run\.xml)$/.test(e.name)) continue
      // Left empty rather than taken away: without one here, TeX would look for it beside the document, where another program may have left an old one.
      else if (/\.(aux|toc|lof|lot|out|nav|snm|loa|lol)$/.test(e.name)) await fsp.writeFile(f, e.name.endsWith('.aux') ? '\\relax \n' : '').catch(() => {})
      else if (AUX.test(e.name) || e.name.endsWith('.fdb_latexmk')) await fsp.rm(f, { force: true }).catch(() => {})
    }
  }
  /** Did the last pass trip over something that was written for a different set of packages? Says what, or nothing. */
  private async stale(log: string): Promise<{ why: string; sources: boolean } | undefined> {
    const bbl = await fsp.readFile(path.join(this.dir('fast'), `${this.name}.bbl`), 'utf8').catch(() => '')
    const was = writers(this.had), now = writers(await this.readAux(this.dir('fast'))), lines = [...log.matchAll(MADE)].filter((m) => m[1] !== 'bbl' || sha(bbl) !== this.faulty)
    // The first pass of all has nothing old to trip over.
    const first = !this.had.replace(/\\relax\s*/g, '').trim()
    const moved = !first && (was.biblatex !== now.biblatex || (was.natbib !== undefined && now.natbib !== undefined && was.natbib !== now.natbib))
    const sources = moved || /File '[^'\n]*\.bbl' not created by biblatex/.test(log) || lines.some((m) => m[1] === 'bbl')
    if (!sources && !lines.length && !(!first && was.links !== now.links && this.hasError(log))) return
    return { why: JSON.stringify([was, now, lines.map((m) => m[0].replace(/:\d+: /, ' '))]), sources }
  }
  private get miktex() { return WIN && isMiktex(findTool(this.engine)) }
  /** One run of TeX over the document, leaving everything in `out`. */
  private async tex(out: string, preset?: string, watch: 'quick' | 'full' = 'full'): Promise<Running> {
    const fetch = this.miktex ? await mayFetch() : undefined
    return this.exec(this.engine, [...(preset ? [`-fmt=${preset}`] : []), ...(fetch === undefined ? [] : [fetch ? '--enable-installer' : '--disable-installer']), '-recorder', '-synctex=1', '-interaction=nonstopmode', '-file-line-error',
      `-output-directory=${forTex(out)}`, `${this.name}.tex`], { watch, ...(preset ? { env: { TEXFORMATS: forTex(out) + path.delimiter } } : {}), ...(fetch ? { timeout: 600_000 } : {}) })
  }

  /** If TeX can't even start, the last log must not be taken for this one's. */
  private clearLog(k: string) { return fsp.rm(path.join(this.dir(k), `${this.name}.log`), { force: true }).catch(() => {}) }

  private async fast() {
    const id = ++this.seq
    this.started(id)
    const t0 = Date.now()
    const { preamble } = await this.source()
    await this.mirrorDirs(this.dir('fast'))
    let before = await this.auxHash(this.dir('aux'))
    const preset = await this.preset(preamble)
    let r = await this.pass(preset)
    let log = await this.log('fast')
    // A long document that's typed in while TeX reads it can be read half old and half new. The newer text is next anyway, so nobody needs to see that.
    // With a mistake that was there before, though, the page has to go on following what's typed.
    const torn = () => this.again && this.last?.ok !== false && Date.now() - t0 > 3000 && this.hasError(log) && this.torn < (this.last?.hasPdf ? 3 : 1)
    if (torn()) { this.torn++; return }
    if (preset && !r.killed && (this.hasError(log) || !log)) {
      // Make sure the shortcut isn't what broke it. If a plain run is clean, stop using it for this preamble.
      r = await this.pass()
      log = await this.log('fast')
      if (!this.hasError(log)) { this.badPreamble = this.presetKey; this.presetKey = '' }
    }
    const old = r.killed ? undefined : await this.stale(log)
    if (!old) this.cleanedFor = ''
    else if (old.why !== this.cleanedFor) { // otherwise it's been tried, and the mistake is the document's own
      this.cleanedFor = old.why
      for (const k of ['fast', 'full']) await this.wipe(this.dir(k), !old.sources)
      await patiently(() => fsp.rm(this.dir('aux'), { recursive: true, force: true })); await fsp.mkdir(this.dir('aux'), { recursive: true })
      before = await this.auxHash(this.dir('aux'))
      if (old.sources) this.cleanedAt = performance.now()
      this.passes = 0
    }
    // As many passes as it takes for the numbers and the contents to be right again before anyone sees the page.
    if (this.passes < 3 && !r.killed) {
      for (let i = 0, was = this.passes ? await this.auxHash(this.dir('fast')) : ''; i < 4 && (!this.passes || !this.again); i++) {
        r = await this.pass(preset); log = await this.log('fast')
        const now = await this.auxHash(this.dir('fast'))
        if (now === was && !r.killed) this.passes = Infinity
        if (r.killed || now === was) break
        was = now
      }
    }
    // Stopped for newer text, or for good. Neither leaves anything to show.
    if (this.stopped || (r.killed && !r.timedOut)) return
    if (torn()) { this.torn++; return }
    if (this.passes < 3 && this.again && this.last?.hasPdf) return // not yet, and newer text is next
    this.torn = 0
    this.endless = r.timedOut
    if (!r.killed && this.pace?.pages) { this.usual = this.pace; this.patience = 1 }
    this.deps = new Map((await this.readFls(path.join(this.dir('fast'), `${this.name}.fls`))).map((f) => [pathKey(f), f]))
    const clean = !this.hasError(log) && !r.timedOut
    if (/Citation [^\n]* undefined|undefined citations/.test(log) && String(cites(await this.readAux(this.dir('fast')))) !== this.cited) this.fullWanted = true
    if (clean) {
      const after = await this.auxHash(this.dir('fast'))
      if (after !== before) { this.fullWanted = true; await this.copyAux(this.dir('fast'), this.dir('aux')) }
      if (/undefined (?:citations|references)|Please \(re\)run Biber|Rerun to get/.test(log)) this.fullWanted ||= after !== before || !this.last
    }
    // The sources are being put in again from nothing. The last page is better than one with [?] in it until that's done.
    if (clean && this.last?.hasPdf && performance.now() - this.cleanedAt < 20_000 && /Citation [^\n]* undefined|undefined citations|Empty bibliography/.test(log)) { this.fullWanted = true; this.last.held = false; return }
    await this.finish(id, 'fast', r, log, Date.now() - t0)
  }
  private hasError(log: string) { return /^! |^[^\n]+?\.\w{1,5}:\d+: /m.test(log) }
  private log(k: string) { return fsp.readFile(path.join(this.dir(k), `${this.name}.log`), 'latin1').then((b) => Buffer.from(b, 'latin1').toString('utf8')).then((t) => (WIN ? t.replace(/\r\n/g, '\n') : t)).catch(() => '') }

  private async runFull() {
    if (this.busy || this.full || refusal(this.safety())) return // it may have been shared since the quick pass
    const trust = this.safety().trustRc
    const id = ++this.seq
    const t0 = Date.now()
    this.fullWanted = false
    const L = this.dir('full')
    await this.mirrorDirs(L)
    await this.copyAux(this.dir('aux'), L)
    await this.clearLog('full')
    const quick = await this.readAux(this.dir('fast')), cited = String(cites(quick))
    if (this.busy) { this.fullWanted = true; return } // newer text came while this was being got ready, and will ask again
    const engine = { pdflatex: '-pdf', xelatex: '-pdfxe', lualatex: '-pdflua' }[this.engine]!
    let r: RunResult
    const mine = turn, { promise, resolve: done } = Promise.withResolvers<void>()
    turn = mine.then(() => promise)
    const hand = process.env.PHOTON_BY_HAND === '1' || (WIN ? byHand(findTool('latexmk'), findTool('perl')) : !findTool('latexmk')), fetch = this.miktex ? await mayFetch() : undefined
    const start = () => this.exec('latexmk', [...(trust ? [] : ['-norc']), ...(trust && this.hasRc() ? [] : [engine]), '-f', '-g', '-synctex=1', '-interaction=nonstopmode', '-file-line-error',
        ...(fetch === undefined ? [] : [`-latexoption=${fetch ? '--enable-installer' : '--disable-installer'}`]), ...(ABOVE.test(quick) ? ['-e', '$bibtex_fudge = 0;'] : []), `-outdir=${forTex(L)}`, `-auxdir=${forTex(L)}`, `${this.name}.tex`], { watch: 'full', ...(fetch ? { timeout: 900_000 } : {}) })
    try {
      let stop = false
      const between = this.full = { kill: () => { stop = true }, done: mine } as unknown as Running
      await mine
      if (stop || this.stopped) { this.retry(); return }
      if (!hand) this.full = start()
      r = hand ? await this.without(L, () => stop) : await this.full!.done
      if (!r.killed && !hand && /cannot execute thin binary|binary with lipo failed/.test(r.out)) { this.full = start(); r = await this.full.done } // another program was starting biber
      // latexmk needs Perl, which can be broken or unable to open the folder. Its work can still be done.
      if (!hand && !r.killed && !stop && r.code !== 0 && !(trust && this.hasRc()) && !(await this.log('full'))) { this.full = between; r = await this.without(L, () => stop) }
    } finally { this.full = undefined; done() }
    if (this.stopped || (r.killed && !r.timedOut)) { this.retry(); return }
    const log = await this.log('full')
    this.cited = cited; this.faulty = ''
    if (!this.hasError(log)) await this.copyAux(L, this.dir('aux'))
    else if (!r.timedOut) await this.keepSources(L)
    this.cleanedAt = -Infinity
    this.endless = r.timedOut
    if (!log) { r.out ||= 'latexmk produced no log'; }
    await this.finish(id, 'full', r, log, Date.now() - t0)
    void this.countWords()
  }

  /** Stopped for newer text. If the quick passes finished while this was still waiting its turn, nothing else would ask again. */
  private retry() {
    this.fullWanted = true
    if (!this.stopped && !this.busy && !this.last?.held) this.idle()
  }
  /** A mistake in the document, or in one of its sources, shouldn't turn every citation into [?] at the next letter. What else the run wrote may have things missing. */
  private async keepSources(L: string) {
    const A = this.dir('aux'), file = `${this.name}.aux`, bbl = await fsp.readFile(path.join(L, `${this.name}.bbl`), 'utf8').catch(() => '')
    // Something left open can hide the rest of the document, and then this list is short.
    const had = new Set(cites(await this.readAux(L)))
    if (!bbl.trim() || cites(await this.readAux(A)).some((c) => !had.has(c))) return
    await fsp.writeFile(path.join(A, `${this.name}.bbl`), bbl); this.faulty = sha(bbl)
    // BibTeX's numbers are in the .aux.
    const nums = (await fsp.readFile(path.join(L, file), 'utf8').catch(() => '')).match(/^\\bibcite\{.*$/gm)
    const to = path.join(await exists(path.join(A, file)) ? A : this.dir('fast'), file), old = await fsp.readFile(to, 'utf8').catch(() => '')
    if (nums && old) await fsp.writeFile(to, `${old.replace(/^\\bibcite\{.*\n?/gm, '')}${nums.join('\n')}\n`)
  }

  /** What latexmk does, for a computer that can't run it: references, index, and as many passes as it takes to settle. */
  private async without(L: string, stopped: () => boolean): Promise<RunResult> {
    const has = (x: string) => fsp.stat(path.join(L, `${this.name}.${x}`)).then((s) => s.size > 0, () => false), none = { code: 1, out: '', timedOut: false, killed: true }
    const step = async (r: Running) => { const was = this.full; this.full = r; const d = await r.done; this.full = was; return d }
    let r = await step(await this.tex(L)), before = ''
    if (r.killed || stopped()) return r.killed ? r : none
    // BibTeX and makeindex only write beside their input, so they work in the output folder and are told where the document is.
    const aux = await this.readAux(L), above = ABOVE.test(aux), env = { BIBINPUTS: forTex(this.cwd) + path.delimiter, BSTINPUTS: forTex(this.cwd) + path.delimiter }
    for (const [cmd, args, wanted, opts] of [
      ['biber', [`--input-directory=${forTex(L)}`, `--output-directory=${forTex(L)}`, this.name], await has('bcf'), {}],
      ['bibtex', [above ? forTex(path.join(L, this.name)) : this.name], /\\bibdata\{/.test(aux), above ? { env: { ...env, TEXMFOUTPUT: forTex(L) } } : { cwd: L, env }],
      ['makeindex', [`${this.name}.idx`], await has('idx'), { cwd: L }],
    ] as const) if (wanted && findTool(cmd)) { const d = await step(this.exec(cmd, [...args], opts)); if (d.killed || stopped()) return d.killed ? d : none }
    for (let i = 0; i < 4; i++) {
      const now = await this.auxHash(L)
      if (i && now === before && !/Rerun to get|Please rerun LaTeX/.test(await this.log('full'))) break
      before = now
      r = await step(await this.tex(L))
      if (r.killed || stopped()) return r.killed ? r : none
    }
    return r
  }

  private async finish(id: number, kind: 'fast' | 'full', r: RunResult, log: string, ms: number) {
    const D = this.dir(kind)
    const pdf = path.join(D, `${this.name}.pdf`)
    const pages = +(/Output written on [^\n]*?\((\d+) pages?/.exec(log.replace(/\n/g, ' '))?.[1] ?? 0)
    const resolve = (p: string) => {
      const abs = path.resolve(this.cwd, p.replace(/^"|"$/g, ''))
      return within(this.project.dir, abs)
    }
    const diagnostics = parseLog(log, resolve, this.root)
    if (r.timedOut) diagnostics.unshift({ file: this.root, line: 1, severity: 'error', message: 'This took too long to build, so it was stopped. There may be an endless loop.' })
    if (!log && r.code !== 0 && !r.timedOut) diagnostics.unshift({ file: this.root, line: 1, severity: 'error', message: r.out.trim().split('\n').slice(-3).join(' ') || 'The build did not start.' })
    this.auxText = await this.readAux(D)
    const lacks = await this.lacks()
    if (lacks) diagnostics.push(lacks)
    // Citations still settling aren't worth a warning until the full run has had its say.
    const settling = kind === 'fast' && this.fullWanted
    this.unsure = kind === 'fast' && /undefined (?:citations|references)|Citation [^\n]* undefined|No file [^\n]*\.(?:aux|toc|bbl)/.test(log)
    const shown = settling ? diagnostics.filter((d) => d.severity === 'error') : diagnostics
    const ok = !diagnostics.some((d) => d.severity === 'error')
    const info: BuildInfo = { root: this.root, id, ok, pages, ms, kind, diagnostics: shown, hasPdf: pages > 0 && fs.existsSync(pdf), held: false, words: this.words, template: /^%\s*!(?:Photon|Galley) template = ([\w-]+)/m.exec((await this.project.read(this.root))?.slice(0, 400) ?? '')?.[1] }
    clearTimeout(this.holdTimer)
    const errors = diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join('|')
    const place = async () => {
      if (id < this.published || !info.hasPdf) return false
      const P = path.join(this.dir('pub'), String(id))
      await fsp.copyFile(pdf, P + '.pdf', fs.constants.COPYFILE_FICLONE)
      const gz = await fsp.readFile(path.join(D, `${this.name}.synctex.gz`)).catch(() => undefined)
      this.sync = gz ? parseSynctex(zlib.gunzipSync(gz).toString('utf8')) : undefined
      if (this.sync) Object.assign(this.sync, await this.lineSpacing())
      if (WIN && this.sync) rehome(this.sync, forTex(this.cwd), forTex(D))
      this.published = id
      for (const f of await fsp.readdir(this.dir('pub'))) if (+f.split('.')[0] < id - 6) await fsp.rm(path.join(this.dir('pub'), f), { force: true }).catch(() => {}) // still being read: next time
      return true
    }
    // Half-typed maths would throw the page about, so hold a broken page back until typing pauses.
    if (!ok && errors !== this.lastErrors && this.last?.hasPdf) {
      info.held = true
      const keep = path.join(this.dir('pub'), `held.pdf`)
      if (info.hasPdf) await patiently(() => fsp.copyFile(pdf, keep))
      this.holdTimer = setTimeout(async () => {
        if (this.busy || this.seq !== id) return
        this.lastErrors = errors
        const placed = await place()
        info.held = false
        this.last = { ...info, hasPdf: info.hasPdf || !!this.last?.hasPdf }
        if (placed) this.publish(info)
        if (this.safety().trustRc && this.hasRc() && !this.endless) this.idle()
      }, 2200)
    } else { this.lastErrors = errors; await place() }
    this.last = { ...info, hasPdf: info.hasPdf || !!this.last?.hasPdf }
    this.publish(info)
  }
  /** What the document asks for, from itself and any style files of its own. The page is built from a shortcut that no longer says. */
  private async lineSpacing() {
    const own = [...new Set([...this.presetDeps, ...this.deps.values()])].filter((f) => /\.(sty|cls|tex)$/i.test(f) && within(this.project.dir, f) && pathKey(f) !== pathKey(path.join(this.project.dir, this.root))).slice(0, 20)
    const more = await Promise.all(own.filter((f) => !f.endsWith('.tex') || this.presetDeps.includes(f)).map((f) => fsp.readFile(f, 'utf8').catch(() => '')))
    const src = await fsp.readFile(path.join(this.project.dir, this.root), 'utf8').catch(() => '')
    return { spacing: lineSpacing(src, more.join('\n')), plain: plainSpacing(src, more.join('\n')) }
  }
  /** A small LaTeX can come without the programs that make the list of sources, and then the page only shows [?]. */
  private async lacks(): Promise<Diagnostic | undefined> {
    const biber = /\\abx@aux@/.test(this.auxText) && !/\\bibdata\{/.test(this.auxText), tool = biber ? 'biber' : 'bibtex'
    if ((!biber && !/\\bibdata\{/.test(this.auxText)) || findTool(tool)) return
    const text = (await this.project.read(this.root)) ?? '', at = /^[^%\n]*\\(?:addbibresource|bibliography|printbibliography)\b/m.exec(text)
    return { file: this.root, line: at ? text.slice(0, at.index).split('\n').length : 1, severity: 'warning', message: `The sources can’t be added, because this computer’s LaTeX doesn’t include ${biber ? 'Biber' : 'BibTeX'}. Install ${WIN ? 'TeX Live from tug.org/texlive/windows.html' : 'MacTeX from tug.org/mactex'}, then build again.` }
  }
  private async readAux(dir: string) {
    const main = await fsp.readFile(path.join(dir, `${this.name}.aux`), 'utf8').catch(() => '')
    const parts = await Promise.all([...main.matchAll(/\\@input\{([^}]+)\}/g)].slice(0, 100).map((m) =>
      path.normalize(m[1]).startsWith('..') ? '' : fsp.readFile(path.join(dir, m[1]), 'utf8').catch(() => '')))
    return main + parts.join('\n')
  }

  pdfPath(id?: number) {
    const p = path.join(this.dir('pub'), `${id ?? this.published}.pdf`)
    return fs.existsSync(p) ? p : undefined
  }
  get publishedId() { return this.published }
  /** Is a full run on its way, with a better page than this one? */
  get settling() { return this.fullWanted || !!this.full || this.idle.pending() }
  /** A page from a quick pass that never had its references worked out. */
  get rough() { return !this.last?.ok || (this.last.kind === 'fast' && this.unsure) }
  private unsure = true

  private words?: BuildInfo['words']
  private async countWords() {
    if (!this.last || !findTool('texcount') || refusal(this.safety())) return
    // Files pulled in through the document's own macros, which texcount can't follow by itself.
    const seen = new Set(await includes(this.project, this.root))
    const extra = this.used().filter((f) => !seen.has(f) && !/(^|\/)generated\//.test(f)).map((f) => forTex(path.relative(this.cwd, path.join(this.project.dir, f))))
    const rules = path.join(this.dir('snip'), 'count.txt')
    await fsp.writeFile(rules, COUNT_RULES)
    const r = await this.exec('texcount', ['-merge', '-q', '-total', `-opt=${forTex(rules)}`, `${this.name}.tex`, ...extra], { timeout: 20_000 }).done
    const n = (re: RegExp) => +(re.exec(r.out)?.[1] ?? 0)
    if (!/Words in text/.test(r.out)) return
    const words = { text: n(/Words in text: (\d+)/), headers: n(/Words in headers: (\d+)/), other: n(/Words outside text[^:]*: (\d+)/) }
    this.words = words
    if (JSON.stringify(words) !== JSON.stringify(this.last.words)) { this.last.words = words; this.publish({ ...this.last }) }
  }

  /** Typeset just one block with real TeX, for things a browser can't draw, such as circuits and plots. */
  async snippet(code: string): Promise<Buffer | undefined> {
    const F = this.dir('fast')
    if (!this.presetKey || refusal(this.safety()) || !fs.existsSync(path.join(F, 'photonpre.fmt'))) return
    this.snippetRun?.kill()
    const S = this.dir('snip')
    const file = path.join(S, 'block.tex')
    // The first two lines are skipped by the preloaded preamble.
    await fsp.writeFile(file, `\\documentclass{article}\n\\begin{document}\n\\pagestyle{empty}\\makeatletter\\def\\@captype{figure}\\makeatother
\\setbox0\\vbox{\\hsize=\\columnwidth\\linewidth=\\hsize\\relax\n${code}\n\\par}
\\pdfpagewidth=\\wd0 \\pdfpageheight=\\dimexpr\\ht0+\\dp0+4pt\\relax \\hoffset=-1in \\voffset=-1in \\shipout\\box0\n\\end{document}\n`)
    await fsp.rm(path.join(S, 'block.pdf'), { force: true })
    const job = this.snippetRun = this.exec('pdflatex', ['-fmt=photonpre', '-interaction=nonstopmode', '-jobname=block', `-output-directory=${forTex(S)}`, WIN ? `"${forTex(file)}"` : file], { timeout: 8000, env: { TEXFORMATS: forTex(F) + path.delimiter } })
    const r = await job.done
    if (r.killed || this.hasError(r.out)) return
    return fsp.readFile(path.join(S, 'block.pdf')).catch(() => undefined)
  }

  stop() {
    this.stopped = true
    this.idle.cancel(); clearTimeout(this.holdTimer)
    this.full?.kill(); for (const r of this.runs) r.kill()
  }
}
