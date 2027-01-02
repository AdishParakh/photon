// Reads .bib, RIS and CSL-JSON lists of sources, and merges them into a document's own .bib file.
import { toText } from './text.ts'

export type Style = 'biblatex' | 'bibtex'
/** One field, cut up so it can be put back exactly as it was: what comes before the value, the value, what comes after. `words` are the abbreviations it uses. */
export interface Field { name: string; as: string; raw: string; end: string; words?: string[] }
export interface Entry { type: string; key: string; open: string; fields: Field[]; tail: string; line: number; loose?: boolean; soft?: boolean }
export interface Part { kind: 'text' | 'entry' | 'string' | 'preamble' | 'comment' | 'bad'; src: string; line: number }
export interface Abbr { raw: string; words?: string[]; src: string }
export interface Bib { parts: Part[]; entries: Entry[]; strings: Map<string, Abbr>; preambles: string[]; bad: number[] }
export class BibError extends Error {}

// ---------- reading BibTeX ----------
const ws = (s: string, i: number) => { for (let c = s.charCodeAt(i); c === 32 || (c > 8 && c < 14) || c === 160 || c === 0xfeff; c = s.charCodeAt(i)) i++; return i }
/** Where the braces or quotes opening at `i` end. Gives up once 20 more entries have started, because then a bracket is missing. `soft` takes \{ as a letter, which BibTeX itself doesn't. */
function shut(s: string, i: number, soft: boolean): number {
  const quote = s[i] === '"', re = /["{}]|\n[ \t]*@\w+[ \t]*[{(]/g
  re.lastIndex = quote ? i + 1 : i
  for (let n = 0, seen = 0, m; (m = re.exec(s)); ) {
    const c = m[0], esc = soft && s[m.index - 1] === '\\'
    if (c === '"') { if (quote && !n && !esc) return m.index + 1 } else if (c === '{') { if (!esc) n++ } else if (c === '}') { if (!esc && --n === 0 && !quote) return m.index + 1; if (n < 0) return -1 } else { if (++seen > 20) return -1; if (c.endsWith('{')) n++ }
  }
  return -1
}
/** A value: {…}, "…", a number or an abbreviation, or several joined with #. */
function value(s: string, i: number, soft: boolean): { to: number; words?: string[] } | undefined {
  const word = /[^\s,#{}()"=%\\]+/y
  for (let words: string[] | undefined; ; ) {
    i = ws(s, i)
    if (s[i] === '{' || s[i] === '"') { i = shut(s, i, soft); if (i < 0) return }
    else { word.lastIndex = i; const w = word.exec(s)?.[0]; if (!w) return; if (!/^\d+$/.test(w)) (words ??= []).push(w); i += w.length }
    const j = ws(s, i)
    if (s[j] !== '#') return { to: i, words }
    i = j + 1
  }
}
function entry(s: string, at: number, m: RegExpExecArray, soft: boolean): { e: Entry; to: number } | undefined {
  const last = m[2] === '{' ? '}' : ')', key = last === '}' ? /[^,={}]*/y : /[^,={})]*/y, name = /[^\s=,{}()"#%]+/y, fields: Field[] = []
  let i = at + m[0].length, loose = last === ')'
  key.lastIndex = i
  let k = key.exec(s)![0]
  if (s[i + k.length] === '=') { k = ''; loose = true } // no key at all, straight into the fields
  else { i += k.length; if (s[i] === ',') i++; else if (s[i] === last) loose = true; else return }
  const open = s.slice(at, i)
  for (;;) {
    const from = i
    i = ws(s, i)
    while (s[i] === ',' || s[i] === '%') { loose = true; if (s[i] === ',') i = ws(s, i + 1); else { const n = s.indexOf('\n', i); if (n < 0) return; i = ws(s, n) } }
    if (s[i] === last) return { to: i + 1, e: { type: m[1].toLowerCase(), key: k.trim(), open, fields, tail: s.slice(from, i + 1), line: 0, ...(soft || loose ? { loose: true } : {}), ...(soft ? { soft } : {}) } }
    name.lastIndex = i
    const n = name.exec(s)?.[0]
    if (!n) return
    i = ws(s, i + n.length)
    if (s[i] !== '=') return
    const start = ws(s, i + 1), v = value(s, start, soft)
    if (!v) return
    const j = ws(s, v.to), comma = s[j] === ','
    if (!comma && s[j] !== last) loose = true // a comma was forgotten
    i = comma ? j + 1 : v.to
    fields.push({ name: n.toLowerCase(), as: s.slice(from, start), raw: s.slice(start, v.to), end: comma ? s.slice(v.to, i) : '', words: v.words })
  }
}
/** Cut a .bib file into its pieces. Joined back together they are the file, byte for byte. */
export function parseBib(src: string): Bib {
  const out: Bib = { parts: [], entries: [], strings: new Map(), preambles: [], bad: [] }, re = /@[ \t]*([A-Za-z]\w*)\s*([{(])/g
  let i = 0, line = 1, seen = 0
  const lineAt = (p: number) => { for (let n; (n = src.indexOf('\n', seen)) >= 0 && n < p; seen = n + 1) line++; return line }
  const push = (kind: Part['kind'], from: number, to: number) => { if (to > from) out.parts.push({ kind, src: src.slice(from, to), line: lineAt(from) }); i = re.lastIndex = to }
  for (let m; (m = re.exec(src)); ) {
    const at = m.index, type = m[1].toLowerCase(), from = at + m[0].length
    if (src.slice(Math.max(i, src.lastIndexOf('\n', at) + 1), at).includes('%')) continue // somebody has commented it out
    push('text', i, at)
    const close = m[2] === '{' ? '}' : ')', eol = () => { const n = src.indexOf('\n', at); return n < 0 ? src.length : n }
    if (type === 'comment') { const to = m[2] === '{' ? shut(src, from - 1, false) : -1; push('comment', at, to < 0 ? eol() : to); continue }
    if (type === 'string' || type === 'preamble') {
      const n = type === 'string' ? /\s*([^\s=,{}()"#%]+)\s*=/y : /\s*()/y; n.lastIndex = from
      const g = n.exec(src), v = g && (value(src, n.lastIndex, false) ?? value(src, n.lastIndex, true))
      let to = v ? ws(src, v.to) : -1; if (src[to] === ',') to = ws(src, to + 1)
      if (v && src[to] === close) {
        const start = ws(src, n.lastIndex), text = src.slice(at, to + 1)
        if (type === 'preamble') out.preambles.push(text); else out.strings.set(g![1].toLowerCase(), { raw: src.slice(start, v.to), words: v.words, src: text })
        push(type, at, to + 1); continue
      }
    } else {
      const r = entry(src, at, m, false) ?? entry(src, at, m, true)
      if (r) { push('entry', at, r.to); r.e.line = out.parts.at(-1)!.line; out.entries.push(r.e); continue }
    }
    const next = /\n[ \t]*@\w+\s*[{(]/g; next.lastIndex = at
    push('bad', at, (next.exec(src)?.index ?? src.length - 1) + 1); out.bad.push(out.parts.at(-1)!.line)
  }
  push('text', i, src.length)
  return out
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** What a value says, without its braces or quotes and with its abbreviations written out. */
export function inner(raw: string, strings: Map<string, Abbr> = new Map(), deep = 0): string {
  if (raw[0] === '{' && !raw.includes('#')) return raw.slice(1, -1)
  let out = ''
  for (let i = ws(raw, 0); i < raw.length; i = ws(raw, i)) {
    if (raw[i] === '#') { i++; continue }
    if (raw[i] === '{' || raw[i] === '"') { let to = shut(raw, i, false); if (to < 0) to = shut(raw, i, true); if (to < 0) to = raw.length; out += raw.slice(i + 1, to - 1); i = to; continue }
    const w = /^[^\s#{}"]+/.exec(raw.slice(i))?.[0] ?? raw[i], s = strings.get(w.toLowerCase())
    out += s && deep < 9 ? inner(s.raw, strings, deep + 1) : w; i += w.length
  }
  return out
}
const of = (e: { fields: Field[] }, strings?: Map<string, Abbr>) => (...names: string[]) => { for (const n of names) { const f = e.fields.find((x) => x.name === n); if (f) { const v = inner(f.raw, strings).trim(); if (v) return v } } return '' }

// ---------- letters ----------
const zip = (a: string, b: string) => Object.fromEntries([...a.replace(/ /g, '')].map((c, i) => [c, b.split(' ')[i]]))
const GREEK = zip('αβγδεζηθικλμνξοπρςστυφχψωΓΔΘΛΞΠΣΥΦΨΩΑΒΕΖΗΙΚΜΝΟΡΤΧϕϑϵ', '\\alpha \\beta \\gamma \\delta \\varepsilon \\zeta \\eta \\theta \\iota \\kappa \\lambda \\mu \\nu \\xi \\mathrm{o} \\pi \\rho \\varsigma \\sigma \\tau \\upsilon \\varphi \\chi \\psi \\omega \\Gamma \\Delta \\Theta \\Lambda \\Xi \\Pi \\Sigma \\Upsilon \\Phi \\Psi \\Omega \\mathrm{A} \\mathrm{B} \\mathrm{E} \\mathrm{Z} \\mathrm{H} \\mathrm{I} \\mathrm{K} \\mathrm{M} \\mathrm{N} \\mathrm{O} \\mathrm{P} \\mathrm{T} \\mathrm{X} \\phi \\vartheta \\epsilon')
const MATHS: Record<string, string> = { ...GREEK, ...zip('−≤≥≠≈∼≃≅≡∝≪≫∞∂∇∑∏∫√∈∉⊂⊆∪∩∧∨∀∃∅∠⊥∥⟨⟩⋅∘∗⊕⊗⇒⇐⇔↔⇌⟶↦ℏℓℝℤℕ★☆△▲′″', '- \\leq \\geq \\neq \\approx \\sim \\simeq \\cong \\equiv \\propto \\ll \\gg \\infty \\partial \\nabla \\sum \\prod \\int \\surd \\in \\notin \\subset \\subseteq \\cup \\cap \\wedge \\vee \\forall \\exists \\emptyset \\angle \\perp \\parallel \\langle \\rangle \\cdot \\circ \\ast \\oplus \\otimes \\Rightarrow \\Leftarrow \\Leftrightarrow \\leftrightarrow \\rightleftharpoons \\longrightarrow \\mapsto \\hbar \\ell \\mathbf{R} \\mathbf{Z} \\mathbf{N} \\star \\star \\triangle \\triangle \' \'\'') }
const SUB = '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₙₘₖ', SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ', FLAT = '0123456789+-=()', flat = (t: string, from: string, more: string) => [...t].map((c) => (FLAT + more)[from.indexOf(c)]).join('')
const LIKE: Record<string, string> = { '\u2010': '-', '\u2011': '-', '\u2012': '--', '\u2015': '---', '\u00a0': '~', '\u202f': '\\,', 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', '⋯': '\\ldots{}', '‛': '`', '‟': '``', '´': "'" }
const ODD = new RegExp(`[${Object.keys(MATHS).join('')}]+|[${SUB}]+|[${SUP.replace(/[¹²³]/g, '')}][${SUP}]*|[${Object.keys(LIKE).join('')}]|[\u2002-\u200a\u205f\u3000]|[\u200b-\u200f\u202a-\u202e\u2060\ufeff\u00ad]`, 'gu')
const MARKS: Record<string, string> = { '\u0301': "'", '\u0300': '`', '\u0302': '^', '\u0308': '"', '\u0303': '~', '\u0304': '=', '\u0307': '.', '\u0327': 'c ', '\u030c': 'v ', '\u0306': 'u ', '\u030b': 'H ', '\u0328': 'k ', '\u030a': 'r ', '\u0323': 'd ', '\u0331': 'b ' }
const LETTER: Record<string, string> = { ß: 'ss', ø: 'o', Ø: 'O', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', å: 'aa', Å: 'AA', ł: 'l', Ł: 'L', ı: 'i', đ: 'dj', Đ: 'DJ', ð: 'dh', Ð: 'DH', þ: 'th', Þ: 'TH', ŋ: 'ng', Ŋ: 'NG' }
const QUOTES: Record<string, string> = { '‘': '`', '’': "'", '“': '``', '”': "''", '–': '--', '—': '---', '…': '\\ldots{}' }
function accent(c: string): string {
  if (LETTER[c]) return `{\\${LETTER[c]}}`
  const [b, ...m] = c.normalize('NFD')
  if (!m.length || m.length > 2 || !/[A-Za-z]/.test(b) || m.some((x) => !MARKS[x])) return c
  return m.reduce((t, x, i) => `{\\${MARKS[x]}${i ? t : /[ij]/.test(b) && !/^[ckdb] $/.test(MARKS[x]) ? `\\${b}` : t}}`, b)
}
/** Swap letters pdfLaTeX can't print for commands it can. BibTeX cuts names up byte by byte and changes \Delta to \delta outside braces, so for it accents become commands too and maths gets braces. */
export function letters(raw: string, ascii = false): string {
  if (!/[^\x00-\x7f]/.test(raw)) return raw
  const bits = raw.normalize('NFC').split(/(?<!\\)\$/), sums = bits.length % 2 === 1
  return bits.map((t, i) => {
    const inMath = sums && i % 2 === 1
    t = t.replace(ODD, (r) => {
      const c = r[0]
      if (MATHS[c]) { const m = [...r].map((x) => MATHS[x] + (inMath && /[a-z]$/.test(MATHS[x]) ? ' ' : '')).join(''); return inMath ? m : ascii ? `{$${m}$}` : `$${m}$` }
      if (SUB.includes(c)) { const x = flat(r, SUB, 'aeoxnmk'); return inMath ? `_{${x}}` : `\\textsubscript{${x}}` }
      if (SUP.includes(c)) { const x = flat(r, SUP, 'ni'); return inMath ? `^{${x}}` : `\\textsuperscript{${x}}` }
      return LIKE[c] ?? (/[\u2002-\u200a\u205f\u3000]/.test(c) ? ' ' : '')
    })
    return ascii && !inMath ? t.replace(/[\u00c0-\u024f\u1e00-\u1eff]/g, accent).replace(/[‘’“”–—…]/g, (c) => QUOTES[c]) : t
  }).join('$')
}
/** Letters that pdfLaTeX has no way to print with its usual fonts, such as Chinese or Cyrillic. */
const PRINTS = /[\x00-\x7f\xa0-\xaa\xac-\xba\xbc-\xcf\xd1-\xdd\xdf-\xef\xf1-\xfd\xff-\u0103\u0106-\u010f\u0112-\u0117\u011a-\u0125\u0128-\u012d\u0130-\u0137\u0139-\u013e\u0141-\u0148\u014c-\u0165\u0168-\u0171\u0174-\u017e\u0192\u01cd-\u01d4\u01e6-\u01e9\u0218-\u021b\u1e02\u1e03\u1e0d\u1e1e-\u1e21\u1e25\u1e30\u1e31\u1e37\u1e43\u1e45\u1e47\u1e5b\u1e63\u1e6d\u1e8e-\u1e91\u1e9e\u1ef2\u1ef3\u2013-\u2016\u2018\u2019\u201c\u201d\u2020-\u2022\u2026\u2030\u2031\u203b\u203d\u2044\u20a1\u20a4\u20a6\u20a9\u20ab\u20ac\u20b1\u2103\u2116\u2117\u211e\u2120\u2122\u2126\u2127\u212e\u2190-\u2193\u25e6\u25ef\u266a]/g
const T1 = /[«»ÐðÞþĄąĐđĘęĮįŊŋŲų‚„‹›]/ // these need \usepackage[T1]{fontenc}
export const unprintable = (t: string, t1 = false, ascii = false) => [...new Set(t.replace(PRINTS, ''))].filter((c) => /\S/.test(c) && (T1.test(c) ? !t1 : !ascii || accent(c) === c))

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', deg: '°', times: '×', eacute: 'é', egrave: 'è', ouml: 'ö', uuml: 'ü', auml: 'ä', szlig: 'ß', alpha: 'α', beta: 'β', gamma: 'γ', mu: 'μ' }
const unhtml = (s: string) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) || 63) : ENT[e] ?? ENT[e.toLowerCase()] ?? m))
const SAFE: Record<string, string> = { '\\': '\\textbackslash{}', '{': '\\textbraceleft{}', '}': '\\textbraceright{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}', '<': '\\textless{}', '>': '\\textgreater{}', '|': '\\textbar{}' }
const TAGS: Record<string, string> = { i: '\\emph{', em: '\\emph{', b: '\\textbf{', strong: '\\textbf{', sub: '\\textsubscript{', sup: '\\textsuperscript{', sc: '\\textsc{', span: '{' }
/** Make plain words safe for LaTeX. Titles also get braces around words such as DNA, which some styles would put in small letters. */
export function texOf(text: string, title = false): string {
  const open: string[] = [], shout = !/\p{Ll}/u.test(text)
  let first = true
  const words = (t: string): string => t.replace(/[\\{}~^<>|#$%&_]|"[^"]*"|[\p{L}\p{N}]+/gu, (x) => {
    if (x[0] === '"') return `\`\`${words(x.slice(1, -1))}''`
    if (SAFE[x]) return SAFE[x]
    if (/^[#$%&_]$/.test(x)) return `\\${x}`
    const keep = title && !shout && !open.length && (/^.+\p{Lu}/u.test(x) || (!first && /^(?![AIO]$)\p{Lu}$/u.test(x))); first = false
    return keep ? `{${x}}` : x
  })
  const out = unhtml(text).replace(/\s+/g, ' ').trim().split(/(<\/?(?:i|em|b|strong|sub|sup|sc|span|p|br|u|tt|font|[a-z]+:[\w-]+)(?:\s[^<>]*)?\/?>)/i).map((p, k) => {
    if (k % 2 === 0) return words(p)
    const n = /^<\/?([a-z]+)/i.exec(p)![1].toLowerCase()
    if (!TAGS[n] || p.includes(':')) return ''
    if (p[1] !== '/') { open.push(n); return n === 'span' && /small-?caps/.test(p) ? '\\textsc{' : TAGS[n] }
    return open.at(-1) === n ? (open.pop(), '}') : ''
  }).join('')
  return out + '}'.repeat(open.length)
}
const ACCENT = /\\(?:text\w*|math\w*|emph|[cvuHkrdb])(?![A-Za-z])\s*|\\[^A-Za-z]/g, SPELL: Record<string, string> = Object.fromEntries(Object.entries(LETTER).map(([, n]) => [n, n]))
/** Only the letters and numbers of a piece of LaTeX, for comparing: “{\"U}ber \emph{DNA}” is “uberdna”. */
export function bare(t: string): string {
  if (/[<\\]/.test(t)) t = t.replace(/<\/?(i|em|b|sub|sup|sc|span)(\s[^<>]*)?>/gi, '').replace(ACCENT, '').replace(/\\([A-Za-z]+)\s*/g, (_m, n: string) => SPELL[n] ?? (Object.values(GREEK).includes(`\\${n}`) ? n.replace(/^var/, '') : n.length === 1 ? n : ''))
  if (/[^\x00-\x7f]/.test(t)) t = t.replace(/[Α-ϵ]/g, (c) => (GREEK[c] ?? c).replace(/^\\(var)?|mathrm/g, '')).normalize('NFKD').replace(/\p{M}/gu, '').replace(/[ßøØæÆœŒłŁıđĐðÐþÞŋŊ]/g, (c) => LETTER[c]).replace(/µ/g, 'mu')
  return t.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase()
}
const show = (t: string) => (/[\\{}$~%]|--|``|''/.test(t) ? toText(t.replace(/(?<!\\)%/g, '\\%').replace(/\\url\s*/g, '')) : t.replace(/\s+/g, ' ').trim())

// ---------- who wrote it, and is it here already? ----------
const names = (t: string) => { const out: string[] = []; let n = 0, from = 0; const re = /[{}]|\s+and\s+/gi; for (let m; (m = re.exec(t)); ) { if (m[0] === '{') n++; else if (m[0] === '}') n--; else if (n <= 0) { out.push(t.slice(from, m.index)); from = re.lastIndex } } return [...out, t.slice(from)].map((x) => x.trim()).filter(Boolean) }
const part = (n: string, k: string) => new RegExp(`(?:^|,)\\s*"?${k}=\\s*([^,"]*)`, 'i').exec(n)?.[1].trim() ?? ''
/** The family name of one person, or the whole name of an organisation. */
function family(n: string): string { if (/(^|,)\s*"?family=/i.test(n)) return part(n, 'family'); if (/^\{.*\}$/.test(n)) return n; return n.includes(',') ? n.split(',')[0].trim() : n.split(/[\s~]+(?![^{]*\})/).pop()! }
const surname = (n: string) => { const f = family(n); return bare(/^\{.*\}$/.test(f) ? f : f.split(/[\s~]+(?![^{]*\})/).pop()!) }
export interface Ident { ids: string[]; isbn: string[]; title: string; year: string; who: string; in: string; part: boolean; url: string; raw: string }
const doiOf = (t: string) => /\b10\.\d{4,9}\/[^\s"]+/.exec(t.replace(/[{}]/g, '').replace(/\\(.)/g, '$1'))?.[0].replace(/[.,;]+$/, '').toLowerCase() ?? ''
const ISBN = /97[89](?:[- ]?\d){10}|\d(?:[- ]?\d){8}[- ]?[\dXx]/g
export const isbns = (t: string) => [...new Set((t.match(ISBN) ?? []).map((x) => { const d = x.toUpperCase().replace(/[- ]/g, ''); return d.length === 13 ? d : thirteen(d) }))]
const thirteen = (d: string) => { const s = `978${d.slice(0, 9)}`; return s + ((10 - ([...s].reduce((a, c, i) => a + +c * (i % 2 ? 3 : 1), 0) % 10)) % 10) }
const site = (u: string) => u.replace(/\\(.)/g, '$1').replace(/^https?:\/\/(www\.)?/i, '').replace(/[#].*$|\/+$/g, '').toLowerCase()
const PART = /^(inbook|incollection|inproceedings|inreference|conference|suppbook|suppcollection|bookinbook)$/
/** What makes a source the same source, from the parts a list shows. */
export function identOf(x: { doi?: string; arxiv?: string; isbn?: string; title?: string; year?: string; author?: string; in?: string; part?: boolean; url?: string }): Ident {
  const d = doiOf(x.doi ?? '') || (/\/\/(dx\.)?doi\.org\//i.test(x.url ?? '') ? doiOf(x.url!) : ''), a = (x.arxiv || /(?:arxiv\.org\/(?:abs|pdf)\/|arxiv[.:])([\w.-]+\/?\d+(?:\.\d+)?)/i.exec(`${d} ${x.url ?? ''}`)?.[1] || '').toLowerCase().replace(/^arxiv:/, '').replace(/(v\d+|\.pdf)+$/, '')
  return { ids: [...(d && !/arxiv/.test(d) ? [`doi:${d}`] : []), ...(a ? [`arxiv:${a}`] : [])], isbn: isbns(x.isbn ?? ''), title: bare(x.title ?? ''), year: /\d{4}/.exec(x.year ?? '')?.[0] ?? '', who: x.author ? surname(x.author) : '', in: bare(x.in ?? ''), part: !!x.part, url: site(x.url ?? ''), raw: '' }
}
function ident(e: { type: string; fields: Field[] }, strings?: Map<string, Abbr>): Ident {
  const g = of(e, strings), ar = /arxiv/i.test(g('eprinttype', 'archiveprefix')) || (g('eprint') && /^(arxiv:)?\d{4}\.\d{4,5}(v\d+)?$/i.test(g('eprint')))
  const i = identOf({ doi: g('doi'), arxiv: ar ? g('eprint') : '', isbn: PART.test(e.type) || e.type === 'article' ? '' : g('isbn'), title: g('title') + (g('subtitle') && !bare(g('title')).endsWith(bare(g('subtitle'))) ? g('subtitle') : ''), year: g('year', 'date'), author: names(g('author', 'editor', 'organization'))[0], in: g('booktitle', 'maintitle'), part: PART.test(e.type), url: g('url') || (/\\url\{([^}]*)\}/.exec(g('howpublished', 'note'))?.[1] ?? '') })
  if (!i.title) i.raw = e.type + e.fields.filter((f) => !HIDE.test(f.name) && !FILES.test(f.name)).map((f) => f.name + bare(inner(f.raw, strings))).sort().join('|')
  return i
}
/** Remembers sources, and tells which one a new source is the same as. A DOI decides first, then an ISBN, then the title, year and first author together. */
export class Known<T> {
  private id = new Map<string, T>(); private isbn = new Map<string, { i: Ident; of: T }[]>(); private title = new Map<string, { i: Ident; of: T }[]>()
  private name(i: Ident) { return i.title ? `${i.title}|${i.year}|${i.who}${i.year && i.who ? '' : `|${i.url}`}` : i.raw }
  add(i: Ident, of: T) {
    for (const d of i.ids) if (!this.id.has(d)) this.id.set(d, of)
    const put = (m: Map<string, { i: Ident; of: T }[]>, k: string) => { const l = m.get(k); if (l) l.push({ i, of }); else m.set(k, [{ i, of }]) }
    for (const n of i.isbn) put(this.isbn, n)
    if (this.name(i)) put(this.title, this.name(i))
  }
  find(i: Ident): T | undefined {
    for (const d of i.ids) { const h = this.id.get(d); if (h !== undefined) return h }
    const doi = (x: Ident) => x.ids.find((d) => d.startsWith('doi:')), differ = (a: string, b: string) => !!a && !!b && a !== b
    for (const n of i.isbn) { const h = this.isbn.get(n)?.find((x) => !differ(doi(x.i) ?? '', doi(i) ?? '')); if (h) return h.of }
    // Two papers can share a title, but not when each has a DOI of its own, or each is a chapter in a different book.
    return this.title.get(this.name(i))?.find((x) => !differ(doi(x.i) ?? '', doi(i) ?? '') && !(i.part && x.i.part && differ(x.i.in, i.in)))?.of
  }
}

// ---------- RIS ----------
const RIS: Record<string, string> = { JOUR: 'article', EJOUR: 'article', JFULL: 'article', MGZN: 'article', NEWS: 'article', INPR: 'article', BOOK: 'book', EBOOK: 'book', EDBOOK: 'collection', CLSWK: 'book', CHAP: 'incollection', ECHAP: 'incollection', ENCYC: 'incollection', DICT: 'incollection', CONF: 'inproceedings', CPAPER: 'inproceedings', THES: 'thesis', RPRT: 'report', GOVDOC: 'report', ELEC: 'online', WEB: 'online', ICOMM: 'online', BLOG: 'online', DATA: 'dataset', COMP: 'software', UNPB: 'unpublished', MANSCPT: 'unpublished', PAT: 'patent', PAMP: 'booklet' }
const make = (type: string, key: string, f: [string, string | undefined][]) => `@${type}{${key},\n${f.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}},\n`).join('')}}`
const two = (n: string | number) => String(n).padStart(2, '0'), iso = (y?: string, m?: string | number, d?: string | number) => (y ? y + (m && +m >= 1 && +m <= 12 ? `-${two(+m)}${d && +d >= 1 && +d <= 31 ? `-${two(+d)}` : ''}` : '') : '')
/** A date however it was typed, as 2020-03-15 or as much of that as there is. */
export function dateOf(t: string): string {
  const n = /^\s*(\d{4})(?:[-/](\d{1,2})?(?:[-/](\d{1,2})?)?)?/.exec(t); if (n) return iso(n[1], n[2], n[3])
  const w = /\b(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(\d{1,2})(?:st|nd|rd|th)?)?,?\s+(\d{4})\b/i.exec(t); if (w) return iso(w[4], MONTHS.indexOf(w[2].toLowerCase()) + 1, w[1] ?? w[3])
  return /\b(1[4-9]|20)\d\d\b/.exec(t)?.[0] ?? ''
}
const person = (t: string) => {
  const p = t.split(/\s*,\s*/).map((x) => x.trim()), [l, f, j] = p.filter(Boolean)
  if (!l) return ''
  if (!f) return /\s/.test(l) ? `{${texOf(l)}}` : texOf(l) // a name without a comma is an organisation's
  const a = (x: string) => texOf(x).replace(/\b(and)\b/gi, '{$1}')
  return j ? `${a(l)}, ${a(j)}, ${a(f)}` : `${a(l)}, ${a(f)}`
}
const pagesOf = (a: string, b = '') => texOf((!a ? b : b && a !== b && !/[-–]/.test(a) ? `${a}-${b}` : a).replace(/\s*[-\u2010-\u2015]+\s*/g, '\u0001')).replace(/\u0001/g, '--')
const webOf = (l: string[]) => { const u = l.flatMap((x) => x.split(/[;\s]+(?=https?:|www\.)/i)).map((x) => x.trim()).find((x) => /^(https?|ftp):\/\/|^www\./i.test(x)); return u && (/^www/i.test(u) ? `https://${u}` : u).replace(/\s/g, '%20').replace(/[{}\\]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`) }
const doiField = (...l: (string | undefined)[]) => { for (const x of l) { const d = /\b10\.\d{4,9}\/\S+/.exec(x ?? '')?.[0].replace(/[{}\\]/g, ''); if (d) return d } }
const editionOf = (t: string) => /^(\d+)(?:st|nd|rd|th)?\.?(?:\s*ed\w*\.?)?$/i.exec(t.trim())?.[1] ?? texOf(t)
const thesisOf = (t: string) => (/\b(ph\.?\s?d|d\.?\s?phil|doctora)/i.test(t) ? 'phdthesis' : /\bmaster|\bm\.?\s?(sc|a|phil)\b/i.test(t) ? 'mathesis' : texOf(t))
const goodKey = (t: string) => (/^(?!item-?\d+$)[A-Za-z][\w:.+-]*\d[\w:.+-]*$/i.test(t) && t.length < 60 ? t : '')
function fromRis(src: string): string {
  const wide = /^TY {2}-/m.test(src), line = wide ? /^([A-Z][A-Z0-9]) {2}-(?: (.*))?$/ : /^([A-Z][A-Z0-9]) {0,2}- ?(.*)$/, all: Record<string, string[]>[] = []
  let r: Record<string, string[]> | undefined, last = ''
  for (const l of src.split('\n')) {
    const m = line.exec(l.trimEnd())
    if (m?.[1] === 'TY') { all.push((r = { TY: [m[2].trim().toUpperCase()] })); last = '' } else if (m?.[1] === 'ER') r = undefined
    else if (m && r) { last = m[1]; if (m[2]?.trim()) (r[last] ??= []).push(m[2].trim()) } else if (r && last && l.trim()) { const v = r[last]; if (v?.length) v[v.length - 1] += ` ${l.trim()}`; else r[last] = [l.trim()] }
  }
  return all.map((t) => {
    const type = RIS[t.TY[0]] ?? 'misc', one = (...k: string[]) => k.map((x) => t[x]?.[0]).find(Boolean) ?? '', many = (...k: string[]) => k.flatMap((x) => t[x] ?? []).flatMap((x) => x.split(/\s*;\s*/)).map(person).filter(Boolean).join(' and ')
    const inside = PART.test(type), journal = type === 'article', book = /^(book|collection)$/.test(type), title = one('TI', 'T1', 'CT') || (book ? one('BT', 'T2') : ''), authors = many('AU', 'A1'), place = type === 'thesis' || type === 'report'
    const sn = (t.SN ?? []).join('; '), issn = /\b\d{4}-?\d{3}[\dXx]\b(?![- ]?\d)/.exec(sn)?.[0], isbn = journal ? '' : sn.match(ISBN)?.[0]
    return make(type === 'book' && !authors && many('A2', 'ED') ? 'collection' : type, goodKey(one('ID')), [
      ['author', authors], ['editor', many(...(book && authors ? ['ED'] : ['ED', 'A2']))], ['title', texOf(title, true)],
      [inside ? 'booktitle' : journal ? 'journaltitle' : type === 'online' ? 'titleaddon' : 'organization', inside ? texOf(one('C3', 'BT', 'T2', 'JF'), true) : journal ? texOf(one('JF', 'T2', 'JO', 'JA', 'J2')) : type === 'online' ? texOf(one('T2')) : ''],
      ['eventtitle', inside && t.C3 ? texOf(one('T2')) : ''], ['series', inside || book ? texOf(one('T3')) : ''],
      ['date', dateOf(one('DA')).startsWith(dateOf(one('PY', 'Y1')) || '-') ? dateOf(one('DA')) : dateOf(one('PY', 'Y1', 'DA'))],
      ['volume', texOf(one('VL'))], ['number', texOf(one('IS', journal || type === 'report' ? 'M1' : 'IS'))],
      ['pages', book ? '' : pagesOf(one('SP'), one('EP'))], ['edition', editionOf(one('ET'))],
      ['type', type === 'thesis' ? thesisOf(one('M3', 'U1')) : ''], [place ? 'institution' : type === 'online' || type === 'misc' || type === 'dataset' || type === 'software' ? 'organization' : 'publisher', texOf(one('PB'))], ['location', texOf(one('CY', 'PP'))],
      ['isbn', isbn], ['issn', isbn ? '' : issn], ['doi', doiField(one('DO'), one('M3'), one('L3'), /doi\.org/.test(one('UR')) ? one('UR') : '')], ['url', webOf([...(t.UR ?? []), ...(t.L2 ?? [])])], ['urldate', t.UR ? dateOf(one('Y2')) : ''],
      ['abstract', texOf(one('AB', 'N2'))], ['keywords', (t.KW ?? []).map((k) => texOf(k)).join(', ')], ['note', (t.N1 ?? []).map((k) => texOf(k)).join(' ')],
    ])
  }).join('\n\n')
}

// ---------- CSL-JSON ----------
const CSL: Record<string, string> = { 'article-journal': 'article', 'article-magazine': 'article', 'article-newspaper': 'article', review: 'article', 'review-book': 'article', book: 'book', classic: 'book', monograph: 'book', collection: 'collection', chapter: 'incollection', entry: 'incollection', 'entry-dictionary': 'incollection', 'entry-encyclopedia': 'incollection', 'paper-conference': 'inproceedings', thesis: 'thesis', report: 'report', webpage: 'online', post: 'online', 'post-weblog': 'online', dataset: 'dataset', software: 'software', manuscript: 'unpublished', speech: 'unpublished', patent: 'patent', pamphlet: 'booklet' }
function fromCsl(list: any[]): string {
  const s = (v: unknown): string => (Array.isArray(v) ? s(v[0]) : v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim())
  const who = (l: unknown) => (Array.isArray(l) ? l : []).map((a) => {
    if (!a || typeof a !== 'object') return ''
    if (!a.family) return s(a.literal || a.name || a.given) && `{${texOf(s(a.literal || a.name || a.given))}}`
    const g = [s(a.given), s(a['dropping-particle'])].filter(Boolean).join(' ')
    return g ? person([`${s(a['non-dropping-particle'])} ${s(a.family)}`.trim().replace(/,/g, ' '), g.replace(/,/g, ' '), s(a.suffix)].join(', ')) : /\s/.test(s(a.family)) ? `{${texOf(s(a.family))}}` : texOf(s(a.family))
  }).filter(Boolean).join(' and ')
  const when = (d: any) => { const [y, m, n] = (Array.isArray(d?.['date-parts']?.[0]) ? d['date-parts'][0] : []).map(s); return y && /^\d{4}$/.test(y) ? iso(y, m, n) : dateOf(s(d?.raw ?? d?.literal ?? (typeof d === 'object' ? '' : d))) }
  return list.filter((j) => j && typeof j === 'object').map((j) => {
    const url = webOf([s(j.URL)]), type = CSL[s(j.type)] ?? (s(j.type) === 'article' ? (j['container-title'] ? 'article' : 'online') : 'misc'), inside = PART.test(type), journal = type === 'article', place = type === 'thesis' || type === 'report'
    return make(type, goodKey(s(j['citation-key'])) || goodKey(s(j.id)), [
      ['author', who(j.author ?? j.director ?? j.interviewer)], ['editor', who(j.editor)], ['translator', who(j.translator)], ['title', texOf(s(j.title), true)],
      [inside ? 'booktitle' : journal ? 'journaltitle' : 'titleaddon', texOf(s(j['container-title']), inside)], ['eventtitle', inside ? texOf(s(j['event-title'] ?? j.event)) : ''], ['series', texOf(s(j['collection-title']))],
      ['date', when(j.issued)], ['volume', texOf(s(j.volume))], ['number', texOf(s(j.issue) || s(j.number) || (inside || type === 'book' ? s(j['collection-number']) : ''))], ['pages', pagesOf(s(j.page))], ['edition', editionOf(s(j.edition))],
      ['type', type === 'thesis' ? thesisOf(s(j.genre)) : type === 'report' ? texOf(s(j.genre)) : ''], [place ? 'institution' : type === 'online' || type === 'misc' || type === 'dataset' || type === 'software' ? 'organization' : 'publisher', texOf(s(j.publisher))], ['location', texOf(s(j['publisher-place']))],
      ['isbn', texOf(s(j.ISBN))], ['issn', texOf(s(j.ISSN))], ['doi', doiField(s(j.DOI))], ['url', url], ['urldate', url ? when(j.accessed) : ''],
      ['abstract', texOf(s(j.abstract))], ['keywords', texOf(s(j.keyword))], ['note', texOf(s(j.note))],
    ])
  }).join('\n\n')
}

// ---------- files ----------
/** Turn a file's bytes into text. Older programs don't save as UTF-8. */
export function decode(b: Uint8Array): string {
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) return new TextDecoder(b[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(b)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { return new TextDecoder('windows-1252').decode(b) }
}
/** Read a list of sources, whichever of the three kinds it is. */
export function readSources(src: string): Bib {
  src = src.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
  const t = src.trimStart()
  let b: Bib | undefined
  if (/^[[{]/.test(t)) {
    let j: any; try { j = JSON.parse(t) } catch { throw new BibError('That file is damaged or cut short. Export it again, then try the new one.') }
    const list = Array.isArray(j) ? j : Array.isArray(j.items) ? j.items : j.type ? [j] : []
    if (list.some((x: any) => x?.itemType)) throw new BibError('That’s Zotero’s own kind of JSON. In Zotero, export again and choose BibLaTeX or BibTeX as the format.')
    b = parseBib(fromCsl(list))
  } else if (/^TY {0,2}-/m.test(t)) b = parseBib(fromRis(src))
  else if (/@[ \t]*\w+\s*[{(]/.test(t)) b = parseBib(src)
  else if (/^(<\?xml|<)/.test(t)) throw new BibError('That kind of file can’t be read here. Export again and choose BibTeX or RIS as the format.')
  else if (/^(%0|PMID-|FN )/m.test(t)) throw new BibError('That’s a list of sources, but in a format Photon can’t read. Export again and choose BibTeX or RIS.')
  if (!b) throw new BibError(t ? 'There are no sources in that file. Choose one that ends in .bib, .ris or .json.' : 'That file is empty. Export it again, then try the new one.')
  if (!b.entries.length) throw new BibError(b.bad.length ? `The sources in that file can’t be read. Look for a missing bracket near line ${b.bad[0]}, or export it again.` : 'There are no sources in that file. Choose one that ends in .bib, .ris or .json.')
  return b
}

// ---------- fitting a source to the document ----------
const FILES = /^(files?|pdf|localfile|local-url|attachments?|fulltext|path|bdsk-file-\d+)$/
const HIDE = /^(abstract|abstractnote|keywords?|tags?|groups?|mendeley-(tags|groups)|annote|annotation|comments?|notes|personal_?notes?|research-?notes|review|owner|username|timestamp|date-?(added|modified)|(creation|modification)date|added-at|priority|ranking|rating|readstatus|read|relevance|qualityassured|printed|__markedentry|bdsk-url-\d+)$/
/** A note can be printed after the source or be the writer's own. Keep it when it says something about the source. */
const TELLS = /^\W*(accessed|retrieved|available|last (accessed|checked|visited|updated)|arxiv|in press|to appear|forthcoming|submitted|accepted|unpublished|version|visited|online|published|preprint|translated|edited|original)/i
/** A path to a file on somebody's computer, which has their name in it. */
const HOME = /file:\/\/|\/(Users|home)\/[^/\s]+\/|[A-Za-z]\\?:[\\/]+(Users|Documents and Settings)\b/
interface Work { e: Entry; type: string; key: string; fields: Field[] }
const tell = (w: Work, name: string, raw: string) => { const f = w.fields.find((x) => x.name === name); if (f) { f.raw = raw; f.words = undefined; return } const a = w.fields[0]?.as ?? '\n  x = '; w.fields.push({ name, as: `${/^\s*/.exec(a)![0] || ' '}${name} = `, raw, end: ',' }) }
const drop = (w: Work, ...names: string[]) => { w.fields = w.fields.filter((f) => !names.includes(f.name)) }
const rename = (w: Work, from: string, to: string) => { const f = w.fields.find((x) => x.name === from); if (!f) return; if (w.fields.some((x) => x.name === to)) return drop(w, from); f.name = to; f.as = f.as.replace(/[^\s=]+(\s*=\s*)$/, `${to}$1`) }
const KIN: Record<string, string> = { online: 'misc', electronic: 'misc', www: 'misc', report: 'techreport', collection: 'book', mvbook: 'book', mvcollection: 'book', reference: 'book', mvreference: 'book', mvproceedings: 'proceedings', inreference: 'incollection', suppbook: 'incollection', suppcollection: 'incollection', bookinbook: 'incollection', suppperiodical: 'article' }
const PLAIN = /^(article|book|booklet|conference|inbook|incollection|inproceedings|manual|mastersthesis|misc|phdthesis|proceedings|techreport|unpublished)$/
const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
/** Say a biblatex source in the older words that plain BibTeX and natbib know. */
function older(w: Work, strings: Map<string, Abbr>, all: Entry[]) {
  for (const k of ['crossref', 'xdata']) { // BibTeX wants the other source later in the file, so copy what it lends instead.
    const g = of(w, strings), up = g(k).split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).map((x) => all.find((e) => e.key.toLowerCase() === x)).filter((x) => x && x !== w.e) as Entry[]
    for (const p of up) for (const f of p.fields) { const n = f.name === 'title' && k === 'crossref' && PART.test(w.type) ? 'booktitle' : f.name; if (!w.fields.some((x) => x.name === n) && !/^(crossref|xdata|author|key)$/.test(n) && !(n === 'title')) { tell(w, n, f.raw); w.fields.at(-1)!.words = f.words } }
    if (up.length) drop(w, k)
  }
  const g = of(w, strings), kind = g('type'), date = g('date')
  if (date) {
    const m = /^(\d{4})(?:-(\d\d))?/.exec(date)
    if (!g('year')) { tell(w, 'year', `{${m?.[1] ?? date}}`); if (m?.[2] && MONTHS[+m[2] - 1] && !g('month')) { tell(w, 'month', MONTHS[+m[2] - 1]); w.fields.at(-1)!.words = [MONTHS[+m[2] - 1]] } }
    drop(w, 'date')
  }
  for (const [a, b] of [['journaltitle', 'journal'], ['location', 'address'], ['annotation', 'annote'], ['eprinttype', 'archiveprefix'], ['eprintclass', 'primaryclass']]) rename(w, a, b)
  for (const [a, b] of [['title', 'subtitle'], ['booktitle', 'booksubtitle'], ['journal', 'journalsubtitle']]) if (g(a) && g(b)) { tell(w, a, `{${g(a)}: ${g(b)}}`); drop(w, b) }
  if (/^\d+$/.test(g('edition'))) tell(w, 'edition', `{${ordinal(+g('edition'))}}`)
  if (/(^|\sand\s|,)\s*"?family=/i.test(g('author') + g('editor'))) for (const k of ['author', 'editor', 'translator']) if (g(k)) tell(w, k, `{${names(g(k)).map((n) => (/family=/i.test(n) ? [[part(n, 'prefix'), part(n, 'family')].filter(Boolean).join(' '), part(n, 'suffix'), part(n, 'given')].filter((x, i) => x || i === 2).join(', ') : n)).join(' and ')}}`)
  const was = w.type
  if (was === 'thesis') { w.type = /^(mathesis|bathesis)$|master|bachelor|\bm\.?\s?(sc|a|phil)\b/i.test(kind) ? 'mastersthesis' : 'phdthesis'; rename(w, 'institution', 'school'); if (/^(phdthesis|mathesis|candthesis)$/.test(kind)) drop(w, 'type') }
  else if (was === 'inbook' && g('booktitle')) w.type = 'incollection'
  else if (!PLAIN.test(was)) w.type = KIN[was] ?? 'misc'
  if (/^(mastersthesis|phdthesis)$/.test(w.type)) rename(w, 'institution', 'school')
  if (/^(techreport|resreport)$/.test(kind)) drop(w, 'type')
  if (w.type === 'misc' && !g('howpublished')) { // These styles don't print web addresses by themselves.
    const from = [g('titleaddon'), g('organization'), was === 'online' ? '' : g('publisher')].filter((x, i, a) => x && a.indexOf(x) === i)[0], u = g('url')
    if (from || u) tell(w, 'howpublished', `{${[from, u && `\\url{${u.replace(/\{\\([_%&#~])\}|\\([_%&#~])/g, '$1$2')}}`].filter(Boolean).join(', ')}}`)
    if (u) { drop(w, 'url'); const d = dateOf(g('urldate')).split('-'); if (d[0] && !g('note')) tell(w, 'note', `{Accessed ${d[2] ? `${+d[2]} ` : ''}${d[1] ? `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][+d[1] - 1]} ` : ''}${d[0]}}`); drop(w, 'urldate') }
  }
}
function write(w: Work): string {
  if (w.e.loose || !w.e.fields.length) return `@${w.type}{${w.key},\n${w.fields.map((f) => `  ${f.name} = ${w.e.soft ? f.raw.replace(/\\([{}])/g, (_m, c) => `\\ensuremath{\\${c === '{' ? 'l' : 'r'}brace}`) : f.raw},\n`).join('')}}`
  const head = w.e.open.replace(/^(@[ \t]*)(\w+)(\s*\{\s*)[^]*?(\s*,)$/, (_m, a, t, b, c) => `${a}${t.toLowerCase() === w.type ? t : w.type}${b}${w.key}${c}`)
  return head + w.fields.map((f, i) => f.as + f.raw + (i < w.fields.length - 1 && !f.end.includes(',') ? `${f.end},` : f.end)).join('') + w.e.tail
}

// ---------- keys ----------
const plainKey = (t: string) => t.replace(/[ßøØæÆœŒłŁıđĐðÐþÞŋŊ]/g, (c) => LETTER[c]).normalize('NFKD').replace(/[^A-Za-z0-9_:.+/-]/g, '').replace(/^[-.:/+]+/, '')
function newKey(e: { fields: Field[] }, strings?: Map<string, Abbr>): string {
  const g = of(e, strings), n = names(g('author', 'editor', 'organization'))[0] ?? '', org = /^\{.*\}$/.test(n) ? show(n) : '', caps = org.match(/\b\p{Lu}/gu) ?? []
  const who = org ? (caps.length > 2 ? caps.join('') : org) : n && show(family(n)), year = /\d{4}/.exec(g('year', 'date'))?.[0] ?? ''
  const word = who || (show(g('title')).match(/[\p{L}\p{N}]{3,}/gu) ?? []).find((w) => !/^(the|and|for|with|from|how|what|why)$/i.test(w)) || 'source'
  return (plainKey(word).replace(/[^A-Za-z0-9]/g, '').toLowerCase().slice(0, 24) || 'source') + year
}
/** Hands out keys nobody has yet, by adding a letter: smith2020, smith2020a and so on to z, then aa. */
function keyring(have: Iterable<string>) {
  const taken = new Set([...have].map((k) => k.toLowerCase())), from = new Map<string, number>()
  return (key: string) => {
    const stem = /\d[a-z]$/.test(key) ? key.slice(0, -1) : key, low = stem.toLowerCase()
    for (let i = from.get(low) ?? 1; taken.has(key.toLowerCase()); i++) { let t = ''; for (let n = i; n > 0; n = Math.floor((n - 1) / 26)) t = String.fromCharCode(97 + ((n - 1) % 26)) + t; key = stem + t; from.set(low, i + 1) }
    taken.add(key.toLowerCase()); return key
  }
}

// ---------- looking, and merging ----------
export interface Row { at: number; type: string; title: string; who: string; year: string; where: string; have?: string; twin?: boolean }
const people = (t: string) => { const l = names(t).map((n) => show(family(n))); return l.length > 2 ? `${l[0]} et al.` : l.join(' and ') }
/** Every source in a file, with the key of the one the document already has, if it's there. */
export function look(have: string, from: Bib): Row[] {
  const mine = new Known<string>(), twins = new Known<number>(), h = parseBib(have)
  for (const e of h.entries) mine.add(ident(e, h.strings), e.key)
  return from.entries.flatMap((e, at) => {
    if (/^(set|xdata)$/.test(e.type)) return []
    const i = ident(e, from.strings), g = of(e, from.strings), twin = twins.find(i) !== undefined
    if (!twin) twins.add(i, at)
    return [{ at, type: e.type, title: show(g('title')) || e.key, who: people(g('author', 'editor', 'organization')), year: i.year, where: show(g('journaltitle', 'journal', 'booktitle', 'publisher', 'school', 'institution', 'organization', 'howpublished', 'url')), have: mine.find(i), twin: twin || undefined }]
  })
}
/** Looks up a source from a list that isn't a file, such as Zotero's. */
export function knows(have: string): (i: Ident) => string | undefined { const k = new Known<string>(), h = parseBib(have); for (const e of h.entries) k.add(ident(e, h.strings), e.key); return (i) => k.find(i) }

export interface Merge { text: string; added: { at: number; key: string; was?: string }[]; skipped: { at: number; key: string }[]; url: boolean; odd: string[]; broken?: number }
/** Work out what to add to the end of a .bib file. Nothing already in it is touched. `pick` has places in `from.entries`; without it, everything goes in. */
export function merge(have: string, from: Bib, o: { style: Style; keep?: boolean; pick?: Iterable<number>; t1?: boolean }): Merge {
  const h = parseBib(have), known = new Known<string>(), free = keyring(h.entries.map((e) => e.key)), keys = new Map<string, string>(), work: Work[] = []
  for (const e of h.entries) known.add(ident(e, h.strings), e.key)
  const out: Merge = { text: '', added: [], skipped: [], url: false, odd: [], ...(h.bad.length ? { broken: h.bad.at(-1) } : {}) }, want = new Set(o.pick ?? from.entries.keys()), byKey = new Map(from.entries.map((e, i) => [e.key.toLowerCase(), i]))
  const LINKS = /^(crossref|xdata|xref|related|entryset)$/, links = (e: Entry) => e.fields.filter((f) => LINKS.test(f.name)).flatMap((f) => inner(f.raw, from.strings).split(',').map((k) => k.trim()).filter(Boolean))
  if (o.style === 'biblatex') for (const i of want) for (const k of links(from.entries[i])) { const n = byKey.get(k.toLowerCase()); if (n !== undefined) want.add(n) } // a Set hands out what's added while you walk it
  for (const at of [...want].sort((a, b) => a - b)) {
    const e = from.entries[at]
    if (!e || (o.style === 'bibtex' && /^(set|xdata)$/.test(e.type))) continue
    const i = ident(e, from.strings), same = known.find(i)
    if (same !== undefined) { out.skipped.push({ at, key: same }); if (!keys.has(e.key.toLowerCase())) keys.set(e.key.toLowerCase(), same); continue }
    const key = free(plainKey(e.key) || newKey(e, from.strings))
    known.add(i, key); keys.set(e.key.toLowerCase(), key)
    out.added.push({ at, key, ...(key !== e.key ? { was: e.key } : {}) }); work.push({ e, type: e.type, key, fields: e.fields.map((f) => ({ ...f })) })
  }
  const odd = new Set<string>(), bring = new Map<string, string>(), text = (w: string) => inner(w, from.strings)
  for (const w of work) {
    w.fields = w.fields.filter((f) => {
      const v = inner(f.raw, from.strings)
      if (!v.trim() || FILES.test(f.name) || (/^(url|doi)$/.test(f.name) ? /^\s*(file:|\/|[A-Za-z]:\\)/i.test(v) : HOME.test(v))) return false
      return o.keep || !(HIDE.test(f.name) || (f.name === 'note' && w.type !== 'unpublished' && !TELLS.test(v)))
    })
    if (o.style === 'bibtex') older(w, from.strings, from.entries)
    for (const f of w.fields) {
      if (LINKS.test(f.name)) { const v = inner(f.raw, from.strings), n = v.split(',').map((k) => keys.get(k.trim().toLowerCase()) ?? k.trim()).join(','); if (n !== v) { f.raw = `{${n}}`; f.words = undefined } }
      for (const x of f.words ?? []) { // abbreviations: bring their meaning along
        const k = x.toLowerCase(), mine = h.strings.get(k), theirs = from.strings.get(k)
        if (MONTHS.includes(k) || (mine && !theirs)) continue
        if (theirs && !/^\d/.test(x)) { if (mine ? inner(mine.raw, h.strings) === text(theirs.raw) : true) { if (!mine) bring.set(k, theirs.words ? `@string{${x} = {${text(theirs.raw)}}}` : theirs.src) } else f.raw = `{${text(f.raw)}}`; continue }
        if (o.style === 'biblatex' || /^\d/.test(x)) f.raw = `{${text(f.raw)}}` // nobody says what it stands for, so let it stand for itself
      }
      if (!/^(url|doi|eprint|issn|isbn)$/.test(f.name) && !LINKS.test(f.name)) { const t = letters(f.raw); if (t !== f.raw || /[^\x00-\x7f]/.test(t)) { unprintable(t, o.t1, o.style === 'bibtex').forEach((c) => odd.add(c)); f.raw = o.style === 'bibtex' ? letters(f.raw, true) : t } }
    }
    if (w.fields.some((f) => /\\url\b/.test(f.raw))) out.url = true
  }
  const body = work.map(write), used = body.join('\n\n')
  const pre = from.preambles.filter((p) => !have.includes(p) && [...p.matchAll(/\\(?:provide|new|renew)command\*?\s*\{?\\(\w+)|\\def\s*\\(\w+)/g)].some((m) => new RegExp(`\\\\${m[1] ?? m[2]}(?![A-Za-z])`).test(used)))
  out.text = [[...bring.values()].map((s) => letters(s, o.style === 'bibtex')).join('\n'), pre.join('\n'), used].filter(Boolean).join('\n\n')
  out.odd = [...odd]
  return out
}
