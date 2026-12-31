import { withFont, withSize } from '../../shared/fonts'
import { api, q } from './api'
import { docs, editor, go, jump, openDoc } from './docs'
import { blockAt } from './live'
import { monaco } from './monaco'
import { active, index, P, project, root, toast } from './state'

export const slug = (s: string) => s.replace(/\$[^$]*\$/g, ' ').replace(/\\[A-Za-z]+/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !/^(the|a|an|of|and|in|on|for|to|with|by|from|is|are)$/.test(w)).slice(0, 4).join('-')
export function uniqueLabel(prefix: string, text: string) {
  const base = `${prefix}:${slug(text) || 'item'}`, have = new Set(index.value?.labels.map((l) => l.key))
  if (!have.has(base)) return base
  for (let i = 2; ; i++) if (!have.has(`${base}-${i}`)) return `${base}-${i}`
}
/** Make typed words safe for LaTeX, leaving maths and commands alone. */
export const safe = (s: string) => s.split(/(\$[^$]*\$)/).map((p, i) => (i % 2 ? p : p.replace(/(?<!\\)([&%#_])/g, '\\$1').replace(/"([^"]*)"/g, "``$1''"))).join('')

const ready = () => {
  const d = active.value && docs.get(active.value)
  if (!d || !editor || !/\.tex$/.test(d.path)) { toast('Open a .tex file first, then click where you want it.', 'error'); return }
  if (d.readOnly) { toast('You can view this project but not change it.', 'error'); return }
  return d
}
const edit = (range: monaco.IRange, text: string, snippet = false) => {
  editor!.pushUndoStop()
  if (snippet) { editor!.setSelection(range); (editor!.getContribution('snippetController2') as any).insert(text) }
  else editor!.executeEdits('ribbon', [{ range, text, forceMoveMarkers: true }])
  editor!.pushUndoStop()
  editor!.focus()
}
/** Is the cursor somewhere that ends up on the page, rather than among the settings at the top? */
function bodyLine(m: monaco.editor.ITextModel, line: number) {
  let from = 0, to = m.getLineCount() + 1
  for (let i = 1; i <= m.getLineCount(); i++) { const l = m.getLineContent(i); if (/^[^%]*\\begin\{document\}/.test(l)) from = i; else if (/^[^%]*\\end\{document\}/.test(l)) { to = i; break } }
  if (line <= from || line >= to) { // The cursor is above or below the text, so add to the end, but before the list of sources.
    for (let i = from + 1; i < to; i++) if (/^\s*\\(printbibliography|bibliography\s*\{|begin\{thebibliography\})/.test(m.getLineContent(i))) { to = i; break }
    return from + 1 > to - 1 ? from : to - 1
  }
  return Math.min(line, to - 1)
}

/** Add a stand-alone piece after the paragraph the cursor is in, never through the middle of one. */
export function insertBlock(text: string, caret?: string) {
  const d = ready()
  if (!d) return
  const m = d.model, cur = editor!.getPosition()!.lineNumber
  let line = bodyLine(m, cur)
  const b = m.getLineContent(line).trim() ? blockAt(m, line) : undefined
  if (b) line = b.to
  const empty = !m.getLineContent(line).trim(), prev = line > 1 && m.getLineContent(line - 1).trim(), next = line < m.getLineCount() && m.getLineContent(line + 1).trim()
  const body = empty ? `${prev ? '\n' : ''}${text}${next ? '\n' : ''}` : `\n\n${text}${next ? '\n' : ''}`
  edit(new monaco.Range(line, empty ? 1 : m.getLineMaxColumn(line), line, m.getLineMaxColumn(line)), body)
  if (caret) { const hit = m.findNextMatch(caret, { lineNumber: line, column: 1 }, false, true, null, false); if (hit) editor!.setPosition(hit.range.getEndPosition()) }
  // Leave the cursor on the last line of the new piece, so it's on screen and ready to edit.
  else { const end = line + body.replace(/\n+$/, '').split('\n').length - 1; editor!.setPosition({ lineNumber: end, column: m.getLineMaxColumn(end) }) }
  editor!.revealPositionInCenterIfOutsideViewport(editor!.getPosition()!)
}
export function insertInline(text: string) {
  const d = ready()
  if (!d) return
  const s = editor!.getSelection()!, line = bodyLine(d.model, s.startLineNumber)
  if (line !== s.startLineNumber) { insertBlock(text.trim()); return }
  const before = d.model.getLineContent(s.endLineNumber).slice(0, s.endColumn - 1)
  // Straight after a figure or an equation, start a new paragraph instead of sticking to its last line.
  if (/^\s*\\end\{(figure|table|longtable|equation|align|gather|itemize|enumerate|quote)\*?\}\s*$/.test(d.model.getLineContent(s.endLineNumber))) { const at = d.model.getLineMaxColumn(s.endLineNumber); edit(new monaco.Range(s.endLineNumber, at, s.endLineNumber, at), '\n\n' + text.replace(/^[~\s]+/, '')); return }
  edit(monaco.Range.fromPositions(s.getEndPosition()), (/[A-Za-z0-9.,;:)}]$/.test(before) && /^[A-Z(\\$]/.test(text) && !/^\\(footnote|autocite|cite|parencite|citep)/.test(text) ? ' ' : '') + text)
}
export function replaceLines(from: number, to: number, text: string) {
  const d = ready()
  if (d) edit(new monaco.Range(from, 1, to, d.model.getLineMaxColumn(to)), text)
}
/** Wrap the selection, or unwrap it when it's already wrapped. With nothing selected, takes the word at the cursor. */
export function wrap(cmd: string) {
  const d = ready()
  if (!d) return
  let s: monaco.Range = editor!.getSelection()!
  if (s.isEmpty()) { const w = d.model.getWordAtPosition(s.getStartPosition()); if (w && !w.word.startsWith('\\')) s = new monaco.Range(s.startLineNumber, w.startColumn, s.startLineNumber, w.endColumn) }
  const text = d.model.getValueInRange(s), open = `\\${cmd}{`
  const l = d.model.getLineContent(s.startLineNumber), out = s.startLineNumber === s.endLineNumber && l.slice(0, s.startColumn - 1).endsWith(open) && l[s.endColumn - 1] === '}'
  if (out) { const r = new monaco.Range(s.startLineNumber, s.startColumn - open.length, s.endLineNumber, s.endColumn + 1); edit(r, text); editor!.setSelection(new monaco.Range(r.startLineNumber, r.startColumn, r.startLineNumber, r.startColumn + text.length)) }
  else if (text.startsWith(open) && text.endsWith('}')) edit(s, text.slice(open.length, -1))
  else if (!text) edit(s, `\\${cmd}{$1}$0`, true)
  else { const at = s.getStartPosition(); edit(s, `${open}${text}}`); const o = d.model.getOffsetAt(at) + open.length; editor!.setSelection(monaco.Range.fromPositions(d.model.getPositionAt(o), d.model.getPositionAt(o + text.length))) }
}
const HEAD = /^(\s*)\\(chapter|section|subsection|subsubsection|paragraph)(\*?)\{(.*)\}(\s*(?:\\label\{[^}]*\})?\s*)$/
export function styleOf(m: monaco.editor.ITextModel, line: number) { return line <= m.getLineCount() ? HEAD.exec(m.getLineContent(line))?.[2] ?? '' : '' }
export function heading(level: string) {
  const d = ready()
  if (!d) return
  const line = editor!.getPosition()!.lineNumber, l = d.model.getLineContent(line), h = HEAD.exec(l), r = new monaco.Range(line, 1, line, l.length + 1)
  if (h) return edit(r, level ? `${h[1]}\\${level}${h[3]}{${h[4]}}${h[5]}` : h[4])
  if (!level) return
  if (bodyLine(d.model, line) !== line || (l.trim() && blockAt(d.model, line)?.from !== blockAt(d.model, line)?.to)) return insertBlock(`\\${level}{New heading}`, 'New heading')
  if (l.trim()) edit(r, `\\${level}{${l.trim()}}`)
  else edit(r, `\\${level}{$1}\n$0`, true)
}
export function list(env: 'itemize' | 'enumerate') {
  const d = ready()
  if (!d) return
  const s = editor!.getSelection()!
  if (s.isEmpty()) return insertBlock(`\\begin{${env}}\n  \\item First point\n  \\item Second point\n\\end{${env}}`, 'First point')
  const r = new monaco.Range(s.startLineNumber, 1, s.endLineNumber, d.model.getLineMaxColumn(s.endLineNumber))
  const items = d.model.getValueInRange(r).split('\n').map((x) => x.trim().replace(/^([-*•]|\d+[.)])\s+/, '')).filter(Boolean)
  edit(r, `\\begin{${env}}\n${items.map((x) => `  \\item ${x}`).join('\n')}\n\\end{${env}}`)
}
export function comment() { void editor?.getAction('editor.action.commentLine')?.run() }

/** Change the font or text size of the whole document. */
export async function restyle(want: { font?: string; size?: number }) {
  const r = root.value, ix = index.value
  if (!r) return
  try {
    const d = await openDoc(r), was = d.model.getValue()
    if (d.readOnly) return
    const now = want.font !== undefined ? withFont(was, want.font, [...(ix?.packages ?? []), ...(ix?.loaded ?? [])]) : withSize(was, want.size!)
    if (now === was) return
    let i = 0, j = 0
    while (i < was.length && was[i] === now[i]) i++
    while (j < was.length - i && j < now.length - i && was[was.length - 1 - j] === now[now.length - 1 - j]) j++
    d.undo.stopCapturing()
    d.model.pushEditOperations([], [{ range: monaco.Range.fromPositions(d.model.getPositionAt(i), d.model.getPositionAt(was.length - j)), text: now.slice(i, now.length - j) }], () => null)
    d.undo.stopCapturing()
    if (index.value) index.value = want.font !== undefined ? { ...index.value, pick: want.font || undefined } : { ...index.value, fontSize: want.size! }
  } catch (e) { toast((e as Error).message, 'error') }
  editor?.focus()
}

/** Put `line` in the preamble unless the package is already loaded, by this document or by its class. */
export async function ensurePackage(name: string, line = `\\usepackage{${name}}`): Promise<boolean> {
  const r = root.value
  if (!r || index.value?.packages.includes(name) || index.value?.loaded.includes(name)) return false
  const d = await openDoc(r)
  const src = d.text.toString(), begin = src.search(/^[^%\n]*\\begin\{document\}/m)
  if (begin < 0 || new RegExp(`^[^%\\n]*\\\\usepackage(\\[[^\\]]*\\])?\\{[^}]*\\b${name}\\b`, 'm').test(src.slice(0, begin))) return false
  // hyperref and cleveref want to come last, so slot in before them.
  const pre = src.slice(0, begin), pk = [...pre.matchAll(/^[^%\n]*\\usepackage[^\n]*\n/gm)], late = pk.find((m) => /\{[^}]*(hyperref|cleveref)/.test(m[0]))
  const last = pk.at(-1), cls = /\\documentclass[^\n]*\n/.exec(pre)
  const at = late && name !== 'cleveref' ? late.index : last ? last.index + last[0].length : cls ? cls.index + cls[0].length : begin
  d.model.applyEdits([{ range: monaco.Range.fromPositions(d.model.getPositionAt(at)), text: line + '\n' }])
  if (index.value) index.value = { ...index.value, packages: [...index.value.packages, name] }
  toast(`Added the ${name} package, which this needs.`)
  return true
}
export const has = (n: string) => !!(index.value?.packages.includes(n) || index.value?.loaded.includes(n))

/** Give something a label if it hasn't one yet, and hand back the label's name. */
export async function labelTarget(t: { kind: string; text: string; file: string; line: number; col: number; at: string }): Promise<string> {
  const d = await openDoc(t.file)
  let line = t.line
  const ok = (n: number) => n > 0 && n <= d.model.getLineCount() && d.model.getLineContent(n).startsWith(t.at)
  if (!ok(line)) { for (let k = 1; k < 60; k++) { if (ok(t.line + k)) { line = t.line + k; break } if (ok(t.line - k)) { line = t.line - k; break } } }
  if (!ok(line)) throw new Error('The document just changed. Try that again.')
  const key = uniqueLabel({ section: 'sec', figure: 'fig', table: 'tab', equation: 'eq' }[t.kind]!, t.kind === 'equation' ? index.value?.outline.filter((o) => o.file === t.file && o.line < t.line).at(-1)?.title ?? 'equation' : t.text)
  const same = t.kind === 'section'
  d.model.pushEditOperations([], [{ range: new monaco.Range(line, t.col, line, t.col), text: same ? `\\label{${key}}` : `\n  \\label{${key}}` }], () => null)
  return key
}
export function refer(kind: string, key: string) {
  const k = kind.toLowerCase()
  if (has('cleveref')) return insertInline(`\\cref{${key}}`)
  const cap = kind[0].toUpperCase() + k.slice(1)
  insertInline(k === 'equation' ? (has('amsmath') || has('mathtools') ? `Equation~\\eqref{${key}}` : `Equation~(\\ref{${key}})`) : `${cap}~\\ref{${key}}`)
}

export function citeCommand(inText: boolean) {
  if (has('biblatex')) return inText ? 'textcite' : index.value?.numericCites ? 'cite' : 'parencite'
  if (has('natbib')) return inText ? 'citet' : 'citep'
  return 'cite'
}
/** Add a source to the .bib file, setting up a bibliography first if the document has none. */
export async function addSource(entry: string) {
  const r = root.value!, dir = r.includes('/') ? r.slice(0, r.lastIndexOf('/') + 1) : ''
  let bib = index.value?.bibFiles[0]
  if (!bib) {
    bib = `${dir}references.bib`
    if (!project.value!.tree.some((f) => f.path === bib)) await api('PUT', P('/upload') + q({ path: bib }), new Blob([entry.trim() + '\n']))
    await ensurePackage('biblatex', '\\usepackage[backend=biber, style=numeric, sorting=none]{biblatex}\n\\addbibresource{references.bib}')
    const d = await openDoc(r), src = d.text.toString(), end = src.lastIndexOf('\\end{document}')
    if (end > 0 && !/\\printbibliography/.test(src)) d.model.applyEdits([{ range: monaco.Range.fromPositions(d.model.getPositionAt(end)), text: '\\printbibliography\n\n' }])
    toast('Set up a bibliography at the end of your document.')
    return
  }
  const d = await openDoc(bib), n = d.model.getLineCount()
  d.model.applyEdits([{ range: new monaco.Range(n, d.model.getLineMaxColumn(n), n, d.model.getLineMaxColumn(n)), text: `${d.text.length ? '\n\n' : ''}${entry.trim()}\n` }])
}

// ---------- tables ----------
export interface Table { rows: string[][]; align: string[]; header: boolean; caption: string; label?: string; wide?: boolean }
export function tableTex(t: Table): string {
  const row = (r: string[]) => `    ${r.map((c) => safe(c.trim())).join(' & ')} \\\\`
  const label = t.label || uniqueLabel('tab', t.caption || 'table'), env = t.wide ? 'table*' : 'table'
  const [head, ...rest] = t.rows
  return `\\begin{${env}}[htbp]\n  \\centering\n  \\caption{${safe(t.caption) || 'Describe this table'}}\n  \\label{${label}}\n  \\begin{tabular}{${t.align.join('')}}\n    \\toprule\n${row(head)}\n${t.header ? '    \\midrule\n' : ''}${rest.map(row).join('\n')}${rest.length ? '\n' : ''}    \\bottomrule\n  \\end{tabular}\n\\end{${env}}`
}
export function parseTable(src: string): Table | undefined {
  const m = /\\begin\{tabular\}(?:\[[^\]]*\])?\{([^{}]*)\}([\s\S]*?)\\end\{tabular\}/.exec(src)
  if (!m || /\\(multicolumn|multirow|begin|cmidrule|cline|verb)|(?<!\\)%/.test(m[2]) || (src.match(/\\begin\{tabular/g) ?? []).length > 1) return
  // Anything the form doesn't know about would be lost, so only take on tables it fully understands.
  const other = src.replace(m[0], '').replace(/\\(begin|end)\{table\*?\}(\[[^\]]*\])?|\\centering|\\label\{[^}]*\}/g, '')
  const cap = /\\caption\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}/.exec(other)
  if (other.replace(cap?.[0] ?? '', '').trim()) return
  const align = m[1].replace(/[\s|]/g, '').split('')
  if (align.some((a) => !'lcr'.includes(a))) return
  const parts = m[2].split(/\\\\(?:\[[^\]]*\])?/), un = (c: string) => c.trim().replace(/\\([&%#_])/g, '$1')
  let header = false
  const rows: string[][] = []
  for (const p of parts) {
    if (rows.length === 1 && /\\(midrule|hline)/.test(p)) header = true
    const t = p.replace(/\\(toprule|midrule|bottomrule|hline)/g, '').trim()
    if (t) rows.push(t.split(/(?<!\\)&/).map(un))
  }
  if (!rows.length) return
  const n = Math.max(align.length, ...rows.map((r) => r.length))
  rows.forEach((r) => { while (r.length < n) r.push('') })
  while (align.length < n) align.push('l')
  return { rows, align, header, caption: un(cap?.[1] ?? ''), label: /\\label\{([^}]*)\}/.exec(src)?.[1], wide: /\\begin\{table\*\}/.test(src) }
}
export interface Figure { file: string; caption: string; width: number; label?: string; wide?: boolean }
export function figureTex(f: Figure) {
  const dir = root.value?.includes('/') ? root.value.slice(0, root.value.lastIndexOf('/') + 1) : '', env = f.wide ? 'figure*' : 'figure'
  const p = f.file.startsWith(dir) ? f.file.slice(dir.length) : f.file, unit = index.value?.twoColumn && !f.wide ? '\\columnwidth' : '\\textwidth'
  return `\\begin{${env}}[htbp]\n  \\centering\n  \\includegraphics[width=${f.width === 100 ? '' : (f.width / 100).toString()}${unit}]{${p}}\n  \\caption{${safe(f.caption) || 'Describe this figure'}}\n  \\label{${f.label || uniqueLabel('fig', f.caption || p.replace(/\.\w+$/, '').split('/').pop()!)}}\n\\end{${env}}`
}
export function parseFigure(src: string): Figure | undefined {
  const g = /\\includegraphics(?:\[width=([\d.]*)\\(?:text|column|line)width\])?\{([^}]*)\}/.exec(src)
  if (!g || (src.match(/\\includegraphics/g) ?? []).length > 1) return
  const other = src.replace(g[0], '').replace(/\\(begin|end)\{figure\*?\}(\[[^\]]*\])?|\\centering|\\label\{[^}]*\}/g, ''), cap = /\\caption\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}/.exec(other)
  if (other.replace(cap?.[0] ?? '', '').trim()) return
  return { file: g[2], width: Math.round((g[1] === '' || g[1] === undefined ? 1 : +g[1]) * 100), caption: (cap?.[1] ?? '').replace(/\\([&%#_])/g, '$1'), label: /\\label\{([^}]*)\}/.exec(src)?.[1], wide: /figure\*/.test(src) }
}
export function parseEquation(src: string): { tex: string; numbered: boolean; label?: string } | undefined {
  const m = /^\s*\\begin\{(equation\*?)\}([\s\S]*?)\\end\{\1\}\s*$/.exec(src) ?? /^\s*()\\\[([\s\S]*?)\\\]\s*$/.exec(src)
  if (!m) return
  return { tex: m[2].replace(/\\label\{[^}]*\}/g, '').trim(), numbered: m[1] === 'equation', label: /\\label\{([^}]*)\}/.exec(src)?.[1] }
}
export const equationTex = (tex: string, numbered: boolean, label?: string) => (numbered ? `\\begin{equation}\n  ${tex.trim()}\n  \\label{${label || uniqueLabel('eq', index.value?.outline.filter((o) => o.file === active.value && o.line <= (editor?.getPosition()?.lineNumber ?? 0)).at(-1)?.title ?? 'equation')}}\n\\end{equation}` : `\\begin{equation*}\n  ${tex.trim()}\n\\end{equation*}`)

/** What is the cursor inside? Drives the "Edit this table" button. */
export function surrounding(m: monaco.editor.ITextModel, line: number): { kind: 'table' | 'figure' | 'equation'; from: number; to: number } | undefined {
  for (let i = line; i > Math.max(0, line - 120); i--) {
    const l = m.getLineContent(i), b = /\\begin\{(table|figure|equation)(\*?)\}/.exec(l)
    if (i < line && /\\end\{(table|figure|equation)\*?\}|\\(sub)*section\b/.test(l)) return
    if (!b) continue
    for (let j = i; j <= Math.min(m.getLineCount(), i + 200); j++) if (m.getLineContent(j).includes(`\\end{${b[1]}${b[2]}}`)) return j >= line ? { kind: b[1] as 'table', from: i, to: j } : undefined
    return
  }
}
export { go, jump }
