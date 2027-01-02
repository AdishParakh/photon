// Putting a new Photon in place of this one. Neither Apple's nor Microsoft's own way works without a paid certificate, so this is Photon's own:
// fetch it quietly, make sure the person who makes Photon signed it, unpack it beside this one, and swap the two once Photon has closed.
import { execFile, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Reader } from './reader.ts'
import { readJson, writeJson } from './util.ts'

/** The public half of the key every release is signed with. Only the maker of Photon has the other half, so nobody else can send an update, not even from GitHub. */
export const UPDATE_KEY = 'MCowBQYDK2VwAyEABabf+M8YS8BlsC3dP9Gf++2hrfu0Ylre+ABjSPW7vbs='
export const SIGNED = 'photon-update.json'
interface Release { version: string; files: Record<string, { bytes: number; sha256: string }> }
/** What the release holds, if the signature is right. `text` is signed as it stands, so there's no doubt about what was. */
export function signedBy(key: string, raw: string): Release | undefined {
  try {
    const { signed, signature } = JSON.parse(raw) as { signed: string; signature: string }
    if (!key || typeof signed !== 'string' || !crypto.verify(null, Buffer.from(signed), { key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' }, Buffer.from(signature, 'base64'))) return
    return JSON.parse(signed) as Release
  } catch { return }
}

/** Where the app is, and where a new one can be unpacked: near enough that swapping them is only a change of names. */
export interface Place { app: string; stage: string; /** What to start afterwards, seen from `app`. */ exe: string }
/** The app's own place, or nothing if it can't be changed there: run straight from a download or a disk image, or kept where this person may not write. */
export function placeOf(execPath: string, data: string, platform: string = process.platform): Place | undefined {
  try {
    if (platform === 'darwin') {
      const app = /^(.*\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath)?.[1]
      if (!app || /\/AppTranslocation\/|^\/Volumes\//.test(app)) return
      fs.accessSync(path.dirname(app), fs.constants.W_OK); fs.accessSync(app, fs.constants.W_OK)
      return { app, stage: path.join(data, 'update'), exe: path.relative(app, execPath) }
    }
    if (platform !== 'win32' || path.basename(execPath).toLowerCase() !== 'photon.exe') return
    const app = path.dirname(execPath), stage = path.join(app, '.update')
    fs.mkdirSync(stage, { recursive: true }); fs.writeFileSync(path.join(stage, 'try'), ''); fs.rmSync(path.join(stage, 'try')) // on Windows only trying tells
    return { app, stage, exe: 'Photon.exe' }
  } catch { return }
}

const exec = (cmd: string, args: string[]) => new Promise<void>((ok, no) => execFile(cmd, args, { timeout: 600_000, windowsHide: true }, (e) => (e ? no(e) : ok())))
export class Installer {
  /** The version that's unpacked and waiting. */
  ready?: string
  busy?: string
  private loader?: Reader
  constructor(private place: Place, private mine: string, private later: (a: string, b: string) => boolean, private key = UPDATE_KEY, private get: typeof fetch = fetch) {
    const was = readJson<{ version?: string }>(this.at('ready.json'), {}).version
    if (was && later(was, mine) && fs.existsSync(path.join(this.fresh(), place.exe))) this.ready = was
    // Everything else is left over, such as the version before this one. If Windows still holds on to it, next time will do.
    else { this.tidy(); setTimeout(() => { if (!this.busy && !this.ready) this.tidy() }, 60_000).unref() }
  }
  private tidy() { if (fs.existsSync(this.place.stage)) for (const f of fs.readdirSync(this.place.stage)) if (!/\.part$|^((result|tries)\.json|log\.txt)$/.test(f)) this.wipe(f) }
  private at(...p: string[]) { return path.join(this.place.stage, ...p) }
  private fresh() { return this.at('new') }
  private wipe(f: string) { const was = process.noAsar; process.noAsar = true; try { fs.rmSync(this.at(f), { recursive: true, force: true, maxRetries: 3 }) } catch { /* next time */ } finally { process.noAsar = was } }
  /** How the last swap went, said once. */
  result(): { ok: boolean; version: string } | undefined { const r = readJson<{ ok: boolean; version: string } | undefined>(this.at('result.json'), undefined); this.wipe('result.json'); return r }
  /** Two failures in a row, and the person had better do it by hand. */
  givenUp(version: string) { const t = readJson<{ version?: string; n?: number }>(this.at('tries.json'), {}); return t.version === version && (t.n ?? 0) >= 2 }

  /** Fetch, check and unpack. True once it's ready. Cut short, it carries on from there the next time. */
  async prepare(version: string, signed: string, zip: { name: string; url: string }): Promise<boolean> {
    if (this.ready === version) return true
    if (this.busy) return false
    this.busy = version
    try {
      const r = await this.get(signed, { signal: AbortSignal.timeout(30_000) }); if (!r.ok) throw new Error(`${r.status} ${signed}`)
      const raw = await r.text(), says = raw.length < 20_000 ? signedBy(this.key, raw) : undefined, file = says?.files?.[zip.name]
      // An old release, signed in its day, mustn't be passed off as a new one either.
      if (!says || says.version !== version || !this.later(version, this.mine) || !file || !/^[0-9a-f]{64}$/.test(file.sha256) || !(file.bytes > 0)) throw new Error('This update isn’t signed by the maker of Photon.')
      await fsp.mkdir(this.place.stage, { recursive: true })
      const room = await fsp.statfs(this.place.stage).then((s) => s.bavail * s.bsize, () => Infinity); if (room < file.bytes * 5) throw new Error('Not enough room to update.')
      const name = `${file.sha256.slice(0, 16)}.zip`
      for (const f of await fsp.readdir(this.place.stage)) if (/\.zip(\.part)?$/.test(f) && !f.startsWith(name)) this.wipe(f)
      const load = (this.loader = new Reader(this.place.stage, '', [{ name, url: zip.url, bytes: file.bytes, sha256: file.sha256 }], this.get)); load.fetch()
      while (load.state().running) await new Promise((k) => setTimeout(k, 300))
      if (!load.ready) throw new Error(load.state().error ?? 'stopped')
      this.ready = undefined; this.wipe('ready.json'); this.wipe('new'); this.wipe('open'); await fsp.mkdir(this.at('open'))
      if (process.platform === 'win32') await exec(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', this.at(name), '-C', this.at('open')])
      else await exec('/usr/bin/ditto', ['-x', '-k', this.at(name), this.at('open')])
      const top = (await fsp.readdir(this.at('open'), { withFileTypes: true })).filter((e) => e.isDirectory() && !e.name.startsWith('_')), inside = this.at('open', top[0]?.name ?? '', ...(process.platform === 'darwin' ? ['Photon.app'] : []))
      if (top.length !== 1 || !fs.existsSync(path.join(inside, this.place.exe))) throw new Error('The update isn’t laid out as it should be.')
      if (process.platform === 'darwin') await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', inside])
      await fsp.rename(inside, this.fresh()); this.wipe('open'); this.wipe(name)
      writeJson(this.at('ready.json'), { version }); this.ready = version
      return true
    } finally { this.busy = undefined; this.loader = undefined }
  }
  stop() { this.loader?.stop() }

  /** Starts a small helper that waits for Photon to be gone and then swaps them. It runs on the new version, so one that can't run on this computer never replaces one that can. */
  swap(restart: boolean) {
    if (!this.ready) return false
    const t = readJson<{ version?: string; n?: number }>(this.at('tries.json'), {}); writeJson(this.at('tries.json'), { version: this.ready, n: t.version === this.ready ? (t.n ?? 0) + 1 : 1 })
    const job = { ...this.place, pid: process.pid, version: this.ready, restart, win: process.platform === 'win32' }, env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    const note = (x: string) => { try { fs.appendFileSync(this.at('log.txt'), `${new Date().toISOString()} ${x}\n`) } catch { /* it's only a note */ } }
    // Windows may refuse for a moment, while it looks a new program over for viruses.
    for (let n = 1; n <= 12; n++) {
      try {
        fs.writeFileSync(this.at('swap.cjs'), SWAP)
        const child = spawn(path.join(this.fresh(), this.place.exe), [this.at('swap.cjs'), JSON.stringify(job)], { detached: true, stdio: 'ignore', windowsHide: true, env, cwd: path.dirname(this.place.app) })
        child.on('error', () => {}); child.unref()
        if (child.pid) { note(`helper ${child.pid}, try ${n}`); return true }
        note(`no helper, try ${n}`)
      } catch (e) { note(`no helper, try ${n}: ${(e as NodeJS.ErrnoException).code ?? ''} ${e}`) }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)
    }
    // Said the next time Photon opens, which is straight away if that was the idea.
    try { writeJson(this.at('result.json'), { ok: false, version: this.ready }) } catch { /* then it stays unsaid */ }
    return false
  }
}

/** The helper, as a program of its own: by the time it works, this file may be gone. */
export const SWAP = String.raw`
process.noAsar = true
const fs = require('fs'), path = require('path'), { spawn } = require('child_process')
const { app, stage, exe, pid, version, restart, win } = JSON.parse(process.argv[2]), fresh = path.join(stage, 'new'), old = path.join(stage, 'old')
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms), log = (x) => { try { fs.appendFileSync(path.join(stage, 'log.txt'), new Date().toISOString() + ' ' + x + '\n') } catch {} }
const again = (job, ms) => { for (const end = Date.now() + ms; ; nap(200)) try { return job() } catch (e) { if (Date.now() > end || !/^(EBUSY|EPERM|EACCES|ENOTEMPTY)$/.test(e.code)) throw e } }
const alive = () => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
const move = (from, to, ms) => { try { again(() => fs.renameSync(from, to), ms) } catch (e) { if (e.code === 'ENOENT') throw e; log('copying ' + from + ' ' + e.code); fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true, force: true }) } }
let ok = false
const done = []
try {
  for (const end = Date.now() + 90000; alive(); nap(100)) if (Date.now() > end) throw new Error('Photon is still open')
  fs.rmSync(old, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  if (win) {
    // The folder itself may be open in a window, and may hold files of the person's own, so only Photon's own things are changed.
    fs.mkdirSync(old)
    const all = fs.readdirSync(fresh).filter((f) => f.toLowerCase() !== path.basename(stage).toLowerCase()) // never the folder all this happens in
    for (const f of all) if (fs.existsSync(path.join(app, f))) { again(() => fs.renameSync(path.join(app, f), path.join(old, f)), 20000); done.push([f, 'out']) }
    for (const f of all) { done.push([f, 'in']); move(path.join(fresh, f), path.join(app, f), 1000) }
  } else {
    // On another disk it has to be copied, which is slow, so that's done before the old one is touched.
    let from = fresh
    if (fs.statSync(fresh).dev !== fs.statSync(path.dirname(app)).dev) { from = app + '.new'; fs.rmSync(from, { recursive: true, force: true }); fs.cpSync(fresh, from, { recursive: true, verbatimSymlinks: true }) }
    const aside = from === fresh ? old : app + '.old'
    fs.renameSync(app, aside); done.push([aside])
    fs.renameSync(from, app)
    if (aside !== old) fs.rmSync(aside, { recursive: true, force: true })
  }
  ok = true; log('now ' + version)
} catch (e) {
  log('failed: ' + (e && e.stack || e))
  for (const [f, way] of done.reverse()) try {
    if (!win) { if (!fs.existsSync(app)) fs.renameSync(f, app) }
    else if (way === 'in') fs.rmSync(path.join(app, f), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    else again(() => fs.renameSync(path.join(old, f), path.join(app, f)), 10000)
  } catch (x) { log('could not put back ' + f + ' ' + x) }
}
try { fs.writeFileSync(path.join(stage, 'result.json'), JSON.stringify({ ok, version })); fs.rmSync(path.join(stage, 'ready.json'), { force: true }); if (ok) fs.rmSync(path.join(stage, 'tries.json'), { force: true }) } catch (e) { log(String(e)) }
if (restart) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
  // Opened the way a double-click would, so that it stands on its own and not under this helper.
  const args = process.platform === 'darwin' && !env.PHOTON_DATA ? ['/usr/bin/open', ['-n', app]] : [path.join(app, exe), []]
  spawn(args[0], args[1], { detached: true, stdio: 'ignore', env, cwd: path.dirname(app) }).unref()
}
`
