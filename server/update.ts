import { Installer, SIGNED, type Place } from './install.ts'
import type { Store } from './store.ts'

export interface Update { version: string; page: string; download?: string; notes: string; /** Photon sees to it by itself: it's on its way, or waiting to go in. Left out, the person has to. */ step?: 'getting' | 'ready' }
const parts = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number)
/** Whether version a is later than b. Anything that isn't a plain version, such as a test release, never counts. */
export function newer(a: string, b: string) {
  const x = parts(a), y = parts(b)
  if (!x || !y) return false
  const i = x.findIndex((n, k) => n !== y[k])
  return i >= 0 && x[i] > y[i]
}

/** The file in a release that runs on this computer. A Windows PC with an ARM chip can run the ordinary Windows version too. */
export function fileFor<T extends { name: string }>(files: T[] | undefined, platform: string = process.platform, arch: string = process.arch): T | undefined {
  const find = (re: RegExp) => files?.find((f) => re.test(f.name))
  if (platform === 'darwin') return find(/mac.*\.zip$/i)
  if (platform !== 'win32') return
  const plain = /windows(?!.*arm64).*\.zip$/i
  return arch === 'arm64' ? find(/windows.*arm64.*\.zip$/i) ?? find(plain) : find(plain)
}

/** Asks GitHub whether there's a later Photon. Nothing about the person or their documents is sent. */
export class Updates {
  private timer?: NodeJS.Timeout
  found?: Update
  /** The version the last restart brought, or a failure, told once. */
  news?: { ok: boolean; version: string }
  private installer?: Installer
  private retry?: NodeJS.Timeout
  private failed = 0
  constructor(private version: string | undefined, private store: Store, private tell: (u: Update) => void, private feed = process.env.PHOTON_UPDATES ?? 'https://api.github.com/repos/AdishParakh/photon/releases/latest', place?: Place) {
    // The other key and address are for trying updates out, on a computer whose owner has set them.
    if (version && place) { this.installer = new Installer(place, version, newer, process.env.PHOTON_UPDATES ? process.env.PHOTON_UPDATE_KEY : undefined); this.news = this.installer.result() }
  }
  start() {
    if (!this.version) return
    const go = () => { if (this.store.data.settings.updates !== false) void this.check().catch(() => {}) } // no connection: try again later
    go()
    this.timer = setInterval(go, 6 * 3600e3)
    this.timer.unref()
  }
  async check(): Promise<Update | undefined> {
    if (!this.version) return
    const r = await fetch(this.feed, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Photon' }, signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`)
    const j = await r.json() as { tag_name?: string; html_url?: string; body?: string; assets?: { name: string; browser_download_url: string }[] }
    const was = this.found?.version
    this.found = undefined
    // Only ever point at this project's own pages, whatever the answer says.
    const ours = (u?: string) => (u && (u.startsWith('https://github.com/AdishParakh/photon/') || (process.env.PHOTON_UPDATES && u.startsWith(new URL(process.env.PHOTON_UPDATES).origin + '/'))) ? u : undefined), page = ours(j.html_url)
    if (page && j.tag_name && newer(j.tag_name, this.version)) this.found = {
      version: j.tag_name.replace(/^v/, ''), page, notes: String(j.body ?? '').slice(0, 1500),
      download: ours(fileFor(j.assets)?.browser_download_url),
    }
    const f = this.found, zip = fileFor(j.assets), signed = ours(j.assets?.find((a) => a.name === SIGNED)?.browser_download_url)
    if (f?.download && zip && signed && this.installer && !this.installer.givenUp(f.version) && this.store.data.settings.updates !== false) {
      f.step = this.installer.ready === f.version ? 'ready' : 'getting'
      if (f.step === 'getting') void this.installer.prepare(f.version, signed, { name: zip.name, url: f.download }).then((ok) => {
        if (ok && this.found?.version === f.version) { this.failed = 0; this.found.step = 'ready'; this.tell(this.found) }
      }, (e) => {
        console.error('update', e)
        // Try again in a while. If it keeps failing, leave it to the person.
        if (++this.failed >= 4) { if (this.found) { delete this.found.step; this.tell(this.found) } return }
        clearTimeout(this.retry); this.retry = setTimeout(() => void this.check().catch(() => {}), 10 * 60e3); this.retry.unref()
      })
    }
    if (f && f.step !== 'getting' && f.version !== was) this.tell(f)
    return f
  }
  /** Called once Photon has closed. */
  finish(restart: boolean) { return this.store.data.settings.updates === false && !restart ? false : !!this.installer?.swap(restart) }
  stop() { clearInterval(this.timer); clearTimeout(this.retry); this.installer?.stop() }
}
