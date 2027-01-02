import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { commands, compute, freePrefix, fresh, fromGraph, heading, isLive, letters, merge, newColumn, paste, plotOf, prefixFor, read, renameSym, symFor, upToDate, usedIn, write, type Live } from '../shared/livedata.ts'
import { safe, unsafe } from '../shared/typed.ts'
import { findTool } from '../server/config.ts'
import { renderBlock } from '../web/src/render.ts'

const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} isn’t ${b}`)
/** Length and period of a pendulum, with T² worked out and g from the gradient. */
const pendulum = (): Live => {
  let l = paste({ ...fresh(), title: 'Pendulum', prefix: 'pendulum' }, 'Length (m)\tPeriod (s)\n0.200\t0.90\n0.400\t1.27\n0.600\t1.55\n0.800\t1.80\n1.000\t2.01', 0, 0)
  l.columns = l.columns.map((c) => ({ ...c, error: c.sym === 'L' ? '0.001' : '0.02' }))
  l.columns.push(newColumn(l, { name: 'Period squared', formula: 'T^2' }))
  l = { ...l, plot: { ...plotOf('c1', 'c3'), weighted: false }, results: [{ formula: 'g = 4pi^2/m', name: 'Gravity', unit: 'm s^-2', accepted: '9.81' }] }
  return l
}
const val = (l: Live, name: string) => compute(l).made.find((m) => m.name === name)?.text

const sheet = (t: string, x: Partial<Live> = {}): Live => ({ ...paste({ ...fresh(), prefix: 'run' }, t, 0, 0), ...x }), SPEED = 'Time (s)\tSpeed (m/s)\n1\t2.1\n2\t3.9\n3\t6.2\n4\t7.8'
const wanted = (formula: string, x = {}) => ({ formula, name: '', unit: '', accepted: '', ...x })

test('readings give a column, a gradient and a result, each with its uncertainty and unit', () => {
  const l = pendulum(), o = compute(l)
  assert.deepEqual(l.columns.map((c) => [c.name, c.sym, c.unit]), [['Length', 'L', 'm'], ['Period', 'T', 's'], ['Period squared', '', '']])
  assert.equal(o.units.c3, 's²'); near(o.cells.c3[1]!.value, 1.27 ** 2); near(o.cells.c3[1]!.error, 2 * 1.27 * 0.02)
  // Least squares by hand.
  const x = [0.2, 0.4, 0.6, 0.8, 1], y = [0.9, 1.27, 1.55, 1.8, 2.01].map((t) => t * t), mx = 0.6, my = y.reduce((a, b) => a + b) / 5
  const sxx = x.reduce((a, v) => a + (v - mx) ** 2, 0), m = x.reduce((a, v, i) => a + (v - mx) * (y[i] - my), 0) / sxx, c = my - m * mx, se = Math.sqrt(y.reduce((a, v, i) => a + (v - m * x[i] - c) ** 2, 0) / 3 / sxx)
  const k = o.known.get('m')!; near(k.q.value, m); near(k.q.error, se); assert.equal(k.q.unit, 's² m⁻¹')
  const g = o.results[0]; near(g.q!.value, (4 * Math.PI ** 2) / m); near(g.q!.error, (4 * Math.PI ** 2 * se) / m ** 2); assert.equal(g.sym, 'g'); assert.equal(g.why, '')
  assert.equal(g.agrees, Math.abs(g.q!.value - 9.81) <= g.q!.error)
  for (const n of ['pendulumTable', 'pendulumGraph', 'pendulumGradient', 'pendulumGradientValue', 'pendulumIntercept', 'pendulumRSquared', 'pendulumg', 'pendulumgWorking', 'pendulumgAccepted', 'pendulumgDifference', 'pendulumgAgreement', 'pendulumMeanT', 'pendulumCount']) assert.ok(o.made.some((x) => x.name === n), n)
  assert.ok(o.made.every((x) => /^[A-Za-z]+$/.test(x.name))); assert.equal(new Set(o.made.map((x) => x.name)).size, o.made.length)
})
test('correcting one reading changes everything that came from it, and nothing else', () => {
  const a = pendulum(), b = pendulum(); b.rows[4].c2 = '2.15' // an end one, as the middle one can’t tilt the line
  const x = compute(a).made, y = compute(b).made, changed = y.filter((m) => x.find((k) => k.name === m.name)!.tex !== m.tex).map((m) => m.name)
  for (const n of ['pendulumTable', 'pendulumGraph', 'pendulumGradient', 'pendulumg', 'pendulumgWorking', 'pendulumgDifference', 'pendulumMaxT']) assert.ok(changed.includes(n), n)
  for (const n of ['pendulumMeanL', 'pendulumMinL', 'pendulumCount', 'pendulumgAccepted']) assert.ok(!changed.includes(n), n)
})
test('the uncertainty of the gradient can come from the steepest and shallowest lines', () => {
  const l = pendulum(); l.plot!.sure = 'lines'
  const o = compute(l); near(o.known.get('m')!.q.error, o.lines!.dm); near(o.known.get('c')!.q.error, o.lines!.dc)
})
test('repeated readings are averaged, with half their range or the uncertainty of one, whichever is bigger', () => {
  let l = paste(fresh(), 'Length (m)\tTime 1 (s)\tTime 2 (s)\tTime 3 (s)\n0.2\t1.0\t1.2\t1.1\n0.4\t2.0\t2.0\t2.0\n0.6\t3.0\t\t3.1', 0, 0)
  assert.deepEqual(l.columns.map((c) => c.sym), ['L', 't_1', 't_2', 't_3'])
  l.columns = l.columns.map((c) => (c.sym.startsWith('t') ? { ...c, error: '0.02' } : c)); l = { ...l, prefix: 'run' }; l.columns.push(newColumn(l, { sym: 't', formula: 'mean(t_1, t_2, t_3)' }))
  const c = compute(l).cells.c5; near(c[0]!.value, 1.1); near(c[0]!.error, 0.1); near(c[1]!.error, 0.02); near(c[2]!.value, 3.05); near(c[2]!.error, 0.05); assert.equal(compute(l).units.c5, 's')
})
test('a reading can have its own uncertainty, and mistakes are explained', () => {
  const l = pendulum(); l.rows[1].c2 = '1.27 ± 0.05'; l.rows[3].c2 = 'abc'
  const o = compute(l); near(o.cells.c2[1]!.error, 0.05); near(o.cells.c3[1]!.error, 2 * 1.27 * 0.05); assert.equal(o.cells.c2[3], undefined); assert.match(o.why.c2, /Row 4 isn’t a number/); assert.equal(o.fit!.rest!.length, 4)
  const why = (f: string) => { const k = pendulum(); k.results[0].formula = f; return compute(k).results[0].why }
  assert.match(why('g = q/m'), /doesn’t know what q is/); assert.match(why('g = T/m'), /whole column.*mean_T/); assert.match(why('4pi^2/m'), /Start with a letter/); assert.match(why('m = 2'), /already means the gradient/); assert.match(why('g = 4pi^2/('), /./)
  const loop = pendulum(); loop.columns[2] = { ...loop.columns[2], sym: 'Q', formula: 'Q^2' }; assert.match(compute(loop).why.c3, /worked out from itself/)
  const k = pendulum(); k.constants = [{ sym: 'm', value: '2', error: '', unit: 'kg' }]; assert.match(compute(k).constants[0], /already means the gradient/)
  assert.equal(val({ ...fresh(), prefix: 'x' }, 'xTable'), undefined)
})
test('constants, results used in results, and an uncertainty that would be counted twice', () => {
  const l = pendulum(); l.constants = [{ sym: 'M', value: '5.97e24', error: '1%', unit: 'kg' }]
  l.results.push({ formula: 'F = M*g', name: '', unit: 'N', accepted: '' }, { formula: 'z = g*m', name: '', unit: '', accepted: '' })
  const o = compute(l); near(o.results[1].q!.value / 1e25, (5.97 * o.results[0].q!.value) / 10); assert.equal(o.results[1].q!.unit, 'N'); assert.ok(o.results[2].warnings.some((w) => /counted twice/.test(w))); assert.ok(!o.results[1].warnings.some((w) => /counted twice/.test(w)))
})
test('points exactly on a line have no uncertainty, and never a silly one', () => {
  const l = { ...paste(fresh(), '1 2\n2 4\n3 6', 0, 0), prefix: 'flat' }; assert.equal(compute(l).known.get('m')!.q.error, 0); assert.equal(val(l, 'flatGradient'), '2')
})
test('the file reads back the same, keeps commands that are still in use, and survives a damaged line', () => {
  const l = pendulum(), made = compute(l).made, src = write(l, made, ['pendulumOld', 'pendulumg']), back = read(src)!
  assert.equal(back.bad, 0); assert.deepEqual(compute(back.live).made, made); assert.equal(write(back.live, compute(back.live).made, ['pendulumOld']), src); assert.ok(isLive(src))
  assert.match(src, /\\newcommand\{\\pendulumOld\}\{\\textbf\{\?\?\}\}/); assert.ok(!/pendulumg\}\{\\textbf/.test(src))
  const cut = read(src.replace('{"c1":"0.600","c2":"1.55"}', '{"c1":"0.600","c2'))!; assert.equal(cut.bad, 1); assert.equal(cut.live.rows.length, 4); assert.equal(read('\\section{Hi}'), undefined)
})
test('names, headings, letters and renaming', () => {
  assert.equal(prefixFor('Pendulum run 2'), 'pendulumRunTwo'); assert.equal(prefixFor('In'), 'inSet'); assert.equal(prefixFor('Table'), 'tableSet'); assert.equal(prefixFor('Élan vital'), 'elanVital'); assert.equal(prefixFor('数据'), 'dataSet'); assert.equal(letters('T_0'), 'TZero')
  assert.deepEqual(heading('Length L (m)'), { name: 'Length L', unit: 'm' }); assert.deepEqual(heading('Speed / m s^-1'), { name: 'Speed', unit: 'm s⁻¹' }); assert.deepEqual(heading('Mark (out of 10)'), { name: 'Mark (out of 10)', unit: '' })
  assert.equal(symFor('Trial 2', []), 'T_2'); assert.equal(symFor('Mass', ['m']), 'm_2')
  const l = pendulum(); l.results.push({ formula: 'q = mean_T * 2', name: '', unit: '', accepted: '' })
  const r = renameSym(l, 'c2', 'P_0'); assert.equal(r.columns[2].formula, 'P_0^2'); assert.equal(r.results[1].formula, 'q = mean_P0 * 2'); assert.equal(compute(r).results[1].why, ''); assert.deepEqual(compute(r).cells.c3, compute(l).cells.c3)
  assert.deepEqual(usedIn('The value \\pendulumg{} and \\pendulumTable, not \\pendulum or \\newcommand{\\pendulumX}', 'pendulum'), ['pendulumg', 'pendulumTable'])
})
test('the live preview can read every command back from the file', () => {
  const l = pendulum(), made = compute(l).made, c = commands(write(l, made, ['pendulumOld']))!
  for (const m of made) assert.equal((m.tex.includes('\n') ? c.long : c.short)['\\' + m.name], m.tex, m.name)
  assert.equal(c.short['\\pendulumOld'], '\\textbf{??}'); assert.equal(c.prefix, 'pendulum'); assert.equal(commands('\\newcommand{\\a}{b}'), undefined)
  const ix = { labels: [], cites: [], outline: [], macros: c.short, blocks: c.long } as unknown as Parameters<typeof renderBlock>[1]['ix'], draw = (s: string) => renderBlock(s, { ix, image: () => undefined })
  for (const m of made.filter((m) => m.form !== 'graph')) { const h = draw(m.form === 'working' ? `\\[\\${m.name}\\]` : `\\${m.name}{}`); assert.ok(h && !/class="raw"|katex-error/.test(h), m.name) }
  assert.equal(draw(safe('x^')), '<p>x^</p>')
})
test('two people changing the readings at once both keep their changes', () => {
  const base = pendulum(), mine = structuredClone(base), theirs = structuredClone(base)
  mine.rows[0].c2 = '0.91'; mine.rows.push({ c1: '1.2', c2: '2.2' }); mine.results[0].accepted = '9.8'; mine.columns[0].error = '0.002'
  theirs.rows[3].c2 = '1.79'; theirs.rows[0].c1 = '0.201'; theirs.columns.push(newColumn(theirs, { name: 'Mass', sym: 'M' })); theirs.results.push({ formula: 'h = 2*m', name: '', unit: '', accepted: '' }); theirs.title = 'Swing'
  const o = merge(base, mine, theirs)
  assert.deepEqual(o.rows[0], { c1: '0.201', c2: '0.91' }); assert.equal(o.rows[3].c2, '1.79'); assert.equal(o.rows.length, 6); assert.equal(o.results[0].accepted, '9.8'); assert.equal(o.results.length, 2); assert.equal(o.columns.length, 4); assert.equal(o.columns[0].error, '0.002'); assert.equal(o.title, 'Swing')
  const cut = structuredClone(base); cut.columns.pop(); assert.equal(merge(base, cut, theirs).columns.length, 3); assert.equal(merge(base, base, cut).columns.length, 2); assert.deepEqual(merge(base, mine, base), mine)
})
test('a graph already in the document becomes live data with the same numbers', () => {
  const g = { data: 'x, y\n0.20, 0.90\n0.40, 1.27\n0.60, 1.55', x: 'Length (m)', y: 'Period (s)', caption: 'Period against length', kind: 'linear' as const, bars: true, extremes: false, equation: true, zero: false, dx: '0.001', dy: '0.02' }
  const l = fromGraph(g); assert.deepEqual(l.rows[0], { c1: '0.20', c2: '0.90' }); assert.deepEqual(l.columns.map((c) => [c.name, c.sym, c.unit, c.error]), [['Length', 'L', 'm', '0.001'], ['Period', 'T', 's', '0.02']])
  const four = fromGraph({ ...g, data: '1 2 0.1 0.2\n2 4 0.1 0.3', dx: '', dy: '' }); assert.deepEqual(four.rows[1], { c1: '2 ± 0.1', c2: '4 ± 0.3' }); near(compute(four).cells.c2[1]!.error, 0.3)
})
test('a number is never read a thousand times too small', () => {
  const means = (t: string) => compute(sheet(t)).cells.c1.slice(0, 2).map((c) => c?.value), why = (t: string) => compute(sheet(t)).why.c1
  assert.deepEqual(means('1,500\t1\n2,500\t2'), [undefined, undefined]); assert.match(why('1,500\t1\n2,500\t2'), /Row 1 is left out, because 1,500 can be read in two ways\. Type 1500 or 1\.500\./)
  assert.deepEqual(means('1,500\t1\n2,500\t0.2'), [1500, 2500]); assert.deepEqual(means('1,500\t1\n2,5\t2'), [1.5, 2.5]); assert.deepEqual(means('1,500\t1,5\n2,500\t2,5'), [1.5, 2.5])
  assert.deepEqual(means('1,234,567\t1\n12 500\t2'), [1234567, 12500]); assert.deepEqual(means('1,5 2,5\n2,5 3,5'), [1.5, 2.5])
})
test('one column copied on its own stays one column, each reading in its own row', () => {
  const got = (t: string) => { const l = paste({ ...fresh(), rows: [{ c2: '7' }, { c2: '8' }] }, t, 0, 0); return l.rows.filter((r) => r.c1 || r.c2).map((r) => [r.c1, r.c2]) }, seen = (t: string, n = 2) => compute(paste(fresh(), t, 0, 0)).cells.c1.slice(0, n).map((c) => c?.value)
  assert.deepEqual(got('1,5\n2,7'), [['1,5', '7'], ['2,7', '8']]); assert.deepEqual(seen('1,5\n2,7'), [1.5, 2.7]) // the column beside it is left alone
  for (const t of ['12\u202f500\n13\u202f250', '12\u00a0500\n13\u00a0250']) { assert.equal(got(t)[0][1], '7'); assert.deepEqual(seen(t), [12500, 13250]) }
  assert.deepEqual(seen('1,234,567\n2,345,678'), [1234567, 2345678]); assert.deepEqual(got('1.5\n\n2.5').map((r) => r[0]), ['1.5', '', '2.5'])
  const one = paste(fresh(), 'Mass (g)\n1,5\n2,5', 0, 0); assert.deepEqual([one.columns[0].name, one.columns[0].unit, one.rows[0].c1], ['Mass', 'g', '1,5'])
  const two = paste(fresh(), 'Length (m) Time (s)\n1 2\n3 4', 0, 0); assert.deepEqual(two.columns.map((c) => [c.name, c.unit]), [['Length', 'm'], ['Time', 's']]); assert.deepEqual(two.rows[1], { c1: '3', c2: '4' })
  // 120 says nothing about the comma when the next column is full of decimal commas.
  assert.deepEqual(compute(sheet('1,500\t2,5\n120\t3,5')).cells.c1.slice(0, 2).map((c) => c?.value), [1.5, 120])
})
test('digits are kept as they were typed', () => {
  const l = sheet('Time (s)\tSpeed (m/s)\n1.0\t2.10\n2.0\t3.90\n3.0\t6.20', { results: [wanted('h = m', { accepted: '6.62607e-34' }), wanted('g = 2m', { accepted: '9,8067' })] })
  assert.equal(val(l, 'runMinv'), '2.10 m s⁻¹'); assert.equal(val(l, 'runhAccepted'), '6.62607 × 10⁻³⁴ m s⁻²'); assert.equal(val(l, 'rungAccepted'), '9.8067 m s⁻²')
})
test('a unit Photon doesn’t know costs only the unit, never the readings', () => {
  for (const unit of ['£', 'cells']) { const l = sheet(SPEED); l.columns[1].unit = unit; const o = compute(l); assert.equal(o.cells.c2.filter(Boolean).length, 4, unit); assert.ok(o.why.c2, unit); near(o.known.get('m')!.q.value, 1.94) }
  const l = sheet('Time (s)\tCount\n1\t2.1\n2\t3.9\n3\t6.2\n4\t7.8'); assert.equal(compute(l).known.get('m')!.q.unit, 's⁻¹')
  const ms = sheet(SPEED); ms.columns[1].unit = 'ms^-1'; assert.match(compute(ms).why.c2, /per millisecond/)
})
test('Greek letters work, and a letter that already means something is pointed out', () => {
  const l = sheet(SPEED); l.columns[0].sym = 'θ'; l.columns.push(newColumn(l, { name: 'Twice', formula: '2θ' })); l.results = [wanted('k = mean_θ')]
  const o = compute(l); assert.deepEqual(o.cells.c3.slice(0, 4).map((c) => c!.value), [2, 4, 6, 8]); near(o.results[0].q!.value, 2.5); assert.ok(o.made.every((m) => /^[A-Za-z]+$/.test(m.name)))
  const e = sheet(SPEED); e.columns[0].sym = 'e'; assert.match(compute(e).why.c1, /2\.718/); assert.notEqual(symFor('Efficiency', []), 'e')
})
test('a name from a chemist survives a table', () => {
  assert.equal(safe('[NaOH]'), '{}[NaOH]'); assert.equal(unsafe('{}[NaOH]'), '[NaOH]'); assert.equal(unsafe(safe('a [b] θ ≤ x₂')), 'a [b] θ ≤ x₂')
  const l = sheet(SPEED); l.columns[0].name = '[NaOH]'; assert.match(val(l, 'runTable') ? compute(l).made.find((m) => m.form === 'table')!.tex : '', /\\toprule\s*\{\}\[NaOH\]/)
})
test('words typed with maths in them come out as they look', () => {
  for (const [a, b] of [['Eₐ', 'E$_{a}$'], ['$θ$', '$\\theta$'], ['\\theta_0 (rad)', '$\\theta_{0}$ (rad)'], ['\\sqrt{L}', '$\\sqrt{L}$'], ['^{14}C', '$^{14}$C'], ['\\ce{H2O}', '\\ce{H2O}'], ['|V|', '$|$V$|$'], ['x^', 'x\\textasciicircum{}'], ['cost $5 and $6', 'cost \\$5 and \\$6']]) assert.equal(safe(a), b)
  for (const a of ['Eₐ', '|V|', 'aₙ', 'θ²', 'cost $5 and $6']) assert.equal(unsafe(safe(a)), a)
})
test('two results can have nearly the same letter or the same name', () => {
  const l = sheet(SPEED, { results: [wanted('V_0 = 2c', { name: 'Speed' }), wanted('v_0 = 3c', { name: 'Speed' })] }), o = compute(l), names = o.made.map((m) => m.name)
  assert.equal(new Set(names).size, names.length); assert.ok(o.results[0].cmd !== o.results[1].cmd && o.results.every((r) => names.includes(r.cmd!)))
  near(o.results[1].q!.value, 1.5 * o.results[0].q!.value)
  // Nothing says how far off this one could be, so nothing says whether it agrees.
  const two = sheet('1\t2\n2\t4', { results: [wanted('g = 5m', { accepted: '9.8' })] }), g = compute(two).results[0]; assert.equal(g.agrees, undefined); assert.equal(val(two, 'rungAgreement'), undefined); assert.equal(g.difference, '2%')
})
test('a letter is renamed wherever it is used, and nowhere else', () => {
  const l = sheet(SPEED); l.columns[0].sym = 'T'; l.columns[1].sym = 'P'; l.columns.push(newColumn(l, { formula: '2T^2 + aT + T_1 - Tp + 4pi^2T' })); l.results = [wanted('g = 2mean_T')]
  const to = (s: string) => { const r = renameSym(l, 'c1', s); return [r.columns[0].sym, r.columns[2].formula, r.results[0].formula] }
  assert.deepEqual(to('X'), ['X', '2X^2 + aT + T_1 - Tp + 4pi^2X', 'g = 2mean_X']); assert.equal(to('P')[1], l.columns[2].formula) // P is another column
})
test('commands never take a name that LaTeX or other data has', () => {
  assert.notEqual(prefixFor('Time'), 'time') // \time with s after it is \times
  assert.deepEqual(usedIn('\\pendulumTwoTable and \\pendulumg', 'pendulum', ['pendulum', 'pendulumTwo']), ['pendulumg'])
  assert.equal(freePrefix('Pendulum', [], []), 'pendulum'); assert.notEqual(freePrefix('Pendulum', ['pendulumTable'], ['pendulum']), 'pendulum')
})
test('rows and columns added or removed by two people at once all arrive', () => {
  const rows = (...a: [number, number][]) => a.map(([x, y]) => ({ c1: String(x), c2: String(y) })), base = { ...fresh(), rows: rows([1, 2], [2, 4], [3, 6], [4, 8]) }
  const both = (m: Live['rows'], t: Live['rows']) => merge(base, { ...base, rows: m }, { ...base, rows: t }).rows.map((r) => `${r.c1}:${r.c2}`).join(' ')
  assert.equal(both(rows([2, 4], [3, 6], [4, 8]), rows([1, 2], [2, 4], [3, 6], [4, 9])), '2:4 3:6 4:9'); assert.match(both([...base.rows, ...rows([5, 10])], [...base.rows, ...rows([6, 12])]), /4:8 (5:10 6:12|6:12 5:10)$/)
  const add = (sym: string, v: string): Live => ({ ...base, columns: [...base.columns, newColumn(base, { sym })], rows: base.rows.map((r) => ({ ...r, c3: v })) }), o = merge(base, add('M', '7'), add('V', '8'))
  assert.deepEqual(o.columns.map((c) => c.sym).filter(Boolean).sort(), ['M', 'V']); for (const [s, v] of [['M', '7'], ['V', '8']]) assert.ok(o.rows.every((r) => r[o.columns.find((c) => c.sym === s)!.id] === v), s)
})
test('a file from Windows, a newer Photon or someone’s own hand is noticed', () => {
  const l = pendulum(), o = compute(l), src = write(l, o.made)
  assert.ok(upToDate(src, o.made)); assert.ok(upToDate(src.replace(/\n/g, '\r\n'), o.made)); assert.deepEqual(read(src.replace(/\n/g, '\r\n'))!.live, read(src)!.live)
  assert.ok(!upToDate(src.replace('"c2":"1.27"', '"c2":"1.37"'), compute(read(src.replace('"c2":"1.27"', '"c2":"1.37"'))!.live).made)); assert.ok(!read(src)!.newer); assert.ok(read(src.replace('% Photon data: {', '% Photon data: {"version":2,'))!.newer)
})
test('every command compiles in an ordinary document, in text and in maths', { skip: !findTool('pdflatex') }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-live-'))
  try {
    const odd = { ...paste({ ...fresh(), title: 'Odd one', prefix: 'oddOne' }, 'Temperature (°C)\tCost & tax #1 (%)\tVolume (cm^3)\n-5\t1.5e-7\t10 ± 1\n10\t2.5e-7\t12 ± 2\n25\t3.9e-7\t15 ± 1\n40\t5.1e-7\t19 ± 3', 0, 0) }
    odd.plot = { ...plotOf('c1', 'c3'), kind: 'quadratic', residuals: true, extremes: true }; odd.results = [{ formula: 'k_0 = a*2', name: '50% “odd” & more', unit: '', accepted: '0' }]
    const signs = sheet('[NaOH] ≤ 2 (mol)\tΔT of H₂O } x̄ ∝ √λ\tRate s⁻¹ { Ω − θ\n1\t2\t3\n2\t4.1\t5\n3\t5.9\t8', { prefix: 'signs' }); signs.columns[0].sym = 'θ'; signs.columns[1].error = '0.2'; signs.columns[0].unit = '°'
    const typed = sheet('\\theta_0 or $θ₁$ (rad)\tEₐ |V| ∓ x̂ ⅓ ⇌ ℏ\t^{14}C at 90^\\circ x^\n1\t2\t3\n2\t4.1\t5\n3\t5.9\t8', { prefix: 'typed' })
    const sets = [signs, typed, pendulum(), odd, { ...pendulum(), prefix: 'sine', plot: { ...plotOf('c1', 'c2'), kind: 'power' as const, sure: 'lines' as const } }]
    let body = ''
    sets.forEach((l, i) => {
      const o = compute(l), src = write(l, o.made, [`${l.prefix}Gone`]); fs.writeFileSync(path.join(dir, `d${i}.tex`), src)
      for (const m of o.made) body += m.form === 'table' ? `\\begin{table}[htbp]\\centering\\caption{T}\\${m.name}\\end{table}\n` : m.form === 'graph' ? `\\begin{figure}[htbp]\\centering\\${m.name}\\caption{G}\\end{figure}\n` : m.form === 'working' ? `\\begin{equation*}\n\\${m.name}\n\\end{equation*}\n` : `Value \\${m.name}{} here${/^\\ensuremath/.test(m.tex) ? `, and $x = \\${m.name}$` : ''}.\n\n`
      body += `\\${l.prefix}Gone{}\n`
    })
    fs.writeFileSync(path.join(dir, 'main.tex'), `\\documentclass{article}\n\\usepackage{amsmath,booktabs,pgfplots}\\pgfplotsset{compat=1.18}\n${sets.map((_, i) => `\\input{d${i}}`).join('')}\n\\begin{document}\n${body}\\catcode59=13 \\def;{?}\\signsGraph\\end{document}\n`)
    let out = ''
    try { out = execFileSync(findTool('pdflatex')!, ['-interaction=nonstopmode', '-halt-on-error', 'main.tex'], { cwd: dir, encoding: 'utf8' }) } catch (e) { assert.fail((e as { stdout: string }).stdout.split('\n').filter((x) => /^!|^l\.\d/.test(x)).join('\n')) }
    assert.match(out, /Output written/); assert.doesNotMatch(out, /Missing character/)
    if (process.env.KEEP) fs.copyFileSync(path.join(dir, 'main.pdf'), process.env.KEEP)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
