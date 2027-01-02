// Tables, figures, headings and bold: reading them out of a document, and writing them back without touching the rest.
import { safe, unsafe } from './typed.ts'

const CAPTION = /\\caption\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}/
const placeOf = (src: string) => /\\begin\{(?:table|figure)\*?\}(\[[^\]]*\])?/.exec(src)?.[1] ?? ''
/** How a block was written that the form doesn't ask about, kept so that it can be put back. */
interface Kept { place?: string; bare?: boolean; below?: boolean; loose?: boolean }
/** `plain` is a table with no lines, which stays that way until it's given a heading. */
export interface Table extends Kept { rows: string[][]; align: string[]; header: boolean; caption: string; label?: string; wide?: boolean; hline?: boolean; plain?: boolean }

const head = (env: string, k: Kept) => [`\\begin{${env}}${k.place ?? '[htbp]'}`, ...(k.loose ? [] : ['  \\centering'])]
/** A caption that was never there isn't invented, but one that's been emptied or left out of something new says what to do. */
const named = (k: Kept, caption: string, label: string | undefined, hint: string) => [...(k.bare && !caption.trim() ? [] : [`  \\caption{${safe(caption) || hint}}`]), ...(label ? [`  \\label{${label}}`] : [])]
export function writeTable(t: Table, label: string | undefined): string {
  const row = (r: string[]) => `    ${r.map((c) => safe(c.trim())).join(' & ')} \\\\`, [first, ...rest] = t.rows, rule = (b: string) => (t.plain && !t.header ? [] : [`    \\${t.hline ? 'hline' : b}`])
  const body = [`  \\begin{tabular}{${t.align.join('')}}`, ...rule('toprule'), row(first), ...(t.header ? rule('midrule') : []), ...rest.map(row), ...rule('bottomrule'), '  \\end{tabular}'], env = t.wide ? 'table*' : 'table', words = named(t, t.caption, label, 'Describe this table')
  return [...head(env, t), ...(t.below ? [...body, ...words] : [...words, ...body]), `\\end{${env}}`].join('\n')
}
/** Split a row at each &, but not inside brackets, where an & is part of something like a web address. */
function cells(row: string): string[] {
  const out = ['']
  for (let i = 0, d = 0; i < row.length; i++) {
    if (row[i] === '\\') { out[out.length - 1] += row.slice(i, i + 2); i++; continue }
    if (row[i] === '{') d++; else if (row[i] === '}') d--
    if (row[i] === '&' && d <= 0) out.push(''); else out[out.length - 1] += row[i]
  }
  return out
}
/** Read a table, or nothing if it has anything in it that writing it back would lose. */
export function parseTable(src: string): Table | undefined {
  const m = /\\begin\{tabular\}\{([^{}]*)\}([\s\S]*?)\\end\{tabular\}/.exec(src)
  if (!m || /\\(multicolumn|multirow|begin|cmidrule|cline|verb|addlinespace|rowcolor|cellcolor)|(?<!\\)%/.test(m[2]) || (src.match(/\\begin\{tabular/g) ?? []).length > 1) return
  // Anything the form doesn't know about would be lost, so only take on tables it fully understands.
  const other = src.replace(m[0], '').replace(/\\(begin|end)\{table\*?\}(\[[^\]]*\])?|\\centering|\\label\{[^}]*\}/g, ''), cap = CAPTION.exec(other)
  if (other.replace(cap?.[0] ?? '', '').trim()) return
  const align = m[1].replace(/\s/g, '').split('')
  if (align.some((a) => !'lcr'.includes(a)) || /\\\\\s*(\*|\[)/.test(m[2])) return
  const rows: string[][] = [], rules: number[] = []
  for (const p of m[2].split('\\\\')) {
    for (const _ of p.match(/\\(toprule|midrule|bottomrule|hline)/g) ?? []) rules.push(rows.length)
    const t = p.replace(/\\(toprule|midrule|bottomrule|hline)(?![A-Za-z])/g, '').trim()
    if (t) rows.push(cells(t).map(unsafe))
  }
  if (!rows.length) return
  const header = rules.includes(1) && rows.length > 1, want = [0, ...(header ? [1] : []), rows.length]
  if (rules.length && rules.join() !== want.join()) return // lines in other places, which the form would lose
  const hline = /\\hline/.test(m[2])
  if (hline && /\\(toprule|midrule|bottomrule)/.test(m[2])) return
  const n = Math.max(align.length, ...rows.map((r) => r.length))
  rows.forEach((r) => { while (r.length < n) r.push('') })
  while (align.length < n) align.push('l')
  return { rows, align, header, caption: unsafe(cap?.[1] ?? ''), label: /\\label\{([^}]*)\}/.exec(src)?.[1], wide: /\\begin\{table\*\}/.test(src), hline, plain: !rules.length, place: placeOf(src), bare: !cap, below: !!cap && src.indexOf('\\caption') > m.index, loose: !/\\centering/.test(src) }
}

/** `size` is how the width was written. It's put back as it was unless the width is changed. */
export interface Figure extends Kept { file: string; caption: string; width: number; label?: string; wide?: boolean; size?: { width: number; tex: string } }
export function writeFigure(f: Figure, file: string, unit: string, label: string | undefined): string {
  const env = f.wide ? 'figure*' : 'figure', size = f.size && f.size.width === f.width ? f.size.tex : `[width=${f.width === 100 ? '' : f.width / 100}${unit}]`
  const pic = [`  \\includegraphics${size}{${file}}`], words = named(f, f.caption, label, 'Describe this figure')
  return [...head(env, f), ...(f.below === false ? [...words, ...pic] : [...pic, ...words]), `\\end{${env}}`].join('\n')
}
export function parseFigure(src: string): Figure | undefined {
  const g = /\\includegraphics(\[[^\]]*\])?\{([^}]*)\}/.exec(src)
  if (!g || (src.match(/\\includegraphics/g) ?? []).length > 1 || /(?<!\\)%/.test(src)) return
  const other = src.replace(g[0], '').replace(/\\(begin|end)\{figure\*?\}(\[[^\]]*\])?|\\centering|\\label\{[^}]*\}/g, ''), cap = CAPTION.exec(other)
  if (other.replace(cap?.[0] ?? '', '').trim()) return
  const w = /^\[width=([\d.]*)\\(?:text|column|line)width\]$/.exec(g[1] ?? ''), width = w ? Math.round((w[1] === '' ? 1 : +w[1]) * 100) : 100
  return { file: g[2], width, size: { width, tex: g[1] ?? '' }, caption: unsafe(cap?.[1] ?? ''), label: /\\label\{([^}]*)\}/.exec(src)?.[1], wide: /\\begin\{figure\*\}/.test(src), place: placeOf(src), bare: !cap, below: !cap || src.indexOf('\\caption') > g.index, loose: !/\\centering/.test(src) }
}

/** A heading on a line of its own: what's before it, its level, its star or short form, its words, and a label or a note after it. */
export const HEAD = /^(\s*)\\(chapter|section|subsection|subsubsection|paragraph)(\*?(?:\[[^\]]*\])?)\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}(\s*(?:\\label\{[^}]*\})?\s*(?:%.*)?)$/
/** A footnote in a heading also lands in the contents, where it stops the document building. So the heading needs a short form without it. */
export const short = (words: string) => { const s = words.replace(/\s*(?:\\protect\s*)?\\footnote(?:\[[^\]]*\])?\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g, '').trim(); return s === words.trim() ? '' : s.includes(']') ? `[{${s}}]` : `[${s}]` }
/** Just past any [..] and {..} that follow straight on from a command. */
function args(t: string, i: number): number {
  for (let close: string; (close = t[i] === '{' ? '}' : t[i] === '[' ? ']' : '');) {
    let d = 0, j = i
    for (; j < t.length; j++) { if (t[j] === '\\') j++; else if (t[j] === '{') d++; else if (t[j] === '}') d--; if (!d && t[j] === close) break }
    if (j >= t.length) break
    i = j + 1
  }
  return i
}
const MATHS = /^(equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat)\*?$/
const CODE = /^(verbatim|Verbatim|lstlisting|minted)\*?$/
const WORDS = /^\\(?:text(?:rm|bf|it|sf|tt|normal|up)?|mbox|intertext|shortintertext)$/
/** Commands whose brackets hold a name or a setting, where words of your own would only break them. */
const NAMED = /^\\(?:ref|eqref|[cC]ref|autoref|nameref|pageref|label|[A-Za-z]*cite[A-Za-z]*|input|include|includegraphics|usepackage|documentclass|addbibresource|bibliography|bibliographystyle|url|bibitem|pagestyle|thispagestyle|(?:set|addto)counter|hypersetup|newtheorem|lstinputlisting|SI|si|qty|unit|num|ang|ce|[vh]space|setlength|(?:re)?newcommand)\*?$/
/** Commands whose first brackets hold an address, a colour or a size, and only the next ones words. */
const FIRST: Record<string, number> = { href: 1, textcolor: 1, colorbox: 1, parbox: 1, raisebox: 1, scalebox: 1, rotatebox: 1, hypertarget: 1, hyperlink: 1, multicolumn: 2, multirow: 2, resizebox: 2 }
/** Just inside the brackets that hold the words, or nothing. */
function inner(t: string, i: number, skip: number) {
  for (const re = /\s*(?:\[[^\]]*\]|(\{(?:[^{}]|\{[^{}]*\})*\}))/y; skip;) { re.lastIndex = i; const m = re.exec(t); if (!m) return; i = re.lastIndex; if (m[1]) skip-- }
  const m = /^\s*\{/.exec(t.slice(i, i + 20))
  return m ? i + m[0].length : undefined
}
/** Where something for the page can go without splitting a command, and what's around it. `out` is just past the maths the cursor is in. */
export interface Spot { at: number; in: 'text' | 'maths' | 'display' | 'note' | 'edge'; out: number }
export function spot(t: string, at: number): Spot {
  const gaps = [...t.slice(0, at).matchAll(/\n[ \t]*(?=\n)/g)], word = /\\(?:[A-Za-z@]+\*?|[\s\S])/y
  let i = gaps.length ? gaps.at(-1)!.index + 1 : 0, shut = ''
  const here = (x: number, where?: Spot['in']): Spot => {
    let out = x
    if (shut) { for (let k = x; k < t.length; k++) { if (t.startsWith(shut, k)) { out = k + shut.length; break } if (t[k] === '\\') k++ } }
    return { at: x, in: where ?? (!shut ? 'text' : shut === '$' || shut === '\\)' ? 'maths' : 'display'), out }
  }
  while (i < at) {
    if (t[i] === '%') { const e = t.indexOf('\n', i); if (e < 0 || at <= e) return here(at, 'note'); i = e; continue }
    if (t[i] === '$') { const two = t[i + 1] === '$' && shut !== '$' ? '$$' : '$'; if (at < i + two.length) at = i + two.length; shut = shut ? '' : two; i += two.length; continue }
    if (t[i] !== '\\') { i++; continue }
    word.lastIndex = i
    const w = word.exec(t)?.[0] ?? '\\', end = i + w.length, env = /^\\(begin|end)$/.test(w) ? /^\{([^}]*)\}/.exec(t.slice(end, end + 40))?.[1] : undefined, rule = w === '\\cmidrule', full = args(t, rule ? end + (/^\([^)]*\)/.exec(t.slice(end, end + 40))?.[0].length ?? 0) : end), past = env !== undefined || rule || NAMED.test(w) ? full : end, sign = /^\\[()[\]]$/.test(w)
    if (/^\\verb\*?$/.test(w) && /[^\s{]/.test(t[end] ?? '')) { const z = t.indexOf(t[end], end + 1); if (z > 0 && !t.slice(end, z).includes('\n')) { if (at <= z) return here(z + 1); i = z + 1; continue } }
    if (env !== undefined && at < past) return here(past, 'edge')
    const skip = Object.hasOwn(FIRST, w.slice(1)) ? FIRST[w.slice(1)] : 0, words = skip ? inner(t, end, skip) : undefined
    if (words) { if (at < words) return here(words); i = words; continue }
    if (at < end || (at === end && full > end && !sign)) { if (sign) at = end; else return here(full) }
    if (at < past || (at < full && /[}\]]/.test(t[at - 1]) && /[{[]/.test(t[at]) && args(t.slice(0, at), end) === at)) return here(full) // or between two of its brackets
    if (w === '\\begin' && CODE.test(env ?? '')) { const z = t.indexOf(`\\end{${env}}`, past); if (z < 0 || at <= z) return here(at); i = z; continue }
    if (shut && WORDS.test(w) && t[end] === '{') { // words in the middle of maths
      const z = args(t, end), p = at > end && (z <= end || at < z) ? spot(t.slice(end + 1), at - end - 1) : undefined
      if (p) return { at: p.at + end + 1, in: p.in, out: p.out + end + 1 }
      if (z > end) { i = z; continue }
    }
    if (w === shut || (w === '\\end' && shut === `\\end{${env}}`)) shut = ''
    else if (w === '\\(' || w === '\\[') shut = w === '\\(' ? '\\)' : '\\]'
    else if (w === '\\begin' && MATHS.test(env ?? '')) shut = `\\end{${env}}`
    i = past
  }
  return here(at)
}

/** Just before a point in a list, a line of a table or a joined cell, there's nowhere for words. This is the nearest place that will take them, or nothing. */
export function beside(t: string, at: number): number | undefined {
  const up = t.slice(t.lastIndexOf('\n', at - 1) + 1, at), row = /[ \t]*\\\\[ \t]*$/.exec(up)
  if (up.trim() && !row && !/(?:\\begin\{(?:itemize|enumerate|description|tabular|thebibliography)[*x]?\}.*|\\(?:toprule|midrule|hline)|&)\s*$/.test(up)) return at
  const rest = t.slice(at, at + 400), m = /^[ \t]*\n?[ \t]*(?:\\(item)(?![A-Za-z])(?:[ \t]*\[[^\]\n]*\])?[ \t]*|\\(bibitem)(?:\[[^\]]*\])?\{[^}]*\}[ \t]*|\\(multicolumn)\s*\{[^{}]*\}\s*\{(?:[^{}]|\{[^{}]*\})*\}\s*\{|\\(?:toprule|midrule|bottomrule|hline|cmidrule|cline|addlinespace)(?![A-Za-z]))/.exec(rest)
  if (!m) return at
  return m[1] || m[2] || m[3] ? at + m[0].length : row ? at - row[0].length : undefined
}
/** Whether every bracket and every $ that's opened is closed again. */
function whole(t: string) {
  let d = 0, m = 0
  for (let i = 0; i < t.length; i++) { if (t[i] === '\\') i++; else if (t[i] === '{') d++; else if (t[i] === '}') { if (--d < 0) return false } else if (t[i] === '$') m++ }
  return !d && m % 2 === 0
}
/** The parts of a piece of writing that bold can't go round: gaps between paragraphs, notes, headings, maths on its own line, the frame of a list or a table. */
const FRAME = /[ \t]*\n[ \t]*\n\s*|%[^\n]*(?:\n|$)|\\begin\{(equation|align|gather|multline|eqnarray|displaymath|flalign|alignat|verbatim|lstlisting|minted|tikzpicture|thebibliography)(\*?)\}[\s\S]*?\\end\{\1\2\}|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\\item(?![A-Za-z])(?:\s*\[[^\]]*\])?|\\\\(?:\[[^\]]*\])?|&|\\verb\*?(?<q>[^A-Za-z\s*])[^\n]*?\k<q>|\\url\{[^{}]*(?<!\\)[%#][^{}]*\}|\\href\{[^{}]*(?<!\\)[%#][^{}]*\}\{[^{}]*\}|\\cmidrule(?:\([a-z{}0-9.]*\))?\{[^}]*\}|\\addlinespace(?:\[[^\]]*\])?|\\(?:par|toprule|midrule|bottomrule|hline|centering|maketitle|tableofcontents|newpage|clearpage|appendix)(?![A-Za-z])/y
const FRAMED = /\\(?:begin|end|part|chapter|(?:sub)*section|paragraph|caption|label|bibitem|includegraphics|input|include|vspace|bibliography|bibliographystyle|printbibliography|title|author|date|cline)\*?(?![A-Za-z])/y
/** A cell that goes over several columns, up to the bracket its words start after. */
const MULTI = /\\multicolumn\s*\{[^{}]*\}\s*\{(?:[^{}]|\{[^{}]*\})*\}\s*\{/y
/** Put a command such as \textbf round some text, or take it off. Each paragraph, point and box gets its own. Nothing if the text stops part way through something. */
export function wrapped(text: string, cmd: string): string | undefined {
  const open = `\\${cmd}{`, parts: { s: string; keep: boolean }[] = []
  const on = (s: string) => {
    if (!s.startsWith(open)) return false
    let d = 1, i = open.length
    while (i < s.length && d) { if (s[i] === '\\') i++; else if (s[i] === '{') d++; else if (s[i] === '}') d--; i++ }
    return !d && i === s.length
  }
  let from = 0
  for (let i = 0; i < text.length;) {
    FRAME.lastIndex = FRAMED.lastIndex = MULTI.lastIndex = i
    if (MULTI.test(text)) {
      const a = MULTI.lastIndex, z = args(text, a - 1)
      if (z < a) return
      parts.push({ s: text.slice(from, i), keep: false }, { s: text.slice(i, a), keep: true }, { s: text.slice(a, z - 1), keep: false }, { s: '}', keep: true }); from = i = z
      continue
    }
    const end = FRAME.test(text) ? FRAME.lastIndex : FRAMED.test(text) ? args(text, FRAMED.lastIndex) : 0
    if (!end && text[i] === '$') { const k = text.slice(i + 1).search(/(?<!\\)\$/); i += k < 0 ? 1 : k + 2; continue }
    if (!end) { i += text[i] === '\\' ? 2 : text[i] === '{' ? Math.max(1, args(text, i) - i) : 1; continue }
    parts.push({ s: text.slice(from, i), keep: false }, { s: text.slice(i, end), keep: true }); from = i = end
  }
  parts.push({ s: text.slice(from), keep: false })
  const words = parts.filter((p) => !p.keep && p.s.trim())
  if (words.some((p) => !whole(p.s) || /\n[ \t]*\n|\\par(?![A-Za-z])/.test(p.s))) return // a gap inside brackets, as in a long footnote, can't be in bold
  const off = words.every((p) => on(p.s.trim()))
  return parts.map((p) => (p.keep || !p.s.trim() ? p.s : p.s.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_m, a, b, c) => a + (off ? b.slice(open.length, -1) : on(b) ? b : `${open}${b}}`) + c))).join('')
}

/** A line that isn't words, so it can't be made into a heading or a point in a list. */
export const ASIDE = /^\s*(?:%|\\\[|\$\$|\\(?:maketitle|tableofcontents|listof\w+|newpage|clearpage|cleardoublepage|pagebreak|input|include|includegraphics|print\w+|bibliography\w*|appendix|label|begin|end|item|centering|vspace|hspace|caption|part|chapter|(?:sub)*section|documentclass|usepackage|title|author|date|toprule|midrule|bottomrule|hline)(?![A-Za-z]))/
/** Turn some lines into a list, a list into the other kind, or a list back into paragraphs. Lines are counted from 1. Nothing if they can't be. */
export function listed(lines: string[], from: number, to: number, env: 'itemize' | 'enumerate'): { from: number; to: number; text: string } | undefined {
  const get = (i: number) => lines[i - 1], begin = /^\s*\\begin\{(itemize|enumerate)\}/, end = /^\s*\\end\{(itemize|enumerate)\}/
  let b = 0, e = 0
  for (let i = from, d = 0; i >= 1; i--) { if (i < from && end.test(get(i))) d++; else if (begin.test(get(i)) && !d--) { b = i; break } else if (/\\(begin|end)\{document\}|\\(sub)*section\b/.test(get(i))) break }
  if (b) for (let i = b, d = 0; i <= lines.length; i++) { if (begin.test(get(i))) d++; else if (end.test(get(i)) && !--d) { e = i; break } }
  if (b && e >= to) {
    if (begin.exec(get(b))![1] !== env) return { from: b, to: e, text: lines.slice(b - 1, e).map((l, i) => (!i ? l.replace(/^(\s*\\begin\{)\w+\}(.*)$/, (_m, a: string, rest: string) => `${a}${env}}${rest[0] === '[' ? rest.slice(args(rest, 0)) : rest}`) : i === e - b ? l.replace(/(\\end\{)\w+/, `$1${env}`) : l)).join('\n') }
    const out: string[] = []
    let d = 0
    for (const l of lines.slice(b, e - 1)) { const point = !d && /^\s*\\item(?![A-Za-z])\s*/.exec(l); if (begin.test(l)) d++; else if (end.test(l)) d--; if (point) out.push(...(out.length ? [''] : []), l.slice(point[0].length)); else out.push(l.replace(/^ {2}/, '')) }
    return { from: b, to: e, text: `${b > 1 && get(b - 1).trim() ? '\n' : ''}${out.join('\n').replace(/\n{3,}/g, '\n\n')}${e < lines.length && get(e + 1).trim() ? '\n' : ''}` }
  }
  for (let i = from, d = 0; i >= 1; i--) { const all = [...get(i).replace(/(?<!\\)%.*/, '').matchAll(/\\(begin|end)\{([^}]*)\}/g)].reverse(); let env = ''; for (const m of all) if (m[1] === 'end') d += i < from ? 1 : 0; else if (d) d--; else { env = m[2]; break } if (env) { if (MATHS.test(env) || CODE.test(env) || /^(tabular|array|longtable|tikzpicture)/.test(env)) return; break } } // a list won't build inside a table or maths
  const some = lines.slice(from - 1, to), mark = /^\s*(?:[-*•]|\d{1,2}[.)])\s+/
  if (some.some((l) => ASIDE.test(l) && !/^\s*%/.test(l))) return
  // With gaps between them, each paragraph is a point. Without, each line is.
  const text = some.join('\n').trim(), paras = /\n[ \t]*\n/.test(text) && !some.every((l) => !l.trim() || mark.test(l)) ? text.split(/\n[ \t]*\n\s*/) : text.split('\n').filter((l) => l.trim()).reduce<string[]>((a, l) => { if (a.length && !whole(a.at(-1)!.replace(/(?<!\\)%.*/gm, ''))) a[a.length - 1] += `\n${l}`; else a.push(l); return a }, []) // a line that stops inside maths or brackets goes on in the next
  const typed = paras.every((p) => mark.test(p.replace(/^\s*%.*\n/gm, ''))) ? mark : /^\s*[-*•]\s+/ // a lone “12.” is more likely the end of a sentence
  const points = paras.map((p) => { const n = p.split('\n').map((l) => l.trim()), k = n.findIndex((l) => !l.startsWith('%')); return n.map((l, i) => (i === k ? `  \\item ${l.replace(typed, '').replace(/^(?=\[)/, '{}')}` : k < 0 || i < k ? `  ${l}` : `    ${l}`)).join('\n') })
  return points.some((p) => p.includes('\\item')) ? { from, to, text: `\\begin{${env}}\n${points.join('\n')}\n\\end{${env}}` } : undefined
}

const SECTION = /^\s*\\(part|chapter|section|subsection|subsubsection)\b/
const EDGE = /\\(begin|end)\s*\{document\}|\\(maketitle|tableofcontents|printbibliography|appendix|newpage|clearpage|documentclass|usepackage)\b/

/** Things that stand apart from the paragraph around them, even with no blank line between. */
const APART = /\\(begin|end)\s*\{(equation|align|gather|multline|eqnarray|displaymath|flalign|alignat|figure|table|wrapfigure|itemize|enumerate|description|quote|quotation|center|longtable|verbatim|lstlisting|minted|algorithm|abstract)\*?\}/
/** These go round whole stretches of a document, which still has its own paragraphs inside. */
const WRAP = /^((single|double|onehalf)space|spacing|landscape|(sub)?appendices|otherlanguage\*?|CJK\*?|refsection|refsegment|sloppypar|linenumbers)$/
/** The parts of a slide or a poster. What's outside them isn't seen. */
const HOLD = /^(frame|columns?|block|alertblock|exampleblock)$/
export interface Lines { getLineCount(): number; getLineContent(line: number): string }
const bare = (l: string) => l.replace(/(^|[^\\])%.*$/, '$1')
/** The lines that make up the block around the cursor: a paragraph, a list, a figure, an equation. With `inside`, it stays within its part of a slide or poster. */
export function blockAt(m: Lines, line: number, inside = false): { from: number; to: number } | undefined {
  const n = m.getLineCount(), get = (i: number) => m.getLineContent(i), code = (i: number) => bare(get(i)), held = (x: string) => WRAP.test(x) || (inside && HOLD.test(x))
  const edge = (i: number) => [...code(i).matchAll(/\\(?:begin|end)\s*\{([^}]*)\}/g)].some((x) => held(x[1])) || (inside && /^\s*\\(column|frametitle|framesubtitle|pause|block|innerblock)\b/.test(code(i)))
  let inDoc = false, hasDoc = false
  for (let i = 1; i <= n; i++) if (/\\begin\s*\{document\}/.test(code(i))) { hasDoc = true; inDoc = line > i; break }
  if (hasDoc && !inDoc) return
  if (!get(line).trim() || EDGE.test(code(line))) return
  if (SECTION.test(code(line))) return { from: line, to: line }
  if (!inside && edge(line)) return
  // Climb out of any environments around the cursor.
  let from = line, to = line, depth = 0
  up: for (let i = line, d = 0; i >= Math.max(1, line - 250); i--) {
    if (EDGE.test(code(i)) || (SECTION.test(code(i)) && !d)) break
    for (const x of [...code(i).matchAll(/\\(begin|end)\s*\{([^}]*)\}/g)].reverse()) {
      if (x[1] === 'end') { if (i !== line) d++ }
      else if (d) d--
      else if (held(x[2])) break up
      else if (x[2] !== 'document') { from = i; depth++ }
    }
  }
  if (depth) for (let i = from, d = 0; i <= Math.min(n, from + 400); i++) {
    for (const x of code(i).matchAll(/\\(begin|end)\s*\{([^}]*)\}/g)) d += x[1] === 'begin' ? 1 : -1
    if (d <= 0) { to = i; break }
    to = Math.max(line, i)
  }
  if (depth && APART.test(code(from))) return { from, to }
  const stop = (i: number) => !get(i).trim() || edge(i) || SECTION.test(code(i)) || EDGE.test(code(i)) || APART.test(code(i))
  while (from > 1 && !stop(from - 1) && to - from < 150) {
    from--
    if (/\\end\s*\{/.test(code(from)) && !/\\begin\s*\{/.test(code(from))) for (let d = 1; from > 1 && d > 0; ) { from--; for (const x of code(from).matchAll(/\\(begin|end)\s*\{/g)) d += x[1] === 'end' ? 1 : -1 }
  }
  while (to < n && !stop(to + 1) && to - from < 150) {
    to++
    if (/\\begin\s*\{/.test(code(to)) && !/\\end\s*\{/.test(code(to))) for (let d = 1; to < n && d > 0; ) { to++; for (const x of code(to).matchAll(/\\(begin|end)\s*\{/g)) d += x[1] === 'begin' ? 1 : -1 }
  }
  return { from, to }
}

/** The blocks of a poster: where each begins, what it's called, and where its text ends. */
function posterBlocks(t: string) {
  const out: { from: number; title: string; end: number }[] = []
  const group = (i: number) => { while (/\s/.test(t[i] ?? '')) i++; if (t[i] !== '{') return -1; for (let d = 0; i < t.length; i++) { if (t[i] === '\\') i++; else if (t[i] === '%') { const e = t.indexOf('\n', i); if (e < 0) return -1; i = e } else if (t[i] === '{') d++; else if (t[i] === '}' && !--d) return i } return -1 }
  for (const x of t.matchAll(/^([^%\n]*?)\\(?:inner)?block\b\s*(?:\[[^\]]*\])?(?=\s*\{)/gm)) { const a = group(x.index + x[0].length), b = a < 0 ? -1 : group(a + 1); if (b > 0) out.push({ from: x.index + x[1].length, title: t.slice(t.indexOf('{', x.index + x[0].length) + 1, a).trim(), end: b }) }
  return out
}
/** Where something new goes: after the piece of writing at `line`, but still inside the slide or the poster's block. `near` is a block that was chosen because the cursor wasn't in one. */
export function slot(m: Lines, line: number, text: string, cls: string): { line: number; col?: number; frame?: boolean; near?: string } {
  const code = (i: number) => bare(m.getLineContent(i)), after = (i: number, inside: boolean) => (code(i).trim() || m.getLineContent(i).trim() ? blockAt(m, i, inside)?.to ?? i : i)
  if (SECTION.test(text)) return { line: after(line, false) }
  if (cls === 'tikzposter') {
    const all = Array.from({ length: m.getLineCount() }, (_, i) => m.getLineContent(i + 1)), starts = all.reduce((s, l) => [...s, s.at(-1)! + l.length + 1], [0]), blocks = posterBlocks(all.join('\n')), a = starts[line - 1], z = starts[line] - 1
    const here = blocks.filter((b) => b.from <= z && b.end >= a).at(-1), b = here ?? blocks.filter((b) => b.end < a).at(-1) ?? blocks[0]
    if (!b) return { line: after(line, false) }
    const to = here ? after(line, true) : 0
    if (to && starts[to] - 1 < b.end) return { line: to }
    const at = starts.findLastIndex((s) => s <= b.end)
    return { line: at + 1, col: b.end - starts[at] + 1, ...(here ? {} : { near: b.title }) }
  }
  let at = line
  while (at > 1 && /^\s*\\end\s*\{(frame|columns?|block|alertblock|exampleblock)\}/.test(code(at))) at--
  if (cls === 'beamer' && at === line) {
    let i = line
    while (i && !/\\(begin|end)\s*\{(frame|document)\}|^\s*\\frame\s*[[{<]/.test(code(i))) i--
    if (!i || /\\end\s*\{frame\}|\{document\}/.test(code(i))) return { line: after(line, false), frame: true }
  }
  return { line: after(at, true) }
}
