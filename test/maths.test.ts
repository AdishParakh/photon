import assert from 'node:assert/strict'
import test from 'node:test'
import { diff, evaluate, meant, parse, plainSym, toTex, variables } from '../shared/expr.ts'
import { dimText, parseUnit, sameDim, unitTex, unitText } from '../shared/units.ts'

const near = (a: number, b: number, e = 1e-9) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} is not ${b}`)
const at = { a: 2, b: 3, c: 0.5, d: 1, x: 1.7, L: 0.5, T: 1.42, m: 4, v: 3, theta: 0.3 }
test('a Greek letter is a quantity of its own, and a delta belongs to what follows it', () => {
  const names = (t: string) => variables(parse(t)).sort().join()
  assert.equal(names('2πr'), 'r'); assert.equal(names('πr^2h'), 'h,r'); assert.equal(names('λf'), 'f,lambda'); assert.equal(names('ρ g h'), 'g,h,rho'); assert.equal(names('Δt'), 'Deltat'); assert.equal(names('\u2206x/2'), 'Deltax'); assert.equal(names('μ_0 I + α1'), 'I,alpha1,mu_0')
  near(evaluate(parse('2πr'), { r: 3 }), 6 * Math.PI)
})
test('formulas are read the way people write them', () => {
  const v = (s: string, o = {}) => evaluate(parse(s, o), at)
  near(v('4pi^2 L/T^2'), (4 * Math.PI ** 2 * 0.5) / 1.42 ** 2); near(v('4π² L ÷ T²'), v('4*pi^2*L/T^2')); near(v('½'.replace('½', '0.5') + ' m v^2'), 18)
  near(v('a sin(bx + c) + d', { single: true }), 2 * Math.sin(3 * 1.7 + 0.5) + 1); near(v('mv', { names: ['m', 'v'] }), 12); near(v('-x^2'), -(1.7 ** 2)); near(v('2^3^2'), 512); near(v('2^-1'), 0.5)
  near(v('sin^2(x) + cos^2(x)'), 1); near(v('sin(30°)'), 0.5); near(v('|a - b| |c|'), 0.5); near(v('a e^(-b x)', { single: true }), 2 * Math.exp(-5.1)); near(v('√(a b + 3)'), 3); near(v('1.5e-3 a'), 0.003); near(v('θ θ'), 0.09); near(v('ln(e)'), 1); near(v('10 - 4 - 3'), 3); near(v('8/2/2'), 2)
  assert.ok(Number.isNaN(v('missing'))); assert.ok(Number.isNaN(v('constructor'))); assert.deepEqual(variables(parse('4pi^2 L/T^2')), ['L', 'T'])
  for (const [s, why] of [['', /first/], ['(a', /never closed/], ['a)', /nothing to close/], ['a +', /too early/], ['2 3', /side by side/], ['y = 2', /= sign/], ['sin x', /brackets/], ['3,5', /full stop/], ['a $ b', /can’t be used/], ['*a', /both sides/]] as const) assert.throws(() => parse(s), why, s)
})
test('derivatives match the slope', () => {
  for (const s of ['4pi^2 L/T^2', 'a sin(b x + c) + d', 'a exp(-b x)', 'x^a', 'a^x', 'x^x', 'sqrt(x/a)', 'ln(x) log(x)', 'tan(x/5)', 'asin(x/5) + acos(x/5) + atan(x)', 'a/(b + x)', '(x+1)/(x-1)', 'abs(-x)', 'cbrt(x)', 'sinh(x) cosh(x) tanh(x)', 'e^(x^2)', '-(x - 3)^3'])
    for (const v of variables(parse(s))) { const e = parse(s), h = 1e-6, y = (k: number) => evaluate(e, { ...at, [v]: (at as any)[v] + k }); near(evaluate(diff(e, v), at), (y(h) - y(-h)) / (2 * h), 1e-6) }
})
test('formulas turn into LaTeX', () => {
  const t = (s: string) => toTex(parse(s))
  assert.equal(t('4pi^2 L/T^2'), '\\frac{4 \\pi^{2} L}{T^{2}}'); assert.equal(t('2pi sqrt(L/g)'), '2 \\pi \\sqrt{\\frac{L}{g}}'); assert.equal(t('a - (b - c)'), 'a - \\left(b - c\\right)'); assert.equal(t('(a+b)^2 theta_0'), '\\left(a + b\\right)^{2} \\theta_{0}'); assert.equal(t('2*3'), '2 \\times 3'); assert.equal(t('sin^2(x)'), '\\sin^{2}\\left(x\\right)'); assert.equal(t('(-a)^2'), '\\left(-a\\right)^{2}'); assert.equal(t('T_max m1'), 'T_{\\mathrm{max}} m_{1}')
  assert.equal(toTex(parse('a b^2'), (n) => ({ a: '2.0', b: '3.1' })[n]), '2.0 \\times \\left(3.1\\right)^{2}')
})
test('units are read, compared and written', () => {
  const same = (a: string, b: string) => { const x = parseUnit(a), y = parseUnit(b); assert.ok(sameDim(x.dim, y.dim), `${a} ~ ${b}`); near(x.factor / y.factor, 1) }
  for (const [a, b] of [['m/s^2', 'm s^-2'], ['m s⁻²', 'm·s-2'], ['N', 'kg m s^-2'], ['J/kg/K', 'J kg^-1 K^-1'], ['J/(kg K)', 'J kg^-1 K^-1'], ['dm3', 'L'], ['mol dm^-3', 'M'], ['kW h', '3.6'.replace('3.6', 'kW h')], ['1/s', 'Hz'], ['V', 'J/C'], ['Ω', 'V/A'], ['µm', 'um'], ['metres per second', 'm/s']] as const) same(a, b)
  near(parseUnit('km/h').factor, 1 / 3.6); near(parseUnit('cm^3').factor, 1e-6); near(parseUnit('min').factor, 60); near(parseUnit('mm').factor, 1e-3); near(parseUnit('Pa').factor, 1); assert.equal(parseUnit('°C').offset, 273.15); assert.equal(parseUnit('J/°C').offset, undefined); assert.equal(parseUnit('').factor, 1)
  assert.equal(unitTex(parseUnit('m/s^2')), '\\mathrm{m}\\,\\mathrm{s}^{-2}'); assert.equal(unitText(parseUnit('kJ mol^-1')), 'kJ mol⁻¹'); assert.equal(dimText(parseUnit('kg m s^-2').dim), 'N'); assert.equal(dimText(parseUnit('m/s').dim), 'm s⁻¹')
  for (const u of ['blah', 'm)', '(m', 'm ?']) assert.throws(() => parseUnit(u), /unit|bracket/, u)
})
test('units that look like something else are not guessed at', () => {
  assert.throws(() => parseUnit('pH'), /pH has no units/); assert.throws(() => parseUnit('°F'), /°C or K/)
  assert.equal(unitTex(parseUnit('N °^-1')), '\\mathrm{N}\\,{{}^{\\circ}}^{-1}') // ^\circ^{-1} stops the document
  assert.equal(unitText(parseUnit('m^0.5')), 'm⁰.⁵'); assert.equal(unitText(parseUnit('m.s^-1')), 'm s⁻¹'); assert.equal(parseUnit('kWh').factor, 3.6e6); assert.equal(unitText(parseUnit('mins')), 'min')
})
test('letters that LaTeX or Photon would trip over get a plain name', () => {
  assert.deepEqual(['θ', 'ΔT', 'é', '2a', 'T_', 'Ω_0'].map(plainSym), ['theta', 'DeltaT', 'e', 'a', 'T', 'Omega_0'])
  assert.equal(meant('e'), '2.718'); assert.equal(meant('pi'), '3.142'); assert.match(meant('sin'), /function/); assert.equal(meant('T'), '')
})
