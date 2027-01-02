// Units typed the way people write them: m/s^2, m s^-2, kJ mol⁻¹. Read, compared and turned into LaTeX.
/** Powers of metre, kilogram, second, ampere, kelvin, mole and candela. */
export type Dim = [number, number, number, number, number, number, number]
/** `factor` turns a value into plain SI units. `offset` is for degrees Celsius standing alone. */
export interface Unit { dim: Dim; factor: number; offset?: number; parts: { name: string; power: number }[] }
/** Its message is written for the person typing. */
export class UnitError extends Error {}

const d = (m = 0, kg = 0, s = 0, A = 0, K = 0, mol = 0, cd = 0): Dim => [m, kg, s, A, K, mol, cd]
export const NONE = d()
const U: Record<string, [Dim, number]> = {
  m: [d(1), 1], g: [d(0, 1), 1e-3], s: [d(0, 0, 1), 1], A: [d(0, 0, 0, 1), 1], K: [d(0, 0, 0, 0, 1), 1], mol: [d(0, 0, 0, 0, 0, 1), 1], cd: [d(0, 0, 0, 0, 0, 0, 1), 1],
  N: [d(1, 1, -2), 1], J: [d(2, 1, -2), 1], W: [d(2, 1, -3), 1], Pa: [d(-1, 1, -2), 1], Hz: [d(0, 0, -1), 1], C: [d(0, 0, 1, 1), 1], V: [d(2, 1, -3, -1), 1], ohm: [d(2, 1, -3, -2), 1], S: [d(-2, -1, 3, 2), 1], F: [d(-2, -1, 4, 2), 1], T: [d(0, 1, -2, -1), 1], Wb: [d(2, 1, -2, -1), 1], H: [d(2, 1, -2, -2), 1],
  lm: [d(0, 0, 0, 0, 0, 0, 1), 1], lx: [d(-2, 0, 0, 0, 0, 0, 1), 1], Bq: [d(0, 0, -1), 1], Gy: [d(2, 0, -2), 1], Sv: [d(2, 0, -2), 1], kat: [d(0, 0, -1, 0, 0, 1), 1],
  L: [d(3), 1e-3], l: [d(3), 1e-3], eV: [d(2, 1, -2), 1.602176634e-19], bar: [d(-1, 1, -2), 1e5], pc: [d(1), 3.0856775814913673e16], rad: [NONE, 1], sr: [NONE, 1], Jy: [d(0, 1, -2), 1e-26], Da: [d(0, 1), 1.6605390666e-27],
}
const WHOLE: Record<string, [Dim, number]> = { // these never take a prefix
  min: [d(0, 0, 1), 60], h: [d(0, 0, 1), 3600], hr: [d(0, 0, 1), 3600], day: [d(0, 0, 1), 86400], yr: [d(0, 0, 1), 31557600], year: [d(0, 0, 1), 31557600], deg: [NONE, Math.PI / 180], '°': [NONE, Math.PI / 180], '%': [NONE, 0.01], atm: [d(-1, 1, -2), 101325], mmHg: [d(-1, 1, -2), 133.322387415], cal: [d(2, 1, -2), 4.184], kcal: [d(2, 1, -2), 4184], u: [d(0, 1), 1.6605390666e-27], t: [d(0, 1), 1000], ha: [d(2), 1e4], AU: [d(1), 149597870700], au: [d(1), 149597870700], ly: [d(1), 9.4607304725808e15], M: [d(-3, 0, 0, 0, 0, 1), 1000], degC: [d(0, 0, 0, 0, 1), 1],
  'Å': [d(1), 1e-10], erg: [d(2, 1, -2), 1e-7], week: [d(0, 0, 1), 604800], kyr: [d(0, 0, 1), 3.15576e10], Myr: [d(0, 0, 1), 3.15576e13], Gyr: [d(0, 0, 1), 3.15576e16], kWh: [d(2, 1, -2), 3.6e6], arcmin: [NONE, Math.PI / 10800], arcsec: [NONE, Math.PI / 648000],
}
const PRE: Record<string, number> = { Y: 1e24, Z: 1e21, E: 1e18, P: 1e15, T: 1e12, G: 1e9, M: 1e6, k: 1e3, h: 1e2, da: 1e1, d: 1e-1, c: 1e-2, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15, a: 1e-18 }
const ALSO: Record<string, string> = { mins: 'min', hrs: 'h', secs: 's', weeks: 'week', yrs: 'yr', metre: 'm', meter: 'm', metres: 'm', meters: 'm', second: 's', seconds: 's', sec: 's', gram: 'g', grams: 'g', newton: 'N', newtons: 'N', joule: 'J', joules: 'J', volt: 'V', volts: 'V', amp: 'A', amps: 'A', kelvin: 'K', moles: 'mol', mole: 'mol', litre: 'L', litres: 'L', liter: 'L', liters: 'L', minute: 'min', minutes: 'min', hour: 'h', hours: 'h', days: 'day', years: 'year', radian: 'rad', radians: 'rad', degree: 'deg', degrees: 'deg', hertz: 'Hz', watt: 'W', watts: 'W', pascal: 'Pa', ohms: 'ohm', '\u03a9': 'ohm', '\u2126': 'ohm', '℃': 'degC', '°C': 'degC' }
const UP: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '' }

function one(raw: string): { name: string; dim: Dim; factor: number } | undefined {
  const s = (Object.hasOwn(ALSO, raw) ? ALSO[raw] : raw).replace(/[µμ]/g, 'u').replace(/[\u03a9\u2126]/g, 'ohm')
  for (const t of [WHOLE, U]) if (Object.hasOwn(t, s)) return { name: s, dim: t[s][0], factor: t[s][1] }
  for (const p of ['da', ...Object.keys(PRE).filter((k) => k.length === 1)]) { const r = s.slice(p.length); if (s.startsWith(p) && Object.hasOwn(U, r)) return { name: s, dim: U[r][0], factor: PRE[p] * U[r][1] } }
}
/** An empty unit is a plain number. Everything after one slash is divided, so J/kg/K and J/(kg K) both work. */
export function parseUnit(src: string): Unit {
  const out: Unit = { dim: [...NONE], factor: 1, parts: [] }
  let s = src.trim().replace(/[−–]/g, '-').replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]+/g, (m) => '^' + [...m].map((c) => UP[c]).join('')).replace(/\*\*/g, '^').replace(/\bper\b/g, '/').replace(/[·⋅×*]|\.(?!\d)/g, ' ').replace(/\^\s*[({]\s*([^)}]*?)\s*[)}]/g, '^$1')
  if (!s || s === '1' || /^(none|no units?|-)$/i.test(s)) return out
  if (/^pH$/.test(s)) throw new UnitError('pH has no units. Leave its unit blank.') // not a picohenry
  if (/°\s*F(?![A-Za-z])/.test(s)) throw new UnitError('Photon can’t read °F. Change the temperatures to °C or K.')
  const stack: number[] = []
  let sign = 1, after = 1
  while ((s = s.trimStart())) {
    if (s[0] === '/') { after = -1; s = s.slice(1); continue }
    if (s[0] === '(') { stack.push(sign); sign *= after; after = 1; s = s.slice(1); continue }
    if (s[0] === ')') { if (!stack.length) throw new UnitError(`There’s a closing bracket with nothing to close in “${src.trim()}”.`); sign = stack.pop()!; after = 1; s = s.slice(1); continue }
    const one1 = /^1(?=\s*\/)/.exec(s); if (one1) { s = s.slice(1); continue }
    const m = /^(°C|[°%℃]|[A-Za-z\u00b5\u03bc\u03a9\u2126\u00c5]+)\s*(?:\^\s*([+-]?\d+(?:\.\d+)?(?:\/\d+)?)|([+-]?\d+))?/u.exec(s)
    if (!m) throw new UnitError(`“${src.trim()}” isn’t a unit Photon can read. Try something like m s^-2.`)
    const u = one(m[1])
    if (!u) throw new UnitError(`Photon doesn’t know the unit “${m[1]}”.`)
    const [a, b] = (m[2] ?? m[3] ?? '1').split('/').map(Number), power = (b ? a / b : a) * sign * after
    after = 1; s = s.slice(m[0].length)
    out.dim = out.dim.map((x, i) => x + u.dim[i] * power) as Dim; out.factor *= u.factor ** power
    const was = out.parts.find((p) => p.name === u.name); if (was) was.power += power; else out.parts.push({ name: u.name, power })
  }
  if (stack.length) throw new UnitError(`A bracket was opened but never closed in “${src.trim()}”.`)
  out.parts = out.parts.filter((p) => p.power)
  if (out.parts.length === 1 && out.parts[0].name === 'degC' && out.parts[0].power === 1) out.offset = 273.15
  return out
}
export const sameDim = (a: Dim, b: Dim) => a.every((x, i) => Math.abs(x - b[i]) < 1e-9)
export const isNone = (a: Dim) => sameDim(a, NONE)
export const mulDim = (a: Dim, b: Dim, k = 1) => a.map((x, i) => x + k * b[i]) as Dim
export const powDim = (a: Dim, k: number) => a.map((x) => x * k) as Dim
const p2 = (n: number) => String(+n.toFixed(4))
const shown = (n: string) => n.replace(/^u(?=[A-Za-z])/, 'µ').replace('ohm', 'Ω').replace('degC', '°C').replace(/^deg$/, '°')
/** In upright LaTeX, for maths mode. */
export const unitTex = (u: Unit) => u.parts.map((p) => `${p.name === 'degC' ? '{}^{\\circ}\\mathrm{C}' : p.name === 'deg' || p.name === '°' ? (p.power === 1 ? '{}^{\\circ}' : '{{}^{\\circ}}') : p.name === '%' ? '\\%' : /ohm$/.test(p.name) ? `${p.name === 'ohm' ? '' : p.name === 'uohm' ? '\\mu' : `\\mathrm{${p.name.slice(0, -3)}}`}\\Omega` : /^u./.test(p.name) ? `\\mu\\mathrm{${p.name.slice(1)}}` : p.name === 'Å' ? '\\mathrm{\\mathring{A}}' : `\\mathrm{${p.name}}`}${p.power === 1 ? '' : `^{${p2(p.power)}}`}`).join('\\,')
export const unitText = (u: Unit) => u.parts.map((p) => shown(p.name) + (p.power === 1 ? '' : [...p2(p.power)].map((c) => Object.keys(UP).find((k) => UP[k] === c) ?? c).join(''))).join(' ')
/** A dimension in words people know: N rather than kg m s⁻² when it has a name. */
export function dimText(x: Dim): string {
  if (isNone(x)) return 'no units'
  for (const n of ['N', 'J', 'W', 'Pa', 'V', 'C', 'ohm', 'T', 'F', 'H', 'Wb']) if (sameDim(U[n][0], x)) return shown(n)
  const names = ['m', 'kg', 's', 'A', 'K', 'mol', 'cd'], order = [1, 0, 2, 3, 4, 5, 6]
  return unitText({ dim: x, factor: 1, parts: order.filter((i) => Math.abs(x[i]) > 1e-9).map((i) => ({ name: names[i], power: x[i] })) })
}
