// Lines and curves through measured points, and the graph drawn from them.
export type Kind = 'none' | 'linear' | 'quadratic' | 'power' | 'exponential'
export interface Point { x: number; y: number; dx?: number; dy?: number }
export interface Fit { kind: Kind; c: number[]; r2: number; at: (x: number) => number }
export interface Gradients { best: number; max: number; min: number; dm: number; dc: number; lines: { m: number; c: number }[] }
export interface Graph { data: string; x: string; y: string; caption: string; label?: string; kind: Kind; bars: boolean; extremes: boolean; equation: boolean; zero: boolean; dx: string; dy: string }

const NUM = /^[+\-−]?(\d+([.,]\d+)?|[.,]\d+)([eE][+\-−]?\d+)?$/
const num = (s: string) => { const t = s.trim(); return NUM.test(t) ? Number(t.replace(/−/g, '-').replace(',', '.')) : NaN }
/** Read cells pasted from a spreadsheet, or typed with commas or spaces. Column headings are kept to name the axes. */
export function parseData(s: string): { points: Point[]; heads: string[]; bad: number[]; columns: number } {
  const lines = s.replace(/\r/g, '').split('\n').map((l, i) => ({ l: l.trim(), i: i + 1 })).filter((x) => x.l), points: Point[] = [], bad: number[] = []
  const tabs = lines.some((x) => x.l.includes('\t')), semi = lines.some((x) => x.l.includes(';'))
  const cut = (l: string) => (tabs ? l.split('\t') : semi ? l.split(';') : l.includes(',') ? l.split(/\s*,\s*/) : l.split(/\s+/)).map((c) => c.trim())
  let heads: string[] = [], columns = 0
  lines.forEach(({ l, i }, k) => {
    const c = cut(l), v = c.map(num)
    if (k === 0 && Number.isNaN(v[0]) && Number.isNaN(v[1] ?? NaN)) { heads = c; return }
    if (Number.isNaN(v[0]) || Number.isNaN(v[1] ?? NaN)) { bad.push(i); return }
    columns = Math.max(columns, c.length)
    const p: Point = { x: v[0], y: v[1] }
    // Three columns are x, y and the uncertainty in y. Four are x, y, and the uncertainties in x and y.
    if (c.length >= 4) { if (v[2] >= 0) p.dx = v[2]; if (v[3] >= 0) p.dy = v[3] } else if (c.length === 3 && v[2] >= 0) p.dy = v[2]
    points.push(p)
  })
  return { points, heads, bad, columns }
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
/** Least squares. Power and exponential curves are fitted as straight lines on logarithmic axes. */
function poly(p: Point[], deg: number): number[] | undefined {
  if (new Set(p.map((q) => q.x)).size <= deg) return
  // Centre and scale first, so that large x values don't lose precision.
  const mean = p.reduce((a, q) => a + q.x, 0) / p.length, w = Math.max(...p.map((q) => Math.abs(q.x - mean))) || 1
  const u = p.map((q) => (q.x - mean) / w), sum = (f: (i: number) => number) => u.reduce((a, _x, i) => a + f(i), 0)
  const c = solve(Array.from({ length: deg + 1 }, (_, i) => Array.from({ length: deg + 1 }, (_x, j) => sum((k) => u[k] ** (i + j)))), Array.from({ length: deg + 1 }, (_, i) => sum((k) => u[k] ** i * p[k].y)))
  if (!c) return
  if (deg === 1) return [c[0] - (c[1] * mean) / w, c[1] / w]
  const a2 = c[2] / w ** 2, a1 = c[1] / w
  return [c[0] - a1 * mean + a2 * mean ** 2, a1 - 2 * a2 * mean, a2]
}
export function fit(p: Point[], kind: Kind): Fit | undefined {
  if (kind === 'none') return
  let c: number[] | undefined, at: (x: number) => number
  if (kind === 'linear' || kind === 'quadratic') { c = poly(p, kind === 'linear' ? 1 : 2); at = (x) => c!.reduce((a, k, i) => a + k * x ** i, 0) }
  else {
    if (p.some((q) => q.y <= 0 || (kind === 'power' && q.x <= 0))) return
    const l = poly(p.map((q) => ({ x: kind === 'power' ? Math.log(q.x) : q.x, y: Math.log(q.y) })), 1)
    c = l && [Math.exp(l[0]), l[1]]
    at = kind === 'power' ? (x) => c![0] * x ** c![1] : (x) => c![0] * Math.exp(c![1] * x)
  }
  if (!c || c.some((k) => !Number.isFinite(k))) return
  const mean = p.reduce((a, q) => a + q.y, 0) / p.length, all = p.reduce((a, q) => a + (q.y - mean) ** 2, 0), left = p.reduce((a, q) => a + (q.y - at(q.x)) ** 2, 0)
  return { kind, c, at, r2: all ? 1 - left / all : 1 }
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
export function equation(f: Fit, tex = false): string {
  const n = (v: number) => show(v, tex), plus = (v: number, t: string) => `${v < 0 ? (tex ? ' - ' : ' − ') : ' + '}${n(Math.abs(v))}${t}`
  if (f.kind === 'linear') return `y = ${n(f.c[1])}x${plus(f.c[0], '')}`
  if (f.kind === 'quadratic') return `y = ${n(f.c[2])}x${tex ? '^2' : '²'}${plus(f.c[1], 'x')}${plus(f.c[0], '')}`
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
export const MARK = '% Photon graph: '
export function graphTex(g: Graph, safe: (s: string) => string, label: string): string {
  const p = withUncertainty(g, parseData(g.data).points), f = fit(p, g.kind), ex = g.extremes && g.kind === 'linear' ? gradients(p) : undefined, [x0, x1, y0, y1] = range(p, g.zero)
  const n = (v: number) => String(+v.toPrecision(7)), dx = g.bars && p.some((q) => q.dx), dy = g.bars && p.some((q) => q.dy)
  const from = g.kind === 'power' ? Math.max(x0, Math.min(...p.map((q) => q.x)) / 4) : x0, curve = f && g.kind !== 'linear' ? Array.from({ length: 41 }, (_, i) => { const x = from + ((x1 - from) * i) / 40; return `(${n(x)}, ${n(f.at(x))})` }).join(' ') : ''
  const line = (m: number, c: number) => `coordinates {(${n(x0)}, ${n(m * x0 + c)}) (${n(x1)}, ${n(m * x1 + c)})}`
  const parts = [
    `\\begin{figure}[htbp]`, `  ${MARK}${JSON.stringify({ ...g, label })}`, '  \\centering', '  \\begin{tikzpicture}', `    \\begin{axis}[width=0.85\\textwidth, height=0.55\\textwidth, xlabel={${safe(g.x)}}, ylabel={${safe(g.y)}},`,
    `      xmin=${n(x0)}, xmax=${n(x1)}, ymin=${n(y0)}, ymax=${n(y1)}, grid=both, minor tick num=1, grid style={gray!20}, major grid style={gray!35}, tick align=outside, legend pos=${(f?.c[g.kind === 'quadratic' ? 2 : 1] ?? 1) < 0 ? 'north east' : 'north west'}, legend cell align=left, legend style={font=\\small}]`,
    `      \\addplot[only marks, mark=x, mark size=3pt, thick${dx || dy ? `, error bars/.cd${dx ? ', x dir=both, x explicit' : ''}${dy ? ', y dir=both, y explicit' : ''}` : ''}] coordinates {`,
    `        ${p.map((q) => `(${n(q.x)}, ${n(q.y)})${dx || dy ? ` +- (${n(q.dx ?? 0)}, ${n(q.dy ?? 0)})` : ''}`).join(' ')}};`, '      \\addlegendentry{Data}',
    ...(f ? [`      \\addplot[blue!70!black, thick, no marks] ${g.kind === 'linear' ? line(f.c[1], f.c[0]) : `coordinates {${curve}}`};`, `      \\addlegendentry{Best fit${g.equation ? `: $${equation(f, true)}$` : ''}}`] : []),
    ...(ex ? ex.lines.flatMap((l, i) => [`      \\addplot[red!70!black, dashed, no marks] ${line(l.m, l.c)};`, `      \\addlegendentry{${i ? 'Shallowest' : 'Steepest'}${g.equation ? `: gradient $${show(l.m, true)}$` : ''}}`]) : []),
    '    \\end{axis}', '  \\end{tikzpicture}', `  \\caption{${safe(g.caption) || 'Describe this graph'}}`, `  \\label{${label}}`, '\\end{figure}',
  ]
  return parts.join('\n')
}
export function readGraph(tex: string): Graph | undefined { const l = tex.split('\n').find((x) => /^\s*% (Photon|Galley) graph: /.test(x)); if (!l) return; try { return JSON.parse(l.slice(l.indexOf('graph: ') + 7)) } catch { return } }
