import { spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

export const sha = (data: string | Buffer) => crypto.createHash('sha1').update(data).digest('hex')
export const newId = (bytes = 9) => crypto.randomBytes(bytes).toString('base64url')

export class HttpError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message) }
}

export const exists = (p: string) => fsp.access(p).then(() => true, () => false)

/** Write JSON so a crash can never leave a half-written file behind. */
export function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 })
  fs.renameSync(tmp, file)
}
export function readJson<T>(file: string, fallback: T): T {
  let raw: string
  try { raw = fs.readFileSync(file, 'utf8') } catch { return fallback }
  return JSON.parse(raw) as T
}

/** Clean a project-relative path, refusing anything that could leave the project. */
export function cleanRel(rel: unknown): string {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || rel.includes('\\')) throw new HttpError(400, 'That file name is not valid.')
  const n = path.posix.normalize(rel)
  if (n === '.' || path.posix.isAbsolute(n) || n.split('/').includes('..')) throw new HttpError(400, 'That path is outside the project.')
  return n.replace(/\/$/, '')
}

export interface RunResult { code: number | null; out: string; timedOut: boolean; killed: boolean }
export interface Running { child: ChildProcess; done: Promise<RunResult>; kill: () => void }

/** Run a program in its own process group, so that stopping it also stops anything it started. */
export function run(cmd: string, args: string[], opts: {
  cwd: string; env?: NodeJS.ProcessEnv; timeout?: number; uid?: number; input?: string; onData?: (s: string) => void; maxOut?: number
}): Running {
  const child = spawn(cmd, args, {
    cwd: opts.cwd, env: opts.env ?? process.env, detached: true, stdio: ['pipe', 'pipe', 'pipe'],
    ...(opts.uid ? { uid: opts.uid, gid: opts.uid } : {}),
  })
  const chunks: string[] = []
  let size = 0, timedOut = false, killed = false
  const max = opts.maxOut ?? 8e6
  const kill = () => {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return
    killed = true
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
      resolve({ code, out: chunks.join('') + extra, timedOut, killed })
    }
    child.on('error', (e) => finish(-1, `\n${e.message}`))
    child.on('close', (code) => finish(code))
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
