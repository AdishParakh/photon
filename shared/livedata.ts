// Readings kept in one file, with every number, table and graph that comes from them written underneath as LaTeX commands.
// The document only ever uses the commands, so correcting one reading puts the whole document right, on Overleaf too.
import { ExprError, meant, parse, plainSym } from './expr.ts'
import { apart, equation, gradients, graphTex, parseData, show, work, type Fit, type Gradients, type Graph, type Kind } from './fit.ts'
import { safe } from './typed.ts'
import { alone, amount, average, commas, perMs, plainName, plainNumber, propagate, readFormula, readNumber, symbol, twoWays, typedNumber, UncertainError, whichWay, working, type Covariance, type Method, type Quantity } from './uncertain.ts'
import { parseUnit, UnitError, unitTex, unitText } from './units.ts'

/** A column you type into has no formula. `id` never changes, so renaming a column can't lose its readings. */
export interface Column { id: string; name: string; sym: string; unit: string; error: string; formula: string; spread?: 'range' | 'sem'; hidden?: boolean }
export interface Constant { sym: string; value: string; error: string; unit: string }
export interface Wanted { formula: string; name: string; unit: string; accepted: string }
/** `sure` is where the uncertainty of a gradient comes from: the fit, or the steepest and shallowest lines. */
export interface Plot { x: string; y: string; kind: Kind; bars: boolean; extremes: boolean; equation: boolean; zero: boolean; residuals: boolean; weighted: boolean; formula?: string; guess?: Record<string, string>; sure: 'fit' | 'lines' }
export interface Live { title: string; prefix: string; method: Method; sf: number; columns: Column[]; rows: Record<string, string>[]; constants: Constant[]; plot?: Plot; results: Wanted[] }

export const TOP = '% Photon live data. In Photon, press “Edit this data” to change the readings.'
const REST = '% Everything below is worked out from the lines above, and written again each time they change.'
const KINDS = ['data', 'column', 'row', 'constant', 'plot', 'result'] as const

// ---------- what can be worked out ----------
export interface Cell { value: number; error: number; text?: string; own?: boolean; give?: string }
/** One command in the file. `tex` is what it stands for, and `text` the same in plain words, to show in a list. */
export interface Made { name: string; label: string; tex: string; text: string; form: 'full' | 'value' | 'error' | 'percent' | 'table' | 'graph' | 'working' | 'equation' | 'plain'; of: string; group: 'graph' | 'result' | 'column' | 'whole' }
export interface Found { sym: string; cmd?: string; q?: Quantity; why: string; warnings: string[]; accepted?: number; difference?: string; agrees?: boolean }
export interface Computed {
  cells: Record<string, (Cell | undefined)[]>; units: Record<string, string>; why: Record<string, string>
  graph?: Graph; fit?: Fit; lines?: Gradients; plotWhy: string; exact: boolean
  constants: string[]; results: Found[]; known: Map<string, { q: Quantity; what: string; cmd?: string }>; made: Made[]
}
const AVERAGE = /^\s*(?:mean|average|avg)\s*\(([^()]*)\)\s*$/i
const message = (e: unknown) => { if (e instanceof UncertainError || e instanceof ExprError || e instanceof UnitError) return e.message; throw e }
const clean = (x: number) => +x.toPrecision(13)
const key = (sym: string) => sym.replace(/_/g, '')
const capital = (s: string) => s && s[0].toUpperCase() + s.slice(1)
const DIGITS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']
/** LaTeX commands can only have letters in their names. */
export const letters = (s: string) => s.normalize('NFD').replace(/\d/g, (d) => DIGITS[+d]).replace(/[^A-Za-z]/g, '')
export function prefixFor(title: string): string {
  const w = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[A-Za-z]+|\d/g) ?? [], p = letters(w.map((x, i) => (i ? capital(x) : x.toLowerCase())).join('')).slice(0, 24) || 'data'
  // Short names, and the starts of LaTeX’s own commands, could spell out a command that already exists.
  return p.length < 4 || /^(data|math|text|begin|left|right|section|chapter|page|line|item|label|cite|table|figure|caption|input|include|hyper|color|font|foot|head|margin|title|today|date|author|make|thick|time|limit|scale|range|square|cube|circle|dash|case|column|mark|model|position|pound|brace|primes?|photo|slid|theta|long|short|down|under|over|small|large|huge|normal|number|print|float|space|skip|vert|horiz|prop|sub|sup|not|change|test|open|name|star|first|fill)$/.test(p) ? `${p}Set` : p
}
/** The uncertainty typed for a whole column: 0.02, or 2%. */
function errorOf(s: string): { pct: boolean; d: number } | undefined {
  const t = s.trim().replace(/^(±|\+\/?-)\s*/, '')
  if (!t) return { pct: false, d: 0 }
  const pct = /%$/.test(t), d = readNumber(t.replace(/\s*%$/, ''))
  return d >= 0 ? { pct, d } : undefined
}
/** A change of a few per cent, or of millions. */
const percent = (x: number, tex: boolean) => (x && (x < 1e-3 || x >= 1e5) ? typedNumber(x.toExponential(1), '', tex) : String(+x.toPrecision(2))) + (tex ? '\\%' : '%')
const nameOf = (c: Column) => c.name.trim() || (c.sym ? plainName(c.sym) : 'this column')

export function compute(typed: Live): Computed {
  const letter = <T extends { sym: string }>(x: T): T => ({ ...x, sym: plainSym(x.sym) }), l: Live = { ...typed, columns: typed.columns.map(letter), constants: typed.constants.map(letter) }
  const n = l.rows.length, by = new Map(l.columns.filter((c) => c.sym).map((c) => [c.sym, c])), busy = new Set<string>()
  const o: Computed = { cells: {}, units: {}, why: {}, plotWhy: '', exact: false, constants: [], results: [], known: new Map(), made: [] }
  const fixed = new Map<string, Quantity>(), cells = l.columns.filter((c) => !c.formula.trim()).flatMap((c) => l.rows.map((r) => r[c.id] ?? ''))
  for (const k of l.constants) {
    let why = ''
    const value = readNumber(k.value), e = errorOf(k.error)
    try { parseUnit(k.unit); why = perMs(k.unit) ?? '' } catch (x) { why = message(x) }
    const ms = why && perMs(k.unit)
    if (!k.sym.trim()) why = k.value.trim() ? 'Give this a letter, so that formulas can use it.' : ''
    else if (by.has(k.sym)) why = `${plainName(k.sym)} is already one of your columns. Choose another letter.`
    else if (fixed.has(k.sym)) why = `${plainName(k.sym)} is here twice.`
    else if (meant(k.sym)) why = `In a formula, ${plainName(k.sym)} always means ${meant(k.sym)}. Choose another letter, such as ${k.sym[0]}_0.`
    else if (twoWays(k.value)) why = whichWay(k.value)
    else if (k.value.trim() && !Number.isFinite(value)) why = 'That value isn’t a number.'
    else if (!e) why = 'That uncertainty isn’t a number.'
    else if ((!why || ms) && Number.isFinite(value)) fixed.set(k.sym, { value, error: clean(e.pct ? (Math.abs(value) * e.d) / 100 : e.d), unit: k.unit.trim(), text: k.value.trim() })
    o.constants.push(why)
  }

  // ----- columns -----
  const column = (c: Column): (Cell | undefined)[] => {
    if (o.cells[c.id]) return o.cells[c.id]
    if (busy.has(c.id)) throw new UncertainError(`${capital(nameOf(c))} is worked out from itself. Change its formula.`)
    busy.add(c.id); o.units[c.id] = c.unit.trim(); o.why[c.id] = ''
    let out: (Cell | undefined)[] = Array(n).fill(undefined)
    const say = (s: string) => { o.why[c.id] ||= s }
    try {
      // The readings still count when their unit is one Photon can’t work with, such as £ or cells.
      try { parseUnit(c.unit) } catch { o.units[c.id] = ''; say(`Photon can’t use “${c.unit.trim()}” as a unit, so these numbers have none. To show it, put it in the name, like ${c.name.trim() || 'Price'} (${c.unit.trim()}).`) }
      const ms = perMs(c.unit); if (ms) say(ms)
      if (meant(c.sym)) say(`In a formula, ${plainName(c.sym)} always means ${meant(c.sym)}, so this column needs another letter.`)
      if (c.sym && by.get(c.sym) !== c) say(`Two columns are called ${plainName(c.sym)}. Give one of them another letter.`)
      if (!c.formula.trim()) {
        const e = errorOf(c.error)
        if (!e) say('The uncertainty isn’t a number. Type it like 0.02 or 2%.')
        const read = commas(l.rows.map((r) => r[c.id] ?? ''), cells)
        out = l.rows.map((r, i) => {
          const s = (r[c.id] ?? '').trim()
          if (!s) return
          const [v, d] = s.split(/\s*(?:±|\+\/?-)\s*(?=[\d.,])/).map(read), odd = [v, d ?? ''].find(twoWays), value = readNumber(v), own = d === undefined ? undefined : errorOf(d), use = own ?? e ?? { pct: false, d: 0 }
          if (odd) { say(`Row ${i + 1} is left out, because ${whichWay(odd)}`); return }
          if (!Number.isFinite(value) || (d !== undefined && !own)) { say(`Row ${i + 1} isn’t a number, so it’s left out.`); return }
          return { value, error: clean(use.pct ? (Math.abs(value) * use.d) / 100 : use.d), text: plainNumber(v)!, ...(own ? { own: true, give: d.trim() } : {}) }
        })
      } else if (AVERAGE.test(c.formula)) {
        const names = AVERAGE.exec(c.formula)![1].split(/[\s,;]+/).filter(Boolean), from = names.map((s) => by.get(s)), odd = names.find((_, i) => !from[i])
        if (odd) throw new UncertainError(`There’s no column called ${plainName(odd)}.`)
        if (from.length < 2) throw new UncertainError('Name the columns to average, like mean(T_1, T_2, T_3).')
        const all = from.map((f) => column(f!))
        if (!o.units[c.id]) o.units[c.id] = o.units[from[0]!.id]
        out = Array.from({ length: n }, (_, i) => {
          const got = all.map((a) => a[i]).filter((x) => x !== undefined)
          if (!got.length) return
          const m = average(got.map((x) => x.value), c.spread ?? 'range')
          return { value: clean(m.mean), error: clean(Math.max(got.length > 1 ? m.error : 0, ...got.map((x) => x.error))) }
        })
      } else {
        const f = readFormula(c.formula), odd = f.names.find((s) => !by.has(s) && !fixed.has(s))
        if (odd) throw new UncertainError(`Photon doesn’t know what ${plainName(odd)} is. Use the letters of your columns or constants.`)
        const from = f.names.filter((s) => by.has(s)).map((s) => [s, by.get(s)!, column(by.get(s)!)] as const)
        if (!from.length) throw new UncertainError('Use at least one of your columns in this formula.')
        let unit = o.units[c.id], set = !!unit
        out = Array.from({ length: n }, (_, i) => {
          if (from.some(([, , a]) => !a[i])) return
          const q: Record<string, Quantity> = Object.fromEntries([...f.names.filter((s) => fixed.has(s)).map((s) => [s, fixed.get(s)!]), ...from.map(([s, k, a]) => [s, { value: a[i]!.value, error: a[i]!.error, unit: o.units[k.id] }])])
          try {
            const r = propagate(f.e, q, l.method, { unit, name: f.name })
            if (!set) { unit = r.unit; set = true }
            const note = r.warnings.find((w) => /radians|2\.718|in K, not °C|as a temperature/.test(w)); if (note) say(note)
            if (!r.checked) say('The units in this formula don’t fit together, so the numbers are used as they are.')
            if (!Number.isFinite(r.value)) { say(`Row ${i + 1} has no answer, so it’s left out.`); return }
            return { value: clean(r.value), error: Number.isFinite(r.error) ? clean(r.error) : 0 }
          } catch (e) { say(`Row ${i + 1}: ${message(e)}`) }
        })
        o.units[c.id] = unit
      }
    } catch (e) { o.why[c.id] = message(e) }
    busy.delete(c.id)
    return (o.cells[c.id] = out)
  }
  for (const c of l.columns) column(c)

  // ----- names, and the numbers they stand for -----
  const taken = new Set<string>()
  const made = (suffix: string, m: Omit<Made, 'name'>) => { let name = l.prefix + suffix; for (let k = 66; taken.has(name); k++) name = l.prefix + suffix + String.fromCharCode(k); taken.add(name); o.made.push({ name, ...m }); return name }
  const maths = (t: string) => `\\ensuremath{${t}}`
  /** The same number four ways: whole, without its uncertainty, only the uncertainty, and that as a percentage. */
  const four = (suffix: string, label: string, q: Quantity, group: Made['group']) => {
    const p = { sf: l.sf, tex: true }, t = { sf: l.sf }, of = l.prefix + suffix, own = q.text && !(q.error > 0) ? q.text : undefined
    const cmd = made(suffix, { label, of, group, form: 'full', tex: maths((own && typedNumber(own, q.unit, true)) ?? amount(q.value, q.error, q.unit, p)), text: (own && typedNumber(own, q.unit)) ?? amount(q.value, q.error, q.unit, t) })
    if (!(q.error > 0)) return cmd
    made(`${suffix}Value`, { label, of, group, form: 'value', tex: maths(alone('value', q.value, q.error, q.unit, p)), text: alone('value', q.value, q.error, q.unit, t) })
    made(`${suffix}Error`, { label, of, group, form: 'error', tex: maths(alone('error', q.value, q.error, q.unit, p)), text: alone('error', q.value, q.error, q.unit, t) })
    if (q.value) { const c = (100 * q.error) / Math.abs(q.value), x = percent(c, true); made(`${suffix}Percent`, { label, of, group, form: 'percent', tex: /times/.test(x) ? maths(x) : x, text: percent(c, false) }) }
    return cmd
  }
  const shown = l.columns.filter((c) => !c.hidden && o.cells[c.id].some(Boolean))
  if (shown.length) made('Table', { label: 'Table', of: '', group: 'whole', form: 'table', tex: tableTex(l, o, shown), text: `${shown.length} ${shown.length === 1 ? 'column' : 'columns'}, ${l.rows.filter((_, i) => shown.some((c) => o.cells[c.id][i])).length} rows` })

  // ----- the graph ----- (French babel changes what ; is, which would leave the graph without an end)
  const P = l.plot, cx = P && l.columns.find((c) => c.id === P.x), cy = P && l.columns.find((c) => c.id === P.y), cov: Covariance[] = []
  if (P && cx && cy && cx !== cy) {
    const pts = l.rows.flatMap((_, i) => { const x = o.cells[cx.id][i], y = o.cells[cy.id][i]; return x && y ? [{ x: x.value, y: y.value, dx: x.error, dy: y.error }] : [] })
    const label = (c: Column, tex: boolean) => axis(c, o.units[c.id], tex), sure = pts.some((p) => p.dx || p.dy)
    const graph = (tex: boolean): Graph => ({ data: pts.map((p) => [p.x, p.y, p.dx, p.dy].map((v) => String(+v.toPrecision(12))).join('\t')).join('\n'), x: label(cx, tex), y: label(cy, tex), caption: '', kind: P.kind, bars: P.bars && sure, extremes: P.extremes, equation: P.equation, zero: P.zero, dx: '', dy: '', weighted: P.weighted, residuals: P.residuals, formula: P.formula, guess: P.guess })
    if (pts.length) o.graph = graph(false)
    const same = parseData(o.graph?.data ?? '').points
    if (pts.length > 1 && !(P.kind === 'custom' && !P.formula?.trim())) { const r = work(same, P.kind, P); o.fit = r.fit; o.plotWhy = r.why }
    // LaTeX keeps about five figures of a number when it draws, so dates such as 2458849.51 would all land in one place.
    const near = [cx, cy].find((_, i) => { const v = pts.map((p) => (i ? p.y : p.x)), top = Math.max(...v.map(Math.abs)), gap = Math.max(...v) - Math.min(...v); return v.length > 1 && gap > 0 && gap < 5e-4 * 10 ** Math.floor(Math.log10(top)) })
    if (near) o.plotWhy ||= `The numbers in ${nameOf(near)} are too close together for their size, so LaTeX can’t draw them apart. Take the same amount off each one first.`
    if (P.kind === 'linear' && sure) o.lines = gradients(same)
    const f = o.fit
    if (f) {
      const top = Math.max(...pts.map((p) => Math.abs(p.y))), use = P.sure === 'lines' ? o.lines : undefined, units = fitUnits(f, o.units[cx.id], o.units[cy.id])
      o.exact = !f.weighted && f.rest!.every((q) => Math.abs(q.y) <= 1e-12 * top)
      f.names!.forEach((name, i) => {
        const error = use ? (i ? use.dm : use.dc) : o.exact ? 0 : f.se?.[i] ?? 0, what = P.kind === 'linear' ? (i ? 'Gradient' : 'Intercept') : `${plainName(name)} in the curve`
        o.known.set(name, { q: { value: f.c[i], error, unit: units[i] }, what })
      })
      for (const name of P.kind === 'linear' ? ['m', 'c'] : f.names!) { const k = o.known.get(name)!; k.cmd = four(P.kind === 'linear' ? k.what : `Fit${letters(name)}`, k.what, k.q, 'graph') }
      if (!use && !o.exact && f.cov) f.names!.forEach((a, i) => f.names!.slice(i + 1).forEach((b, j) => cov.push({ a, b, value: f.cov![i][i + 1 + j] })))
      const sx = cx.sym ? symbol(cx.sym) : 'x', sy = cy.sym ? symbol(cy.sym) : cy.formula && !AVERAGE.test(cy.formula) ? short(cy.formula) : 'y', eq = equation(f, true).replace(/(?<![A-Za-z\\])[xy](?![A-Za-z])/g, (v) => (v === 'x' ? sx : sy))
      made('Equation', { label: 'Equation of the line', of: '', group: 'graph', form: 'equation', tex: maths(eq), text: equation(f) })
      made('RSquared', { label: 'R²', of: '', group: 'graph', form: 'plain', tex: maths(f.r2.toFixed(4)), text: f.r2.toFixed(4) })
      if (f.weighted && f.dof! > 0) { const k = f.chi2! / f.dof!, x = k < 1e-9 ? 0 : k; made('ReducedChi', { label: 'Reduced χ²', of: '', group: 'graph', form: 'plain', tex: maths(show(x, true)), text: show(x) }) }
    }
    if (pts.length > 1) { const t = graphTex(graph(true), safe, 'x'), a = t.indexOf('\\begin{tikzpicture}'), e = '\\end{tikzpicture}'; made('Graph', { label: 'Graph', of: '', group: 'whole', form: 'graph', tex: `{\\catcode\`\\;=12 ${t.slice(a, t.indexOf(e) + e.length).replace(/^ {2}/gm, '')}}`, text: `${pts.length} points` }) }
  }
  for (const c of l.columns) {
    const v = o.cells[c.id].filter((x) => x !== undefined)
    if (!c.sym || v.length < 2) continue
    const a = average(v.map((x) => x.value), c.spread ?? 'range'), unit = o.units[c.id], sort = [...v].sort((x, y) => x.value - y.value), at = letters(c.sym)
    const some: [string, string, Quantity][] = [['mean', 'Mean', { value: clean(a.mean), error: clean(Math.max(a.error, ...v.map((x) => x.error))), unit }], ['min', 'Smallest', { ...sort[0], unit }], ['max', 'Largest', { ...sort.at(-1)!, unit }]]
    for (const [k, word, q] of some) { const label = `${word} ${c.name.trim() ? c.name.trim().toLowerCase() : plainName(c.sym)}`; o.known.set(`${k}_${key(c.sym)}`, { q, what: label, cmd: four(capital(k) + at, label, q, 'column') }) }
  }
  if (l.rows.some((_, i) => l.columns.some((c) => o.cells[c.id][i]))) { const k = String(l.rows.filter((_, i) => l.columns.some((c) => o.cells[c.id][i])).length); made('Count', { label: 'How many readings', of: '', group: 'column', form: 'plain', tex: k, text: k }) }

  // ----- results -----
  for (const [s, q] of fixed) if (!o.known.has(s)) o.known.set(s, { q, what: 'Constant' }); else { const i = l.constants.findIndex((c) => c.sym === s); o.constants[i] = `${plainName(s)} already means the ${o.known.get(s)!.what.toLowerCase()}. Choose another letter.` }
  const roots = new Map<string, Set<string>>()
  for (const w of l.results) {
    const r: Found = { sym: '', why: '', warnings: [] }
    o.results.push(r)
    if (!w.formula.trim()) continue
    try {
      const f = readFormula(w.formula), odd = f.names.find((s) => !o.known.has(s))
      r.sym = f.name
      if (!f.name) throw new UncertainError('Start with a letter for the answer, like g = 4pi^2/m.')
      if (odd && by.has(odd)) throw new UncertainError(`${plainName(odd)} is a whole column, not one number. Use mean_${key(odd)} for its average, or add a column for this formula.`)
      if (odd) throw new UncertainError(`Photon doesn’t know what ${plainName(odd)} is. Add it as a constant, or use one of the numbers listed here.`)
      if (o.known.has(f.name)) throw new UncertainError(`${plainName(f.name)} already means the ${o.known.get(f.name)!.what.toLowerCase()}. Choose another letter for the answer.`)
      const q = Object.fromEntries(f.names.map((s) => [s, o.known.get(s)!.q])), use = { unit: w.unit, name: f.name, cov: l.method === 'quadrature' ? cov.filter((c) => f.names.includes(c.a) && f.names.includes(c.b)) : [] }
      const a = propagate(f.e, q, l.method, use)
      if (!Number.isFinite(a.value)) throw new UncertainError('That has no answer with these numbers.')
      r.q = { value: clean(a.value), error: Number.isFinite(a.error) ? clean(a.error) : 0, unit: a.unit }; r.warnings = a.warnings
      const mine = new Set<string>(), twice = f.names.find((s) => { const from = roots.get(s) ?? new Set([s]), hit = [...from].some((x) => mine.has(x)); from.forEach((x) => mine.add(x)); return hit })
      if (twice) r.warnings = [...r.warnings, `${plainName(twice)} shares a measurement with something else in this formula, so its uncertainty is counted twice. Write the formula with the gradient or constants themselves to avoid that.`]
      roots.set(f.name, mine)
      const label = w.name.trim() || plainName(f.name), at = letters(/^[A-Za-z]{2}/.test(f.name) ? capital(f.name) : f.name)
      r.cmd = four(at, label, r.q, 'result'); o.known.set(f.name, { q: r.q, what: w.name.trim() || 'result above', cmd: r.cmd })
      const lines = f.names.length ? working(f.e, q, l.method, { ...use, sf: l.sf }) : []
      if (lines.length) made(`${at}Working`, { label, of: l.prefix + at, group: 'result', form: 'working', tex: ['\\begin{aligned}', ...lines.flatMap((x, i) => (x ? [`  ${x}${i === lines.length - 1 ? '' : lines[i + 1] ? ' \\\\' : ' \\\\[1ex]'}`] : [])), '\\end{aligned}'].join('\n'), text: 'The working' })
      const ok = readNumber(w.accepted)
      if (twoWays(w.accepted)) r.why = whichWay(w.accepted)
      else if (w.accepted.trim() && !Number.isFinite(ok)) r.why = 'The accepted value isn’t a number.'
      else if (w.accepted.trim()) {
        const diff = Math.abs(r.q.value - ok), far = ok ? (100 * diff) / Math.abs(ok) : undefined
        r.accepted = ok; if (r.q.error > 0) r.agrees = diff <= r.q.error * (1 + 1e-9); if (far !== undefined) r.difference = percent(far, false)
        made(`${at}Accepted`, { label: `Accepted ${label}`, of: l.prefix + at, group: 'result', form: 'plain', tex: maths(typedNumber(w.accepted, r.q.unit, true)!), text: typedNumber(w.accepted, r.q.unit)! })
        if (far !== undefined) { const x = percent(far, true); made(`${at}Difference`, { label: 'How far off it is', of: l.prefix + at, group: 'result', form: 'plain', tex: /times/.test(x) ? maths(x) : x, text: percent(far, false) }) }
        if (r.agrees !== undefined) made(`${at}Agreement`, { label: 'Within or outside the uncertainty', of: l.prefix + at, group: 'result', form: 'plain', tex: r.agrees ? 'within' : 'outside', text: r.agrees ? 'within' : 'outside' })
      }
    } catch (e) { r.why = message(e) }
  }
  return o
}
/** A short formula can name its own column: T^2. */
function short(f: string): string { try { const e = parse(readFormula(f).name ? f.slice(f.indexOf('=') + 1) : f); return e.t === '^' && e.a.t === 'v' && e.b.t === 'n' ? `${symbol(e.a.name)}^{${e.b.v}}` : '' } catch { return '' } }
function axis(c: Column, unit: string, tex: boolean): string {
  const sym = c.sym ? (tex ? `$${symbol(c.sym)}$` : plainName(c.sym)) : c.formula && !AVERAGE.test(c.formula) && short(c.formula) ? (tex ? `$${short(c.formula)}$` : c.formula.replace(/^.*=\s*/, '').replace(/\^2$/, '²').replace(/\^3$/, '³')) : ''
  // “Angle θ” ends with its letter already.
  const typed = c.name.trim(), last = /(?:^|\s),?\$?([^\s$]+)\$?$/.exec(typed), again = !!c.sym && !!last && plainSym(last[1]) === c.sym
  const u = parseSafe(unit), name = again ? typed.slice(0, last!.index).replace(/[\s,]+$/, '') : typed, head = [name, name.toLowerCase() === c.sym.toLowerCase() && !tex ? '' : sym].filter(Boolean).join(' ') || 'Value'
  return u?.parts.length ? `${head} (${tex ? `$${unitTex(u)}$` : unitText(u)})` : head
}
const parseSafe = (u: string) => { try { return parseUnit(u) } catch { return undefined } }
/** What each value found by the fit is measured in. A typed formula could be anything, so those have none. */
function fitUnits(f: Fit, x: string, y: string): string[] {
  const over = (k: number) => { const u = parseSafe(`${y ? `(${y})` : 1}${x ? `/(${x})`.repeat(k) : ''}`); return u ? unitText(u) : '' }, one = () => { const u = parseSafe(`1/(${x || 1})`); return x && u ? unitText(u) : '' }
  return f.names!.map((_, i) => (f.kind === 'linear' || f.kind === 'quadratic' ? over(i) : f.kind === 'exponential' ? (i ? one() : over(0)) : f.kind === 'sine' ? (i === 0 || i === 3 ? over(0) : i === 1 ? one() : '') : ''))
}
function tableTex(l: Live, o: Computed, cols: Column[]): string {
  const rows = l.rows.flatMap((_, i) => (cols.some((c) => o.cells[c.id][i]) ? [i] : [])), typed = (c: Column) => !c.formula.trim(), whole = (c: Column) => typed(c) && !!errorOf(c.error)?.d && !o.cells[c.id].some((x) => x?.own)
  const cell = (c: Column, x?: Cell) => {
    if (!x) return ''
    if (typed(c) && !x.own && (whole(c) || !x.error)) { const t = typedNumber(x.text!, '', true)!; return /^[\d.]+$/.test(t) ? t : `$${t}$` }
    if (typed(c) && x.own) { const e = amount(x.value, x.error, '', { sf: 2, tex: true }), t = x.text!, raw = x.give!.replace(',', '.'); return /^-?[\d.]+$/.test(t) && /^[\d.]+$/.test(raw) ? `$${t} \\pm ${raw}$` : `$${e}$` }
    return `$${amount(x.value, x.error, '', { sf: l.sf, tex: true })}$`
  }
  const head = cols.map((c, i) => safe(axis(c, o.units[c.id], true))), sure = cols.map((c) => (whole(c) ? `$\\pm ${c.error.trim().replace(/^(±|\+\/?-)\s*/, '').replace(',', '.').replace(/\s*%$/, '\\%')}$` : ''))
  return [`\\begin{tabular}{${cols.map(() => 'c').join('')}}`, '  \\toprule', `  ${head.join(' & ')} \\\\`, ...(sure.some(Boolean) ? [`  ${sure.join(' & ')} \\\\`] : []), '  \\midrule', ...rows.map((i) => `  ${cols.map((c) => cell(c, o.cells[c.id][i])).join(' & ')} \\\\`), '  \\bottomrule', '\\end{tabular}'].join('\n')
}

// ---------- the file ----------
export const isLive = (src: string) => /^% Photon data: \{/m.test(src.slice(0, 2000))
export function write(l: Live, made: Made[], keep: string[] = []): string {
  const { columns, rows, constants, plot, results, ...data } = l, line = (k: (typeof KINDS)[number], v: unknown) => `% Photon ${k}: ${JSON.stringify(v)}`
  const full = rows.slice(0, rows.findLastIndex((r) => columns.some((c) => r[c.id]?.trim())) + 1), own = new Set(columns.filter((c) => !c.formula.trim()).map((c) => c.id))
  const gone = [...new Set(keep)].filter((k) => !made.some((m) => m.name === k)).sort()
  return [TOP, line('data', data), ...columns.map((c) => line('column', c)), ...full.map((r) => line('row', Object.fromEntries(Object.entries(r).filter(([k, v]) => own.has(k) && v.trim())))), ...constants.filter((c) => c.sym.trim() || c.value.trim()).map((c) => line('constant', c)), ...(plot ? [line('plot', plot)] : []), ...results.filter((r) => r.formula.trim()).map((r) => line('result', r)),
    REST, ...made.map((m) => (m.tex.includes('\n') ? `\\newcommand{\\${m.name}}{%\n${m.tex}}` : `\\newcommand{\\${m.name}}{${m.tex}}`)),
    ...(gone.length ? ['% The document still uses these, but the data no longer gives them.', ...gone.map((g) => `\\newcommand{\\${g}}{\\textbf{??}}`)] : [])].join('\n') + '\n'
}
/** The commands in the file: the short ones, and the ones that are a whole table, graph or working. */
export function commands(src: string): { title: string; prefix: string; short: Record<string, string>; long: Record<string, string> } | undefined {
  src = src.replace(/\r\n/g, '\n')
  const r = isLive(src) ? read(src) : undefined
  if (!r) return
  const short: Record<string, string> = {}, long: Record<string, string> = {}
  for (const m of src.matchAll(/^\\newcommand\{\\([A-Za-z]+)\}\{(?:%\n([\s\S]*?)|(.*))\}$(?=\n(?:\\newcommand|%|$)|$(?![\s\S]))/gm)) if (m[2] !== undefined) long['\\' + m[1]] = m[2]; else short['\\' + m[1]] = m[3]
  return { title: r.live.title, prefix: r.live.prefix, short, long }
}
/** Made by a later Photon that keeps things this one would lose. The lines this one writes have no number, which counts as 1. */
const VERSION = 1
/** Are the commands in the file the ones these readings give? Not if the readings were changed by hand. */
export const upToDate = (src: string, made: Made[]) => { const c = commands(src); return !!c && made.every((m) => (c.short['\\' + m.name] ?? c.long['\\' + m.name]) === m.tex) }
/** `bad` counts lines that couldn't be read, as can happen after a clash between two people's changes. */
export function read(src: string): { live: Live; bad: number; newer?: boolean } | undefined {
  const got: Record<string, any[]> = Object.fromEntries(KINDS.map((k) => [k, []]))
  let bad = 0
  for (const s of src.split('\n')) { const m = /^% Photon (data|column|row|constant|plot|result): (.*)$/.exec(s.trimEnd()); if (!m) continue; try { const v = JSON.parse(m[2]); if (v && typeof v === 'object') got[m[1]].push(v); else bad++ } catch { bad++ } }
  const d = got.data.at(-1), t = (x: unknown) => (typeof x === 'string' ? x : '')
  if (!d) return
  const ids = new Set<string>(), columns: Column[] = got.column.flatMap((c) => (t(c.id) && !ids.has(c.id) && ids.add(c.id) ? [{ id: c.id, name: t(c.name), sym: t(c.sym), unit: t(c.unit), error: t(c.error), formula: t(c.formula), ...(c.spread === 'sem' ? { spread: 'sem' as const } : {}), ...(c.hidden ? { hidden: true } : {}) }] : []))
  const p = got.plot.at(-1), plot: Plot | undefined = p && { x: t(p.x), y: t(p.y), kind: ['none', 'linear', 'quadratic', 'power', 'exponential', 'sine', 'custom'].includes(p.kind) ? p.kind : 'linear', bars: !!p.bars, extremes: !!p.extremes, equation: !!p.equation, zero: !!p.zero, residuals: !!p.residuals, weighted: !!p.weighted, ...(t(p.formula) ? { formula: p.formula } : {}), ...(p.guess && typeof p.guess === 'object' ? { guess: p.guess } : {}), sure: p.sure === 'lines' ? 'lines' : 'fit' }
  return { bad, ...(typeof d.version === 'number' && d.version > VERSION ? { newer: true } : {}), live: { title: t(d.title), prefix: letters(t(d.prefix)) || prefixFor(t(d.title)), method: d.method === 'quadrature' ? 'quadrature' : 'add', sf: d.sf === 2 ? 2 : 1, columns, rows: got.row.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, t(v)]))), constants: got.constant.map((c) => ({ sym: t(c.sym), value: t(c.value), error: t(c.error), unit: t(c.unit) })), plot, results: got.result.map((r) => ({ formula: t(r.formula), name: t(r.name), unit: t(r.unit), accepted: t(r.accepted) })) } }
}

// ---------- starting, pasting and renaming ----------
const SYMS: Record<string, string> = { length: 'L', time: 't', period: 'T', mass: 'm', voltage: 'V', 'potential difference': 'V', pd: 'V', emf: 'V', current: 'I', temperature: 'T', distance: 'd', displacement: 's', height: 'h', force: 'F', weight: 'W', angle: 'theta', speed: 'v', velocity: 'v', acceleration: 'a', volume: 'V', pressure: 'p', frequency: 'f', resistance: 'R', concentration: 'C', absorbance: 'A', energy: 'E', wavelength: 'lambda', extension: 'x', density: 'rho', charge: 'Q', power: 'P', radius: 'r', diameter: 'd', area: 'A' }
export function symFor(name: string, taken: string[]): string {
  const [, word, num] = /^(.*?)\s*(\d*)$/.exec(name.trim().toLowerCase())!, one = /[A-Za-z]/.exec(name.normalize('NFD'))?.[0] ?? 'x', greek = plainSym(/[α-ωΑ-Ω]/u.exec(name)?.[0] ?? ''), first = Object.hasOwn(SYMS, word) ? SYMS[word] : greek && !/^(Delta|pi)$/.test(greek) ? greek : one === 'e' ? 'E' : one, base = num ? `${first}_${num}` : first
  for (let k = 1, s = base; ; s = `${first}_${++k}`) if (!taken.includes(s)) return s
}
/** “Length L (m)” or “Length / m” taken apart. */
export function heading(s: string): { name: string; unit: string } {
  const m = /^(.*\S)\s*[([]\s*([^()[\]]+?)\s*[)\]]$/.exec(s.trim()) ?? /^(.*\S)\s+\/\s*(\S.*)$/.exec(s.trim()), u = m && parseSafe(m[2].replace(/[${}\\]/g, ''))
  return u?.parts.length ? { name: m![1], unit: unitText(u) } : { name: s.trim(), unit: '' }
}
const blank = (id: string, x: Partial<Column> = {}): Column => ({ id, name: '', sym: '', unit: '', error: '', formula: '', ...x })
export function newColumn(l: Live, x: Partial<Column> = {}): Column { let k = l.columns.length + 1; while (l.columns.some((c) => c.id === `c${k}`)) k++; return blank(`c${k}`, x) }
export const plotOf = (x: string, y: string): Plot => ({ x, y, kind: 'linear', bars: true, extremes: false, equation: true, zero: false, residuals: false, weighted: true, sure: 'fit' })
export const fresh = (): Live => ({ title: '', prefix: '', method: 'add', sf: 1, columns: [blank('c1'), blank('c2')], rows: Array.from({ length: 5 }, () => ({})), constants: [], plot: plotOf('c1', 'c2'), results: [] })
/** Cells copied from a spreadsheet, put in from one cell onwards. Headings fill in the names, letters and units. */
export function paste(l: Live, text: string, row: number, col: number): Live {
  const all = text.replace(/\r/g, '').replace(/^(?:[^\S\t]*\n)+|\s+$/g, '').split('\n'), tab = text.includes('\t'), semi = !tab && text.includes(';')
  // One column copied on its own has no tabs in it, and 1,5 or 12 500 (with the narrow space a spreadsheet puts there) is then one number.
  const whole = (s: string) => !s.trim() || s.trim().split(/\s*(?:±|\+\/?-)\s*/).every((x) => !/\d \d/.test(x) && plainNumber(x.replace(/\s*%$/, '')) !== undefined), first = all.length > 1 && !whole(all[0]) && !apart(all[0]) && !/^[\s,]*[+\-−.]?\d/.test(all[0]) ? 1 : 0
  const single = !tab && !semi && !(first && all[0].replace(/\(.*?\)/g, '').includes(',')) && all.slice(first).every(whole)
  const words = (s: string) => s.trim().split(/[^\S\u00a0\u2009\u202f]+/), cut = (s: string) => (tab ? s.split('\t') : semi ? s.split(';') : single ? [s] : s.includes(',') && !apart(s) ? s.split(',') : /±|\+\/?-/.test(s) ? [s] : words(s))
  const grid = all.map((s, i) => { const c = cut(s).map((x) => x.trim()); if (i >= first || tab || semi || single || s.includes(',')) return c; const n = cut(all[1]).length, h = s.match(/\S+(?: [^\s(\[]+)*(?:\s*[([][^)\]]*[)\]])/g); return c.length !== n && h?.length === n ? h : c }) // Length (m) Time (s)
  if (!all[0]) return l
  const number = (s: string) => !s || Number.isFinite(readNumber(s.split(/±|\+\/?-/)[0])), digit = (g: string[]) => g.every((s) => !s || /^[+\-−]?[.,]?\d/.test(s)), heads = grid.length > 1 && !grid[0].some((s) => s && number(s)) && !(digit(grid[0]) && digit(grid[1]) && !grid[1].every(number)) ? grid.shift()! : undefined
  const columns = [...l.columns], own = () => columns.filter((c) => !c.formula.trim()), from = Math.max(0, own().indexOf(l.columns[col])), wide = Math.min(20, Math.max(...grid.map((g) => g.length)))
  while (own().length < from + wide) { const last = columns.findLastIndex((c) => !c.formula.trim()); columns.splice(last + 1, 0, newColumn({ ...l, columns })) }
  const to = own().slice(from, from + wide)
  heads?.forEach((h, j) => { const c = to[j]; if (!c || !h) return; const { name, unit } = heading(h), i = columns.indexOf(c), sym = c.sym || symFor(name, columns.map((x) => x.sym)); columns[i] = { ...c, name: c.name || name, unit: c.unit || unit, sym } })
  const rows = [...l.rows]
  grid.slice(0, 2000).forEach((g, i) => { rows[row + i] = { ...rows[row + i], ...Object.fromEntries(to.map((c, j) => [c.id, g[j] ?? ''])) } }) // an empty line is an empty cell, so that the readings after it stay in their own rows
  return { ...l, columns, rows: Array.from(rows, (r) => r ?? {}) }
}
/** Give a column another letter, and change the formulas that use the old one. */
export function renameSym(l: Live, id: string, sym: string): Live {
  const was = l.columns.find((c) => c.id === id)?.sym
  const columns = l.columns.map((c) => (c.id === id ? { ...c, sym } : c))
  if (!was || !sym || was === sym || l.columns.filter((c) => c.sym === was).length > 1) return { ...l, columns }
  const old = plainSym(was), next = plainSym(sym)
  if (!old || !next || columns.some((c) => c.id !== id && plainSym(c.sym) === next)) return { ...l, columns } // the letter is somebody else’s, so a formula with it in would use the wrong column
  // Whole names only, and 2T is 2 times T.
  const swap = (s: string, a: string, b: string) => s.replace(/(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|(?:[Δ∆]\s*(?:[α-ωΑ-Ω]|[A-Za-z][A-Za-z0-9]*)|[α-ωΑ-Ωµ]|[A-Za-z][A-Za-z0-9]*)(?:_[A-Za-z0-9α-ωΑ-Ω]+)*'*/gu, (w) => (!/^[\d.]/.test(w) && plainSym(w) === a ? b : w))
  return { ...l, columns: columns.map((c) => ({ ...c, formula: swap(c.formula, old, sym) })), results: l.results.map((r) => ({ ...r, formula: ['mean', 'min', 'max'].reduce((f, k) => swap(f, `${k}_${key(old)}`, `${k}_${key(next)}`), r.formula) })) }
}
const same = (a: unknown, b: unknown) => { const flat = (x: unknown): string => JSON.stringify(x && typeof x === 'object' && !Array.isArray(x) ? Object.entries(x).filter(([, v]) => v !== undefined && v !== '').sort(([p], [q]) => (p < q ? -1 : 1)) : x); return flat(a) === flat(b) }
/** Where each line of one list ended up in another: -1 if it was taken out. A changed line is still the same line if its neighbours are, or if something else in it is. */
function pair<T extends object>(a: T[], b: T[]): number[] {
  const n = a.length, m = b.length, best = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1)), out: number[] = Array(n).fill(-1), anchors: [number, number][] = [[-1, -1]]
  const ka = a.map((x) => JSON.stringify(Object.entries(x).filter(([, v]) => v).sort())), kb = b.map((x) => JSON.stringify(Object.entries(x).filter(([, v]) => v).sort()))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i][j] = ka[i] === kb[j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1])
  for (let i = 0, j = 0; i < n && j < m; ) if (ka[i] === kb[j]) { out[i] = j; anchors.push([i++, j++]) } else if (best[i + 1][j] >= best[i][j + 1]) i++; else j++
  anchors.push([n, m])
  const alike = (x: T, y: T) => Object.entries(x).some(([k, v]) => v && (y as Record<string, unknown>)[k] === v)
  anchors.slice(1).forEach(([i1, j1], k) => {
    const [i0, j0] = anchors[k]
    if (i1 - i0 === j1 - j0) { for (let d = 1; i0 + d < i1; d++) out[i0 + d] = j0 + d; return }
    let j = j0 + 1
    for (let i = i0 + 1; i < i1; i++) for (let q = j; q < j1; q++) if (alike(a[i], b[q])) { out[i] = q; j = q + 1; break }
  })
  return out
}
/** Somebody else changed the readings while the form was open: keep their changes wherever this person made none. */
export function merge(base: Live, mine: Live, theirs: Live): Live {
  const obj = <T extends object>(b: T | undefined, m: T, t: T | undefined): T => (!t || !b ? m : (Object.fromEntries([...new Set([...Object.keys(m), ...Object.keys(t)])].map((k) => [k, same((m as any)[k], (b as any)[k]) ? (t as any)[k] : (m as any)[k]]).filter(([, v]) => v !== undefined)) as T))
  const list = <T extends object>(b: T[], m: T[], t: T[]): T[] => {
    const am = pair(b, m), at = pair(b, t), after = new Map<number, T[]>(), left = [...t.entries()].filter(([i]) => !at.includes(i))
    // What the other person added goes after the same line as it did for them.
    for (const [i, x] of left) { const k = at.findLastIndex((v) => v >= 0 && v < i); after.set(k, [...(after.get(k) ?? []), x]) }
    const fresh = m.filter((_, i) => !am.includes(i)), extra = (k: number) => (after.get(k) ?? []).filter((x) => { const i = fresh.findIndex((y) => same(x, y)); if (i >= 0) fresh.splice(i, 1); return i < 0 })
    const out: T[] = extra(-1).map((x) => x), done = new Set<number>()
    const upTo = (k: number) => { for (let i = 0; i <= k; i++) if (!done.has(i)) { done.add(i); if (am[i] < 0 && at[i] >= 0 && !same(b[i], t[at[i]])) out.push(t[at[i]]); if (am[i] < 0) out.push(...extra(i)) } }
    m.forEach((x, i) => { const k = am.indexOf(i); if (k < 0) { out.push(x); return } upTo(k - 1); done.add(k); if (at[k] >= 0) out.push(obj(b[k], x, t[at[k]])); else if (!same(b[k], x)) out.push(x); out.push(...extra(k)) })
    upTo(b.length - 1)
    return out
  }
  // Two people who each add a column get the same id for it, so give the other person’s a new one.
  const ids = new Set([...base.columns, ...mine.columns, ...theirs.columns].map((c) => c.id)), swap = new Map<string, string>()
  for (const c of theirs.columns) if (!base.columns.some((x) => x.id === c.id) && mine.columns.some((x) => x.id === c.id && !same(x, c))) { let k = 1; while (ids.has(`c${k}`)) k++; ids.add(`c${k}`); swap.set(c.id, `c${k}`) }
  const id = (x: string) => swap.get(x) ?? x
  if (swap.size) theirs = { ...theirs, columns: theirs.columns.map((c) => ({ ...c, id: id(c.id) })), rows: theirs.rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [id(k), v]))), ...(theirs.plot ? { plot: { ...theirs.plot, x: id(theirs.plot.x), y: id(theirs.plot.y) } } : {}) }
  const had = (l: Column[], k: string) => l.find((c) => c.id === k), columns = [...mine.columns.flatMap((c) => { const t = had(theirs.columns, c.id), b = had(base.columns, c.id); return b && !t && same(b, c) ? [] : [obj(b, c, t)] }), ...theirs.columns.filter((c) => !had(mine.columns, c.id) && !same(had(base.columns, c.id), c))]
  return { ...obj(base, mine, theirs), columns, rows: list(base.rows, mine.rows, theirs.rows), constants: list(base.constants, mine.constants, theirs.constants), results: list(base.results, mine.results, theirs.results) }
}
/** A graph drawn from typed data, turned into live data. */
export function fromGraph(g: Graph): Live {
  const d = parseData(g.data), hx = heading(g.x.replace(/\$/g, '')), hy = heading(g.y.replace(/\$/g, '')), sx = symFor(hx.name, []), sy = symFor(hy.name, [sx])
  const same = (k: 'dx' | 'dy', typed: string) => (d.points.some((p) => p[k] !== undefined) ? '' : typed.trim()), cell = (v: number, e: number | undefined, all: string) => (e === undefined || all ? String(v) : `${v} ± ${e}`)
  const ex = same('dx', g.dx), ey = same('dy', g.dy), cells = g.data.replace(/\r/g, '').split('\n').filter((s) => s.trim()).map((s) => s.trim().split(/\t|;|\s*,\s*|\s+/)).filter((c) => Number.isFinite(readNumber(c[0])) && Number.isFinite(readNumber(c[1] ?? '')))
  const text = (i: number, j: number, v: number) => (cells.length === d.points.length && readNumber(cells[i][j]) === v ? cells[i][j] : String(v))
  return { title: g.caption.trim().split(/\s+/).slice(0, 4).join(' ') || `${hy.name} and ${hx.name.toLowerCase()}`, prefix: '', method: 'add', sf: 1, columns: [blank('c1', { ...hx, sym: sx, error: ex }), blank('c2', { ...hy, sym: sy, error: ey })], rows: d.points.map((p, i) => ({ c1: cell(text(i, 0, p.x) as never, p.dx, ex), c2: cell(text(i, 1, p.y) as never, p.dy, ey) })), constants: [], results: [],
    plot: { ...plotOf('c1', 'c2'), kind: g.kind, bars: g.bars, extremes: g.extremes, equation: g.equation, zero: g.zero, residuals: !!g.residuals, weighted: !!g.weighted, formula: g.formula, guess: g.guess, sure: g.extremes ? 'lines' : 'fit' } }
}
/** The commands a document uses that belong to this data. */
export const usedIn = (src: string, prefix: string, all: string[] = []) => [...src.matchAll(new RegExp(`(?<!\\\\newcommand\\{)\\\\(${prefix}[A-Za-z]+)`, 'g'))].map((m) => m[1]).filter((n) => !all.some((p) => p.length > prefix.length && p.startsWith(prefix) && n.startsWith(p)))
/** A start for this data’s commands that no command in `names` begins with, and that doesn’t begin with the start of other data: \pendulumTwoTable would look like part of \pendulum. */
export function freePrefix(title: string, names: string[], others: string[]): string {
  const p = prefixFor(title), bad = (x: string) => names.some((n) => n.startsWith(x)) || others.some((o) => x.startsWith(o) || o.startsWith(x))
  const [, rest, num] = /^(.*\S)\s*?(\d+)\s*$/.exec(title) ?? [], q = num ? letters(num) : '', nth = (k: number) => ['second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth'][k] ?? `n${letters(String(k + 2))}`
  for (const x of [p, ...(num ? [q[0].toLowerCase() + q.slice(1) + capital(prefixFor(rest))] : [])]) if (!bad(x)) return x
  for (let k = 0; ; k++) { const x = nth(k) + capital(p); if (!bad(x)) return x }
}
