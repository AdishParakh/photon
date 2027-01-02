// Measured quantities put through a formula: the answer, its uncertainty, its unit, and the working in LaTeX.
import { diff, evaluate, N, nameTex, parse, toTex, variables, type Expr } from './expr.ts'
import { dimText, isNone, mulDim, NONE, parseUnit, powDim, sameDim, unitTex, unitText, type Dim, type Unit } from './units.ts'

/** An error of 0 means exact. `text` is the value as typed, which keeps its trailing zeros in the working. */
export interface Quantity { value: number; error: number; unit: string; text?: string }
/** `add` is the worst case taught at school. `quadrature` is the square root of the sum of squares. */
export type Method = 'add' | 'quadrature'
/** How two quantities vary together, in the units they're given in. Used in quadrature, for a gradient and intercept from one fit. */
export interface Covariance { a: string; b: string; value: number }
export interface Options { unit?: string; cov?: Covariance[]; name?: string }
/** `slope` is how fast the answer changes with this quantity, `change` what its uncertainty does to the answer, and `part` its share of the total. */
export interface Step { name: string; slope: number; change: number; part: number }
export type Rule = 'exact' | 'product' | 'sum' | 'slopes'
/** `checked` is false when the units in the formula don’t fit together, so the numbers were used as typed. */
export interface Result { value: number; error: number; unit: string; checked: boolean; rule: Rule; steps: Step[]; warnings: string[]; choices: string[] }
/** Its message is written for the person typing. */
export class UncertainError extends Error {}

// ---------- rounding ----------
const SUP: Record<string, string> = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' }
const clean = (x: number) => +x.toPrecision(13)
/** Times a power of ten, without the stray digits multiplying would add. */
const shift = (x: number, k: number) => { const [m, e = '0'] = String(x).split('e'); return Number(`${m}e${+e + k}`) }
const size = (x: number) => +Math.abs(x).toExponential(11).split('e')[1]
const at = (x: number, place: number) => shift(Math.sign(x) * Math.round(shift(Math.abs(clean(x)), -place)), place) + 0
const fixed = (x: number, place: number, power: number) => (shift(at(x, place), -power) + 0).toFixed(Math.min(100, Math.max(0, power - place)))
const wide = (top: number) => (top < -3 || top > 4 ? top : 0)
const ten = (power: number, tex: boolean) => (!power ? '' : tex ? ` \\times 10^{${power}}` : ` × 10${[...String(power)].map((c) => SUP[c]).join('')}`)
export interface Rounded { value: string; error: string; power: number }
/** The uncertainty to one or two significant figures, and the value to the same decimal place. Without an uncertainty the value gets three figures. */
export function rounded(value: number, error: number, sf = 1): Rounded {
  if (!(error > 0)) {
    if (Number.isInteger(clean(value)) && Math.abs(value) < 1e5) return { value: String(clean(value)), error: '', power: 0 }
    const place = size(at(value, size(value) - 2)) - 2, power = wide(place + 2)
    return { value: fixed(value, place, power), error: '', power }
  }
  let place = size(error) - sf + 1
  if (Math.round(shift(clean(error), -place)) >= 10 ** sf) place++
  const power = wide(size(Math.max(Math.abs(at(value, place)), at(error, place))))
  return { value: fixed(value, place, power), error: fixed(error, place, power), power }
}
/** Degrees and percentages sit right against their number. Everything else has a small gap. */
const tight = (u: Unit) => u.parts.length === 1 && u.parts[0].power === 1 && /^(°|deg|%)$/.test(u.parts[0].name)
const withUnit = (s: string, u: Unit, tex: boolean) => (!u.parts.length ? s : s + (tight(u) ? '' : tex ? '\\,' : ' ') + (tex ? unitTex(u) : pretty(u)))
/** (9.8 ± 0.2) m s⁻², as text or as LaTeX for maths mode. */
export function amount(value: number, error: number, unit = '', o: { sf?: number; tex?: boolean } = {}): string {
  const tex = !!o.tex
  if (!Number.isFinite(value)) return tex ? '\\text{?}' : '?'
  const r = rounded(value, error, o.sf), u = parseUnit(unit), n = r.error ? `${r.value} ${tex ? '\\pm' : '±'} ${r.error}` : r.value
  return withUnit((r.error && (r.power || u.parts.length) ? `(${n})` : n).replace(/-/g, tex ? '-' : '−') + ten(r.power, tex), u, tex)
}
/** Only the value, or only the uncertainty, rounded the way the two are together. */
export function alone(part: 'value' | 'error', value: number, error: number, unit = '', o: { sf?: number; tex?: boolean } = {}): string {
  const r = rounded(value, error, o.sf), tex = !!o.tex
  return withUnit(r[part].replace(/-/g, tex ? '-' : '−') + ten(r.power, tex), parseUnit(unit), tex)
}

// ---------- names and formulas ----------
const LETTERS = 'alpha α beta β gamma γ delta δ epsilon ε zeta ζ eta η theta θ kappa κ lambda λ mu μ nu ν xi ξ pi π rho ρ sigma σ tau τ phi φ chi χ psi ψ omega ω Gamma Γ Delta Δ Theta Θ Lambda Λ Sigma Σ Phi Φ Psi Ψ Omega Ω'.split(' ')
const WORD: Record<string, string> = Object.fromEntries(LETTERS.flatMap((c, i) => (i % 2 ? [[c, LETTERS[i - 1]]] : []))), LETTER: Record<string, string> = Object.fromEntries(LETTERS.flatMap((c, i) => (i % 2 ? [] : [[c, LETTERS[i + 1]]])))
/** A name the way it was probably typed: θ rather than theta, ΔT rather than DeltaT. */
export const plainName = (n: string): string => { const d = /^Delta_?(?=[A-Za-z])/.exec(n); if (d) return `Δ${plainName(n.slice(d[0].length))}`; const [, head, rest] = /^([A-Za-z]+)(.*)$/.exec(n) ?? ['', '', n]; return (Object.hasOwn(LETTER, head) ? LETTER[head] : head) + rest }
/** A change such as DeltaT is one quantity, written ΔT. */
export const symbol = (n: string): string => { const d = /^Delta_?(?=[A-Za-z])/.exec(n); return d ? `\\Delta ${nameTex(n.slice(d[0].length))}` : nameTex(n) }
const isChange = (n = '') => /^(([Dd]elta)_?[A-Za-z]|d_?(T|t|theta)(_\w+)?$)/.test(n)
/** Letters run together that were probably meant to be multiplied, such as mgh. */
export const runOn = (n: string) => { const b = /^[A-Za-z]{2,5}$/.test(n) && !/^Delta/.test(n) && !Object.hasOwn(LETTER, n) ? n.match(new RegExp(`${LETTERS.filter((_, i) => i % 2 === 0).sort((x, y) => y.length - x.length).join('|')}|[A-Za-z]`, 'g')) : null; return b && b.length > 1 ? b : undefined }
const tidyText = (s: string) => s.replace(/\u2206/g, 'Δ').replace(/½/g, '(1/2)').replace(/¼/g, '(1/4)').replace(/¾/g, '(3/4)').replace(/⅓/g, '(1/3)')
  .replace(/(?:Δ|\bDelta)\s*(?:([α-ωΑ-Ω])|(?=[A-Za-z]))/gu, (_m, g?: string) => ` Delta${g ? WORD[g] ?? g : ''}`).replace(/([α-ωΑ-Ωµ])(?=[A-Za-z])/gu, '$1 ')
export interface Formula { name: string; e: Expr; names: string[] }
/** “g = 4pi^2 L/T^2”, where the name before the = is optional. */
export function readFormula(src: string): Formula {
  const p = tidyText(src).split('=')
  if (p.length > 2) throw new UncertainError('Use only one = sign.')
  let name = ''
  if (p.length === 2) {
    let l: Expr | undefined
    try { l = parse(p[0]) } catch { /* said below */ }
    if (l?.t !== 'v' && !(l?.t === 'c' && l.name === 'e')) throw new UncertainError('Put one name on its own before the =, such as g = 4pi^2 L/T^2.')
    name = l.name
  }
  const e = parse(p.at(-1)!), names = variables(e)
  if (name && names.includes(name)) throw new UncertainError(`${plainName(name)} is on both sides of the =. Give the answer a name of its own.`)
  return { name, e, names }
}
/** -k t is read as (-k) times t. On the page the minus belongs in front of the whole thing. */
const lead = (e: Expr): Expr => {
  const x = { ...e } as Expr
  if ('a' in x) x.a = lead(x.a)
  if ('b' in x) x.b = lead(x.b)
  return (x.t === '*' || x.t === '/') && x.a.t === 'neg' ? { t: 'neg', a: { ...x, a: x.a.a } } : x
}
export const formulaTex = (e: Expr, put?: (n: string) => string) => {
  let s = toTex(lead(e), put).replace(/\\left\(([\d.]+)\\right\)\^/g, '$1^')
  if (!put) for (const n of variables(e)) if (symbol(n) !== nameTex(n)) s = s.replaceAll(nameTex(n), () => symbol(n))
  return s
}

// ---------- units ----------
type Parts = Map<string, number>
const frac = (p: number) => { for (let b = 1; b < 13; b++) if (Math.abs(p * b - Math.round(p * b)) < 1e-9) return [Math.round(p * b), b]; return [p, 1] }
const spell = (p: Parts) => [...p].filter(([, k]) => Math.abs(k) > 1e-9).map(([n, k]) => { const [a, b] = frac(k); return n + (k === 1 ? '' : `^${a}${b > 1 ? `/${b}` : ''}`) }).join(' ')
const partsOf = (u: Unit): Parts => new Map(u.parts.map((p) => [p.name, p.power]))
const join = (a: Parts, b: Parts, k = 1): Parts => { const out = new Map(a); for (const [n, p] of b) { const v = (out.get(n) ?? 0) + k * p; Math.abs(v) < 1e-9 ? out.delete(n) : out.set(n, v) } return out }
const scale = (a: Parts, k: number): Parts => new Map([...a].map(([n, p]) => [n, p * k]))
/** As text that can be read back in. Only whole powers can be written as small raised digits. */
const pretty = (u: Unit) => (u.parts.every((p) => Number.isInteger(p.power)) ? unitText(u) : spell(partsOf(u)))
const BASE = ['kg', 'mol', 'm', 's', 'A', 'K', 'cd'].map((n) => ({ n, d: parseUnit(n).dim })), NAMED = /^(N|J|W|Pa|V|C|Ω|T|F|H|Wb)$/
/** A dimension as a unit: N when it has a name, otherwise in base units. */
function plainUnit(x: Dim): string {
  if (isNone(x) || NAMED.test(dimText(x))) return isNone(x) ? '' : dimText(x)
  const all = BASE.map(({ n, d }) => [n, x[d.indexOf(1)]] as [string, number])
  return pretty(parseUnit(spell(new Map([...all.filter(([, k]) => k > 0), ...all.filter(([, k]) => k < 0)]))))
}
const ANGLE = /^(°|deg|rad|arcmin|arcsec)$/, TRIG = /^(sin|cos|tan)$/, INVERSE = /^a(sin|cos|tan)$/
const loose = (u: Unit) => u.parts.length === 1 && u.parts[0].power === 1 && ANGLE.test(u.parts[0].name) && u.factor !== 1
/** The same kind of unit with no prefixes: m for cm, kg for g, rad for °. */
function basic(u: Unit): string {
  let out: Parts = new Map()
  for (const p of u.parts) {
    const one = parseUnit(p.name)
    out = join(out, p.name === 'degC' ? new Map([['K', 1]]) : isNone(one.dim) ? new Map(ANGLE.test(p.name) ? [['rad', 1]] : []) : one.factor === 1 ? new Map([[p.name, 1]]) : partsOf(parseUnit(plainUnit(one.dim))), p.power)
  }
  return pretty(parseUnit(spell(out)))
}
const short = (e: Expr): string => (e.t === 'v' ? plainName(e.name) : e.t === 'n' ? e.s ?? String(e.v) : '')
/** The dimensions of a formula, or a plain explanation of why its units don’t fit together. */
function dimOf(e: Expr, u: Record<string, Unit>, val: Record<string, number>, sure: Set<string>): Dim {
  const go = (x: Expr) => dimOf(x, u, val, sure), unit = (x: Expr, d: Dim) => (isNone(d) ? 'has no unit' : `is in ${x.t === 'v' ? pretty(u[x.name]) : plainUnit(d)}`)
  switch (e.t) {
    case 'n': case 'c': return NONE
    case 'v': return u[e.name].dim
    case 'neg': return go(e.a)
    case '+': case '-': {
      const a = go(e.a), b = go(e.b)
      if (sameDim(a, b)) return a
      const n = e.a.t === 'n' ? e.a : e.b.t === 'n' ? e.b : undefined, other = n === e.a ? e.b : e.a
      if (n && /^273(\.\d+)?$/.test(short(n)) && variables(other).some((x) => u[x].offset)) throw new UncertainError('Photon changes °C to K by itself, so leave out the 273.')
      if (n) throw new UncertainError(`${short(n)} has no unit, so it can’t be added to or taken from something in ${variables(other).some((x) => u[x].offset) && plainUnit(n === e.a ? b : a) === 'K' ? '°C' : plainUnit(n === e.a ? b : a)}. Give it a letter, and a unit of its own.`)
      throw new UncertainError(`${short(e.a) || 'One part'} ${unit(e.a, a)} and ${short(e.b) || 'another part'} ${unit(e.b, b)}, so they can’t be ${e.t === '+' ? 'added' : 'taken away from each other'}.`)
    }
    case '*': return mulDim(go(e.a), go(e.b))
    case '/': return mulDim(go(e.a), go(e.b), -1)
    case '^': {
      const a = go(e.a), b = go(e.b)
      if (!isNone(b)) throw new UncertainError(`A power has to be a plain number, but this one is in ${plainUnit(b)}.`)
      if (isNone(a)) return a
      if (variables(e.b).some((x) => sure.has(x))) throw new UncertainError('Only a plain number can be raised to a power that has an uncertainty.')
      return powDim(a, evaluate(e.b, val))
    }
    case 'f': {
      const a = go(e.a)
      if (e.name === 'abs') return a
      if (e.name === 'sqrt' || e.name === 'cbrt') return powDim(a, e.name === 'sqrt' ? 1 / 2 : 1 / 3)
      if (!isNone(a)) throw new UncertainError(`${e.name} needs ${TRIG.test(e.name) ? 'an angle' : 'a plain number'}, but ${short(e.a) || 'what’s inside it'} ${unit(e.a, a)}.`)
      return NONE
    }
  }
}
/** The unit you get by multiplying the typed units together, before tidying. */
function carry(e: Expr, u: Record<string, Unit>, val: Record<string, number>): Parts {
  const go = (x: Expr) => carry(x, u, val)
  switch (e.t) {
    case 'v': return partsOf(u[e.name])
    case 'neg': return go(e.a)
    case '+': case '-': { const a = go(e.a); return a.size ? a : go(e.b) }
    case '*': return join(go(e.a), go(e.b))
    case '/': return join(go(e.a), go(e.b), -1)
    case '^': return scale(go(e.a), evaluate(e.b, val))
    case 'f': return e.name === 'abs' ? go(e.a) : e.name === 'sqrt' ? scale(go(e.a), 1 / 2) : e.name === 'cbrt' ? scale(go(e.a), 1 / 3) : INVERSE.test(e.name) ? new Map([['°', 1]]) : new Map()
    default: return new Map()
  }
}
const KNOWN = ['m s^-2', 'N kg^-1', 'J kg^-1 K^-1', 'J K^-1 mol^-1', 'J K^-1', 'J mol^-1', 'J kg^-1', 'N m^-1', 'J m^-2', 'N m^2 kg^-2', 'J s', 'W m^-2', 'W m^-1 K^-1', 'W m^-2 K^-4', 'V m^-1', 'N C^-1', 'ohm m', 'S m^-1', 'C kg^-1', 'C mol^-1', 'kg m s^-1', 'N s', 'Pa s', 'F m^-1', 'T m A^-1']
const OTHERS = ['cm', 'mm', 'km', 'nm', 'g', 'kg', 'ms', 'min', 'h', 'cm^2', 'mm^2', 'cm^3', 'dm^3', 'mL', 'L', 'kJ', 'MJ', 'eV', 'N m', 'kPa', 'atm', 'kW', 'mA', 'mV', 'kV', 'kohm', 'kN', 'uF', 'nF', 'mT', 'Hz', 'km h^-1', 'cm s^-1', 'g cm^-3', 'mol dm^-3', 'kJ mol^-1', 'kJ kg^-1 K^-1', '°', 'rad', '%', '°C']
const same = (a: Parts, b: Parts) => a.size === b.size && [...a].every(([n, p]) => Math.abs((b.get(n) ?? 0) - p) < 1e-9)
/** A unit people would write: N rather than kg m s⁻², m s⁻² even when the length was in cm, and g cm⁻³ left alone. */
function tidyUnit(dim: Dim, raw: Parts, given: Unit[], name: string): string {
  if (isNone(dim)) return raw.size === 1 && [...raw][0][1] === 1 && /^(°|deg|rad|%)$/.test([...raw][0][0]) ? pretty(parseUnit([...raw][0][0])) : ''
  let p: Parts = new Map([...raw].filter(([n]) => !isNone(parseUnit(n).dim)))
  if (p.size > 1 && p.has('Hz')) p = join(new Map([...p].filter(([n]) => n !== 'Hz')), new Map([['s', -p.get('Hz')!]]))
  const text = pretty(parseUnit(spell(p))), named = plainUnit(dim), units = [...p].map(([n, k]) => ({ n, k, u: parseUnit(n) }))
  if (given.some((u) => same(partsOf(u), p))) return text
  if (units.length === 1 && !(units[0].k < 0 && /^[munp]s$/.test(units[0].n))) return text
  if (named === 'J' && /^(tau|M|Gamma|torque|moment)(_|$)/.test(name)) return 'N m'
  if (NAMED.test(named)) return named
  if (units.every((x, i) => units.every((y, j) => i === j || x.u.dim.every((d, k) => !d || !y.u.dim[k])))) {
    const mol = units.length === 2 && units.find((x) => x.n === 'mol' && x.k === 1), by = units.find((x) => x.n !== 'mol')
    if (mol && by && sameDim(powDim(by.u.dim, by.k), [-3, 0, 0, 0, 0, 0, 0])) return pretty(parseUnit(/^(dm|L|l)$/.test(by.n) ? spell(p) : 'mol dm^-3'))
    const plain = units.every((x) => sameDim(x.u.dim, parseUnit('m').dim) || sameDim(x.u.dim, parseUnit('s').dim))
    return !plain || (units.some((x) => x.n === 'km') && units.every((x) => /^(km|s|h)$/.test(x.n))) ? text : basic(parseUnit(text))
  }
  const like = KNOWN.filter((k) => sameDim(parseUnit(k).dim, dim))
  return like.some((k) => same(partsOf(parseUnit(k)), p)) ? text : like.length ? pretty(parseUnit(like[0])) : named
}

// ---------- the sums ----------
const plain = (x: number) => String(+x.toPrecision(6)).replace('-', '−')
const list = (n: string[]) => (n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n.at(-1)}`)
function why(e: Expr, val: Record<string, number>): string {
  for (const k of ['a', 'b'] as const) if (k in e && !Number.isFinite(evaluate((e as { a: Expr; b: Expr })[k], val))) return why((e as { a: Expr; b: Expr })[k], val)
  const a = 'a' in e ? evaluate(e.a, val) : 0, b = 'b' in e ? evaluate(e.b, val) : 0
  if ((e.t === '/' && !b) || (e.t === '^' && !a && b < 0)) return 'These values make the formula divide by zero.'
  if (e.t === '^' && a < 0) return 'These values raise a negative number to a power that isn’t whole, which has no real answer.'
  if (e.t === 'f' && e.name === 'sqrt') return 'These values need the square root of a negative number, which has no real answer.'
  if (e.t === 'f' && /^(ln|log)$/.test(e.name)) return `${e.name} only works for numbers above zero.`
  if (e.t === 'f' && /^a(sin|cos)$/.test(e.name)) return `arc${e.name.slice(1)} only works for numbers from −1 to 1. Check the values and their units.`
  return 'The answer is too big to work out. Check the values.'
}
/** The power of each uncertain quantity, when the formula only multiplies, divides and raises to powers, with each of them used once. */
function powers(e: Expr, sure: Set<string>, val: Record<string, number>): Parts | undefined {
  if (!variables(e).some((x) => sure.has(x))) return new Map()
  const go = (x: Expr) => powers(x, sure, val)
  switch (e.t) {
    case 'v': return new Map([[e.name, 1]])
    case 'neg': return go(e.a)
    case '*': case '/': { const a = go(e.a), b = go(e.b); return a && b && ![...a.keys()].some((k) => b.has(k)) ? join(a, b, e.t === '*' ? 1 : -1) : undefined }
    case '^': { const a = go(e.a); return a && !variables(e.b).some((x) => sure.has(x)) ? scale(a, evaluate(e.b, val)) : undefined }
    case 'f': { const k = { sqrt: 1 / 2, cbrt: 1 / 3, abs: 1 }[e.name as string], a = k && go(e.a); return a ? scale(a, k!) : undefined }
  }
}
const times = (e: Expr, n: string): number => (e.t === 'v' ? +(e.name === n) : 0) + ('a' in e ? times(e.a, n) : 0) + ('b' in e ? times(e.b, n) : 0)
const trigs = (e: Expr): Expr[] => [...(e.t === 'f' && TRIG.test(e.name) ? [e.a] : []), ...('a' in e ? trigs(e.a) : []), ...('b' in e ? trigs(e.b) : [])]
/** The constant e anywhere but under a power, where it was probably meant as the charge on an electron. */
const strayE = (e: Expr): boolean => (e.t === 'c' && e.name === 'e') || ('a' in e && !(e.t === '^' && e.a.t === 'c') && strayE(e.a)) || ('b' in e && strayE(e.b))

/** Everything in plain SI units: `val` and `err` go into the formula, `f` and `total` come out. */
function run(e: Expr, q: Record<string, Quantity>, method: Method, o: Options) {
  const names = variables(e), u: Record<string, Unit> = {}, val: Record<string, number> = {}, err: Record<string, number> = {}, by: Record<string, number> = {}, off: Record<string, number> = {}, warnings: string[] = []
  const inside = trigs(e)
  for (const n of names) {
    const x = Object.hasOwn(q, n) ? q[n] : undefined
    if (!x || !Number.isFinite(x.value)) throw new UncertainError(`${plainName(n)} needs a value.`)
    if (!(x.error >= 0) || !Number.isFinite(x.error)) throw new UncertainError(`The uncertainty of ${plainName(n)} has to be zero or more.`)
    u[n] = parseUnit(x.unit)
  }
  const sure = names.filter((n) => q[n].error > 0), set = new Set(sure)
  /** Angles that only ever go into sin, cos or tan can stay in degrees on the page. */
  const turn = new Set(names.filter((n) => loose(u[n]) && inside.reduce((a, x) => a + times(x, n), 0) === times(e, n)))
  const fill = (ok: boolean) => { for (const n of names) { by[n] = ok || turn.has(n) ? u[n].factor : 1; off[n] = ok && !isChange(n) ? u[n].offset ?? 0 : 0; val[n] = q[n].value * by[n] + off[n]; err[n] = q[n].error * by[n] } }
  let ok = true, dim = NONE
  fill(true)
  try { dim = dimOf(e, u, val, set) } catch (x) { if (!(x instanceof UncertainError)) throw x; ok = false; warnings.push(`${x.message} Photon used the numbers exactly as typed, so check the answer and its unit yourself.`); fill(false) }
  const f = evaluate(e, val)
  if (!Number.isFinite(f)) throw new UncertainError(why(e, val))

  const d: Record<string, Expr> = {}, slope: Record<string, number> = {}
  for (const n of names) { d[n] = diff(e, n); slope[n] = evaluate(d[n], val); if (set.has(n) && !Number.isFinite(slope[n])) throw new UncertainError(`The formula is too steep at this value of ${plainName(n)} to work out an uncertainty from it.`) }
  const change = (n: string) => Math.abs(slope[n]) * err[n], cov = method === 'quadrature' ? (o.cov ?? []).filter((c) => c.a !== c.b && set.has(c.a) && set.has(c.b) && c.value) : []
  const both = (c: Covariance) => slope[c.a] * slope[c.b] * Math.sign(c.value) * Math.min(Math.abs(c.value) * by[c.a] * by[c.b], err[c.a] * err[c.b])
  const added = sure.reduce((a, n) => a + change(n), 0), total = method === 'add' ? added : Math.sqrt(Math.max(0, sure.reduce((a, n) => a + change(n) ** 2, 0) + cov.reduce((a, c) => a + 2 * both(c), 0)))

  // The unit of the answer.
  const raw = ok ? carry(e, u, val) : new Map(), best = ok ? tidyUnit(dim, raw, names.map((n) => u[n]), o.name ?? '') : '', want = o.unit?.trim(), target = parseUnit(want || best)
  if (ok && !sameDim(target.dim, dim)) throw new UncertainError(`${o.name ? plainName(o.name) : 'The answer'} ${isNone(dim) ? 'has no unit' : `comes out in ${pretty(parseUnit(best))}`}, so it can’t be given in ${pretty(target)}. Pick another unit, or leave the box empty.`)
  const temps = ok ? names.filter((n) => sameDim(u[n].dim, parseUnit('K').dim) && !isChange(n)) : []
  // Raising every temperature by one degree raises an average by one, but leaves a difference alone.
  const moved = temps.length ? evaluate(e, { ...val, ...Object.fromEntries(temps.map((n) => [n, val[n] + 1])) }) - f : isChange(o.name) || names.some((n) => isChange(n) && sameDim(u[n].dim, parseUnit('K').dim)) ? 0 : 1
  const zero = ok && target.offset && Math.abs(moved) > 1e-6 ? target.offset : 0, factor = ok ? target.factor : 1
  const names0 = names.filter((n) => off[n])
  let level = true
  if (names0.length) {
    const gap = f - evaluate(e, { ...val, ...Object.fromEntries(names0.map((n) => [n, val[n] - off[n]])) }), few = (x: number) => Math.abs(x) < 1e-9 * Math.max(Math.abs(f), 273.15 * names0.reduce((a, n) => a + Math.abs(slope[n]), 0))
    level = few(gap)
    if (!level && !(zero && few(gap - 273.15))) warnings.push(`${list(names0.map(plainName))} went into the formula in K, not °C (${names0.map((n) => `${plain(q[n].value)} °C is ${plain(val[n])} K`).join(', ')}). If ${names0.length > 1 ? 'one of them is' : 'it’s'} a change in temperature, type K as its unit.`)
  }
  if (zero && !temps.length) warnings.push('Photon took the answer as a temperature, so it took off 273.15 to get °C. If it’s a change in temperature, choose K.')

  const lone = new Set(inside.flatMap((x) => { const v = variables(x); return v.length && v.every((n) => !u[n].parts.length) ? v : [] }))
  if (lone.size) warnings.push(`${list([...lone].map(plainName))} ${lone.size > 1 ? 'have no unit, so they’re' : 'has no unit, so it’s'} taken to be in radians. For degrees, type ° as the unit.`)
  if (strayE(e)) warnings.push('The letter e means 2.718 here. If you meant the charge on an electron, call it q or e_0.')

  const pw = cov.length || !f || sure.some((n) => !val[n]) ? undefined : powers(e, set, val), straight = sure.every((n) => !variables(d[n]).some((x) => set.has(x)))
  const rule: Rule = !sure.length ? 'exact' : pw ? 'product' : straight && !cov.length && sure.every((n) => times(e, n) === 1) ? 'sum' : 'slopes'
  if (sure.length) {
    const edge = (s: number) => evaluate(e, { ...val, ...Object.fromEntries(sure.map((n) => [n, val[n] + s * (Math.sign(slope[n]) || 1) * err[n]])) }) - f - s * added
    const bend = Math.max(Math.abs(edge(1)), Math.abs(edge(-1))) / added, rel = Math.abs(total / f)
    if (!added) { if (!straight) warnings.push('The formula is flat at exactly these values, so this method gives no uncertainty. The real one isn’t zero.') }
    else if (!straight && ((bend > 0.05 && (rel > 0.25 || sure.some((n) => Math.abs(err[n] / val[n]) > 0.25))) || !(bend <= 0.3))) warnings.push(`${rel > 0.25 && Number.isFinite(rel) ? `The uncertainty is about ${+(rel * 100).toPrecision(2)}% of the answer. That’s` : 'These uncertainties are'} so large that this method only gives a rough guide.`)
    else if (rel > 1 && f) warnings.push('The uncertainty is bigger than the answer itself, so the real value could be zero.')
    else if (rel > 0.25 && f) warnings.push(`The uncertainty is about ${+(rel * 100).toPrecision(2)}% of the answer, which is a lot. Check the numbers you typed.`)
  }
  const squares = sure.reduce((a, n) => a + change(n) ** 2, 0)
  const steps: Step[] = sure.map((n) => ({ name: n, slope: (slope[n] * by[n]) / factor, change: change(n) / factor, part: added ? (method === 'add' ? change(n) / added : change(n) ** 2 / squares) : 0 }))
  const kinds = [...raw.keys()].map((n) => parseUnit(n).dim), sane = kinds.every((a, i) => !isNone(a) && kinds.every((b, j) => i === j || !sameDim(a, b)))
  const choices = !ok ? [] : isNone(dim) ? (best && best !== '%' ? ['°', 'rad'] : ['', '%']) : [...new Set([best, ...(sane ? [pretty(parseUnit(spell(raw)))] : []), plainUnit(dim), ...[...KNOWN, ...OTHERS].filter((x) => sameDim(parseUnit(x).dim, dim)).map((x) => pretty(parseUnit(x)))])]
  return { names, sure, u, val, err, by, off, ok, f, total, d, slope, cov, both, turn, level, target, factor, zero, pw, result: { value: (f - zero) / factor, error: total / factor, unit: want || best, checked: ok, rule, steps, warnings, choices } satisfies Result }
}
/** The answer, its uncertainty and its unit. Mixed units such as cm and m are converted on the way. */
export const propagate = (e: Expr, q: Record<string, Quantity>, method: Method, o: Options = {}): Result => run(e, q, method, o).result

// ---------- the working ----------
/** A derivative with its factors gathered up, so it reads the way a person would write it. */
export function tidy(e: Expr): Expr {
  if (e.t === '+' || e.t === '-') {
    let a = tidy(e.a), b = tidy(e.b), t: '+' | '-' = e.t
    if (b.t === 'neg') { b = b.a; t = t === '+' ? '-' : '+' } else if (b.t === 'n' && b.v < 0) { b = N(-b.v); t = t === '+' ? '-' : '+' }
    if (a.t === 'n' && b.t === 'n') return N(clean(t === '+' ? a.v + b.v : a.v - b.v))
    if (JSON.stringify(a) === JSON.stringify(b)) return t === '-' ? N(0) : tidy({ t: '*', a: N(2), b: a })
    return b.t === 'n' && !b.v ? a : a.t === 'n' && !a.v ? (t === '+' ? b : { t: 'neg', a: b }) : { t, a, b }
  }
  let up = 1, down = 1
  const rank = (x: Expr) => (x.t === '+' || x.t === '-' ? 2 : x.t === 'f' || x.t === '^' ? 1 : 0)
  const all = new Map<string, { x: Expr; p: number }>(), degrees = (x: Expr) => x.t === '*' && x.b.t === 'c' && x.b.name === 'deg'
  const keep = (x: Expr): Expr => (x.t === 'f' ? { ...x, a: tidy(x.a) } : x.t === '^' ? { t: '^', a: tidy(x.a), b: tidy(x.b) } : x.t === 'n' || x.t === 'v' || x.t === 'c' || degrees(x) ? x : tidy(x))
  const put = (x: Expr, p: number) => {
    const whole = Number.isInteger(p)
    if (whole && x.t === 'n') { if (p > 0) up *= x.v ** p; else down *= x.v ** -p; return }
    if (whole && x.t === 'neg') { if (p % 2) up = -up; return put(x.a, p) }
    if (whole && (x.t === '*' || x.t === '/') && !degrees(x)) { put(x.a, p); return put(x.b, x.t === '*' ? p : -p) }
    if (whole && x.t === '^' && x.b.t === 'n') return put(x.a, p * x.b.v)
    if (x.t === 'f' && x.name === 'sqrt') return put(x.a, p / 2)
    const y = keep(x), k = JSON.stringify(y), was = all.get(k)
    if (was) was.p += p; else all.set(k, { x: y, p })
  }
  put(e, 1)
  if (!up) return N(0)
  if (Number.isSafeInteger(up) && Number.isSafeInteger(down)) { let a = Math.abs(up), b = Math.abs(down); while (b) [a, b] = [b, a % b]; up /= a; down /= a } else { up = clean(up / down); down = 1 }
  if (down < 0) { up = -up; down = -down }
  const raise = (x: Expr, p: number): Expr => (Math.abs(p - 1) < 1e-9 ? x : Math.abs(p - 0.5) < 1e-9 ? { t: 'f', name: 'sqrt', a: x } : { t: '^', a: x, b: N(clean(p)) })
  const of = (k: number, s: 1 | -1) => [...(k === 1 ? [] : [N(k)]), ...[...all.values()].filter((f) => f.p * s > 1e-9).sort((a, b) => rank(a.x) - rank(b.x)).map((f) => raise(f.x, f.p * s))].reduce<Expr | undefined>((a, b) => (a ? { t: '*', a, b } : b), undefined)
  const top = of(Math.abs(up), 1) ?? N(1), bottom = of(down, -1), out: Expr = bottom ? { t: '/', a: top, b: bottom } : top
  return up < 0 ? (out.t === 'n' ? N(-out.v) : { t: 'neg', a: out }) : out
}
/** A number for the middle of the working, down to a decimal place. */
const num = (x: number, place: number) => { const p = wide(size(at(x, place) || 1)); return fixed(x, place, p) + ten(p, true) }
const sig = (x: number, n: number) => (x ? num(x, size(x) - n + 1) : '0')
/** The same without zeros on the end. */
const brief = (x: number, n = 4) => sig(x, n).replace(/(\.\d*?)0+(?=$| )/, '$1').replace(/\.(?=$| )/, '')
const ratio = (p: number) => { const [a, b] = frac(p); return b > 1 && b % 5 && b !== 8 ? `\\frac{${a}}{${b}}` : brief(p) }
/** Roughly how many characters across a piece of maths is, counting a fraction by its longer half. */
function breadth(t: string): number {
  let s = t.replace(/\\(left|right|mathrm|text|quad|,)/g, '').replace(/\\(?!frac)[A-Za-z]+ ?/g, 'x').replace(/[&\s]/g, ''), was = ''
  while (s !== was) { was = s; s = s.replace(/[\^_]\{([^{}]*)\}/g, '$1').replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, (_m, a: string, b: string) => (a.length > b.length ? a : b)).replace(/(^|[^}c])\{([^{}]*)\}(?!\{)/g, '$1$2') }
  return s.length + (t.match(/ [+=-] |\\times/g)?.length ?? 0)
}
/** The last decimal place of a number that was typed. */
const last = (x: number, n: number) => { const [m, e] = (+x.toPrecision(n)).toExponential().split('e'); return +e - (m.split('.')[1]?.length ?? 0) }
const figures = (s = '') => s.replace(/[eE×x*].*$/, '').replace(/[^\d.,]/g, '').replace(/[.,]/g, '').replace(/^0+/, '').length
interface Shown { v: string; d: string; power: number }
/** A measurement as the working shows it: every digit that was typed, and as many as its uncertainty calls for. */
function shown(x: number, d: number, digits = 0): Shown {
  const long = (+x.toPrecision(10)).toExponential().split('e')[0].replace(/\D/g, '').length > 7, pd = d > 0 ? last(d, 3) : 0
  let place = !x ? pd : long ? (d > 0 ? Math.min(pd, size(x)) : last(x, 5)) : d > 0 ? Math.min(pd, last(x, 10)) : last(x, 10)
  if (digits && x) place = Math.min(place, size(x) - digits + 1)
  const top = size(Math.max(Math.abs(x), d) || 1), power = top < -3 || top > 5 ? top : 0
  return { v: fixed(x, place, power), d: d > 0 ? fixed(d, pd, power) : '', power }
}
const pair = (s: Shown, u: Unit) => withUnit((s.d ? (s.power || u.parts.length ? `(${s.v} \\pm ${s.d})` : `${s.v} \\pm ${s.d}`) : s.v) + ten(s.power, true), u, true)

export interface Readings { list: number[]; spread: 'range' | 'sem'; mean: number; sd: number; error: number }
/** The mean of repeated readings, with half the range or the standard error as its uncertainty. */
export function average(all: number[], spread: 'range' | 'sem'): Readings {
  const n = all.length, mean = clean(all.reduce((a, x) => a + x, 0) / n), sd = n > 1 ? Math.sqrt(all.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1)) : 0
  return { list: all, spread, mean, sd: clean(sd), error: clean(spread === 'range' ? (Math.max(...all) - Math.min(...all)) / 2 : sd / Math.sqrt(n)) }
}
export interface WorkingOptions extends Options { sf?: number; readings?: Record<string, Readings> }
/** The working, one step to a line, for an aligned environment. Groups of steps are kept apart by an empty line. */
export function working(e: Expr, q: Record<string, Quantity>, method: Method, o: WorkingOptions = {}): string[] {
  const r = run(e, q, method, o), R = r.result, sf = o.sf ?? 1, y = o.name ? symbol(o.name) : '\\text{answer}', dy = o.name && !isChange(o.name) ? `\\Delta ${y}` : `\\Delta\\left(${y}\\right)`
  const out: string[] = [], gap = () => { if (out.length && out.at(-1)) out.push('') }, close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b))
  const delta = (n: string) => (isChange(n) ? `\\Delta\\left(${symbol(n)}\\right)` : `\\Delta ${symbol(n)}`)
  // Keep the units as typed if the sums work out as they stand, straight away or once the answer is converted. Otherwise change everything to SI first.
  const typed = Object.fromEntries(r.names.map((n) => [n, r.turn.has(n) ? r.val[n] : q[n].value])), plainly = evaluate(e, typed)
  const fits = (k: number, zero: number) => close(plainly, (r.f - zero) / k) && r.names.every((n) => close(evaluate(r.d[n], typed) * k, r.slope[n] * (r.turn.has(n) ? 1 : r.by[n])))
  const direct = !r.ok || fits(r.factor, r.zero), stay = direct || fits(1, 0), W = direct ? r.target : parseUnit(basic(r.target)), k = direct ? r.factor : 1, Y = direct ? R.value : r.f, E = r.total / k, moved = !direct && (!close(r.factor, 1) || !!r.zero)
  const inW = (x: number, place: number) => withUnit(x ? num(x, place) : '0', W, true), then = (v: string) => (moved ? ` = ${v}` : '')
  const use = Object.fromEntries(r.names.map((n) => {
    const x = q[n], digits = figures(x.text), turn = r.turn.has(n), keep = stay || turn || (r.u[n].factor === 1 && (!r.off[n] || (r.level && !r.zero)))
    const s = keep ? shown(x.value, x.error, digits) : shown(clean(r.val[n]), clean(r.err[n]), r.off[n] ? 0 : digits)
    return [n, { s, unit: keep ? r.u[n] : parseUnit(basic(r.u[n])), keep, turn, digits, value: keep && !turn ? x.value : r.val[n], error: keep && !turn ? x.error : r.err[n], by: keep && !turn ? r.by[n] : 1 }]
  }))
  const slope = (n: string) => (r.slope[n] * use[n].by) / k
  const error = (n: string) => { const s = use[n].turn ? shown(use[n].error, 0) : use[n].s; return use[n].turn ? brief(use[n].error) : s.power ? brief(use[n].error, 3) : s.d }

  for (const n of r.names) {
    const m = o.readings && Object.hasOwn(o.readings, n) ? o.readings[n] : undefined, u = r.u[n]
    if (!m) continue
    gap()
    const each = m.list.map((x) => { const s = shown(x, 0); return (s.v.startsWith('-') ? `\\left(${s.v}\\right)` : s.v) + ten(s.power, true) }), sum = each.length > 6 ? [...each.slice(0, 3), '\\dots', each.at(-1)!] : each
    const s = shown(q[n].value, q[n].error), of = [Math.max(...m.list), Math.min(...m.list)].map((x) => { const t = shown(x, 0); return t.v + ten(t.power, true) })
    out.push(`${symbol(n)} &= \\frac{${sum.join(' + ')}}{${m.list.length}} = ${withUnit(s.v + ten(s.power, true), u, true)}`)
    if (q[n].error > 0) out.push(`${delta(n)} &= ${m.spread === 'range' ? `\\frac{${of[0]} - ${of[1].startsWith('-') ? `\\left(${of[1]}\\right)` : of[1]}}{2}` : `\\frac{\\sigma_{n-1}}{\\sqrt{n}} = \\frac{${brief(m.sd, 3)}}{\\sqrt{${m.list.length}}}`} = ${withUnit(s.d + ten(s.power, true), u, true)}`)
  }
  const swap = r.names.filter((n) => !use[n].keep)
  if (swap.length) { gap(); for (const n of swap) { const x = q[n]; out.push(`${symbol(n)} &= ${pair(shown(x.value, x.error, use[n].digits), r.u[n])} = ${pair(use[n].s, use[n].unit)}`) } }

  gap()
  // A negative value needs brackets, unless something already sits around it.
  const put = (n: string) => { const { s, unit } = use[n], t = withUnit(s.v + ten(s.power, true), unit, true); return t.startsWith('-') ? `\u0001${t}\u0002` : t }
  const filled = formulaTex(e, put).replace(/^\u0001([^\u0002]*)\u0002/, '$1').replace(/(\\left\(|\{)\u0001([^\u0002]*)\u0002(\\right\)|\})/g, '$1$2$3').replace(/\u0001/g, '\\left(').replace(/\u0002/g, '\\right)')
  const final = amount(R.value, R.error, R.unit, { sf, tex: true })
  out.push(`${y} &= ${formulaTex(e)}`)
  if (r.names.length) out.push(`&= ${filled}`)
  if (R.rule === 'exact') { if (filled !== final) out.push(`&= ${moved ? `${withUnit(brief(Y), W, true)} = ` : ''}${final}`); return out }
  // Two more digits than the answer keeps, so that rounding waits until the end, but no needless zeros.
  const fine = (d: number, x: number) => { if (!d) return size(x || 1) - 3; let p = size(d) - 2; while (p < size(d) && at(x, p) === at(x, p + 1)) p++; return p }, value = inW(Y, fine(E, Y)), known = (x: number, d: number) => withUnit(num(x, fine(d, x)), r.target, true)
  if (filled !== value || moved) out.push(`&= ${value}${then(known(R.value, R.error))}`)
  gap()

  const quad = method === 'quadrature' && r.sure.length > 1, square = (t: string) => `\\left(${t}\\right)^{2}`
  /** Terms added up, or squared and added: once in symbols and once in numbers, without running off the page. */
  const sums = (left: string, symbols: string[], numbers: string[], right: string, between: string[] = [], more: [string, string][] = []) => {
    const a = [...(quad ? symbols.map(square) : symbols), ...more.map((m) => m[0])], b = [...(quad ? numbers.map(square) : numbers), ...more.map((m) => m[1])], big = Math.max(breadth(a.join(' + ')), breadth(b.join(' + '))) > 56, root = (t: string[]) => `\\sqrt{${t.join(' + ')}}`
    const rows = (start: string, terms: string[]) => { const out = [start + terms[0]]; for (const t of terms.slice(1)) if (breadth(`${out.at(-1)} + ${t}`) > 62) out.push(`&\\quad {}+ ${t}`); else out[out.length - 1] += ` + ${t}`; return out }
    if (quad && big) return out.push(...rows(`${square(left)} &= `, a), ...between, ...rows(between.length ? `${square(left)} &= ` : '&= ', b), `${left} &= ${right}`)
    const last = quad ? [`&= ${root(b)}`] : rows('&= ', b)
    if (between.length) last[0] = `${left} ${last[0]}`
    if (breadth(`${last.at(-1)} = ${right}`) > 66) last.push(`&= ${right}`); else last[last.length - 1] += ` = ${right}`
    out.push(...(quad ? [`${left} &= ${root(a)}`] : rows(`${left} &= `, a)), ...between, ...last)
  }
  const inY = `${withUnit(brief(E, 3), W, true)}${then(withUnit(brief(R.error, 3), r.target, true))}`, one = (n: string) => close(Math.abs(slope(n)), 1)
  if (R.rule === 'product') {
    const rel = E / Math.abs(Y), by = (n: string) => { const p = Math.abs(r.pw!.get(n)!); return p === 1 ? '' : `${ratio(p)} \\times ` }
    sums(`\\frac{${dy}}{${Y < 0 ? `\\left|${y}\\right|` : y}}`, r.sure.map((n) => `${by(n)}\\frac{${delta(n)}}{${q[n].value < 0 ? `\\left|${symbol(n)}\\right|` : symbol(n)}}`), r.sure.map((n) => `${by(n)}\\frac{${use[n].s.d}}{${use[n].s.v.replace('-', '')}}`), `${brief(rel)} = ${brief(rel * 100, 3)}\\%`)
    out.push(`${dy} &= ${brief(rel)} \\times ${inW(Math.abs(Y), fine(E, Y))} = ${inY}`)
  } else if (R.rule === 'sum') {
    const by = (n: string) => { let c = tidy(r.d[n]); if (c.t === 'neg') c = c.a; if (c.t === 'n') return Math.abs(c.v) === 1 ? '' : `${ratio(Math.abs(c.v))} `; const t = formulaTex(c); return evaluate(c, r.val) < 0 ? `\\left|${t}\\right| ` : c.t === '+' || c.t === '-' ? `\\left(${t}\\right) ` : `${t} ` }
    if (r.sure.length === 1 && one(r.sure[0])) out.push(`${dy} &= ${by(r.sure[0])}${delta(r.sure[0])} = ${inY}`)
    else sums(dy, r.sure.map((n) => by(n) + delta(n)), r.sure.map((n) => `${one(n) ? '' : `${brief(Math.abs(slope(n)))} \\times `}${error(n)}`), inY)
  } else {
    const D = r.names.length > 1 ? '\\partial ' : '\\mathrm{d}', part = (n: string) => `\\frac{${D}${y}}{${D}${symbol(n)}}`, signed = (x: number) => (x < 0 ? `\\left(${brief(x)}\\right)` : brief(x))
    for (const n of r.sure) if (use[n].turn) out.push(`${delta(n)} &= ${withUnit(use[n].s.d + ten(use[n].s.power, true), use[n].unit, true)} = ${withUnit(brief(use[n].error), parseUnit('rad'), true)}`)
    const rates = r.sure.flatMap((n) => {
      const c = tidy(r.d[n]), t = formulaTex(c), unit = r.ok ? parseUnit(spell(join(partsOf(W), use[n].turn ? new Map() : partsOf(use[n].unit), -1))) : parseUnit(''), v = withUnit(brief(slope(n)), unit, true)
      return c.t === 'n' && !unit.parts.length ? [`${part(n)} &= ${t}`] : breadth(`${t} = ${v}`) > 60 ? [`${part(n)} &= ${t}`, `&= ${v}`] : [`${part(n)} &= ${t} = ${v}`]
    })
    sums(dy, r.sure.map((n) => (quad ? `${part(n)} ${delta(n)}` : `\\left|${part(n)}\\right| ${delta(n)}`)), r.sure.map((n) => `${one(n) ? '' : `${quad ? brief(slope(n)) : brief(Math.abs(slope(n)))} \\times `}${error(n)}`), inY, rates,
      r.cov.map((c) => [`2\\,${part(c.a)}\\,${part(c.b)}\\,\\mathrm{cov}\\left(${symbol(c.a)}, ${symbol(c.b)}\\right)`, `2 \\times ${signed(slope(c.a))} \\times ${signed(slope(c.b))} \\times ${signed((r.both(c) / r.slope[c.a] / r.slope[c.b] / use[c.a].by / use[c.b].by) || 0)}`]))
  }
  gap()
  out.push(`${y} &= ${final}`)
  return out
}

// ---------- the form ----------
export interface Row { value: string; error: string; unit: string; many?: boolean; readings?: string; spread?: 'range' | 'sem' }
export interface Working { formula: string; rows: Record<string, Row>; method: Method; unit: string; sf: number }
export const emptyRow = (): Row => ({ value: '', error: '', unit: '' })
export const rowOf = (w: Working, n: string): Row => (Object.hasOwn(w.rows, n) ? w.rows[n] : emptyRow())
/** 1,500 is one thousand five hundred to some people and one and a half to others. */
export const twoWays = (s: string) => /^[+\-−]?[1-9]\d{0,2},\d{3}$/.test(s.trim())
export const whichWay = (s: string) => { const t = s.trim(); return `${t} can be read in two ways. Type ${t.replace(',', '')} or ${t.replace(',', '.')}.` }
/** One column’s commas are all of one kind, and the rest of the sheet can say which. Without a clue, “1,500” stays a question for the person typing. */
export function commas(column: string[], sheet: string[] = []): (s: string) => string {
  const big = /^[+\-−]?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/, part = (l: string[]) => l.flatMap((s) => s.split(/±|\+\/?-/)).map((s) => s.trim().replace(/\s*%$/, '')).filter((s) => plainNumber(s) !== undefined || big.test(s))
  const v = part(column), some = v.filter((s) => s.includes(',')), all = part(sheet)
  if (some.some((s) => !big.test(s))) return (s) => s.replace(/,(?=\d{3}$)/, '.')
  const half = all.some((s) => s.includes(',') && !big.test(s)), point = all.some((s) => s.includes('.'))
  if (some.length && v.some((s) => /\.|,.*,/.test(s) || (!half && /^[+\-−]?\d{3,}$/.test(s)))) return (s) => s.replace(/,/g, '')
  return some.length && half !== point ? (half ? (s) => s.replace(/,(?=\d{3}$)/, '.') : (s) => s.replace(/,/g, '')) : (s) => s
}
/** A number as typed, in the plain form 1.50e-3. Undefined if it isn’t one. */
export function plainNumber(s: string): string | undefined {
  const t = s.trim().replace(/[−–]/g, '-').replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+/g, (m) => '^' + [...m].map((c) => Object.keys(SUP).find((k) => SUP[k] === c)).join('')).replace(/\s*(?:[x×*·]|\\times)\s*10\s*\^?\s*[({]?\s*([+-]?\d+)\s*[)}]?$/i, 'e$1').replace(/^(-?)10\^\(?([+-]?\d+)\)?$/, '$11e$2')
    .replace(/^([+-]?\d{1,3})((?:[ \u00a0\u2009\u202f]\d{3})+)(?=$|[.,e])/, (_m, a, b) => a + b.replace(/\D/g, '')).replace(/^([+-]?\d{1,3})(,\d{3}(?:,\d{3})+|,\d{3}(?=\.))/, (_m, a, b) => a + b.replace(/,/g, '')) // 12 500 and 1,234,567
  return /^[+-]?(\d+([.,]\d*)?|[.,]\d+)([eE][+-]?\d+)?$/.test(t) ? t.replace(',', '.') : undefined
}
/** 9.81, −3, 1.5e-3, 1.5 x 10^-3 and 2,5 all work. */
export const readNumber = (s: string): number => Number(plainNumber(s) ?? NaN)
/** ms^-1 is per millisecond, though people often mean metres per second. */
export const perMs = (unit: string) => (/(?<![A-Za-zµμ])ms\s*\^?\s*[({]?\s*[-−⁻]/.test(unit) ? `“${unit.trim()}” is per millisecond. For metres per second, put a space in it: m s^-1.` : undefined)
/** The same digits as were typed, for the page. */
export function typedNumber(s: string, unit = '', tex = false): string | undefined {
  const m = /^\+?(-?)([\d.]+?)\.?(?:e([+-]?\d+))?$/i.exec(plainNumber(s) ?? '')
  return m ? withUnit((m[1] ? (tex ? '-' : '−') : '') + (m[2][0] === '.' ? '0' : '') + m[2] + ten(+(m[3] ?? 0), tex), parseUnit(unit), tex) : undefined
}
export function readList(s: string): number[] {
  const t = s.trim(), comma = !/\./.test(t) && /\d,\d/.test(t) && !/,\s|,$/.test(t) && /[\s;]/.test(t)
  return t.split(comma ? /[\s;]+/ : /[\s;,]+/).filter(Boolean).map(readNumber)
}
/** One row of the form as a quantity. Throws a message when something is missing or can’t be read. */
export function readRow(n: string, row: Row): { q: Quantity; readings?: Readings; blank: boolean; note?: string } {
  const name = plainName(n), unit = row.unit.trim()
  try { parseUnit(unit) } catch (e) { throw new UncertainError((e as Error).message) }
  if (row.many) {
    const all = readList(row.readings ?? ''), bad = all.findIndex((x) => !Number.isFinite(x))
    if (bad >= 0) throw new UncertainError(`Reading ${bad + 1} of ${name} isn’t a number. Put a space or a comma between readings.`)
    if (all.length < 2) throw new UncertainError(`Type at least two readings of ${name}, with spaces or commas between them.`)
    const m = average(all, row.spread ?? 'range')
    return { q: { value: m.mean, error: m.error, unit }, readings: m, blank: false, note: m.error ? undefined : `Every reading of ${name} is the same, so they can’t show its uncertainty. Type it as one value, with the uncertainty of what you measured it with.` }
  }
  if (!row.value.trim()) throw new UncertainError(`${name} needs a value.`)
  const value = readNumber(row.value), e = row.error.trim().replace(/^(±|\+\/?-)\s*/, ''), pct = /%$/.test(e), d = e ? readNumber(e.replace(/\s*%$/, '')) : 0
  for (const x of [row.value, e]) if (twoWays(x)) throw new UncertainError(whichWay(x))
  if (!Number.isFinite(value)) throw new UncertainError(`The value of ${name} isn’t a number. Type it like 0.52 or 1.5e-3, with the unit in its own box.`)
  if (!Number.isFinite(d)) throw new UncertainError(`The uncertainty of ${name} isn’t a number. Type it like 0.02 or 2%.`)
  if (d < 0) throw new UncertainError(`The uncertainty of ${name} can’t be below zero.`)
  return { q: { value, error: clean(pct && unit !== '%' ? (Math.abs(value) * d) / 100 : d), unit, text: row.value.trim() }, blank: !e }
}
export interface Solved extends Formula { q: Record<string, Quantity>; readings: Record<string, Readings>; result: Result; warnings: string[] }
export function solve(w: Working): Solved {
  const f = readFormula(w.formula), q: Record<string, Quantity> = {}, readings: Record<string, Readings> = {}, blank: string[] = [], notes: string[] = []
  if (!f.names.length) throw new UncertainError('There’s nothing to measure in that formula. Use letters for the quantities, such as L and T.')
  for (const n of f.names) { const r = readRow(n, rowOf(w, n)); q[n] = r.q; if (r.readings) readings[n] = r.readings; if (r.blank) blank.push(plainName(n)); if (r.note) notes.push(r.note); const ms = perMs(r.q.unit); if (ms) notes.push(ms) }
  const result = propagate(f.e, q, w.method, { unit: w.unit, name: f.name })
  if (blank.length) notes.push(blank.length === f.names.length ? 'Nothing has an uncertainty yet, so the answer doesn’t either.' : `${list(blank)} ${blank.length > 1 ? 'have no uncertainty, so they count' : 'has no uncertainty, so it counts'} as exact. Type 0 if that’s right.`)
  return { ...f, q, readings, result, warnings: [...result.warnings, ...notes] }
}
export const WORKING = '% Photon working: '
export function workingTex(w: Working): string {
  const s = solve(w), lines = working(s.e, s.q, w.method, { unit: w.unit, name: s.name, sf: w.sf, readings: s.readings }), keep: Working = { formula: w.formula.trim(), rows: Object.fromEntries(s.names.map((n) => { const { value, error, unit, many, readings = '', spread = 'range' } = rowOf(w, n); return [n, many ? { value: '', error: '', unit, many, readings, spread } : { value, error, unit }] })), method: w.method, unit: w.unit, sf: w.sf }
  const body = lines.flatMap((l, i) => (l ? [`    ${l}${i === lines.length - 1 ? '' : lines[i + 1] ? ' \\\\' : ' \\\\[1ex]'}`] : []))
  return ['\\begin{equation*}', `  ${WORKING}${JSON.stringify(keep)}`, '  \\begin{aligned}', ...body, '  \\end{aligned}', '\\end{equation*}'].join('\n')
}
/** The answer on its own, for the middle of a sentence. */
export function answerTex(w: Working): string { const s = solve(w), a = amount(s.result.value, s.result.error, s.result.unit, { sf: w.sf, tex: true }); return `$${s.name ? `${symbol(s.name)} = ` : ''}${a}$` }
export function readWorking(tex: string): Working | undefined {
  const l = tex.split('\n').find((x) => x.trimStart().startsWith(WORKING))
  if (!l) return
  try {
    const w = JSON.parse(l.slice(l.indexOf(WORKING) + WORKING.length)), text = (x: unknown) => (typeof x === 'string' ? x : '')
    if (typeof w?.formula !== 'string' || typeof w.rows !== 'object' || !w.rows) return
    const rows = Object.fromEntries(Object.entries(w.rows as Record<string, Partial<Row>>).map(([n, r]) => [n, { value: text(r?.value), error: text(r?.error), unit: text(r?.unit), ...(r?.many ? { many: true, readings: text(r.readings), spread: r.spread === 'sem' ? 'sem' as const : 'range' as const } : {}) }]))
    return { formula: w.formula, rows, method: w.method === 'quadrature' ? 'quadrature' : 'add', unit: text(w.unit), sf: w.sf === 2 ? 2 : 1 }
  } catch { return }
}
