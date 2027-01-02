import dns from 'node:dns/promises'
import net from 'node:net'
import { HttpError } from './util.ts'

export interface Source { kind: 'article' | 'book' | 'online' | 'misc'; fields: Record<string, string> }
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' }
const plain = (s: unknown) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) || 63) : ENT[e.toLowerCase()] ?? m)).replace(/[{}\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 500)
const today = () => new Date().toISOString().slice(0, 10)

/** Is this address out on the internet, rather than on this computer or its network? */
export function outside(ip: string): boolean {
  if (net.isIPv6(ip)) { const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip); return v4 ? outside(v4[1]) : /^[23]/.test(ip) }
  const [a, b] = ip.split('.').map(Number)
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19)))
}
/** Fetch with every redirect checked before it's followed. */
async function get(url: string, accept: string, allowed: (u: URL) => boolean | Promise<boolean>): Promise<{ text: string; url: URL; status: number }> {
  let u = new URL(url)
  for (let hop = 0; hop < 6; hop++) {
    if (!(await allowed(u))) throw new HttpError(400, 'That address can’t be looked up.')
    let r: Response
    try { r = await fetch(u, { redirect: 'manual', headers: { Accept: accept, 'User-Agent': 'Mozilla/5.0 (compatible; citation-lookup)' }, signal: AbortSignal.timeout(15_000) }) } catch { throw new HttpError(502, 'Couldn’t reach it. Check your internet connection, or fill the boxes in by hand.') }
    const to = r.status >= 300 && r.status < 400 && r.headers.get('location')
    if (to) { await r.body?.cancel(); u = new URL(to, u); continue }
    const parts: Uint8Array[] = []; let n = 0
    if (r.body) for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { parts.push(c); if ((n += c.length) > 2e6) break }
    const all = Buffer.concat(parts), set = /charset\s*=\s*["']?([\w-]+)/i.exec(r.headers.get('content-type') ?? '')?.[1] ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(all.toString('latin1', 0, 4096))?.[1] ?? 'utf-8'
    let text: string; try { text = new TextDecoder(set).decode(all) } catch { text = all.toString('utf8') }
    return { text, url: u, status: r.status }
  }
  throw new HttpError(502, 'That address keeps sending us elsewhere.')
}
const REGISTRIES = /^(doi\.org|(api|data)\.crossref\.org|data\.crosscite\.org|(api|data)\.datacite\.org|data\.medra\.org|openlibrary\.org)$/
const registry = (u: URL) => u.protocol === 'https:' && REGISTRIES.test(u.hostname)

export function fromCsl(j: any, doi: string): Source {
  const names = (l: any[]) => (l ?? []).map((a) => plain(a.family ? `${a['non-dropping-particle'] ? a['non-dropping-particle'] + ' ' : ''}${a.family}${a.given ? `, ${a.given}` : ''}` : a.literal ?? a.name)).filter(Boolean).join('; ')
  const one = (v: unknown) => plain(Array.isArray(v) ? v[0] : v), year = String((j.issued ?? j.published ?? j.created)?.['date-parts']?.[0]?.[0] ?? '')
  const f: Record<string, string> = { author: names(j.author?.length ? j.author : j.editor), title: one(j.title), year }
  const type = String(j.type ?? '')
  if (/journal|proceedings|chapter/.test(type) && one(j['container-title'])) return { kind: 'article', fields: { ...f, journal: one(j['container-title']), volume: plain(j.volume), pages: plain(j.page ?? j['article-number']), doi } }
  if (/book|monograph/.test(type)) return { kind: 'book', fields: { ...f, publisher: plain(j.publisher), edition: plain(j['edition-number'] ?? j.edition) } }
  return { kind: 'misc', fields: { ...f, howpublished: plain(j.publisher), url: `https://doi.org/${doi}` } }
}
const isbnOk = (s: string) => (s.length === 13 ? [...s].reduce((a, c, i) => a + +c * (i % 2 ? 3 : 1), 0) % 10 === 0 : [...s].reduce((a, c, i) => a + (c === 'X' ? 10 : +c) * (10 - i), 0) % 11 === 0)

/** The DOI in what was pasted, if that's what it is. Some old ones really do have brackets, < and # in them. */
function doiIn(s: string): string | undefined {
  const m = /^(?:doi\s*:?\s*)?((?:https?:\/\/)?(?:dx\.|www\.)?doi\.org\/)?(10\.\d{4,9}\/\S+)$/i.exec(s)
  if (!m) return
  let d = m[2].split(m[1] ? /[?#]/ : /\?/)[0]
  if (m[1]) try { d = decodeURIComponent(d) } catch { /* it has a % of its own */ }
  const many = (c: string) => d.split(c).length
  for (let was = ''; was !== d;) { was = d; d = d.replace(/[.,;"'”’]$/, ''); if (d.endsWith(')') && many(')') > many('(')) d = d.slice(0, -1) }
  return d
}

export async function lookup(raw: string, web: boolean): Promise<Source> {
  const s = raw.replace(/[\u200b-\u200f\u2060\ufeff]/g, '').trim().replace(/^<(\S+)>$/, '$1'), arxiv = /^(?:arxiv:\s*|(?:https?:\/\/)?(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\/)?(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?(?:\.pdf)?(?:\s*\[[^\]]*\])?(?:[?#]\S*)?$/i.exec(s)?.[1]
  const doi = arxiv ? `10.48550/arXiv.${arxiv}` : doiIn(s)
  if (doi) {
    const r = await get(`https://doi.org/${encodeURIComponent(doi).replaceAll('%2F', '/')}`, 'application/vnd.citationstyles.csl+json', registry).catch((e) => { throw e instanceof HttpError && e.status === 400 ? new HttpError(404, 'That DOI’s registry doesn’t share citation details. Fill the boxes in by hand.') : e })
    if (r.status === 404) throw new HttpError(404, 'No source has that DOI. Check for a missing character.')
    let j: unknown; try { j = JSON.parse(r.text) } catch { throw new HttpError(502, 'The DOI service gave an answer that couldn’t be read. Try again in a minute.') }
    return fromCsl(j, doi)
  }
  const isbn = s.replace(/^isbn(-1[03])?:?\s*/i, '').replace(/[\s\u2010-\u2015\u2212-]/g, '').toUpperCase()
  if (/^(\d{13}|\d{9}[\dX])$/.test(isbn)) {
    if (!isbnOk(isbn)) throw new HttpError(400, 'That ISBN has a wrong digit in it.')
    const r = await get(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`, 'application/json', registry)
    let b: any; try { b = JSON.parse(r.text)[`ISBN:${isbn}`] } catch { throw new HttpError(502, 'Open Library gave an answer that couldn’t be read. Try again in a minute.') }
    if (!b) throw new HttpError(404, 'Open Library doesn’t have that book. Fill the boxes in by hand.')
    return { kind: 'book', fields: { author: (b.authors ?? []).map((a: any) => plain(a.name)).join('; '), title: plain(b.title) + (b.subtitle ? `: ${plain(b.subtitle)}` : ''), publisher: plain(b.publishers?.[0]?.name), year: /\d{4}/.exec(String(b.publish_date ?? ''))?.[0] ?? '' } }
  }
  if (/^(https?:\/\/|www\.)\S+\.\S+$/i.test(s)) {
    const at = /^www/i.test(s) ? `https://${s}` : s
    if (!web) throw new HttpError(400, 'Web pages can only be looked up in the app on your own computer. DOIs and ISBNs work here.')
    const r = await get(at, 'text/html', async (u) => /^https?:$/.test(u.protocol) && !u.username && (await dns.lookup(u.hostname.replace(/^\[|\]$/g, ''), { all: true }).catch(() => [])).every((a) => outside(a.address)))
    if (r.status >= 400) throw new HttpError(502, 'That page wouldn’t open for Photon. Fill the boxes in by hand.')
    return { kind: 'online', fields: { ...page(r.text), url: at, urldate: today() } }
  }
  throw new HttpError(400, 'Paste a DOI, an ISBN, an arXiv number or a web address.')
}
export function page(html: string): Record<string, string> {
  const metas = [...html.slice(0, 1e6).matchAll(/<meta\s[^>]*>/gi)].map((m) => { const at = new Map([...m[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)].map((x) => [x[1].toLowerCase(), x[2] ?? x[3] ?? x[4]])); return [(at.get('property') ?? at.get('name') ?? '').toLowerCase(), plain(at.get('content'))] })
  const meta = (...n: string[]) => n.map((k) => metas.find((m) => m[0] === k && m[1])?.[1]).find(Boolean) ?? ''
  const who = meta('citation_author', 'author', 'article:author', 'parsely-author'), site = meta('og:site_name', 'application-name')
  const whole = meta('citation_title', 'og:title') || plain(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]), tail = /^(.+)\s[-|–—]\s([^-|–—]{2,40})$/.exec(whole) // “Page title - Site”
  return { title: tail && (!site || tail[2] === site) ? tail[1] : whole, author: /^https?:/.test(who) || !who ? site || tail?.[2] || '' : who, year: /\b(19|20)\d\d\b/.exec(meta('citation_publication_date', 'article:published_time', 'date', 'dc.date', 'parsely-pub-date'))?.[0] ?? '' }
}
