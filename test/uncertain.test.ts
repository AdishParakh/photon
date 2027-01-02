import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { diff, evaluate, parse } from '../shared/expr.ts'
import { amount, answerTex, average, emptyRow, plainNumber, propagate, readFormula, readList, readNumber, readWorking, rounded, rowOf, runOn, solve, symbol, tidy, twoWays, typedNumber, UncertainError, working, workingTex, type Method, type Quantity, type Working } from '../shared/uncertain.ts'

const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) <= e * Math.max(1e-12, Math.abs(b)), `${a} is not ${b}`)
type Short = [value: number, error: number, unit?: string]
const go = (src: string, q: Record<string, Short>, method: Method = 'add', o: Parameters<typeof propagate>[3] = {}) => { const f = readFormula(src); return propagate(f.e, Object.fromEntries(Object.entries(q).map(([n, [value, error, unit = '']]): [string, Quantity] => [n, { value, error, unit }])), method, { name: f.name, ...o }) }
const form = (formula: string, rows: Record<string, [value: string, error?: string, unit?: string]>, o: Partial<Working> = {}): Working => ({ formula, rows: Object.fromEntries(Object.entries(rows).map(([n, [value, error = '', unit = '']]) => [n, { ...emptyRow(), value, error, unit }])), method: 'add', unit: '', sf: 1, ...o })
const pendulum = form('g = 4pi^2 L/T^2', { L: ['0.500', '0.002', 'm'], T: ['1.42', '0.01', 's'] })

// The expected numbers in this file were worked out separately, by nudging each value in Python, not copied from Photon.
test('rounding a value and its uncertainty', () => {
  const r = (v: number, e: number, sf?: number) => { const x = rounded(v, e, sf); return `${x.value} ± ${x.error}${x.power ? ` e${x.power}` : ''}` }
  assert.equal(r(9.7893, 0.177), '9.8 ± 0.2'); assert.equal(r(9.7893, 0.177, 2), '9.79 ± 0.18')
  assert.equal(r(3.14159, 0.096), '3.1 ± 0.1'); assert.equal(r(3.14159, 0.0996, 2), '3.14 ± 0.10') // rounding up can add a digit
  assert.equal(r(123.4, 25), '120 ± 30'); assert.equal(r(1.005, 0.015), '1.01 ± 0.02'); assert.equal(r(2, 0.5), '2.0 ± 0.5')
  assert.equal(r(-0.004, 0.02), '0.00 ± 0.02'); assert.equal(r(-9.81, 0.05), '-9.81 ± 0.05')
  assert.equal(amount(6.674e-11, 1.5e-14, '', { sf: 2 }), '(6.6740 ± 0.0015) × 10⁻¹¹')
  assert.equal(amount(6.02e23, 3e21), '(6.02 ± 0.03) × 10²³'); assert.equal(amount(9.7893, 0.177, 'm s^-2'), '(9.8 ± 0.2) m s⁻²')
  assert.equal(amount(9.7893, 0.177, 'm/s^2', { tex: true }), '(9.8 \\pm 0.2)\\,\\mathrm{m}\\,\\mathrm{s}^{-2}')
  assert.match(amount(6.626e-34, 2e-36, 'J s', { tex: true }), /^\(6\.63 \\pm 0\.02\) \\times 10\^\{-34\}\\,\\mathrm\{J\}\\,\\mathrm\{s\}$/)
  assert.ok(!/±/.test(amount(5, 0, 'm')))
})
test('both methods give the numbers Python gives', () => {
  const all: [string, Record<string, Short>, number, number, number, string][] = [
    ['g = 4pi^2 L/T^2', { L: [0.5, 0.002, 'm'], T: [1.42, 0.01, 's'] }, 9.789331879676014, 0.17703524131712892, 0.14333044133078854, 'm s⁻²'],
    ['g = 4pi^2 L/T^2', { L: [50, 0.2, 'cm'], T: [1420, 10, 'ms'] }, 9.789331879676014, 0.17703524131712892, 0.14333044133078854, 'm s⁻²'],
    ['R = a b/(a + b)', { a: [100, 5, 'ohm'], b: [220, 11, 'ohm'] }, 68.75, 3.4375, 2.595966909, 'Ω'], // each letter twice
    ['y = x/(x + z)', { x: [3, 0.1, 'm'], z: [1, 0.1, 'm'] }, 0.75, 0.025, 0.019764235378814977, ''],
    ['y = x x - x', { x: [3, 0.1] }, 6, 0.5, 0.5, ''],
    ['n = sin(i)/sin(r)', { i: [45, 1, '°'], r: [28, 1, '°'] }, 1.5061759587535093, 0.07572775835454745, 0.055994295879952666, ''],
    ['rho = m/(pi (d/2)^2 h)', { m: [25, 0.1, 'g'], d: [1.2, 0.02, 'cm'], h: [8, 0.1, 'cm'] }, 2.7631066509009607, 0.1376948147702543, 0.09898561500294738, 'g cm⁻³'],
    ['y = ln(N)', { N: [250, 16] }, 5.521460917862246, 0.064, 0.064, ''],
    ['A = B exp(-k t)', { B: [100, 2], k: [0.05, 0.002, 's^-1'], t: [10, 0.1, 's'] }, 60.653065971263345, 2.7293879688343736, 1.7421266859685625, '']]
  for (const [src, q, value, add, quad, unit] of all) for (const [m, e] of [['add', add], ['quadrature', quad]] as [Method, number][]) { const r = go(src, q, m); near(r.value, value); near(r.error, e, 1e-5); assert.equal(r.unit, unit, src); assert.ok(r.checked, src) }
  const same = go('y = x - x', { x: [3, 0.1, 'm'] }); assert.equal(same.value, 0); near(same.error + 1, 1) // a quantity minus itself is exactly zero
})
test('the rules behind it', () => {
  assert.equal(go('g = 4pi^2 L/T^2', { L: [0.5, 0.002, 'm'], T: [1.42, 0.01, 's'] }).rule, 'product'); assert.equal(go('s = a + b', { a: [1, 0.1, 'm'], b: [2, 0.1, 'm'] }).rule, 'sum')
  assert.equal(go('y = x/(x + z)', { x: [3, 0.1, 'm'], z: [1, 0.1, 'm'] }).rule, 'slopes'); assert.equal(go('y = a b', { a: [3, 0], b: [2, 0] }).rule, 'exact')
  const r = go('g = 4pi^2 L/T^2', { L: [0.5, 0.002, 'm'], T: [1.42, 0.01, 's'] }), part = Object.fromEntries(r.steps.map((s) => [s.name, s.part])); near(part.L + part.T, 1); near(part.T, 2 * 0.01 / 1.42 / (0.002 / 0.5 + 2 * 0.01 / 1.42))
  // A line's slope and intercept pull against each other: sqrt((1.5 x 0.1)^2 + 0.3^2 - 2 x 1.5 x 0.024) = 0.2012.
  const line = go('y = m x + c', { m: [2, 0.1], x: [1.5, 0], c: [1, 0.3] }, 'quadrature', { cov: [{ a: 'm', b: 'c', value: -0.024 }] }); near(line.value, 4); near(line.error, 0.20124611797498107, 1e-9)
  for (const src of ['x^3 y/(x + y)', 'sin(x)^2/y', 'exp(-x y) + sqrt(x/y)', 'x^y']) for (const n of ['x', 'y']) { const d = diff(parse(src), n), at = { x: 1.3, y: 0.7 }; near(evaluate(tidy(d), at), evaluate(d, at), 1e-9) }
})
test('units are converted, chosen and checked', () => {
  const v = { s: [3, 0.1, 'km'], t: [20, 1, 'min'] } as Record<string, Short>
  const k = go('v = s/t', v, 'add', { unit: 'km/h' }); near(k.value, 9); near(k.error, 9 * (0.1 / 3 + 1 / 20)); near(go('v = s/t', v, 'add', { unit: 'm/s' }).value, 2.5)
  assert.throws(() => go('v = s/t', v, 'add', { unit: 'kg' }), (e) => e instanceof UncertainError && /can’t be given in kg/.test(e.message))
  assert.equal(go('F = m a', { m: [2, 0.1, 'kg'], a: [3, 0.1, 'm/s^2'] }).unit, 'N'); assert.equal(go('E = 1/2 m v^2', { m: [200, 1, 'g'], v: [3, 0.1, 'm/s'] }).unit, 'J'); near(go('E = 1/2 m v^2', { m: [200, 1, 'g'], v: [3, 0.1, 'm/s'] }).value, 0.9)
  assert.equal(go('p = F/A', { F: [10, 1, 'N'], A: [2, 0.1, 'm^2'] }).unit, 'Pa'); assert.ok(go('E = F s', { F: [10, 1, 'N'], s: [2, 0.1, 'm'] }).choices.length > 1)
  const odd = go('y = a + b', { a: [1, 0.1, 'm'], b: [2, 0.1, 's'] }); assert.equal(odd.checked, false); near(odd.value, 3); assert.match(odd.warnings.join(), /exactly as typed/)
  const sound = go('v = 331 + 0.6 T', { T: [20, 1, '°C'] }); near(sound.value, 343); near(sound.error, 0.6); assert.equal(sound.checked, false)
})
test('degrees Celsius', () => {
  const gas = go('n = p V/(R T)', { p: [101300, 100, 'Pa'], V: [2.45, 0.01, 'dm^3'], R: [8.314, 0, 'J/(mol K)'], T: [22, 0.5, '°C'] }); near(gas.value, 0.10113994706580864); near(gas.error, 0.000683994630348799, 1e-5); assert.equal(gas.unit, 'mol'); assert.match(gas.warnings.join(), /in K, not °C/)
  const heat = go('Q = m c DeltaT', { m: [100, 0.1, 'g'], c: [4.18, 0, 'J/(g K)'], DeltaT: [12, 0.5, '°C'] }); near(heat.value, 5016); near(heat.error, 5016 * (0.1 / 100 + 0.5 / 12)); assert.equal(heat.unit, 'J'); assert.ok(!/273|°C/.test(heat.warnings.join()))
  const gap = go('Q = m c (T_2 - T_1)', { m: [100, 0, 'g'], c: [4.18, 0, 'J/(g K)'], T_2: [32, 0.5, '°C'], T_1: [20, 0.5, '°C'] }); near(gap.value, 5016); near(gap.error, 418); assert.ok(!/°C/.test(gap.warnings.join()))
})
test('it says when something looks wrong', () => {
  const said = (src: string, q: Record<string, Short>) => go(src, q).warnings.join(' ')
  assert.equal(said('y = a b', { a: [3, 0.1, 'm'], b: [2, 0.1, 'm'] }), ''); assert.match(said('y = a b', { a: [3, 1.2, 'm'], b: [2, 0, 'm'] }), /about 40% of the answer, which is a lot/)
  assert.match(said('y = x^3', { x: [1, 0.4] }), /rough guide/); assert.match(said('y = a - b', { a: [3, 0.5, 'm'], b: [2.9, 0.5, 'm'] }), /bigger than the answer/); assert.match(said('y = cos(x)', { x: [0, 0.1, 'rad'] }), /flat/)
  assert.match(said('y = sin(x)', { x: [30, 1] }), /radians/); assert.match(said('F = e V', { V: [3, 0.1, 'V'] }), /2\.718/)
  assert.match(solve(form('y = a b', { a: ['3', '0.1', 'm'], b: ['2', '', 'm'] })).warnings.join(), /b has no uncertainty.*Type 0/); assert.equal(solve(form('y = a b', { a: ['3', '0.1', 'm'], b: ['2', '0', 'm'] })).warnings.length, 0)
  for (const [src, x] of [['y = sqrt(x)', -1], ['y = 1/x', 0]] as const) assert.throws(() => go(src, { x: [x, 0.1] }), UncertainError)
  for (const [src, no] of [['a = b = c', /one = sign/], ['2g = L', /on its own before/], ['g = g + 1', /both sides/]] as const) assert.throws(() => readFormula(src), no)
  assert.throws(() => solve(form('y = 2 + 3', {})), /nothing to measure/); assert.throws(() => solve(form('y = a b', { a: ['3'] })), /b needs a value/)
})
test('values, percentages and repeated readings', () => {
  near(readNumber('1.5e-3'), 0.0015); near(readNumber('−2.5'), -2.5); near(readNumber('6.0 x 10^3'), 6000); assert.ok(Number.isNaN(readNumber('12 cm')))
  assert.deepEqual(readList('1.42, 1.45\n1.39\t1.41'), [1.42, 1.45, 1.39, 1.41])
  const all = [2.31, 2.35, 2.28, 2.3], a = average(all, 'range'), b = average(all, 'sem'); near(a.mean, 2.31); near(a.error, 0.035); near(b.sd, 0.029439202887759617); near(b.error, 0.014719601443879808)
  const pc = solve(form('A = a b', { a: ['5.0', '2%', 'm'], b: ['4.0', '5 %', 'm'] })); near(pc.q.a.error, 0.1); near(pc.result.error, 20 * 0.07)
  const w: Working = { ...pendulum, rows: { ...pendulum.rows, T: { value: '', error: '', unit: 's', many: true, readings: '1.42 1.45 1.39', spread: 'range' } } }, s = solve(w); near(s.q.T.value, 1.42); near(s.q.T.error, 0.03); assert.match(workingTex(w), /\\frac\{1\.42 \+ 1\.45 \+ 1\.39\}\{3\}/)
  const bad = (readings: string) => solve({ ...w, rows: { ...w.rows, T: { ...w.rows.T, readings } } }); assert.throws(() => bad('1.42'), /at least two/); assert.throws(() => bad('1.42 abc'), /Reading 2 of T isn’t a number/); assert.match(bad('1.4 1.4 1.4').warnings.join(), /is the same/)
  assert.deepEqual(rowOf(w, 'constructor'), emptyRow()); assert.deepEqual(runOn('mgh'), ['m', 'g', 'h']); assert.equal(runOn('L'), undefined); assert.equal(symbol('DeltaT'), '\\Delta T')
})
test('the working reads like a person’s, and opens again', () => {
  const t = workingTex(pendulum); assert.match(t, /^\\begin\{equation\*\}\n {2}% Photon working: \{.*\}\n {2}\\begin\{aligned\}/); assert.ok(!/\\(SI|qty|unit|num)\b/.test(t))
  assert.match(t, /\\frac\{\\Delta g\}\{g\} &= \\frac\{\\Delta L\}\{L\} \+ 2 \\times \\frac\{\\Delta T\}\{T\}/); assert.match(t, /g &= \(9\.8 \\pm 0\.2\)\\,\\mathrm\{m\}\\,\\mathrm\{s\}\^\{-2\}\n/); assert.equal(answerTex(pendulum), '$g = (9.8 \\pm 0.2)\\,\\mathrm{m}\\,\\mathrm{s}^{-2}$')
  assert.match(workingTex({ ...pendulum, method: 'quadrature' }), /\\sqrt/); assert.match(answerTex({ ...pendulum, sf: 2 }), /9\.79 \\pm 0\.18/)
  assert.ok(working(readFormula('y = x/(x + z)').e, { x: { value: 3, error: 0.1, unit: 'm' }, z: { value: 1, error: 0.1, unit: 'm' } }, 'add', { name: 'y' }).some((l) => /\\partial/.test(l)))
  for (const w of [pendulum, form('v = s/t', { s: ['3', '2%', 'km'], t: ['20', '1', 'min'] }, { method: 'quadrature', unit: 'km/h', sf: 2 })]) { assert.deepEqual(readWorking(`text\n${workingTex(w)}\nmore`), w); assert.equal(workingTex(readWorking(workingTex(w))!), workingTex(w)) }
  for (const no of ['', '\\begin{equation*}x\\end{equation*}', '% Photon working: {nonsense', '% Photon working: []', '% Photon working: {"formula":3}']) assert.equal(readWorking(no), undefined, no)
})
const tex = ['/Library/TeX/texbin/pdflatex', '/usr/bin/pdflatex'].find((p) => fs.existsSync(p))
test('it compiles with plain pdflatex and amsmath', { skip: !tex && 'no pdflatex here' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-uncertain-')), both = (w: Working) => [w, { ...w, method: 'quadrature' as const, sf: 2 }]
  const all = [pendulum, { ...pendulum, rows: { ...pendulum.rows, L: { ...emptyRow(), value: '50.0', error: '1%', unit: 'cm' }, T: { ...emptyRow(), unit: 's', many: true, readings: '1.42 1.45 1.39 1.44 1.40 1.43 1.41', spread: 'sem' as const } } },
    form('R = a b/(a + b)', { a: ['100', '5', 'ohm'], b: ['220', '11', 'ohm'] }), form('n = sin(i)/sin(r)', { i: ['45', '1', '°'], r: ['28', '1', '°'] }), form('Q = m c ΔT', { m: ['100.0', '0.1', 'g'], c: ['4.18', '0', 'J/(g K)'], DeltaT: ['12.0', '0.5', '°C'] }),
    form('n = p V/(R T)', { p: ['101300', '100', 'Pa'], V: ['2.45', '0.01', 'dm^3'], R: ['8.314', '0', 'J/(mol K)'], T: ['22.0', '0.5', '°C'] }), form('F = G m_1 m_2/r^2', { G: ['6.674e-11', '0', 'N m^2 kg^-2'], m_1: ['5.97e24', '1%', 'kg'], m_2: ['7.35e22', '1%', 'kg'], r: ['3.84e8', '1e6', 'm'] }), form('v = 331 + 0.6 T', { T: ['20', '1', '°C'] })].flatMap(both)
  fs.writeFileSync(path.join(dir, 'a.tex'), `\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n${all.map((w) => `So ${answerTex(w)}.\n${workingTex(w)}`).join('\n\n')}\n\\end{document}\n`)
  const r = spawnSync(tex!, ['-interaction=nonstopmode', '-halt-on-error', 'a.tex'], { cwd: dir, encoding: 'utf8' }); fs.rmSync(dir, { recursive: true, force: true })
  assert.equal(r.status, 0, r.stdout.slice(-1500)); assert.ok(!/^Overfull|Warning/m.test(r.stdout), r.stdout.match(/^(Overfull|.*Warning).*$/m)?.[0])
})
test('thousands are not decimals, and typed digits stay', () => {
  assert.equal(plainNumber('12 500'), '12500'); assert.equal(plainNumber('1,234,567'), '1234567'); assert.equal(plainNumber('1,234.5'), '1234.5'); assert.equal(plainNumber('2,5'), '2.5'); assert.equal(plainNumber('0,250'), '0.250'); assert.equal(plainNumber('abc'), undefined)
  assert.ok(twoWays('1,500') && !twoWays('0,500') && !twoWays('1,50')); assert.throws(() => solve(form('v = 2d', { d: ['1,500', '', 'm'] })), /two ways/)
  assert.equal(typedNumber('6.62607e-34', 'J s'), '6.62607 × 10⁻³⁴ J s'); assert.equal(typedNumber('2.10'), '2.10')
})
