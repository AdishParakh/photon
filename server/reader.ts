// The part of Photon that reads maths from photos: fetching the model once, and handing photos to it. Photos never leave the computer.
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { pixels, type Grey, type Reading } from '../shared/handwriting.ts'
import { HttpError } from './util.ts'

export interface Part { name: string; url: string; bytes: number; sha256: string }
const HUB = 'https://huggingface.co', MODEL = `${HUB}/nfa04/texteller-onnx-8bit/resolve/428aa43796938bc2070f1d165cf3d76abfa22f7f`
/** TexTeller 3.0, Apache-2.0, at versions that can’t change, each with the fingerprint it must have. */
export const PARTS: Part[] = [
  { name: 'encoder.onnx', url: `${MODEL}/encoder.onnx`, bytes: 88_328_832, sha256: '8ea8a061533b7fd8fbb746b0bd9ddd8d26d324fe07647dcf9059ddd07c2d77c4' },
  { name: 'decoder.onnx', url: `${MODEL}/decoder.onnx`, bytes: 229_045_973, sha256: 'ba01e6781c1acf48781e838433c185e71feccae11f40d84ee2a46ecca7ec5ad9' },
  { name: 'tokenizer.json', url: `${HUB}/OleehyO/TexTeller/resolve/7b96df06b9d81cdb129c3bef68b7250bc3e2b0ea/tokenizer.json`, bytes: 1_044_328, sha256: '3fd70ac72edab8213b7dd13271b3c69b6c2252ab3e04f8045939dad0847309be' },
]
/** The reader is three files beside the app’s own code. A copy of Photon built without them simply doesn’t offer this. */
const FILES = ['reader.cjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'], IDLE = 4 * 60_000, LONGEST = 45_000, STUCK = 4 * 60_000
const NO_START = 'The handwriting reader couldn’t start. Close some other apps, then try again. If it goes on, delete the reader and download it again.'
export interface ReaderState { can: boolean; ready: boolean; running: boolean; done: number; total: number; error?: string }

export class Reader {
  private ctl?: AbortController
  private over: Promise<void> = Promise.resolve()
  private turn: Promise<unknown> = Promise.resolve()
  private error?: string
  private done = 0
  private worker?: Worker
  private idle?: NodeJS.Timeout
  private waiting = new Map<number, { w: Worker; ok: (r: Reading) => void; no: (e: Error) => void }>()
  private count = 0
  constructor(private dir: string, private app: string, private parts = PARTS, private get: typeof fetch = fetch) {}
  get total() { return this.parts.reduce((n, p) => n + p.bytes, 0) }
  get can() { return FILES.every((f) => fs.existsSync(path.join(this.app, f))) }
  private have(p: Part) { try { return fs.statSync(path.join(this.dir, p.name)).size === p.bytes } catch { return false } }
  get ready() { return this.parts.every((p) => this.have(p)) }
  /** How much is here already, counting one that was cut short. */
  private get here() { return this.parts.reduce((n, p) => { if (this.have(p)) return n + p.bytes; try { const s = fs.statSync(path.join(this.dir, p.name + '.part')).size; return n + (s > p.bytes ? 0 : s) } catch { return n } }, 0) }
  state(): ReaderState { return { can: this.can, ready: this.ready, running: !!this.ctl, done: this.ctl ? this.done : this.here, total: this.total, error: this.error } }

  fetch() {
    if (this.ctl || this.ready) return
    const ctl = (this.ctl = new AbortController()); this.error = undefined; this.done = this.here
    // One that was just stopped may still be putting its file down.
    this.over = this.over.then(() => this.all(ctl.signal)).catch((e) => {
      if (ctl.signal.aborted) return
      if (!(e instanceof HttpError)) console.error('reader', e)
      this.error = e instanceof HttpError ? e.message : e?.code === 'ENOSPC' ? 'There isn’t enough room on this computer for the rest. Free some up, then try again. It carries on from where it got to.' : 'The download stopped. Check your connection, then try again. It carries on from where it got to.'
    }).finally(() => { if (this.ctl === ctl) this.ctl = undefined })
  }
  stop() { this.ctl?.abort(); this.ctl = undefined }
  /** In the same queue as the fetching, so that asking for it again straight away starts from a clean folder. */
  remove() { this.stop(); this.close(); const gone = this.over.then(() => this.clear()); this.over = gone.catch(() => {}); return gone }
  private async clear() { for (const p of this.parts) for (const end of ['', '.part']) await fsp.rm(path.join(this.dir, p.name + end), { force: true }); await fsp.rm(path.join(this.dir, FILES[1]), { force: true }) }

  private async all(signal: AbortSignal) {
    signal.throwIfAborted(); this.done = 0
    await fsp.mkdir(this.dir, { recursive: true })
    const room = await fsp.statfs(this.dir).then((s) => s.bavail * s.bsize, () => Infinity), need = (this.total - this.here) * 1.2
    if (room < need) throw new HttpError(507, `There isn’t enough room on this computer. Free up about ${Math.ceil((need - room) / 1e8) * 100} MB, then try again.`)
    for (const p of this.parts) { if (!this.have(p)) await this.one(p, signal); else this.done += p.bytes }
  }
  private async one(p: Part, signal: AbortSignal) {
    const to = path.join(this.dir, p.name), part = to + '.part', before = this.done, hash = crypto.createHash('sha256')
    let from = await fsp.stat(part).then((s) => s.size, () => 0)
    if (from > p.bytes) { await fsp.rm(part); from = 0 }
    if (from) for await (const c of fs.createReadStream(part, { signal })) hash.update(c as Buffer)
    this.done = before + from
    if (from < p.bytes) {
      // Give up when nothing has arrived for half a minute, however long the whole thing takes.
      const quiet = new AbortController(); let t = setTimeout(() => quiet.abort(), 30_000)
      const r = await this.get(p.url, { signal: AbortSignal.any([signal, quiet.signal]), headers: from ? { range: `bytes=${from}-` } : {} }).catch((e) => { clearTimeout(t); throw e })
      try {
        if (!r.ok || !r.body || !/^(https:|http:\/\/127\.0\.0\.1:)/.test(r.url || p.url)) throw new Error(`${r.status} ${p.url}`)
        // A school’s “this site is blocked” page also arrives with a 200, and mustn’t become the start of the model.
        const says = r.headers.get('content-length'), again = from > 0 && r.status !== 206
        if (says && !r.headers.get('content-encoding') && +says !== p.bytes - (again ? 0 : from)) throw new Error(`${says} bytes from ${p.url}`)
        if (again) { from = 0; this.done = before } // it sent the whole file, not the rest of it
        const sum = again ? crypto.createHash('sha256') : hash, out = await fsp.open(part, from ? 'a' : 'w')
        try {
          for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
            clearTimeout(t); t = setTimeout(() => quiet.abort(), 30_000)
            if ((from += c.length) > p.bytes) throw new HttpError(502, 'What arrived isn’t what Photon asked for, so it was thrown away. Try again later.')
            sum.update(c); await out.write(c); this.done = before + from
          }
        } finally { await out.close() }
        if (from < p.bytes) throw new Error(`cut short: ${p.name}`)
        await this.check(part, sum.digest('hex'), p)
      } catch (e) { if (e instanceof HttpError) await fsp.rm(part, { force: true }); await r.body?.cancel().catch(() => {}); throw e } finally { clearTimeout(t) }
    } else await this.check(part, hash.digest('hex'), p)
    signal.throwIfAborted()
    await fsp.rename(part, to); this.done = before + p.bytes
  }
  private async check(part: string, sum: string, p: Part) { if (sum !== p.sha256) { await fsp.rm(part, { force: true }); throw new HttpError(502, 'What arrived isn’t what Photon asked for, so it was thrown away. Try again later.') } }

  /** `g` is the writing alone, dark on white. One at a time, because the model can only keep one picture in mind. */
  read(g: Grey): Promise<Reading> { const r = this.turn.then(() => this.look(g)); this.turn = r.catch(() => {}); return r }
  private async look(g: Grey): Promise<Reading> {
    if (!this.can) throw new HttpError(501, 'This copy of Photon can’t read photos.')
    if (!this.ready) throw new HttpError(409, 'Photon needs its handwriting reader first.')
    let w: Worker; try { w = this.worker ??= this.open() } catch (e) { console.error('reader', e); throw new HttpError(500, NO_START) }
    const id = ++this.count, px = pixels(g)
    clearTimeout(this.idle); const hung = setTimeout(() => this.close(), STUCK); hung.unref()
    try {
      return await new Promise<Reading>((ok, no) => { this.waiting.set(id, { w, ok, no }); w.postMessage({ id, px, most: LONGEST }, [px.buffer as ArrayBuffer]) })
    } catch (e) { if (this.worker === w) this.close(); throw e // whatever upset it, the next photo gets a fresh start
    } finally { this.waiting.delete(id); clearTimeout(hung); clearTimeout(this.idle); this.idle = setTimeout(() => this.close(), IDLE); this.idle.unref() }
  }
  /** It takes a lot of memory, so it’s put away when nobody has used it for a few minutes. */
  close() { clearTimeout(this.idle); const w = this.worker; this.worker = undefined; void w?.terminate() }
  private open(): Worker {
    const [code, loader, wasm] = FILES.map((f) => path.join(this.app, f))
    // Handed over as text and bytes, since a thread can’t open files inside the packaged app by itself.
    const w = new Worker(fs.readFileSync(code, 'utf8'), { eval: true, workerData: { dir: this.dir, wasm: new Uint8Array(fs.readFileSync(wasm)), loader: this.loose(loader), threads: Math.max(1, Math.min(4, os.availableParallelism() - 2)) } })
    const end = (why: Error) => { if (this.worker === w) this.worker = undefined; for (const x of this.waiting.values()) if (x.w === w) x.no(why) }
    w.on('message', (m: { id: number; reading?: Reading; error?: string; start?: boolean }) => { const x = this.waiting.get(m.id); if (m.reading) x?.ok(m.reading); else { console.error('reader', m.error); x?.no(new HttpError(500, m.start ? NO_START : 'Photon couldn’t read that photo. Try again, with a smaller part of it.')) } })
    w.on('error', (e) => { console.error('reader', e); end(new HttpError(500, 'Photon couldn’t read that photo. This computer may be short of memory. Close some other apps, then try again.')) })
    w.on('exit', () => end(new HttpError(500, 'The handwriting reader closed. Try again.')))
    w.unref()
    return w
  }
  private loose(file: string) { const to = path.join(this.dir, path.basename(file)); fs.writeFileSync(to, fs.readFileSync(file)); return pathToFileURL(to).href }
}

/** iPhones save photos as HEIC, which only the Mac itself can open. */
export async function jpeg(data: Buffer): Promise<Buffer> {
  if (!/^(heic|heix|hevc|heim|heis|mif1|msf1|heif)$/.test(data.subarray(8, 12).toString('latin1')) || data.subarray(4, 8).toString('latin1') !== 'ftyp') throw new HttpError(415, 'That isn’t an iPhone photo.')
  if (process.platform !== 'darwin') throw new HttpError(415, 'iPhone HEIC photos can’t be opened on this computer. On the iPhone, choose Settings, Camera, Formats, Most Compatible, or send the photo as a JPEG.')
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'photon-heic-'))
  try {
    await fsp.writeFile(path.join(dir, 'a.heic'), data)
    await new Promise<void>((ok, no) => execFile('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', path.join(dir, 'a.heic'), '--out', path.join(dir, 'b.jpg')], { timeout: 30_000 }, (e) => (e ? no(e) : ok())))
    return await fsp.readFile(path.join(dir, 'b.jpg'))
  } catch { throw new HttpError(415, 'That photo can’t be opened. Open it in Preview, choose File, Export, and pick JPEG.') } finally { await fsp.rm(dir, { recursive: true, force: true }) }
}
