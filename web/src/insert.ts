import { ASIDE, beside, blockAt, HEAD, listed, parseFigure, parseTable, short, slot, spot, wrapped, writeFigure, writeTable, type Figure, type Spot, type Table } from '../../shared/blocks'
import { safe } from '../../shared/typed'
import { withFont, withSize } from '../../shared/fonts'
import { POSTER } from '../../shared/templates'
import { api, q } from './api'
import { docs, editor, go, join, jump, openDoc, part, type OpenDoc } from './docs'
import { monaco } from './monaco'
import { active, dialog, index, P, project, root, toast } from './state'

export const slug = (s: string) => s.replace(/\$[^$]*\$/g, ' ').replace(/\\[A-Za-z]+/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !/^(the|a|an|of|and|in|on|for|to|with|by|from|is|are)$/.test(w)).slice(0, 4).join('-')
export function uniqueLabel(prefix: string, text: string) {
  const base = `${prefix}:${slug(text) || 'item'}`, have = new Set(index.value?.labels.map((l) => l.key))
  if (!have.has(base)) return base
  for (let i = 2; ; i++) if (!have.has(`${base}-${i}`)) return `${base}-${i}`
}
export { safe }

const ready = () => {
  const d = active.value && docs.get(active.value)
  if (!d || !editor || !/\.tex$/.test(d.path)) { toast('Open a .tex file first, then click where you want it.', 'error'); return }
  if (d.readOnly) { toast('You can view this project but not change it.', 'error'); return }
  return d
}
const edit = (range: monaco.IRange, text: string, snippet = false) => {
  const d = docs.get(active.value ?? '')
  if (d && Date.now() > d.joined) part(d)
  if (snippet) { editor!.setSelection(range); (editor!.getContribution('snippetController2') as any).insert(text) }
  else editor!.executeEdits('ribbon', [{ range, text, forceMoveMarkers: true }])
  part(d)
  editor!.focus()
}
/** Is the cursor somewhere that ends up on the page, rather than among the settings at the top? */
function bodyLine(m: monaco.editor.ITextModel, line: number) {
  let from = 0, to = m.getLineCount() + 1
  for (let i = 1; i <= m.getLineCount(); i++) { const l = m.getLineContent(i); if (/^[^%]*\\begin\{document\}/.test(l)) from = i; else if (/^[^%]*\\end\{document\}/.test(l)) { to = i; break } }
  if (line <= from || line >= to) { // The cursor is above or below the text, so add to the end, but before the list of sources.
    for (let i = from + 1; i < to; i++) if (/^\s*\\(printbibliography|bibliography(style)?\s*\{|begin\{thebibliography\})/.test(m.getLineContent(i))) { to = i; break }
    return from + 1 > to - 1 ? from : to - 1
  }
  return Math.min(line, to - 1)
}

/** In a poster, figures and tables only show once it's been told to keep them in place. */
function poster(text: string) {
  const r = root.value, now = r && docs.get(r)
  if (!r || !/\\begin\{(figure|table)\}/.test(text)) return
  const ready = (d: OpenDoc) => {
    const pre = d.text.toString().split('\\begin{document}')[0]
    if (/^[^%\n]*\\documentclass(\[[^\]]*\])?\s*\{tikzposter\}/m.test(pre) && !/\\renewenvironment\{figure\}/.test(pre)) setUp(d, 'photon-poster', POSTER)
  }
  if (now) ready(now); else void openDoc(r).then(ready, () => {})
}
/** Add a stand-alone piece after the paragraph the cursor is in, never through the middle of one. */
export function insertBlock(text: string, caret?: string): boolean {
  const d = ready()
  if (!d) return false
  poster(text)
  const m = d.model, cur = editor!.getPosition()!.lineNumber
  const cls = /^[^%\n]*\\documentclass(?:\[[^\]]*\])?\s*\{([^}]*)\}/m.exec(docs.get(root.value ?? '')?.text.toString() ?? m.getValue())?.[1].trim() ?? '', { line, col, frame, near } = slot(m, bodyLine(m, cur), text, cls)
  if (frame) text = `\\begin{frame}\n${text}\n\\end{frame}`
  if (near !== undefined) toast(`Added to the block ${near ? `“${near}”` : 'nearest to the cursor'}, because a poster only shows what’s in one.`)
  const empty = !m.getLineContent(line).trim(), prev = line > 1 && m.getLineContent(line - 1).trim(), next = line < m.getLineCount() && m.getLineContent(line + 1).trim()
  const body = col ? `\n\n${text}\n` : empty ? `${prev ? '\n' : ''}${text}${next ? '\n' : ''}` : `\n\n${text}${next ? '\n' : ''}`
  edit(new monaco.Range(line, col ?? (empty ? 1 : m.getLineMaxColumn(line)), line, col ?? m.getLineMaxColumn(line)), body)
  if (caret) { const hit = m.findNextMatch(caret, { lineNumber: line, column: 1 }, false, true, null, false); if (hit) editor!.setPosition(hit.range.getEndPosition()) }
  // Leave the cursor on the last line of the new piece, so it's on screen and ready to edit.
  else { const end = line + body.replace(/\n+$/, '').split('\n').length - 1; editor!.setPosition({ lineNumber: end, column: m.getLineMaxColumn(end) }) }
  editor!.revealPositionInCenterIfOutsideViewport(editor!.getPosition()!)
  return true
}
export function insertInline(text: string): boolean {
  const d = ready()
  if (!d) return false
  let s = editor!.getSelection()!
  if (bodyLine(d.model, s.startLineNumber) !== s.startLineNumber) return insertBlock(text.replace(/^[~\s]+/, '').trim())
  const p = where(d.model, s.getEndPosition(), true), maths = /^\$(.+)\$$/.exec(text)?.[1] ?? ''
  if (p.in === 'note') { toast('That line is a note that starts with %, so it doesn’t show on the page. Click in your text first.', 'error'); return false }
  if (p.in === 'edge' || (p.in === 'display' && /\\(eq|[cC])?ref\{/.test(text))) return insertBlock(text.replace(/^[~\s]+/, '').trim())
  // Maths inside maths needs no $ of its own, and words go after it rather than through it.
  if (p.in !== 'text' && text === '\\textdegree{}') { // a second power needs something of its own to stand on
    const l = d.model.getLineContent(p.pos.lineNumber), up = l.slice(0, p.pos.column - 1), then = /^[\^']/.test(l.slice(p.pos.column - 1)) ? '{}' : ''
    edit(monaco.Range.fromPositions(p.pos), /[_^]\{?$/.test(up) ? '\\circ ' : /\^\s*(?:\{(?:[^{}]|\{[^{}]*\})*\}|\\[A-Za-z]+|[^\\{\s])(?:\s*_\s*(?:\{(?:[^{}]|\{[^{}]*\})*\}|\\[A-Za-z]+|[^\\{\s]))?\s*$/.test(up) ? `{}^{\\circ}${then}` : `^{\\circ}${then}`); return true
  }
  if (p.in !== 'text' && maths) { edit(monaco.Range.fromPositions(p.pos), (/[A-Za-z]$/.test(d.model.getLineContent(p.pos.lineNumber).slice(0, p.pos.column - 1)) ? ' ' : '') + maths + (/[A-Za-z]$/.test(maths) ? ' ' : '')); return true }
  const w = s.isEmpty() && /^~?\\[A-Za-z]*cite/.test(text) ? d.model.getWordAtPosition(p.pos) : undefined // a citation goes after the word, not through it
  const to = p.in === 'maths' && /\\[A-Za-z]*(ref|cite)[A-Za-z]*\{/.test(text) ? p.end : w && w.startColumn < p.pos.column ? p.pos.with(undefined, w.endColumn) : p.pos
  if (!to.equals(s.getEndPosition())) s = monaco.Selection.fromPositions(to)
  const now = d.model.getLineContent(s.endLineNumber), before = now.slice(0, s.endColumn - 1)
  // Straight after a figure or an equation, start a new paragraph instead of sticking to its last line.
  if (/^\s*\\end\{(figure|table|longtable|equation|align|gather|itemize|enumerate|quote)\*?\}\s*$/.test(d.model.getLineContent(s.endLineNumber))) { const at = d.model.getLineMaxColumn(s.endLineNumber); edit(new monaco.Range(s.endLineNumber, at, s.endLineNumber, at), '\n\n' + text.replace(/^[~\s]+/, '')); return true }
  // ~ is a space of its own, so it takes the place of one that’s there. And nothing is left touching the next word.
  if (/^[\p{L}\p{N}]/u.test(now.slice(s.endColumn - 1)) && !/\s$/.test(text)) text += ' '
  if (!before.trim()) text = text.replace(/^~/, '')
  if (text[0] === '~' && / $/.test(before)) { edit(new monaco.Range(s.endLineNumber, before.trimEnd().length + 1, s.endLineNumber, s.endColumn), text); return true }
  edit(monaco.Range.fromPositions(s.getEndPosition()), ((/[A-Za-z0-9.,;:)}]$/.test(before) && /^[A-Z(\\$]/.test(text) || /[$%'#\]]$/.test(before) && /^[A-Z]/.test(text)) && !/^\\(footnote|autocite|cite(?!t)|parencite)/.test(text) ? ' ' : '') + text)
  return true
}
let held: { model: monaco.editor.ITextModel; id: string; from: number; to: number } | undefined
/** Keep hold of the lines a form is changing. A new package line, or a friend’s typing, may move them while it’s open. */
export function hold(edit?: { from: number; to: number }) {
  if (held && !held.model.isDisposed()) held.model.deltaDecorations([held.id], [])
  const m = edit && docs.get(active.value ?? '')?.model
  held = m && { model: m, from: edit.from, to: edit.to, id: m.deltaDecorations([], [{ range: new monaco.Range(edit.from, 1, edit.to, m.getLineMaxColumn(Math.min(edit.to, m.getLineCount()))), options: {} }])[0] }
}
export function replaceLines(from: number, to: number, text: string): boolean {
  const d = ready()
  if (!d) return false
  const now = held?.model === d.model && held.from === from && held.to === to ? d.model.getDecorationRange(held.id) : null
  edit(now ? new monaco.Range(now.startLineNumber, 1, now.endLineNumber, d.model.getLineMaxColumn(now.endLineNumber)) : new monaco.Range(from, 1, to, d.model.getLineMaxColumn(to)), text)
  return true
}
/** Is the cursor in the writing, and not in the settings at the top? */
function inText(m: monaco.editor.ITextModel) {
  const line = editor!.getPosition()!.lineNumber
  if (bodyLine(m, line) === line) return true
  toast('Click where you want it in your text first.', 'error')
}
/** Where a piece with places to fill in would go, or nothing if it can't go here. */
function gap(d: OpenDoc): monaco.IRange | undefined {
  if (!inText(d.model)) return
  const s = editor!.getSelection()!
  if (!s.isEmpty()) return s
  const p = where(d.model, s.getStartPosition(), true), w = d.model.getWordAtPosition(p.pos)
  if (p.in === 'note' || p.in === 'edge' || p.in === 'display') return void toast('Click where you want it in your text first.', 'error')
  return monaco.Range.fromPositions(p.in === 'maths' ? p.end : w && w.startColumn < p.pos.column ? p.pos.with(undefined, w.endColumn) : p.pos)
}
/** Put a piece in at the cursor, with places to fill in. */
export function insertSnippet(snippet: string) {
  const d = ready(), at = d && gap(d)
  if (at) edit(at, snippet, true)
}
/** A footnote after the word at the cursor, or after the words that are selected. */
export function footnote() {
  const d = ready(), at = editor?.getSelection()?.getEndPosition()
  if (!d || !at) return
  const near = surrounding(d.model, at.lineNumber)?.kind
  if (near === 'figure' || near === 'table') return void toast(`LaTeX can’t put a footnote in a ${near}. Say it in the caption, or in your text.`, 'error')
  const so = d.model.getValueInRange(new monaco.Range(1, 1, at.lineNumber, at.column))
  if (so.lastIndexOf('\\begin{tabular') > so.lastIndexOf('\\end{tabular')) return void toast('LaTeX can’t put a footnote in a table. Say it in your text.', 'error')
  const l = d.model.getLineContent(at.lineNumber), h = HEAD.exec(l), from = h ? l.indexOf('{') + 1 : 0
  if (h && !h[3] && h[2] !== 'paragraph' && at.column > from && at.column <= from + h[4].length + 1) {
    const p = where(d.model, at), i = (p.in === 'maths' ? p.end : p.pos).column - 1 - from, w = /^\p{L}+/u.exec(h[4].slice(i)), to = i + (w && /\p{L}$/u.test(h[4].slice(0, i)) ? w[0].length : 0), lit = (s: string) => s.replace(/[\\$}]/g, '\\$&')
    return edit(new monaco.Range(at.lineNumber, 1, at.lineNumber, from + h[4].length + 1), `${lit(`${h[1]}\\${h[2]}${short(`${h[4]}\\footnote{}`)}{${h[4].slice(0, to)}\\footnote{`)}$1${lit(`}${h[4].slice(to)}`)}$0`, true)
  }
  editor!.setPosition(at)
  insertSnippet('\\footnote{$1}$0')
}
/** Make the selected words, or the one at the cursor, into a link. */
export async function link(address: string) {
  const d = ready(), v = address.trim().replace(/^(?:https?:\/\/)+(?=https?:\/\/)/i, ''), url = /^https?:\/\//i.test(v) ? v : `https://${v}`
  if (!d) return false
  if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url)) throw new Error('Enter a full web address, such as https://www.bbc.co.uk')
  if (!gap(d)) return false
  const s = editor!.getSelection()!
  if (!s.isEmpty() && (wrapped(d.model.getValueInRange(s), 'x') !== `\\x{${d.model.getValueInRange(s).trim()}}${/\s*$/.exec(d.model.getValueInRange(s))![0]}` || split(d.model, s))) throw new Error('A link can only go on words in one paragraph. Select those and try again.')
  await ensurePackage('hyperref', '\\usepackage[hidelinks]{hyperref}')
  dialog.value = undefined
  const at = gap(d)!, l = d.model.getLineContent(at.startLineNumber), alone = s.isEmpty() // a new link is words of its own, so it doesn't touch the ones beside it
  insertSnippet(`${alone && /[^\s([{~–—-]$/.test(l.slice(0, at.startColumn - 1)) ? ' ' : ''}\\\\href{${url.replace(/([%#])/g, '\\\\$1').replace(/[$}]/g, '\\$&')}}{\${1:\${TM_SELECTED_TEXT:link text}}}${alone && /^[\p{L}\p{N}]/u.test(l.slice(at.endColumn - 1)) ? ' ' : ''}$0`)
  return true
}
function where(m: monaco.editor.ITextModel, at: monaco.Position, insert = false) {
  const t = m.getValue(), o = m.getOffsetAt(at), free = insert ? beside(t, o) : o, p: Spot = free === undefined ? { at: o, in: 'edge', out: o } : spot(t, free)
  return { in: p.in, pos: m.getPositionAt(p.at), end: m.getPositionAt(p.out) }
}
/** Does a selection start or stop inside a command, or between one and its brackets? */
function split(m: monaco.editor.ITextModel, s: monaco.Range) {
  const t = m.getValue(), a = m.getOffsetAt(s.getStartPosition()), b = m.getOffsetAt(s.getEndPosition())
  return spot(t, a).at !== a || spot(t, b).at !== b || (/\\[A-Za-z@]+\*?$/.test(t.slice(a, b)) && /[{[]/.test(t[b] ?? ''))
}
const MATHS: Record<string, string> = { textbf: 'mathbf', textit: 'mathit' }
/** Wrap the selection, or unwrap it when it's already wrapped. With nothing selected, takes the word at the cursor. */
export function wrap(cmd: string) {
  const d = ready()
  if (!d) return
  let s: monaco.Range = editor!.getSelection()!
  const begin = d.model.findNextMatch('^[^%\\n]*\\\\begin\\{document\\}', { lineNumber: 1, column: 1 }, true, true, null, false)?.range, end = d.model.findPreviousMatch('^[^%\\n]*\\\\end\\{document\\}', { lineNumber: d.model.getLineCount(), column: 1e6 }, true, true, null, false)?.range
  if (begin && end) s = s.intersectRanges(new monaco.Range(begin.endLineNumber + 1, 1, end.startLineNumber, 1)) ?? s // selecting everything takes in the settings at the top too
  const p = where(d.model, s.getStartPosition())
  if (s.isEmpty() && p.in !== 'note' && (p.in === 'edge' || !p.pos.equals(s.getStartPosition()))) return void toast('Click in a word, or select some, then try again.', 'error')
  if (p.in === 'maths' || p.in === 'display') cmd = MATHS[cmd] ?? cmd
  if (s.isEmpty()) { const w = d.model.getWordAtPosition(s.getStartPosition()); if (w && !w.word.startsWith('\\')) s = new monaco.Range(s.startLineNumber, w.startColumn, s.startLineNumber, w.endColumn) }
  const text = d.model.getValueInRange(s), open = `\\${cmd}{`
  const l = d.model.getLineContent(s.startLineNumber), out = s.startLineNumber === s.endLineNumber && l.slice(0, s.startColumn - 1).endsWith(open) && l[s.endColumn - 1] === '}'
  if (out) { const r = new monaco.Range(s.startLineNumber, s.startColumn - open.length, s.endLineNumber, s.endColumn + 1); edit(r, text); editor!.setSelection(new monaco.Range(r.startLineNumber, r.startColumn, r.startLineNumber, r.startColumn + text.length)) }
  else if (!text) {
    const o = beside(d.model.getValue(), d.model.getOffsetAt(s.getStartPosition()))
    if (o === undefined) return void toast('Click in a word, or select some, then try again.', 'error')
    if (inText(d.model)) edit(monaco.Range.fromPositions(d.model.getPositionAt(o)), `\\${cmd}{$1}$0`, true)
  }
  else {
    const at = s.getStartPosition(), z = where(d.model, s.getEndPosition()), over = (p.in === 'text') !== (z.in === 'text') || (p.in !== 'text' && p.in !== 'note' && p.in !== 'edge' && p.end.isBefore(s.getEndPosition())), now = over || split(d.model, s) ? undefined : wrapped(text, cmd), one = now === `${open}${text}}`
    if (now === undefined) return void toast('The selection stops part way through a command or some maths. Select whole words and try again.', 'error')
    if (now === text) return void toast('There are no words there to change. Select some in your text first.', 'error')
    edit(s, now)
    const o = d.model.getOffsetAt(at) + (one ? open.length : 0)
    editor!.setSelection(monaco.Range.fromPositions(d.model.getPositionAt(o), d.model.getPositionAt(o + (one ? text : now).length)))
  }
}
export function styleOf(m: monaco.editor.ITextModel, line: number) { return line <= m.getLineCount() ? HEAD.exec(m.getLineContent(line))?.[2] ?? '' : '' }
export function heading(level: string) {
  const d = ready()
  if (!d) return
  const line = editor!.getPosition()!.lineNumber, l = d.model.getLineContent(line), h = HEAD.exec(l), r = new monaco.Range(line, 1, line, l.length + 1)
  // As ordinary text it’s a paragraph of its own. Its label stays, or a mention of it would turn into ??
  const near = (n: number) => n > 0 && n <= d.model.getLineCount() && d.model.getLineContent(n).trim() ? '\n' : ''
  if (h) {
    const above = near(line - 1)
    edit(r, level ? `${h[1]}\\${level}${h[3]}{${h[4]}}${h[5]}` : above + h[4] + h[5].trimEnd() + near(line + 1))
    if (!level) editor!.setPosition({ lineNumber: line + above.length, column: h[4].length + 1 })
    return
  }
  if (!level) return
  if (bodyLine(d.model, line) !== line || ASIDE.test(l) || (l.trim() && blockAt(d.model, line)?.from !== blockAt(d.model, line)?.to)) return insertBlock(`\\${level}{New heading}`, 'New heading')
  if (/\\verb(?![A-Za-z])/.test(l)) return void toast('LaTeX can’t put \\verb in a heading. Use \\texttt{…} for the code instead, then try again.', 'error')
  const [, words, note] = /^((?:\\.|[^\\%])*)(%.*)?$/.exec(l.trim()) ?? ['', l.trim()], name = /^(.*?)\s*(\\label\{[^}]*\})?$/.exec(words.trim())!
  if (l.trim()) edit(r, `\\${level}${short(name[1])}{${name[1]}}${name[2] ?? ''}${note ? ` ${note}` : ''}`) // a note inside the brackets would hide the closing one
  else edit(r, `\\${level}{$1}\n$0`, true)
}
export function list(env: 'itemize' | 'enumerate') {
  const d = ready()
  if (!d) return
  const s = editor!.getSelection()!, m = d.model, from = s.startLineNumber
  const to = s.endColumn === 1 && s.endLineNumber > from ? s.endLineNumber - 1 : s.endLineNumber // a selection that stops at the start of a line doesn’t take it in
  const inside = bodyLine(m, from) === from && bodyLine(m, to) === to, x = inside ? listed(m.getLinesContent(), from, to, env) : undefined
  // With nothing selected, the button changes the list the cursor is in, or starts a new one.
  if (s.isEmpty() && (!x || x.from === x.to)) return insertBlock(`\\begin{${env}}\n  \\item First point\n  \\item Second point\n\\end{${env}}`, 'First point')
  if (!x) return void toast('Only lines of text can become a list. Select just those, then try again.', 'error')
  edit(new monaco.Range(x.from, 1, x.to, m.getLineMaxColumn(x.to)), x.text)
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
const mine = new Set<string>()
/** Put a line among the packages at the top, unless it's there already. */
function setUp(d: OpenDoc, name: string, line: string): boolean {
  const src = d.text.toString(), begin = src.search(/^[^%\n]*\\begin\{document\}/m)
  if (begin < 0 || new RegExp(`^[^%\\n]*\\\\usepackage(\\[[^\\]]*\\])?\\{[^}]*\\b${name}\\b`, 'm').test(src.slice(0, begin))) return false
  // hyperref and cleveref want to come last, so slot in before them.
  const pre = src.slice(0, begin), pk = [...pre.matchAll(/^[^%\n]*\\usepackage[^\n]*\n/gm)], late = pk.find((m) => /\{[^}]*(hyperref|cleveref)/.test(m[0]))
  const last = pk.at(-1), cls = /\\documentclass[^\n]*\n/.exec(pre)
  const at = late && name !== 'cleveref' ? late.index : last ? last.index + last[0].length : cls ? cls.index + cls[0].length : begin
  join(d)
  d.model.applyEdits([{ range: monaco.Range.fromPositions(d.model.getPositionAt(at)), text: line + '\n' }])
  return true
}
export async function ensurePackage(name: string, line = `\\usepackage{${name}}`, quiet = false): Promise<boolean> {
  const r = root.value, key = `${project.value?.id} ${r} ${name}`
  // One that was added here may have been undone since, so for those go by the document itself.
  if (!r || (!mine.has(key) && (index.value?.packages.includes(name) || index.value?.loaded.includes(name)))) return false
  if (!setUp(await openDoc(r), name, line)) return false
  mine.add(key)
  if (index.value && !index.value.packages.includes(name)) index.value = { ...index.value, packages: [...index.value.packages, name] }
  if (!quiet) toast(`Added the ${name} package, which this needs.`)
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
  join(d)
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
/** Cite sources at the cursor. Named in the sentence they follow a space, and otherwise they stay on the same line as the word before. */
export function cite(keys: string[], inText: boolean) { const c = citeCommand(inText); insertInline(`${inText && c !== 'cite' ? '' : '~'}\\${c}{${keys.join(',')}}`) }
/** Add a source to the .bib file, setting up a bibliography first if the document has none. */
export async function addSource(entry: string) {
  const r = root.value!, dir = r.includes('/') ? r.slice(0, r.lastIndexOf('/') + 1) : ''
  let bib = index.value?.bibFiles[0]
  if (!bib) {
    bib = `${dir}references.bib`
    if (project.value!.tree.some((f) => f.path === bib)) await append(bib, entry)
    else await api('PUT', P('/upload') + q({ path: bib }), new Blob([entry.trim() + '\n']))
    await ensurePackage('biblatex', '\\usepackage[backend=biber, style=numeric, sorting=none]{biblatex}\n\\addbibresource{references.bib}')
    const d = await openDoc(r), set = d.text.toString(), load = /^[^%\n]*\\usepackage(?:\[[^\]]*\])?\{[^}]*\bbiblatex\b[^}]*\}[^\n]*\n/m.exec(set)
    if (load && !/^[^%\n]*\\addbibresource/m.test(set)) join(d), d.model.applyEdits([{ range: monaco.Range.fromPositions(d.model.getPositionAt(load.index + load[0].length)), text: '\\addbibresource{references.bib}\n' }]) // biblatex was there, but no file for it
    const src = d.text.toString(), end = src.lastIndexOf('\\end{document}')
    if (end > 0 && !/^[^%\n]*\\printbibliography/m.test(src)) join(d), d.model.applyEdits([{ range: monaco.Range.fromPositions(d.model.getPositionAt(end)), text: '\\printbibliography\n\n' }])
    toast('Set up a bibliography at the end of your document.')
    return
  }
  await append(bib, entry)
}
async function append(bib: string, entry: string) {
  const d = await openDoc(bib), n = d.model.getLineCount()
  if (d.readOnly) throw new Error('You can view this project but not change it.')
  d.model.applyEdits([{ range: new monaco.Range(n, d.model.getLineMaxColumn(n), n, d.model.getLineMaxColumn(n)), text: `${d.text.length ? '\n\n' : ''}${entry.trim()}\n` }])
}

// ---------- tables ----------
export type { Figure, Table }
export { parseFigure, parseTable }
export const tableTex = (t: Table) => writeTable(t, t.label ?? (t.bare && !t.caption.trim() ? undefined : uniqueLabel('tab', t.caption || 'table')))
export function figureTex(f: Figure) {
  const dir = root.value?.includes('/') ? root.value.slice(0, root.value.lastIndexOf('/') + 1) : '', p = f.file.startsWith(dir) ? f.file.slice(dir.length) : f.file
  return writeFigure(f, p, index.value?.twoColumn && !f.wide ? '\\columnwidth' : '\\textwidth', f.label ?? (f.bare && !f.caption.trim() ? undefined : uniqueLabel('fig', f.caption || p.replace(/\.\w+$/, '').split('/').pop()!)))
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
/** The live data behind what the cursor is on: a table or graph made from it, a number on this line, or the file of readings itself. */
export function liveAt(m: monaco.editor.ITextModel, line: number, file: string, from = line, to = line): string | undefined {
  const all = index.value?.live ?? []
  if (/^% Photon (live )?data/.test(m.getLineContent(1))) return file
  if (!all.length) return
  const text = m.getValueInRange(new monaco.Range(from, 1, to, m.getLineMaxColumn(to)))
  return all.filter((d) => new RegExp(`\\\\${d.prefix}[A-Za-z]`).test(text)).sort((a, b) => b.prefix.length - a.prefix.length)[0]?.file
}
export { go, jump }
