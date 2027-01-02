// Installs the tools Photon needs, only when the person at this computer has said yes.
// LaTeX is a private copy of TeX Live in the user's own folder, so it needs no password and touches no other installation.
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { findTool, TEX_ARCH, texDir, toolEnv, pythonDir, venvPython, withPath } from './config.ts'
import { HttpError, replace, run, type Running } from './util.ts'

/** TeX Live's own public signing keys (tex-live@tug.org), by fingerprint. Nothing is installed unless one of these signed for it. */
const KEYS: Record<string, string> = {
  'c78b82d8c79512f79cc0d7c80d5e5d9106bab6bc': '8PndcP29gimlk0S4BB6BqdaD9bTy--tlAGpzcrZxRkn9BIvfOHYl8UY_RxJKGCaIJNkygGwLpGYiXy0Aq1hZAe3teIbSg7wmDIVpfGTiDXAGcGeSS1mNCnykZ-qY2wZIkIKtthVhyZbf4dtXMDoH-9jeJRTJjnhK6SNM7JPlqt6P1kBGLCwFZIT0cBnNjitF9bR-Ya79PBx2HZu0m2ATK44HWXAE1BbHI4XFIBdQH8-GSg5_6QKVV-HOf927JJGNznJyeJNFwrLp-gp20N3mFxQ3Am962bDL0Ge0R8pt2q0wdeO6JbM0gnK1lroQjxlXMGUInZwIDzEXcR1V4DeaiQ',
  'd8f2f86057a857e42a88106a4ce1877e19438c70': 'v6J7H1MKYzozcyx5Q7HGBwxO1nw_Cg8pMYtxUDahyeuJ91-x2jV3qyhU-OGbUeoDwF1SDajhi1-6_F-8lKhdJRIYZimu0m2svlWVx4OgdDda0Vhbgxen4-elgLzXybXHrndP3DzKzlK_XRemKsvu-VaVCWxEsROmFaPwdJNa0sXbhzfrcx1uc3VKAmhim8eFMc8noxchnhwfXelYWwCylLfWgAfwRLVofeeGTIbgU3RYIji-ZlBYV_Gaa6EQAumSfkhRM1PPmlTP9Nx5IZYNqHhSr20efaECzbOdTMQYxl1ZdYC2B964voLmljRL0iphHCM7S0YmZFhhhZY2C4YG4Q',
}
const ARCH = TEX_ARCH, WIN = process.platform === 'win32'
/** Photon installs LaTeX on Windows the same way as on a Mac, with the same signature check. The “latex” job in .github/workflows/windows.yml tries it for real. If that stops working, make this false, and people are sent to TeX Live's own installer instead. */
const TRIED_ON_WINDOWS = true
const ELSEWHERE = WIN ? 'install TeX Live from tug.org/texlive/windows.html' : 'install MacTeX from tug.org/mactex'
const COMPUTER = WIN ? 'computer' : 'Mac'
/** Where TeX Live's installer keeps what Photon needs from it. On Windows it brings its own Perl, tar and xz, which Windows lacks. */
export const kit = (platform: string = process.platform) => (platform === 'win32'
  ? { file: 'install-tl.zip', xz: 'tlpkg/installer/xz/xz.exe', perl: 'tlpkg/tlperl/bin/perl.exe', extra: ['tlperl.windows', 'tlgs.windows', 'collection-wintools'] } // the installer adds these three by itself
  : { file: 'install-tl-unx.tar.gz', xz: 'tlpkg/installer/xz/xz.universal-darwin', perl: '/usr/bin/perl', extra: [] as string[] })
const KIT = kit()
/** What the TeX Live installer is asked to do. It's told to touch nothing outside its folder: no PATH, no Start menu, no file types, no administrator. */
export function profile(to: string, collections: string[], arch = ARCH): string {
  const t = to.replace(/\\/g, '/')
  return ['selected_scheme scheme-custom', `TEXDIR ${t}`, `TEXMFLOCAL ${t}/texmf-local`, `TEXMFSYSCONFIG ${t}/texmf-config`, `TEXMFSYSVAR ${t}/texmf-var`, `TEXMFHOME ${t}/texmf-local`, `TEXMFCONFIG ${t}/texmf-config`, `TEXMFVAR ${t}/texmf-var`,
    `binary_${arch} 1`, ...collections.map((c) => `${c} 1`), 'instopt_adjustpath 0', 'instopt_adjustrepo 1', 'instopt_portable 1', 'instopt_letter 0', 'instopt_write18_restricted 1', 'tlpdbopt_install_docfiles 0', 'tlpdbopt_install_srcfiles 0', 'tlpdbopt_autobackup 0', 'tlpdbopt_desktop_integration 0', 'tlpdbopt_file_assocs 0', 'tlpdbopt_post_code 1', ...(arch === 'windows' ? ['tlpdbopt_w32_multi_user 0'] : []), ''].join('\n')
}
/** Enough for every template and lesson. Anything rarer is offered when a document asks for it. */
export const BASE = ['collection-basic', 'collection-latex', 'collection-latexrecommended', 'collection-fontsrecommended', 'collection-latexextra', 'collection-mathscience', 'collection-pictures', 'collection-plaingeneric', 'collection-luatex',
  'latexmk', 'texcount', 'synctex', 'biber', 'biblatex', 'biblatex-apa', 'biblatex-mla', 'biblatex-ieee', 'biblatex-chicago', 'biblatex-nature', 'biblatex-science', 'biblatex-phys', 'biblatex-chem',
  // journal formats, about 20 MB in all
  'ieeetran', 'acmart', 'elsarticle', 'revtex', 'aastex', 'mnras', 'llncs', 'achemso', 'apa7', 'apacite', 'jmlr', 'quantumarticle', 'doublestroke', 'bbm', 'bbm-macros', 'newtx', 'libertine', 'inconsolata', 'mweights']
const BACKUP = ['https://mirrors.mit.edu/CTAN/systems/texlive/tlnet', 'https://ftp.fau.de/ctan/systems/texlive/tlnet']
const stop = (m: string) => new HttpError(502, m)

/** Checks an OpenPGP signature over `data`. Throws unless it was made by TeX Live. */
export function checkSignature(data: Buffer, armoured: string, keys = KEYS) {
  const bad = () => stop('The download isn’t signed by TeX Live, so nothing was installed. Try again later, or ' + ELSEWHERE + '.')
  const body = /-----BEGIN PGP SIGNATURE-----[^\n]*\n(?:[^\n]+\n)*\n([\s\S]*?)\n=[\w+/]{4}\s*\n-----END/.exec(armoured.replace(/\r/g, ''))?.[1]
  if (!body) throw bad()
  let b = Buffer.from(body, 'base64')
  try {
    if ((b[0] & 0xfc) !== 0x88) throw bad() // an old-style signature packet, which is what TeX Live makes
    const wide = b[0] & 3; if (wide > 1) throw bad()
    b = b.subarray(wide ? 3 : 2, wide ? 3 + b.readUInt16BE(1) : 2 + b[1])
    if (b[0] !== 4 || b[1] > 1 || b[2] !== 1) throw bad() // version 4, over a file or a text file, RSA
    const over = b[1] ? Buffer.from(data.toString('latin1').replace(/\r?\n/g, '\r\n'), 'latin1') : data // text is signed with \r\n line endings
    const hash = ({ 8: 'sha256', 9: 'sha384', 10: 'sha512' } as Record<number, string>)[b[3]]; if (!hash) throw bad()
    const n = b.readUInt16BE(4), signed = b.subarray(0, 6 + n), loose = b.readUInt16BE(6 + n)
    let by = ''
    for (let i = 6; i < 6 + n;) { const len = b[i]; if (len >= 192) throw bad(); if ((b[i + 1] & 127) === 33) by = b.subarray(i + 3, i + 1 + len).toString('hex'); i += 1 + len } // the signer's fingerprint
    const mod = Object.hasOwn(keys, by) && keys[by]; if (!mod) throw bad()
    const at = 6 + n + 2 + loose + 2, bits = b.readUInt16BE(at), sig = b.subarray(at + 2, at + 2 + ((bits + 7) >> 3))
    const tail = Buffer.alloc(6); tail[0] = 4; tail[1] = 255; tail.writeUInt32BE(signed.length, 2)
    const size = Buffer.from(mod, 'base64url').length, full = Buffer.concat([Buffer.alloc(Math.max(0, size - sig.length)), sig])
    if (!crypto.verify(hash, Buffer.concat([over, signed, tail]), crypto.createPublicKey({ key: { kty: 'RSA', n: mod, e: 'AQAB' }, format: 'jwk' }), full)) throw bad()
  } catch (e) { throw e instanceof HttpError ? e : bad() }
}
const sha512 = (b: Buffer | string) => crypto.createHash('sha512').update(b).digest('hex')

interface Pkg { name: string; deps: string[]; size: number; sum: string; files: string[] }
export function readList(text: string): Map<string, Pkg> {
  const out = new Map<string, Pkg>()
  for (const block of text.split('\n\n')) {
    const name = /^name (\S+)/m.exec(block)?.[1]; if (!name) continue
    const run = /^runfiles .*\n((?: .*\n?)*)/m.exec(block)?.[1] ?? ''
    out.set(name, { name, deps: [...block.matchAll(/^depend (\S+)/gm)].map((m) => m[1]), size: +(/^containersize (\d+)/m.exec(block)?.[1] ?? 0), sum: /^containerchecksum (\w+)/m.exec(block)?.[1] ?? '', files: run.split('\n').map((l) => l.trim().split(' ')[0]).filter(Boolean) })
  }
  return out
}
export const release = (list: Map<string, Pkg>) => list.get('00texlive.config')?.deps.find((d) => d.startsWith('release/'))?.slice(8) ?? ''
/** Everything these packages need, themselves included. */
export function closure(list: Map<string, Pkg>, wanted: string[]): Pkg[] {
  const seen = new Map<string, Pkg>(), todo = [...wanted]
  while (todo.length) { const p = list.get(todo.pop()!.replace(/\.ARCH$/, `.${ARCH}`)); if (p && !seen.has(p.name)) { seen.set(p.name, p); todo.push(...p.deps) } }
  return [...seen.values()]
}
/** The package holding a file a document asked for. */
export const owner = (list: Map<string, Pkg>, file: string) => [...list.values()].find((p) => p.files.some((f) => f.endsWith('/' + file)))?.name

/** The files a package or class loads. */
export const needs = (code: string) => [...code.replace(/(^|[^\\])%.*/g, '$1').matchAll(/\\(RequirePackage|usepackage|LoadClass|LoadClassWithOptions|RequirePackageWithOptions)\s*(?:\[[^\]]*\])?\s*\{([^}#\\]*)\}/g)]
  .flatMap((m) => m[2].split(',').map((x) => x.trim()).filter((x) => /^[\w.+-]+$/.test(x)).map((x) => x + (m[1].startsWith('LoadClass') ? '.cls' : '.sty')))

/** What a Python script may ask for, and the name it goes by on PyPI. A short list, so a misspelt import can't fetch a stranger's package. */
export const MODULES: Record<string, string> = { numpy: 'numpy', matplotlib: 'matplotlib', scipy: 'scipy', pandas: 'pandas', sympy: 'sympy', PIL: 'pillow', seaborn: 'seaborn', uncertainties: 'uncertainties', astropy: 'astropy', sklearn: 'scikit-learn', openpyxl: 'openpyxl' }

export interface Progress { what?: 'tex' | 'package' | 'python'; step: string; done: number; total: number; running: boolean; error?: string; finished?: string }
export class Setup {
  now: Progress = { step: '', done: 0, total: 0, running: false }
  private ctl?: AbortController
  private job?: Running
  constructor(private work: string) {}
  get canInstall() {
    // TeX Live's makers say not to put it in a folder with letters outside plain English, and on Windows the folder has the person's name in it.
    return process.platform === 'darwin' || (WIN && (TRIED_ON_WINDOWS || process.env.PHOTON_TEX_INSTALL === '1') && !/[^ -~]/.test(texDir()))
  }
  /** Photon only adds packages to its own LaTeX. Another one, such as MacTeX, belongs to its owner. */
  get ours() { return !!findTool('pdflatex')?.startsWith(texDir()) }
  cancel() { this.ctl?.abort(); this.job?.kill() }

  begin(what: NonNullable<Progress['what']>, go: () => Promise<string>) {
    if (this.now.running) throw new HttpError(409, 'Something is already being installed.')
    if (!this.canInstall && !(WIN && what === 'python')) throw new HttpError(400, WIN ? `Photon can’t install LaTeX on Windows yet. Please ${ELSEWHERE}. Photon finds it by itself afterwards.` : 'Photon can only install tools on a Mac.')
    const ctl = (this.ctl = new AbortController())
    this.now = { what, step: 'Starting', done: 0, total: 0, running: true }
    void go().then((finished) => { this.now = { ...this.now, running: false, finished } }, (e) => {
      if (!ctl.signal.aborted && !(e instanceof HttpError)) console.error(e)
      this.now = { ...this.now, running: false, error: ctl.signal.aborted ? 'Stopped. What’s already downloaded is kept for next time.' : e instanceof HttpError ? e.message : 'Something went wrong while installing. Try again.' }
    })
  }
  private step(step: string, total = 0) { this.now = { ...this.now, step, done: 0, total } }
  private async get(url: string, cap: number): Promise<Buffer> {
    const u = new URL(url); if (u.protocol !== 'https:') throw stop('That download address isn’t secure.')
    const r = await fetch(u, { signal: AbortSignal.any([this.ctl!.signal, AbortSignal.timeout(300_000)]) })
    if (!r.ok || !r.url.startsWith('https:')) { await r.body?.cancel(); throw new Error(`${r.status} ${url}`) }
    const parts: Uint8Array[] = []; let n = 0
    for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { if ((n += c.length) > cap) throw new Error('Too big: ' + url); parts.push(c) }
    return Buffer.concat(parts)
  }
  /** `perl` is the folder of TeX Live's own Perl, on Windows, where its scripts must use that one and no other. */
  private async exec(cmd: string, args: string[], cwd: string, onData?: (s: string) => void, perl?: string) {
    this.ctl!.signal.throwIfAborted()
    let env: NodeJS.ProcessEnv = { ...toolEnv(), LC_ALL: 'C' }; for (const k of Object.keys(env)) if (/^(TEX|TL_|PERL5|PYTHON|PIP_)/.test(k)) delete env[k]
    if (perl) env = { ...withPath(env, [path.join(perl, 'bin'), path.join(texDir(), 'bin', ARCH), ...env.PATH!.split(path.delimiter).filter((d) => d.startsWith(texDir()) || !/[\\/](texlive|miktex|tinytex|perl)[\\/]/i.test(d))], path.delimiter), PERL5LIB: path.join(perl, 'lib') }
    this.job = run(cmd, args, { cwd, env, timeout: 1200_000, onData }); const r = await this.job.done; this.job = undefined
    this.ctl!.signal.throwIfAborted()
    return r
  }

  /** TeX Live's package list, checked against its signature, and the server it came from. */
  private async list() {
    this.step('Finding a TeX Live download server')
    const near = await fetch('https://mirror.ctan.org/systems/texlive/tlnet/', { method: 'HEAD', redirect: 'manual', signal: AbortSignal.any([this.ctl!.signal, AbortSignal.timeout(15_000)]) }).then((r) => r.headers.get('location'), () => null)
    let last: unknown
    for (const from of [...(near?.startsWith('https://') ? [near.replace(/\/$/, '')] : []), ...BACKUP]) {
      try {
        const [sum, asc, xz] = await Promise.all(['tlpkg/texlive.tlpdb.sha512', 'tlpkg/texlive.tlpdb.sha512.asc', 'tlpkg/texlive.tlpdb.xz'].map((f) => this.get(`${from}/${f}`, 20e6)))
        checkSignature(sum, asc.toString())
        const file = path.join(this.work, 'list.xz'); await fsp.mkdir(this.work, { recursive: true }); await fsp.writeFile(file, xz)
        // macOS has no tool for a bare .xz file, but TeX Live's signed installer brings one.
        const own = KIT.xz, tool = [path.join(texDir(), own)].find((f) => fs.existsSync(f)) ?? path.join(await this.installer(from), own)
        await fsp.rm(path.join(this.work, 'list'), { force: true }); const r = await this.exec(tool, ['-dk', file], this.work); if (r.code !== 0) throw new Error('unpacking the list: ' + r.out)
        const text = await fsp.readFile(path.join(this.work, 'list'))
        if (sha512(text) !== sum.toString().split(/\s/)[0]) throw stop('The package list doesn’t match its signature, so nothing was installed.')
        return { from, text, list: readList(text.toString()) }
      } catch (e) { this.ctl!.signal.throwIfAborted(); last = e }
    }
    throw last instanceof HttpError ? last : stop('Couldn’t reach TeX Live. Check your internet connection and try again.')
  }
  /** TeX Live's installer, checked and unpacked. */
  private async installer(from: string) {
    const [tgz, sum, asc] = await Promise.all(['', '.sha512', '.sha512.asc'].map((x) => this.get(`${from}/${KIT.file}${x}`, 60e6)))
    checkSignature(sum, asc.toString())
    if (sha512(tgz) !== sum.toString().split(/\s/)[0]) throw stop('The TeX Live installer doesn’t match its signature, so nothing was installed.')
    const box = path.join(this.work, 'installer'); await fsp.rm(box, { recursive: true, force: true }); await fsp.mkdir(box, { recursive: true })
    await fsp.writeFile(path.join(box, KIT.file), tgz)
    // Windows has had a tar of its own since 2018, and it reads .zip files too. The signed list's .xz files are left to TeX Live's tools.
    if ((await this.exec(WIN ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar', ['-xf', KIT.file, '--strip-components', '1'], box)).code !== 0) throw stop('The TeX Live installer couldn’t be unpacked.')
    return box
  }
  /** Downloads packages into a folder laid out like a TeX Live server. Every file must match the signed list. */
  private async fetchAll(from: string, text: Buffer, pkgs: Pkg[]) {
    const repo = path.join(this.work, 'repo'), dir = path.join(repo, 'archive')
    await fsp.mkdir(dir, { recursive: true }); await fsp.mkdir(path.join(repo, 'tlpkg'), { recursive: true })
    await fsp.writeFile(path.join(repo, 'tlpkg/texlive.tlpdb'), text)
    await fsp.writeFile(path.join(repo, 'tlpkg/texlive.tlpdb.sha512'), `${sha512(text)}  texlive.tlpdb\n`)
    const want = pkgs.filter((p) => p.size && p.sum), todo = [...want]
    this.step('Downloading', want.reduce((a, p) => a + p.size, 0))
    const one = async (p: Pkg) => {
      if (!/^[\w.+-]+$/.test(p.name)) throw stop('The package list has a name Photon doesn’t understand.')
      const file = path.join(dir, `${p.name}.tar.xz`), have = await fsp.readFile(file).catch(() => undefined)
      if (!have || sha512(have) !== p.sum) for (let i = 0; ; i++) {
        try {
          const b = await this.get(`${from}/archive/${p.name}.tar.xz`, p.size + 1)
          if (sha512(b) !== p.sum) throw stop(`“${p.name}” doesn’t match TeX Live’s signed list, so nothing was installed. Try again in an hour: the server may be updating.`)
          await fsp.writeFile(file + '.part', b); await replace(file + '.part', file); break
        } catch (e) { this.ctl!.signal.throwIfAborted(); if (i >= 2) throw e instanceof HttpError ? e : stop('The download stopped partway. Try again and it carries on from there.'); await new Promise((r) => setTimeout(r, 800 * (i + 1))) }
      }
      this.now = { ...this.now, done: this.now.done + p.size }
    }
    await Promise.all(Array.from({ length: 8 }, async () => { for (let p; (p = todo.shift());) await one(p) }))
    return repo
  }

  installTex() {
    this.begin('tex', async () => {
      const to = texDir(), free = await fsp.mkdir(path.dirname(to), { recursive: true }).then(() => fsp.statfs(path.dirname(to))).then((s) => s.bavail * s.bsize)
      if (free < 2.5e9) throw new HttpError(507, `LaTeX needs about 2.5 GB free while it installs, and this ${COMPUTER} has ${(free / 1e9).toFixed(1)} GB.`)
      const { from, text, list } = await this.list(), pkgs = closure(list, [...BASE, ...KIT.extra])
      const repo = await this.fetchAll(from, text, pkgs)
      this.step('Installing', pkgs.length)
      const box = await this.installer(from)
      await fsp.rm(to, { recursive: true, force: true, maxRetries: WIN ? 8 : 0 }) // Photon's own copy, being replaced or left unfinished
      const cols = BASE.filter((b) => b.startsWith('collection-')), extra = BASE.filter((b) => !b.startsWith('collection-'))
      await fsp.writeFile(path.join(box, 'photon.profile'), profile(to, cols))
      let log = ''
      const r = await this.exec(WIN ? path.join(box, KIT.perl) : KIT.perl, ['./install-tl', '-profile', 'photon.profile', '-repository', repo, '-no-gui', '-no-interaction', '-no-continue', '-no-verify-downloads'], box, (s) => { log = (log + s).slice(-4000); const m = [...s.matchAll(/Installing \[(\d+)\/(\d+)/g)].at(-1); if (m) this.now = { ...this.now, done: +m[1], total: +m[2] }; else if (/running mktexlsr|fmtutil/.test(s)) this.now = { ...this.now, step: 'Finishing up', total: 0 } }, WIN ? path.join(box, 'tlpkg/tlperl') : undefined)
      if (r.code !== 0) { console.error(log); throw new HttpError(500, `The TeX Live installer stopped with an error. Try again, or ${ELSEWHERE}.`) }
      this.step('Adding the last pieces'); await this.tlmgr(repo, extra)
      await fsp.writeFile(path.join(to, 'photon.json'), JSON.stringify({ release: release(list), at: new Date().toISOString() }))
      if (!findTool('pdflatex')) throw new HttpError(500, 'LaTeX was installed, but Photon can’t find it. Try again.')
      await fsp.rm(this.work, { recursive: true, force: true })
      return 'LaTeX is ready.'
    })
  }
  private async tlmgr(repo: string, names: string[]) {
    const bin = path.join(texDir(), 'bin', ARCH), args = ['--repository', repo, '--verify-repo=none', 'install', ...names], perl = path.join(texDir(), 'tlpkg/tlperl')
    // On Windows tlmgr is a .bat file around this script, and .bat files read their arguments as commands.
    const r = WIN ? await this.exec(path.join(perl, 'bin/perl.exe'), [path.join(texDir(), 'texmf-dist/scripts/texlive/tlmgr.pl'), ...args], bin, undefined, perl) : await this.exec(path.join(bin, 'tlmgr'), args, bin)
    if (r.code !== 0) { console.error(r.out.slice(-3000)); throw new HttpError(500, `TeX Live couldn’t add ${names.join(', ')}.`) }
  }
  /** Adds the package that holds a file such as chessboard.sty, or a named engine. */
  addPackage(file: string) {
    if (!/^[\w.+-]{1,80}$/.test(file)) throw new HttpError(400, 'That isn’t a LaTeX file name.')
    if (!this.ours) throw new HttpError(400, 'Photon can only add packages to the LaTeX it installed itself. ' + (!WIN ? 'With MacTeX or BasicTeX, use TeX Live Utility.' : /[\\/]miktex[\\/]/i.test(findTool('pdflatex') ?? '') ? 'MiKTeX can fetch missing ones by itself: open MiKTeX Console, then Settings, and choose “Always” under package installation.' : 'With your own TeX Live, open TLShell from the Start menu.'))
    this.begin('package', async () => {
      const { from, text, list } = await this.list(), name = file === 'xelatex' ? 'collection-xetex' : owner(list, file)
      if (!name) throw new HttpError(404, `TeX Live has no file called ${file}. Check the spelling, or add the file to your project.`)
      const mine = JSON.parse(await fsp.readFile(path.join(texDir(), 'photon.json'), 'utf8')).release
      if (mine !== release(list)) throw new HttpError(409, `Your LaTeX is from ${mine} and TeX Live has moved on to ${release(list)}. Use Reinstall LaTeX in Settings first.`)
      const have = new Set((await fsp.readFile(path.join(texDir(), 'tlpkg/texlive.tlpdb'), 'utf8')).match(/^name \S+/gm)?.map((l) => l.slice(5)))
      const added: string[] = []
      // TeX Live's list leaves out many of the packages that a package loads, so read what it asks for and get those too.
      for (let next = [name], round = 0; next.length && round < 6; round++) {
        const get = closure(list, next).filter((p) => !have.has(p.name)), repo = await this.fetchAll(from, text, get)
        this.step(`Adding ${next.join(', ')}`); await this.tlmgr(repo, next)
        added.push(...next); get.forEach((p) => have.add(p.name)); next.forEach((n) => have.add(n))
        const asked = new Set<string>()
        for (const f of get.flatMap((p) => p.files).filter((f) => /\.(sty|cls)$/.test(f))) for (const x of needs(await fsp.readFile(path.join(texDir(), f.replace(/^RELOC/, 'texmf-dist')), 'latin1').catch(() => ''))) asked.add(x)
        next = [...new Set([...asked].map((x) => owner(list, x)).filter((n): n is string => !!n && !have.has(n)))]
      }
      await fsp.rm(this.work, { recursive: true, force: true })
      return `Added ${added.join(', ')}.`
    })
  }
  addModule(module: string, done: (python: string) => void) {
    const name = Object.hasOwn(MODULES, module) ? MODULES[module] : undefined
    if (!name) throw new HttpError(400, `Photon doesn’t install “${module}” for you. If it’s one of your own files, check it’s in the project.`)
    const sys = findTool('python3'); if (!sys) throw new HttpError(424, 'Python isn’t installed yet.', { need: 'python' })
    this.begin('python', async () => {
      this.step(`Adding ${name}`)
      const py = venvPython(pythonDir())
      if (!fs.existsSync(py)) { await fsp.mkdir(path.dirname(pythonDir()), { recursive: true }); const r = await this.exec(sys, ['-m', 'venv', '--system-site-packages', pythonDir()], path.dirname(pythonDir())); if (r.code !== 0) throw new HttpError(500, 'Couldn’t set up Python for Photon.') }
      const r = await this.exec(py, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--only-binary', ':all:', '--index-url', 'https://pypi.org/simple', name], pythonDir())
      if (r.code !== 0) { console.error(r.out.slice(-2000)); throw new HttpError(502, `Couldn’t add ${name}. Check your internet connection and try again.`) }
      done(py)
      return `Added ${name}. Run the script again.`
    })
  }
  /** Apple's own installer for Git and Python. macOS shows its own window and asks there. Windows has nothing like it, so people get them from their makers. */
  async apple() {
    if (WIN) throw new HttpError(400, 'Get Git from git-scm.com/downloads/win and Python from python.org/downloads, and keep the installer’s own choices. Photon finds them by itself afterwards.')
    if (!this.canInstall) throw new HttpError(400, 'Photon can only install tools on a Mac.')
    await run('/usr/bin/xcode-select', ['--install'], { cwd: '/', timeout: 15_000 }).done
  }
}
