import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { equation, fit, graphTex, read, readGraph, restName, ticks, trail, verdict, work, type Fit, type FitOptions, type Graph, type Kind, type Point } from '../shared/fit.ts'

const near = (a: number, b: number, e = 1e-7, what = '') => assert.ok(Math.abs(a - b) <= e * Math.max(1e-300, Math.abs(b)), `${what} ${a} is not ${b}`)
const all = (a: number[] | undefined, b: number[], e?: number) => { assert.equal(a?.length, b.length); b.forEach((v, i) => near(a![i], v, e, `[${i}]`)) }
const yx = (s: string): Point[] => s.trim().split(/\s*,\s*/).map((r) => { const [y, x] = r.split(' ').map(Number); return { x, y } })
const must = (p: Point[], kind: Kind, o?: FitOptions): Fit => { const r = work(p, kind, o); assert.ok(r.fit, r.why); return r.fit }
const own = (p: Point[], formula: string, o: FitOptions = {}) => must(p, 'custom', { weighted: false, formula, ...o })
const say = (p: Point[], formula: string, o: FitOptions = {}) => work(p, 'custom', { weighted: false, formula, ...o }).why
const squares = (f: Fit) => f.rest!.reduce((a, q) => a + q.y ** 2, 0)

const swing = [[0.2, 0.9, 0.03], [0.4, 1.27, 0.03], [0.6, 1.55, 0.04], [0.8, 1.79, 0.04], [1, 2.01, 0.05]].map(([x, y, dy]) => ({ x, y, dy })), both = swing.map((q) => ({ ...q, dx: 0.01 })), plain = swing.map(({ x, y }) => ({ x, y }))
const wave = [[0, -0.88], [0.3, 0.41], [0.7, 1.98], [1.1, 1.59], [1.4, 0.29], [1.9, -1.29], [2.3, -0.33], [2.6, 1.09], [3.1, 2.06], [3.5, 0.66], [3.8, -0.79], [4.4, -0.67], [4.9, 1.59], [5.2, 2.21]].map(([x, y]) => ({ x, y }))

test('fits match the certified answers from NIST, without being told where to start', () => {
  const norris = yx('0.1 0.2, 338.8 337.4, 118.1 118.2, 888 884.6, 9.2 10.1, 228.1 226.5, 668.5 666.3, 998.5 996.3, 449.1 448.6, 778.9 777, 559.2 558.2, 0.3 0.4, 0.1 0.6, 778.1 775.5, 668.8 666.9, 339.3 338, 448.9 447.5, 10.8 11.6, 557.7 556, 228.3 228.1, 998 995.8, 888.8 887.6, 119.6 120.2, 0.3 0.3, 0.6 0.3, 557.6 556.8, 339.3 339.1, 888 887.2, 998.5 999, 778.9 779, 10.2 11.1, 117.6 118.3, 228.9 229.2, 668.4 669.1, 449.2 448.9, 0.2 0.5')
  for (const f of [must(norris, 'linear'), must(norris, 'linear', { weighted: true }), own(norris, 'c + m x')]) { all(f.c, [-0.262323073774029, 1.00211681802045], 1e-10); all(f.se, [0.232818234301152, 0.429796848199937e-3], 1e-10); near(f.r2, 0.999993745883712, 1e-12) }
  const misra = own(yx('10.07 77.6, 14.73 114.9, 17.94 141.1, 23.93 190.8, 29.61 239.9, 35.18 289, 40.02 332.8, 44.82 378.4, 50.76 434.8, 55.05 477.3, 61.01 536.8, 66.40 593.1, 75.47 689.1, 81.78 760'), 'a(1 - e^(-bx))')
  all(misra.c, [2.3894212918e2, 5.5015643181e-4]); all(misra.se, [2.7070075241, 7.2668688436e-6]); near(squares(misra), 1.2455138894e-1)
  const rat = own(yx('16.08 1, 33.83 2, 65.80 3, 97.20 4, 191.55 5, 326.20 6, 386.87 7, 520.53 8, 590.03 9, 651.92 10, 724.93 11, 699.56 12, 689.96 13, 637.56 14, 717.41 15'), 'a/((1 + exp(b - cx))^(1/d))')
  all(rat.c, [6.996415127e2, 5.2771253025, 7.5962938329e-1, 1.2792483859], 1e-6); all(rat.se, [1.6302297817e1, 2.0828735829, 1.9566123451e-1, 6.8761936385e-1], 1e-6); near(squares(rat), 8.786404908e3)
  const mgh = own('844 908 932 936 925 908 881 850 818 784 751 718 685 658 628 603 580 558 538 522 506 490 478 467 457 448 438 431 424 420 414 411 406'.split(' ').map((y, i) => ({ x: i * 10, y: +y / 1000 })), 'a + b e^(-x c) + d e^(-x f)'), v = Object.fromEntries(mgh.names!.map((n, i) => [n, [mgh.c[i], mgh.se![i]]])), [fast, slow] = v.c[0] > v.f[0] ? [['d', 'f'], ['b', 'c']] : [['b', 'c'], ['d', 'f']]
  near(squares(mgh), 5.4648946975e-5) // the two exponentials can come out either way round
  for (const [k, c, s] of [['a', 3.7541005211e-1, 2.0723153551e-3], [v.b[0] > 0 ? 'b' : 'd', 1.9358469127, 2.2031669222e-1], [v.b[0] > 0 ? 'd' : 'b', -1.4646871366, 2.2175707739e-1]] as const) all(v[k], [c, s], 1e-5)
  near(Math.min(v[fast[1]][0], v[slow[1]][0]), 1.286753464e-2, 1e-5); near(Math.max(v[fast[1]][0], v[slow[1]][0]), 2.2122699662e-2, 1e-5)
})
test('error bars are used as they stand, and a line weighted by hand agrees', () => {
  // Weights 1, 1 and 1/4, so S = 2.25, Sx = 1.5, Sy = 5, Sxx = 2, Sxy = 5 and the determinant is 2.25.
  const p = [{ x: 0, y: 1, dy: 1 }, { x: 1, y: 3, dy: 1 }, { x: 2, y: 4, dy: 2 }], f = must(p, 'linear', { weighted: true })
  all(f.c, [10 / 9, 5 / 3]); all(f.cov!.flat(), [8 / 9, -2 / 3, -2 / 3, 1]); all(f.se, [Math.sqrt(8 / 9), 1]); near(f.chi2!, 1 / 9); assert.equal(f.dof, 1); assert.equal(f.weighted, true)
  const wide = must(p.map((q) => ({ ...q, dy: q.dy * 10 })), 'linear', { weighted: true }); all(wide.c, f.c); all(wide.se, f.se!.map((s) => s * 10)); near(wide.chi2!, f.chi2! / 100)
  // Without them the scatter sets the scale: the same line through 1, 3 and 4 has SSR = 1/6 and one point to spare.
  const even = must(p, 'linear', { weighted: false }); all(even.c, [7 / 6, 1.5]); all(even.se, [Math.sqrt((1 / 6) * (5 / 6)), Math.sqrt(1 / 12)]); assert.equal(even.chi2, undefined); assert.equal(even.weighted, undefined)
  for (const s of [1e-12, 1e12]) all(must(p.map((q) => ({ ...q, dy: q.dy * s })), 'linear', { weighted: true }).c, f.c)
})
test('uncertainties in x are carried through the slope', () => { // these come from a separate Python version, going round until the slope stopped moving
  const l = must(both, 'linear', { weighted: true }); all(l.c, [0.664569135362, 1.40521826719]); all(l.se, [0.0374811378531, 0.064703236865]); near(l.cov![0][1], -0.00214824033957); near(l.chi2!, 5.92905383765)
  const w = must(both, 'power', { weighted: true }); all(w.c, [2.00406676631, 0.498462774092], 1e-6); all(w.se, [0.0353897669142, 0.0259886344552], 1e-6); near(w.chi2!, 0.0284653721872, 1e-6)
  const s = must(wave.map((q) => ({ ...q, dx: 0.02, dy: 0.05 })), 'sine', { weighted: true }); all(s.c, [1.72878042562, 2.89407716727, -0.840646957262, 0.414870426261], 1e-6); all(s.se, [0.0255759442606, 0.0131420651547, 0.0377593471504, 0.0212101770268], 1e-6); near(s.chi2!, 3.9344274961, 1e-6)
  near(s.cov![1][2], -0.0004144981947516886, 1e-5); near(s.cov![0][3], -0.00013304665513188277, 1e-5); s.cov!.forEach((r, i) => r.forEach((v, j) => near(v, s.cov![j][i], 1e-9)))
  const q = must(wave.map((k) => ({ ...k, dy: 0.05 + 0.02 * k.x })), 'quadratic', { weighted: true }); all(q.c, [0.0463296722653, 0.426302569175, -0.0613262436303]); all(q.se, [0.0383598909236, 0.0485458388315, 0.0106964770875])
  // A straight line typed as a formula goes the long way round, and ends in the same place.
  all(own(both, 'm x + c', { weighted: true }).se!.toReversed(), l.se!, 1e-6)
})
test('curves are fitted to y itself, not to its logs', () => { // checked with SciPy
  const w = must(swing, 'power', { weighted: false }); all(w.c, [2.00531112811, 0.499393768647], 1e-6); all(w.se, [0.00337065834712, 0.00283944052775], 1e-6)
  const e = must([10.1, 7.3, 5.6, 3.9, 3.2, 2.1, 1.7, 1.1, 0.95, 0.6].map((y, x) => ({ x, y })), 'exponential', { weighted: false }); all(e.c, [10.0570478719, -0.303543009199], 1e-6); all(e.se, [0.108781835612, 0.00556442604748], 1e-6)
  const s = must(wave, 'sine', { weighted: false }); all(s.c, [1.72374575728, 2.89519921449, -0.842005588458, 0.405686023187], 1e-6); all(s.se, [0.0167226191729, 0.00593394498648, 0.0167100151796, 0.0114505912347], 1e-6)
  const q = must(wave, 'quadratic', { weighted: false }); all(q.se, [0.8466856360330173, 0.7682150264097399, 0.14274629335035172])
  all(must([{ x: 0, y: 0 }, ...plain], 'power', { weighted: false }).c, w.c, 1e-6) // (0, 0) is a fair point on a power law
  assert.match(work([{ x: -1, y: 2 }, ...plain], 'power', { weighted: false }).why, /below zero/)
})
test('a sine is written one way: height and frequency above zero, phase within π', () => {
  for (const [a, b, c, d, x0] of [[2, 3, 1, 0, 0], [-2, 3, 1, 5, 0], [0.01, 40, -3, 1, 0], [5, 0.002, 2.5, -1, 1000], [3, 1, 9, 2, 50]]) {
    const p = Array.from({ length: 25 }, (_, i) => { const x = x0 + (i * 15) / b / 25; return { x, y: a * Math.sin(b * x + c) + d } }), f = must(p, 'sine')
    near(f.c[0], Math.abs(a), 1e-6); near(f.c[1], b, 1e-6); assert.ok(f.c[2] > -Math.PI && f.c[2] <= Math.PI); assert.ok(Math.abs(f.c[3] - d) < 1e-6 * Math.abs(a)); for (const q of p) assert.ok(Math.abs(f.at(q.x) - q.y) < 1e-6 * Math.abs(a))
  }
  assert.match(work([1, 2, 3].map((x) => ({ x, y: x })), 'sine', {}).why, /at least 4 points/); assert.match(work([1, 2, 3, 4, 5, 6].map((x) => ({ x, y: 2 })), 'sine', {}).why, /don’t settle/)
})
test('the numbers along an axis can be read when they are large and close together', () => {
  assert.equal(ticks('x', 2000.9, 2003.1), ', xtick distance=1, scaled x ticks=false, xticklabel style={/pgf/number format/.cd, fixed, precision=0, 1000 sep={}}') // pgfplots would write 2,001.2 2,001.4 over each other
  assert.match(ticks('y', 101315, 101520), /ytick distance=50, .*precision=0/); assert.match(ticks('x', 293.05, 293.95), /xtick distance=0\.2, .*precision=1/); assert.match(ticks('x', -2003.1, -2000.9), /distance=1,/)
  for (const [a, b] of [[0, 1], [0, 30000], [1e-9, 1.01e-9], [1e9, 1.01e9], [5, 5]]) assert.equal(ticks('x', a, b), '')
  const g = (data: string) => graphTex({ data, x: 'Year', y: 'Price', caption: '', kind: 'linear', bars: true, extremes: false, equation: true, zero: false, dx: '', dy: '' }, (s) => s, 'fig:g'); assert.match(g('2001 1\n2002 2\n2003 4'), /xtick distance=1/); assert.doesNotMatch(g('1 1\n2 2\n3 4'), /tick distance|1000 sep/)
})
test('graphs from older versions come out exactly as they did', () => {
  const old = { data: 'L (m)\tT (s)\n0.2\t0.90\t0.01\t0.03\n0.4\t1.27\t0.01\t0.03\n0.6\t1.55\t0.01\t0.04\n0.8\t1.79\t0.01\t0.04\n1.0\t2.01\t0.01\t0.05', x: 'L (m)', y: 'T (s)', caption: 'Old', bars: true, extremes: true, equation: true, zero: false, dx: '', dy: '' }
  // Fingerprints of what version 0.2.0 wrote. Since then a graph only takes the width of its column, so that it fits in two columns.
  for (const [kind, was] of [['none', '2c42689b9b38be5e'], ['linear', '228177f19ec48b9b'], ['quadratic', '74b12c739c3fb604'], ['power', 'aad1b6d58a7b5fff'], ['exponential', '069755da5edf9df4']] as const) assert.equal(createHash('sha256').update(graphTex({ ...old, kind }, (s) => s, 'fig:old').replaceAll('\\linewidth', '\\textwidth')).digest('hex').slice(0, 16), was, kind)
  const p = fit(both, 'power')!, e = fit(both, 'exponential', {})!; all(p.c, [2.00380194599, 0.497889736169]); all(p.se, [0.0034709139662, 0.00200263846624]); all(e.c, [0.806860549372, 0.97509459742]); all(e.se, [0.069381529052, 0.129634037317]) // NumPy, on the logs
  assert.equal(fit([{ x: 1, y: -1 }, { x: 2, y: 3 }, { x: 3, y: 4 }], 'exponential'), undefined)
})
test('no uncertainty is claimed when there is nothing to base it on', () => {
  const two = fit(plain.slice(0, 2), 'linear', { weighted: false })!; all(two.c, [0.53, 1.85]); assert.equal(two.se, undefined); assert.equal(two.cov, undefined); assert.equal(two.dof, 0)
  assert.equal(own(plain.slice(0, 3), 'a x^2 + b x + c').se, undefined)
  // Error bars say how sure each point is, so even two points give an uncertainty: the gradient's is √(0.03² + 0.03²)/0.2.
  const sure = must(swing.slice(0, 2), 'linear', { weighted: true }); near(sure.se![1], Math.hypot(0.03, 0.03) / 0.2); assert.equal(verdict(sure)!.level, 'none')
})
test('missing error bars are pointed out, and nothing is weighted', () => {
  for (const extra of [{ x: 0, y: 0.5 }, { x: 0, y: 0.5, dy: 0 }, { x: 0, y: 0.5, dx: 0, dy: 0 }]) {
    const p = [extra, ...both], f = must(p, 'linear', { weighted: true }); assert.match(f.note!, /^1 of your points has no error bar/); assert.equal(f.weighted, undefined); assert.equal(f.chi2, undefined); all(f.c, must(p, 'linear', { weighted: false }).c)
  }
  assert.equal(must(plain, 'linear', { weighted: true }).note, undefined) // no error bars at all: nothing to say
  // At the top of a parabola an uncertainty in x has no effect on y, which would make that point count for everything.
  const hill = [-2, -1, 0, 1, 2].map((x) => ({ x, y: 4 - x * x, dx: 0.1 })), f = must(hill, 'quadratic', { weighted: true }); assert.match(f.note!, /almost flat/); assert.equal(f.weighted, undefined); near(f.c[2], -1)
  assert.equal(must(hill.map((q) => ({ ...q, dy: 0.1 })), 'quadratic', { weighted: true }).weighted, true)
})
test('chi squared is put into words', () => { // tail chances from SciPy: 6.94 is 7%, 9.6 is 2.2%, 0.35 leaves 5% below it, 0.028 leaves 0.13%
  const v = (chi2: number, dof = 3) => verdict({ kind: 'linear', c: [], r2: 1, at: () => 0, weighted: true, chi2, dof })!.level
  assert.deepEqual([6.94, 9.6, 20, 0.35, 0.0285].map((c) => v(c)), ['fine', 'high', 'high', 'fine', 'low']); assert.equal(v(3, 0), 'none'); assert.equal(v(100, 100), 'fine'); assert.equal(v(140, 100), 'high'); assert.equal(verdict(fit(plain, 'linear')!), undefined)
  assert.match(verdict(must(swing, 'power', { weighted: true }))!.text, /closer to the curve than their error bars suggest/)
})
test('a typed formula finds its own way, or says what to do next', () => {
  const g = own(plain, 'y = 2pi sqrt(x/g)'); assert.deepEqual(g.names, ['g']); const sum = (k: (q: Point) => number) => plain.reduce((a, q) => a + k(q), 0)
  near(g.c[0], (2 * Math.PI / (sum((q) => q.y * Math.sqrt(q.x)) / sum((q) => q.x))) ** 2) // y = k√x has an exact answer: k = Σy√x / Σx
  const t = Array.from({ length: 30 }, (_, i) => i / 3), d = own(t.map((x) => ({ x, y: 3 * Math.exp(-0.2 * x) * Math.sin(4 * x + 0.5) + 7 })), 'A e^(-k x) sin(w x + phi) + y_0'); for (const x of [0.1, 3.3, 9]) near(d.at(x), 3 * Math.exp(-0.2 * x) * Math.sin(4 * x + 0.5) + 7, 1e-7)
  const top = own(t.map((x) => ({ x, y: 5 * Math.exp(-((x - 4) ** 2) / 2) })), 'a exp(-(x - x0)^2/(2s^2))'); assert.deepEqual(top.names, ['a', 'x0', 's']); all(top.c, [5, 4, 1], 1e-6) // x0 is a name, not x times nought
  const line = [1, 2, 3, 4, 5].map((x) => ({ x, y: 2 * x }))
  for (const [s, why] of [['a b x', /a and b can’t be told apart/], ['a x + c + d', /c and d can’t be told apart/], ['2x', /Put a letter/], ['a t + b', /Use x for/], ['a x +', /too early/], ['', /Type a formula/], ['a sin x', /brackets/], ['a(1 - e^(-bx))', /starting value/], ['a x^5 + b x^4 + c x^3 + d x^2 + f x + g', /at least 6 points.*You have 5/]] as const) assert.match(say(line, s), why, s)
  for (const s of ['a ln(x) + b', 'a/x']) assert.match(say([{ x: 0, y: 1 }, ...line], s), /no value at x = 0\./, s)
  assert.match(say(line, 'a x', { guess: { a: 'two' } }), /starting value for a isn’t a number/); near(own(line, 'a x', { guess: { a: '1,5', b: 'old' } }).c[0], 2)
  // A starting value chooses between answers that fit equally well.
  const sq = [1, 2, 3, 4].map((x) => ({ x, y: 9 * x })); near(own(sq, 'a^2 x').c[0], 3); near(own(sq, 'a^2 x', { guess: { a: '-1' } }).c[0], -3)
  assert.deepEqual(read('y = T_0 + kx').names, ['T_0', 'k']); assert.equal(work(line, 'none').fit, undefined); assert.equal(work(line, 'none').why, '')
})
test('the same data always gives the same graph', () => { for (const formula of ['a sin(bx + c) + d', 'a x^b + c']) assert.deepEqual(own(wave.map((q) => ({ x: q.x, y: q.y + 3 })), formula).c, own(wave.map((q) => ({ x: q.x, y: q.y + 3 })), formula).c) })
test('equations read naturally', () => {
  const f = (formula: string, c: number[], tex = true) => { const r = read(formula); return equation({ kind: 'custom', c, r2: 1, at: () => 0, names: r.names, expr: r.expr }, tex) }
  assert.equal(equation({ kind: 'sine', c: [1.5, 2, -0.25, 3], r2: 1, at: () => 0 }, true), 'y = 1.50\\,\\sin(2.00x - 0.250) + 3.00'); assert.equal(equation({ kind: 'sine', c: [1.5, 2, 0.25, -3], r2: 1, at: () => 0 }), 'y = 1.50 sin(2.00x + 0.250) − 3.00')
  assert.equal(f('a - b x', [1, -2]), 'y = 1.00 + 2.00 x'); assert.equal(f('a x + b', [-2, -3]), 'y = -2.00 x - 3.00'); assert.equal(f('a e^(-b x)', [3, 0.5]), 'y = 3.00 \\mathrm{e}^{-0.500 x}'); assert.equal(f('a e^(-b x)', [3, -0.5]), 'y = 3.00 \\mathrm{e}^{0.500 x}')
  assert.equal(f('a(x - b)^2', [2, -1]), 'y = 2.00 \\left(x + 1.00\\right)^{2}'); assert.equal(f('a x/b', [-2e6, 4]), 'y = -\\frac{2.00 \\times 10^{6} x}{4.00}'); assert.equal(f('a x + b', [2, 3], false), 'y = f(x), where a = 2.00, b = 3.00')
  assert.equal(restName('Period (s)'), 'Residual (s)'); assert.equal(restName('$v$ / m s^-1'), 'Residual / m s^-1'); assert.equal(restName('Force / extension'), 'Residual'); assert.equal(restName('ln(T)'), 'Residual')
})
test('a curve with a gap in it is drawn in pieces, and a long wave stays smooth', () => {
  const r = read('a/(x - b)'), gap = trail({ kind: 'custom', c: [1, 2], r2: 1, at: (x) => 1 / (x - 2), names: r.names, expr: r.expr }, [0, 4, -5, 5]); assert.equal(gap.length, 2); assert.ok(gap[0].at(-1)![0] < 2 && gap[1][0][0] > 2); assert.ok(gap.flat().every(([, y]) => Math.abs(y) <= 25))
  const at = (x: number) => Math.sin(20 * x), [run] = trail({ kind: 'sine', c: [1, 20, 0, 0], r2: 1, at }, [0, 10, -1, 1])
  for (let i = 1; i < run.length; i++) { const [a, b] = [run[i - 1], run[i]], x = (a[0] + b[0]) / 2; assert.ok(Math.abs(at(x) - (a[1] + b[1]) / 2) < 0.012) }
})

const latex = '/Library/TeX/texbin/pdflatex', G: Graph = { data: swing.map((q) => `${q.x}\t${q.y}\t0.01\t${q.dy}`).join('\n'), x: 'Length (m)', y: 'Period (s)', caption: '50% up', kind: 'linear', bars: true, extremes: false, equation: true, zero: false, dx: '', dy: '', weighted: true }
const safe = (s: string) => s.replace(/([%_])/g, '\\$1'), W = wave.map((q) => `${q.x} ${q.y}`).join('\n')
const KINDS: Partial<Graph>[] = [{}, { extremes: true }, { kind: 'quadratic' }, { kind: 'power', zero: true }, { kind: 'exponential' }, { kind: 'sine', data: W, dy: '0.1' }, { kind: 'custom', formula: '2pi sqrt(x/g)', guess: { g: '9' } }, { kind: 'custom', data: '1 1\n2 -4.1\n3 -0.9\n4 -0.52', formula: 'a/(x - b)', guess: { b: '1.7' } }, { kind: 'none' }, { bars: false, equation: false }, { data: '1e-7 2e9\n2e-7 4.1e9\n3e-7 5.9e9\n4e-7 8.2e9', dy: '1e8' }, { data: '1 2\n2 4\n3 6' }]
test('a graph with residuals has a second axis, and can be opened again', () => {
  for (const k of KINDS) {
    const g = { ...G, ...k, residuals: true }, t = graphTex(g, safe, 'fig:g'), n = (r: RegExp, s = t) => (s.match(r) ?? []).length
    assert.deepEqual(readGraph(t), { ...g, label: 'fig:g' }); assert.equal(n(/\\begin\{axis\}/g), g.kind === 'none' ? 1 : 2); assert.equal(n(/\\begin\{axis\}/g, graphTex({ ...g, residuals: false }, safe, 'fig:g')), 1); assert.doesNotMatch(t, /NaN|Infinity|undefined/)
  }
  const t = graphTex({ ...G, residuals: true }, safe, 'fig:g'), low = t.slice(t.lastIndexOf('\\begin{axis}')); assert.match(low, /ylabel=\{Residual \(s\)\}/); assert.match(low, /error bars/); assert.equal((t.match(/xlabel=/g) ?? []).length, 1); assert.match(low, /\(0\.1326, 0\) \(1\.0674, 0\)/)
  // The first point: 0.90 − (1.40522 × 0.2 + 0.66457) = −0.0456, give or take √(0.03² + (1.40522 × 0.01)²) = 0.0331.
  const [, y, s] = /\(0\.2, (-[\d.]+)\) \+- \(0, ([\d.]+)\)/.exec(low)!; near(+y, -0.045612789, 1e-5); near(+s, 0.03312799, 1e-5)
  assert.doesNotMatch(graphTex({ ...G, residuals: true, bars: false }, safe, 'fig:g'), /error bars/)
})
test('every kind of graph compiles', { skip: !fs.existsSync(latex) }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-fit-'))
  try {
    fs.writeFileSync(path.join(dir, 'a.tex'), `\\documentclass{article}\n\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}\n\\begin{document}\n${KINDS.flatMap((k, i) => [false, true].map((residuals) => graphTex({ ...G, ...k, residuals }, safe, `fig:${i}${residuals}`) + '\n\\clearpage')).join('\n')}\n\\end{document}\n`)
    execFileSync(latex, ['-interaction=nonstopmode', '-halt-on-error', 'a.tex'], { cwd: dir, stdio: 'pipe' })
    const log = fs.readFileSync(path.join(dir, 'a.log'), 'utf8'); assert.match(log, new RegExp(`${KINDS.length * 2} pages`)); assert.doesNotMatch(log, /^!|Overfull|Package pgfplots Warning/m)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
