// Reads the equations in a document and checks that their units match.
import { group, uncomment } from './text.ts'
import { dimText, isNone, mulDim, NONE, parseUnit, powDim, sameDim, UnitError, unitText, type Dim, type Unit } from './units.ts'

export type Units = Record<string, string>
export interface UnitInput { files: Record<string, string>; order: string[]; root: string; units?: Units }
/** ok: the units match. bad: they don't. needs: some symbols have no units yet. unsure: numbers or letters leave room for doubt. skip: Photon can't read it. */
export type Status = 'ok' | 'bad' | 'needs' | 'unsure' | 'skip'
export interface Equation { file: string; line: number; tex: string; status: Status; text: string; missing: string[] }
/** A unit the document suggests. Only the ones marked `sure` come from something the person wrote. */
export interface Guess { unit: string; why: string; sure: boolean }
export interface Quantity { name: string; tex: string; unit: string; error?: string; guesses: Guess[]; uses: number }
export interface UnitReport { equations: Equation[]; symbols: Quantity[] }

// ---------- the line in the document ----------
const LINE = /^[ \t]*% Photon units:(.*)$/m
const start = (src: string) => { const m = /^[^%\n]*\\begin\s*\{document\}/m.exec(src); return m ? m.index : -1 }
export function readUnits(src: string): Units {
  const at = start(src), m = LINE.exec(at < 0 ? src : src.slice(0, at))
  try { return Object.fromEntries(Object.entries(JSON.parse(m?.[1] ?? '{}') ?? {}).filter((e): e is [string, string] => typeof e[1] === 'string')) } catch { return {} }
}
/** The document with these units noted in it. Only that one line changes. */
export function withUnits(src: string, map: Units): string {
  const at = start(src)
  if (at < 0) throw new Error('This isn’t the main file of a document. Pick the main file under “Showing” first.')
  const keep = Object.entries(map).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v), line = `% Photon units: ${JSON.stringify(Object.fromEntries(keep))}`, pre = src.slice(0, at), m = LINE.exec(pre)
  if (m) return pre.slice(0, m.index) + (keep.length ? line + pre.slice(m.index + m[0].length) : pre.slice(m.index + m[0].length).replace(/^\r?\n/, '')) + src.slice(at)
  return keep.length ? `${pre}${line}\n${src.slice(at)}` : src
}

// ---------- units as people write them ----------
const UNIT: Record<string, string> = { metre: 'm', meter: 'm', gram: 'g', second: 's', ampere: 'A', amp: 'A', kelvin: 'K', mole: 'mol', candela: 'cd', newton: 'N', joule: 'J', watt: 'W', pascal: 'Pa', hertz: 'Hz', coulomb: 'C', volt: 'V', ohm: 'ohm', siemens: 'S', farad: 'F', tesla: 'T', weber: 'Wb', henry: 'H', litre: 'L', liter: 'L', electronvolt: 'eV', minute: 'min', hour: 'h', day: 'day', year: 'yr', radian: 'rad', becquerel: 'Bq', gray: 'Gy', sievert: 'Sv', lumen: 'lm', lux: 'lx', tonne: 't', degreecelsius: 'degC', celsius: 'degC', degree: 'deg', percent: '%', angstrom: 'Å', hectare: 'ha', parsec: 'pc', bar: 'bar', steradian: 'sr', dalton: 'u', astronomicalunit: 'AU', arcminute: 'arcmin', arcsecond: 'arcsec' }
const PRE: Record<string, string> = { kilo: 'k', centi: 'c', milli: 'm', micro: 'u', nano: 'n', pico: 'p', femto: 'f', atto: 'a', mega: 'M', giga: 'G', tera: 'T', peta: 'P', exa: 'E', deci: 'd', hecto: 'h', deca: 'da' }
const WORD = new RegExp(`\\b(?:(square|cubic)\\s+)?(${Object.keys(PRE).join('|')})?(${Object.keys(UNIT).sort((a, b) => b.length - a.length).join('|')})s?\\b(?:\\s+(squared|cubed))?`, 'gi')
const inWords = (s: string) => s.replace(/degrees?\s+(celsius|centigrade|c)\b/gi, 'degC').replace(WORD, (_m, a, p, u, b) => `${p ? PRE[p.toLowerCase()] : ''}${UNIT[u.toLowerCase()]}${/^sq/i.test(a ?? b ?? '') ? '^2' : a || b ? '^3' : ''}`)
/** siunitx commands: \kilo\gram\per\cubic\metre becomes kg / m^3. */
function macros(s: string): string {
  let out = '', per = '', pre = '', up = ''
  for (const m of s.matchAll(/\\(tothe|raiseto)\s*\{([^}]*)\}|\\([A-Za-z]+)|[^\\]+/g)) {
    const c = m[3]
    if (m[1]) out = `${out.trimEnd()}^${per && m[1] === 'tothe' ? '-' : ''}${m[2]} `
    else if (!c) { if (m[0].trim()) { out += m[0]; pre = '' } }
    else if (c === 'per') per = '-'
    else if (c === 'squared' || c === 'cubed') out = `${out.trimEnd().replace(/\^-1$/, '')}^${per || /\^-1\s*$/.test(out) ? '-' : ''}${c === 'squared' ? 2 : 3} `
    else if (c === 'square' || c === 'cubic') up = c === 'square' ? '2' : '3'
    else if (Object.hasOwn(PRE, c)) pre = PRE[c]
    else { out += `${pre}${UNIT[c.toLowerCase()] ?? (c === 'um' ? 'um' : c)}${per || up ? `^${per}${up || 1}` : ''} `; pre = per = up = '' }
  }
  return out
}
/** Turn a unit written in LaTeX into plain typing. */
function unitSrc(tex: string): string {
  let s = tex.replace(/\$/g, '').replace(/\\(?:mathrm|textrm|text|mathsf|mbox|operatorname|si|unit|textnormal|rm)\b\s*/g, '').replace(/\\(?:textsuperscript)\s*\{([^}]*)\}/g, '^{$1}').replace(/\\(?:t|d)?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/($2)')
  s = s.replace(/(?:\^\s*\{?\s*\\circ\s*\}?|\\(?:text)?degree(?:s)?\b|°)\s*\{?\s*(?:C\b|\\celsius\b)?\}?/g, (m) => (/C|cels/.test(m) ? ' degC ' : ' deg ')).replace(/\\(?:[,;: !]|cdot\b|times\b|quad\b)|~/g, ' ').replace(/\\(?:Omega|ohm)\b/g, 'ohm').replace(/\\(?:mu|micro|textmu|upmu)\b\s*/g, 'u').replace(/\\%/g, '%')
  if (/\\[A-Za-z]/.test(s)) s = macros(s)
  return s.replace(/\^\s*\{\s*([^}]*?)\s*\}/g, '^$1').replace(/[{}]/g, '').trim()
}
const MS = /(?<![A-Za-zµμ])ms\s*(?:\^\s*\(?\s*)?[-−⁻]/
/** Remembers answers, as everything is checked again at each key press. */
function kept<T>(f: (s: string) => T): (s: string) => T { const had = new Map<string, T>(); return (s) => { if (!had.has(s)) { if (had.size > 3000) had.clear(); had.set(s, f(s)) } return had.get(s)! } }
/** J/kg K: is the K underneath? People mean yes, but the rules say no. */
const UNDER = /(?:\/|\bper\b)\s*([A-Za-zµμΩ°]+(?:\^?\d+|[²³])?)[\s·*.]+(?!per\b)([A-Za-zµμΩ°]+(?:\^?\d+|[²³])?)(?![A-Za-z\d^⁻-]|\s*\^)/
const MONEY = /^\s*([$£€¥₹]|\\\$|(dollar|pound|euro|cent|rupee|yen)s?|usd|gbp|eur|inr)\b|^\s*[$£€¥₹]/i
const known = kept((w) => { try { parseUnit(w); return true } catch { return false } })
const unsaid = (e: unknown) => (/know the unit/.test((e as Error).message) ? new UnitError(`${(e as Error).message} Try a symbol such as kg or N, or none for something you count.`) : e)
/** Every way to cut a run of letters such as Nm or Jkg into units. */
const cuts = (w: string): string[] => (w ? [1, 2, 3].flatMap((n) => (n <= w.length && known(w.slice(0, n)) ? cuts(w.slice(n)).map((r) => `${w.slice(0, n)} ${r}`) : [])) : [''])
/** parseUnit, but it also takes units in words and run together. One that could mean two things is an error, not a guess. */
export function readUnit(src: string): Unit { const u = readOnce(src); if (u instanceof Error) throw u; return u }
const readOnce = kept((src) => { try { return readNow(src) } catch (e) { return e as Error } })
function readNow(src: string): Unit {
  const s = inWords(src.trim()).replace(/\^\s*\(?\s*([+\-−]?)(\d*)\.(\d+)\)?/g, (_m, a, b, c) => `^${a}${+(b + c)}/${10 ** c.length}`)
  if (MS.test(s)) throw new UnitError(`In “${src.trim()}”, ms can mean milliseconds. For metres and seconds, put a space between them, as in m s^-1.`)
  if (MONEY.test(s)) throw new UnitError('Photon can’t check money. Type none to count it as a plain number.')
  const under = UNDER.exec(s)
  if (under) throw new UnitError(`“${src.trim()}” can be read in two ways. If both are underneath, type ${s.slice(0, under.index).trim()}/(${under[1]} ${under[2]}).`)
  try { return parseUnit(s) } catch (e) {
    const w = (s.match(/[A-Za-zµμΩ]+/g) ?? []).find((x) => !known(x) && x !== 'per')
    if (!w || w.length > 7) throw unsaid(e)
    const all = cuts(w).flatMap((c) => { try { return [readUnit(s.replace(w, c.trim()))] } catch { return [] } })
    if (!all.length) throw unsaid(e)
    if (all.some((u) => !sameDim(u.dim, all[0].dim))) throw new UnitError(`“${src.trim()}” can be read in two ways. Put spaces between the units.`)
    return all[0]
  }
}
const COMPOUND = ['N m^-1', 'N m^2 kg^-2', 'N m^2 C^-2', 'J K^-1', 'J kg^-1 K^-1', 'J mol^-1', 'J mol^-1 K^-1', 'J s', 'W m^-2', 'W m^-2 K^-4', 'W m^-1 K^-1', 'V m^-1', 'F m^-1', 'T m A^-1', 'ohm m', 'kg m^-3'].map((u) => parseUnit(u))
/** A dimension in the most familiar units that fit it. */
const nice = (x: Dim) => { const c = COMPOUND.find((u) => sameDim(u.dim, x)); return c ? unitText(c) : dimText(x) }

// ---------- the maths ----------
type At = { at: number; end: number }
type Node = At & (
  | { t: 'n'; v: number; s: string; put?: boolean } // put: in brackets, as when a value is put in
  | { t: 'c'; v: number } // π and e
  | { t: 'any' } // zero, infinity and dots, which fit anything
  | { t: 'v'; name: string; tex: string }
  | { t: 'u'; dim: Dim }
  | { t: '+'; a: Node[]; minus: boolean[] }
  | { t: '*'; a: { n: Node; p: 1 | -1; x?: boolean }[] }
  | { t: '^'; a: Node; b: Node }
  | { t: 'f'; f: 'plain' | 'log' | 'turn' | 'same' | 'var'; name: string; a: Node }
  | { t: '?'; why: string })
type Kind = 'n' | 'l' | 'c' | 'o' | 't' | 'rel'
interface Tok extends At { k: Kind; s: string; raw: string; raw2: string; gap: boolean }
/** Places where LaTeX is ambiguous. An equation is only flagged when every reading of it fails. */
type Choice = 'slash' | 'call' | 'hat' | 'd' | 'arg' | 'euler' | 'nabla' | 'ital'
class Unread extends Error {}
const PLAIN = 'Photon can’t read all of this one.'

const GREEK = new Set('alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi rho sigma tau upsilon phi chi psi omega Gamma Delta Theta Lambda Xi Sigma Upsilon Phi Psi Omega ell hbar'.split(' '))
const UPRIGHT = new Set('text mathrm textrm mbox operatorname textit textbf mathit mathsf mathtt textnormal textsf'.split(' '))
const STYLE = new Set('mathbf boldsymbol bm mathcal mathscr mathfrak mathbb vec bar overline tilde widetilde underline overrightarrow vb vectorbold va boxed ensuremath displaylines underbar check breve acute grave mathring pmb uvec'.split(' '))
const QUIET = new Set(', ; : ! > < space thinspace enspace quad qquad displaystyle textstyle scriptstyle limits nolimits nonumber notag hfill break allowbreak mathstrut strut big Big bigg Bigg bigl Bigl biggl Biggl bigr Bigr biggr Biggr bigm Bigm biggm noindent centering small relax'.split(' '))
const DROP = new Set('label tag hspace vspace mspace phantom hphantom vphantom color footnote intertext shortintertext'.split(' '))
const REL = new Set('= < > approx simeq equiv cong triangleq coloneqq le ge leq geq lt gt ll gg neq ne leqslant geqslant lesssim gtrsim doteq'.split(' '))
const LOOSE: Record<string, string> = { propto: 'The sign ∝ means “is proportional to”, so the units don’t have to match.', varpropto: 'The sign ∝ means “is proportional to”, so the units don’t have to match.', sim: 'The sign ~ is only a rough comparison, so the units aren’t checked.', to: 'It has an arrow in it, so it isn’t an equation.', rightarrow: 'It has an arrow in it, so it isn’t an equation.', longrightarrow: 'It has an arrow in it, so it isn’t an equation.', rightleftharpoons: 'It’s a chemical equation.', mapsto: 'It has an arrow in it, so it isn’t an equation.', ce: 'It’s a chemical equation.' }
const JOIN = new Set('implies Rightarrow Longrightarrow iff Leftrightarrow therefore because quad qquad'.split(' '))
const PROSE = /^\s*(where|for|and|if|when|so|since|or|with|as|hence|thus|therefore|then|at|from|because|given|such|all|in|by|is|to|on|using|assuming|while|but|otherwise|let)\b|\(|\)|[.,:;]\s*$/i
const TRIG = /^(sin|cos|tan|sec|csc|cosec|cot|sinh|cosh|tanh|coth|arcsin|arccos|arctan|asin|acos|atan|exp|erf|erfc)$/
const LOG = /^(ln|log|lg)$/

/** Short names people type without \mathrm. */
const ABBR = /^(?:[GEK]PE|KE|PE|Re|pO?H|pK|[PYX]ED|PES|GDP|CPI)(?![A-Za-z])/

function tokens(s: string): Tok[] {
  const out: Tok[] = []
  let gap = false, left = -1
  const put = (k: Kind, x: string, at: number, end: number, raw = '', raw2 = '') => { out.push({ k, s: x, raw, raw2, at: left < 0 ? at : left, end, gap }); gap = false; left = -1; return end }
  for (let i = 0; i < s.length; ) {
    const r = s.slice(i, i + 80), sp = /^[\s&]+/.exec(r)
    if (sp) { i += sp[0].length; continue }
    if (s[i] === '~') { gap = true; i++; continue }
    const n = /^(?:\d{1,3}(?:(?:,|\{,\}|\\,)\d{3})+(?![\d.]*\d)|\d+\{,\}\d+|\d+(?:\.\d+)?|\.\d+)/.exec(r)
    if (n) { const t = n[0]; i = put('n', /^\d+\{,\}\d+$/.test(t) && !/\{,\}\d{3}$/.test(t) ? t.replace('{,}', '.') : t.replace(/,|\{,\}|\\,/g, ''), i, i + t.length); continue }
    const two = ABBR.exec(r)
    if (two && !/[A-Za-z\\]/.test(s[i - 1] ?? '')) { i = put('t', 'mathrm', i, i + two[0].length, two[0]); continue }
    if (/[A-Za-z]/.test(s[i])) { i = put('l', s[i], i, i + 1); continue }
    if (s[i] !== '\\') { i = s.startsWith(':=', i) ? put('rel', '=', i, i + 2) : put(REL.has(s[i]) ? 'rel' : 'o', s[i], i, i + 1); continue }
    const c = /^\\([A-Za-z]+|[\s\S])\*?/.exec(r)
    if (!c) break
    const name = c[1], at = i; i += c[0].length
    const arg = () => { while (s[i] === '[') { const e = s.indexOf(']', i); if (e < 0) break; i = e + 1 } const g = group(s, i); if (g) i = g[1]; return g?.[0] }
    if (!name.trim() || name === '\n') { gap = true; continue }
    if (name === 'left' || name === 'right') { while (/\s/.test(s[i] ?? '')) i++; if (left < 0) left = at; if (s[i] === '.') { i++; if (name === 'right') { left = -1; if (out.length) out.at(-1)!.end = i } continue } if (s[i] === '|' || /^\\[lr]?vert\b/.test(s.slice(i, i + 7))) { i = put('o', name === 'left' ? '|(' : '|)', at, i + (s[i] === '|' ? 1 : /^\\[lr]?vert/.exec(s.slice(i))![0].length)) } continue }
    if (name === 'lvert' || name === 'rvert' || name === 'lVert' || name === 'rVert') { put('o', /^l/.test(name) ? '|(' : '|)', at, i); continue }
    if (JOIN.has(name)) { put('c', name, at, i); gap = true; continue }
    if (QUIET.has(name)) { gap = true; continue }
    if (DROP.has(name)) { arg(); continue }
    if (/^math(op|rel|bin|ord|inner)$/.test(name)) { const e = /^\s*\{\s*\}/.exec(s.slice(i, i + 20)); if (e) i += e[0].length; continue }
    if (name === 'overset' || name === 'stackrel' || name === 'underset') { arg(); const b = arg(); if (b && REL.has(b.replace(/\\/, '').trim())) put('rel', '=', at, i); else throw new Unread(PLAIN); continue }
    if (name === 'rm') { // {\rm kg} and \rm{kg}: everything up to the end of the group
      const own = /^\s*\{/.test(s.slice(i)) ? arg() : undefined, from = i
      if (own === undefined) for (let d = 0; i < s.length; i++) { if (s[i] === '\\') i++; else if (s[i] === '{') d++; else if (s[i] === '}' && !d--) break }
      put('t', 'mathrm', at, i, own ?? s.slice(from, i)); continue
    }
    if (UPRIGHT.has(name) || /^(ce|num|ang|si|unit)$/.test(name)) { const a = arg(); if (a === undefined) throw new Unread(PLAIN); put('t', name, at, i, a); continue }
    if (name === 'SI' || (name === 'qty' && /^\s*[[{]/.test(s.slice(i)))) { const a = arg(), b = arg(); if (a === undefined || b === undefined) throw new Unread(PLAIN); put('t', 'SI', at, i, a, b); continue }
    if (name === 'textcolor') { arg(); continue }
    if (name === 'begin') throw new Unread(/^\{\s*(d|r)?cases/.test(s.slice(i)) ? 'It has several cases, which Photon doesn’t check.' : 'It has a matrix or a table in it, which Photon doesn’t check.')
    if (name === '|') { put('o', '|', at, i); continue }
    put(REL.has(name) ? 'rel' : 'c', /^[A-Za-z]/.test(name) ? name : `\\${name}`, at, i)
  }
  return out
}

/** A subscript or a name as plain typing: v_{\mathrm{max}} becomes v_max. */
const plain = (raw: string) => raw.replace(/\\[,;:! ]|~/g, ' ').replace(/\\(?:mathrm|textrm|textit|text|mathit|mathbf|mbox|operatorname|rm|ce|mathsf|boldsymbol|bm)\b\*?/g, '').replace(/\\var(?=epsilon|phi|theta|rho)/g, '\\').replace(/\\([A-Za-z]+)/g, '$1').replace(/[{}$]/g, '').replace(/\s+/g, ' ').trim()

class Parser {
  i = 0; bars = 0; deep = 0; integral = false; expo = false; last?: Node; used = new Set<Choice>()
  t: Tok[]; src: string; on: Set<Choice>; ctx: { calls: Set<string>; units: Set<string> }
  constructor(t: Tok[], src: string, on: Set<Choice>, ctx: { calls: Set<string>; units: Set<string> }) { this.t = t; this.src = src; this.on = on; this.ctx = ctx }
  pick(c: Choice) { this.used.add(c); return this.on.has(c) }
  is(s: string, k = this.i) { const x = this.t[k]; return !!x && x.s === s && (x.k === 'o' || x.k === 'c') }
  need(s: string) { if (!this.is(s)) throw new Unread(PLAIN); this.i++ }
  span(from: number): At { return { at: this.t[from]?.at ?? 0, end: this.t[Math.max(from, this.i - 1)]?.end ?? 0 } }
  sum(): Node {
    if (++this.deep > 80) throw new Unread(PLAIN)
    const from = this.i, a: Node[] = [], minus: boolean[] = []
    const sign = () => { let m = false, hit = false; while (this.is('+') || this.is('-') || this.is('pm') || this.is('mp')) { if (this.is('-')) m = !m; hit = true; this.i++ } return [hit, m] as const }
    let [, m] = sign(), hit: boolean
    for (;;) { a.push(this.product()); minus.push(m); [hit, m] = sign(); if (!hit) break }
    this.deep--
    return a.length === 1 ? a[0] : { t: '+', a, minus, ...this.span(from) }
  }
  starts() {
    const x = this.t[this.i]
    if (!x || x.k === 'rel') return false
    if (x.k === 'o') return /^(\(|\[|\{|\|\()$/.test(x.s) || (x.s === '|' && !this.bars)
    return !(x.k === 'c' && /^(rangle|rfloor|rceil|rbrace|over|cdot|times|div|ast|pm|mp|star|wedge|cap|cup|in|mid|circ|\\[%}])$/.test(x.s))
  }
  product(): Node {
    const from = this.i, a: { n: Node; p: 1 | -1; x?: boolean }[] = []
    let p: 1 | -1 = 1, x = false, after = false
    for (;;) {
      const last = a.at(-1)?.n, u = this.units(p === -1 && after ? 'over' : !last ? '' : numeric(last) || last.t === 'any' ? 'after' : 'loose')
      const n = u ?? this.factor(a.length > 0)
      a.push({ n, p, ...(x ? { x } : {}) }); x = false; after = false
      if (this.is('/') || this.is('div')) { this.i++; p = -1; after = true; continue }
      if (['cdot', 'times', '*', 'ast', 'wedge', 'star'].some((s) => this.is(s))) { this.i++; p = 1; x = true; a.at(-1)!.x = true; continue }
      // In 1/2mv the slash covers only the 2, but in E/RT it covers both letters.
      if (this.is('\\%')) this.i++
      if (this.is('^') && numeric(a.at(-1)!.n)) continue // degrees, which units() reads
      if (!this.starts()) break
      if (p === -1) p = this.pick('slash') ? -1 : 1
    }
    return a.length === 1 && a[0].p === 1 ? a[0].n : { t: '*', a, ...this.span(from) }
  }
  /** Units written out after a number, such as 9.81\,\mathrm{m\,s^{-2}}. */
  units(where: '' | 'after' | 'over' | 'loose'): Node | undefined {
    if (!where) return
    const from = this.i, ends: [number, string][] = []
    let s = ''
    for (;;) {
      const x = this.t[this.i], k = this.i
      if (!x) break
      let hit = ''
      if (x.k === 't' && (UPRIGHT.has(x.s) || x.s === 'si' || x.s === 'unit')) { hit = unitSrc(x.raw); this.i++ }
      else if (where === 'after' && x.k === 'c' && (x.s === 'Omega' || x.s === 'ohm') && !this.ctx.units.has('Omega')) { hit = 'ohm'; this.i++ }
      else if (where === 'after' && x.k === 'c' && /^(mu|micro|upmu)$/.test(x.s) && this.t[this.i + 1]?.k === 't') { hit = `u${unitSrc(this.t[this.i + 1].raw)}`; this.i += 2 }
      else if (x.k === 'c' && /^(degree|celsius|degreeCelsius|textdegree)$/.test(x.s)) { hit = x.s === 'degree' || x.s === 'textdegree' ? 'deg' : 'degC'; this.i++; if (hit === 'deg' && this.t[this.i]?.k === 't' && this.t[this.i].raw.trim() === 'C') { hit = 'degC'; this.i++ } }
      else if (where === 'after' && this.is('^')) {
        this.i++; const r = this.raw()
        if (!/^\\circ\b/.test(r)) { this.i = k; break }
        const y = this.t[this.i], c = /C/.test(r) || (!!y && !/C|F|K/.test(r) && ((y.k === 't' && y.raw.trim() === 'C') || (y.k === 'l' && y.s === 'C')))
        if (c && !/C/.test(r)) this.i++
        hit = c ? 'degC' : 'deg'
      }
      if (!hit) { this.i = k; break }
      if (this.is('^') && !/^deg/.test(hit)) { this.i++; hit += `^${unitSrc(this.raw())}` }
      s += ` ${hit}`; ends.push([this.i, s])
      if (this.is('/') || this.is('cdot')) { if (this.t[this.i + 1]?.k !== 't' || !known(unitSrc(this.t[this.i + 1].raw))) break; s += this.is('/') ? ' /' : ' '; this.i++ }
    }
    for (const [end, text] of ends.reverse()) {
      try {
        const u = readUnit(text), nx = this.t[end]
        if (nx?.k === 't' && UPRIGHT.has(nx.s) && !nx.gap && where === 'after') break // upright letters side by side are names
        if (where === 'loose' && (!this.t[from].gap || !/[a-z]/i.test(text))) break
        this.i = end
        if (where === 'loose') return { t: '?', why: 'It has units written after a letter, so Photon can’t tell if the letter already includes them.', ...this.span(from) }
        return { t: 'u', dim: u.dim, ...this.span(from) }
      } catch (e) { if (MS.test(text) && where !== 'loose') { this.i = end; return { t: '?', why: 'Here “ms” can mean milliseconds. Put \\, between the m and the s, and Photon can check it.', ...this.span(from) } }
        if (/two ways/.test((e as Error).message) && /[\s,;~.]/.test(text)) { this.i = end; return { t: '?', why: (e as Error).message, ...this.span(from) } } }
    }
    this.i = from
  }
  /** The LaTeX of the next group or single sign, without reading it. */
  raw(): string {
    const x = this.t[this.i]
    if (!x) throw new Unread(PLAIN)
    if (!this.is('{')) { this.i++; return this.src.slice(x.at, x.end) }
    let d = 0, k = this.i
    for (; k < this.t.length; k++) { if (this.is('{', k)) d++; else if (this.is('}', k) && --d === 0) break }
    if (k >= this.t.length) throw new Unread(PLAIN)
    const s = this.src.slice(x.end, this.t[k].at)
    this.i = k + 1
    return s.trim()
  }
  /** What a command takes: a group, or only the next sign, so \frac12 is a half. */
  arg(): Node {
    if (this.is('{')) { this.i++; if (this.is('}')) throw new Unread(PLAIN); const was = this.bars; this.bars = 0; let n = this.sum(); if (this.is('over')) { this.i++; const b = this.sum(); n = { t: '*', a: [{ n, p: 1 }, { n: b, p: -1 }], at: n.at, end: b.end } } this.need('}'); this.bars = was; return n }
    const x = this.t[this.i]
    if (x?.k === 'n' && x.s.length > 1 && x.end - x.at === x.s.length) { const one: Tok = { ...x, s: x.s[0], end: x.at + 1 }; this.t.splice(this.i, 1, one, { ...x, s: x.s.slice(1), at: x.at + 1 }); this.i++; return num(one) }
    return this.atom()
  }
  factor(inner = false): Node {
    if (inner && (this.is('+') || this.is('-'))) { while (this.is('+') || this.is('-')) this.i++ } // 3 \times -2
    const from = this.i
    let a = this.atom()
    for (;;) {
      if (this.is('^')) {
        const k = this.i; this.i++
        const r = this.raw(), end = this.i
        if (/^\\circ\b/.test(r) && numeric(a)) { this.i = k; return a }
        if (/^(\\(circ|ominus|ast|dagger|prime|star|plimsoll|perp|parallel|top)|\*|[+-]|['′]+|\\(text|mathrm|textrm)\{[^}]*\})$/.test(r)) continue // a label, not a power
        if (/^\(.*\)$/.test(r) && /^\(\s*[a-z\d]\s*\)$/i.test(r) || /^(\\math\w+\{)?[TH]\}?$/.test(r)) { a = { t: '?', why: 'The raised part may not be a power, so Photon can’t check this one.', ...this.span(from) }; continue }
        this.i = k + 1
        const was = this.expo; this.expo = a.t === 'c'
        const b = this.arg()
        this.expo = was
        if (this.i < end) throw new Unread(PLAIN)
        a = a.t === 'c' && Math.abs(a.v - Math.E) < 1e-9 ? { t: 'f', f: 'plain', name: 'e', a: b, ...this.span(from) } : { t: '^', a, b, ...this.span(from) }
      } else if (this.is('!')) { this.i++; a = { t: 'f', f: 'plain', name: '!', a, ...this.span(from) } }
      else if (!this.bars && (this.is('|') || this.is('|)')) && (this.is('_', this.i + 1) || this.is('^', this.i + 1))) { this.i++; this.limits() } // worked out between limits
      else if (this.is('_')) { this.i++; this.raw() }
      else return a
    }
  }
  limits() { while (this.is('_') || this.is('^')) { this.i++; this.raw() } }
  close(s: string[]): Node {
    const was = this.bars; this.bars = 0
    const n = this.sum()
    if (this.is(',')) throw new Unread(PLAIN)
    if (!s.some((x) => this.is(x))) throw new Unread(PLAIN)
    this.i++; this.bars = was
    return n
  }
  symbol(head: string, tex: string, from: number): Node {
    let sub = '', up: Node | undefined, prime = ''
    const label = (r: string) => /^(\\(circ|ominus|ast|dagger|prime|star|plimsoll|perp|parallel)|\*|[+-]|\\(text|mathrm|textrm)\{[^}]*\})$/.test(r)
    for (;;) {
      if (this.is('_') && !sub) { this.i++; sub = this.raw(); continue }
      if (this.is("'")) { prime += "'"; this.i++; continue }
      if (this.is('^') && this.is('_', this.after()) && !sub) { const k = this.i; this.i++; const r = this.raw(); if (!label(r)) { const end = this.i; this.i = k + 1; up = this.arg(); this.i = end } continue }
      break
    }
    const s = plain(sub), name = head + (s ? `_${s}` : '') + prime, n: Node = { t: 'v', name, tex: tex + (sub ? `_{${sub}}` : '') + prime, ...this.span(from) }
    const f = up ? undefined : this.call(n, head, prime)
    return up ? { t: '^', a: n, b: up, ...this.span(from) } : f ?? n
  }
  /** Where the ^ that's next ends, without moving. */
  after() { const k = this.i; try { this.i++; this.raw(); return this.i } catch { return k } finally { this.i = k } }
  /** v(t) is v at a time t, but m(v - u) is a product. */
  call(n: Node & { t: 'v' }, head: string, prime: string): Node | undefined {
    if (!this.is('(')) return
    let d = 0, k = this.i, tuple = false
    for (; k < this.t.length; k++) { if (this.is('(', k) || this.is('[', k) || this.is('{', k)) d++; else if (this.is(')', k) || this.is(']', k) || this.is('}', k)) { if (--d === 0) break } else if (d === 1 && this.is(',', k)) tuple = true }
    if (k >= this.t.length) throw new Unread(PLAIN)
    const inside = this.src.slice(this.t[this.i].end, this.t[k].at).trim(), lone = /^(\\?[A-Za-z]+(_(\w|\{[^{}]*\}))?'*|-?\d+(\.\d+)?)$/.test(inside) && !/^[A-Za-z]{2}/.test(inside)
    const known = this.ctx.calls.has(head) || /^[fgh]$/.test(head) && !this.ctx.units.has(head)
    if (!tuple && (known || lone) === this.pick('call')) return
    const from = this.i; this.i = k + 1
    if (!prime) return n
    // f'(x) has the units of f over x.
    if (!/^\\?[A-Za-z]/.test(inside) || !lone) return { t: '?', why: 'Photon can’t tell what this derivative is taken with respect to.', ...this.span(from) }
    const v = new Parser(tokens(inside), inside, this.on, this.ctx).sum(), f: Node = { ...n, name: n.name.replace(/'+$/, ''), tex: n.tex.replace(/'+$/, '') }
    return { t: '*', a: [{ n: f, p: 1 }, { n: { t: '^', a: v, b: { t: 'n', v: prime.length, s: String(prime.length), at: 0, end: 0 }, at: 0, end: 0 }, p: -1 }], at: n.at, end: this.t[k].end }
  }
  /** dx, \Delta x and \partial x all have the units of x. */
  change(from: number): Node | undefined {
    const k = this.i, x = this.t[k]
    if (!x || !(x.k === 'l' || (x.k === 'c' && (GREEK.has(x.s.replace(/^var/, '')) || STYLE.has(x.s) || x.s === 'hat' || x.s === 'dot')) || (x.k === 't' && !/^(SI|num|ang|si|unit|ce)$/.test(x.s)) || this.is('{'))) return
    if (this.is('{')) { const n = this.arg(); return { ...n, ...this.span(from) } }
    let n = this.atom(true)
    if (n.t === 'v') n = { ...n, name: n.name.replace(/'+$/, ''), tex: n.tex.replace(/'+$/, '') }
    return { ...n, ...this.span(from) }
  }
  /** d, or d^2, in front of a quantity. On its own, as in d/dt, it has no units. */
  differential(from: number): Node {
    if (this.is('^')) { this.i++; this.raw() }
    return this.last = this.change(from) ?? { t: 'f', f: 'plain', name: 'd', a: { t: 'any', at: 0, end: 0 }, ...this.span(from) }
  }
  /** In \int a + b dx, the dx belongs to both parts. */
  integrate(from: number): Node {
    const was = this.integral, before = this.last, a: Node[] = []
    this.integral = true; this.last = undefined
    while (a.push(this.product()) && !this.last && (this.is('+') || this.is('-'))) this.i++
    const dx = this.last as Node | undefined
    this.integral = was; this.last = before
    if (!dx) return { t: '?', why: 'The integral doesn’t say what it’s taken over, such as dx.', ...this.span(from) }
    return a.length === 1 ? a[0] : { t: '+', a: a.map((n, i) => (i < a.length - 1 ? { t: '*', a: [{ n, p: 1 }, { n: dx, p: 1 }], at: n.at, end: n.end } : n)), minus: a.map(() => false), ...this.span(from) }
  }
  under(): boolean { // are we at the top or bottom of a fraction such as dy/dx?
    const at = this.t[this.i - 1].at, top = this.t.slice(0, this.i).findLast((x) => x.k === 'c' && /^[dtc]?frac$/.test(x.s) && at < (group(this.src, group(this.src, x.end)?.[1] ?? x.end)?.[1] ?? 0))
    return !!top && /^\\[dtc]?frac\s*\{\s*(\\mathrm\s*\{\s*d\s*\}|d|\\partial)(?![A-Za-z]*\s*[+-])[^{}]*(\{[^{}]*\}[^{}]*)*\}\s*\{\s*(\\mathrm\s*\{\s*d\s*\}|d|\\partial)\s*[A-Za-z\\{]/.test(this.src.slice(top.at))
  }
  fn(name: string, from: number): Node {
    let pow: Node | undefined
    while (this.is('^') || this.is('_')) { const up = this.is('^'); this.i++; if (up) pow = this.arg(); else this.raw() }
    const f = (a: Node): Node => ({ t: 'f', f: LOG.test(name) ? 'log' : 'plain', name, a, ...this.span(from) })
    let a: Node
    if (this.is('(') || this.is('[') || this.is('{') || this.is('|(')) a = this.factor()
    else { // sin 2πft takes the whole run, up to a sign or the next function
      const items: { n: Node; p: 1 | -1 }[] = []
      let p: 1 | -1 = 1
      do {
        items.push({ n: items.length && numeric(items.at(-1)!.n) ? this.units('after') ?? this.factor() : this.factor(), p })
        if (this.is('/')) { this.i++; p = -1; continue }
        const x = this.t[this.i]
        if (!this.starts() || (x.k === 'c' && (TRIG.test(x.s) || LOG.test(x.s) || /^(int|sum|frac|dfrac)$/.test(x.s) && items.length > 1)) || this.is('(') || this.is('[')) break
        if (items.length === 1 && !numeric(items[0].n) && p === 1 && this.pick('arg')) break
        p = 1
      } while (this.i < this.t.length)
      a = items.length === 1 && items[0].p === 1 ? items[0].n : { t: '*', a: items, at: items[0].n.at, end: items.at(-1)!.n.end }
    }
    return pow && !(pow.t === 'n' && pow.v < 0) ? { t: '^', a: f(a), b: pow, ...this.span(from) } : f(a)
  }
  atom(bare = false): Node {
    const from = this.i, x = this.t[this.i]
    if (!x) throw new Unread(PLAIN)
    if (x.k === 'n') { this.i++; return num(x) }
    if (x.k === 'l') {
      this.i++
      if (x.s === 'e' && !bare && this.is('^')) { const r = (() => { const k = this.i; this.i++; const s = this.raw(); this.i = k; return s })(); if (!/^\d$/.test(r) || (this.ctx.units.has('e') ? this.pick('euler') : !this.pick('euler'))) return { t: 'c', v: Math.E, ...this.span(from) } }
      if ((x.s === 'i' || x.s === 'j') && (this.is('hbar') || this.expo) && !this.is('_')) return { t: 'c', v: 1, ...this.span(from) }
      if (x.s === 'd' && !bare && !this.is('_')) {
        const k = this.i
        if (this.integral || this.under()) return this.differential(from)
        const nx = this.t[k]
        if (nx && !nx.gap && (nx.k === 'l' || (nx.k === 'c' && GREEK.has(nx.s))) && !this.ctx.units.has('d') !== this.pick('d')) return this.differential(from)
      }
      return bare ? this.symbolOnly(x.s, x.s, from) : this.symbol(x.s, x.s, from)
    }
    if (x.k === 't') return this.upright(x, from, bare)
    if (x.k === 'o') {
      this.i++
      if (x.s === '(') { const n = this.close([')', ']']); return n.t === 'n' ? { ...n, put: true } : n }
      if (x.s === '[') {
        const k = this.t.findIndex((_y, j) => j >= this.i && this.is(']', j)), inside = k < 0 ? '' : this.src.slice(x.end, this.t[k].at).trim()
        if (/^(\\(mathrm|text|ce|textrm)\s*\{.*\}|[A-Z][a-z]?)(\s*[_^]\s*(\{[^{}]*\}|[\w+-]))*$/.test(inside)) { this.i = k + 1; return this.symbol(`[${plain(inside)}]`, this.src.slice(x.at, this.t[k].end), from) } // a concentration
        const n = this.close([']', ')']); if (this.is('_') || (this.is('^') && this.is('_', this.after()))) this.limits(); return n
      }
      if (x.s === '{') { this.i--; return this.arg() }
      if (x.s === '|' || x.s === '|(') { this.bars++; const n = this.sum(); if (!this.is('|') && !this.is('|)')) throw new Unread(PLAIN); this.i++; this.bars--; return n }
      throw new Unread(PLAIN)
    }
    this.i++
    const c = x.s, name = c.replace(/^var(?=epsilon|phi|theta|rho|sigma|kappa)/, '')
    if (GREEK.has(name)) {
      if (!bare && (name === 'Delta' || (name === 'delta' && !this.ctx.units.has('delta')))) { const k = this.i; if (name === 'Delta' && this.is('(')) return this.factor(); if (this.is('_')) { this.i++; this.raw() } const n = this.change(from); if (n) return this.tail(n, from); this.i = k }
      const key = name === 'ell' ? 'l' : name
      return bare ? this.symbolOnly(key, `\\${c}`, from) : this.symbol(key, `\\${c}`, from)
    }
    if (STYLE.has(c)) {
      const k = this.i, r = this.raw()
      if (c === 'mathbb' && /^[EP]$/.test(r) && (this.is('[') || this.is('('))) return r === 'E' ? this.factor() : (this.factor(), { t: 'f', f: 'plain', name: 'P', a: { t: 'any', at: 0, end: 0 }, ...this.span(from) })
      if (/^math(cal|scr|frak)$/.test(c)) return bare ? this.symbolOnly(`${plain(r)} script`, `\\${c}{${r}}`, from) : this.symbol(`${plain(r)} script`, `\\${c}{${r}}`, from)
      if (/^[A-Z]{2,}$/.test(r.trim()) && c !== 'boxed') return this.symbol(r.trim(), `\\${c}{${r}}`, from)
      this.i = k
      const m = /^\{?\s*(\\?[A-Za-z]+)\s*\}?$/.exec(r), one = m && (m[1].length === 1 || (m[1][0] === '\\' && GREEK.has(m[1].slice(1).replace(/^var/, ''))))
      if (one) { this.raw(); const h = m[1].replace(/^\\(var)?/, ''), key = h === 'ell' ? 'l' : h; return bare ? this.symbolOnly(key, m[1], from) : this.symbol(key, m[1], from) }
      const n = this.arg(); return n.t === 'v' ? this.tail(n, from) : n
    }
    if (c === 'hat' || c === 'widehat' || c === 'vu') { const n = this.arg(); const s = n.t === 'v' ? this.tail(n, from) : n; return this.pick('hat') ? { t: 'f', f: 'plain', name: 'hat', a: { t: 'any', at: 0, end: 0 }, ...this.span(from) } : s }
    if (c === 'dot' || c === 'ddot') { const n = this.arg(), s = this.tail(n, from); return { t: '*', a: [{ n: s, p: 1 }, { n: { t: 'u', dim: [0, 0, c === 'dot' ? 1 : 2, 0, 0, 0, 0], at: 0, end: 0 }, p: -1 }], ...this.span(from) } }
    if (c === 'pi') return { t: 'c', v: Math.PI, ...this.span(from) }
    if (c === 'infty' || /^[clv]?dots[bcmo]?$/.test(c)) return { t: 'any', ...this.span(from) }
    if (/^[dtc]?frac$/.test(c) || c === 'nicefrac' || c === 'sfrac') {
      const a = this.arg(), b = this.arg()
      return { t: '*', a: [{ n: a, p: 1 }, { n: b, p: -1 }], ...this.span(from) }
    }
    if (c === 'dv' || c === 'pdv' || c === 'derivative') { while (this.is('[')) { while (!this.is(']')) this.i++; this.i++ } const a = this.arg(), b = this.is('{') ? this.arg() : undefined; return { t: '*', a: b ? [{ n: a, p: 1 }, { n: b, p: -1 }] : [{ n: a, p: -1 }], ...this.span(from) } }
    if (c === 'binom') { this.raw(); this.raw(); return { t: 'f', f: 'plain', name: 'binom', a: { t: 'any', at: 0, end: 0 }, ...this.span(from) } }
    if (c === 'sqrt') {
      let k = 2
      if (this.is('[')) { const at = this.t[this.i].end; while (!this.is(']')) { if (!this.t[this.i]) throw new Unread(PLAIN); this.i++ } k = Number(this.src.slice(at, this.t[this.i].at)); this.i++ }
      const a = this.arg()
      if (!(k > 0)) return { t: '?', why: 'The root is a letter, so Photon can’t work out the units.', ...this.span(from) }
      return { t: '^', a, b: { t: 'n', v: 1 / k, s: '½', at: 0, end: 0 }, ...this.span(from) }
    }
    if (c === 'partial' || c === 'dd' || c === 'diff') { if (this.is('{')) { const n = this.arg(); return { ...n, ...this.span(from) } } return this.differential(from) }
    if (c === 'nabla') {
      if (this.is('_')) { this.i++; const r = this.raw(), n = new Parser(tokens(r), r, this.on, this.ctx).sum(); return { t: '*', a: [{ n, p: -1 }], ...this.span(from) } }
      return this.pick('nabla') ? { t: 'f', f: 'plain', name: 'nabla', a: { t: 'any', at: 0, end: 0 }, ...this.span(from) } : { t: 'u', dim: [-1, 0, 0, 0, 0, 0, 0], ...this.span(from) }
    }
    if (/^(o?i*nt|oint)$/.test(c)) { this.limits(); return this.integrate(from) }
    if (/^(sum|lim|limsup|liminf|max|min|sup|inf|det|tr|Re|Im)$/.test(c)) { this.limits(); return c === 'sum' || c === 'lim' ? this.product() : this.factor() }
    if (c === 'prod') { this.limits(); return { t: 'f', f: 'same', name: 'prod', a: this.product(), ...this.span(from) } }
    if (TRIG.test(c) || LOG.test(c)) return this.fn(c, from)
    if (/^(langle|lbrace|\\\{|lfloor|lceil)$/.test(c)) return this.close(['rangle', 'rbrace', '\\}', 'rfloor', 'rceil'])
    if (c === '\\%') { // % change is a plain number
      if (!this.starts()) return { t: 'n', v: 0.01, s: '1', ...this.span(from) }
      this.factor(); return { t: 'f', f: 'plain', name: '%', a: { t: 'any', at: 0, end: 0 }, ...this.span(from) }
    }
    if (c === 'abs' || c === 'norm' || c === 'ev' || c === 'cancel' || c === 'qty') return this.is('{') ? this.arg() : this.factor()
    if (c === 'overbrace' || c === 'underbrace') { const n = this.arg(); this.limits(); return n }
    throw new Unread(Object.hasOwn(LOOSE, c) ? LOOSE[c] : /^[A-Za-z]+$/.test(c) ? `Photon doesn’t know what \\${c} means here.` : PLAIN)
  }
  /** Names, units and numbers written with \mathrm, \text or siunitx. */
  upright(x: Tok, from: number, bare: boolean): Node {
    this.i++
    const r = x.raw.trim(), at = this.span(from)
    if (x.s === 'SI' || x.s === 'num' || x.s === 'ang') {
      const u: Node = { t: 'n', v: parseFloat(x.raw.replace(/\s/g, '')), s: x.raw.replace(/\s/g, ''), ...at }
      if (x.s !== 'SI') return x.s === 'ang' ? { t: '*', a: [{ n: u, p: 1 }, { n: { t: 'u', dim: [...NONE], ...at }, p: 1 }], ...at } : u
      try { return { t: '*', a: [{ n: u, p: 1 }, { n: { t: 'u', dim: readUnit(unitSrc(x.raw2)).dim, ...at }, p: 1 }], ...at } } catch (e) { return { t: '?', why: e instanceof UnitError ? e.message : PLAIN, ...at } }
    }
    if (x.s === 'ce') throw new Unread(LOOSE.ce)
    if (x.s === 'si' || x.s === 'unit') { try { return { t: 'u', dim: readUnit(unitSrc(r)).dim, ...at } } catch { throw new Unread(PLAIN) } }
    if (r === 'd' && !bare && x.s !== 'text') return this.differential(from)
    if (r === 'e' && !this.is('_')) return { t: 'c', v: Math.E, ...at }
    if (/^const(ant)?\.?$/i.test(r)) return { t: 'any', ...at }
    if (r === 'i' && !this.is('_')) return { t: 'c', v: 1, ...at }
    const w = plain(r)
    if (!/[A-Za-z%£$€]/.test(w)) throw new Unread(PLAIN)
    if (TRIG.test(w) || LOG.test(w)) return this.fn(w, from)
    if (/^(E|Var|Cov|SD|sd|mean|Mean|avg|max|min|Re|Im)$/.test(w) && (this.is('(') || this.is('['))) { const a = this.factor(); return /^(Var)$/.test(w) ? { t: '^', a, b: { t: 'n', v: 2, s: '2', at: 0, end: 0 }, ...this.span(from) } : w === 'Cov' ? { t: '?', why: PLAIN, ...this.span(from) } : a }
    return bare ? this.symbolOnly(w, this.src.slice(x.at, x.end), from) : this.symbol(w, this.src.slice(x.at, x.end), from)
  }
  /** A symbol with its subscript, leaving any power for later. */
  symbolOnly(head: string, tex: string, from: number): Node {
    let sub = '', prime = ''
    for (;;) { if (this.is('_') && !sub) { this.i++; sub = this.raw() } else if (this.is("'")) { prime += "'"; this.i++ } else break }
    const s = plain(sub)
    return { t: 'v', name: head + (s ? `_${s}` : '') + prime, tex: tex + (sub ? `_{${sub}}` : '') + prime, ...this.span(from) }
  }
  /** A subscript that comes after an accent: \vec{F}_{net}. */
  tail(n: Node, from: number): Node {
    if (n.t !== 'v' || n.name.includes('_') || !(this.is('_') || this.is("'"))) return n
    const k = this.symbolOnly(n.name, n.tex, from); return k
  }
}
const num = (x: Tok): Node => (Number(x.s) === 0 ? { t: 'any', at: x.at, end: x.end } : { t: 'n', v: Number(x.s), s: x.s, at: x.at, end: x.end })
/** Made of nothing but numbers. */
const numeric = (n: Node): boolean => n.t === 'n' || (n.t === '^' ? numeric(n.a) && numeric(n.b) : n.t === '+' ? n.a.every((x) => numeric(x) || x.t === 'any') : n.t === '*' ? n.a.every((x) => numeric(x.n)) : false)
const letters = (n: Node): boolean => n.t === 'v' || ('a' in n && (Array.isArray(n.a) ? n.a.some((x) => letters('n' in x ? x.n : x)) : letters(n.a)))
function value(n: Node): number {
  switch (n.t) {
    case 'n': case 'c': return n.v
    case 'any': return 0
    case '+': return n.a.reduce((s, x, i) => s + (n.minus[i] ? -1 : 1) * value(x), 0)
    case '*': return n.a.reduce((s, x) => s * value(x.n) ** x.p, 1)
    case '^': return value(n.a) ** value(n.b)
    default: return NaN
  }
}

// ---------- finding the equations ----------
interface Piece { file: string; line: number; lineOf: (at: number) => number; src: string; toks: Tok[]; tex: string; shown: boolean; fail?: string }
const ENV = 'equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat|dmath'
const FIND = new RegExp(`\\\\\\\\|\\\\\\$|\\\\begin\\s*\\{(${ENV})(\\*?)\\}(?:\\s*\\{\\d+\\})?|\\\\begin\\s*\\{(verbatim|lstlisting|minted|comment|tikzpicture|circuitikz|filecontents|algorithm|algorithmic)(\\*?)\\}|\\\\\\[|\\\\\\(|\\$\\$?`, 'g')
const REL_FIRST = /^(?:[=<>]|:=|\\(?:approx|simeq|equiv|cong|leq?|geq?|lt|gt|ll|gg|neq?|propto|sim|leqslant|geqslant|lesssim|gtrsim|doteq|to|implies|Rightarrow)(?![A-Za-z]))/
const OP_FIRST = /^(?:[+-]|\\(?:pm|mp|times|cdot|div)(?![A-Za-z]))/
type Macro = [name: string, args: number, body: string]
function readMacros(src: string): Macro[] {
  const out: Macro[] = [], s = uncomment(src)
  for (const m of s.matchAll(/\\(?:(?:re|provide)?newcommand|providecommand|DeclareMathOperator|def)\*?\s*\{?\s*\\([A-Za-z]+)\s*\}?\s*(?:\[(\d)\])?\s*(?=\{)/g)) { const g = group(s, m.index + m[0].length); if (g && g[0].length < 400) out.push([m[1], +(m[2] ?? 0), /Operator/.test(m[0]) ? `\\operatorname{${g[0]}}` : g[0]]) }
  return out
}
function expand(s: string, list: Macro[], deep = 0): string {
  const mine = list.filter(([n]) => s.includes(`\\${n}`))
  if (!mine.length || deep > 4) return s
  let out = ''
  for (let i = 0; i < s.length; ) {
    const m = s[i] === '\\' ? /^\\([A-Za-z]+|[\s\S])/.exec(s.slice(i, i + 50)) : null, mac = m && mine.findLast(([n]) => n === m[1])
    if (!m || !mac) { out += m?.[0] ?? s[i]; i += m?.[0].length ?? 1; continue }
    i += m[0].length
    const args: string[] = []
    for (let k = 0; k < mac[1]; k++) { const g = group(s, i); if (g) { args.push(g[0]); i = g[1] } else { while (s[i] === ' ') i++; args.push(s[i++] ?? '') } }
    const body = mac[2].replace(/#(\d)/g, (_m, k) => args[k - 1] ?? '')
    out += /\\[A-Za-z]+$/.test(body) && /[A-Za-z]/.test(s[i] ?? '') ? `${body} ` : body
  }
  return out === s ? s : expand(out, list, deep + 1)
}
/** Cut at a mark that isn't inside braces or an inner environment. */
function cutAt(s: string, mark: RegExp): [text: string, at: number][] {
  const out: [string, number][] = []
  let d = 0, from = 0
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith('\\begin{', i)) d++; else if (s.startsWith('\\end{', i)) d--
    if (!d) { mark.lastIndex = i; const m = mark.exec(s); if (m?.index === i) { out.push([s.slice(from, i), from]); i += m[0].length - 1; from = i + 1; continue } }
    if (s[i] === '\\') { i++; continue }
    if (s[i] === '{') d++; else if (s[i] === '}') d--
  }
  out.push([s.slice(from), from])
  return out
}
interface Raw { s: string; rows: [at: number, line: number][]; shown: boolean }
function find(src: string, mac: Macro[]): Raw[] {
  const s = uncomment(src), open = start(s), shut = s.search(/\\end\s*\{document\}/), end = shut < 0 ? s.length : shut, out: Raw[] = [], starts = [0, ...[...s.matchAll(/\n/g)].map((m) => m.index + 1)]
  const lineAt = (i: number) => { let a = 0, b = starts.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (starts[m] <= i) a = m; else b = m - 1 } return a + 1 }
  FIND.lastIndex = Math.max(0, open)
  for (let m; (m = FIND.exec(s)) && m.index < end; ) {
    if (m[0] === '\\\\' || m[0] === '\\$') continue
    const from = m.index + m[0].length, skip = m[3], env = m[1]
    let to = m[0] === '$' ? -1 : s.indexOf(skip ? `\\end{${skip}${m[4]}}` : env ? `\\end{${env}${m[2]}}` : m[0] === '\\[' ? '\\]' : m[0] === '\\(' ? '\\)' : '$$', from)
    if (m[0] === '$') for (let i = from; i < end; i++) { if (s[i] === '\\') { i++; continue } if (s[i] === '$') { to = i; break } if (/^\n\s*\n/.test(s.slice(i, i + 20))) break }
    if (to < 0) { FIND.lastIndex = from; continue }
    FIND.lastIndex = to + (m[0] === '$' ? 1 : 2)
    if (skip) continue
    let inner = false
    const blank = (x: string) => { if (/align|split/.test(x)) inner = true; return x.replace(/[^\n]/g, ' ') }
    const body = s.slice(from, to).replace(/(?:\\left\s*\\\{\s*)?\\begin\s*\{(split|aligned|gathered|alignedat)\}(\[\w\])?(\{\d+\})?|\\end\s*\{(split|aligned|gathered|alignedat)\}(?:\s*\\right\s*\.)?/g, blank), shown = !/^(\$|\\\()$/.test(m[0]), pairs = /align/.test(env ?? '') || inner
    const made: (Raw | undefined)[] = []
    for (const [row, at] of cutAt(body, /\\\\\*?(?:\s*\[[^\]]*\])?/y)) {
      const cells = cutAt(row, /&/y), cols: [string, number, boolean][] = pairs ? cells.filter((_c, i) => i % 2 === 0).map(([c, k], i) => [c + ' ' + (cells[i * 2 + 1]?.[0] ?? ''), k, !c.replace(/\\(?:label|tag)\s*\{[^}]*\}|\\(?:quad|qquad|[,;:! ])|[\s{}~]/g, '')]) : [[cells.map((c) => c[0]).join(' '), 0, false]]
      cols.forEach(([t, k, empty], c) => {
        const lead = /^(?:\s|\\(?:quad|qquad|[,;:! ])|\{\}|~)*/.exec(t)![0], x = t.slice(lead.length)
        if (!x.trim()) return
        const was = made[c], line = lineAt(from + at + k + (pairs && empty ? (cells[c * 2 + 1]?.[1] ?? k) - k + /^\s*/.exec(cells[c * 2 + 1]?.[0] ?? '')![0].length : lead.length)), y = expand(x, mac)
        if (was && (env === 'multline' || REL_FIRST.test(x) || (empty && pairs) || (!pairs && OP_FIRST.test(x)) || /(?:[=+\-<>]|\\(?:times|cdot|approx))\s*$/.test(was.s))) { was.rows.push([was.s.length + 1, line]); was.s += ` ${y}` }
        else out.push(made[c] = { s: y, rows: [[0, line]], shown })
      })
    }
  }
  return out
}
const operand = (x?: Tok) => !!x && (x.k === 'n' || x.k === 'l' || x.k === 't' || (x.k === 'o' && /^[)\]}|']$/.test(x.s)) || (x.k === 'c' && GREEK.has(x.s)))
/** One line of maths can hold several equations, with words and commas between them. */
function pieces(file: string, r: Raw): Piece[] {
  const lineOf = (at: number) => { const k = r.rows.findLast((x) => x[0] <= at) ?? r.rows[0]; return k[1] + (r.s.slice(k[0], at).match(/\n/g)?.length ?? 0) }
  const one = (toks: Tok[], fail?: string): Piece => { const a = toks[0]?.at ?? 0, b = toks.at(-1)?.end ?? r.s.length; return { file, line: lineOf(a), lineOf, src: r.s, toks, tex: r.s.slice(a, b).trim(), shown: r.shown, fail } }
  let all: Tok[]
  try { all = tokens(r.s) } catch (e) { if (!(e instanceof Unread)) throw e; return /=/.test(r.s) ? [{ ...one([], e.message), tex: r.s.trim() }] : [] }
  const out: Tok[][] = [[]]
  let d = 0
  all.forEach((x, i) => {
    const prev = all[i - 1], tied = prev?.k === 'o' && /^[_^]$/.test(prev.s)
    if (x.k === 'o' && /^[({[]$/.test(x.s)) d++; else if (x.k === 'o' && /^[)}\]]$/.test(x.s)) d--
    const stop = d <= 0 && !tied && ((x.k === 'o' && /^[,;:.]$/.test(x.s)) || (x.k === 'c' && JOIN.has(x.s)) || (x.k === 't' && UPRIGHT.has(x.s) && (PROSE.test(x.raw) || (operand(prev) && prev.k !== 'n' && /^\s/.test(x.raw) && !known(unitSrc(x.raw))))))
    if (!stop) out.at(-1)!.push(x)
    else if (!(/quad/.test(x.s) && (out.at(-1)!.at(-1)?.k === 'rel' || all[i + 1]?.k === 'rel' || /^[+\-/]$/.test(all[i + 1]?.s ?? '')))) out.push([])
  })
  return out.filter((t) => t.some((x) => (x.k === 'rel' && (r.shown || /^(=|approx|simeq|equiv)$/.test(x.s))) || (r.shown && /^(propto|varpropto)$/.test(x.s))) && t[0].k !== 'rel' && t.at(-1)!.k !== 'rel' && t.some((x) => x.k === 'l' || x.k === 't' || (x.k === 'c' && GREEK.has(x.s.replace(/^var/, ''))))).map((t) => one(t))
}
interface Ctx { calls: Set<string>; units: Set<string> }
const ITALIC = /^\s*[-+]?\s*(\d+(?:\.\d+)?(?:\s*\\(?:times|cdot)\s*10\s*\^\s*(?:\{[^{}]*\}|\d))?)(?:\s|~|\\[,;: ])*([A-Za-z][A-Za-z\s/^{}\d,;:~\\-]*)$/
function sides(p: Piece, on: Set<Choice>, ctx: Ctx): { parts: Node[]; used: Set<Choice> } {
  const r = new Parser([...p.toks], p.src, on, ctx), parts: Node[] = []
  do { const from = r.i; while (r.t[r.i]?.k === 'rel') r.i++; if (from && r.i === from) break; parts.push(r.sum()) } while (r.t[r.i]?.k === 'rel')
  const left = r.t[r.i]
  if (left) throw new Unread(LOOSE[left.s] ?? PLAIN)
  // Units typed as if they were letters: F = 5 N.
  parts.forEach((n, i) => {
    const m = ITALIC.exec(p.src.slice(n.at, n.end)), text = m && unitSrc(m[2])
    if (!m || !text || /\\/.test(text) || n.t === 'n' || (/\s/.test(text) && !/[/^]/.test(text))) return
    const at = { at: n.at, end: n.end }, v: Node = { t: 'n', v: parseFloat(m[1]), s: m[1].replace(/\s/g, ''), ...at }
    if (MS.test(text)) { r.used.add('ital'); if (on.has('ital')) parts[i] = { t: '?', why: 'Photon can’t tell if “ms” here means milliseconds, or metres and seconds.', ...at } }
    else try { const u = readUnit(text); r.used.add('ital'); if (on.has('ital')) parts[i] = { t: '*', a: [{ n: v, p: 1 }, { n: { t: 'u', dim: u.dim, ...at }, p: 1 }], ...at } } catch { /* letters, not units */ }
  })
  return { parts, used: r.used }
}

// ---------- working out units ----------
interface Num { v: number; s: string; low?: boolean; x?: boolean; put?: boolean }
interface Val { d?: Dim; any?: boolean; num?: boolean; why?: string; lost?: boolean; nums: Num[]; pi?: boolean; syms: Set<string>; soft?: boolean; log: Map<string, { d: Dim; big: boolean; of: string }>; more?: boolean }
interface Issue { sure: boolean; text: string; at: number; d?: [Dim, Dim]; arg?: boolean }
const HIDDEN = 'The units don’t match as written, but the numbers may carry units of their own, so Photon can’t tell.'
const val = (x: Partial<Val>): Val => ({ nums: [], syms: new Set(), log: new Map(), ...x })
/*
 * Numbers can hide units. In v = 3t + 2 the 3 is really 3 m/s², so a mismatch there proves nothing, but in E = ½mv nothing could make it right.
 * So a mismatch only counts against an equation when its numbers look like part of a derived formula: 1, 2, 4 and 8 beside two or more quantities,
 * small numbers beside π or three quantities, and simple fractions. Any decimal, any power of ten, any number in brackets or after a letter, any number
 * beside a single letter and any number standing alone in a sum leaves room for doubt. Inside sin, exp and powers even π does, because sin(πt) may have had a frequency of ½ Hz put in.
 * The number can even be a 1 nobody writes: v = t² - 4 and T = 20 + 60e^(-t) are curves with every value put in, so a side written in one letter only,
 * beyond a plain multiple of it, leaves room for doubt too (see curve). With π and no integral it's a formula, such as T = 2π√L, and is still checked.
 */
const HALF = /^(0?\.5|0?\.25|1\.5)$/
function hides(n: Num, k: number, pi: boolean): boolean {
  if (n.put) return true
  if (n.v === 1 && n.s === '1') return false
  if ((/\D/.test(n.s) && !HALF.test(n.s)) || n.v > 400) return true
  const low = n.low || HALF.test(n.s)
  if (k <= 1) return !pi || n.v > 12
  return low ? false : k === 2 && !pi ? !!n.x || ![2, 4, 8].includes(n.v) : n.v > 12
}
const soft = (v: Val, arg: boolean) => !!v.soft || v.nums.some((n) => hides(n, v.syms.size, !!v.pi && !arg)) || (arg && !!v.pi && v.syms.size <= 1)
/** The letters in some maths, with "#" for a unit written out and "π" for π. */
const inside = (n: Node): string[] => (n.t === 'v' ? [n.name] : n.t === 'u' ? ['#'] : n.t === 'c' ? (n.v === Math.PI ? ['π'] : []) : n.t === '^' ? [...inside(n.a), ...inside(n.b)] : n.t === 'f' ? inside(n.a) : n.t === '*' ? n.a.flatMap((x) => inside(x.n)) : n.t === '+' ? n.a.flatMap(inside) : [])
const multiple = (n: Node): boolean => n.t === 'v' || (n.t === '*' && n.a.every((x) => x.n.t === 'n' || x.n.t === 'c' || (x.p === 1 && multiple(x.n))))
const curve = (n: Node, src: string) => { const l = new Set(inside(n)), sum = /\\int(?![A-Za-z])/.test(src.slice(n.at, n.end)); if (sum) l.delete('π'); return l.size === 1 && !l.has('#') && !l.has('π') && !multiple(n) }
const BASE = ['a length', 'a mass', 'a time', 'a current', 'a temperature', 'an amount in moles', 'a brightness']
const upTo = (s: string, n = 60) => s.length <= n

class Judge {
  issues: Issue[] = []; missing = new Map<string, string>(); names = new Map<string, string>(); seen: Dim[] = []; literals: number[] = []
  src: string; look: (name: string) => Unit | undefined
  constructor(src: string, look: (name: string) => Unit | undefined) { this.src = src; this.look = look }
  tex(n: Node) { const s = this.src.slice(n.at, n.end).trim(); return n.end > n.at && upTo(s) ? `$${s}$` : '' }
  /** "is in N", in the person's own units when it's a single letter. */
  says(n: Node, d: Dim) { if (isNone(d)) return 'has no units'; const u = n.t === 'v' ? this.look(n.name) : undefined; return `is in ${u && sameDim(u.dim, d) ? unitText(u) : nice(d)}` }
  /** Letters that are multiplied or divided on their own, where a missing square could be. */
  letters(n: Node, p = 1): [string, string, number][] { return n.t === 'v' ? [[n.name, n.tex, p]] : n.t === '*' ? n.a.flatMap((x) => this.letters(x.n, p * x.p)) : [] }
  hint(l: Dim, r: Dim, a: Node, b: Node, sum: boolean, it = 'the right side'): string {
    const q = mulDim(l, r, -1), k = q.map((x, i) => [x, i]).filter(([x]) => Math.abs(x) > 1e-9), [n, i] = k[0]
    if (!letters(a) || !letters(b)) return ''
    if (!sum && !isNone(l) && sameDim(r, powDim(l, 2))) return ' Is a square root missing?'
    if (!sum && !isNone(l) && sameDim(r, powDim(l, -1))) return ` Is ${it} upside down?`
    if (k.length === 1 && Math.abs(n) === 1) return sum ? ` They differ by ${BASE[i]}.` : n > 0 ? ` Is ${BASE[i]} missing?` : ` Should ${it} be divided by ${BASE[i]}?`
    const fix = (x: Node, own: Dim, other: Dim) => this.letters(x).filter(([name, , p]) => { const u = this.look(name); return u && !isNone(u.dim) && sameDim(mulDim(own, u.dim, p), other) })
    const all = [...fix(a, l, r), ...fix(b, r, l)]
    return all.length === 1 ? ` Should $${all[0][1]}$ be squared?` : ''
  }
  plain(v: Val, n: Node, what: string): void {
    if (!v.d || v.any || isNone(v.d)) return
    const k = v.d.map((x, i) => [x, i]).filter(([x]) => Math.abs(x) > 1e-9), h = k.length === 1 && Math.abs(k[0][0]) === 1 ? (k[0][0] < 0 ? ` Is ${BASE[k[0][1]]} missing?` : ` Should it be divided by ${BASE[k[0][1]]}?`) : ''
    if (soft(v, true)) this.issues.push({ sure: false, text: `${what} should have no units. The numbers in ${this.tex(n) || 'it'} may already allow for that, so Photon can’t tell.`, at: n.at })
    else this.issues.push({ sure: true, text: `${what} should have no units, but ${this.tex(n) || 'this one'} ${this.says(n, v.d)}.${h}`, at: n.at, d: [NONE, v.d], arg: multiple(n) && v.syms.size === 1 && !v.nums.length })
  }
  /** Parts that are added together, or the two sides, must have the same units. */
  match(nodes: Node[], vals: Val[], side: boolean, deep: number, arg: boolean): Dim | undefined {
    const all = vals.map((v, i) => ({ v, n: nodes[i] })).filter((x) => x.v.d && !x.v.any), lettered = all.some((x) => [...x.v.syms].some((s) => s[0] !== '#'))
    // In 5.0 ± 0.1 cm the unit is for both numbers.
    const list = all.filter((x) => !x.v.num || (!lettered && all.some((y) => !y.v.num) ? false : true)), hard = list.filter((x) => !x.v.num && !soft(x.v, arg)), ref = hard[0] ?? list.find((x) => !x.v.num) ?? list[0]
    if (!ref) return
    const d = ref.v.d!
    for (const x of list) {
      if (x === ref || sameDim(x.v.d!, d)) continue
      const both: [Dim, Dim] = [d, x.v.d!]
      if (x.v.num) {
        const ones = list.filter((y) => y.v.num), strict = !side && deep > 0 && !arg && ones.every((y) => y.n.t === 'n' && y.n.v === 1) && hard.length === list.length - ones.length && hard.some((y) => y.v.syms.size > 1 && !y.v.nums.some((n) => n.v !== 1))
        if (strict) this.issues.push({ sure: true, text: `The 1 has no units, but ${this.tex(ref.n) || 'the part beside it'} ${this.says(ref.n, d)}. Parts that are added need the same units.`, at: ref.n.at, d: both })
        else this.issues.push({ sure: false, text: side ? 'The number has no units written after it, so there’s nothing to compare.' : `The number ${this.tex(x.n)} has no units written with it, so Photon can’t tell.`, at: x.n.at })
      } else if (!hard.includes(x) || !hard.includes(ref)) this.issues.push({ sure: false, text: HIDDEN, at: x.n.at, d: both })
      else {
        const [a, b] = nodes.indexOf(ref.n) < nodes.indexOf(x.n) ? [ref, x] : [x, ref], A = this.tex(a.n), B = this.tex(b.n)
        const text = side && nodes.length === 2 ? `The left side ${this.says(a.n, a.v.d!)} but the right side ${this.says(b.n, b.v.d!)}.` : `${side ? '' : 'Parts that are added need the same units. Here '}${A || (side ? 'one part' : 'one part')} ${this.says(a.n, a.v.d!)} but ${B || 'another'} ${this.says(b.n, b.v.d!)}.`
        this.issues.push({ sure: true, text: text[0].toUpperCase() + text.slice(1) + this.hint(a.v.d!, b.v.d!, a.n, b.n, !side, nodes.length === 2 ? undefined : B || 'the second one'), at: x.n.at, d: both })
      }
    }
    return d
  }
  ev(n: Node, deep = 0, arg = false): Val {
    const v = this.look2(n, deep, arg)
    if (v.d && !v.any && !isNone(v.d)) this.seen.push(v.d)
    return v
  }
  private look2(n: Node, deep: number, arg: boolean): Val {
    switch (n.t) {
      case 'n': this.literals.push(n.v); return val({ d: NONE, num: true, nums: [{ v: n.v, s: n.s, put: n.put }] })
      case 'c': return val({ d: NONE, num: true, pi: n.v === Math.PI })
      case 'any': return val({ any: true })
      case 'u': return val({ d: n.dim, syms: new Set([`#${n.at}`]) })
      case '?': return val({ why: n.why })
      case 'v': {
        const u = this.look(n.name); this.names.set(n.name, n.tex)
        if (!u) { this.missing.set(n.name, n.tex); return val({ lost: true }) }
        return val({ d: u.dim, syms: new Set(isNone(u.dim) ? [] : [n.name]) })
      }
      case 'f': {
        if (n.a.t === 'any') return val({ d: NONE })
        const a = this.ev(n.a, deep + 1, n.f === 'plain')
        if (a.lost || a.why) return a
        if (a.log.size) return val({ why: 'There’s a log inside another function, so Photon can’t check this one.' })
        if (n.f === 'same') return a.any || isNone(a.d!) ? a : val({ why: 'Photon can’t work out the units of a long product.' })
        if (n.f === 'log') return a.any || isNone(a.d!) ? val({ d: NONE, num: a.num }) : soft(a, true) ? val({ why: 'The numbers inside the log may carry units, so Photon can’t tell.' }) : val({ d: NONE, log: new Map([['', { d: a.d!, big: false, of: this.says(n.a, a.d!) }]]) })
        this.plain(a, n.a, n.name === 'e' ? 'The power of e' : n.name === '!' ? 'A factorial' : `What’s inside ${n.name}`)
        return val({ d: NONE, num: a.num })
      }
      case '^': {
        const a = this.ev(n.a, deep + 1, arg), b = this.ev(n.b, deep + 1, true), k = value(n.b)
        if (b.lost) return b
        if (b.why || a.lost || a.why) return b.why ? b : a
        if (!b.any) this.plain(b, n.b, 'A power')
        if (a.any) return a
        if (a.log.size) return val({ why: 'There’s a log raised to a power, so Photon can’t check this one.' })
        if (Number.isFinite(k)) return { ...a, d: powDim(a.d!, k), nums: a.num && a.nums.length ? [{ v: value(n), s: '^', put: true }] : a.nums }
        return isNone(a.d!) ? val({ d: NONE }) : val({ why: 'The power is a letter, so the units depend on its value.' })
      }
      case '*': {
        const all = n.a.map((x) => ({ ...x, v: this.ev(x.n, deep + 1, arg) })), bad = all.find((x) => x.v.lost) ?? all.find((x) => x.v.why)
        if (bad) return bad.v
        if (all.some((x) => x.v.any)) return val({ any: true })
        const num = all.every((x) => x.v.num), frac = num && all.some((x) => x.p < 0), logs = all.filter((x) => x.v.log.size)
        const out = val({
          d: all.reduce<Dim>((s, x) => mulDim(s, x.v.d!, x.p), [...NONE]), num, pi: all.some((x) => x.v.pi), soft: all.some((x) => x.v.soft), syms: new Set(all.flatMap((x) => [...x.v.syms])),
          nums: all.some((x) => x.n.t === 'u') ? [] : all.flatMap((x, i) => x.v.nums.map((k) => ({ ...k, low: k.low || frac || x.p < 0, x: k.x || (x.x && x.n.t === 'n'), put: k.put || (x.n.t === 'n' && x.p > 0 && all.slice(0, i).some((y) => y.p > 0 && !y.v.num)) }))),
        })
        if (logs.length > 1 || logs[0]?.p === -1) return val({ why: 'It multiplies or divides logs, so Photon can’t check this one.' })
        if (logs.length) { // remember what multiplies the log, so that RT ln a - RT ln b can become one log
          const rest = all.filter((x) => x !== logs[0] && !x.v.num), key = rest.map((x) => `${x.p}${this.src.slice(x.n.at, x.n.end).replace(/\s/g, '')}`).sort().join(), c = all.filter((x) => x.v.num).reduce((s, x) => s * value(x.n) ** x.p, 1), big = !isNone(out.d!)
          for (const [k, l] of logs[0].v.log) out.log.set([key, k].filter(Boolean).join(), { d: powDim(l.d, Number.isFinite(c) ? c : 1), big: big || l.big, of: l.of })
        }
        return out
      }
      case '+': {
        const all = n.a.map((x) => this.ev(x, deep, arg)), d = this.match(n.a, all, false, deep, arg), lost = all.find((v) => v.lost), why = all.find((v) => v.why)
        if (lost) return lost
        if (why) return why
        if (!d) return val({ any: true })
        const some = all.filter((v) => v.d && !v.any), firm = some.some((v) => !v.num && !soft(v, arg)), log: Val['log'] = new Map()
        all.forEach((v, i) => v.log.forEach((l, k) => { const was = log.get(k); log.set(k, { d: mulDim(was?.d ?? NONE, l.d, n.minus[i] ? -1 : 1), big: l.big, of: l.of }) }))
        for (const [k, l] of log) if (isNone(l.d)) log.delete(k)
        return val({ d, num: some.every((v) => v.num), nums: some.every((v) => v.num) ? some.flatMap((v) => v.nums) : [], pi: some.some((v) => v.pi), soft: !firm && !some.every((v) => v.num), syms: new Set(some.flatMap((v) => [...v.syms])), log, more: some.some((v) => !v.log.size) })
      }
    }
  }
}

interface Verdict { status: Status; text: string; names: Map<string, string>; missing: Map<string, string>; at: number; dims: Dim[]; d?: [Dim, Dim]; numbers: number[] }
const RANK: Record<Status, number> = { ok: 0, needs: 1, unsure: 2, bad: 3, skip: 4 }
const listed = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`)
function decide(p: Piece, parts: Node[], look: (name: string) => Unit | undefined): Verdict {
  const j = new Judge(p.src, look), vals = parts.map((n) => j.ev(n))
  const end = (status: Status, text: string, i?: Issue): Verdict => ({ status, text, names: j.names, missing: j.missing, at: i?.at ?? p.toks[0].at, dims: j.seen, d: i?.d, numbers: j.literals })
  const d = j.match(parts, vals, true, 0, false)
  if (j.missing.size) return end('needs', `${j.missing.size > 1 ? 'These need units first' : 'This needs a unit first'}: ${listed([...j.missing.values()].map((t) => `$${t}$`))}.`)
  // Logs of things with units are fine as long as they pair off, as in ln V - ln V_0.
  const real = vals.map((v, i) => ({ v, i })).filter((x) => x.v.d && !x.v.any && !x.v.num)
  for (const { v, i } of real.slice(real.length > 1 ? 1 : 0)) {
    const first = real[0].v, left = new Map(v.log)
    if (v !== first) first.log.forEach((l, k) => left.set(k, { d: mulDim(left.get(k)?.d ?? NONE, l.d, -1), big: l.big, of: left.get(k)?.of ?? l.of }))
    const l = [...left.values()].find((x) => !isNone(x.d))
    if (l) j.issues.push({ sure: l.big && !v.more && !first.more && v.log.size + first.log.size === 1, text: `It takes the log of something that ${l.of}. ${l.big ? 'A log needs a plain number, such as a ratio of two values.' : 'That’s normal for pH or for a graph, but it can’t be checked.'}`, at: parts[i].at })
  }
  const sure = j.issues.find((i) => i.sure) // the innermost comes first
  if (sure) {
    const bend = parts.filter((n) => curve(n, p.src)), put = j.literals.some((x) => x > 12 || !Number.isInteger(x * 4))
    if (bend.length && parts.every((n) => bend.includes(n) || n.t === 'v' || numeric(n) || n.t === 'any' || /^\s*\\[dt]?frac\s*\{?\s*(d|\\partial|\\mathrm)/.test(p.src.slice(n.at, n.end)))) return end('unsure', HIDDEN, sure)
    if (sure.arg && put) return end('unsure', HIDDEN, sure)
    return end('bad', sure.text, sure)
  }
  const why = vals.find((v) => v.why)?.why, good = real.length + +vals.some((v) => v.any) > 1 || (real.length === 1 && isNone(real[0].v.d!) && vals.length > 1)
  if (why && real.length < 2) return end('unsure', why)
  const only = vals.some((v) => v.num) && d && !isNone(d), doubt = j.issues.filter((i) => !(only && real.length > 1 && /nothing to compare/.test(i.text)))[0]
  if (doubt) return end('unsure', doubt.text, doubt)
  if (!good || !d) return end('unsure', 'There’s only one side with units to look at.')
  return end('ok', `${vals.length > 2 ? 'Every part' : 'Both sides'} ${isNone(d) ? `${vals.length > 2 ? 'has' : 'have'} no units` : `${vals.length > 2 ? 'is' : 'are'} in ${real.length && parts[real[0].i].t === 'v' ? j.says(parts[real[0].i], d).slice(6) : nice(d)}`}.${only || why ? ' One step couldn’t be checked.' : ''}`)
}
/** Tries each way of reading the equation, and keeps the kindest answer. */
function judge(p: Piece, ctx: Ctx, look: (name: string) => Unit | undefined, one = false): Verdict {
  const none: Verdict = { status: 'skip', text: p.fail ?? PLAIN, names: new Map(), missing: new Map(), at: p.toks[0]?.at ?? 0, dims: [], numbers: [] }
  if (p.fail) return none
  let best: Verdict | undefined, found: Choice[] = []
  for (let k = 0; k < 1 << Math.min(found.length, 5); k++) {
    const on = new Set(found.filter((_c, i) => k & (1 << i)))
    try {
      const r = sides(p, on, ctx)
      for (const c of r.used) if (!found.includes(c)) found.push(c)
      const v = decide(p, r.parts, look)
      if (!best || RANK[v.status] < RANK[best.status] || (v.status === 'needs' && best.status === 'needs' && v.missing.size < best.missing.size)) best = v
      if (v.status === 'ok' || one) break
    } catch (e) { if (!(e instanceof Unread)) throw e; if (!k) { none.text = e.message; if (one) break } }
  }
  return best ?? none
}

// ---------- what the document says about units ----------
const named = (l: readonly (readonly [string, string])[]) => l.map(([w, u]): [RegExp, string] => [new RegExp(`\\b(?:${w})s?\\b`, 'i'), u])
/** What a quantity is usually measured in. The phrases are looked for first. */
const PHRASES = named([
  ['specific heat capacity', 'J kg^-1 K^-1'], ['specific latent heat', 'J kg^-1'], ['gravitational field strength|acceleration of free fall', 'm s^-2'], ['electric field strength|electric field', 'V m^-1'], ['magnetic flux density|magnetic field strength|magnetic field', 'T'], ['magnetic flux', 'Wb'], ['moment of inertia', 'kg m^2'], ['number of moles|amount of substance', 'mol'], ['coefficient of (?:static |kinetic |dynamic )?friction|number of (?:turns|particles|molecules|atoms|nuclei)', 'none'], ['angular momentum', 'kg m^2 s^-1'], ['angular (?:velocity|speed|frequency)', 'rad s^-1'], ['angular acceleration', 'rad s^-2'], ['(?:spring|force) constant', 'N m^-1'], ['time constant|half-life', 's'], ['activation energy', 'J mol^-1'], ['molar mass', 'g mol^-1'], ['young(?:’|\'|)s modulus', 'Pa'], ['potential difference|electromotive force|emf', 'V'], ['cross-sectional area|surface area|area', 'm^2'], ['volume flow rate|flow rate', 'm^3 s^-1'],
]), SINGLE = named([
  ['acceleration', 'm s^-2'], ['velocity|speed', 'm s^-1'], ['momentum|impulse', 'kg m s^-1'], ['displacement|distance|length|height|width|depth|thickness|radius|diameter|wavelength|amplitude|extension', 'm'], ['mass', 'kg'], ['time period|period|time|duration', 's'], ['frequency', 'Hz'], ['force|weight|tension|thrust|friction', 'N'], ['energy|work done|work|heat', 'J'], ['pressure|stress', 'Pa'], ['density', 'kg m^-3'], ['volume', 'm^3'], ['temperature', 'K'], ['charge', 'C'], ['current', 'A'], ['voltage', 'V'], ['resistance', 'ohm'], ['resistivity', 'ohm m'], ['capacitance', 'F'], ['inductance', 'H'], ['torque', 'N m'], ['concentration|molarity', 'mol dm^-3'], ['angle', 'rad'], ['strain|refractive index|efficiency', 'none'], ['power', 'W'],
])
const VAGUE = /\b(number|ratio|rate of|per|square|squared|cube|inverse|reciprocal|log|logarithm|percentage|fraction|coefficient|probability|index of|function|power of|unit)\b/i
function quantity(words: string): string | undefined {
  const long = PHRASES.find(([r]) => r.test(words))
  if (long || VAGUE.test(words)) return long?.[1]
  return SINGLE.map(([r, u]) => ({ at: words.search(r), u })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at)[0]?.u
}
/** Offered only when the words or the maths suggest the constant is what's meant. */
const COMMON: [name: string, unit: string, why: string, words?: RegExp, maths?: RegExp][] = [
  ['g', 'm s^-2', 'the acceleration due to gravity', /gravit|free.?fall|pendulum|projectile|\bweight/i, /m\s*g(?![A-Za-z])|\{g\}/], ['c', 'm s^-1', 'the speed of light', /speed of light|relativ|photon|electromagnetic/i, /m\s*c\s*\^|v\^\{?2\}?\s*(\/|\}\s*\{)\s*c\^|h\s*c(?![A-Za-z])/], ['h', 'J s', 'Planck’s constant', /planck|photon|photoelectric|broglie|quantum/i, /h\s*(f(?![A-Za-z])|\\nu)|h\s*c(?![A-Za-z])/], ['hbar', 'J s', 'the reduced Planck constant'], ['k_B', 'J K^-1', 'the Boltzmann constant'], ['N_A', 'mol^-1', 'the Avogadro constant'],
  ['R', 'J mol^-1 K^-1', 'the gas constant', /\bgas(es)?\b|arrhenius|gibbs|nernst|activation energy/i, /n\s*R\s*T|R\s*T(?![A-Za-z])/], ['G', 'N m^2 kg^-2', 'the gravitational constant', /gravitational constant|law of gravitation|\borbit|planet|satellite/i, /G\s*M(?![A-Za-z])/], ['e', 'C', 'the charge on an electron', /electron|proton|photoelectric|elementary charge/i], ['epsilon_0', 'F m^-1', 'the permittivity of free space'], ['mu_0', 'T m A^-1', 'the permeability of free space'], ['sigma', 'W m^-2 K^-4', 'the Stefan–Boltzmann constant', /stefan|black.?body|radiat|luminosity/i], ['F', 'C mol^-1', 'the Faraday constant', /faraday constant|nernst|electrolysis|electrochem/i], ['m_e', 'kg', 'the mass of an electron'],
]
const NOTUNIT = /^(a|as|at|us|am|ha|day|days|bar|are|an|u|t|pt|pm|hr|cal)$/
/** A unit written in ordinary text, or nothing if it's only a word. */
const strictly = kept((tex): string | undefined => {
  let s = tex.trim().replace(/^(?:measured\s+in|in|units?(?:\s+of)?:?|\/)\s+/i, '').replace(/^(?:\\pm|±|\+\/?-|[\d.\s$])+/, '')
  s = inWords(unitSrc(s)).replace(/(?<![A-Za-zµ])ms(?=\s*\^?\s*[-−⁻])/g, 'm s').replace(/\bNm(?![A-Za-z])/g, 'N m').replace(/\bJs(?![A-Za-z])/g, 'J s').replace(/[.,;:]$/, '').replace(/(?<=\S)\s*\bper\b\s*/g, ' / ').replace(UNDER, '/($1 $2)').trim()
  if (!s || NOTUNIT.test(s) || /[A-Za-z]{6}|[()]\s*[()]/.test(s)) return /^(no units?|dimensionless|unitless)$/i.test(s) ? 'none' : undefined
  try { const u = parseUnit(s); return u.parts.length || /^(%|deg|rad)$/.test(s) ? unitText(u) : undefined } catch { return }
})
/** The longest run of words that makes a unit: "m s^-1 and so on" gives m s⁻¹. */
function leading(text: string): string | undefined {
  const w = inWords(unitSrc(text.slice(0, 120))).split(/\s+/).slice(0, 9)
  for (let n = w.length; n; n--) { const u = strictly(w.slice(0, n).join(' ').replace(/[.,;:)]+$/, '')); if (u) return u }
}
interface Told { name: string; unit: string; why: string; from: 'text' | 'word' | 'number' | 'maybe'; file: string; line: number }
const UNITISH = /^\s*(?:\^|\\(?:mathrm|textrm|text|rm|si|unit|cdot|Omega|mu(?=\s*\\(?:math|text)rm)|circ|pm|%|times|degree)(?![A-Za-z])|\\[,;]|\/|\{\}|[-\d.])/
function told(file: string, src: string, mac: Macro[], ctx: Ctx): { said: Told[]; values: { v: number; d: Dim }[] } {
  const s = uncomment(src), said: Told[] = [], values: { v: number; d: Dim }[] = [], parts: { m: boolean; s: string; at: number }[] = []
  let at = 0
  const re = /\\\\|\\\$|\$((?:[^$\\]|\\[\s\S])+?)\$|\\\(([\s\S]+?)\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\\begin\{(equation|align|gather|multline|verbatim|lstlisting)(\*?)\}[\s\S]*?\\end\{\3\4\}/g
  for (let m; (m = re.exec(s)); ) {
    if (m[0] === '\\\\' || m[0] === '\\$') continue
    const x = m[1] ?? m[2]
    parts.push({ m: false, s: s.slice(at, m.index), at }); parts.push(x === undefined ? { m: false, s: '\n\n', at: m.index } : { m: true, s: x, at: m.index }); at = m.index + m[0].length
  }
  parts.push({ m: false, s: s.slice(at), at })
  for (const m of s.matchAll(/(?<![\w.^{-])(\d+(?:\.\d+)?)(?:\s|~|\\[,; ]|\$)*([A-Za-zµ\\][^.,;)&\n]{0,40})|\\(?:SI|qty)\s*\{([\d.]+)\}\s*(\{[^{}]*\})/g)) { const u = m[3] ? strictly(m[4]) : leading(m[2]); if (u) try { values.push({ v: Number(m[1] ?? m[3]), d: parseUnit(u).dim }) } catch { /* not a unit after all */ } }
  const line = (i: number) => s.slice(0, i).split('\n').length
  const lone = (tex: string): [string, number] | undefined => { try { const x = expand(tex, mac), p = new Parser(tokens(x), x, new Set(), ctx), n = p.sum(); if (p.i < p.t.length) return; return n.t === 'v' ? [n.name, 1] : n.t === '^' && n.a.t === 'v' && n.b.t === 'n' ? [n.a.name, n.b.v] : undefined } catch { return } }
  parts.forEach((p, i) => {
    if (!p.m || UNITISH.test(p.s)) return
    const inside = /^([\s\S]+?)(?:\\[,;: ]|\s|~)*(?:\/|\(|\[)(?:\\[,;: ]|\s|~)*((?:\\(?:mathrm|text|textrm|si|unit|,|cdot|mu|Omega|degree)|[\s^{}\d/-])[\s\S]*)$/.exec(p.s), whole = lone(p.s), sym = whole ?? (inside && lone(inside[1]))
    if (!sym) return
    const [name, k] = sym, here = { name, file, line: line(p.at) }
    const add = (unit: string, from: Told['from']) => {
      if (k !== 1) { try { const u = parseUnit(unit); if (u.parts.some((x) => x.power % k)) return; unit = unitText({ ...u, parts: u.parts.map((x) => ({ ...x, power: x.power / k })) }) } catch { return } }
      said.push({ ...here, unit, from, why: from === 'text' ? `The document gives this unit on line ${here.line}.` : `It’s described this way on line ${here.line}.` })
    }
    if (!whole) { const u = strictly(inside![2].replace(/[)\]]\s*$/, '')); if (u) add(u, 'text'); return }
    let w = ''
    for (let j = i + 1; j < parts.length && w.length < 220 && !(parts[j].m && !UNITISH.test(parts[j].s)); j++) w += parts[j].m ? ` ${parts[j].s} ` : parts[j].s
    let d = 0, cut = w.length
    for (let j = 0; j < w.length; j++) { if (w[j] === '\\') { j++; if (w[j] === '\\') { cut = j - 1; break } continue } if (w[j] === '{') d++; else if (w[j] === '}' && --d < 0) { cut = j; break } else if (w[j] === '&' || w[j] === ';' || (w[j] === '.' && /^\.(\s|$)/.test(w.slice(j))) || /^\n\s*\n/.test(w.slice(j, j + 9))) { cut = j; break } }
    w = w.slice(0, cut).replace(/\\(?:item|caption|label|end|begin|section|text(?:bf|it))\b[\s\S]*$/, '')
    const slash = /^\s*(?:\\,|~)?\s*\/\s*(.{1,60})/.exec(w), paren = /^([^()[\]]{0,90}?)(?:^|[\s~])[([]((?:[^()[\]]|\([^()]*\))*)[)\]]/.exec(w)
    let u = slash && leading(slash[1].split(/(?<!\\)[,)]/)[0])
    if (!u && paren) u = paren[2].split(/(?<!\\)[,;]/).map(strictly).find(Boolean)
    if (!u) for (const m of w.matchAll(/\b(?:in|units?\s+(?:of|is|are))\s+([^()]{1,60})/g)) if ((u = leading(m[1].split(/(?<!\\),/)[0]))) break
    if (!u && /\bin\s+days\b/.test(w)) u = 'day'
    // “R = 10 kΩ and the voltage V” says nothing about voltage for R.
    const given = /^\s*(?:=|is|was|of)\s*[-−]?\d[\d.]*(?![\d.]*\s*(?:\\times|[x×]\s*10))\s*(?:\\[,; ]|~|\s)*([^.,;]{0,60})/.exec(w)
    if (!u && given) u = leading(given[1].replace(/(?<![A-Za-z])([kMmGµ])\s+(?=\\Omega)/, '$1'))
    if (u) add(u, 'text')
    else if (k === 1 && !given) {
      const about = /^\s*,?\s*(?:(?:is|are|=|denotes|represents|being|stands\s+for|means|as|for)\s+(?:the|a|an|its|their|our)?|the|its)\s*([^().,$]{3,80})/.exec(w)?.[1], before = parts[i - 1]?.s.slice(-60).replace(/\\[A-Za-z]+|[{}~]/g, ' ').match(/([A-Za-z][A-Za-z\s-]*?)\s*,?\s*$/)?.[1].split(/\s+/).slice(-4).join(' ')
      const x = about ? quantity(about) : before ? [...PHRASES, ...(VAGUE.test(before) ? [] : SINGLE)].find(([r]) => { const m = r.exec(before); return m && m.index + m[0].length === before.length })?.[1] : undefined
      if (x) add(x === 'none' ? x : unitText(parseUnit(x)), 'word')
    }
  })
  return { said, values }
}

// ---------- the whole document ----------
const MATHS = new Set(['a', 'b', 'c', 'd', 'x', 'y', 'z', 'f', 'g'])
const WRITTEN = /\\(?:SI|qty|si|unit)(?![A-Za-z])|\d\s*\}*\s*(?:(?:\\right\s*)?\))?(?:\s|~|\\[,;: ])*\\(?:mathrm|text|textrm)\s*\{(?!\s*d\s*\})/
/** y = mx + c and its friends are about any quantities, so a letter's unit from elsewhere means nothing there. */
const general = (names: string[], tex: string) => /\\lim(?![A-Za-z])/.test(tex) || (names.length < 2 && MATHS.has(names[0]) && !WRITTEN.test(tex)) || (names.includes('f') && names.includes('g') && names.every((n) => MATHS.has(n))) || (names.every((n) => MATHS.has(n)) && names.filter((n) => /^[abcd]$/.test(n)).length > 1) || /^(c|b)?,?m,x,(c,)?y$|^b,m,x,y$|^c,m,x,y$|^b,f,m,x$|^c,f,m,x$/.test([...names].sort().join())
/** What else a letter is often used for. Anything after a | counts only when it’s the one letter that differs. One report can have V = IR and pV = nRT in it, and both are right. */
const ELSE: Record<string, string> = { V: 'V;m^3', R: 'ohm;J mol^-1 K^-1;m|none', T: 's;K;N;T', E: 'J;V m^-1;Pa;V', m: 'kg;none', c: 'm s^-1;J kg^-1 K^-1;mol m^-3', e: 'C;none', k: 'N m^-1;J K^-1;N m^2 C^-2;s^-1;W m^-1 K^-1;m^-1;none|m^3 mol^-1 s^-1;m^6 mol^-2 s^-1;kg m^-1;kg s^-1', lambda: 'm;s^-1', n: 'none;mol;m^-3', N: 'none;N', p: 'Pa;kg m s^-1', P: 'W;Pa', F: 'N;C mol^-1;W m^-2', C: 'F;J K^-1;mol m^-3', h: 'm;J s', I: 'A;W m^-2;kg m^2;m^4', q: 'C;J', Q: 'J;C;m^3 s^-1', r: 'm;ohm;s^-1;none', rho: 'kg m^-3;ohm m|C m^-3', sigma: 'Pa;C m^-2;W m^-2 K^-4;S m^-1', mu: 'none;kg m^-1;Pa s;m^-1;T m A^-1|s^-1;m', epsilon: 'V;none;m^2 mol^-1', L: 'm;H;W;J s;J kg^-1', A: 'm^2;m;Bq;s^-1;none', W: 'J;N|none', G: 'N m^2 kg^-2;J mol^-1;Pa|J', H: 'J mol^-1;J;m', f: 'Hz;m;N', s: 'm;s', M: 'kg;none;kg mol^-1;N m', theta: 'none;K', phi: 'none;J;V', tau: 'N m;s;Pa', alpha: 'rad s^-2;K^-1;none', gamma: 'none;s^-1;N m^-1', t: 's|none', v: 'm s^-1|mol m^-3 s^-1', a: 'm s^-2|m', D: 'm|none;m^2 s^-1', B: 'T|none', S: 'J K^-1|J mol^-1 K^-1;m;none', eta: 'none|Pa s' }
/** y = mx + c with the real letters put in, such as T² = mL + c: m and c are a gradient and an intercept, whatever else they mean. So is m = (y₂ - y₁)/(x₂ - x₁), and Eₐ = -mR. The formulas for a standard deviation, a correlation, χ² or a t-test are about any quantity too. */
const LINE_OF = /^\s*m\s*=\s*\\[dt]?frac\{[^=]*-[^=]*\}\s*\{[^=]*-[^=]*\}\s*(?:$|=|\\approx)|\\sum[^=]*\\(?:bar|overline)|^\s*\\chi\s*\^|^\s*t\s*=\s*\\[dt]?frac\s*\{\s*\|?\\(?:bar|overline)|\\(?:bar|overline)[^=]*\\sum|=\s*-\s*m\s*R\s*(?:$|=|\\approx)|=\s*m\s*(?:\\[A-Za-z]+|[A-Za-z])(?:_\w|_\{[^{}]*\}|\^\w|\^\{[^{}]*\})*\s*[+-]\s*[bc]\s*$/
const INDEX = /^(.+)_(\d+|[ijnfxyz]|[ijn][+-]\d+|max|min|initial|final|av|avg|mean|total|tot|net)$/
export function checkUnits({ files, order, root, units = readUnits(files[root] ?? '') }: UnitInput): UnitReport {
  const dims = new Map<string, Unit>(), wrong = new Map<string, string>(), list = [...new Set([root, ...order])].filter((f) => files[f] !== undefined && /\.tex$/.test(f))
  for (const [k, v] of Object.entries(units)) if (v.trim()) try { dims.set(k, readUnit(v)) } catch (e) { wrong.set(k, (e as Error).message) }
  const look = (n: string) => dims.get(n), mac = Object.values(files).flatMap(readMacros), ctx: Ctx = { calls: new Set(), units: new Set(Object.keys(units)) }
  const all = list.flatMap((f) => find(files[f], mac).flatMap((r) => pieces(f, r)))
  for (const p of all) { const m = /^\s*\\?([A-Za-z]+)\s*(?:_\w|_\{[^{}]*\})?\s*(?:\\left)?\(\s*\\?[A-Za-z]+(?:_\w)?(?:\s*,\s*\\?[A-Za-z]+(?:_\w)?)*\s*(?:\\right)?\)\s*(?:=|\\approx|\\equiv)/.exec(p.tex); if (m) ctx.calls.add(m[1]) }

  const notes = list.map((f) => told(f, files[f], mac, ctx)), said = notes.flatMap((n) => n.said), values = notes.flatMap((n) => n.values)
  const equations: Equation[] = [], symbols = new Map<string, { tex: string; uses: number }>(), needs: { p: Piece; v: Verdict }[] = [], twice = new Set<string>()
  const given = (name: string, d: Dim) => said.some((x) => x.name === name && /text|number/.test(x.from) && !sameDim(readUnit(x.unit).dim, d))
  const kept: { p: Piece; v: Verdict }[] = []
  for (const p of all) {
    let parts: Node[] | undefined
    try { parts = p.fail ? undefined : sides(p, new Set(), ctx).parts } catch { /* reported by judge */ }
    const lone = parts?.filter((n) => !numeric(n) && n.t !== 'any'), sym = lone?.length === 1 && (lone[0].t === 'v' ? lone[0] : lone[0].t === '^' && lone[0].a.t === 'v' ? lone[0].a : undefined)
    if (sym && parts!.length > 1) { // R^2 = 0.99 and n = 5 have nothing to check
      const k = parts!.find((n) => numeric(n)), u = look(sym.name)
      if (k && u && lone![0].t === 'v') values.push({ v: value(k), d: u.dim })
      if (!p.shown) continue
    }
    // L = 0.50 m says what L is measured in.
    if (parts && parts.length > 1) for (const on of [new Set<Choice>(), new Set<Choice>(['ital'])]) {
      try {
        const q = on.size ? sides(p, on, ctx).parts : parts, a = q.find((n) => n.t === 'v'), b = q.findLast((n) => n.t === '*' && n.a.some((x) => x.n.t === 'u') && n.a.every((x) => x.n.t === 'u' || numeric(x.n)))
        if (a?.t === 'v' && b?.t === '*' && q[0] === a) { const u = b.a.filter((x) => x.n.t === 'u') as { n: Node & { t: 'u' }; p: number }[], line = p.lineOf(b.at); if (u.length === 1 && !said.some((x) => x.name === a.name && /number|maybe/.test(x.from))) { const text = strictly(p.src.slice(u[0].n.at, u[0].n.end).replace(/^[\d.\s]*(?:\\times\s*10\^\{[^}]*\})?/, '')) ?? nice(u[0].n.dim); said.push({ name: a.name, unit: text, from: on.size ? 'maybe' : 'number', why: `A value with this unit is on line ${line}.`, file: p.file, line }); break } }
      } catch { /* not readable this way */ }
    }
    kept.push({ p, v: { } as Verdict })
  }
  for (const x of said) if (/text|number/.test(x.from) && given(x.name, readUnit(x.unit).dim)) twice.add(x.name)
  const line = /\b(?:gradient|slope)\b/i.test(list.map((f) => uncomment(files[f])).join('\n')) // g = 4π²/m, where m isn’t the mass but the gradient
  const shown = new Set<string>(), good = new Set<string>()
  for (const k of kept) { k.v = judge(k.p, ctx, look); if (k.v.status === 'ok') for (const n of k.v.names.keys()) good.add(n) }
  for (const k of kept) {
    const { p, v } = k, names = [...v.names.keys()]
    if (v.status === 'bad') {
      const two = names.find((n) => twice.has(n)), ratio = v.d && mulDim(v.d[0], v.d[1], -1)
      if (two) { v.status = 'unsure'; v.text = `$${v.names.get(two)}$ seems to mean two different things in this document, so Photon can’t tell. A subscript on one of them would help.` }
      else if (general(names, p.tex) || LINE_OF.test(p.tex) || (line && names.length === 2 && names.includes('m'))) { v.status = 'unsure'; v.text = 'This is a general formula, so its letters can stand for anything.' }
      else if (names.some((n) => n[0] === '[') && v.d?.some(isNone) && ratio && ratio.every((x, i) => (i === 0 ? Math.abs(x + 3 * ratio[5]) < 1e-9 : i === 5 || Math.abs(x) < 1e-9))) { v.status = 'unsure'; v.text = 'Equilibrium constants and pH are often given without units, so Photon doesn’t compare them.' }
      else if (ratio && v.numbers.some((n) => values.some((x) => x.v === n && !isNone(x.d) && (sameDim(x.d, ratio) || sameDim(x.d, powDim(ratio, -1)))))) { v.status = 'unsure'; v.text = 'One of the numbers looks like a value that had units, so Photon can’t tell.' }
      else {
        // Letters that work elsewhere with the unit given, and would work here too with another thing they often stand for.
        const both = names.filter((n) => good.has(n) && Object.hasOwn(ELSE, n)).flatMap((n) => (n === 't' && !/^\s*t\s*=/.test(p.tex) ? 's' : ELSE[n]).split('|').flatMap((l, i) => l.split(';').filter(Boolean).map((u) => [n, readUnit(u), !i] as const)).filter(([, u]) => !sameDim(u.dim, look(n)!.dim))), metre = readUnit('m')
        const reads = (x: Verdict) => x.status === 'ok' || (x.status === 'unsure' && /^The power is a letter|^It takes the log|inside the log/.test(x.text)), fits = (...swap: (typeof both)[number][]) => reads(judge(p, ctx, (n) => swap.find((x) => x[0] === n)?.[1] ?? look(n)))
        let who = both.find((x) => fits(x))?.slice(0, 1) as string[] | undefined
        if (!who && [...names].sort().join() === 'f,u,v' && reads(judge(p, ctx, () => metre))) who = names.filter((n) => !sameDim(look(n)!.dim, metre.dim)).slice(0, 2) // a lens, next to v = u + at
        if (!who) for (const [i, x] of both.entries()) { const y = x[2] && both.slice(i + 1).find((y) => y[2] && y[0] !== x[0] && fits(x, y)); if (y) { who = [x[0], y[0]]; break } }
        if (who) { const say = who.map((n) => `$${v.names.get(n)}$`).join(' and '); v.status = 'unsure'; v.text = `${say} may ${who.length > 1 ? 'mean other things' : 'mean something else'} here than elsewhere in the document. If so, add a subscript, so that each meaning can have its own unit.` }
      }
    }
    if (v.status === 'needs') needs.push(k)
    for (const [n, tex] of v.names) { const s = symbols.get(n); if (s) s.uses++; else symbols.set(n, { tex, uses: 1 }) }
    const key = `${p.tex.replace(/\s/g, '')} ${v.status}`
    if (!p.shown && shown.has(key)) continue
    shown.add(key)
    equations.push({ file: p.file, line: v.status === 'bad' || v.status === 'unsure' ? p.lineOf(v.at) : p.line, tex: p.tex, status: v.status, text: v.text, missing: [...v.missing.keys()] })
  }

  const everything = Object.values(files).map(uncomment).join('\n'), guesses = new Map<string, Guess[]>()
  const offer = (name: string, g: Guess) => { let d: Dim; try { d = readUnit(g.unit).dim } catch { return } const l = guesses.get(name) ?? []; if (!l.some((x) => sameDim(readUnit(x.unit).dim, d))) guesses.set(name, [...l, g]) }
  for (const from of ['text', 'number', 'word', 'maybe'] as const) for (const x of said) if (x.from === from) offer(x.name, { unit: x.unit, why: `${x.why.slice(0, -1)}${list.length > 1 ? ` of ${x.file.replace(/^.*\//, '')}` : ''}.`, sure: !twice.has(x.name) && from !== 'maybe' })
  for (const [n, u, why, words, maths] of COMMON) if (symbols.has(n) && (!words || words.test(everything) || maths?.test(everything)) && !said.some((x) => x.name === n)) offer(n, { unit: unitText(parseUnit(u)), why: `If it’s ${why}.`, sure: false })
  for (const n of symbols.keys()) {
    const m = INDEX.exec(n.replace(/'+$/, '')), head = n.replace(/'+$/, '').replace(/_.*$/, '')
    if (guesses.has(n) || head === n || (head === 'V' && symbols.has('K_m'))) continue // the V_max of an enzyme is a rate, and not a volume
    const near = [...(symbols.has(head) ? [head] : []), ...[...symbols.keys()].filter((x) => x !== n && x !== head && x.replace(/_.*$/, '') === head && INDEX.test(x))].find((x) => units[x]?.trim() && !wrong.has(x) || guesses.get(x)?.[0].sure)
    if (near) offer(n, { unit: units[near]?.trim() && !wrong.has(near) ? units[near].trim() : guesses.get(near)![0].unit, why: `The same as $${symbols.get(near)!.tex}$.`, sure: !!m || n.endsWith("'") })
  }
  // With one unit missing, the equation itself can say what it has to be.
  for (const { p, v } of needs) {
    const [name] = v.missing.keys()
    if (v.missing.size !== 1 || guesses.has(name) || general([...v.names.keys()], p.tex)) continue
    const as = (d: Dim) => { const u: Unit = { dim: d, factor: 1, parts: [] }; return judge(p, ctx, (n) => (n === name ? u : look(n)), true) }
    const a = as(NONE), b = as([1, 0, 0, 0, 0, 0, 0]), tries: Dim[] = [...v.dims]
    if (a.d && b.d) { const r = mulDim(a.d[0], a.d[1], -1), s = mulDim(b.d[0], b.d[1], -1), k = s[0] - r[0]; if (k) tries.unshift(powDim(r, -1 / k)) }
    const fits = [NONE, ...tries].filter((d, i, l) => l.findIndex((x) => sameDim(x, d)) === i && d.every((x) => Math.abs(x - Math.round(x)) < 1e-9)).filter((d) => as(d.map((x) => Math.round(x)) as Dim).status === 'ok')
    if (fits.length === 1) offer(name, { unit: isNone(fits[0]) ? 'none' : nice(fits[0]), why: `What line ${p.line} needs for its units to match.`, sure: false })
  }
  return { equations, symbols: [...symbols].map(([name, s]) => ({ name, tex: s.tex, unit: units[name] ?? '', error: wrong.get(name), guesses: guesses.get(name) ?? [], uses: s.uses })) }
}
