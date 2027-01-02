// Lines and curves through measured points, and the graph drawn from them.
import { diff, evaluate, ExprError, parse, toTex, variables, type Expr } from './expr.ts'
import { commas, readNumber, twoWays } from './uncertain.ts'
import { parseUnit } from './units.ts'
export type Kind = 'none' | 'linear' | 'quadratic' | 'power' | 'exponential' | 'sine' | 'custom'
export interface Point { x: number; y: number; dx?: number; dy?: number }
export interface Fit {
  kind: Kind; c: number[]; r2: number; at: (x: number) => number
  /** What each value in `c` is called, in the same order: y = mx + c, ax² + bx + c, ax^b, a e^(bx), a sin(bx + c) + d, or the letters in the formula typed. */
  names?: string[]
  /** One standard uncertainty for each value in `c`, and how they vary together. Weighted: the error bars are taken at face value, never rescaled. Otherwise: from the scatter, SSR/(n − p), and missing when n = p, as nothing is left over to judge it by. */
  se?: number[]; cov?: number[][]
  /** Only when the error bars were used. `dof` is always the points less the values found. */
  weighted?: boolean; chi2?: number; dof?: number
  /** Why the error bars weren’t used, though asked for. */
  note?: string
  /** How far each point is above the curve, with its uncertainty in y once the one in x is carried through the slope (0 for none). */
  rest?: { x: number; y: number; s: number }[]
  expr?: Expr
}
/** `weighted` missing altogether means a graph saved before there was a choice: every point equal, with power and exponential curves fitted to the logs. */
export interface FitOptions { weighted?: boolean; formula?: string; guess?: Record<string, string> }
/** Its message is written for the person drawing the graph. */
export class FitError extends Error {}
export interface Gradients { best: number; max: number; min: number; dm: number; dc: number; lines: { m: number; c: number }[] }
export interface Graph { data: string; x: string; y: string; caption: string; label?: string; kind: Kind; bars: boolean; extremes: boolean; equation: boolean; zero: boolean; dx: string; dy: string; weighted?: boolean; residuals?: boolean; formula?: string; guess?: Record<string, string> }

const NUM = /^[+\-−]?(\d+([.,]\d+)?|[.,]\d+)([eE][+\-−]?\d+)?$/
const num = (s: string) => { const t = s.trim(); return NUM.test(t) ? Number(t.replace(/−/g, '-').replace(',', '.')) : NaN }
/** 1,5 2,7 is two numbers with decimal commas. */
export const apart = (l: string) => { const w = l.trim().split(/\s+/); return w.length > 1 && w.every((x) => NUM.test(x)) }
/** Read cells pasted from a spreadsheet, or typed with commas or spaces. Column headings are kept to name the axes. */
export function parseData(s: string): { points: Point[]; heads: string[]; bad: number[]; columns: number; odd?: string } {
  const lines = s.replace(/\r/g, '').split('\n').map((l, i) => ({ l: l.trim(), i: i + 1 })).filter((x) => x.l), points: Point[] = [], bad: number[] = []
  const tabs = lines.some((x) => x.l.includes('\t')), semi = lines.some((x) => x.l.includes(';'))
  const cut = (l: string) => (tabs ? l.split('\t') : semi ? l.split(';') : l.includes(',') && !apart(l) ? l.split(/\s*,\s*/) : l.split(/\s+/)).map((c) => c.trim())
  let heads: string[] = [], columns = 0, odd: string | undefined
  const grid = lines.map((x) => cut(x.l)), number = (c?: string) => Number.isFinite(readNumber(c ?? ''))
  if (grid.length && !number(grid[0][0]) && !number(grid[0][1])) { heads = grid.shift()!; lines.shift() }
  const all = grid.flat(), how = Array.from({ length: Math.max(0, ...grid.map((c) => c.length)) }, (_, j) => commas(grid.map((c) => c[j] ?? ''), all))
  lines.forEach(({ i }, k) => {
    const c = grid[k].map((x, j) => how[j](x)), two = c.slice(0, 4).find(twoWays), v = c.map((x) => (twoWays(x) ? NaN : readNumber(x)))
    if (two) { odd ??= two; bad.push(i); return }
    if (Number.isNaN(v[0]) || Number.isNaN(v[1] ?? NaN)) { bad.push(i); return }
    columns = Math.max(columns, c.length)
    const p: Point = { x: v[0], y: v[1] }
    // Three columns are x, y and the uncertainty in y. Four are x, y, and the uncertainties in x and y.
    if (c.length >= 4) { if (v[2] >= 0) p.dx = v[2]; if (v[3] >= 0) p.dy = v[3] } else if (c.length === 3 && v[2] >= 0) p.dy = v[2]
    points.push(p)
  })
  return { points, heads, bad, columns, ...(odd ? { odd } : {}) }
}

function solve(a: number[][], b: number[]): number[] | undefined {
  const n = b.length, m = a.map((r, i) => [...r, b[i]])
  for (let i = 0; i < n; i++) {
    let p = i; for (let j = i + 1; j < n; j++) if (Math.abs(m[j][i]) > Math.abs(m[p][i])) p = j
    if (Math.abs(m[p][i]) < 1e-12) return
    ;[m[i], m[p]] = [m[p], m[i]]
    for (let j = 0; j < n; j++) if (j !== i) { const k = m[j][i] / m[i][i]; for (let q = i; q <= n; q++) m[j][q] -= k * m[i][q] }
  }
  return m.map((r, i) => r[n] / r[i])
}
/** Least squares for a straight line or a quadratic, with the inverse matrix its uncertainties come from. */
function poly(p: Point[], deg: number, w = p.map(() => 1)): { c: number[]; inv: number[][] } | undefined {
  if (new Set(p.map((q) => q.x)).size <= deg) return
  // Centre and scale first, so that large x values don't lose precision.
  const mean = p.reduce((a, q) => a + q.x, 0) / p.length, k = Math.max(...p.map((q) => Math.abs(q.x - mean))) || 1
  const u = p.map((q) => (q.x - mean) / k), sum = (f: (i: number) => number) => u.reduce((a, _x, i) => a + w[i] * f(i), 0), row = Array.from({ length: deg + 1 }, (_, i) => i)
  const m = row.map((i) => row.map((j) => sum((q) => u[q] ** (i + j)))), c = solve(m, row.map((i) => sum((q) => u[q] ** i * p[q].y))), inv = row.map((i) => solve(m, row.map((j) => +(i === j))))
  if (!c || inv.some((r) => !r)) return
  // Back to plain x. The matrix goes through the same change of variables.
  const t = deg === 1 ? [[1, -mean / k], [0, 1 / k]] : [[1, -mean / k, (mean / k) ** 2], [0, 1 / k, (-2 * mean) / k ** 2], [0, 0, 1 / k ** 2]]
  const back = t.map((a) => t.map((b) => a.reduce((x, ai, i) => x + b.reduce((y, bj, j) => y + ai * inv[i]![j] * bj, 0), 0)))
  if (deg === 1) return { c: [c[0] - (c[1] * mean) / k, c[1] / k], inv: back }
  const a2 = c[2] / k ** 2, a1 = c[1] / k
  return { c: [c[0] - a1 * mean + a2 * mean ** 2, a1 - 2 * a2 * mean, a2], inv: back }
}

// ---------- curves of any shape ----------
type Fast = (v: number[]) => number // v is x, then each value being found
interface Model { expr: Expr; names: string[]; f: Fast; slope: Fast; grad: Fast[] }
const FORMS: Partial<Record<Kind, [string, string[]]>> = { linear: ['m x + c', ['c', 'm']], quadratic: ['a x^2 + b x + c', ['c', 'b', 'a']], power: ['a x^b', ['a', 'b']], exponential: ['a e^(b x)', ['a', 'b']], sine: ['a sin(b x + c) + d', ['a', 'b', 'c', 'd']] }
const dot = (a: number[], b: number[]) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }, len = (a: number[]) => Math.sqrt(dot(a, a))

/** A search works the formula out many thousands of times, so turn it into plain functions once. */
function compile(e: Expr, names: string[]): Fast {
  if (e.t === 'v') { const i = names.indexOf(e.name); return (v) => v[i] }
  if (!('a' in e)) { const k = evaluate(e, {}); return () => k }
  const a = compile(e.a, names)
  if (e.t === 'neg') return (v) => -a(v)
  if (e.t === 'f') { const g = Math[({ ln: 'log', log: 'log10' }[e.name as string] ?? e.name) as 'sin']; return (v) => g(a(v)) }
  const b = compile(e.b, names)
  return e.t === '+' ? (v) => a(v) + b(v) : e.t === '-' ? (v) => a(v) - b(v) : e.t === '*' ? (v) => a(v) * b(v) : e.t === '/' ? (v) => a(v) / b(v) : (v) => a(v) ** b(v)
}
/** The letters to find in a typed formula. Throws an ExprError or FitError that says what to change. */
export function read(formula: string): { expr: Expr; names: string[] } {
  const src = formula.replace(/^\s*(y|f\s*\(\s*x\s*\))\s*=/i, '')
  // x0 and x_0 are names of their own, and not x times nought.
  const expr = parse(src, { single: true, names: ['x', ...new Set(src.match(/x(?:_[A-Za-z0-9]+|\d+)/g) ?? [])] }), all = variables(expr), names = all.filter((v) => v !== 'x'), odd = names.find((v) => !/^[A-Za-z]/.test(v))
  if (odd) throw new FitError(`Photon can’t tell what “${odd}” means there. Use single letters for the values to find.`)
  if (!names.length) throw new FitError('Put a letter where Photon should find a number, such as a in a x^2.')
  if (!all.includes('x') && names.length > 1) throw new FitError('Use x for the quantity along the bottom of the graph.')
  if (names.length > 8) throw new FitError('That’s too many letters to find at once. Use eight or fewer.')
  return { expr, names }
}
function model(kind: Kind, formula = ''): Model {
  const [src, order] = FORMS[kind] ?? [], { expr, names } = src ? { expr: parse(src, { single: true, names: ['x'] }), names: order! } : read(formula), v = ['x', ...names]
  return { expr, names, f: compile(expr, v), slope: compile(diff(expr, 'x'), v), grad: names.map((n) => compile(diff(expr, n), v)) }
}
/** How fast the curve moves as one value changes. At an edge, such as x = 0 in a power law, the formula for that can fail where the curve itself is fine, so measure it there. */
function part(m: Model, j: number, v: number[]): number {
  const g = m.grad[j](v)
  if (Number.isFinite(g)) return g
  const h = 1e-6 * (Math.abs(v[j + 1]) || 1), at = (d: number) => m.f(v.map((k, i) => (i === j + 1 ? k + d : k))), here = m.f(v), up = at(h), down = at(-h)
  return [(up - down) / (2 * h), (up - here) / h, (here - down) / h].find(Number.isFinite) ?? 0
}
const jacobian = (m: Model, p: Point[], w: number[], c: number[]) => m.names.map((_n, j) => p.map((q, i) => w[i] * part(m, j, [q.x, ...c])))

/** Least squares by making the columns square to each other, which keeps twice the digits that multiplying the matrix by itself would. `weak` lists columns the earlier ones already explain. */
function ortho(cols: number[][], b: number[]) {
  const q = cols.map((c) => [...c]), y = [...b], n = q.length, r = q.map(() => Array<number>(n).fill(0)), z = Array<number>(n).fill(0), size = q.map(len), weak: number[] = [], least = Array<number>(n).fill(0)
  for (let i = 0; i < n; i++) {
    const k = len(q[i]), qi = q[i]; least[i] = size[i] ? k / size[i] : 0
    if (!(least[i] > 1e-12)) { weak.push(i); qi.fill(0); continue }
    r[i][i] = k; for (let t = 0; t < qi.length; t++) qi[t] /= k
    for (let j = i + 1; j < n; j++) { const d = dot(qi, q[j]), qj = q[j]; r[i][j] = d; for (let t = 0; t < qj.length; t++) qj[t] -= d * qi[t] }
    z[i] = dot(qi, y); for (let t = 0; t < y.length; t++) y[t] -= z[i] * qi[t]
  }
  return { r, z, left: dot(y, y), weak, least, size }
}
const back = (r: number[][], z: number[]) => { const x = z.map(() => 0); for (let i = z.length - 1; i >= 0; i--) { let s = z[i]; for (let j = i + 1; j < z.length; j++) s -= r[i][j] * x[j]; x[i] = r[i][i] ? s / r[i][i] : 0 } return x }

interface Found { c: number[]; cost: number; ok: boolean }
/** Levenberg–Marquardt: a careful downhill walk from one starting guess. `w` is 1/σ for each point. Each value is stepped in units of how much it matters to the curve, so nothing depends on the units chosen. */
function settle(m: Model, p: Point[], w: number[], from: number[], most = 300): Found | undefined {
  const gap = (c: number[]) => p.map((q, i) => w[i] * (q.y - m.f([q.x, ...c]))), scale = len(p.map((q, i) => w[i] * q.y)) || 1, D = from.map(() => 0), none = from.map(() => 0)
  let c = from, r = gap(c), cost = dot(r, r), lam = 1e-3
  if (!Number.isFinite(cost)) return
  for (let k = 0; k < most; k++) {
    const J = jacobian(m, p, w, c)
    J.forEach((col, j) => { D[j] = Math.max(D[j], len(col)) })
    let moved = 0
    for (; lam < 1e24; lam *= 8) {
      const t = ortho(J.map((col, j) => [...col, ...D.map((d, i) => (i === j ? Math.sqrt(lam) * (d || 1) : 0))]), [...r, ...none]), step = back(t.r, t.z), next = c.map((v, j) => v + step[j]), g = gap(next), now = dot(g, g), size = Math.max(...step.map((s, j) => Math.abs(s) * D[j])) / scale
      if (now <= cost) { moved = size; c = next; r = g; cost = now; lam = Math.max(lam / 10, 1e-14); break }
      if (size < 1e-13) break
    }
    if (!(moved > 1e-13)) break
    lam = Math.min(lam, 1e12)
  }
  // Settled when what's left over is square to every direction the curve could still move in, or there's nothing left over.
  return { c, cost, ok: c.every(Number.isFinite) && (cost <= 1e-22 * scale ** 2 || len(ortho(jacobian(m, p, w, c), r).z) <= 1e-5 * Math.sqrt(cost)) }
}

const thin = <T,>(a: T[], n: number) => (a.length <= n ? a : Array.from({ length: n }, (_, i) => a[Math.round((i * (a.length - 1)) / (n - 1))]))
const sorted = (p: Point[]) => [...p].sort((a, b) => a.x - b.x)
/** The likeliest frequencies (radians per unit of x), best first. At each one, the height, phase and middle of the wave follow exactly, so only the frequency needs a search. It stops where waves would be too quick for the points to show. */
function waves(all: Point[], top: number): { b: number; c: number[] }[] {
  const p = thin(sorted(all), 400), x0 = p.reduce((a, q) => a + q.x, 0) / p.length, T = p.at(-1)!.x - p[0].x, n = new Set(p.map((q) => q.x)).size, y = p.map((q) => q.y)
  const at = (b: number) => { const t = ortho([p.map(() => 1), p.map((q) => Math.sin(b * (q.x - x0))), p.map((q) => Math.cos(b * (q.x - x0)))], y), [d, s, c] = back(t.r, t.z); return { b, left: t.left, c: [Math.hypot(s, c), b, Math.atan2(c, s) - b * x0, d] } }
  const step = Math.PI / (4 * T), many = Math.max(8, Math.min(1000, Math.floor((4 * (n - 1) * 0.98)))), grid = Array.from({ length: many }, (_, i) => at(step * (i + 1)))
  return grid.filter((g, i) => g.left <= (grid[i - 1]?.left ?? Infinity) && g.left <= (grid[i + 1]?.left ?? Infinity)).sort((a, b) => a.left - b.left).slice(0, top)
}
/** A sine can be written many ways. Keep to a height and frequency above zero, and a phase from −π to π. */
function tidy([a, b, c, d]: number[]) {
  if (b < 0) [a, b, c] = [-a, -b, -c]
  if (a < 0) { a = -a; c += Math.PI }
  c -= 2 * Math.PI * Math.round(c / (2 * Math.PI))
  return [a, b, c <= -Math.PI ? c + 2 * Math.PI : c, d]
}
/** The same numbers every time, so that a graph comes out the same whenever it's drawn. */
const dice = () => { let s = 0x9e3779b9; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 } }
/** Starting guesses for any formula. Values that only multiply something follow exactly from the rest, so the search is over the others: sizes that suit the data, and places on it such as its highest point. */
function starts(m: Model, all: Point[], w: number[], fixed: (number | undefined)[]): number[][] {
  const order = all.map((q, i) => ({ q, w: w[i] })).sort((a, b) => a.q.x - b.q.x), few = thin(order, 48), p = few.map((k) => k.q), ws = few.map((k) => k.w), xs = p.map((q) => q.x), ys = p.map((q) => q.y)
  const d = m.names.map((n) => variables(diff(m.expr, n))), easy: number[] = []
  m.names.forEach((n, j) => { if (fixed[j] === undefined && !d[j].includes(n) && easy.every((k) => !d[j].includes(m.names[k]) && !d[k].includes(n))) easy.push(j) })
  const hard = m.names.map((_, j) => j).filter((j) => fixed[j] === undefined && !easy.includes(j))
  const fill = (v: number[]): { c: number[]; cost: number } => {
    const c = m.names.map((_, j) => fixed[j] ?? 0); hard.forEach((j, i) => { c[j] = v[i] })
    const b = p.map((q, i) => ws[i] * (q.y - m.f([q.x, ...c])))
    if (!easy.length) return { c, cost: dot(b, b) }
    const t = ortho(easy.map((j) => p.map((q, i) => ws[i] * m.grad[j]([q.x, ...c]))), b), got = back(t.r, t.z)
    easy.forEach((j, i) => { c[j] = got[i] })
    return { c, cost: t.left }
  }
  if (!hard.length) return [fill([]).c]
  const X = Math.max(...xs.map(Math.abs)), R = xs.at(-1)! - xs[0], Y = Math.max(...ys.map(Math.abs)), lo = Math.min(...ys), hi = Math.max(...ys), wavy = /"(sin|cos|tan)"/.test(JSON.stringify(m.expr)), tau = 2 * Math.PI
  const near = (v: number) => xs[ys.reduce((b, y, i) => (Math.abs(y - v) < Math.abs(ys[b] - v) ? i : b), 0)], sizes = [1, 1 / R, R, 1 / X, X, Y, 1 / Y, Y / R, R / Y, 1 / (R * Y), Y * Y, (Y * Y) / R].filter((v) => v > 0 && Number.isFinite(v))
  const marks = [near(hi), near(lo), near((hi + lo) / 2), (xs[0] + xs.at(-1)!) / 2, xs[0], xs.at(-1)!, ...(wavy ? [0, Math.PI / 4, Math.PI / 2, -Math.PI / 2, -Math.PI / 4, Math.PI, ...waves(all, 3).flatMap(({ b }, i) => [b, b / tau, tau / b, 1 / b].flatMap((v) => (i ? [v] : [v, v, v])))] : [])]
  const rand = dice(), draw = () => (rand() < 0.45 ? marks[Math.floor(rand() * marks.length)] : (rand() < 0.7 ? 1 : -1) * sizes[Math.floor(rand() * sizes.length)] * 10 ** (3 * rand() - 1.5))
  const tries = hard.length === 1 ? [...new Set([...marks, ...sizes.flatMap((s) => Array.from({ length: 41 }, (_, i) => s * 10 ** (i / 8 - 2.5))).flatMap((v) => [v, -v])].map((v) => +v.toPrecision(2)))].map((v) => [v]) : Array.from({ length: 1500 }, () => hard.map(draw))
  const good = tries.map((v) => ({ v, ...fill(v) })).filter((t) => Number.isFinite(t.cost) && t.c.every(Number.isFinite)).sort((a, b) => a.cost - b.cost), out: typeof good = []
  for (const g of good) { if (out.length === 14) break; if (!out.some((o) => o.v.every((v, i) => Math.abs(v - g.v[i]) <= 0.15 * Math.max(Math.abs(v), Math.abs(g.v[i]))))) out.push(g) }
  return out.map((o) => o.c)
}
const VAGUE = 'These points don’t settle on one curve of this kind. Try another kind, or add more points.'
const STUCK = 'Photon couldn’t settle on values for this formula. Type a rough starting value for each letter, or try a simpler formula.'
/** Nothing worked at all. Is there one point where the formula never has a value, such as ln(x) at x = 0? */
function stuck(m: Model, kind: Kind, p: Point[]): string {
  if (kind !== 'custom') return VAGUE
  const rand = dice(), tries = Array.from({ length: 300 }, () => m.names.map(() => (rand() < 0.5 ? 1 : -1) * 10 ** (4 * rand() - 2))), bad = p.find((q) => !tries.some((c) => Number.isFinite(m.f([q.x, ...c]))))
  return bad ? `Your formula has no value at x = ${+bad.x.toPrecision(4)}. Take that point out, or change the formula.` : STUCK
}
/** The best of many starting guesses. */
function search(m: Model, kind: Kind, p: Point[], w: number[], fixed: (number | undefined)[]): Found {
  const from = kind === 'sine' ? waves(p, 8).map((k) => k.c) : starts(m, p, w, fixed), neat = kind === 'sine' ? tidy : (c: number[]) => c
  const order = p.map((_, i) => i).sort((a, b) => p[a].x - p[b].x), few = thin(order, kind === 'sine' ? 400 : 60), q = few.map((i) => p[i]), qw = few.map((i) => w[i]), scale = dot(p.map((k, i) => (w[i] * k.y) ** 2), p.map(() => 1))
  let got = from.map((c) => settle(m, q, qw, c, 120)).filter((r): r is Found => !!r).sort((a, b) => a.cost - b.cost)
  if (got.length > 4 || few.length < p.length || got.some((r) => !r.ok)) got = got.slice(0, 5).filter((r, i) => i < 2 || r.cost <= 4 * got[0].cost).map((r) => settle(m, p, w, r.c, 600)).filter((r): r is Found => !!r)
  if (!got.length) throw new FitError(stuck(m, kind, p))
  const ok = got.filter((r) => r.ok).map((r) => ({ ...r, c: neat(r.c) })), best = Math.min(...ok.map((r) => r.cost))
  if (!ok.length) throw new FitError(kind !== 'custom' ? VAGUE : fixed.some((v) => v !== undefined) ? 'Photon couldn’t settle from those starting values. Try others, or clear the boxes.' : STUCK)
  // Equally good answers, such as a sine with its height flipped, come down to the plainest one.
  const plain = (c: number[]) => (kind === 'sine' ? c[1] : c.filter((v) => v < 0).length * 1e9 + c.reduce((a, v) => a + Math.abs(v), 0))
  return ok.filter((r) => r.cost <= best * (1 + 1e-9) + 1e-20 * scale).sort((a, b) => plain(a.c) - plain(b.c))[0]
}
/** The inverse of JᵀJ, or a plain message when the points can't tell some of the values apart. */
function inverse(m: Model, kind: Kind, p: Point[], w: number[], c: number[]): number[][] {
  const { r, least, size } = ortho(jacobian(m, p, w, c), p.map(() => 0)), j = least.findIndex((v) => v < 1e-9)
  if (j >= 0 && kind !== 'custom') throw new FitError(VAGUE)
  if (j >= 0) {
    const mix = size[j] ? back(r.slice(0, j).map((x) => x.slice(0, j)), r.slice(0, j).map((x) => x[j])).map((v, i) => Math.abs(v) * size[i] > 0.01 * size[j]) : [], who = [...m.names.slice(0, j).filter((_, i) => mix[i]), m.names[j]]
    throw new FitError(who.length > 1 ? `More than one set of values fits equally well, so ${who.slice(0, -1).join(', ')} and ${who.at(-1)} can’t be told apart. Use fewer letters, or add more points.` : `Changing ${who[0]} makes no difference to the curve at your points, so it can’t be found. Leave it out, or add more points.`)
  }
  const cols = m.names.map((_, i) => back(r, m.names.map((_x, k) => +(i === k))))
  return m.names.map((_, i) => m.names.map((_x, k) => cols.reduce((a, col) => a + col[i] * col[k], 0)))
}
/** The uncertainty in y at each point with the one in x carried through the slope: σ² = σy² + (f′(x) σx)². Nought if there's none, or where the curve is so flat that an uncertainty in x alone says nothing. */
const spread = (m: Model, p: Point[], c: number[]) => p.map((q) => {
  const dx = q.dx ?? 0, dy = q.dy ?? 0
  if (!dx) return dy
  const here = m.f([q.x, ...c]), move = Math.max(0, ...[dx, -dx].map((h) => Math.abs(m.f([q.x + h, ...c]) - here)).filter(Number.isFinite)), s = Math.abs(m.slope([q.x, ...c]) * dx), t = Number.isFinite(s) ? s : move
  return !dy && t < move / 2 ? 0 : Math.hypot(dy, t)
})
const bare = (q: Point) => !((q.dx ?? 0) > 0 || (q.dy ?? 0) > 0)

/** Fit a line or curve, or say in plain words why it can't be done. */
export function work(p: Point[], kind: Kind, o: FitOptions = {}): { fit?: Fit; why: string } {
  if (kind === 'none') return { why: '' }
  try { return { fit: make(p, kind, o), why: '' } } catch (e) { if (e instanceof FitError || e instanceof ExprError) return { why: e.message }; throw e }
}
export const fit = (p: Point[], kind: Kind, o?: FitOptions): Fit | undefined => work(p, kind, o).fit
function make(p: Point[], kind: Kind, o: FitOptions): Fit {
  const logs = o.weighted === undefined && (kind === 'power' || kind === 'exponential'), deg = kind === 'linear' ? 1 : kind === 'quadratic' ? 2 : 0, m = model(kind, o.formula), n = m.names.length
  if (logs && p.some((q) => q.y <= 0 || (kind === 'power' && q.x <= 0))) throw new FitError(kind === 'power' ? 'A power law needs every x and y to be above zero.' : 'An exponential curve needs every y to be above zero.')
  if (kind === 'power' && p.some((q) => q.x < 0)) throw new FitError('A power law can’t have an x below zero. Take those points out, or try another curve.')
  const many = new Set(p.map((q) => q.x)).size, short = () => new FitError(deg || logs ? 'That line needs more points with different x values.' : `There ${n === 1 ? 'is 1 value' : `are ${n} values`} to find (${m.names.join(', ')}), so this needs at least ${n} points with different x values. You have ${many}.`)
  if (many < (m.expr.t === 'v' ? 1 : n)) throw short()
  const fixed = m.names.map((k) => { const s = kind === 'custom' ? o.guess?.[k]?.trim() : ''; if (!s) return undefined; const v = num(s); if (Number.isNaN(v)) throw new FitError(`The starting value for ${k} isn’t a number.`); return v })

  const lost = p.filter(bare).length, asked = !!o.weighted && lost < p.length
  let c: number[], inv: number[][], sig: number[] | undefined, note: string | undefined
  /** With every σ given, from scratch or from an answer that's already close. */
  const solved = (s: number[] | undefined, from?: number[]): { c: number[]; inv: number[][] } => {
    if (logs) { const l = poly(p.map((q) => ({ x: kind === 'power' ? Math.log(q.x) : q.x, y: Math.log(q.y) })), 1); if (!l) throw short(); const a = Math.exp(l.c[0]); return { c: [a, l.c[1]], inv: [[l.inv[0][0] * a * a, l.inv[0][1] * a], [l.inv[1][0] * a, l.inv[1][1]]] } }
    const k = s ? Math.max(...s) : 1, w = p.map((_, i) => k / (s?.[i] ?? 1)) // so that tiny or huge uncertainties don't upset the sums
    if (deg) { const r = poly(p, deg, w.map((v) => v * v)); if (!r) throw short(); return { c: r.c, inv: r.inv.map((x) => x.map((v) => v * k * k)) } }
    const r = from ? settle(m, p, w, from) : search(m, kind, p, w, fixed)
    if (!r?.ok) throw new FitError(kind === 'custom' ? STUCK : VAGUE)
    const at = kind === 'sine' ? tidy(r.c) : r.c
    if (kind === 'sine' && at[0] < 1e-9 * Math.max(...p.map((q) => Math.abs(q.y)))) throw new FitError(VAGUE) // flat points hold no wave
    return { c: at, inv: inverse(m, kind, p, w, at).map((x) => x.map((v) => v * k * k)) }
  }
  const even = () => { const r = solved(undefined); c = r.c; inv = r.inv; sig = undefined }
  if (!asked || lost) { even(); if (asked) note = `${lost} of your points ${lost === 1 ? 'has' : 'have'} no error bar, or one of zero, so for now every point counts the same.` }
  else {
    const tall = p.every((q) => (q.dy ?? 0) > 0) ? p.map((q) => q.dy!) : undefined, first = solved(tall)
    c = first.c; inv = first.inv; sig = tall
    if (p.some((q) => (q.dx ?? 0) > 0)) for (let k = 0, was: number[] | undefined; ; k++) {
      // The slope depends on the curve, and the curve on the slope, so go round until neither moves.
      const s = spread(m, p, c), use = was && k > 8 ? s.map((v, i) => Math.sqrt((v * v + was![i] ** 2) / 2)) : s
      if (use.some((v) => !(v > 0 && Number.isFinite(v)))) { even(); note = 'The curve is almost flat at some points, where an error bar in x says nothing about y. Add an uncertainty in y to use the error bars. For now every point counts the same.'; break }
      let r: ReturnType<typeof solved> | undefined
      try { if (k < 200) r = solved(use, c) } catch (e) { if (!(e instanceof FitError)) throw e }
      if (!r) { even(); note = 'The curve doesn’t settle with error bars this wide, so for now every point counts the same.'; break }
      const still = r.c.every((v, j) => Math.abs(v - c[j]) <= 1e-6 * Math.sqrt(r!.inv[j][j])); c = r.c; inv = r.inv; sig = was = use
      if (still) break
    }
  }
  if (c!.some((k) => !Number.isFinite(k))) throw new FitError('These numbers are too large or too small to fit. Try different units.')
  const k = c!, at = kind === 'linear' || kind === 'quadratic' ? (x: number) => k.reduce((a, v, i) => a + v * x ** i, 0) : kind === 'power' ? (x: number) => k[0] * x ** k[1] : kind === 'exponential' ? (x: number) => k[0] * Math.exp(k[1] * x) : (x: number) => m.f([x, ...k])
  const w = p.map((_, i) => (sig ? 1 / sig[i] ** 2 : 1)), sum = (f: (q: Point) => number) => p.reduce((a, q, i) => a + w[i] * f(q), 0), mean = sum((q) => q.y) / (sig ? w.reduce((a, v) => a + v, 0) : p.length), all = sum((q) => (q.y - mean) ** 2), left = sum((q) => (q.y - at(q.x)) ** 2), dof = p.length - n
  const ln = logs ? p.reduce((a, q) => a + (Math.log(q.y) - Math.log(at(q.x))) ** 2, 0) : left, s2 = sig ? 1 : dof > 0 ? ln / dof : undefined, cov = s2 === undefined ? undefined : inv!.map((r) => r.map((v) => v * s2)), bars = spread(m, p, k)
  return { kind, c: k, at, r2: all ? 1 - left / all : 1, names: m.names, dof, expr: m.expr, rest: p.map((q, i) => ({ x: q.x, y: q.y - at(q.x), s: bars[i] })), ...(cov ? { cov, se: cov.map((r, i) => Math.sqrt(r[i])) } : {}), ...(sig ? { weighted: true, chi2: left } : {}), ...(note ? { note } : {}) }
}
/** What chi squared says, in words. It is unusual when fewer than about 1 fit in 40 would come out so far from the number of degrees of freedom (Wilson and Hilferty's rule). */
export function verdict(f: Fit): { level: 'low' | 'fine' | 'high' | 'none'; text: string } | undefined {
  if (!f.weighted || f.chi2 === undefined) return
  const n = f.dof!, line = f.kind === 'linear' ? 'line' : 'curve'
  if (n < 1) return { level: 'none', text: `There are only as many points as values to find, so the ${line} goes through them whatever they are. Add more points to test it.` }
  const v = 2 / (9 * n), z = ((f.chi2 / n) ** (1 / 3) - 1 + v) / Math.sqrt(v)
  if (z > 1.96) return { level: 'high', text: `The points miss the ${line} by more than their error bars explain. Either the error bars are too small, or this isn’t the right kind of ${line}.` }
  if (z < -1.96) return { level: 'low', text: `The points are closer to the ${line} than their error bars suggest. The error bars may be too big.` }
  return { level: 'fine', text: `The points miss the ${line} by about as much as their error bars say they should.` }
}
/** The steepest and shallowest lines through the error bars of the first and last points, the way it's done in IB sciences. */
export function gradients(points: Point[]): Gradients | undefined {
  const p = [...points].sort((a, b) => a.x - b.x), a = p[0], b = p.at(-1), f = fit(p, 'linear')
  if (!a || !b || !f || p.length < 3 || !p.some((q) => q.dx || q.dy)) return
  const line = (x1: number, y1: number, x2: number, y2: number) => { const m = (y2 - y1) / (x2 - x1); return { m, c: y1 - m * x1 } }
  const s = f.c[1] >= 0 ? 1 : -1, ax = a.dx ?? 0, ay = a.dy ?? 0, bx = b.dx ?? 0, by = b.dy ?? 0
  if (b.x - bx <= a.x + ax) return
  const steep = line(a.x + ax, a.y - s * ay, b.x - bx, b.y + s * by), flat = line(a.x - ax, a.y + s * ay, b.x + bx, b.y - s * by)
  return { best: f.c[1], max: Math.max(steep.m, flat.m), min: Math.min(steep.m, flat.m), dm: Math.abs(steep.m - flat.m) / 2, dc: Math.abs(steep.c - flat.c) / 2, lines: [steep, flat] }
}

const SUP: Record<string, string> = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' }
const sci = (v: number, digits: number, tex: boolean) => { const [m, e] = v.toExponential(digits).split('e'); return tex ? `${m} \\times 10^{${+e}}` : `${m} × 10${[...String(+e)].map((c) => SUP[c]).join('')}` }
export function show(v: number, tex = false, digits = 3): string {
  if (!v) return '0'
  const e = Math.floor(Math.log10(Math.abs(v)))
  return e < -3 || e > 4 ? sci(v, digits - 1, tex) : v.toFixed(Math.max(0, digits - 1 - e))
}
/** A value with its uncertainty: one significant figure on the uncertainty, and the value rounded to match. */
export function plusMinus(v: number, d: number, tex = false): string {
  if (!(d > 0)) return show(v, tex)
  let e = Math.floor(Math.log10(d)); if (Math.round(d / 10 ** e) === 10) e++
  const pm = tex ? '\\pm' : '±', top = Math.floor(Math.log10(Math.max(Math.abs(v), d)))
  if (top < -3 || top > 4) { const k = 10 ** top, n = Math.max(0, top - e); return `(${(v / k).toFixed(n)} ${pm} ${(d / k).toFixed(n)})${tex ? ` \\times 10^{${top}}` : ` × 10${[...String(top)].map((c) => SUP[c]).join('')}`}` }
  const r = (x: number) => (e > 0 ? String(Math.round(x / 10 ** e) * 10 ** e) : x.toFixed(-e))
  return `${r(v)} ${pm} ${r(d)}`
}
/** The typed formula with its letters swapped for numbers, and minus signs moved to where a person would write them. */
function filled(f: Fit): Expr {
  const at = (v: number): Expr => { const e = v ? Math.floor(Math.log10(v)) : 0; return { t: 'n', v, s: e < -3 || e > 4 ? v.toExponential(2) : show(v) } }
  const go = (e: Expr): [boolean, Expr] => {
    if (e.t === 'v') { const i = f.names!.indexOf(e.name); return i < 0 ? [false, e] : [f.c[i] < 0, at(Math.abs(f.c[i]))] }
    if (e.t === 'neg') { const [s, a] = go(e.a); return [!s, a] }
    if (!('a' in e)) return [false, e]
    const [s, a] = go(e.a), whole = (x: boolean, y: Expr): Expr => (x ? { t: 'neg', a: y } : y)
    if (e.t === 'f') return [false, { ...e, a: whole(s, a) }]
    const [r, b] = go(e.b)
    if (e.t === '*' || e.t === '/') return [s !== r, { t: e.t, a, b }]
    if (e.t === '^') return [false, { t: '^', a: whole(s, a), b: whole(r, b) }]
    return [false, { t: (e.t === '-') === r ? '+' : '-', a: whole(s, a), b }]
  }
  const [s, e] = go(f.expr!)
  return s ? { t: 'neg', a: e } : e
}
export function equation(f: Fit, tex = false): string {
  const n = (v: number) => show(v, tex), plus = (v: number, t: string) => `${v < 0 ? (tex ? ' - ' : ' − ') : ' + '}${n(Math.abs(v))}${t}`
  if (f.kind === 'linear') return `y = ${n(f.c[1])}x${plus(f.c[0], '')}`
  if (f.kind === 'quadratic') return `y = ${n(f.c[2])}x${tex ? '^2' : '²'}${plus(f.c[1], 'x')}${plus(f.c[0], '')}`
  if (f.kind === 'sine') return `y = ${n(f.c[0])}${tex ? '\\,\\sin(' : ' sin('}${n(f.c[1])}x${plus(f.c[2], ')')}${plus(f.c[3], '')}`
  if (f.kind === 'custom') return tex ? `y = ${toTex(filled(f))}` : `y = ${f.names!.map((k, i) => `${i ? '' : 'f(x), where '}${k} = ${n(f.c[i])}`).join(', ')}`
  const p = f.kind === 'power' ? n(f.c[1]) : `${n(f.c[1])}x`
  return tex ? (f.kind === 'power' ? `y = ${n(f.c[0])}\\,x^{${p}}` : `y = ${n(f.c[0])}\\,e^{${p}}`) : `y = ${n(f.c[0])}${f.kind === 'power' ? ` x^(${p})` : ` e^(${p})`}`
}
export function withUncertainty(g: Graph, points: Point[]): Point[] {
  const dx = num(g.dx || ''), dy = num(g.dy || '')
  return points.map((p) => ({ ...p, dx: p.dx ?? (dx > 0 ? dx : undefined), dy: p.dy ?? (dy > 0 ? dy : undefined) }))
}
/** Room around the points, so nothing sits on the edge. */
export function range(p: Point[], zero: boolean): [number, number, number, number] {
  const pad = (a: number, b: number): [number, number] => { const g = (b - a || Math.abs(b) || 1) * 0.07; return [zero && a >= 0 ? 0 : a - g, zero && b <= 0 ? 0 : b + g] }
  const [x0, x1] = pad(Math.min(...p.map((q) => q.x - (q.dx ?? 0)), ...(zero ? [0] : [])), Math.max(...p.map((q) => q.x + (q.dx ?? 0)), ...(zero ? [0] : [])))
  const [y0, y1] = pad(Math.min(...p.map((q) => q.y - (q.dy ?? 0)), ...(zero ? [0] : [])), Math.max(...p.map((q) => q.y + (q.dy ?? 0)), ...(zero ? [0] : [])))
  return [x0, x1, y0, y1]
}
/** A wave or a typed formula as joined-up points, close together only where it bends, and broken where it has no value. */
export function trail(f: Fit, [x0, x1, y0, y1]: [number, number, number, number]): [number, number][][] {
  const H = y1 - y0, n = Math.min(6000, Math.max(800, f.kind === 'sine' ? Math.ceil(((x1 - x0) * f.c[1]) / 0.15) : 0)), runs: [number, number][][] = [[]]
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n, y = f.at(x), run = runs.at(-1)!, was = run.at(-1)
    if (!Number.isFinite(y)) { if (run.length) runs.push([]); continue }
    const at: [number, number] = [x, Math.min(y1 + 2 * H, Math.max(y0 - 2 * H, y))]
    // From off the top to off the bottom in one step is a gap in the curve, not part of it.
    if (was && ((was[1] > y1 && at[1] < y0) || (was[1] < y0 && at[1] > y1))) runs.push([at]); else run.push(at)
  }
  const less = (r: [number, number][]): [number, number][] => {
    const a = r[0], b = r.at(-1)!; let far = 0, k = 0
    for (let i = 1; i < r.length - 1; i++) { const d = Math.abs(r[i][1] - a[1] - ((b[1] - a[1]) * (r[i][0] - a[0])) / (b[0] - a[0])) / H; if (d > far) { far = d; k = i } }
    return far > 0.002 ? [...less(r.slice(0, k + 1)).slice(0, -1), ...less(r.slice(k))] : [a, b]
  }
  return runs.filter((r) => r.length > 1).map(less)
}
/** The residual plot's heights, the same above and below nought. */
export function restRange(f: Fit, bars: boolean, [, , y0, y1]: [number, number, number, number]): number {
  const top = Math.max(...f.rest!.map((q) => Math.abs(q.y) + (bars ? q.s : 0)))
  return top > 1e-9 * (y1 - y0) ? top * 1.15 : (y1 - y0) / 50
}
/** “Residual”, with the same unit as the axis it belongs to. */
export function restName(y: string): string {
  const b = /\s(\([^()]*\))\s*$/.exec(y)?.[1], s = /\/\s*([^/]+?)\s*$/.exec(y)?.[1]
  if (b) return `Residual ${b}`
  try { if (s) { parseUnit(s.replace(/[${}]/g, '')); return `Residual / ${s}` } } catch {}
  return 'Residual'
}
/** Left alone, LaTeX writes 2001 to 2003 as 2,001 2,001.2 2,001.4 on top of each other, and 101325 to 101500 as 1.01 every time. */
export function ticks(a: 'x' | 'y', lo: number, hi: number, labels = true): string {
  const top = Math.max(Math.abs(lo), Math.abs(hi)), gap = hi - lo
  if (!(top >= 0.01 && top < 1e7 && gap < 0.05 * top && gap > 1e-4 * top)) return ''
  const most = gap / 2.2, k = 10 ** Math.floor(Math.log10(most * 1.001)), step = k * [5, 2, 1].find((m) => m * k <= most * 1.001)!, places = Math.max(0, -Math.floor(Math.log10(step * 1.0001)))
  return `, ${a}tick distance=${+step.toPrecision(3)}${labels ? `, scaled ${a} ticks=false, ${a}ticklabel style={/pgf/number format/.cd, fixed, precision=${places}, 1000 sep={}}` : ''}`
}
export const MARK = '% Photon graph: '
export function graphTex(g: Graph, safe: (s: string) => string, label: string): string {
  const p = withUncertainty(g, parseData(g.data).points), f = fit(p, g.kind, g), ex = g.extremes && g.kind === 'linear' ? gradients(p) : undefined, box = range(p, g.zero), [x0, x1, y0, y1] = box
  const n = (v: number) => String(+v.toPrecision(7)), dx = g.bars && p.some((q) => q.dx), dy = g.bars && p.some((q) => q.dy), free = g.kind === 'sine' || g.kind === 'custom', rest = g.residuals && f
  const from = g.kind === 'power' ? Math.max(x0, Math.min(...p.map((q) => q.x)) / 4) : x0, pairs = (r: [number, number][]) => r.map(([x, y]) => `(${n(x)}, ${n(y)})`).join(' ')
  const curves = !f || g.kind === 'linear' ? [] : free ? trail(f, box).map(pairs) : [pairs(Array.from({ length: 41 }, (_, i) => { const x = from + ((x1 - from) * i) / 40; return [x, f.at(x)] }))]
  const line = (m: number, c: number) => `coordinates {(${n(x0)}, ${n(m * x0 + c)}) (${n(x1)}, ${n(m * x1 + c)})}`, eq = f && g.equation ? equation(f, true) : ''
  // A wave or a typed formula can go anywhere, so its key sits above the graph, out of the way.
  const key = free ? `legend style={at={(0.5, 1.03)}, anchor=south, font=\\small}${eq.length < 70 ? ', legend columns=-1' : ''}` : `legend pos=${(f?.c[g.kind === 'quadratic' ? 2 : 1] ?? 1) < 0 ? 'north east' : 'north west'}`
  const ends = `xmin=${n(x0)}, xmax=${n(x1)}`, look = `grid style={gray!20}, major grid style={gray!35}, tick align=outside${Math.max(...box.map(Math.abs)) >= 1000 ? ', /pgf/number format/1000 sep={}' : ''}`
  const parts = [
    `\\begin{figure}[htbp]`, `  ${MARK}${JSON.stringify({ ...g, label })}`, '  \\centering', '  \\begin{tikzpicture}', `    \\begin{axis}[${rest ? 'name=main, ' : ''}width=0.85\\linewidth, height=0.55\\linewidth, ${rest ? 'xticklabel=\\empty, scaled x ticks=false' : `xlabel={${safe(g.x)}}`}, ylabel={${safe(g.y)}},`,
    `      ${ends}, ymin=${n(y0)}, ymax=${n(y1)}, grid=both, minor tick num=1, ${look}${ticks('x', x0, x1, !rest)}${ticks('y', y0, y1)}, ${key}, legend cell align=left${free ? '' : ', legend style={font=\\small}'}]`,
    `      \\addplot[only marks, mark=x, mark size=3pt, thick${dx || dy ? `, error bars/.cd${dx ? ', x dir=both, x explicit' : ''}${dy ? ', y dir=both, y explicit' : ''}` : ''}] coordinates {`,
    `        ${p.map((q) => `(${n(q.x)}, ${n(q.y)})${dx || dy ? ` +- (${n(q.dx ?? 0)}, ${n(q.dy ?? 0)})` : ''}`).join(' ')}};`, '      \\addlegendentry{Data}',
    ...(f && g.kind === 'linear' ? [`      \\addplot[blue!70!black, thick, no marks] ${line(f.c[1], f.c[0])};`] : curves.map((c, i) => `      \\addplot[blue!70!black, thick, no marks${i ? ', forget plot' : ''}] coordinates {${c}};`)),
    ...(f ? [`      \\addlegendentry{Best fit${eq ? `: $${eq}$` : ''}}`] : []),
    ...(ex ? ex.lines.flatMap((l, i) => [`      \\addplot[red!70!black, dashed, no marks] ${line(l.m, l.c)};`, `      \\addlegendentry{${i ? 'Shallowest' : 'Steepest'}${g.equation ? `: gradient $${show(l.m, true)}$` : ''}}`]) : []),
    '    \\end{axis}', ...(rest ? under(rest) : []), '  \\end{tikzpicture}', `  \\caption{${safe(g.caption) || 'Describe this graph'}}`, `  \\label{${label}}`, '\\end{figure}',
  ]
  function under(f: Fit) {
    const top = restRange(f, g.bars, box), plain = top >= 2e-3 && top < 1e4, bars = g.bars && f.rest!.some((q) => q.s), v = (k: number) => n(Math.abs(k) < 1e-9 * (y1 - y0) ? 0 : k)
    return [
      `    \\begin{axis}[at={(main.south west)}, anchor=north west, yshift=-${plain ? 4 : 8}mm, width=0.85\\linewidth, height=0.32\\linewidth, xlabel={${safe(g.x)}}, ylabel={${safe(restName(g.y))}},`,
      `      ${ends}, ymin=${n(-top)}, ymax=${n(top)}, grid=major, ${look}, try min ticks=3, max space between ticks=35${ticks('x', x0, x1)}${plain ? ', scaled y ticks=false, yticklabel style={/pgf/number format/fixed, /pgf/number format/precision=4}' : ''}]`,
      `      \\addplot[blue!70!black, thick, no marks] coordinates {(${n(x0)}, 0) (${n(x1)}, 0)};`,
      `      \\addplot[only marks, mark=x, mark size=3pt, thick${bars ? ', error bars/.cd, y dir=both, y explicit' : ''}] coordinates {`, `        ${f.rest!.map((q) => `(${n(q.x)}, ${v(q.y)})${bars ? ` +- (0, ${n(q.s)})` : ''}`).join(' ')}};`, '    \\end{axis}',
    ]
  }
  return parts.join('\n')
}
export function readGraph(tex: string): Graph | undefined { const l = tex.split('\n').find((x) => /^\s*% (Photon|Galley) graph: /.test(x)); if (!l) return; try { return JSON.parse(l.slice(l.indexOf('graph: ') + 7)) } catch { return } }
