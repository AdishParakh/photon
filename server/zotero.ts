// Talks to the Zotero app on this same computer, and to nothing else. It only ever reads.
// Zotero's local API: https://www.zotero.org/support/dev/web_api/v3/local_api
// Better BibTeX: https://retorque.re/zotero-better-bibtex/exporting/json-rpc/
import http from 'node:http'
import { HttpError } from './util.ts'

/** `off`: nothing answers. `blocked`: Zotero is open but hasn't been told to let other apps in. `old`: too old to have this. `busy`: it stopped answering. */
export type Why = 'off' | 'blocked' | 'old' | 'busy'
export interface Folder { key: string; name: string; up?: string; count: number }
/** My Library is `0`. Group libraries go by their number. */
export interface Shelf { id: string; name: string; folders: Folder[] }
export interface ZoteroItem { key: string; type: string; title: string; who: string; author: string; year: string; where: string; doi: string; isbn: string; url: string; in: string[] }
export interface ZoteroPage { items: ZoteroItem[]; total: number; next?: number }

const PORT = 23119, PAGE = 250, BATCH = 50, MOST = 64e6
const SAY: Record<Why, [number, string]> = {
  off: [503, 'Zotero isn’t open on this computer.'],
  blocked: [403, 'Zotero is open, but it isn’t letting other apps in yet.'],
  old: [501, 'This version of Zotero is too old to share its library. You need Zotero 7 or later.'],
  busy: [504, 'Zotero didn’t answer. It may still be starting up. Wait a moment, then try again.'],
}
const no = (why: Why) => new HttpError(SAY[why][0], SAY[why][1], { why })

interface Answer { status: number; headers: http.IncomingHttpHeaders; text: string }
/** One request to 127.0.0.1. Redirects aren't followed, and no proxy is used, so it can't end up anywhere else. */
function ask(port: number, path: string, post?: unknown, wait = 60_000): Promise<Answer> {
  const body = post === undefined ? undefined : Buffer.from(JSON.stringify(post))
  return new Promise((ok, fail) => {
    // Zotero hangs up on anything that looks like a web page, so say plainly that this isn't one.
    const headers = { Host: `127.0.0.1:${port}`, 'User-Agent': 'Photon', 'Zotero-Allowed-Request': '1', 'Zotero-API-Version': '3', Accept: '*/*', ...(body ? { 'Content-Type': 'application/json', 'Content-Length': body.length } : {}) }
    const req = http.request({ host: '127.0.0.1', port, path, method: body ? 'POST' : 'GET', headers, agent: false, signal: AbortSignal.timeout(wait) }, (res) => {
      const parts: Buffer[] = []; let n = 0
      res.on('data', (c: Buffer) => { parts.push(c); if ((n += c.length) > MOST) { req.destroy(); fail(new HttpError(413, 'That’s too much for Zotero to send in one go. Pick a smaller collection.')) } })
      res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(parts).toString('utf8') }))
      res.on('error', () => fail(no('busy')))
    })
    req.on('error', (e: NodeJS.ErrnoException) => fail(no(e.code === 'ECONNREFUSED' ? 'off' : 'busy')))
    req.end(body)
  })
}
async function get(port: number, path: string, wait?: number): Promise<Answer> {
  const r = await ask(port, path, undefined, wait)
  if (r.status === 403) throw no('blocked')
  if (!r.headers['zotero-api-version']) throw no('old') // an older Zotero says “No endpoint found”
  if (r.status === 404) throw new HttpError(404, 'Zotero can’t find that collection any more. Go back and pick again.')
  if (r.status !== 200) throw new HttpError(502, 'Zotero couldn’t send those. Try again, or export them to a file from Zotero and use that.')
  return r
}
const json = (t: string) => { try { return JSON.parse(t) } catch { throw no('busy') } }
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
/** One page of a list, and where the next one starts. Zotero sends everything unless asked for less, but it may send less than asked. */
async function page(port: number, path: string, start: number): Promise<{ list: any[]; total: number; next?: number }> {
  const r = await get(port, `${path}${path.includes('?') ? '&' : '?'}limit=${PAGE}&start=${start}`), list = json(r.text)
  if (!Array.isArray(list)) throw no('busy')
  const link = str(r.headers.link).split(/,\s*(?=<)/).find((l) => /;\s*rel="?next"?/.test(l)), said = Number(/[?&]start=(\d+)/.exec(link ?? '')?.[1] ?? 0)
  const total = Number(r.headers['total-results'] ?? start + list.length) || 0, next = said > start ? said : start + list.length
  return { list, total, ...(list.length && (link ? said > start : next < total) ? { next } : {}) }
}
async function every(port: number, path: string): Promise<any[]> {
  const out: any[] = []
  for (let at: number | undefined = 0; at !== undefined && out.length < 20_000; ) { const p: Awaited<ReturnType<typeof page>> = await page(port, path, at); out.push(...p.list); at = p.next }
  return out
}
const shelf = (id: unknown) => { const s = String(id ?? '0'); if (!/^\d{1,12}$/.test(s)) throw new HttpError(400, 'Zotero doesn’t have that library.'); return s === '0' ? '/api/users/0' : `/api/groups/${s}` }

async function shelves(port: number): Promise<Shelf[]> {
  await get(port, '/api/', 8000)
  const groups = (await every(port, '/api/users/0/groups')).map((g) => ({ id: String(g?.id ?? ''), name: str(g?.data?.name) || 'A group library' })).filter((g) => /^\d+$/.test(g.id))
  return Promise.all([{ id: '0', name: 'My library' }, ...groups].map(async (s) => ({ ...s, folders: (await every(port, `${shelf(s.id)}/collections`)).filter((f) => str(f?.key) && !f.data?.deleted).map((f): Folder => ({ key: f.key, name: str(f.data?.name) || 'No name', ...(f.data?.parentCollection ? { up: str(f.data.parentCollection) } : {}), count: Number(f.meta?.numItems) || 0 })) })))
}
const SKIP = /^(attachment|note|annotation)$/
function item(j: any): ZoteroItem | undefined {
  const d = j?.data
  if (!d || !str(j.key) || SKIP.test(d.itemType)) return
  const people: any[] = Array.isArray(d.creators) ? d.creators : [], first = people.find((p) => !/^(editor|translator|contributor|seriesEditor|bookAuthor|commenter|recipient)$/.test(p?.creatorType)) ?? people[0]
  // Written as a .bib file would, with an organisation in braces, so the two can be compared.
  const author = first ? (first.lastName ? `${str(first.lastName)}, ${str(first.firstName)}` : `{${str(first.name)}}`) : ''
  return {
    key: j.key, type: str(d.itemType), title: str(d.title || d.caseName || d.nameOfAct || d.subject) || 'No title', who: str(j.meta?.creatorSummary) || str(first?.lastName || first?.name), author,
    year: /\d{4}/.exec(str(j.meta?.parsedDate) || str(d.date))?.[0] ?? '', where: str(d.publicationTitle || d.bookTitle || d.proceedingsTitle || d.websiteTitle || d.publisher || d.university || d.institution || d.repository),
    doi: str(d.DOI) || (/^doi:\s*(\S+)/im.exec(str(d.extra))?.[1] ?? ''), isbn: /^(book|document)$/.test(d.itemType) ? str(d.ISBN) : '', url: /^https?:/i.test(str(d.url)) ? str(d.url) : '', in: Array.isArray(d.collections) ? d.collections.filter((k: unknown) => typeof k === 'string') : [],
  }
}
async function items(port: number, id: unknown, start: unknown): Promise<ZoteroPage> {
  // Newest first. What was added when doesn't change while the pages are being fetched, unlike what was edited last.
  const p = await page(port, `${shelf(id)}/items/top?itemType=-attachment&itemType=-note&sort=dateAdded&direction=desc`, Math.max(0, Math.floor(Number(start) || 0)))
  return { items: p.list.map(item).filter((x) => x !== undefined), total: p.total, ...(p.next !== undefined ? { next: p.next } : {}) }
}

/** With the Better BibTeX add-on, use its export, so sources keep the keys the person knows. Anything unexpected means going without it. */
async function better(port: number, id: string, keys: string[], style: string): Promise<string | undefined> {
  const call = async (method: string, params: unknown[]) => { const r = await ask(port, '/better-bibtex/json-rpc', { jsonrpc: '2.0', id: 1, method, params }); return r.status === 200 ? JSON.parse(r.text).result : undefined }
  try {
    if (!(await call('api.ready', []))?.betterbibtex) return
    let lib: number | undefined
    if (id !== '0') { // it numbers libraries its own way, so go by the name, when only one has it
      const name = str(json((await get(port, `/api/groups/${id}`)).text)?.data?.name), same = ((await call('user.groups', [])) as any[]).filter((g) => g?.name === name)
      if (!name || same.length !== 1 || typeof same[0].id !== 'number') return
      lib = same[0].id
    }
    const full = keys.map((k) => (lib === undefined ? k : `${lib}:${k}`)), names = await call('item.citationkey', [full]), cites = full.map((k) => names?.[k])
    if (cites.some((c) => typeof c !== 'string' || !c)) return
    const out = await call('item.export', [cites, style === 'bibtex' ? 'Better BibTeX' : 'Better BibLaTeX', ...(lib === undefined ? [] : [lib])])
    return typeof out === 'string' && /@\w+\s*\{/.test(out) ? out : undefined
  } catch { return }
}
async function bib(port: number, id: unknown, keys: unknown, style: unknown): Promise<{ text: string; better: boolean }> {
  const at = shelf(id), list = Array.isArray(keys) ? [...new Set(keys)] : []
  if (!list.length || list.length > BATCH || list.some((k) => typeof k !== 'string' || !/^[A-Z0-9]{8}$/.test(k))) throw new HttpError(400, 'Pick some sources first, then try again.')
  const format = style === 'bibtex' ? 'bibtex' : 'biblatex', own = await better(port, String(id ?? '0'), list as string[], format)
  return own !== undefined ? { text: own, better: true } : { text: (await get(port, `${at}/items?itemKey=${list.join(',')}&format=${format}`)).text, better: false }
}

/** The one way in. `want` is `shelves` (libraries and their collections), `items` (a page of a library) or `bib` (up to 50 sources as BibTeX). `port` is only for tests. */
export async function zotero(b: Record<string, unknown> | null, port = PORT): Promise<Shelf[] | ZoteroPage | { text: string; better: boolean }> {
  if (b?.want === 'shelves') return shelves(port)
  if (b?.want === 'items') return items(port, b.library, b.start)
  if (b?.want === 'bib') return bib(port, b.library, b.keys, b.style)
  throw new HttpError(400, 'Photon didn’t understand that. Close this window and open it again.')
}
