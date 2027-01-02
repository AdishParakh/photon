// Turns the layout of a PDF back into a document. A PDF only knows where each letter goes, so paragraphs, headings, lists,
// notes and tables are worked out from positions and fonts. Anything that can't be worked out is kept as a picture, never guessed.
import { mathText } from '../server/omml.ts'
import type { Box, Crop, PdfLayout, PdfPage, Run } from './pdflayout.ts'
import { LIMITS } from './pdflayout.ts'
import { texText } from './totex.ts'

export interface FromPdf { title: string; body: string; extra: string; notes: string[]; count: { words: number; equations: number; figures: number; tables: number; footnotes: number }; crops: Crop[] }

interface Area { x: number; y: number; r: number; b: number }
interface Col { x: number; r: number }
interface Line extends Area { page: number; base: number; s: number; runs: Run[]; odd: Run[]; text: string; col: Col; more?: Line[] }
type Item = { page: number; y: number; line?: Line; fig?: Area & { dots: number }; table?: Area & { rows?: Line[][]; dots: number }; eq?: Area & { no?: string }; cap?: Line[] }
interface Tok { k: 'text' | 'math' | 'sup' | 'sub' | 'pic' | 'note'; t: string; b?: boolean; i?: boolean; tt?: boolean; to?: string }
interface Block { kind: 'p' | 'h' | 'title' | 'li' | 'table' | 'fig' | 'eq' | 'code'; lines: Line[]; tex: string; plain: string; level?: number; num?: boolean; mark?: string; x?: number; depth?: number; centre?: boolean; quote?: boolean; no?: string; cap?: string; label?: string; style?: string; page: number; front?: boolean }

const FIG = String.raw`Figure|Fig\.?|Graph|Image|Diagram|Chart|Picture`
const BULLET = /^[•◦▪‣●○■□∙·⋄▶➢✓\uf0b7\uf0a7\u2217*–—-]$/, NUMBER = /^(\(?(?:\d{1,2}|[a-zA-Z]|[ivxIVX]{1,5})[.)])$/
const FUNCS = /^(arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|log|ln|lim|max|min|exp|det|dim|gcd|sup|inf|arg|deg|ker)$/
/** Large signs, and roots, hang down from where they're placed instead of standing on it. */
const hangs = (r: Run) => r.m === 5 || (!!r.m && /√/.test(r.t))
const ink = (r: Run): Area => (hangs(r) ? { x: r.x, r: r.x + Math.max(r.w, 1), y: r.y - r.s * 0.05, b: r.y + r.s * 1.02 } : { x: r.x, r: r.x + r.w, y: r.y - r.s * 0.74, b: r.y + r.s * 0.24 })
const ACCENT = /^[ˆ˜¯˙¨´`ˇ˘~^˚\u20d6\u20d7\u0300-\u036f]$/
const area = (b: Box): Area => ({ x: b.x, y: b.y, r: b.x + b.w, b: b.y + b.h })
const meet = (a: Area, b: Area, pad = 0) => a.x <= b.r + pad && b.x <= a.r + pad && a.y <= b.b + pad && b.y <= a.b + pad
const join = <T extends Area>(a: T, b: Area): T => { a.x = Math.min(a.x, b.x); a.y = Math.min(a.y, b.y); a.r = Math.max(a.r, b.r); a.b = Math.max(a.b, b.b); return a }
const common = (l: number[], step = 0.5, weight = (_: number) => 1) => { const n = new Map<number, number>(); l.forEach((x, i) => { const k = Math.round(x / step) * step; n.set(k, (n.get(k) ?? 0) + weight(i)) }); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] }
const words = (s: string) => s.match(/\p{L}{3,}/gu)?.length ?? 0
/** Text as it was typed: whole letters where the PDF has a joined pair or an accent drawn on its own. */
const mend = (s: string) => s.normalize('NFC').replace(/[\ufb00-\ufb06]/g, (c) => c.normalize('NFKC')).replace(/([´`¨ˆ˜ˇ¸˚])\s?([A-Za-zı])/g, (m, a: string, c: string) => { const o = (c === 'ı' ? 'i' : c) + ({ '´': '\u0301', '`': '\u0300', '¨': '\u0308', ˆ: '\u0302', '˜': '\u0303', ˇ: '\u030c', '¸': '\u0327', '˚': '\u030a' } as Record<string, string>)[a]; const n = o.normalize('NFC'); return n.length === 1 ? n : m }).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')

/** Runs that share a line. Raised and lowered ones join the line they belong to. */
function toLines(runs: Run[], page: number): Line[] {
  const out: Line[] = [], hung = runs.filter(hangs), hats = runs.filter((r) => r.m && !hangs(r) && ACCENT.test(r.t.trim()) && runs.some((q) => q !== r && q.x < r.x + r.w && q.x + q.w > r.x && q.y >= r.y - 0.5 && q.y < r.y + r.s))
  for (const r of runs.filter((r) => !hangs(r) && !hats.includes(r)).sort((a, b) => Math.round(b.s) - Math.round(a.s) || a.y - b.y || a.x - b.x)) {
    let best: Line | undefined, score = Infinity, over = false
    for (const l of out) {
      const d = r.y - l.base, small = r.s < l.s * 0.86
      if (small ? d < -l.s * 0.66 || d > l.s * 0.52 : Math.abs(d) > l.s * 0.22) continue
      if (over && !small) continue
      if (small && ![...l.runs, ...hung.filter((q) => q.y < l.base && q.y + q.s * 1.3 > l.base)].some((q) => r.x < q.x + q.w + r.s && r.x + r.w > q.x - r.s)) continue
      const k = Math.abs(d + (small ? l.s * 0.1 : 0)); if (k < score || (small && !over)) { over = small; score = k; best = l }
    }
    if (best) { best.runs.push(r); const y = best.y, b = best.b; join(best, ink(r)); if (r.s < best.s * 0.86) { best.y = Math.min(y, best.y); best.b = Math.max(b, best.b) } }
    else out.push({ page, base: r.y, s: r.s, runs: [r], odd: [], text: '', col: { x: 0, r: 0 }, ...ink(r) })
  }
  const loose: Line[] = []
  for (const r of hung) {
    const a = ink(r), l = out.filter((o) => o.base > r.y + r.s * 0.1 && o.base < a.b + r.s * 0.25 && o.runs.some((q) => a.x < q.x + q.w + r.s * 1.5 && a.r > q.x - r.s * 1.5)).sort((p, q) => Math.abs(p.base - r.y - r.s * 0.75) - Math.abs(q.base - r.y - r.s * 0.75))[0]
    if (l) l.odd.push(r); else loose.push({ page, base: r.y, s: r.s, runs: [r], odd: [], text: '', col: { x: 0, r: 0 }, ...a })
  }
  // An accent such as an arrow is placed on its own, above its letter.
  for (const r of hats) { const l = out.filter((o) => o.base >= r.y - 0.5 && o.base < r.y + r.s && o.x < r.x + r.w && o.r > r.x).sort((p, q) => p.base - q.base)[0]; if (l) l.odd.push(r) }
  out.push(...loose)
  return out.map(settle).sort((a, b) => a.base - b.base)
}
function settle(l: Line): Line {
  l.runs.sort((a, b) => a.x - b.x)
  l.text = ''
  l.runs.forEach((r, i) => { const p = l.runs[i - 1]; l.text += (p && r.x - p.x - p.w > l.s * 0.13 && !/\s$/.test(l.text) ? ' ' : '') + r.t })
  l.text = mend(l.text).replace(/\s+/g, ' ').trim()
  return l
}
const part = (l: Line, runs: Run[]): Line => { const a = runs.map(ink).reduce((x, y) => join(x, y)); return settle({ ...l, ...a, runs: [...runs], odd: l.odd.filter((r) => r.x > a.x - l.s * 1.5 && r.x < a.r + l.s * 1.5) }) }
const wordy = (l: Line) => l.runs.reduce((n, r) => n + (r.m || r.s < l.s * 0.86 ? 0 : (r.t.match(/[A-Za-zÀ-ž]{3,}/g) ?? []).filter((w) => !FUNCS.test(w)).length), 0)

export function fromPdf(doc: PdfLayout): FromPdf {
  const pages = doc.pages
  const crops: Crop[] = [], strange = new Set<string>(), did = new Map<string, number>(), names = { figure: 0, equation: 0, table: 0, page: 0 }
  const tally = (k: string) => did.set(k, (did.get(k) ?? 0) + 1), n = (k: string) => did.get(k) ?? 0
  const crop = (kind: keyof typeof names, page: number, a: Area, dots = 4) => {
    if (crops.length >= LIMITS.crops) { tally('too many'); return '' }
    const p = pages[page], x = Math.max(0, a.x), y = Math.max(0, a.y), w = Math.min(p.w, a.r) - x, h = Math.min(p.h, a.b) - y, file = `figures/${kind}-${++names[kind]}.png`
    crops.push({ file, page, x, y, w, h, dots: Math.min(dots, 3500 / Math.max(w, h)) })
    return file
  }
  const all = pages.flatMap((p) => p.runs), body = common(all.map((r) => r.s), 0.25, (i) => all[i].t.length) ?? 11

  // ----- what's a picture, what's a table, and what's text -----
  const items: Item[] = [], rules: Area[][] = []
  const left = pages.map((p, page) => {
    const { figs, runs, lines } = pictures(dotted({ ...p, runs: unnumbered(p.runs) }), body)
    rules[page] = lines
    return { figs, runs, rows: toLines(runs, page) }
  })
  furniture(left.map((x) => x.rows), pages, rules)
  const gutter = columns(left.map((x) => x.rows), pages)
  const typical = new Map<number, Col>() // where the text starts and stops, for each column
  const flows = left.map(({ figs, rows }, page) => {
    const w = pages[page].w, g = gutter[page], tabs = tables(rows, rules[page], page)
    const free = rows.filter((l) => !tabs.some((t) => t.used.has(l)))
    type Bit = Item & { a: Area; side: 0 | 1 | 2 }
    const side = (a: Area): 0 | 1 | 2 => (!g || (a.x < g - 4 && a.r > g + 4) ? 0 : (a.x + a.r) / 2 < g ? 1 : 2), bits: Bit[] = []
    const lastWide = g && page === 0 ? Math.max(0, ...free.filter((l) => side(l) === 0 && l.runs.some((r) => r.x < g - 4 && r.x + r.w > g + 4) && l.y < pages[0].h * 0.45).map((l) => l.base)) : 0
    for (const l of free) {
      const cut = g ? l.runs.findIndex((r) => r.x >= g - 3) : -1
      // Two columns can share a baseline. Lines in a title block can have a gap down the middle too.
      if (g && cut > 0 && l.runs[cut - 1].x + l.runs[cut - 1].w <= g + 3) {
        const a = part(l, l.runs.slice(0, cut)), b = part(l, l.runs.slice(cut))
        const title = page === 0 && (l.base < lastWide || (l.base < pages[0].h * 0.4 && a.x > w * 0.2 && b.r < w * 0.8 && !free.some((o) => o.base < l.base && o !== l && side(o) !== 0)))
        if (!title) { bits.push({ page, y: a.y, line: a, a, side: 1 }, { page, y: b.y, line: b, a: b, side: 2 }); continue }
        bits.push({ page, y: l.y, line: l, a: l, side: 0 }); continue
      }
      bits.push({ page, y: l.y, line: l, a: l, side: side(l) })
    }
    for (const f of figs) bits.push({ page, y: f.y, fig: f, a: f, side: side(f) })
    for (const t of tabs) bits.push({ page, y: t.y, table: t, a: t, side: side(t) })
    for (const k of (g ? [1, 2, 0] : [0, 1, 2]) as (0 | 1 | 2)[]) {
      const l = bits.filter((b) => b.side === k && b.line && Math.abs(b.line.s - body) < 0.8 && wordy(b.line) > 3).map((b) => b.a)
      const c = k === 0 && g && typical.has(1) && typical.has(2) ? { x: typical.get(1)!.x, r: typical.get(2)!.r } : l.length > 3 ? { x: common(l.map((a) => a.x), 1) ?? 0, r: Math.max(...l.map((a) => a.r)) } : typical.get(k) ?? (l.length ? { x: Math.min(...l.map((a) => a.x)), r: Math.max(...l.map((a) => a.r), w - Math.min(...l.map((a) => a.x))) } : { x: w * 0.12, r: w * 0.88 })
      if (l.length > 3 && !typical.has(k)) typical.set(k, c)
      for (const b of bits) if (b.side === k && b.line) b.line.col = c
    }
    // Read down the left, then the right, but stop at anything that runs across both.
    const wide = bits.filter((b) => b.side === 0).sort((a, b) => a.y - b.y), out: Bit[] = []
    const between = (a: number, b: number) => { for (const s of [1, 2]) out.push(...bits.filter((x) => x.side === s && x.y >= a && x.y < b).sort((x, y) => x.y - y.y)) }
    let from = -Infinity
    for (const x of wide) { between(from, x.y); out.push(x); from = x.y }
    between(from, Infinity)
    return out
  })

  // ----- notes at the foot of a page -----
  const noted = new Map<string, Line[]>(), used = new Set<string>()
  let tail: Line[] | undefined
  flows.forEach((bits, page) => {
    for (const s of [0, 1, 2]) {
      const mine = bits.filter((b) => b.side === s && b.line), c = mine[0]?.line!.col
      if (!c) continue
      const bar = rules[page].filter((a) => a.b - a.y < 2 && a.r - a.x > 25 && a.r - a.x < (c.r - c.x) * 0.6 && Math.abs(a.x - c.x) < 6 && a.y > pages[page].h * 0.25).at(-1)
      let foot = bar ? mine.filter((b) => b.line!.base > bar.y) : []
      if (!foot.length) { const i = mine.findLastIndex((b) => b.line!.s > body - 0.7); foot = mine.slice(i + 1); if (!/^[\d∗*⋆★†‡]/.test(foot[0]?.line!.text ?? '') || foot[0].line!.runs[0].s > foot[0].line!.s * 0.86) continue }
      if (!foot.length || foot.some((b) => b.line!.s > body - 0.6)) continue
      for (const b of foot) {
        const l = b.line!, m = /^(\d{1,3}|[∗*⋆★†‡\ufffd]{1,3})/.exec(l.runs[0].t.trim())
        if (m && (l.runs[0].s < l.s * 0.86 || /^\d{1,3}\s+\S/.test(l.text)) && l.runs.length > 1) { tail = [part(l, l.runs.slice(1))]; noted.set(`${page}:${m[1]}`, tail) } else if (tail && foot[0] !== b) tail.push(l); else if (bar) { tail = [l]; noted.set(`${page}:-${noted.size}`, tail) } else continue
        bits.splice(bits.indexOf(b), 1)
      }
    }
  })
  for (const f of flows) items.push(...f)

  // ----- the old contents page: lines that end in a page number, away from the words, going up -----
  const pageNo = (x?: Item) => { const l = x?.line, r = l?.runs.at(-1), p = l?.runs.at(-2); return l && r && p && /^\d{1,3}$/.test(r.t.trim()) && r.x - p.x - p.w > l.s * 1.5 && r.x + r.w > l.col.r - 40 ? +r.t : undefined }
  for (let i = 0; i < items.length; i++) {
    let j = i, last = 0
    for (let k; items[j] && ((k = pageNo(items[j])) !== undefined && k >= last || /(?:\.\s?){4,}\s*\d+$/.test(items[j].line?.text ?? '')); j++) last = k ?? last
    if (j - i < 3) continue
    const h = items[i - 1]?.line, head = h && h.text.length < 40 && (h.s > body + 0.7 || h.runs.every((r) => r.b)) ? 1 : 0
    items.splice(i - head, j - i + head); i -= head + 1
  }

  // ----- captions, so that they don't get mixed up with the sentences around them -----
  for (let i = 0; i < items.length; i++) {
    const x = items[i]; if (!x.fig && !x.table) continue
    const a = (x.fig ?? x.table)!, re = new RegExp(String.raw`^(?:${x.fig ? FIG : 'Table'})\s*\d+\s*([.:–—-])?`, 'i')
    const near = items.map((o, j) => ({ o, j })).filter(({ o }) => o.line && o.page === x.page && re.test(o.line.text) && o.line.x < a.r + 20 && o.line.r > a.x - 20)
      .map(({ o, j }) => ({ j, l: o.line!, gap: o.line!.y >= a.b - 4 ? o.line!.y - a.b : a.y - o.line!.b })).filter(({ l, gap }) => gap > -6 && gap < 60 && (re.exec(l.text)![1] || l.s < body - 0.4 || Math.abs((l.x + l.r) / 2 - (a.x + a.r) / 2) < 8)).sort((p, q) => p.gap - q.gap)[0]
    if (!near) continue
    let end = near.j + 1
    for (let p = near.l; items[end]?.line; end++) { const l = items[end].line!, up = near.l.b < a.y + 4; if (l.page !== p.page || Math.abs(l.s - near.l.s) > 0.4 || l.base - p.base > l.s * 1.6 || l.base < p.base || (up && l.base > a.y) || end - near.j > 12) break; p = l }
    x.cap = items.slice(near.j, end).map((o) => o.line!); items.splice(near.j, end - near.j)
    if (near.j < i) i -= end - near.j
  }

  // ----- equations on their own line -----
  for (let i = 0; i < items.length; i++) {
    const l = items[i].line
    if (!l || !display(l)) continue
    const near = (j: number, a: Area) => { const o = items[j]?.line; return o && o.page === l.page && o.col === l.col && wordy(o) <= 3 && o.x > o.col.x + 10 && o.y < a.b + 4 && o.b > a.y - 4 && (display(o) || o.text.length < 24 || (!wordy(o) && [...o.runs, ...o.odd].some((r) => r.m))) ? o : undefined }
    const a: Area = { x: l.x, y: l.y, r: l.r, b: l.b }, group = [l]
    let from = i, to = i
    for (let o; (o = near(from - 1, a)); from--) { group.push(o); join(a, o) }
    const numbered = (o: Line) => /\(\d+(\.\d+)*[a-z]?\)$/.test(o.text) && o.r > o.col.r - 12
    let has = group.some(numbered)
    for (let o; (o = near(to + 1, a)); to++) { if (has && numbered(o) && o.y > a.b - 2) break; group.push(o); join(a, o); has ||= numbered(o) }
    const runs = group.flatMap((o) => [...o.runs, ...o.odd]), no = has ? /\((\d+(?:\.\d+)*[a-z]?)\)$/.exec(group.find(numbered)!.text)![1] : undefined
    const shape = runs.filter((r) => !(no && r.x > l.col.r - 40 && r.t.replace(/[()\s]/g, '') && no.includes(r.t.replace(/[()\s]/g, ''))) && !(no && /^[()]$/.test(r.t.trim()) && r.x > l.col.r - 40)).map(ink).reduce((p: Area | undefined, q) => (p ? join(p, q) : { ...q }), undefined) ?? a
    for (const r of rules[l.page]) if (meet(r, shape, 1)) join(shape, r)
    const above = items[from - 1]?.page === l.page ? items[from - 1] : undefined, below = items[to + 1]?.page === l.page ? items[to + 1] : undefined
    const top = above?.line && above.line.b <= shape.y + 2 ? above.line.b + 0.5 : 0, end = below?.line && below.line.y >= shape.b - 2 ? below.line.y - 0.5 : 1e9
    const eq = { x: shape.x - 4, r: shape.r + 4, y: Math.min(shape.y, Math.max(top, shape.y - 4)), b: Math.max(shape.b, Math.min(end, shape.b + 6)), no }
    items.splice(from, to - from + 1, { page: l.page, y: a.y, eq })
    i = from
  }
  function display(l: Line) {
    const no = /\(\d+(\.\d+)*[a-z]?\)$/.test(l.text) && l.r > l.col.r - 12, mid = Math.abs((l.x + l.r) / 2 - (l.col.x + l.col.r) / 2) < (l.col.r - l.col.x) * 0.08
    return l.s < body * 1.15 && [...l.runs, ...l.odd].some((r) => r.m && !BULLET.test(r.t.trim())) && wordy(l) <= 3 && l.x > l.col.x + 10 && (no || mid || (!wordy(l) && /[=≅≈≡<>≤≥∝]/.test(l.text))) && !NUMBER.test(l.text.split(' ')[0])
  }

  // ----- the words of a line -----
  const seenWords = new Set(all.flatMap((r) => r.t.toLowerCase().match(/[\p{L}]+(?:-[\p{L}]+)+|[\p{L}]{4,}/gu) ?? []))
  let inline = 0
  const toks = (l: Line, notes = true): Tok[] => {
    const out: Tok[] = [], bars = rules[l.page].filter((a) => a.r - a.x < 200 && a.b - a.y < 1.6 && a.y > l.base - l.s * 0.95 && a.y < l.base + l.s * 0.02 && a.x > l.x - 3 && a.r < l.r + 3)
    // Pull apart runs that hold both words and the plain digits and signs of a formula.
    const runs: (Run & { f?: boolean; pos: 0 | 1 | -1 })[] = []
    const flat = [...l.runs.map((r) => ({ ...r, t: mend(r.t) })), ...l.odd.map((r): Run => ({ ...r, t: '\uffff', m: 5 }))].sort((p, q) => p.x - q.x), size = l.s
    flat.forEach((r, i) => {
      const p = flat[i - 1], q = flat[i + 1], pos = r.t !== '\uffff' && r.s < size * 0.86 ? (r.y < l.base - size * 0.14 ? 1 : r.y > l.base + size * 0.06 ? -1 : 0) : 0
      const accent = (o: Run) => ACCENT.test(o.t.trim()) && l.runs.some((q) => q !== o && q.m && q.x < o.x + o.w && q.x + q.w > o.x), lost = (o: Run) => (/[\ufffd\ue000-\uf8ff]/.test(o.t) && !BULLET.test(o.t.trim())) || accent(o as Run), math = (o?: Run) => !!o && (!!o.m || lost(o)) && !BULLET.test(o.t.trim()) && /[^\s.,;:'"]/.test(o.t)
      if (r.m || (lost(r) && r.t.trim().length < 12)) { runs.push({ ...r, f: /^\s*[.,]\s*$/.test(r.t) ? undefined : !BULLET.test(r.t.trim()) || i > 0, pos }); return }
      let a = 0, b = r.t.length
      if (!pos && p && (math(p) || (p.m && /^[.,]$/.test(p.t.trim()) && math(flat[i - 2])) || (p.s < size * 0.86 && math(flat[i - 2])))) {
        const h = /^\s*(?:[=+\-−–(<>/|[\])!]|\d)[\d\s=+\-−–()[\].,/|<>!]*/.exec(r.t)?.[0].replace(/[\s.,(\[\-–]+$/, '') ?? ''
        if (h.trim() && !/^\s*[)\]]*$/.test(h) && (r.x - p.x - p.w < size * 0.5) && !/^\s*[–\-(]\s*$/.test(h) && !/^\p{L}/u.test(r.t.slice(h.length))) a = h.length
        else if (/^[)\]]/.test(r.t) && l.runs.slice(0, i).some((o) => o.m)) a = 0
      }
      if (!pos && q && (math(q) || q.s < size * 0.86) && q.x - r.x - r.w < size * 0.5) {
        const h = /(?:^|(?<=\s))(?:\d[\d.]*|[\d(][\d\s.+\-−=(/]*[=+\-−(/])\s*$/.exec(r.t.slice(a))?.[0] ?? '', up = q.s < size * 0.86 && !q.m
        if (h.trim() && (math(q) || (up && /^[\-−–]\d/.test(q.t))) && h.length < r.t.length - a + 1) b = r.t.length - h.length
      }
      const per = r.w / Math.max(1, r.t.length), cut = (x: number, y: number, f: boolean) => { if (r.t.slice(x, y).length) runs.push({ ...r, t: r.t.slice(x, y), x: r.x + per * x, w: per * (y - x), f, pos }) }
      cut(0, a, true)
      let from = a
      if (!pos) for (const k of (doc.links ?? []).filter((q) => q.page === l.page && q.w < r.w * 0.9 && r.y - r.s * 0.3 > q.y && r.y - r.s * 0.3 < q.y + q.h && q.x > r.x - 3 && q.x + q.w < r.x + r.w + 3).sort((x, y) => x.x - y.x)) {
        // The run is one string, so the nearest gaps between words show where the link starts and stops.
        const snap = (x: number) => { const at = (x - r.x) / per; return [0, r.t.length, ...[...r.t.matchAll(/\s+/g)].flatMap((g) => [g.index, g.index + g[0].length])].sort((p, q) => Math.abs(p - at) - Math.abs(q - at))[0] }
        const x = Math.max(from, snap(k.x)), y = Math.min(b, snap(k.x + k.w)); if (y <= x) continue
        cut(from, x, false); runs.push({ ...r, t: r.t.slice(x, y), x: k.x + 0.1, w: k.w - 0.2, f: false, pos }); from = y
      }
      cut(from, b, false); cut(b, r.t.length, true)
    })
    runs.forEach((r, i) => { if (r.f === undefined) r.f = !!runs[i - 1]?.f && !!runs[i + 1]?.f })
    const note = (r: Run & { pos: number }) => r.pos > 0 && noted.has(`${l.page}:${r.t.trim()}`)
    // An index above and one below in the same place, or an index on a slanted letter, is a formula whatever the font.
    for (let i = 0; i < runs.length; i++) {
      if (!runs[i].pos || note(runs[i])) continue
      let j = i; while (runs[j + 1]?.pos && !note(runs[j + 1]) && runs[j + 1].x - runs[j].x - runs[j].w < size * 0.3) j++
      const p = runs[i - 1], near = p && runs[i].x - p.x - p.w < size * 0.2, letter = near && !p.pos && (p.i || p.b) && /(^|\s)[A-Za-z]$/.test(p.t)
      if (letter && p.t.length > 1 && !p.f) { const per = p.w / p.t.length; runs.splice(i, 0, { ...p, t: p.t.slice(-1), x: p.x + p.w - per, w: per, f: true }); p.t = p.t.slice(0, -1); p.w -= per; i++; j++ } else if (letter) p.f = true
      if (letter || new Set(runs.slice(i, j + 1).map((q) => q.pos)).size > 1) for (let k = i; k <= j; k++) runs[k].f = true
      i = j
    }
    // A raised or lowered piece beside a formula is part of it.
    runs.forEach((r, i) => { if (r.pos && !r.f && (runs[i - 1]?.f && r.x - runs[i - 1].x - runs[i - 1].w < size * 0.2 || (runs[i + 1]?.f && runs[i + 1].pos))) r.f = true })
    // An operator name such as sin, standing next to a formula.
    runs.forEach((r, i) => { if (!r.f && !r.pos && FUNCS.test(r.t.trim()) && (runs[i + 1]?.f || runs[i - 1]?.f)) r.f = true })
    runs.sort((a, b) => a.x - b.x)
    // "2.62 x 10" can come as 2, then a point from the maths font, then the rest.
    for (let i = 1; i < runs.length - 1; i++) {
      const p = runs[i - 1], d = /\d+$/.exec(p.t)?.[0]
      if (!/^\s*[.,]\s*$/.test(runs[i].t) || !runs[i].m || p.f || p.pos || !d || !runs[i + 1].f || !/^\d/.test(runs[i + 1].t)) continue
      runs[i].f = true; if (d.length === p.t.length) { p.f = true; continue }
      const per = p.w / p.t.length; runs.splice(i, 0, { ...p, t: d, x: p.x + p.w - per * d.length, w: per * d.length, f: true }); p.t = p.t.slice(0, -d.length); p.w -= per * d.length; i++
    }
    const inBar = (r: Run) => bars.some((a) => r.x + r.w > a.x - 0.5 && r.x < a.r + 0.5)
    for (const r of runs) if (!r.f && inBar(r) && r.t.length < 25 && r.s < size * 0.86) r.f = true
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i], p = runs[i - 1], space = p && (/\s$/.test(p.t) || /^\s/.test(r.t) || r.x - p.x - p.w > size * 0.13)
      if (space && !(r.f && p.f)) out.push({ k: 'text', t: ' ' })
      if (r.f) {
        let j = i; while (runs[j + 1]?.f && runs[j + 1].x - Math.max(...runs.slice(i, j + 1).map((q) => q.x + q.w)) < size * 0.9) j++
        const span = runs.slice(i, j + 1); i = j
        const t = span.some((q) => inBar(q)) ? undefined : formula(span)
        if (t === '') { out.push({ k: 'text', t: span.map((q) => q.t).join('') }); continue }
        inline++
        if (t !== undefined) { out.push({ k: 'math', t }); continue }
        const a = span.map(ink).reduce((x, y) => join(x, y)); for (const q of bars) if (meet(q, a, 1)) join(a, q)
        a.x -= 0.5; a.r += 0.5; a.y -= 0.6; a.b += 0.6
        const f = crop('equation', l.page, a, 6); if (!f) { out.push({ k: 'text', t: '[?]' }); continue } tally('inline picture')
        out.push({ k: 'pic', t: `\\raisebox{${(-(a.b - l.base) / size).toFixed(2)}em}{\\includegraphics[height=${((a.b - a.y) / size).toFixed(2)}em]{${f}}}` }); continue
      }
      const mid = { x: r.x + r.w / 2, y: r.y - r.s * 0.3 }, to = doc.links?.find((k) => k.page === l.page && mid.x > k.x && mid.x < k.x + k.w && mid.y > k.y && mid.y < k.y + k.h && k.w > r.w * 0.6)?.to
      if (r.pos) {
        const key = `${l.page}:${r.t.trim()}`
        if (r.pos > 0 && notes && noted.has(key) && !used.has(key)) { used.add(key); out.push({ k: 'note', t: paragraph(noted.get(key)!, false).tex }); continue }
        out.push({ k: r.pos > 0 ? 'sup' : 'sub', t: r.t.trim() }); continue
      }
      out.push({ k: 'text', t: r.t, b: !!r.b, i: !!r.i, tt: !!r.tt, to })
    }
    return out
  }
  /** LaTeX for a formula written along one line. Nothing if it holds something this can't read, and '' if it's only punctuation. */
  const formula = (span: (Run & { pos: number })[]): string | undefined => {
    let out = '', open: 0 | 1 | -1 = 0
    if (!/[^\s.,;:'"()[\]{}]/.test(span.map((r) => r.t).join(''))) return ''
    // Indices that sit above each other are written one after the other: below first, then above.
    const order: typeof span = []
    for (let i = 0; i < span.length; i++) {
      if (!span[i].pos) { order.push(span[i]); continue }
      let j = i; while (span[j + 1]?.pos) j++
      const set = span.slice(i, j + 1)
      for (const k of [-1, 1]) { const l = set.filter((q) => q.pos === k); if (l.some((q) => Math.abs(q.y - l[0].y) > 0.9 || q.s < l[0].s * 0.86 || q.s > l[0].s * 1.16)) return; order.push(...l) }
      i = j
    }
    for (const [i, r] of (span = order).entries()) {
      if (/[\uffff\ue000-\uf8ff\ufffd]/.test(r.t)) return
      // Two pieces in the same place, one above the other, aren't on one line.
      if (span.some((q, j) => j < i && q.x + q.w > r.x + 0.8 && q.x < r.x + r.w - 0.8 && !(q.pos && r.pos && q.pos !== r.pos)) || (i && !r.pos && !span[i - 1].pos && Math.abs(r.y - span[i - 1].y) > 1.2)) return
      const s = r.m ? [...r.t.normalize('NFKC')].map((c) => (/[A-Za-z]/.test(c) ? (r.m === 2 ? `\\mathcal{${c}}` : r.m === 3 ? `\\mathbb{${c}}` : r.m === 4 ? `\\mathfrak{${c}}` : r.b ? `\\mathbf{${c}}` : c) : mathText(c))).join('')
        : r.t.trim().split(/(\s+)/).map((w) => (/^[A-Za-z]{2,}$/.test(w) && !FUNCS.test(w) ? `\\text{${w}}` : /^\s+$/.test(w) ? ' ' : r.b && /^[A-Za-z]$/.test(w) ? `\\mathbf{${w}}` : mathText(w, !r.i))).join('')
      if (/[^\x00-\x7f]/.test(s) || /√|\\surd/.test(s)) return
      if (r.pos !== open) { if (open) out += '}'; if (r.pos) out = `${out.trimEnd() || '{}'}${r.pos > 0 ? '^' : '_'}{`; open = r.pos as 0 }
      out += s
    }
    if (open) out += '}'
    out = out.replace(/\^\{\\prime\s*\}/g, "'").replace(/\^\{('+)\}/g, '$1').replace(/ +(?=[\^_{}),.;:=+\-*/|\]]|$)/g, '').replace(/ {2,}/g, ' ').trim()
    if (/(\^\{[^{}]*\})\^|(_\{[^{}]*\})_/.test(out)) return
    let d = 0; for (const c of out.replace(/\\[{}]/g, '')) { if (c === '{') d++; if (c === '}') d-- }
    return d ? undefined : out
  }
  const write = (l: Tok[], bare: { b?: boolean; i?: boolean } = {}): { tex: string; plain: string } => {
    const m: Tok[] = []
    // A joined pair such as ff can come from another font in the middle of a slanted word.
    l.forEach((x, i) => { const p = l[i - 1], q = l[i + 1]; if (x.k === 'text' && p?.k === 'text' && q?.k === 'text' && x.t.length < 4 && /^\p{L}+$/u.test(x.t) && /\p{L}$/u.test(p.t) && /^\p{L}/u.test(q.t) && p.b === q.b && p.i === q.i) Object.assign(x, { b: p.b, i: p.i }) })
    for (const x of l) { const p = m.at(-1); if (p && p.k === 'text' && x.k === 'text' && (!x.t.trim() || !p.t.trim() || (p.b === x.b && p.i === x.i && p.tt === x.tt && p.to === x.to))) { if (!p.t.trim()) Object.assign(p, { b: x.b, i: x.i, tt: x.tt, to: x.to }); p.t += x.t } else m.push({ ...x }) }
    // Joining gives pieces such as an italic word with its spaces, so a space never decides the style.
    const tex = m.map((x) => {
      if (x.k === 'math') return `$${x.t}$`
      if (x.k === 'pic') return x.t
      if (x.k === 'note') return `\\footnote{${x.t}}`
      if (x.k === 'sup' || x.k === 'sub') return `\\text${x.k}erscript{${texText(x.t, strange)}}`.replace('suberscript', 'subscript')
      const [, a, t, z] = /^(\s*)([\s\S]*?)(\s*)$/.exec(x.t.replace(/\s+/g, ' '))!
      if (!t) return a || z
      const web = x.to ? x.to.replace(/[\\{}^\s]/g, '').replace(/([%#&])/g, '\\$1') : '', same = web && x.to!.replace(/^mailto:|\/$/g, '') === t.replace(/\s/g, '').replace(/\/$/, '')
      let s = same ? `\\url{${web.replace(/^mailto:/, '')}}` : marks(texText(t, strange))
      if (web && !same) s = `\\href{${web}}{${s}}`
      if (x.tt && !same) s = `\\texttt{${s}}`
      if (x.i && !bare.i) s = `\\textit{${s}}`
      if (x.b && !bare.b) s = `\\textbf{${s}}`
      return a + s + z
    }).join('').replace(/\$\$/g, '$ $').replace(/ {2,}/g, ' ').trim()
    return { tex, plain: m.filter((x) => x.k === 'text' || x.k === 'math').map((x) => x.t).join('').replace(/\s+/g, ' ').trim() }
  }
  const marks = (s: string) => s.replace(new RegExp(String.raw`\b(${FIG}|Table|Equation|Eq\.?|Eqn\.?)([ ~]+)(\(?)(\d{1,3})(\)?)(?![\d.]*\d)`, 'g'), '\u0001$1|$3$4$5|$4\u0002')
  function paragraph(lines: Line[], notes = true, bare = {}) {
    const out: Tok[] = []
    for (const l of lines) {
      const t = toks(l, notes), p = out.at(-1), f = t.find((x) => x.t.trim())
      if (p) {
        const end = p.k === 'text' ? /(\p{L}+)[-\u2010\u00ad]\s*$/u.exec(p.t) : null, start = f?.k === 'text' ? /^\s*(\p{Ll}+)/u.exec(f.t) : null
        if (end && start) {
          const kept = seenWords.has(`${end[1]}-${start[1]}`.toLowerCase()) && !seenWords.has((end[1] + start[1]).toLowerCase())
          p.t = p.t.replace(/[-\u2010\u00ad]\s*$/, kept ? '-' : '')
        } else if (!(p.k === 'text' && p.to && f?.to === p.to && !/\s/.test(p.t.trim()))) out.push({ k: 'text', t: ' ' })
      }
      out.push(...t)
    }
    return write(out, bare)
  }

  // ----- paragraphs -----
  const lineOf = items.flatMap((x) => (x.line ? [x.line] : [])), gaps = new Map<number, number>()
  for (const s of new Set(lineOf.map((l) => Math.round(l.s)))) { const g = lineOf.slice(1).flatMap((l, i) => (Math.round(l.s) === s && Math.round(lineOf[i].s) === s && l.page === lineOf[i].page && l.base > lineOf[i].base && l.base - lineOf[i].base < s * 3.2 && l.r - l.x > (l.col.r - l.col.x) * 0.6 ? [l.base - lineOf[i].base] : [])); gaps.set(s, g.length > 2 ? common(g, 0.5)! : s * 1.22) }
  const usualGap = gaps.get(Math.round(body)) ?? body * 1.22
  const lead = (l: Line) => { const g = gaps.get(Math.round(l.s)); return g ?? l.s * (usualGap / body) }
  const bold = (l: Line) => l.runs.every((r) => r.b || !/\p{L}/u.test(r.t)) && l.runs.some((r) => r.b)
  const marker = (l: Line) => {
    const m = /^(\S+)\s+\S/.exec(l.text)?.[1] ?? (l.runs.length > 1 ? l.runs[0].t.trim() : ''), first = l.runs[0], next = l.runs[1]
    const mark = BULLET.test(m) ? 'bullet' : NUMBER.test(m) ? m : ''
    if (!mark) return
    const alone = first.t.trim() === m && next
    return { mark, x: l.x, text: alone ? next.x : l.x + (first.w / Math.max(1, first.t.length)) * (m.length + 1), dash: /^[–—*·-]$/.test(m) }
  }
  const indents = lineOf.filter((l, i) => i && lineOf[i - 1].col === l.col && l.x - l.col.x > 7 && l.x - l.col.x < 45 && Math.abs(lineOf[i - 1].x - l.col.x) < 3 && Math.abs(l.base - lineOf[i - 1].base - lead(l)) < 2 && wordy(l) > 4).length > Math.max(1, lineOf.length / 80)
  const blocks: Block[] = [], first = (l: Line) => (/^\S+/.exec(l.text)?.[0].length ?? 0) * (l.r - l.x) / Math.max(1, l.text.length)
  let cur: Block | undefined, item: ReturnType<typeof marker>, refs = false, toc = false, waiting: Block[] = []
  // Where the lines around this one stop. A block of its own can be narrower than the column.
  const right = new Map<Line, number>()
  for (let i = 0; i < lineOf.length; ) {
    let j = i + 1; const s = lineOf[i]
    while (j < lineOf.length && lineOf[j].page === s.page && lineOf[j].col === s.col && Math.abs(lineOf[j].s - s.s) < 0.6 && Math.abs(lineOf[j].x - s.x) < 22 && lineOf[j].base > lineOf[j - 1].base && lineOf[j].base - lineOf[j - 1].base < lead(lineOf[j]) * 1.35) j++
    if (j - i > 3) { const m = Math.max(...lineOf.slice(i, j).map((l) => l.r)); for (const l of lineOf.slice(i, j)) right.set(l, Math.min(m, l.col.r)) }
    i = j
  }
  const HEADNO = /^((?:\d{1,2}(?:\.\d{1,2}){0,4}|[IVX]{1,5}|[A-Z])[.)]?)\s+(?=\S)/
  const full = (l: Line, inset: number) => (r: number) => l.r + r + l.s * 0.5 > (right.get(l) ?? l.col.r - inset) - 2
  for (const [at, x] of items.entries()) {
    if (!x.line) {
      const b: Block = { kind: 'fig', lines: [], tex: '', plain: '', page: x.page }
      if (x.fig) { const f = crop('figure', x.page, x.fig, x.fig.dots); if (!f) continue; b.tex = `\\includegraphics[width=${share(x.fig, x.page)}\\textwidth]{${f}}` }
      else if (x.eq) { b.kind = 'eq'; b.no = x.eq.no; const f = crop('equation', x.page, x.eq, 6); if (!f) continue; b.tex = `\\vcenter{\\hbox{\\includegraphics[width=${Math.min(0.95, (x.eq.r - x.eq.x) / width(x.page)).toFixed(2)}\\textwidth]{${f}}}}` }
      else { b.kind = 'table'; const t = x.table!, g = t.rows && grid(t.rows); if (g) b.tex = g; else { const f = crop('table', x.page, t, t.dots); if (!f) continue; tally('table picture'); b.tex = `  % This table couldn't be read reliably, so it's a picture for now. Type it in again with Table.\n  \\includegraphics[width=${share(t, x.page)}\\textwidth]{${f}}` } }
      const c: Block[] = x.cap ? [{ kind: 'p', lines: x.cap, tex: '', plain: '', page: x.page }] : []
      if (x.eq || !cur) { blocks.push(b, ...c); cur = undefined; item = undefined } else waiting.push(b, ...c) // a figure in the middle of a paragraph waits for its end
      continue
    }
    const l = x.line, p = cur?.lines.at(-1), m = marker(l)
    if (/(?:\.\s?){4,}\s*[\divxl]+$/i.test(l.text)) { cur = undefined; toc = true; continue } // a line of the old contents page
    if (/^(table of )?contents$/i.test(l.text) && (bold(l) || l.s > body + 0.7)) { toc = true; cur = undefined; continue }
    if (toc) { if (/\s\d{1,3}$/.test(l.text) && !/[.!?]\s*\d*$/.test(l.text.replace(/\s\d+$/, ''))) continue; toc = false }
    let go = !!p && !!cur
    if (go && p && cur) {
      const head = l.s > body + 0.7 || bold(l), sameSpot = p.page === l.page && p.col === l.col && l.base > p.base && !(waiting.length && l.base - p.base > lead(l) * 1.6), gap = l.base - p.base, inset = cur.kind !== 'li' && p.x - l.col.x > 12 && !refs ? p.x - l.col.x : 0
      if (cur.kind === 'code' || l.runs.every((r) => r.tt)) go = cur.kind === 'code' && l.runs.every((r) => r.tt) && sameSpot && gap < lead(l) * 2.2
      else if (Math.abs(p.s - l.s) > 0.6 || bold(p) !== bold(l) && (bold(p) ? cur.lines.every(bold) : l.r - l.x < (l.col.r - l.col.x) * 0.9 || l.s > body + 0.7)) go = false
      else if (head && HEADNO.test(l.text) && !refs) go = false
      else if (refs) go = !(/^\[[^\]]{1,12}\]/.test(l.text) || (!/^\[/.test(cur.lines[0].text) && l.x < cur.lines[0].x + 3 && (cur.lines.length > 1 ? cur.lines[1].x > cur.lines[0].x + 5 : !full(p, 0)(first(l))) )) && (!sameSpot || gap < lead(l) * 1.6)
      else if (m && (!m.dash || m.x > l.col.x + 5) && (m.mark === 'bullet' || cur.kind === 'li' || l.x > l.col.x + 4 || !full(p, 0)(first(l)) || gap > lead(l) * 1.25)) go = false
      else if (cur.kind === 'li' && item) go = sameSpot ? l.x > item.text - 4 && gap < lead(l) * 1.45 && full(p, 0)(first(l)) : l.x - l.col.x > 5 && full(p, 0)(first(l))
      else if (!sameSpot) go = Math.abs(l.x - l.col.x) < 4 && full(p, 0)(first(l) * 0.8) && (/^\p{Ll}/u.test(l.text) || !/[.!?]["”’)\]]?$/.test(p.text) || indents)
      else if (gap > lead(l) * 1.35) go = false
      else if (head && bold(p) === bold(l) && l.x > p.x + 6 && HEADNO.test(cur.lines[0].text)) go = cur.lines.length < 3
      else if (l.x > p.x + 6 && cur.lines.length > 0 && Math.abs(p.x - l.col.x) < 4) go = centred(l) && centred(p)
      else if (centred(l) && centred(p) && !cur.quote) go = l.s > body + 0.7 || cur.lines.length > 1 && /[a-z,]$/.test(p.text)
      else go = full(p, inset)(first(l))
    }
    if (go && cur) { cur.lines.push(l); continue }
    blocks.push(...waiting); waiting = []
    cur = { kind: 'p', lines: [l], tex: '', plain: l.text, page: l.page }
    if (l.runs.every((r) => r.tt) && l.text.length > 1) cur.kind = 'code'
    else if (m && !refs && !(bold(l) && HEADNO.test(l.text)) && (!m.dash || m.x > l.col.x + 5)) { cur.kind = 'li'; cur.mark = m.mark; cur.x = l.x - l.col.x; item = m }
    const next = items[at + 1]?.line, block = next && next.page === l.page && Math.abs(next.x - l.x) < 1.5 && l.r - l.x > (l.col.r - l.col.x) * 0.5
    cur.quote = l.x - l.col.x > 14 && l.r < l.col.r - 8 && cur.kind === 'p' && (!centred(l) || !!block) && Math.abs(l.s - body) < 1.6 && !bold(l)
    blocks.push(cur)
    if (/^(references?( list)?|bibliography|works? cited|sources|list of references|literature)$/i.test(l.text.replace(HEADNO, '').replace(/[:.]$/, '')) && (bold(l) || l.s > body + 0.7 || l.text === l.text.toUpperCase() || centred(l))) refs = true
    else if (refs && l.s > body + 1.5 && bold(l)) refs = false
  }
  blocks.push(...waiting)
  function centred(l: Line) { return Math.abs((l.x + l.r) / 2 - (l.col.x + l.col.r) / 2) < 6 && l.x > l.col.x + 14 }
  function width(page: number) { return (typical.get(0) ?? typical.get(1) ?? { x: pages[page].w * 0.12, r: pages[page].w * 0.88 }) && Math.max(...[...typical.values()].map((c) => c.r - c.x), pages[page].w * 0.4) }
  function share(a: Area, page: number) { return Math.min(1, Math.max(0.1, (a.r - a.x) / width(page))).toFixed(2) }
  function grid(rows: Line[][]) {
    const cells = rows.map((r) => r.map((c) => (c.runs.length ? paragraph([c, ...(c.more ?? [])]).tex : ''))), k = cells[0].length, long = cells[0].map((_, i) => Math.max(...rows.map((r) => [r[i], ...(r[i].more ?? [])].reduce((n, l) => n + l.text.length, 0))))
    const wide = long.reduce((a, b) => a + Math.max(4, b), 0) > 78, sum = long.reduce((a, b) => a + Math.min(60, Math.max(8, b)), 0)
    const spec = wide ? long.map((c) => `>{\\raggedright\\arraybackslash}p{${((Math.min(60, Math.max(8, c)) / sum) * (0.96 - k * 0.025)).toFixed(2)}\\textwidth}`).join('') : 'l' + 'c'.repeat(k - 1)
    const out = cells.map((r) => `    ${/^[[*]/.test(r[0]) ? '{}' : ''}${r.join(' & ')} \\\\`) // after a \\\\ LaTeX would take the [ or * as part of it
    return `${wide ? '  \\small\n' : ''}  \\begin{tabular}{${spec}}\n    \\toprule\n${out[0]}\n    \\midrule\n${out.slice(1).join('\n')}\n    \\bottomrule\n  \\end{tabular}`
  }

  // ----- headings and the title -----
  const cap = (s: string, re: string) => new RegExp(String.raw`^(?:${re})\s*(\d+)?\s*([.:–—-]?)\s*`, 'i').exec(s)
  let inRefs = false
  for (const [i, b] of blocks.entries()) {
    if (b.kind !== 'p' && b.kind !== 'li' || !b.lines.length) continue
    const l = b.lines[0], t = b.lines.map((y) => y.text).join(' '), big = l.s > body + 0.7, strong = b.lines.every(bold), caps = (/^([IVX]+|[A-Z])\.\s/.test(t) || (centred(l) && b.lines.length === 1 && /^(\d+\.?\s|abstract$|introduction$|acknowledge?ments$|appendix)/i.test(t))) && !/[a-z]/.test(t.replace(/^\S+(?=\s)/, '')) || /^(ABSTRACT|INTRODUCTION|CONCLUSIONS?|ACKNOWLEDGE?MENTS?|REFERENCES|BIBLIOGRAPHY|APPENDIX)$/.test(t)
    const refsHead = /^(\d{1,2}\.?\s+)?(references?( list)?|bibliography|works? cited|sources|list of references)$/i.test(t.trim())
    if (b.lines.length > 3 || t.length > 170 || !/\p{L}{2}/u.test(t) || (/[.,;:]$/.test(t) && !/^\d/.test(t)) || (cap(t, `${FIG}|Table`)?.[1])) continue
    if (inRefs && !big && !strong) continue
    if (!big && !strong && !caps && !(refsHead && centred(l))) continue
    if (b.kind === 'li' && !HEADNO.test(t)) continue
    if (strong && !big && blocks[i + 1]?.kind === 'p' && blocks[i + 1].lines[0] && blocks[i + 1].page === b.page && blocks[i + 1].lines[0].base === l.base) continue
    b.kind = 'h'; b.style = `${Math.round(l.s * 2) / 2}${strong ? 'b' : ''}`; b.centre = centred(l)
    if (refsHead) inRefs = true; else if (big) inRefs = false
  }
  const heads = () => blocks.filter((b) => b.kind === 'h')
  const early = heads().filter((b) => b.page === 0 && b.lines[0].s > body * 1.2).sort((a, b) => b.lines[0].s - a.lines[0].s)[0]
  if (early && !HEADNO.test(early.lines[0].text) && !/^(introduction|abstract|background|summary)$/i.test(early.lines[0].text) && heads().filter((b) => b.style === early.style && !(b.page === 0 && b.lines[0].y < early.lines[0].y + 60)).length === 0 && !blocks.slice(0, blocks.indexOf(early)).some((b) => b.kind === 'p' && b.lines.length > 4)) early.kind = 'title'
  const title = blocks.find((b) => b.kind === 'title')
  // Before the first real heading there may be names and dates, some of them in large letters.
  const start = blocks.findIndex((b) => b.kind === 'h' && b !== title && !(title && b.page === 0 && b.centre && !/^\d|^[IVX]+\.\s+[A-Z]{3}/.test(b.lines[0].text) && !/^(abstract|introduction|summary|contents)$/i.test(b.lines[0].text) && heads().every((o) => o.style !== b.style || (o.page === 0 && o.centre))))
  if (title && start > 0) for (const b of blocks.slice(0, start)) if (b !== title && b.lines.length) { if (b.kind === 'h') b.kind = 'p'; b.front = b.lines.length < 6 && (centred(b.lines[0]) || b.lines.every((l) => l.text.length < 90)) }
  const depth = (b: Block) => { const m = HEADNO.exec(b.lines[0].text)?.[1]; return !m ? undefined : /^\d/.test(m) ? m.replace(/[.)]$/, '').split('.').length : /^[IVX]+[.)]?$/.test(m) ? 1 : undefined }
  const styles = [...new Set(heads().map((b) => b.style!))].sort((a, b) => parseFloat(b) - parseFloat(a) || +b.endsWith('b') - +a.endsWith('b')), known = new Map<string, number>()
  for (const s of styles) { const d = heads().filter((b) => b.style === s).map(depth).filter((x): x is number => !!x); if (d.length) known.set(s, common(d, 1)!) }
  for (const b of heads()) b.level = Math.min(4, depth(b) ?? known.get(b.style!) ?? styles.indexOf(b.style!) + 1)

  // ----- write each block out -----
  for (const b of blocks) {
    if (!b.lines.length) continue
    const l = b.lines[0]
    if (b.kind === 'code') { const x0 = Math.min(...b.lines.map((y) => y.x)), ch = l.runs[0].w / Math.max(1, l.runs[0].t.length); b.tex = b.lines.map((y) => ' '.repeat(Math.min(60, Math.max(0, Math.round((y.x - x0) / ch)))) + y.text.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/−/g, '-').replace(/[^\x00-\x7f\u00a1-\u017f]/gu, (c) => { if (/\s/.test(c)) return ' '; strange.add(c); return '?' })).join('\n'); b.plain = b.tex; tally('code'); continue }
    const isHead = b.kind === 'h' || b.kind === 'title'
    if (b.kind === 'h' && HEADNO.test(l.text) && (depth(b) || /^[A-Z][.)]/.test(l.text))) b.lines[0] = after(l, HEADNO.exec(l.text)![1])
    if (b.kind === 'li') b.lines[0] = after(l, /^\S+/.exec(l.text)?.[0] ?? '')
    const w = paragraph(b.lines, !isHead && !cap(l.text, `${FIG}|Table`)?.[1], isHead ? { b: true, i: true } : {})
    b.tex = w.tex; b.plain = w.plain; b.centre = b.kind === 'p' && !b.quote && b.lines.every(centred)
    if (isHead) b.tex = b.tex.replace(/\u0001([^|]*)\|([^|]*)\|\d+\u0002/g, '$1 $2')
  }
  /** A line without the marker it starts with. */
  function after(l: Line, mark: string): Line {
    let k = mark.length; const runs: Run[] = []
    for (const r of l.runs) {
      const t = r.t.trimStart(); if (k <= 0) { runs.push(r); continue }
      if (t.length <= k) { k -= t.length; continue }
      const per = r.w / Math.max(1, r.t.length), cut = r.t.length - t.length + k; runs.push({ ...r, t: r.t.slice(cut).trimStart(), x: r.x + per * cut, w: r.w - per * cut }); k = 0
    }
    return runs.length ? part(l, runs) : l
  }

  // Lists: how deep each item is, and whether a lone "1." was really a list at all.
  const isList = (b?: Block) => b?.kind === 'li'
  let stack: number[] = []
  blocks.forEach((b, i) => {
    if (!isList(b)) { stack = []; return }
    b.num = b.mark !== 'bullet'
    if (b.num && !isList(blocks[i - 1]) && !isList(blocks[i + 1])) { b.kind = 'p'; b.tex = `${texText(b.mark!, strange)} ${b.tex}`; return }
    const x = b.x!
    while (stack.length && x < stack.at(-1)! - 4) stack.pop()
    if (!stack.length || x > stack.at(-1)! + 4) stack.push(x)
    b.depth = Math.min(4, stack.length)
  })

  // Captions sit just above or below what they describe.
  const labels = new Set<string>()
  blocks.forEach((x, i) => {
    if (x.kind !== 'fig' && x.kind !== 'table') return
    const re = x.kind === 'fig' ? FIG : 'Table'
    for (const j of x.kind === 'fig' ? [i + 1, i - 1, i + 2] : [i - 1, i + 1, i - 2]) {
      const c = blocks[j]; if (c?.kind !== 'p' || c.cap || c.page !== x.page || c.plain.length > 700) continue
      const m = cap(c.plain, re); if (!m || !m[1] || !(m[2] || c.lines[0].s < body - 0.4 || c.centre)) continue
      let t = c.tex.replace(new RegExp(String.raw`^((?:\\text(?:bf|it)\{)*)(?:\u0001[^\u0002]*\u0002|(?:${re})\s*\d*)\s*[.:–—-]*\s*(\}*)\s*[.:–—-]*\s*`, 'i'), (_m, a: string, z: string) => a.split(/(?<=\{)/).slice(0, Math.max(0, (a.match(/\{/g) ?? []).length - z.length)).join(''))
      const whole = /^\\text(?:it|bf)\{([\s\S]*)\}$/.exec(t); if (whole && !/\}[^{}]*\{/.test(whole[1])) t = whole[1]
      x.cap = t.trim() || '\\ldots'; const lab = `${x.kind === 'fig' ? 'fig' : 'tab'}:${m[1]}`; if (!labels.has(lab)) { labels.add(lab); x.label = lab }
      c.tex = ''; c.cap = 'used'; break
    }
  })
  for (const b of blocks) if (b.kind === 'eq' && b.no) { const l = `eq:${b.no}`; if (!labels.has(l)) { labels.add(l); b.label = l } }

  const tops = heads(), top = Math.min(...tops.map((h) => h.level!), 6), LV = ['section', 'subsection', 'subsubsection', 'paragraph', 'paragraph', 'paragraph'], count = { words: 0, equations: inline, figures: 0, tables: 0, footnotes: used.size }
  let out = '', open: boolean[] = [], sources = false, front = false
  const close = (k: number) => { while (open.length > k) { const e = open.pop(); out += `${'  '.repeat(open.length)}\\end{${e ? 'enumerate' : 'itemize'}}\n`; if (!open.length) out += '\n' } }
  for (const [i, b] of blocks.entries()) {
    if (b.kind !== 'li' || sources) close(0)
    if (b.front && !front && b.tex) { front = true; out += '% ----- Your old front page. Move what you need into the lines at the top, then delete it. -----\n' }
    if (front && !b.front && b.kind !== 'title' && (b.tex || b.kind === 'h')) { front = false; out += '% ----- End of the old front page -----\n\n' }
    if (b.kind === 'title') continue
    if (b.kind === 'h') {
      if (sources) { out += '\\end{list}\n%TC:endignore\n\n'; sources = false }
      if (/^(references?( list)?|bibliography|works? cited|sources|list of references)$/i.test(b.plain.replace(/[:.]$/, ''))) { out += `%TC:ignore\n\\section*{${b.tex}}\n\\begin{list}{}{\\setlength{\\leftmargin}{1.5em}\\setlength{\\itemindent}{-1.5em}}\n`; sources = true; tally('sources'); if (!blocks.slice(i + 1).some((x) => x.tex)) { out = out.replace(/\\begin\{list\}.*\n$/, '') + '%TC:endignore\n'; sources = false } }
      else out += /^abstract$/i.test(b.plain) ? `\\section*{${b.tex}}\n` : `\\${LV[b.level! - top]}{${b.tex}}\n`
    } else if (b.kind === 'li' && !sources) {
      const d = b.depth!; if (open.length > d) close(d); if (open.length === d && open[d - 1] !== b.num) close(d - 1)
      while (open.length < d) { out += `${'  '.repeat(open.length)}\\begin{${b.num ? 'enumerate' : 'itemize'}}\n`; open.push(!!b.num); if (open.length < d) out += `${'  '.repeat(open.length)}\\item\n`; else if (b.num && /^\(?\d+/.test(b.mark!) && d === 1) { const k = +b.mark!.replace(/\D/g, ''); if (k > 1) out += `  \\setcounter{enumi}{${k - 1}}\n` } }
      out += `${'  '.repeat(d)}\\item ${/^\[/.test(b.tex) ? '{}' : ''}${b.tex}\n`
    } else if (b.kind === 'eq') { count.equations++; tally('equation'); out += `% A PDF doesn't keep the code for an equation, so this one is a picture. Retype it with Equation, then delete the picture.\n${b.label ? `\\begin{equation}\n  ${b.tex}\n  \\label{${b.label}}\n\\end{equation}` : `\\[\n  ${b.tex}\n\\]`}\n\n` }
    else if (b.kind === 'fig') { count.figures++; if (!b.cap) tally('no caption'); out += `\\begin{figure}[htbp]\n  \\centering\n  ${b.tex}\n${b.cap ? `  \\caption{${b.cap}}\n` : ''}${b.label ? `  \\label{${b.label}}\n` : ''}\\end{figure}\n\n` }
    else if (b.kind === 'table') { count.tables++; out += `\\begin{table}[htbp]\n  \\centering\n${b.cap ? `  \\caption{${b.cap}}\n` : ''}${b.label ? `  \\label{${b.label}}\n` : ''}${b.tex}\n\\end{table}\n\n` }
    else if (b.kind === 'code') out += `\\begin{verbatim}\n${b.tex.replace(/\\end\{verbatim\}/g, '\\end {verbatim}')}\n\\end{verbatim}\n\n`
    else if (b.tex) out += sources ? `\\item ${/^\[/.test(b.tex) ? '{}' : ''}${b.tex}\n` : b.centre && b.plain.length < 300 ? `\\begin{center}\n${b.tex}\n\\end{center}\n\n` : b.quote && b.plain.length > 60 ? `\\begin{quote}\n${b.tex}\n\\end{quote}\n\n` : `${b.tex}\n\n`
  }
  close(0)
  if (sources) out += '\\end{list}\n%TC:endignore\n'
  if (front) out += '% ----- End of the old front page -----\n'
  let linked = 0
  out = out.replace(/\u0001([^|]*)\|([^|]*)\|(\d+)\u0002/g, (_m, word: string, shown: string, no: string) => {
    const k = /^eq/i.test(word) ? 'eq' : /^table/i.test(word) ? 'tab' : 'fig'
    if (!labels.has(`${k}:${no}`)) return `${word}~${shown}`
    linked++; return `${word}~\\${k === 'eq' ? 'eqref' : 'ref'}{${k}:${no}}`
  }).replace(/\\begin\{list\}[^\n]*\n\\end\{list\}\n/g, '').replace(/\n{3,}/g, '\n\n').trim()
  count.words = blocks.filter((b) => !b.front && b.cap !== 'used').reduce((a, b) => a + (b.plain.match(/\S+/g)?.length ?? 0), 0)

  // ----- what to check -----
  const notes: string[] = [], many = (c: number, a: string, b = a + 's') => `${c} ${c === 1 ? a : b}`, spare = [...noted.keys()].filter((k) => !used.has(k))
  notes.push('A PDF keeps where each letter goes, not what it is, so Photon worked out the headings, lists and paragraphs from how they look. Read it beside the original.')
  if (n('equation')) notes.push(`${many(n('equation'), 'equation')} on ${n('equation') === 1 ? 'its' : 'their'} own line came over as ${n('equation') === 1 ? 'a picture' : 'pictures'}, because a PDF doesn’t keep the code. Retype ${n('equation') === 1 ? 'it' : 'them'} with Equation.`)
  if (inline) notes.push(`${many(inline, 'formula', 'formulas')} inside sentences ${inline === 1 ? 'was' : 'were'} worked out from where the letters sit${n('inline picture') ? `, and ${n('inline picture')} too tricky to read ${n('inline picture') === 1 ? 'is a picture' : 'are pictures'}` : ''}. Check every one.`)
  if (count.tables) notes.push(n('table picture') ? `${many(n('table picture'), 'table')} couldn’t be read reliably, so ${n('table picture') === 1 ? 'it’s a picture' : 'they’re pictures'} for now. Check the others.` : 'Check that every number in the tables is in the right cell.')
  if (count.figures) notes.push('Figures are pictures taken from the page. If you have the originals, swap them in for sharper ones.')
  if (n('no caption')) notes.push('Some figures have no caption, because none was found next to them.')
  if (linked) notes.push(`${many(linked, 'mention')} of figures, tables and equations ${linked === 1 ? 'is now a live link' : 'are now live links'}, so the numbers update by themselves.`)
  if (!tops.length) notes.push('No headings were found. Add them with the style menu at the top left.')
  if (n('sources')) notes.push('Your list of sources came over as plain text, and so did the citations in your writing. To have LaTeX format them, add each source with Cite.')
  if (spare.length) { notes.push(`${many(spare.length, 'footnote')} couldn’t be matched to a place in the text, so ${spare.length === 1 ? 'it’s' : 'they’re'} at the end.`); out += '\n\n% ----- Footnotes with no place found for them -----\n' + spare.map((k) => paragraph(noted.get(k)!, false).tex.replace(/\u0001([^|]*)\|([^|]*)\|\d+\u0002/g, '$1 $2')).join('\n\n') }
  const scans = pages.flatMap((p, i) => (!p.runs.length && p.boxes.some((b) => b.k === 'image' && b.w * b.h > p.w * p.h * 0.5) ? [i + 1] : []))
  if (scans.length) notes.push(`${scans.length === 1 ? `Page ${scans[0]} is a scan` : `Pages ${scans.slice(0, 12).join(', ')} are scans`} with no text in ${scans.length === 1 ? 'it, so it’s' : 'them, so they’re'} in as ${scans.length === 1 ? 'a picture' : 'pictures'}.`)
  if (n('too many')) notes.push('It has more pictures and equations than Photon can bring in at once, so the later ones are missing or show as [?].')
  if (strange.size) notes.push(`These characters couldn’t be carried over and show as a question mark: ${[...strange].slice(0, 20).join(' ')}`)
  let name = title?.tex ?? ''
  if (!name && doc.title && /\s/.test(doc.title) && !/\.\w{2,4}$|^(microsoft word|untitled)/i.test(doc.title)) name = texText(doc.title, new Set())
  return { title: name, body: out, extra: '', notes, count, crops }
}

/** Why a PDF can't be brought in at all, if it can't. */
export function refuse(doc: PdfLayout): string | undefined {
  const text = doc.pages.map((p) => p.runs.map((r) => r.t).join('')).join(''), pictures = doc.pages.filter((p) => p.boxes.some((b) => b.k === 'image' && b.w * b.h > p.w * p.h * 0.4)).length
  if (text.length < doc.pages.length * 20 && pictures >= doc.pages.length / 2) return 'That PDF is a scan: pictures of pages, with no text Photon can read. Google Docs can read scans. Put the PDF in Google Drive, open it with Google Docs, and bring that in.'
  if (text.trim().length < 20) return 'There’s no text in that PDF for Photon to bring in.'
  const all = text.match(/\p{L}/gu)?.length ?? 0, far = text.match(/[\p{L}]/gu)?.filter((c) => !/[\p{Script=Latin}\p{Script=Greek}\p{Script=Common}]/u.test(c)).length ?? 0
  if (far > all * 0.3) return 'Most of that PDF is in an alphabet Photon can’t bring in yet. It can only bring in the Latin and Greek ones.'
  const bad = text.match(/[\u0000-\u0008\u000e-\u001f\ue000-\uf8ff\ufffd]/g)?.length ?? 0
  if (bad > text.length * 0.15) return 'The letters in that PDF are stored in a way that can’t be turned back into text. If you have the Word file or Google Doc, bring that in.'
}

/** The pictures and drawings on a page, the text left over, and the straight lines that aren't part of them. */
function pictures(p: PdfPage, body: number): { figs: (Area & { dots: number })[]; runs: Run[]; lines: Area[] } {
  const whole = p.w * p.h, boxes = p.boxes.filter((b) => !(b.w * b.h > whole * 0.8 && (p.runs.length || b.k !== 'image')))
  type G = Area & { raster: boolean; form: boolean; n: number; paths: number }
  let groups: G[] = boxes.filter((b) => b.k !== 'rule').map((b) => ({ ...area(b), raster: b.k === 'image', form: b.k === 'form', n: b.n ?? 0, paths: 1 }))
  const merge = (pad: number) => { for (let again = true; again; ) { again = false; const out: G[] = []; for (const g of groups) { const o = out.find((x) => meet(x, g, pad)); if (o) { join(o, g); o.raster &&= g.raster; o.form ||= g.form; o.n = Math.max(o.n, g.n); o.paths += g.paths; again = true } else out.push(g) } groups = out } }
  merge(4)
  const straight = boxes.filter((b) => b.k === 'rule').map(area)
  const inside = (g: Area) => p.runs.filter((r) => meet(ink(r), g, -1))
  groups = groups.filter((g) => {
    const w = g.r - g.x, h = g.b - g.y
    if (g.raster || g.form ? w < 24 || h < 24 : w < 12 || h < 12) return false
    const t = inside(g), wide = t.filter((r) => r.w > w * 0.55 && words(r.t) > 3).length // a tint or frame behind text isn't a figure
    return !(wide >= 2 || t.reduce((a, r) => a + words(r.t), 0) > 45)
  })
  let rest = [...straight]
  for (let again = true; again; ) { again = false; rest = rest.filter((l) => { const g = groups.find((x) => !x.raster && meet(x, l, 4) && !(l.r - l.x > (x.r - x.x) * 2.5 && l.r - l.x > p.w * 0.45)); if (g) { join(g, l); g.paths++; again = true } return !g }) }
  // Diagrams made of nothing but straight lines: many of them, in both directions, with room between.
  merge(4)
  groups = groups.filter((g) => (g.raster || g.form ? true : g.r - g.x > 30 && g.b - g.y > 24 && g.paths > 1))
  let runs = p.runs
  for (const g of groups) {
    if (g.raster) { runs = runs.filter((r) => !meet(ink(r), g, -2)); continue }
    for (let again = true; again; ) {
      again = false
      for (const r of runs) {
        const a = ink(r); if (!meet(a, g, 7)) continue
        const over = meet(a, g, -1), row = runs.filter((o) => Math.abs(o.y - r.y) < 2 && o.x > g.x - 60 && o.x + o.w < g.r + 60), text = row.map((o) => o.t).join(' ')
        if (!over && (words(text) > 5 || /^\s*(Figure|Fig\.?|Table)\s*\d/i.test(row[0]?.t ?? '') || r.s > body * 1.1)) continue
        join(g, a); runs = runs.filter((o) => o !== r); again = true
      }
    }
  }
  const figs = groups.map((g) => ({ x: g.raster ? g.x : g.x - 2, y: g.raster ? g.y : g.y - 2, r: g.raster ? g.r : g.r + 2, b: g.raster ? g.b : g.b + 2, dots: g.raster ? Math.min(5, Math.max(2, g.n || 3)) : 4 }))
  return { figs, runs, lines: rest }
}

/** Browsers and Google Docs draw a list's bullets as small shapes. This turns them back into bullets. */
function dotted(p: PdfPage): PdfPage {
  const add: Run[] = [], boxes = p.boxes.filter((b) => {
    if (b.k !== 'path' && b.k !== 'image' || b.w < 1.7 || b.w > 9 || Math.abs(b.w - b.h) > b.w * 0.35) return true
    const mid = b.y + b.h / 2, r = p.runs.find((q) => q.x > b.x + b.w + 1 && q.x - b.x - b.w < 32 && mid > q.y - q.s * 0.75 && mid < q.y + q.s * 0.1)
    if (!r || p.runs.some((q) => Math.abs(q.y - r.y) < 2 && q.x < b.x)) return true
    if (!add.some((q) => Math.abs(q.x - b.x) < 3 && Math.abs(q.y - r.y) < 2)) add.push({ t: '•', x: b.x, y: r.y, w: b.w, s: r.s })
    return false
  })
  return { ...p, boxes, runs: [...p.runs, ...add] }
}

/** Takes out line numbers printed down the margin. */
function unnumbered(runs: Run[]): Run[] {
  const edge = common(runs.filter((r) => words(r.t) > 3).map((r) => r.x), 2), num = runs.filter((r) => /^\d{1,4}$/.test(r.t.trim()))
  if (edge === undefined || num.length < 8) return runs
  const at = common(num.map((r) => r.x + r.w), 4)!, col = new Set(num.filter((r) => Math.abs(r.x + r.w - at) < 4 && r.x + r.w < edge - 3))
  return col.size < 8 ? runs : runs.filter((r) => !col.has(r))
}

/** Takes out running headers, footers and page numbers. */
function furniture(rows: Line[][], pages: PdfPage[], rules: Area[][]) {
  const key = (l: Line) => l.text.replace(/\d+/g, '#').toLowerCase(), many = pages.length > 1
  const edge = (l: Line) => { const h = pages[l.page].h; return l.b < h * 0.13 || l.y > h * 0.87 }
  const seen = new Map<string, Set<number>>(), spots = new Map<number, Set<number>>()
  const lone = (l: Line) => { const o = rows[l.page], i = o.indexOf(l), next = l.base < pages[l.page].h / 2 ? o[i + 1] : o[i - 1]; return !next || Math.abs(next.base - l.base) > l.s * 1.75 }
  for (const p of rows) for (const l of p) if (edge(l)) { const k = key(l); if (!seen.has(k)) seen.set(k, new Set()); seen.get(k)!.add(l.page); if (lone(l) && (l === p[0] || l === p.at(-1))) { const y = Math.round(l.base / 3); if (!spots.has(y)) spots.set(y, new Set()); spots.get(y)!.add(l.page) } }
  // One side of a header can stay the same while the other follows the section.
  const bits = new Map<string, Set<number>>(), bit = (l: Line, r: Run) => `${Math.round(l.base / 3)}|${r.t.trim().toLowerCase()}`
  for (const p of rows) for (const l of p) if (edge(l) && lone(l)) for (const r of l.runs) if (r.t.trim().length > 4) { const k = bit(l, r); if (!bits.has(k)) bits.set(k, new Set()); bits.get(k)!.add(l.page) }
  const barred = (l: Line) => rules[l.page].some((a) => a.b - a.y < 2 && a.r - a.x > pages[l.page].w * 0.55 && (l.base < pages[l.page].h / 2 ? a.y > l.base && a.y < l.base + l.s * 1.6 : a.y < l.y + 2 && a.y > l.y - l.s * 1.6))
  rows.forEach((p) => {
    for (let k = p.length - 1; k >= 0; k--) {
      const l = p[k]
      if (k && k === p.length - 1 && /^[-–—\s]*\d{1,4}[-–—\s]*$/.test(l.text) && l.y > pages[l.page].h * 0.72 && l.base - p[k - 1].base > l.s * 2.4) { p.splice(k, 1); continue }
      if (!edge(l)) continue
      const number = /^[-–—|\s]*(page\s*)?(\d{1,4}|[ivxl]{1,6})(\s*(of|\/)\s*\d+)?[-–—|\s]*$/i.test(l.text) && (k === 0 || k === p.length - 1)
      const again = many && (seen.get(key(l))!.size > 1) && /\D/.test(l.text), spot = pages.length > 3 && lone(l) && (k === 0 || k === p.length - 1) && (spots.get(Math.round(l.base / 3))?.size ?? 0) > pages.length * 0.6
      const same = many && lone(l) && l.runs.some((r) => (bits.get(bit(l, r))?.size ?? 0) > 1), ruled = many && lone(l) && barred(l) && (k === 0 || k === p.length - 1)
      if (number || (again && lone(l)) || spot || same || ruled) p.splice(k, 1)
    }
  })
}

/** Where the gap between two columns is on each page, if there is one. */
function columns(rows: Line[][], pages: PdfPage[]): (number | undefined)[] {
  const find = (p: Line[], w: number) => {
    const runs = p.flatMap((l) => l.runs)
    let best = 0, least = Infinity, wide = 0
    for (let x = w * 0.35, from = 0; x < w * 0.65; x += 1) { const c = runs.filter((r) => r.x < x + 3 && r.x + r.w > x - 3).length; if (c < least) { least = c; from = x; wide = 1; best = x } else if (c === least && Math.abs(x - from - wide) < 1.5) { wide++; best = from + wide / 2 } }
    const half = (l: Line, a: number, b: number) => l.runs.filter((r) => r.x >= a - 4 && r.x + r.w <= b + 4).reduce((n, r) => n + r.w, 0) > w * 0.24
    const L = p.filter((l) => half(l, 0, best)).length, R = p.filter((l) => half(l, best, w)).length
    return { x: best, ok: L >= 8 && R >= 5 && least < (L + R) * 0.2, cross: least, L, R }
  }
  const f = rows.map((p, i) => find(p, pages[i].w)), sure = f.filter((x) => x.ok), usual = sure.length ? common(sure.map((x) => x.x), 4) : undefined
  return f.map((x, i) => {
    if (x.ok) return x.x
    if (usual === undefined || sure.length * 2 < pages.length) return
    const across = rows[i].flatMap((l) => l.runs).filter((r) => r.x < usual - 6 && r.x + r.w > usual + 6).length
    return across < rows[i].length * 0.4 ? usual : undefined
  })
}

/** A table with a box round every cell. The lines say which cell each word is in, so a cell can hold several lines. */
function boxed(body: Line[], up: Area[], across: Area[]): Line[][] | undefined {
  const xs: number[] = [], ys: number[] = []
  for (const u of [...up].sort((a, b) => a.x - b.x)) if (!xs.length || u.x - xs.at(-1)! > 4) xs.push(u.x)
  for (const a of across) if (!ys.length || a.y - ys.at(-1)! > 4) ys.push(a.y)
  if (xs.length < 3 || ys.length < 3) return
  const wide = (c: string) => (/[iljtfrI.,;:'’|!()\[\]\s]/.test(c) ? 0.3 : /[mwMW]/.test(c) ? 0.85 : /[A-Z]/.test(c) ? 0.68 : 0.54), rows: Line[][] = []
  for (let j = 0; j < ys.length - 1; j++) {
    const lines = body.filter((l) => l.base > ys[j] && l.base < ys[j + 1] + 1), row: Line[] = [], mid = (ys[j] + ys[j + 1]) / 2
    if (!lines.length) return
    // Every line between columns has to be there. Joined cells are left as a picture.
    if (xs.some((x) => !up.some((u) => Math.abs(u.x - x) < 4 && u.y < mid && u.b > mid))) return
    const cells: Line[][] = xs.slice(1).map(() => [])
    for (const l of lines) {
      const runs: Run[] = []
      for (const r of l.runs) {
        let rest = r
        for (const x of xs) {
          if (x < rest.x + 2 || x > rest.x + rest.w - 2) continue
          // Two cells read as one piece of text. They part at the space nearest the line.
          const sum = [...rest.t].reduce((n, c) => n + wide(c), 0); let at = rest.x
          const gaps = [...rest.t].flatMap((c, i) => { const here = at; at += (wide(c) / sum) * rest.w; return /\s/.test(c) ? [{ i, d: Math.abs((here + at) / 2 - x) }] : [] }).sort((a, b) => a.d - b.d)
          if (!gaps.length || gaps[0].d > rest.s * 2.5 || (gaps[1] && gaps[1].d < gaps[0].d + rest.s * 0.8)) return
          runs.push({ ...rest, t: rest.t.slice(0, gaps[0].i), w: x - rest.x - 2 }); rest = { ...rest, t: rest.t.slice(gaps[0].i + 1), x: x + 2, w: rest.x + rest.w - x - 2 }
        }
        runs.push(rest)
      }
      for (let i = 0; i < xs.length - 1; i++) { const m = runs.filter((r) => r.x + r.w / 2 > xs[i] && r.x + r.w / 2 < xs[i + 1]); if (m.length) cells[i].push(part(l, m)) }
      if (runs.some((r) => r.x + r.w / 2 < xs[0] || r.x + r.w / 2 > xs.at(-1)!)) return
    }
    for (const c of cells) row.push(c.length ? { ...c[0], more: c.slice(1) } : { ...lines[0], runs: [], odd: [], text: '' })
    rows.push(row)
  }
  return rows
}

/** Tables with ruled lines. Rows are only given when every cell clearly belongs to a column. */
function tables(rows: Line[], rules: Area[], page: number): (Area & { rows?: Line[][]; dots: number; used: Set<Line> })[] {
  const flat: Area[] = [], up = rules.filter((a) => a.b - a.y > 6 && a.r - a.x < 2)
  for (const a of rules.filter((r) => r.b - r.y < 2 && r.r - r.x > 3).sort((x, y) => x.y - y.y || x.x - y.x)) { const o = flat.find((f) => Math.abs(f.y - a.y) < 1.2 && a.x < f.r + 2.5 && a.r > f.x - 2.5); if (o) join(o, a); else flat.push({ ...a }) }
  const out: (Area & { rows?: Line[][]; dots: number; used: Set<Line> })[] = [], left = new Set(flat.filter((f) => f.r - f.x > 40))
  for (const f of [...left].sort((a, b) => a.y - b.y)) {
    if (!left.has(f)) continue
    const same = [...left].filter((o) => Math.abs(o.x - f.x) < 5 && Math.abs(o.r - f.r) < 5 && o.y >= f.y).sort((a, b) => a.y - b.y)
    const split = (l: Line) => { const c: Run[][] = []; for (const r of l.runs) { const p = c.at(-1)?.at(-1); if (p && r.x - p.x - p.w < Math.max(5.5, l.s * 0.55) && !up.some((u) => u.x > p.x + p.w - 1 && u.x < r.x + 1 && u.y < l.b && u.b > l.y)) c.at(-1)!.push(r); else c.push([r]) } return c.map((x) => part(l, x)) }
    const within = (a: number, b: number) => rows.filter((l) => l.base > a && l.base < b + 1 && l.r > f.x && l.x < f.r)
    let k = 0
    for (let i = 1; i < same.length; i++) { const l = within(same[i - 1].y, same[i].y); if (!l.length) { if (same[i].y - same[i - 1].y < 4) k = i; else break; continue } if (l.filter((x) => split(x).length > 1).length >= l.length * 0.5 || (new Set(up.filter((u) => u.x > f.x - 4 && u.r < f.r + 4 && u.y < same[i].y - 2 && u.b > same[i - 1].y + 2).map((u) => Math.round(u.x / 4))).size > 2)) k = i; else break }
    if (!k) continue
    const end = same[k], body = within(f.y, end.y)
    if (body.length < 2 || !body.some((l) => split(l).length > 1)) continue
    for (const s of same.slice(0, k + 1)) left.delete(s)
    const a: Area = { x: Math.min(f.x, ...body.map((l) => l.x)) - 2, r: Math.max(f.r, ...body.map((l) => l.r)) + 2, y: f.y - 2, b: end.y + 2 }
    const cells = body.map(split), spans: Col[] = []
    for (const c of cells.flat().sort((x, y) => x.x - y.x)) { const s = spans.find((o) => c.x < o.r + 1 && c.r > o.x - 1); if (s) { s.x = Math.min(s.x, c.x); s.r = Math.max(s.r, c.r) } else spans.push({ x: c.x, r: c.r }) }
    spans.sort((x, y) => x.x - y.x)
    const empty = (l: Line): Line => ({ ...l, runs: [], odd: [], text: '' })
    let grid: Line[][] | undefined = spans.length > 1 && spans.every((s, i) => !i || s.x > spans[i - 1].r) ? cells.map((c, i) => spans.map((s) => { const m = c.filter((x) => x.x >= s.x - 1 && x.r <= s.r + 1); return m.length === 1 ? m[0] : m.length ? part(body[i], m.flatMap((x) => x.runs)) : empty(body[i]) })) : undefined
    if (grid && grid.some((r, i) => cells[i].length > r.filter((c) => c.runs.length).length)) grid = undefined
    // Lines between every row show which lines of text share a cell.
    if (grid && k > 2 && same.slice(0, k + 1).length - 1 < body.length && up.length) grid = undefined
    if (grid && grid.slice(1).some((r) => !r[0].runs.length)) grid = undefined
    if (grid && body.some((l, i) => i && l.base - body[i - 1].base < l.s * 0.9)) grid = undefined
    out.push({ ...a, rows: boxed(body, up.filter((u) => u.b > f.y && u.y < end.y && u.x > f.x - 4 && u.r < f.r + 4), same.slice(0, k + 1)) ?? grid, dots: 4, used: new Set(body), ...{ page } })
  }
  return out
}
