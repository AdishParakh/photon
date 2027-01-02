import katex from 'katex'
import type { DocIndex } from '../../server/intel'

/** Draws a block of LaTeX as HTML within a frame, so the page can keep up with typing. */
export interface Ctx { ix?: DocIndex; image: (name: string) => string | undefined; needsTex?: boolean; depth?: number }

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function braced(s: string, open: number, a = '{', b = '}'): [string, number] | undefined {
  if (s[open] !== a) return
  let d = 0
  for (let i = open; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue }
    if (s[i] === a) d++
    else if (s[i] === b && --d === 0) return [s.slice(open + 1, i), i + 1]
  }
}

// ---------- siunitx ----------
const U: Record<string, string> = {
  metre: 'm', meter: 'm', second: 's', kilogram: 'kg', gram: 'g', ampere: 'A', kelvin: 'K', mole: 'mol', candela: 'cd', hertz: 'Hz', newton: 'N', pascal: 'Pa', joule: 'J', watt: 'W', coulomb: 'C', volt: 'V', farad: 'F', ohm: '\\Omega', siemens: 'S', weber: 'Wb', tesla: 'T', henry: 'H', lumen: 'lm', lux: 'lx', becquerel: 'Bq', gray: 'Gy', sievert: 'Sv', litre: 'L', liter: 'L', minute: 'min', hour: 'h', day: 'd', degree: '^{\\circ}', degreeCelsius: '^{\\circ}C', celsius: '^{\\circ}C', percent: '\\%', electronvolt: 'eV', decibel: 'dB', bar: 'bar', radian: 'rad', steradian: 'sr', angstrom: '\\text{Å}', astronomicalunit: 'au', parsec: 'pc', tonne: 't', hectare: 'ha', dalton: 'Da', bel: 'B',
  kilo: 'k', centi: 'c', milli: 'm', micro: '\\mu ', nano: 'n', pico: 'p', femto: 'f', mega: 'M', giga: 'G', tera: 'T', deci: 'd', hecto: 'h', deca: 'da', peta: 'P', exa: 'E', atto: 'a',
  m: 'm', s: 's', kg: 'kg', g: 'g', mg: 'mg', cm: 'cm', mm: 'mm', km: 'km', um: '\\mu m', nm: 'nm', Hz: 'Hz', kHz: 'kHz', MHz: 'MHz', GHz: 'GHz', N: 'N', J: 'J', kJ: 'kJ', W: 'W', kW: 'kW', V: 'V', mV: 'mV', kV: 'kV', A: 'A', mA: 'mA', K: 'K', Pa: 'Pa', kPa: 'kPa', ms: 'ms', us: '\\mu s', ns: 'ns', eV: 'eV', keV: 'keV', MeV: 'MeV', GeV: 'GeV', mol: 'mol', L: 'L', mL: 'mL', dB: 'dB',
}
const PREFIX = new Set('kilo centi milli micro nano pico femto mega giga tera deci hecto deca peta exa atto'.split(' '))
export function unitTex(u: string): string {
  if (!u.includes('\\')) return `\\mathrm{${u.replace(/\./g, '\\,').replace(/~/g, '\\,').replace(/\^(-?\d+)/g, '^{$1}').replace(/%/g, '\\%')}}`
  const out: string[] = []
  let per = false, prefix = '', power = ''
  const re = /\\([A-Za-z]+)|\{([^}]*)\}|([^\\{}\s]+)/g
  for (let m; (m = re.exec(u)); ) {
    const c = m[1]
    if (!c) { if (m[3] ?? m[2]) out.push(m[3] ?? m[2]); continue }
    if (c === 'per') { per = true; continue }
    if (c === 'square' || c === 'cubic') { power = c === 'square' ? '2' : '3'; continue }
    if (c === 'squared' || c === 'cubed' || c === 'tothe' || c === 'raiseto') {
      let p = c === 'squared' ? '2' : '3'
      if (c === 'tothe' || c === 'raiseto') { const b = braced(u, re.lastIndex); if (b) { p = b[0]; re.lastIndex = b[1] } }
      const last = out.pop() ?? ''
      out.push(/\^\{-1\}$/.test(last) ? last.replace(/\^\{-1\}$/, `^{-${p}}`) : `${last}^{${p}}`)
      continue
    }
    if (PREFIX.has(c)) { prefix += U[c]; continue }
    out.push(`${prefix}${U[c] ?? c}${per ? `^{-${power || 1}}` : power ? `^{${power}}` : ''}`)
    prefix = ''; per = false; power = ''
  }
  return `\\mathrm{${out.join('\\,')}}`
}
const numTex = (n: string) => n.replace(/\s/g, '').replace(/\+-|\\pm/g, ' \\pm ').replace(/[eE]([+-]?\d+)/, ' \\times 10^{$1}').replace(/^\+/, '')
/** Replace siunitx commands inside maths with plain equivalents KaTeX can draw. */
export function si(s: string): string {
  const re = /\\(SI|qty|si|unit|num|ang|SIrange|qtyrange)\s*(?:\[[^\]]*\])?\s*(?=\{)/g
  let out = '', at = 0
  for (let m; (m = re.exec(s)); ) {
    const a = braced(s, m.index + m[0].length)
    if (!a) break
    let end = a[1], tex = ''
    if (m[1] === 'num') tex = numTex(a[0])
    else if (m[1] === 'ang') tex = `${numTex(a[0])}^{\\circ}`
    else if (m[1] === 'si' || m[1] === 'unit') tex = unitTex(a[0])
    else {
      const b = braced(s, end)
      if (!b) break
      end = b[1]
      if (m[1].endsWith('range')) { const c = braced(s, end); if (!c) break; end = c[1]; tex = `${numTex(a[0])}\\,${unitTex(c[0])}\\text{ to }${numTex(b[0])}\\,${unitTex(c[0])}` }
      else tex = `${numTex(a[0])}${/^\\(degree|percent)\s*$/.test(b[0]) && b[0].includes('degree') ? '' : '\\,'}${unitTex(b[0])}`
    }
    out += s.slice(at, m.index) + `{${tex}}`
    at = re.lastIndex = end
  }
  return out + s.slice(at)
}

// ---------- maths ----------
export function math(src: string, display: boolean, ctx: Ctx): string {
  let tag = ''
  let s = src.replace(/(^|[^\\])%.*$/gm, '$1').replace(/\\label\s*\{([^}]*)\}/g, (_m, k) => { const l = ctx.ix?.labels.find((x) => x.key === k); if (l?.number) tag = l.number; return '' })
    .replace(/\\(nonumber|notag)\b/g, '').replace(/\\(?:eq)?ref\{([^}]*)\}/g, (_m, k) => ctx.ix?.labels.find((x) => x.key === k)?.number ?? '?').replace(/\n\s*\n/g, '\n')
  s = si(s)
  const macros = { ...ctx.ix?.macros, ...Object.fromEntries(Object.entries(ctx.ix?.blocks ?? {}).filter(([, v]) => v.startsWith('\\begin{aligned}'))), '\\ensuremath': '#1' }
  const tryIt = (x: string) => katex.renderToString(x + (tag && display && !/\\begin\{(align|gather)/.test(x) ? `\\tag{${tag}}` : ''), { displayMode: display, throwOnError: true, macros, strict: false, trust: false, maxExpand: 500, maxSize: 40 })
  // Half-typed maths rarely parses, so close what's open and drop a dangling command before giving up.
  const open = (x: string) => { let d = 0; for (let i = 0; i < x.length; i++) { if (x[i] === '\\') { i++; continue } if (x[i] === '{') d++; else if (x[i] === '}' && d) d-- } return x + '}'.repeat(d) }
  const patched = open(s.replace(/\\[A-Za-z]*\s*$/, '').replace(/[_^]\s*$/, ''))
  for (const v of [s, open(s), patched, patched.replace(/\\frac\s*(\{[^{}]*\})\s*$/, '\\frac$1{\\square}').replace(/\\left(\S)(?![\s\S]*\\right)/, '\\left$1').replace(/(\\left[\s\S]*)$/, (m) => (m.split('\\left').length > m.split('\\right').length ? m + '\\right.' : m)), s.replace(/[_^](?=\s*(?:$|[}&\\=+)]))/g, '').replace(/\\(?:frac|sqrt)\s*(?=$|[^{[])/g, '')]) {
    try { return tryIt(v) } catch { /* try the next repair */ }
  }
  return `<code class="raw">${esc(src.trim())}</code>`
}

const TEX_ONLY = /^(tikzpicture|circuitikz|axis|pgfpicture|forest|algorithm|algorithmic|lstlisting|minted|deluxetable|longtable|tabularx|asy)\*?$/
const MATH_ENV = /^(equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat)\*?$/
const WRAP: Record<string, [string, string]> = {
  textbf: ['<b>', '</b>'], textit: ['<i>', '</i>'], emph: ['<em>', '</em>'], underline: ['<u>', '</u>'], texttt: ['<code>', '</code>'], textsc: ['<span style="font-variant:small-caps">', '</span>'],
  textsuperscript: ['<sup>', '</sup>'], textsubscript: ['<sub>', '</sub>'], textrm: ['', ''], textsf: ['<span style="font-family:sans-serif">', '</span>'], mbox: ['<span style="white-space:nowrap">', '</span>'], text: ['', ''], uline: ['<u>', '</u>'], sout: ['<s>', '</s>'], textup: ['', ''], textnormal: ['', ''], enquote: ['“', '”'], title: ['', ''],
}
const DECL: Record<string, string> = { bfseries: 'font-weight:700', itshape: 'font-style:italic', ttfamily: 'font-family:monospace', scshape: 'font-variant:small-caps', small: 'font-size:.9em', footnotesize: 'font-size:.8em', scriptsize: 'font-size:.7em', tiny: 'font-size:.6em', large: 'font-size:1.2em', Large: 'font-size:1.44em', LARGE: 'font-size:1.7em', huge: 'font-size:2em', Huge: 'font-size:2.4em', centering: 'display:block;text-align:center' }
const SYM: Record<string, string> = { ldots: '…', dots: '…', textellipsis: '…', LaTeX: 'LaTeX', TeX: 'TeX', textendash: '–', textemdash: '—', pounds: '£', textpounds: '£', texteuro: '€', euro: '€', textdegree: '°', copyright: '©', S: '§', P: '¶', textbackslash: '\\', textasciitilde: '~', textasciicircum: '^', textbar: '|', textless: '&lt;', textgreater: '&gt;', textunderscore: '_', textmu: 'µ', quad: '\u2003', qquad: '\u2003\u2003', ss: 'ß', ae: 'æ', AE: 'Æ', o: 'ø', O: 'Ø', aa: 'å', AA: 'Å', i: 'ı', textbullet: '•', textregistered: '®', texttrademark: '™', textrightarrow: '→', slash: '/', newline: '<br>', par: '</p><p>', today: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) }
const ACC: Record<string, string> = { "'": '\u0301', '`': '\u0300', '^': '\u0302', '"': '\u0308', '~': '\u0303', '=': '\u0304', '.': '\u0307', c: '\u0327', v: '\u030c', u: '\u0306', H: '\u030b', r: '\u030a', k: '\u0328' }
/** Commands that print nothing, and how many arguments go with them. */
const SKIP: Record<string, number> = { phantomsection: 0, setlength: 2, renewcommand: 2, setcounter: 2, addtocounter: 2, addcontentsline: 3, definecolor: 3 }
for (const c of 'label vspace hspace pagestyle thispagestyle bibliographystyle usepackage geometry captionsetup bibliography input include color pagecolor pagenumbering hypersetup setstretch'.split(' ')) SKIP[c] = 1

const author = (a: string) => { const p = a.split(/\s+and\s+/).map((x) => (x.includes(',') ? x.split(',')[0] : x.trim().split(/\s+/).pop()!)); return p.length > 2 ? `${p[0]} et al.` : p.join(' and ') }

function cite(cmd: string, keys: string, pre: string[], ctx: Ctx): string {
  const list = keys.split(',').map((k) => ({ k: k.trim(), c: ctx.ix?.cites.find((x) => x.key === k.trim()) }))
  const miss = (k: string) => `<mark class="missing">${esc(k || '?')}</mark>`
  const post = pre.length === 2 ? pre[1] : pre[0]
  if (ctx.ix?.numericCites) return `[${list.map(({ k, c }) => (c ? c.number ?? '•' : miss(k))).join(', ')}${post ? `, ${esc(post)}` : ''}]`
  if (/^(citet|textcite|Textcite|Citet)/.test(cmd)) return list.map(({ k, c }) => (c ? `${esc(author(c.author))} (${esc(c.year)}${post ? `, ${esc(post)}` : ''})` : miss(k))).join('; ')
  const inner = list.map(({ k, c }) => (c ? `${esc(author(c.author))} ${esc(c.year)}` : miss(k))).join('; ')
  return /^(citealt|citealp|cite)$/.test(cmd) && cmd !== 'cite' ? inner : `(${pre.length === 2 && pre[0] ? esc(pre[0]) + ' ' : ''}${inner}${post ? `, ${esc(post)}` : ''})`
}

function splitTop(s: string, sep: RegExp): string[] {
  const out: string[] = []
  let d = 0, from = 0, env = 0
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith('\\begin{', i)) env++
    if (s.startsWith('\\end{', i)) env--
    if (!d && !env) { sep.lastIndex = i; const m = sep.exec(s); if (m && m.index === i) { out.push(s.slice(from, i)); i += m[0].length - 1; from = i + 1; continue } }
    if (s[i] === '\\') { i++; continue }
    if (s[i] === '{') d++
    else if (s[i] === '}') d--
  }
  out.push(s.slice(from))
  return out
}

function tabular(spec: string, body: string, ctx: Ctx): string {
  const cols = [...spec.replace(/[@!><]\{[^}]*\}/g, '').replace(/\*\{(\d+)\}\{([^}]*)\}/g, (_m, n, c) => c.repeat(+n)).replace(/([pmbXS])(\{[^}]*\}|\[[^\]]*\])*/g, (m) => (m[0] === 'S' ? 'r' : 'l')).matchAll(/[lcr]/g)].map((m) => ({ l: 'left', c: 'center', r: 'right' })[m[0]]!)
  let rule = ''
  const rows = splitTop(body, /\\\\(?:\s*\[[^\]]*\])?|\\tabularnewline/y).map((r) => {
    let cls = ''
    r = r.replace(/\\(toprule|midrule|bottomrule|hline|cmidrule(?:\([^)]*\))?\{[^}]*\}|cline\{[^}]*\}|addlinespace(?:\[[^\]]*\])?)/g, (m) => { if (/top|bottom/.test(m)) rule = 'heavy'; else if (/mid|hline/.test(m)) rule = 'light'; return '' })
    cls = rule; rule = ''
    if (!r.trim()) { rule = cls; return cls ? `<tr class="${cls}"><td colspan="${Math.max(cols.length, 1)}" class="end"></td></tr>` : '' }
    let c = 0
    const cells = splitTop(r, /&/y).map((x) => {
      const mc = /^\s*\\multicolumn\s*\{(\d+)\}\s*\{([^}]*)\}\s*(?=\{)/.exec(x)
      const inner = mc && braced(x, mc[0].length)
      const al = inner ? ({ l: 'left', c: 'center', r: 'right' } as Record<string, string>)[mc![2].replace(/[^lcr]/g, '')[0]] : cols[c]
      const span = inner ? +mc![1] : 1
      c += span
      return `<td${span > 1 ? ` colspan="${span}"` : ''} style="text-align:${al ?? 'left'}">${inline(inner ? inner[0] : x.trim(), ctx)}</td>`
    })
    return `<tr class="${cls}">${cells.join('')}</tr>`
  })
  return `<table class="tab"><tbody>${rows.join('')}</tbody></table>`
}

export function inline(s: string, ctx: Ctx): string {
  const outer = ctx
  ctx = { ...ctx, depth: (ctx.depth ?? 0) + 1 }
  if (ctx.depth! > 25) return esc(s)
  let out = '', i = 0, tail = ''
  const opt = () => { const m = /^\s*(?=\[)/.exec(s.slice(i)); if (!m) return; const b = braced(s, i + m[0].length, '[', ']'); if (b) i = b[1]; return b?.[0] }
  const arg = () => { const m = /^\s*/.exec(s.slice(i))![0].length; const b = braced(s, i + m); if (b) { i = b[1]; return b[0] } if (s[i + m] === '{') { const r = s.slice(i + m + 1); i = s.length; return r } return }
  while (i < s.length) {
    const c = s[i]
    if (c === '%') { const e = s.indexOf('\n', i); i = e < 0 ? s.length : e + 1; continue }
    if (c === '$') {
      const d = s[i + 1] === '$', w = d ? 2 : 1
      let e = i + w
      while (e < s.length && !(s[e] === '$' && (!d || s[e + 1] === '$'))) e += s[e] === '\\' ? 2 : 1
      out += math(s.slice(i + w, e), d, ctx); i = e + w; continue
    }
    if (c === '{') { const b = braced(s, i); if (b) { out += `<span>${inline(b[0], ctx)}</span>`; i = b[1] } else i++; continue }
    if (c === '}') { i++; continue }
    if (c === '~') { out += '\u00a0'; i++; continue }
    if (c === '-') { const m = /^-+/.exec(s.slice(i))![0].length; out += m === 1 ? '-' : m === 2 ? '–' : '—'; i += m; continue }
    if (c === '`') { const d = s[i + 1] === '`'; out += d ? '“' : '‘'; i += d ? 2 : 1; continue }
    if (c === "'") { const d = s[i + 1] === "'"; out += d ? '”' : '’'; i += d ? 2 : 1; continue }
    if (c === '\n' && /^\n[ \t]*\n/.test(s.slice(i))) { out += '</p><p>'; i += /^\s+/.exec(s.slice(i))![0].length; continue }
    if (c !== '\\') { out += esc(c); i++; continue }
    const m = /^\\([A-Za-z]+\*?|[\s\S])/.exec(s.slice(i))
    if (!m) { i++; continue }
    const cmd = m[1]
    i += m[0].length
    if (cmd === '(' || cmd === '[') { const e = s.indexOf(cmd === '(' ? '\\)' : '\\]', i); const end = e < 0 ? s.length : e; out += math(s.slice(i, end), cmd === '[', ctx); i = end + 2; continue }
    if (cmd === '\\') { opt(); out += '<br>'; continue }
    if ('%&#_{}$'.includes(cmd)) { out += esc(cmd); continue }
    if (cmd === ' ' || cmd === ',' || cmd === ';' || cmd === '\n') { out += cmd === ',' ? '\u2009' : ' '; continue }
    if (/^[-/@!]$/.test(cmd)) continue
    if (cmd in ACC && (!/[a-zA-Z]/.test(cmd) || /^\s*\{|^\s/.test(s.slice(i)))) { const a = arg() ?? (s[i] ? s[i++] : ''); out += esc((a.replace(/\\([ij])/, (_x, y) => (y === 'i' ? 'ı' : 'ȷ'))[0] ?? '') + ACC[cmd]).normalize('NFC') + esc(a.slice(1)); continue }
    const name = cmd.replace(/\*$/, '')
    if (name === 'begin') {
      const env = arg() ?? ''
      const re = new RegExp(`\\\\(begin|end)\\s*\\{${env.replace(/[*]/g, '\\*')}\\}`, 'g')
      re.lastIndex = i
      let d = 1, end = s.length, after = s.length
      for (let x; (x = re.exec(s)); ) { d += x[1] === 'begin' ? 1 : -1; if (!d) { end = x.index; after = re.lastIndex; break } }
      out += environment(env, s.slice(i, end), ctx); i = after
      continue
    }
    if (name === 'end') { arg(); continue }
    if (name in WRAP) { opt(); const a = arg(); out += WRAP[name][0] + (a === undefined ? '' : inline(a, ctx)) + WRAP[name][1]; continue }
    if (name in DECL) { out += `<span style="${DECL[name]}">`; tail = '</span>' + tail; if (/^[ \t]/.test(s.slice(i))) i++; continue }
    if (name in SYM) { out += SYM[name]; if (/^\{\}/.test(s.slice(i))) i += 2; else i += /^[ \t]*/.exec(s.slice(i))![0].length; continue }
    if (/^(SI|qty|si|unit|num|ang|SIrange|qtyrange)$/.test(name)) { const from = i - m[0].length; opt(); const k = name.endsWith('range') ? 3 : name === 'SI' || name === 'qty' ? 2 : 1; for (let j = 0; j < k; j++) arg(); out += math(s.slice(from, i), false, ctx); continue }
    if (/^(ref|eqref|cref|Cref|autoref|pageref|nameref|vref)$/.test(name)) {
      out += (arg() ?? '').split(',').map((k) => {
        const l = ctx.ix?.labels.find((x) => x.key === k.trim())
        if (!l) return `<mark class="missing">${esc(k || '?')}</mark>`
        const n = esc((name === 'pageref' ? l.page : l.number) ?? '?')
        const t = l.env ? l.env.replace(/\*$/, '') : 'section'
        const word = /figure/.test(t) ? 'Figure' : /table/.test(t) ? 'Table' : /section/.test(t) ? 'Section' : 'Equation'
        return name === 'eqref' ? `(${n})` : /cref|autoref/i.test(name) ? `${name === 'cref' ? word.toLowerCase() : word}\u00a0${n}` : n
      }).join(', ')
      continue
    }
    if (/^(?:no)?cite|cite$|^Cite/.test(name)) { const pre = [opt(), opt()].filter((x): x is string => x !== undefined); const k = arg() ?? ''; if (name !== 'nocite') out += cite(name, k, pre, ctx); continue }
    if (/^(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)$/.test(name)) {
      const o = opt(); void o
      const t = arg() ?? '', lv = { part: 1, chapter: 1, section: 2, subsection: 3, subsubsection: 4 }[name] ?? 5
      const plain = t.replace(/\s+/g, ' ').trim()
      const n = cmd.endsWith('*') ? '' : ctx.ix?.outline.find((x) => x.title === plain)?.number ?? ''
      out += lv === 5 ? `<b>${inline(t, ctx)}</b> ` : `</p><h${lv}>${n ? `<span class="n">${n}</span>` : ''}${inline(t, ctx)}</h${lv}><p>`
      continue
    }
    if (name === 'includegraphics') {
      const o = opt() ?? '', f = arg() ?? '', w = /width\s*=\s*([\d.]*)\s*\\(?:text|line|column)width/.exec(o), url = ctx.image(f), sc = /scale\s*=\s*([\d.]+)/.exec(o)
      out += url ? `<img src="${esc(url)}" alt="" style="${w ? `width:${(+w[1] || 1) * 100}%` : sc ? `zoom:${+sc[1]}` : 'max-width:100%'}">` : `<span class="ph">${esc(f || 'Image')}</span>`
      if (/\.pdf$|\.eps$/i.test(f) || (url && /\.(pdf|eps)(&|$)/i.test(decodeURIComponent(url)))) ctx.needsTex = true
      continue
    }
    if (name === 'caption') { opt(); out += `<div class="cap">${inline(arg() ?? '', ctx)}</div>`; continue }
    if (name === 'footnote') { arg(); out += '<sup>*</sup>'; continue }
    if (name === 'href') { arg(); out += inline(arg() ?? '', ctx); continue }
    if (name === 'url') { out += `<code>${esc(arg() ?? '')}</code>`; continue }
    if (name === 'textcolor' || name === 'colorbox') { opt(); const col = arg() ?? ''; out += `<span style="color:${/^[a-zA-Z]+$/.test(col) ? col.toLowerCase() : 'inherit'}">${inline(arg() ?? '', ctx)}</span>`; continue }
    if (name === 'item') { out += '<br>• '; continue }
    if (name === 'hint') { out += `<span style="color:#737373;font-size:.92em">${inline(arg() ?? '', ctx)}</span>`; continue }
    if (Object.hasOwn(SKIP, name)) { for (let j = 0; j < SKIP[name]; j++) { opt(); arg() } continue }
    if (name === 'ensuremath') { out += math(arg() ?? '', false, ctx); continue }
    const mac = ctx.ix?.macros['\\' + name] ?? ctx.ix?.blocks?.['\\' + name]
    if (mac !== undefined) { let t = mac; const k = Math.max(0, ...[...mac.matchAll(/(?<!\\)#(\d)/g)].map((x) => +x[1])); for (let j = 1; j <= k; j++) { const a = arg() ?? ''; t = t.replace(new RegExp(`(?<!\\\\)#${j}`, 'g'), () => a) } out += inline(t, ctx).replace(/<code class="raw">/g, '<code class="raw">'); continue }
    if (/^\s*[{[]/.test(s.slice(i))) { opt(); const a = arg(); if (a !== undefined) out += inline(a, ctx) }
  }
  if (ctx.needsTex) outer.needsTex = true
  return out + tail
}

function environment(env: string, body: string, ctx: Ctx): string {
  const e = env.replace(/\*$/, '')
  const sub = (x: string) => { const c: Ctx = { ...ctx }; const h = inline(x, c); if (c.needsTex) ctx.needsTex = true; return h }
  if (MATH_ENV.test(env)) {
    if (e === 'align' || e === 'flalign' || e === 'alignat' || e === 'eqnarray') return math(`\\begin{aligned}${e === 'alignat' ? body.replace(/^\s*\{\d+\}/, '') : e === 'eqnarray' ? body.replace(/&\s*(=|\\approx|<|>)\s*&/g, '&$1') : body}\\end{aligned}`, true, ctx)
    if (e === 'gather') return math(`\\begin{gathered}${body}\\end{gathered}`, true, ctx)
    if (e === 'multline') return math(`\\begin{gathered}${body}\\end{gathered}`, true, ctx)
    return math(body, e !== 'math', ctx)
  }
  if (TEX_ONLY.test(env)) { ctx.needsTex = true; return `<span class="ph">${esc(e)}</span>` }
  if (e === 'itemize' || e === 'enumerate' || e === 'description') {
    const items = splitTop(body.replace(/^\s*\[[^\]]*\]/, ''), /\\item\b/y).slice(1)
    const tag = e === 'enumerate' ? 'ol' : 'ul'
    return `</p><${tag}>${items.map((x) => { const l = /^\s*\[([^\]]*)\]/.exec(x); return `<li${l ? ' class="own"' : ''}>${l ? `<b>${sub(l[1])}</b> ` : ''}${sub(x.slice(l?.[0].length ?? 0).trim())}</li>` }).join('')}</${tag}><p>`
  }
  if (e === 'tabular' || e === 'array') { const o = /^\s*(?:\[[^\]]*\])?\s*/.exec(body)![0].length, b = braced(body, o); const c = { ...ctx }; const h = b ? tabular(b[0], body.slice(b[1]), c) : ''; if (c.needsTex) ctx.needsTex = true; return h }
  if (e === 'figure' || e === 'table' || e === 'wrapfigure') return `</p><div class="float">${sub(body.replace(/^\s*\[[^\]]*\]/, '').replace(/\\centering\b/g, ''))}</div><p>`
  if (e === 'center') return `</p><div style="text-align:center">${sub(body)}</div><p>`
  if (e === 'quote' || e === 'quotation') return `</p><blockquote>${sub(body)}</blockquote><p>`
  if (e === 'verbatim') return `</p><pre>${esc(body.replace(/^\n/, ''))}</pre><p>`
  if (e === 'abstract') return `</p><div class="abs"><b>Abstract</b><br>${sub(body)}</div><p>`
  if (/^(theorem|lemma|proof|definition|corollary|example|remark|proposition)$/.test(e)) return `</p><div><b>${e[0].toUpperCase() + e.slice(1)}.</b> ${sub(body.replace(/^\s*\[[^\]]*\]/, ''))}</div><p>`
  return sub(body.replace(/^\s*(\[[^\]]*\])?(\{[^}]*\})?/, (m) => (m.trim() ? '' : m)))
}

export function renderBlock(src: string, ctx: Ctx): string {
  const c = { ...ctx }
  const h = `<p>${inline(src.trim(), c)}</p>`.replace(/<p>(\s|<br>)*<\/p>/g, '')
  ctx.needsTex = c.needsTex
  return h
}
