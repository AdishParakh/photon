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
import { parseSynctex, type SyncMap } from './synctex.ts'
import { parseLog, type Diagnostic } from './texlog.ts'
import { debounce, HttpError, run, sha, type Running, type RunResult } from './util.ts'

/** Full builds take turns: they're heavy, and two copies of biber starting together break each other on a Mac. */
let turn: Promise<unknown> = Promise.resolve()

export interface Safety {
  /** Lock TeX into the project folder: on whenever anyone but the owner can edit. */
  sandbox: boolean
  /** Let the project's own latexmkrc run (it is a program). Only for the owner's own folders. */
  trustRc: boolean
  uid?: number
}
export interface BuildInfo {
  root: string; id: number; ok: boolean; pages: number; ms: number; kind: 'fast' | 'full'
  diagnostics: Diagnostic[]; hasPdf: boolean; held: boolean; words?: { text: number; headers: number; other: number }; template?: string
}

const AUX = /\.(aux|bbl|toc|lof|lot|out|bcf|run\.xml|ind|gls|acr|glo|idx|nav|snm|loa|lol)$/
const TRACK = /\.(aux|toc|lof|lot|out|bcf|idx|glo)$/

const sandboxOk = process.platform === 'darwin' && fs.existsSync('/usr/bin/sandbox-exec')
/** Is there a way to lock TeX in on this machine? Without one, a shared server refuses to start. */
export const canIsolate = () => sandboxOk || (process.platform === 'linux' && process.getuid?.() === 0)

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
  private deps = new Set<string>()
  private presetDeps: string[] = []
  private badPreamble = ''
  private presetKey = ''
  private presetJob?: Promise<void>
  private lastErrors = ''
  private holdTimer?: NodeJS.Timeout
  private snippetRun?: Running
  private engine = 'pdflatex'
  sync?: SyncMap
  last?: BuildInfo
  auxText = ''
  private idle = debounce(() => { void this.runFull() }, 1300)

  constructor(private project: Project, public root: string, cacheDir: string, private safety: () => Safety, private publish: (b: BuildInfo) => void, private started: (id: number) => void) {
    this.cache = path.join(cacheDir, sha(project.meta.id).slice(0, 12), sha(root).slice(0, 12))
    this.name = path.posix.basename(root).replace(/\.tex$/i, '')
    this.cwd = path.join(project.dir, path.posix.dirname(root))
    for (const d of ['fast', 'full', 'aux', 'pub', 'snip']) fs.mkdirSync(path.join(this.cache, d), { recursive: true })
    this.cache = fs.realpathSync(this.cache)
  }
  private dir(k: string) { return path.join(this.cache, k) }

  affects(rel: string) {
    if (/\.(aux|log|synctex\.gz|fls|fdb_latexmk|out|toc|bbl|blg|bcf)$/.test(rel)) return false
    const abs = path.join(this.project.dir, rel)
    if (rel === this.root || this.deps.has(abs) || this.presetDeps.includes(abs)) return true
    // After an error, a file that was missing may just have turned up.
    return !this.deps.size || (!!this.last && !this.last.ok && /\.(tex|bib|sty|cls|png|jpe?g|pdf|eps|csv|dat)$/i.test(rel))
  }
  trigger(rel?: string) {
    if (rel && /\.(bib|bst|bbx|cbx)$/.test(rel) || (rel && isRc(rel))) this.fullWanted = true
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
  used() { return [...this.deps].map((f) => this.project.rel(f)).filter((r): r is string => !!r && r.endsWith('.tex')) }

  private async loop() {
    this.busy = true
    try {
      await this.seed()
      do { this.again = false; await this.fast() } while (this.again)
    } catch (e) {
      if (e instanceof HttpError && e.extra.need) { this.publish((this.last = { root: this.root, id: ++this.seq, ok: false, pages: 0, ms: 0, kind: 'fast', diagnostics: e.extra.need === 'tex' ? [] : [{ file: this.root, line: 1, severity: 'error', message: e.message }], hasPdf: false, held: false })); return }
      console.error('build failed', e)
    } finally { this.busy = false }
    // A page held back for an error gets its say first. A full run would only hit the same error, slowly.
    if (this.last?.held) return
    this.settle()
  }
  private settle() {
    void this.countWords()
    if (this.fullWanted || (this.safety().trustRc && this.hasRc())) this.idle()
  }
  private hasRc() { return ['latexmkrc', '.latexmkrc'].some((f) => fs.existsSync(path.join(this.cwd, f))) }

  private exec(cmd: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeout?: number } = {}): Running {
    const s = this.safety()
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
    return run(c, a, { cwd: opts.cwd ?? this.cwd, env, timeout: opts.timeout ?? 90_000, uid: s.uid })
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
    if (this.engine !== 'pdflatex' || !preamble) return
    const stamp = this.presetDeps.map((f) => { try { return f + fs.statSync(f).mtimeMs } catch { return f } }).join('|')
    const key = sha(preamble + stamp)
    if (key === this.presetKey && fs.existsSync(path.join(this.dir('fast'), 'photonpre.fmt'))) return 'photonpre'
    if (key === this.badPreamble || this.presetJob) return
    this.presetJob = (async () => {
      const out = this.dir('snip')
      const r = await this.exec('pdflatex', ['-ini', '-recorder', '-interaction=nonstopmode', '-jobname=photonpre', `-output-directory=${out}`,
        '&pdflatex', 'mylatexformat.ltx', `"${this.name}.tex"`], { timeout: 60_000 }).done
      const fmt = path.join(out, 'photonpre.fmt')
      if (r.code === 0 && fs.existsSync(fmt)) {
        this.presetDeps = (await this.readFls(path.join(out, 'photonpre.fls'))).filter((f) => f.startsWith(this.project.dir) && f !== path.join(this.project.dir, this.root))
        await fsp.rename(fmt, path.join(this.dir('fast'), 'photonpre.fmt'))
        const st = this.presetDeps.map((f) => { try { return f + fs.statSync(f).mtimeMs } catch { return f } }).join('|')
        this.presetKey = sha(preamble + st)
      } else { this.badPreamble = key; await fsp.rm(fmt, { force: true }) }
    })().catch(() => { this.badPreamble = key }).finally(() => { this.presetJob = undefined })
  }

  private async readFls(file: string) {
    const t = await fsp.readFile(file, 'utf8').catch(() => '')
    const out = new Set<string>()
    let pwd = this.cwd
    for (const l of t.split('\n')) {
      if (l.startsWith('PWD ')) pwd = l.slice(4)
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
    return this.exec(this.engine, [...(preset ? [`-fmt=${preset}`] : []), '-recorder', '-synctex=1', '-interaction=nonstopmode', '-file-line-error',
      `-output-directory=${F}`, `${this.name}.tex`], preset ? { env: { TEXFORMATS: `${F}:` } } : {}).done
  }

  private async fast() {
    const id = ++this.seq
    this.started(id)
    const t0 = Date.now()
    const { preamble } = await this.source()
    await this.mirrorDirs(this.dir('fast'))
    const before = await this.auxHash(this.dir('aux'))
    const preset = await this.preset(preamble)
    let r = await this.pass(preset)
    let log = await this.log('fast')
    if (preset && this.hasError(log)) {
      // Make sure the shortcut isn't what broke it. If a plain run is clean, stop using it for this preamble.
      r = await this.pass()
      log = await this.log('fast')
      if (!this.hasError(log)) { this.badPreamble = this.presetKey; this.presetKey = '' }
    }
    this.deps = new Set(await this.readFls(path.join(this.dir('fast'), `${this.name}.fls`)))
    const clean = !this.hasError(log) && !r.timedOut
    if (clean) {
      const after = await this.auxHash(this.dir('fast'))
      if (after !== before) { this.fullWanted = true; await this.copyAux(this.dir('fast'), this.dir('aux')) }
      if (/undefined (?:citations|references)|Please \(re\)run Biber|Rerun to get/.test(log)) this.fullWanted ||= after !== before || !this.last
    }
    await this.finish(id, 'fast', r, log, Date.now() - t0)
  }
  private hasError(log: string) { return /^! |^[^\n]+?\.\w{1,5}:\d+: /m.test(log) }
  private log(k: string) { return fsp.readFile(path.join(this.dir(k), `${this.name}.log`), 'latin1').then((b) => Buffer.from(b, 'latin1').toString('utf8')).catch(() => '') }

  private async runFull() {
    if (this.busy || this.full) return
    const trust = this.safety().trustRc
    const id = ++this.seq
    const t0 = Date.now()
    this.fullWanted = false
    const L = this.dir('full')
    await this.mirrorDirs(L)
    await this.copyAux(this.dir('aux'), L)
    const engine = { pdflatex: '-pdf', xelatex: '-pdfxe', lualatex: '-pdflua' }[this.engine]!
    let r: RunResult
    const mine = turn, { promise, resolve: done } = Promise.withResolvers<void>()
    turn = mine.then(() => promise)
    const start = () => this.exec('latexmk', [...(trust ? [] : ['-norc']), ...(trust && this.hasRc() ? [] : [engine]), '-f', '-g', '-synctex=1', '-interaction=nonstopmode', '-file-line-error',
        `-outdir=${L}`, `-auxdir=${L}`, `${this.name}.tex`], { timeout: 180_000 })
    try {
      let stop = false
      this.full = { kill: () => { stop = true }, done: mine } as unknown as Running
      await mine
      if (stop) { this.fullWanted = true; return }
      this.full = start()
      r = await this.full.done
      if (!r.killed && /cannot execute thin binary|binary with lipo failed/.test(r.out)) { this.full = start(); r = await this.full.done } // another program was starting biber
    } finally { this.full = undefined; done() }
    if (r.killed && !r.timedOut) { this.fullWanted = true; return }
    const log = await this.log('full')
    if (!this.hasError(log)) await this.copyAux(L, this.dir('aux'))
    if (!log) { r.out ||= 'latexmk produced no log'; }
    await this.finish(id, 'full', r, log, Date.now() - t0)
    void this.countWords()
  }

  private async finish(id: number, kind: 'fast' | 'full', r: RunResult, log: string, ms: number) {
    const D = this.dir(kind)
    const pdf = path.join(D, `${this.name}.pdf`)
    const pages = +(/Output written on [^\n]*?\((\d+) pages?/.exec(log.replace(/\n/g, ' '))?.[1] ?? 0)
    const resolve = (p: string) => {
      const abs = path.resolve(this.cwd, p.replace(/^"|"$/g, ''))
      return this.project.rel(abs)
    }
    const diagnostics = parseLog(log, resolve, this.root)
    if (r.timedOut) diagnostics.unshift({ file: this.root, line: 1, severity: 'error', message: 'This took too long to build, so it was stopped. There may be an endless loop.' })
    if (!log && r.code !== 0) diagnostics.unshift({ file: this.root, line: 1, severity: 'error', message: r.out.trim().split('\n').slice(-3).join(' ') || 'The build did not start.' })
    // Citations still settling aren't worth a warning until the full run has had its say.
    const settling = kind === 'fast' && this.fullWanted
    const shown = settling ? diagnostics.filter((d) => d.severity === 'error') : diagnostics
    const ok = !diagnostics.some((d) => d.severity === 'error')
    const info: BuildInfo = { root: this.root, id, ok, pages, ms, kind, diagnostics: shown, hasPdf: pages > 0, held: false, words: this.words, template: /^%\s*!(?:Photon|Galley) template = ([\w-]+)/m.exec((await this.project.read(this.root))?.slice(0, 400) ?? '')?.[1] }
    clearTimeout(this.holdTimer)
    const errors = diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join('|')
    const place = async () => {
      if (id < this.published || !info.hasPdf) return false
      const P = path.join(this.dir('pub'), String(id))
      await fsp.copyFile(pdf, P + '.pdf', fs.constants.COPYFILE_FICLONE)
      const gz = await fsp.readFile(path.join(D, `${this.name}.synctex.gz`)).catch(() => undefined)
      this.sync = gz ? parseSynctex(zlib.gunzipSync(gz).toString('utf8')) : undefined
      this.published = id
      for (const f of await fsp.readdir(this.dir('pub'))) if (+f.split('.')[0] < id - 6) await fsp.rm(path.join(this.dir('pub'), f), { force: true })
      return true
    }
    this.auxText = await this.readAux(D)
    // Half-typed maths would throw the page about, so hold a broken page back until typing pauses.
    if (!ok && errors !== this.lastErrors && this.last?.hasPdf) {
      info.held = true
      const keep = path.join(this.dir('pub'), `held.pdf`)
      if (info.hasPdf) await fsp.copyFile(pdf, keep)
      this.holdTimer = setTimeout(async () => {
        if (this.busy || this.seq !== id) return
        this.lastErrors = errors
        const placed = await place()
        info.held = false
        this.last = { ...info, hasPdf: info.hasPdf || !!this.last?.hasPdf }
        if (placed) this.publish(info)
        if (this.safety().trustRc && this.hasRc()) this.idle()
      }, 2200)
    } else { this.lastErrors = errors; await place() }
    this.last = { ...info, hasPdf: info.hasPdf || !!this.last?.hasPdf }
    this.publish(info)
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

  private words?: BuildInfo['words']
  private async countWords() {
    if (!this.last || !findTool('texcount')) return
    // Files pulled in through the document's own macros, which texcount can't follow by itself.
    const seen = new Set(await includes(this.project, this.root))
    const extra = this.used().filter((f) => !seen.has(f) && !/(^|\/)generated\//.test(f)).map((f) => path.relative(this.cwd, path.join(this.project.dir, f)))
    const rules = path.join(this.dir('snip'), 'count.txt')
    await fsp.writeFile(rules, COUNT_RULES)
    const r = await this.exec('texcount', ['-merge', '-q', '-total', `-opt=${rules}`, `${this.name}.tex`, ...extra], { timeout: 20_000 }).done
    const n = (re: RegExp) => +(re.exec(r.out)?.[1] ?? 0)
    if (!/Words in text/.test(r.out)) return
    const words = { text: n(/Words in text: (\d+)/), headers: n(/Words in headers: (\d+)/), other: n(/Words outside text[^:]*: (\d+)/) }
    this.words = words
    if (JSON.stringify(words) !== JSON.stringify(this.last.words)) { this.last.words = words; this.publish({ ...this.last }) }
  }

  /** Typeset just one block with real TeX, for things a browser can't draw, such as circuits and plots. */
  async snippet(code: string): Promise<Buffer | undefined> {
    const F = this.dir('fast')
    if (!this.presetKey || !fs.existsSync(path.join(F, 'photonpre.fmt'))) return
    this.snippetRun?.kill()
    const S = this.dir('snip')
    const file = path.join(S, 'block.tex')
    // The first two lines are skipped by the preloaded preamble.
    await fsp.writeFile(file, `\\documentclass{article}\n\\begin{document}\n\\pagestyle{empty}\\makeatletter\\def\\@captype{figure}\\makeatother
\\setbox0\\vbox{\\hsize=\\columnwidth\\linewidth=\\hsize\\relax\n${code}\n\\par}
\\pdfpagewidth=\\wd0 \\pdfpageheight=\\dimexpr\\ht0+\\dp0+4pt\\relax \\hoffset=-1in \\voffset=-1in \\shipout\\box0\n\\end{document}\n`)
    await fsp.rm(path.join(S, 'block.pdf'), { force: true })
    const job = this.snippetRun = this.exec('pdflatex', ['-fmt=photonpre', '-interaction=nonstopmode', '-jobname=block', `-output-directory=${S}`, file], { timeout: 8000, env: { TEXFORMATS: `${F}:` } })
    const r = await job.done
    if (r.killed || this.hasError(r.out)) return
    return fsp.readFile(path.join(S, 'block.pdf')).catch(() => undefined)
  }

  stop() {
    this.idle.cancel(); clearTimeout(this.holdTimer)
    this.full?.kill(); this.snippetRun?.kill()
  }
}
