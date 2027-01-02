// The record of a document's drafts: what is kept, what it says, and the page a student can hand in.
import diff from 'fast-diff'
import { bodyOf, countWords, toText, uncomment } from './text.ts'

/** Who made a change, as far as Photon can tell. `me` is the owner's own window or sign-in, `someone` means it can't tell. */
export type Who = 'me' | 'other' | 'someone' | 'outside'
/** Many words that arrived in one go. `late` means they came after a lost connection, so they may have been typed. */
export interface Block { at: number; words: number; start: string; late?: boolean }
/** One file during one entry: its words before and after, and what this person added and took out. */
export interface Part { from: number; to: number; added: number; removed: number; blocks?: Block[]; gone?: boolean }
/** `away` means the change was found when Photon opened, so it happened at some time between `start` and `end`. */
export interface Entry { id: string; t: 'began' | 'off' | 'on' | 'write' | 'renamed'; start: number; end: number; who?: Who; files?: Record<string, Part>; away?: boolean; names?: [string, string] }
export interface Draft { at: number; name?: string; words: number }
/** `broken` is the first entry, counted from 1, that doesn't follow from the one before it. */
export interface RecordData { title: string; on: boolean; hosted: boolean; entries: Entry[]; files: { path: string; words: number }[]; root?: string; broken?: number }

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
export const BLOCK = 50

// ---------- which copies to keep ----------
/** The copies that can go. Everything from the last day or so stays, then the last in each hour for two weeks, then the last in each day. Never the first, the newest, or one with a name. */
export function thin(all: { at: number; name?: string }[], now: number): number[] {
  const list = [...all].sort((a, b) => a.at - b.at), last = new Map<string, number>(), when = (at: number) => { const d = new Date(at), day = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; return now - at > 14 * DAY ? day : `${day} ${d.getHours()}` }
  for (const d of list) last.set(when(d.at), d.at)
  return list.slice(1, -1).filter((d) => !d.name && now - d.at > 26 * HOUR && last.get(when(d.at)) !== d.at).map((d) => d.at)
}

// ---------- counting ----------
/** The body cut at its headings, so that only the parts that changed need to be counted again. */
export function parts(src: string): string[] {
  const body = bodyOf(src), out: string[] = []
  let from = 0, at = 0, depth = 0, skip = false
  for (const l of body.split('\n')) {
    if (skip) skip = !/^\s*%TC:endignore/.test(l)
    else if (/^\s*%TC:ignore/.test(l)) skip = true
    else if (l.includes('\\')) {
      if (!depth && at > from && /^\s*\\(part|chapter|(sub)*section)\b/.test(l)) { out.push(body.slice(from, at)); from = at }
      const c = l.includes('%') ? uncomment(l) : l
      depth = Math.max(0, depth + (c.match(/\\begin\s*\{/g)?.length ?? 0) - (c.match(/\\end\s*\{/g)?.length ?? 0))
    }
    at += l.length + 1
  }
  out.push(body.slice(from))
  return out
}
const read = (s: string) => toText(s, () => '')
const bag = (list: string[]) => { const m = new Map<string, number>(); for (const s of list) for (const w of read(s).match(/[\p{L}\p{N}][\p{L}\p{N}’'.,/-]*/gu) ?? []) { const k = w.replace(/[’'.,/-]+$/, ''); m.set(k, (m.get(k) ?? 0) + 1) } return m }
const over = (a: Map<string, number>, b: Map<string, number>) => { let n = 0; for (const [w, k] of a) n += Math.max(0, k - (b.get(w) ?? 0)); return n }
/** Counts one file again and again, remembering the parts it has already counted. Equations are left out. */
export class Counter {
  private seen = new Map<string, number>()
  private count(list: string[]) { return list.reduce((n, p) => { let k = this.seen.get(p); if (k === undefined) this.seen.set(p, k = countWords(read(p))); return n + k }, 0) }
  total(src: string) { const p = parts(src), n = this.count(p); this.seen = new Map(p.map((x) => [x, this.seen.get(x)!])); return n }
  /** Words that are new, and words that went. Moving a paragraph is neither. */
  compare(a: string, b: string): { from: number; to: number; added: number; removed: number } {
    const p = parts(a), q = parts(b), from = this.count(p), to = this.total(b), left = new Map<string, number>()
    for (const x of p) left.set(x, (left.get(x) ?? 0) + 1)
    const now = q.filter((x) => { const n = left.get(x); if (n) left.set(x, n - 1); return !n }), was = [...left].flatMap(([x, n]) => Array<string>(n).fill(x)), u = bag(was), v = bag(now)
    return { from, to, added: over(v, u), removed: over(u, v) }
  }
}

// ---------- who wrote what ----------
/** A stretch of text. Without `by` it was there before. `cut` is whoever took it out. */
export interface Strand { s: string; by?: Who; cut?: Who }
export type Delta = { retain?: number; insert?: unknown; delete?: number }[]
/** Work one person's change into the text, keeping what everybody did apart. */
export function weave(was: Strand[], delta: Delta, who: Who): { now: Strand[]; put: string; cut: string } {
  const now: Strand[] = []; let i = 0, off = 0, put = '', cut = ''
  const add = (n: Strand) => { const l = now.at(-1); if (l && l.by === n.by && l.cut === n.cut && (n.by || n.cut)) now[now.length - 1] = { ...l, s: l.s + n.s }; else if (n.s) now.push(n) }
  const take = (len: number, f: (n: Strand) => Strand | undefined) => {
    while (len > 0 && i < was.length) {
      const n = was[i]
      if (n.cut) { add(n); i++; continue }
      const k = Math.min(len, n.s.length - off), r = f(k === n.s.length ? n : { ...n, s: n.s.slice(off, off + k) })
      if (r) add(r)
      len -= k; off += k
      if (off === n.s.length) { i++; off = 0 }
    }
  }
  for (const d of delta) {
    if (d.retain) take(d.retain, (n) => n)
    else if (typeof d.insert === 'string') { put += d.insert; add({ s: d.insert, by: who }) }
    else if (d.delete) take(d.delete, (n) => { cut += n.s; return n.by === who ? undefined : { ...n, cut: who } })
  }
  take(Infinity, (n) => n)
  return { now, put, cut }
}
/** The text as it stands, or as it would be if only one person had changed it. */
export const woven = (n: Strand[], who?: Who) => n.filter((x) => (who ? (!x.by || x.by === who) && x.cut !== who : !x.cut)).map((x) => x.s).join('')
/** If a change brought in many new words at once, how many and how they start. Text that was already in the document only moved. */
export function blockOf(put: string, cut: string, had: string[]): { words: number; start: string } | undefined {
  if (put.length < BLOCK * 2) return
  let a = 0; while (a < put.length && put[a] === cut[a]) a++
  let b = 0; while (b < put.length - a && b < cut.length - a && put.at(-1 - b) === cut.at(-1 - b)) b++
  const fresh = put.slice(a, put.length - b), text = read(fresh), words = countWords(text) - countWords(read(cut.slice(a, cut.length - b)))
  if (words < BLOCK || had.some((h) => h.includes(fresh.trim()))) return
  const start = text.replace(/\s+/g, ' ').trim()
  return { words, start: start.length > 70 ? start.slice(0, 70).replace(/\s+\S*$/, '') + '…' : start }
}

// ---------- what changed between two drafts ----------
export type Change = [-1 | 0 | 1, string]
function byToken(a: string[], b: string[]): Change[] | undefined {
  const codes = new Map<string, number>(), names: string[] = []
  const pack = (l: string[]) => l.map((t) => { let c = codes.get(t); if (c === undefined) { codes.set(t, c = names.length); names.push(t) } return String.fromCharCode(c < 0xd800 ? c : c + 0x800) }).join('')
  const x = pack(a), y = pack(b)
  if (names.length > 60_000) return
  return diff(x, y).map(([op, s]) => [op, [...s].map((c) => { const n = c.charCodeAt(0); return names[n < 0xd800 ? n : n - 0x800] }).join('')])
}
const tokens = (s: string) => s.match(/\\?[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*|\s+|[^\p{L}\p{N}\s]/gu) ?? []
/** Word by word, what was added and removed. Whole lines are matched first, so that long documents stay quick. */
export function changes(a: string, b: string): Change[] {
  const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? [], raw: Change[] = [], out: Change[] = []
  const la = lines(a), lb = lines(b)
  let p = 0; while (p < la.length && p < lb.length && la[p] === lb[p]) p++
  let q = 0; while (q < la.length - p && q < lb.length - p && la.at(-1 - q) === lb.at(-1 - q)) q++
  const ma = la.slice(p, la.length - q), mb = lb.slice(p, lb.length - q), coarse = ma.length + mb.length > 6000 ? undefined : byToken(ma, mb)
  raw.push([0, la.slice(0, p).join('')])
  let del = '', ins = ''
  const close = () => { if (del && ins) { const t = tokens(del), u = tokens(ins); raw.push(...((t.length + u.length < 6000 && byToken(t, u)) || [[-1, del], [1, ins]] as Change[])) } else raw.push([-1, del], [1, ins]); del = ins = '' }
  for (const [op, s] of coarse ?? [[-1, ma.join('')], [1, mb.join('')]] as Change[]) { if (op < 0) del += s; else if (op > 0) ins += s; else { close(); raw.push([0, s]) } }
  close(); raw.push([0, la.slice(la.length - q).join('')])
  // A word or two that happens to match in the middle of a rewritten sentence only makes it harder to read.
  const list = raw.filter((c) => c[1]), flush = () => { if (del) out.push([-1, del]); if (ins) out.push([1, ins]); del = ins = '' }
  list.forEach(([op, s], i) => {
    if (op < 0) del += s
    else if (op > 0) ins += s
    else if ((del || ins) && list[i + 1] && s.trim().length < 4 && !s.includes('\n')) { del += s; ins += s }
    else { flush(); const l = out.at(-1); if (l?.[0] === 0) l[1] += s; else out.push([0, s]) }
  })
  flush()
  return out
}
/** Long stretches that stayed the same, cut down to their edges. `null` stands for what was left out. */
export function trim(list: Change[], edge = 160): (Change | [null, number])[] {
  return list.flatMap(([op, s], i): (Change | [null, number])[] => {
    if (op || s.length < edge * 2 + 200) return [[op, s]]
    const a = i ? s.slice(0, edge).replace(/\S*$/, '') : '', b = i < list.length - 1 ? s.slice(-edge).replace(/^\S*/, '') : ''
    return [...(a ? [[0, a] as Change] : []), [null, countWords(read(s.slice(a.length, s.length - b.length)))], ...(b ? [[0, b] as Change] : [])]
  })
}

// ---------- reading the record ----------
/** What a file was called at each point. Entries use the name it had then. */
export function only(entries: Entry[], file: string): Entry[] {
  let name = file
  return [...entries].reverse().flatMap((e) => {
    if (e.t === 'renamed') { if (e.names![1] !== name) return []; name = e.names![0]; return [e] }
    if (e.t === 'off' || e.t === 'on' || e.t === 'began') return [{ ...e, files: e.files?.[name] ? { [name]: e.files[name] } : {} }]
    return e.files?.[name] ? [{ ...e, files: { [name]: e.files[name] } }] : []
  }).reverse()
}
export interface Dot { at: number; words: number; seen: boolean }
/** Words in the document over time. `seen` is false where the words changed without being written in Photon by the owner. */
export function dots(entries: Entry[]): Dot[] {
  const now = new Map<string, number>(), all: { at: number; set: () => void; seen: boolean }[] = []
  for (const e of entries) {
    if (e.t === 'renamed') { const [a, b] = e.names!; all.push({ at: e.start, seen: true, set: () => { const n = now.get(a); now.delete(a); if (n !== undefined && !now.has(b)) now.set(b, n) } }); continue }
    const f = Object.entries(e.files ?? {}), put = (k: 'from' | 'to') => () => f.forEach(([n, p]) => now.set(n, p[k]))
    if (!f.length && e.t !== 'began') continue
    if (e.t !== 'began') all.push({ at: e.away || e.t === 'on' ? e.end : e.start, seen: true, set: put('from') })
    all.push({ at: e.end, seen: e.t === 'began' || e.who === 'me' || f.every(([, p]) => p.from === p.to), set: put('to') })
  }
  const out: Dot[] = []
  for (const x of all.map((a, i) => ({ ...a, i })).sort((a, b) => a.at - b.at || a.i - b.i)) {
    x.set()
    const words = [...now.values()].reduce((a, b) => a + b, 0), l = out.at(-1)
    if (l && l.at === x.at && l.words === words) { l.seen &&= x.seen; continue }
    out.push({ at: x.at, words, seen: x.seen })
  }
  return out
}
const fmt = (at: number, o: Intl.DateTimeFormatOptions, zone?: string) => new Intl.DateTimeFormat('en-GB', { ...o, timeZone: zone }).format(at)
export const time = (at: number, zone?: string) => fmt(at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, zone)
export const date = (at: number, zone?: string) => fmt(at, { day: 'numeric', month: 'long', year: 'numeric' }, zone)
export const day = (at: number, zone?: string) => fmt(at, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, zone).replace(',', '')
export const moment = (at: number, zone?: string) => `${fmt(at, { day: 'numeric', month: 'short', year: 'numeric' }, zone)}, ${time(at, zone)}`
const num = (n: number) => n.toLocaleString('en-GB'), many = (n: number, w: string) => `${num(n)} ${w}${n === 1 ? '' : 's'}`
export function lasted(ms: number): string { const m = Math.max(1, Math.round(ms / MIN)), h = Math.floor(m / 60); return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min` }

export const SAYS: Record<Who, string> = { me: 'Written in Photon', other: 'Changed by someone it’s shared with', someone: 'Changed by someone. Photon can’t tell who', outside: 'Changed outside Photon' }
export const MEANS: [string, string][] = [
  ['Written in Photon', 'The words were put in through the owner’s own copy of Photon, or the owner’s sign-in. Photon can’t tell who was at the keyboard.'],
  ['Changed by someone it’s shared with', 'The change came from another person with a share link or an account. It isn’t counted as the owner’s writing.'],
  ['Changed by someone. Photon can’t tell who', 'The change arrived through syncing, so it could be the owner on another device or a person they work with. Changes found after Photon closed unexpectedly, and files that were deleted, are listed this way too.'],
  ['Changed outside Photon', 'The file changed without being edited in Photon: in another program, by a script, by syncing with Overleaf, or because a file was added.'],
  ['Added in one go', `At least ${BLOCK} new words went in at the same moment. That could be a quote, notes, text moved from another document, an older draft being restored, or something one of Photon’s own tools put in.`],
]
/** One entry in words: when, who, what happened, and anything worth explaining. */
export function tell(e: Entry, zone?: string, sameDay = true): { when: string; who: string; what: string; notes: string[] } {
  const f = Object.entries(e.files ?? {}), sum = (k: 'added' | 'removed') => f.reduce((n, [, p]) => n + p[k], 0), add = sum('added'), cut = sum('removed'), here = (at: number) => (sameDay ? time(at, zone) : moment(at, zone))
  if (e.t === 'began') return { when: here(e.start), who: 'Photon began keeping this record', what: `The document already had ${many(f.reduce((n, [, p]) => n + p.to, 0), 'word')}.`, notes: [] }
  if (e.t === 'off') return { when: here(e.start), who: 'The record was switched off', what: 'Nothing was noted until it was switched on again.', notes: [] }
  if (e.t === 'renamed') return { when: here(e.start), who: 'A file was renamed', what: `${e.names![0]} is now ${e.names![1]}.`, notes: [] }
  const from = f.reduce((n, [, p]) => n + p.from, 0), to = f.reduce((n, [, p]) => n + p.to, 0)
  if (e.t === 'on') return { when: here(e.start), who: 'The record was switched on again', what: f.length ? `While it was off, the files below went from ${num(from)} to ${many(to, 'word')}.` : 'The words hadn’t changed.', notes: f.map(([n]) => n) }
  const gone = f.filter(([, p]) => p.gone)
  const what = gone.length === f.length && f.length ? `${gone.map(([n]) => n).join(', ')} ${f.length > 1 ? 'were' : 'was'} deleted, with ${many(cut, 'word')}.`
    : !add && !cut ? 'No words added or removed. The changes were to equations, tables, layout or the order of the text.' : `${many(add, 'word')} added, ${num(cut)} removed.`
  const notes = f.length > 1 || !gone.length ? f.map(([n, p]) => `${n}: ${p.from === p.to ? '' : `${num(p.from)} to `}${many(p.to, 'word')}${p.gone ? ' (deleted)' : ''}`) : []
  for (const [, p] of f) for (const b of p.blocks ?? []) notes.push(b.late ? `${many(b.words, 'word')} arrived together at ${time(b.at, zone)}, after a lost connection. They may have been typed while it was down.` : `${many(b.words, 'word')} added in one go at ${time(b.at, zone)}${b.start ? `, starting “${b.start}”` : ''}`)
  const when = e.away ? `Some time between ${moment(e.start, zone)} and ${moment(e.end, zone)}, while Photon was closed` : e.end - e.start < MIN ? here(e.start) : `${here(e.start)} to ${here(e.end)}`
  return { when, who: SAYS[e.who ?? 'someone'], what, notes }
}
export interface Day { at: number; name: string; entries: Entry[]; added: number; removed: number; ms: number; gap: string }
/** Entries grouped by the day they're listed under, oldest first. `gap` says how long there was nothing before it. */
export function days(entries: Entry[], zone?: string): Day[] {
  const out: Day[] = [], on = (e: Entry) => (e.away ? e.end : e.start), num = (at: number) => { const [d, m, y] = fmt(at, { day: '2-digit', month: '2-digit', year: 'numeric' }, zone).split('/').map(Number); return Date.UTC(y, m - 1, d) / DAY }
  for (const e of [...entries].sort((a, b) => on(a) - on(b))) {
    const at = on(e), name = day(at, zone), l = out.at(-1), d = l?.name === name ? l : { at, name, entries: [], added: 0, removed: 0, ms: 0, gap: '' }
    if (d !== l) { const n = l ? num(at) - num(l.at) - 1 : 0; if (n > 0) d.gap = l!.entries.at(-1)!.t === 'off' ? `The record was off for ${many(n, 'whole day')}.` : `Nothing noted for ${many(n, 'day')}.`; out.push(d) }
    d.entries.push(e)
    if (e.t === 'write' && e.who === 'me') { for (const p of Object.values(e.files ?? {})) { d.added += p.added; d.removed += p.removed } d.ms += Math.max(MIN, e.end - e.start) }
  }
  return out
}

// ---------- the chart ----------
export const esc = (s: unknown) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
export interface Plot { w: number; h: number; top: number; base: number; x: (at: number) => number; y: (n: number) => number; svg: string }
/** Words over time as a line, with a diamond wherever the words changed without being written in Photon by the owner. */
export function plot(d: Dot[], zone?: string, w = 720): Plot | undefined {
  const t0 = d[0]?.at, t1 = d.at(-1)?.at
  if (t0 === undefined || t1 === undefined || t1 - t0 < MIN) return
  const h = 230, left = 46, right = 52, top = 14, base = h - 26, most = Math.max(10, ...d.map((p) => p.words))
  const unit = 10 ** Math.floor(Math.log10(most / 3)), step = [1, 2, 5, 10].map((k) => k * unit).find((k) => most / k <= 5)!, max = Math.ceil(most / step) * step
  const x = (at: number) => left + ((at - t0) / (t1 - t0)) * (w - left - right), y = (n: number) => base - (n / max) * (base - top), r = (n: number) => n.toFixed(1)
  const gap = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720].map((m) => m * MIN).concat([1, 2, 3, 7, 14, 30, 60, 91, 182, 365, 730, 1825].map((n) => n * DAY)).find((g) => (t1 - t0) / g <= 6) ?? t1 - t0
  const label = (at: number) => (gap < DAY ? time(at, zone) : t1 - t0 > 300 * DAY ? fmt(at, { month: 'short', year: 'numeric' }, zone) : fmt(at, { day: 'numeric', month: 'short' }, zone))
  const first = gap < DAY ? Math.ceil(t0 / gap) * gap : t0, marks: number[] = []
  for (let t = first; t <= t1; t += gap) marks.push(t)
  const line = d.map((p, i) => `${i ? 'L' : 'M'}${r(x(p.at))} ${r(y(p.words))}`).join(''), end = d.at(-1)!
  const svg = [
    `<svg class="rplot" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(`Words over time, from ${num(d[0].words)} on ${date(t0, zone)} to ${num(end.words)} on ${date(t1, zone)}`)}">`,
    ...Array.from({ length: Math.round(max / step) + 1 }, (_, i) => `<line class="grid" x1="${left}" x2="${w - right}" y1="${r(y(i * step))}" y2="${r(y(i * step))}"/><text x="${left - 7}" y="${r(y(i * step) + 3.5)}" text-anchor="end">${num(i * step)}</text>`),
    ...marks.map((t) => `<text x="${r(x(t))}" y="${h - 8}" text-anchor="${x(t) - left < 20 ? 'start' : 'middle'}">${esc(label(t))}</text>`),
    `<path class="area" d="${line}L${r(x(t1))} ${base}L${left} ${base}Z"/><path class="line" d="${line}"/>`,
    ...d.filter((p) => !p.seen).map((p) => `<path class="odd" d="M${r(x(p.at))} ${r(y(p.words) - 6)}l6 6l-6 6l-6 -6Z"/>`),
    ...(d.at(-1)!.seen ? [`<circle class="dot" cx="${r(x(t1))}" cy="${r(y(end.words))}" r="4"/>`] : []), `<text class="end" x="${r(x(t1) + 9)}" y="${r(y(end.words) + 4)}">${num(end.words)}</text></svg>`,
  ].join('')
  return { w, h, top, base, x, y, svg }
}
export const LEGEND = 'A diamond marks a change that didn’t come from the owner’s own Photon.'

// ---------- the page to hand in ----------
export const place = (hosted: boolean) => (hosted ? 'on the Photon server the student uses' : 'on the student’s own computer')
export const LINKS = (broken?: number) => (broken ? `Each entry is linked to the one before it, and the links don’t match from entry ${num(broken)} on. The log has been changed or damaged.` : 'Each entry is linked to the one before it, and the links still match. That only shows that nobody has casually edited the log. Someone who knew how could rebuild it.')
export interface Sheet { title: string; author?: string; note?: string; data: RecordData; drafts: { file: string; list: Draft[] }[]; full: { file: string; at: number; name?: string; text: string }[]; zone?: string; now: number }
const CSS = `:root{color-scheme:light}body{font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1c272d;background:#fff;max-width:760px;margin:32px auto;padding:0 20px}h1{font-size:26px;line-height:1.25;margin:0 0 4px}h2{font-size:18px;margin:32px 0 8px}h3{font-size:15px;margin:20px 0 4px}p{margin:6px 0}.soft,small{color:#56666e}.box{background:#f3f6f7;border:1px solid #d0d9dd;border-radius:8px;padding:10px 16px;margin:18px 0}table{border-collapse:collapse;width:100%;margin:8px 0}td,th{text-align:left;padding:5px 10px 5px 0;border-bottom:1px solid #e3e7e9;vertical-align:top}td.n,th.n{text-align:right;padding-right:0;white-space:nowrap}ul{margin:3px 0 3px;padding-left:18px}.entry{margin:8px 0 10px;padding-left:12px;border-left:3px solid #1b6a86;break-inside:avoid}.entry.not{border-left-color:#9a6100;border-left-style:dashed}.entry b{font-weight:600}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.5 Menlo,Consolas,monospace;background:#f8fafa;border:1px solid #d0d9dd;border-radius:6px;padding:12px}.rplot{width:100%;height:auto}.rplot text{font:11px system-ui,sans-serif;fill:#56666e}.rplot .end{fill:#1c272d;font-weight:600}.rplot .grid{stroke:#e3e7e9}.rplot .area{fill:#1b6a86;opacity:.1}.rplot .line{fill:none;stroke:#1b6a86;stroke-width:2;stroke-linejoin:round}.rplot .dot{fill:#1b6a86;stroke:#fff;stroke-width:2}.rplot .odd{fill:#fff;stroke:#9a6100;stroke-width:2}@media print{body{margin:0;max-width:none;font-size:11pt}h2,h3{break-after:avoid}tr,.rplot{break-inside:avoid}.draft{break-before:page}pre{border:0;padding:0;background:none}}`
/** One web page with everything in it: no scripts, no links, and nothing that loads from anywhere else. */
export function sheet(o: Sheet): string {
  const { data: d, zone, now } = o, began = d.entries.find((e) => e.t === 'began'), mine = d.entries.filter((e) => e.t === 'write' && e.who === 'me'), all = days(d.entries, zone), busy = all.filter((x) => x.ms), p = dots(d.entries), g = plot(p, zone), total = (k: 'added' | 'removed') => mine.reduce((n, e) => n + Object.values(e.files ?? {}).reduce((m, f) => m + f[k], 0), 0)
  const where = place(d.hosted), ms = busy.reduce((n, x) => n + x.ms, 0), tz = zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, li = (x: string[]) => (x.length ? `<ul>${x.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''), several = d.files.length > 1
  const body = [
    `<h1>${esc(o.title)}</h1>`, `<p class="soft">${o.author ? `${esc(o.author)}. ` : ''}Record of drafts, saved from Photon on ${esc(date(now, zone))} at ${esc(time(now, zone))}. Times are for ${esc(tz.replace(/_/g, ' '))}.</p>`,
    `<div class="box"><p><b>What this page is.</b> Photon is a LaTeX editor. While it was open, it noted when this document changed and kept copies along the way. This page is meant to help the student and the teacher talk about how the work was written.</p><p><b>What it isn’t.</b> It isn’t proof of who wrote the work. The record and the drafts are kept ${where}, where files can be changed, and this page can be edited too. Photon can’t tell who was at the keyboard.</p><p>${esc(LINKS(d.broken))}</p></div>`,
    ...(o.note?.trim() ? [`<h2>A note from the student</h2>${o.note.trim().split(/\n{2,}/).map((x) => `<p>${esc(x).replace(/\n/g, '<br>')}</p>`).join('')}`] : []),
    '<h2>In short</h2>', `<table>${[
      ...(began ? [['Photon began keeping this record', `${date(began.start, zone)}, when the document had ${many(Object.values(began.files ?? {}).reduce((n, f) => n + f.to, 0), 'word')}`]] : []),
      ['Words now', num(d.files.reduce((n, f) => n + f.words, 0))],
      ['Written in the owner’s Photon', mine.length ? `${many(total('added'), 'word')} added and ${num(total('removed'))} removed, in ${many(mine.length, 'session')} on ${many(busy.length, 'day')}, about ${lasted(ms)} in all` : 'Nothing yet'],
      ['Other changes', (() => { const x = (['other', 'someone', 'outside'] as const).map((w) => [w, d.entries.filter((e) => e.who === w).length] as const).filter(([, n]) => n); return x.length ? x.map(([w, n]) => `${SAYS[w]}: ${n}`).join('; ') : 'None noted' })()],
      ...(d.on ? [] : [['Now', 'The record is switched off']]),
    ].map(([a, b]) => `<tr><th>${esc(a)}</th><td>${esc(b)}</td></tr>`).join('')}</table>`,
    `<p class="soft">Word counts are Photon’s own, without equations, tables, captions or references. A new session starts after 15 minutes without a change.</p>`,
    ...(g ? ['<h2>Words over time</h2>', g.svg, ...(p.some((x) => !x.seen) ? [`<p class="soft">${esc(LEGEND)}</p>`] : [])] : []),
    '<h2>Day by day</h2>', ...(all.length ? all.map((x) => `${x.gap ? `<p class="soft">${esc(x.gap)}</p>` : ''}<h3>${esc(x.name)}${x.added || x.removed ? ` <small>${esc(`${many(x.added, 'word')} added, ${num(x.removed)} removed, about ${lasted(x.ms)}`)}</small>` : ''}</h3>${x.entries.map((e) => { const t = tell(e, zone); return `<div class="entry${e.t === 'write' && e.who !== 'me' ? ' not' : ''}"><b>${esc(t.when)}</b><br>${esc(t.who)}. ${esc(t.what)}${li(t.notes)}</div>` }).join('')}`) : ['<p>Nothing has been noted yet.</p>']),
    ...o.drafts.filter((f) => f.list.length).map((f) => `<h2>Drafts kept${several || o.drafts.length > 1 ? ` of ${esc(f.file)}` : ''}</h2><p class="soft">Photon keeps every copy from the last day, then thins older ones to one an hour and later one a day. The first draft and the named ones always stay.</p><table><tr><th>When</th><th>Name</th><th class="n">Words</th></tr>${f.list.map((x) => `<tr><td>${esc(moment(x.at, zone))}</td><td>${esc(x.name ?? '')}</td><td class="n">${num(x.words)}</td></tr>`).join('')}</table>`),
    ...o.full.map((x) => `<section class="draft"><h2>${esc(x.name ? `${x.name}: ` : '')}${esc(x.file)} on ${esc(moment(x.at, zone))}</h2><p class="soft">${many(new Counter().total(x.text), 'word')}. This is the LaTeX code, as it was saved.</p><pre>${esc(x.text)}</pre></section>`),
    '<h2>What the words mean</h2>', `<table>${MEANS.map(([a, b]) => `<tr><th>${esc(a)}</th><td>${esc(b)}</td></tr>`).join('')}</table>`,
  ]
  return `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(o.title)}: record of drafts</title>\n<style>${CSS}</style>\n</head>\n<body>\n${body.join('\n')}\n</body>\n</html>\n`
}
