// Drawings made of simple shapes, written as TikZ and read back from it. Measured in centimetres with y going down, as on screen.
export type P2 = [number, number]
interface Base { colour: string; width: 'thin' | 'thick' | 'very thick'; dashed?: boolean }
export type Shape = Base & (
  | { kind: 'line'; pts: P2[]; arrow?: 'end' | 'start' | 'both'; closed?: boolean; smooth?: boolean; fill?: boolean }
  | { kind: 'box'; a: P2; b: P2; fill?: boolean }
  | { kind: 'oval'; c: P2; rx: number; ry: number; fill?: boolean }
  | { kind: 'text'; at: P2; text: string })
export interface Drawing { shapes: Shape[]; w: number; h: number; caption: string; label?: string }

export const COLOURS: [tex: string, css: string, name: string][] = [['black', '#000000', 'Black'], ['gray', '#808080', 'Grey'], ['red!75!black', '#bf0000', 'Red'], ['blue!75!black', '#0000bf', 'Blue'], ['green!55!black', '#008c00', 'Green'], ['orange!90!black', '#e67300', 'Orange'], ['violet', '#800080', 'Purple']]
export const css = (c: string) => COLOURS.find((x) => x[0] === c)?.[1] ?? '#000000'
export const PX = { thin: 0.4, thick: 0.8, 'very thick': 1.2 } // points
const MARK = '% Photon drawing: '
const n = (v: number) => { const s = (Math.round(v * 100) / 100).toFixed(2).replace(/\.?0+$/, ''); return s === '-0' ? '0' : s }

/** What a label may contain, so a stray brace or half a formula can't break the page. */
export function balanced(t: string) {
  let d = 0, m = 0
  for (let i = 0; i < t.length; i++) { if (t[i] === '\\') { i++; if (i >= t.length) return false; continue } if (t[i] === '{') d++; else if (t[i] === '}' && --d < 0) return false; else if (t[i] === '$') m++; else if (t[i] === '%' || t[i] === '\n') return false }
  return !d && m % 2 === 0
}

export function drawingTex(d: Drawing, safe: (s: string) => string, label: string): string {
  const at = ([x, y]: P2) => `(${n(x)}, ${n(d.h - y)})`
  const line = (s: Shape): string => {
    if (s.kind === 'text') return `\\node${s.colour === 'black' ? '' : `[${s.colour}]`} at ${at(s.at)} {${safe(s.text)}};`
    const o = [s.colour === 'black' ? '' : s.colour, s.width, s.dashed ? 'dashed' : '', s.kind === 'line' && s.arrow ? { end: '->', start: '<-', both: '<->' }[s.arrow] : '', s.fill ? `fill=${s.colour}!15` : ''].filter(Boolean).join(', ')
    if (s.kind === 'box') return `\\draw[${o}] ${at(s.a)} rectangle ${at(s.b)};`
    if (s.kind === 'oval') return `\\draw[${o}] ${at(s.c)} ellipse [x radius=${n(s.rx)}, y radius=${n(s.ry)}];`
    if (s.smooth && s.pts.length > 2) return `\\draw[${o}] plot[smooth${s.closed ? ' cycle' : ''}] coordinates {${s.pts.map(at).join(' ')}};`
    return `\\draw[${o}] ${s.pts.map(at).join(' -- ')}${s.closed ? ' -- cycle' : ''};`
  }
  return ['\\begin{figure}[htbp]', `  ${MARK}${n(d.w)} by ${n(d.h)} cm. Press "Edit this figure" to change it.`, '  \\centering', '  \\begin{tikzpicture}[>=stealth, line cap=round, line join=round]',
    ...d.shapes.filter((s) => s.kind !== 'text' || s.text.trim()).map((s) => '    ' + line(s)), '  \\end{tikzpicture}', `  \\caption{${safe(d.caption) || 'Describe this drawing'}}`, `  \\label{${label}}`, '\\end{figure}'].join('\n')
}

export const isDrawing = (tex: string) => tex.includes(MARK)
/** Reads a drawing back. Gives nothing if any line has been changed into something the editor doesn't know. */
export function readDrawing(tex: string): Drawing | undefined {
  const size = /% Photon drawing: ([\d.]+) by ([\d.]+) cm/.exec(tex), body = /\\begin\{tikzpicture\}\[[^\]]*\]\n([\s\S]*?)[ \t]*\\end\{tikzpicture\}/.exec(tex)
  if (!size || !body) return
  const w = +size[1], h = +size[2], shapes: Shape[] = [], N = '(-?[\\d.]+)', pt = new RegExp(`\\(${N}, ${N}\\)`, 'g')
  const pts = (s: string): P2[] => [...s.matchAll(pt)].map((m) => [+m[1], +n(h - +m[2])])
  for (const raw of body[1].split('\n')) {
    const l = raw.trim()
    if (!l) continue
    const t = /^\\node(?:\[([^\]]*)\])? at (\([^)]*\)) \{(.*)\};$/.exec(l)
    if (t) { if (t[1] && !COLOURS.some((c) => c[0] === t[1])) return; shapes.push({ kind: 'text', at: pts(t[2])[0], text: t[3], colour: t[1] ?? 'black', width: 'thin' }); continue }
    const m = /^\\draw\[([^\]]*)\] (.*);$/.exec(l)
    if (!m) return
    const b: Base & { fill?: boolean } = { colour: 'black', width: 'thin' }
    let arrow: 'end' | 'start' | 'both' | undefined
    for (const o of m[1].split(', ')) {
      if (COLOURS.some((c) => c[0] === o)) b.colour = o
      else if (o in PX) b.width = o as Base['width']
      else if (o === 'dashed') b.dashed = true
      else if (o === '->') arrow = 'end'; else if (o === '<-') arrow = 'start'; else if (o === '<->') arrow = 'both'
      else if (o.startsWith('fill=')) b.fill = true
      else return
    }
    const p = pts(m[2]), bare = m[2].replace(pt, '@')
    if (bare === '@ rectangle @') shapes.push({ ...b, kind: 'box', a: p[0], b: p[1] })
    else if (/^@ ellipse \[x radius=[\d.]+, y radius=[\d.]+\]$/.test(bare)) { const r = /x radius=([\d.]+), y radius=([\d.]+)/.exec(bare)!; shapes.push({ ...b, kind: 'oval', c: p[0], rx: +r[1], ry: +r[2] }) }
    else if (/^plot\[smooth( cycle)?\] coordinates \{@( @)+\}$/.test(bare)) shapes.push({ ...b, kind: 'line', pts: p, smooth: true, closed: /cycle/.test(bare) || undefined, arrow })
    else if (/^@( -- @)+( -- cycle)?$/.test(bare)) shapes.push({ ...b, kind: 'line', pts: p, closed: /cycle/.test(bare) || undefined, arrow })
    else return
  }
  const cap = tex.indexOf('\\caption{')
  let end = cap + 9
  for (let d = 1; cap >= 0 && end < tex.length && d; end++) { if (tex[end] === '\\') end++; else if (tex[end] === '{') d++; else if (tex[end] === '}') d-- }
  return { shapes, w, h, caption: cap < 0 ? '' : tex.slice(cap + 9, end - 1), label: /\\label\{([^}]*)\}/.exec(tex)?.[1] }
}
