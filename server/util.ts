import { spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import type { networkInterfaces } from 'node:os'
import path from 'node:path'

export const sha = (data: string | Buffer) => crypto.createHash('sha1').update(data).digest('hex')
export const newId = (bytes = 9) => crypto.randomBytes(bytes).toString('base64url')

export class HttpError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message) }
}

const WIN = process.platform === 'win32'
/** A virus scanner, OneDrive or a PDF viewer can hold a file open on Windows for a moment, and then it can't be replaced or moved. */
const busy = (e: unknown) => /^(EPERM|EBUSY|EACCES|ENOTEMPTY|UNKNOWN)$/.test(String((e as NodeJS.ErrnoException)?.code))
const WAITS = [10, 20, 40, 80, 160, 320, 640]
/** Does something to a file, and on Windows tries again for a second or so if another program is in the way. */
export async function patiently<T>(job: () => Promise<T>, win = WIN): Promise<T> {
  for (let i = 0; ; i++) try { return await job() } catch (e) { if (!win || i >= WAITS.length || !busy(e)) throw e; await new Promise((r) => setTimeout(r, WAITS[i])) }
}
export function patientlySync<T>(job: () => T, win = WIN): T {
  for (let i = 0; ; i++) try { return job() } catch (e) { if (!win || i >= WAITS.length || !busy(e)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, WAITS[i]) }
}
/** Put a finished file in place of the old one. */
export const replace = (from: string, to: string) => patiently(() => fsp.rename(from, to))
export const replaceSync = (from: string, to: string) => patientlySync(() => fs.renameSync(from, to))

/** One way of writing a path, so that two can be compared. Windows doesn't mind about capitals or which slash is used. */
export const pathKey = (p: string, win = WIN) => (win ? path.win32.normalize(p).replace(/(?<!:)\\+$/, '').toLowerCase() : p)
/** A file's place inside a folder, always with / between the parts, or nothing if it's somewhere else. */
export function within(dir: string, file: string, win = WIN): string | undefined {
  if (!win) return file.startsWith(dir + path.posix.sep) ? file.slice(dir.length + 1) : undefined
  // Cut by the length of the name as written: in small letters, a Turkish İ is longer than it was.
  const d = path.win32.normalize(dir).replace(/\\+$/, '') + '\\', f = path.win32.normalize(file)
  return f.slice(0, d.length).toLowerCase() === d.toLowerCase() ? f.slice(d.length).replace(/\\/g, '/') || undefined : undefined
}
/** A name as a disk that ignores capitals sees it. More than small letters: to a Mac, the Kelvin sign K is a k, and ſ is an s. */
export const fold = (name: string) => name.normalize('NFKC').toUpperCase().toLowerCase()
/**
 * What a folder's entry really is. On Windows everything OneDrive looks after is listed as a link, because Node calls every “reparse point” one.
 * Asking about the file itself gives the right answer, and real links are still links.
 */
export const kindOf = async (e: fs.Dirent, abs: string, win = WIN): Promise<fs.Dirent | fs.Stats> => (win && e.isSymbolicLink() ? fsp.lstat(abs).catch(() => e) : e)
/** The real place of a folder. Watching one by its short Windows name (C:\\Users\\ZOMLLE~1) would stop the whole app, so those are written out in full. */
export function realDir(dir: string, win = WIN): string {
  const real = fs.realpathSync(dir)
  return win && /~\d/.test(real) ? fs.realpathSync.native(real) : real
}
/** This computer's address for somebody on the same network. Windows also lists the made-up networks of WSL, Hyper-V and other virtual computers, often first. */
export function lanAddress(all: ReturnType<typeof networkInterfaces>): string {
  const real = Object.entries(all).flatMap(([name, l]) => (l ?? []).filter((i) => !i.internal && i.family === 'IPv4' && !i.address.startsWith('169.254')).map((i) => ({ at: i.address, made: /^vEthernet|virtual|vmware|vmnet|hyper-v|wsl|docker/i.test(name) })))
  return (real.find((i) => !i.made) ?? real[0])?.at ?? '127.0.0.1'
}

const RESERVED = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$) *(\..*)?$/i
/**
 * Why Windows can't keep a file under this name, in plain words, or nothing if it can. Names made on a Mac can break all of these rules.
 * It's also a matter of safety: to Windows, “latexmkrc.”, “latexmkrc::$DATA” and “LATEXM~1” are all the file latexmkrc.
 */
export function windowsName(rel: string): string | undefined {
  for (const s of rel.split('/')) {
    const bad = /[<>:"|?*\\]/.exec(s)?.[0]
    if (bad) return `Windows doesn’t allow ${bad} in a file name (“${s}”).`
    if (/[\u0000-\u001f]/.test(s)) return 'That name has a character in it that can’t be typed, which Windows doesn’t allow.'
    if (RESERVED.test(s)) return `Windows keeps the name “${s.split('.')[0]}” for itself, so “${s}” can’t be used. Try another name.`
    if (/[. ]$/.test(s) && !/^\.\.?$/.test(s)) return `On Windows a name can’t end in a ${s.endsWith('.') ? 'full stop' : 'space'} (“${s}”).`
    if (/^[^.]{1,6}~\d+(\.[^.]{0,3})?$/.test(s)) return `“${s}” looks like one of Windows’s own short names. Try another name.`
  }
}
/** A name for a folder made from what somebody called their document. */
export function safeName(name: string, win = WIN): string {
  let n = name.replace(/[/\\:\0]/g, '-').replace(/^\.+/, '')
  if (win) { n = n.replace(/[<>"|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, ''); if (n && windowsName(n)) n = `_${n.replace(/~/g, '-')}` }
  return n
}

export const exists = (p: string) => fsp.access(p).then(() => true, () => false)

/** Write JSON so a crash can never leave a half-written file behind. `keep` also leaves the one before it there, as a .bak: that one has long been on the disk, where a power cut can't harm it. */
export function writeJson(file: string, value: unknown, keep = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 })
  if (keep && fs.existsSync(file)) replaceSync(file, `${file}.bak`)
  replaceSync(tmp, file)
}
/** A file of Photon's own that was cut short, by a full disk say, is put aside so that it doesn't stop anything from starting. */
export function putAside(file: string) { try { replaceSync(file, `${file}.damaged-${Date.now()}`) } catch (e) { console.error(e) } }
export function readJson<T>(file: string, fallback: T): T {
  for (const f of [file, `${file}.bak`]) {
    let raw: string
    try { raw = patientlySync(() => fs.readFileSync(f, 'utf8')) } catch { continue }
    try { const v = JSON.parse(raw); if (v && typeof v === 'object') return v as T } catch { /* damaged */ }
    putAside(f)
  }
  return fallback
}

/** Clean a project-relative path, refusing anything that could leave the project. */
export function cleanRel(rel: unknown, win = WIN): string {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || rel.includes('\\')) throw new HttpError(400, 'That file name is not valid.')
  const n = path.posix.normalize(rel)
  if (n === '.' || path.posix.isAbsolute(n) || n.split('/').includes('..')) throw new HttpError(400, 'That path is outside the project.')
  const clean = n.replace(/\/$/, ''), why = win && windowsName(clean)
  if (why) throw new HttpError(400, why)
  return clean
}

export interface RunResult { code: number | null; out: string; timedOut: boolean; killed: boolean }
export interface Running { child: ChildProcess; done: Promise<RunResult>; kill: () => void }

/**
 * What to start for a program. Windows can't start a .bat or .cmd by itself: cmd.exe has to read it, and it reads the arguments too, as commands.
 * Quoting doesn't make that safe, so anything cmd.exe could take as more than plain text is refused.
 */
export function launch(cmd: string, args: string[], win = WIN, shell = process.env.ComSpec ?? 'C:\\Windows\\System32\\cmd.exe'): { cmd: string; args: string[]; verbatim?: true } {
  if (!win || !/\.(bat|cmd)$/i.test(cmd)) return { cmd, args }
  if ([cmd, ...args].some((a) => /["%!^&|<>\r\n]/.test(a))) throw new HttpError(400, 'That program can’t be given a name with any of these characters in it: " % ! ^ & | < >')
  return { cmd: shell, args: ['/d', '/s', '/c', `"${[cmd, ...args].map((a) => `"${a.replace(/\\+$/, '$&$&')}"`).join(' ')}"`], verbatim: true }
}
/** Windows has no process groups. Its own taskkill stops a program and everything that program started. */
export const killTree = (pid: number, root = process.env.SystemRoot ?? 'C:\\Windows'): [string, string[]] => [path.win32.join(root, 'System32', 'taskkill.exe'), ['/pid', String(pid), '/t', '/f']]

/** Run a program in its own process group, so that stopping it also stops anything it started. */
export function run(cmd: string, args: string[], opts: {
  cwd: string; env?: NodeJS.ProcessEnv; timeout?: number; uid?: number; input?: string; onData?: (s: string) => void; maxOut?: number
}): Running {
  const go = launch(cmd, args)
  const child = spawn(go.cmd, go.args, {
    // On Windows, “detached” would give every program a black window of its own.
    cwd: opts.cwd, env: opts.env ?? process.env, detached: !WIN, windowsHide: true, windowsVerbatimArguments: go.verbatim, stdio: ['pipe', 'pipe', 'pipe'],
    ...(opts.uid ? { uid: opts.uid, gid: opts.uid } : {}),
  })
  const chunks: string[] = []
  let size = 0, timedOut = false, killed = false
  const max = opts.maxOut ?? 8e6
  const kill = () => {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return
    killed = true
    if (WIN) {
      // Detached, because Windows ends whatever else Photon started the moment Photon closes, and this has to finish its work first.
      const k = spawn(...killTree(child.pid), { detached: true, windowsHide: true, stdio: 'ignore' }), last = () => { if (child.exitCode === null) child.kill() }
      k.unref(); k.on('error', last); k.on('exit', (code) => { if (code) last() })
      return
    }
    try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
  }
  const timer = opts.timeout ? setTimeout(() => { timedOut = true; kill() }, opts.timeout) : undefined
  for (const s of [child.stdout!, child.stderr!]) {
    s.setEncoding('utf8')
    s.on('data', (d: string) => { if (size < max) { chunks.push(d); size += d.length } opts.onData?.(d) })
  }
  child.stdin!.on('error', () => {})
  child.stdin!.end(opts.input ?? '')
  const done = new Promise<RunResult>((resolve) => {
    let finished = false
    const finish = (code: number | null, extra = '') => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      const out = chunks.join('') + extra
      resolve({ code, out: WIN ? out.replace(/\r\n/g, '\n') : out, timedOut, killed })
    }
    child.on('error', (e) => finish(-1, `\n${e.message}`))
    child.on('close', (code) => finish(code))
    // Something it started can outlive it and keep its output open, and then “close” never comes.
    if (WIN) child.on('exit', (code) => { if (killed) setTimeout(() => finish(code), 2000) })
  })
  return { child, done, kill }
}

export function debounce(fn: () => void, wait: number, maxWait = Infinity) {
  let timer: NodeJS.Timeout | undefined, first = 0
  const fire = () => { clearTimeout(timer); timer = undefined; first = 0; fn() }
  const call = () => {
    const now = Date.now()
    first ||= now
    clearTimeout(timer)
    timer = setTimeout(fire, Math.max(0, Math.min(wait, first + maxWait - now)))
  }
  call.flush = () => { if (timer) fire() }
  call.cancel = () => { clearTimeout(timer); timer = undefined; first = 0 }
  call.pending = () => !!timer
  return call
}

/** Work handed to the same queue runs strictly one after another. */
export function queue() {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const p = tail.then(job, job)
    tail = p.catch(() => {})
    return p
  }
}

/** What the system calls the person using this computer, to look for in a document that should have no name in it. */
export async function fullName(platform: string = process.platform): Promise<string> {
  const ask = (cmd: string, args: string[]) => run(cmd, args, { cwd: path.parse(process.cwd()).root, timeout: 3000 }).done.then((r) => (r.code === 0 ? r.out : ''))
  if (platform === 'darwin') return (await ask('/usr/bin/id', ['-F'])).trim()
  if (platform !== 'win32') return ''
  // The name on the sign-in screen.
  return shownName(await ask(path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'), ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Authentication\\LogonUI', '/v', 'LastLoggedOnDisplayName']))
}
export const shownName = (said: string) => /LastLoggedOnDisplayName\s+REG_SZ\s+(.+)/.exec(said)?.[1].trim() ?? ''
