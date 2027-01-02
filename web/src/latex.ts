import { effect } from '@preact/signals'
import { api, q } from './api'
import { docs, go } from './docs'
import { imageUrl } from './live'
import { monaco } from './monaco'
import { helpFor } from './problem'
import { renderBlock, esc, math } from './render'
import { active, build, IMAGE, index, P, project, root } from './state'
import type { PkgCommand } from '../../server/intel'

/** The live data a command belongs to. \pendulumTwoTable is pendulumTwo’s, not pendulum’s. */
const liveOf = (ix: NonNullable<typeof index.value>, k: string) => ix.live.filter((d) => k.startsWith('\\' + d.prefix)).sort((a, b) => b.prefix.length - a.prefix.length)[0]

const K = monaco.languages.CompletionItemKind
const SNIP = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet

/** Everyday commands with a word on what each one does. Everything else comes from the loaded packages. */
const CORE: [string, string, string][] = ([
  ['section', '{$1}', 'Main heading'], ['subsection', '{$1}', 'Second-level heading'], ['subsubsection', '{$1}', 'Third-level heading'], ['paragraph', '{$1}', 'Run-in heading'], ['chapter', '{$1}', 'Chapter (books and reports)'],
  ['textbf', '{$1}', 'Bold'], ['textit', '{$1}', 'Italic'], ['emph', '{$1}', 'Emphasis'], ['underline', '{$1}', 'Underline'], ['texttt', '{$1}', 'Typewriter text'], ['textsc', '{$1}', 'Small capitals'],
  ['label', '{$1}', 'Name this so you can refer to it'], ['ref', '{$1}', 'Refer to a labelled thing'], ['eqref', '{$1}', 'Refer to an equation, with brackets'], ['cref', '{$1}', 'Refer to something, with its type (cleveref)'], ['pageref', '{$1}', 'Page number of a labelled thing'],
  ['cite', '{$1}', 'Cite a source'], ['parencite', '{$1}', 'Cite in brackets (biblatex)'], ['textcite', '{$1}', 'Cite as part of the sentence (biblatex)'], ['autocite', '{$1}', 'Cite in the document’s default style (biblatex)'], ['citep', '{$1}', 'Cite in brackets (natbib)'], ['citet', '{$1}', 'Cite as part of the sentence (natbib)'],
  ['includegraphics', '[width=${1:0.8}\\textwidth]{$2}', 'Insert an image'], ['caption', '{$1}', 'Caption for a figure or table'], ['centering', '', 'Centre what follows'], ['footnote', '{$1}', 'Footnote'], ['item', ' ', 'List item'], ['href', '{$1}{$2}', 'Link with text'], ['url', '{$1}', 'Web address'],
  ['begin', '{$1}', 'Start an environment'], ['input', '{$1}', 'Insert another file here'], ['include', '{$1}', 'Insert another file on a new page'], ['usepackage', '{$1}', 'Load a package'], ['newpage', '', 'Start a new page'], ['tableofcontents', '', 'Table of contents'], ['maketitle', '', 'Print the title block'], ['noindent', '', 'No indent for this paragraph'],
  ['frac', '{$1}{$2}', 'Fraction'], ['sqrt', '{$1}', 'Square root'], ['sum', '_{${1:i=1}}^{${2:n}}', 'Sum'], ['int', '_{${1:a}}^{${2:b}}', 'Integral'], ['prod', '_{${1:i=1}}^{${2:n}}', 'Product'], ['lim', '_{${1:x \\to 0}}', 'Limit'], ['text', '{$1}', 'Words inside maths'], ['mathrm', '{$1}', 'Upright letters in maths'], ['mathbf', '{$1}', 'Bold in maths'], ['vec', '{$1}', 'Vector arrow'], ['hat', '{$1}', 'Hat'], ['bar', '{$1}', 'Bar'], ['dot', '{$1}', 'Dot (time derivative)'], ['left', '($1\\right)', 'Brackets that grow'], ['partial', '', 'Partial derivative ∂'], ['infty', '', 'Infinity ∞'], ['times', '', 'Multiply ×'], ['cdot', '', 'Dot ·'], ['pm', '', 'Plus or minus ±'], ['approx', '', 'Approximately ≈'], ['leq', '', 'Less than or equal ≤'], ['geq', '', 'Greater than or equal ≥'], ['neq', '', 'Not equal ≠'], ['rightarrow', '', 'Arrow →'], ['Delta', '', 'Δ'], ['Omega', '', 'Ω'],
  ['SI', '{$1}{$2}', 'Number with a unit (siunitx)'], ['si', '{$1}', 'Unit (siunitx)'], ['num', '{$1}', 'Number (siunitx)'], ['toprule', '', 'Top line of a table (booktabs)'], ['midrule', '', 'Middle line of a table (booktabs)'], ['bottomrule', '', 'Bottom line of a table (booktabs)'], ['multicolumn', '{${1:2}}{${2:c}}{$3}', 'Cell across several columns'],
] as [string, string, string][])
const ENVS: [string, string, string][] = [
  ['equation', '\n\t$1\n', 'Numbered equation'], ['equation*', '\n\t$1\n', 'Equation without a number'], ['align', '\n\t$1 &= $2 \\\\\\\\\n\t&= $3\n', 'Several equations lined up'], ['align*', '\n\t$1 &= $2\n', 'Lined up, without numbers'], ['itemize', '\n\t\\item $1\n', 'Bullet list'], ['enumerate', '\n\t\\item $1\n', 'Numbered list'],
  ['figure', '[htbp]\n\t\\centering\n\t\\includegraphics[width=0.8\\textwidth]{$1}\n\t\\caption{$2}\n\t\\label{fig:$3}\n', 'Figure with a caption'], ['table', '[htbp]\n\t\\centering\n\t\\caption{$1}\n\t\\label{tab:$2}\n\t\\begin{tabular}{${3:lcc}}\n\t\t\\toprule\n\t\t$4 \\\\\\\\\n\t\t\\midrule\n\t\t$5 \\\\\\\\\n\t\t\\bottomrule\n\t\\end{tabular}\n', 'Table with a caption'],
  ['tabular', '{${1:lcc}}\n\t$2\n', 'Bare table'], ['center', '\n\t$1\n', 'Centred'], ['quote', '\n\t$1\n', 'Quotation'], ['abstract', '\n\t$1\n', 'Abstract'], ['cases', '\n\t$1 & $2 \\\\\\\\\n\t$3 & $4\n', 'Piecewise definition (in maths)'], ['pmatrix', '\n\t$1 & $2 \\\\\\\\\n\t$3 & $4\n', 'Matrix in round brackets (in maths)'], ['bmatrix', '\n\t$1 & $2 \\\\\\\\\n\t$3 & $4\n', 'Matrix in square brackets (in maths)'], ['verbatim', '\n$1\n', 'Exactly as typed'], ['tikzpicture', '\n\t$1\n', 'Drawing (tikz)'],
]
const AT: Record<string, string> = { a: 'alpha', b: 'beta', g: 'gamma', d: 'delta', e: 'epsilon', ve: 'varepsilon', z: 'zeta', h: 'eta', q: 'theta', i: 'iota', k: 'kappa', l: 'lambda', m: 'mu', n: 'nu', x: 'xi', p: 'pi', r: 'rho', s: 'sigma', t: 'tau', u: 'upsilon', f: 'phi', vf: 'varphi', c: 'chi', y: 'psi', w: 'omega', G: 'Gamma', D: 'Delta', Q: 'Theta', L: 'Lambda', X: 'Xi', P: 'Pi', S: 'Sigma', F: 'Phi', Y: 'Psi', W: 'Omega', '8': 'infty', '6': 'partial', '*': 'times', '.': 'cdot', '=': 'equiv', '<': 'leq', '>': 'geq' }
const PKGS: [string, string][] = [['amsmath', 'Better maths'], ['amssymb', 'More maths symbols'], ['graphicx', 'Images'], ['booktabs', 'Neat table lines'], ['hyperref', 'Clickable links'], ['cleveref', 'References that know their type'], ['siunitx', 'Numbers and units'], ['geometry', 'Page margins'], ['xcolor', 'Colours'], ['tikz', 'Drawings'], ['pgfplots', 'Plots'], ['circuitikz', 'Circuits'], ['biblatex', 'Bibliography'], ['natbib', 'Citations (older style)'], ['caption', 'Caption styling'], ['subcaption', 'Figures side by side'], ['float', 'Pin figures with [H]'], ['setspace', 'Line spacing'], ['microtype', 'Finer typesetting'], ['enumitem', 'List styling'], ['listings', 'Program code'], ['mathtools', 'Extras for amsmath'], ['multirow', 'Cells across rows'], ['fancyhdr', 'Headers and footers'], ['titlesec', 'Heading styles'], ['csquotes', 'Quotation marks'], ['babel', 'Languages'], ['fontenc', 'Font encoding'], ['inputenc', 'Input encoding'], ['parskip', 'Space between paragraphs'], ['pdfpages', 'Insert whole PDFs'], ['longtable', 'Tables over several pages'], ['mhchem', 'Chemistry'], ['physics', 'Physics shorthand'], ['tgpagella', 'Pagella font'], ['lmodern', 'Latin Modern font']]

let packaged: PkgCommand[] = [], packagedFor = ''
effect(() => {
  const b = build.value, r = root.value, p = project.value?.id
  if (!b || !r || !p || b.root !== r) return
  const k = `${p}:${r}:${index.peek()?.packages.join()}`
  if (k === packagedFor) return
  packagedFor = k
  void api<PkgCommand[]>('GET', P('/commands') + q({ root: r })).then((c) => { packaged = c }, () => { packagedFor = '' })
})

const lang = ['latex']
monaco.languages.registerCompletionItemProvider(lang, {
  triggerCharacters: ['\\', '{', ',', '@', '/', '['],
  provideCompletionItems(model, pos) {
    const line = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1), ix = index.value
    const range = (n: number) => new monaco.Range(pos.lineNumber, pos.column - n, pos.lineNumber, pos.column)
    const list = (suggestions: monaco.languages.CompletionItem[]) => ({ suggestions })
    let m: RegExpExecArray | null
    if ((m = /\\(?:eq|c|C|auto|page|name|v)?ref\*?\s*\{([^}]*,)?([^},]*)$/.exec(line))) {
      const r = range(m[2].length)
      return list((ix?.labels ?? []).map((l) => ({ label: { label: l.key, description: l.number ? `${kindOf(l.env)} ${l.number}` : kindOf(l.env) }, kind: K.Reference, insertText: l.key, range: r, filterText: `${l.key} ${l.context.slice(0, 80)}`, detail: l.context.replace(/\s+/g, ' ').slice(0, 120) })))
    }
    if ((m = /\\[A-Za-z]*cite[A-Za-z]*\*?(?:\s*\[[^\]]*\])*\s*\{([^}]*,)?([^},]*)$/.exec(line))) {
      const r = range(m[2].length)
      return list((ix?.cites ?? []).map((c) => ({ label: { label: c.key, description: `${c.author.split(/,| and /)[0]} ${c.year}` }, kind: K.Reference, insertText: c.key, range: r, filterText: `${c.key} ${c.author} ${c.title} ${c.year}`, detail: c.title, documentation: c.type === 'bibitem' ? c.title : `${c.author} (${c.year}). ${c.title}. ${c.journal}` })))
    }
    if ((m = /\\begin\s*\{([^}]*)$/.exec(line))) {
      const r = range(m[1].length), after = model.getLineContent(pos.lineNumber).slice(pos.column - 1), close = after.startsWith('}')
      const rr = new monaco.Range(r.startLineNumber, r.startColumn, r.endLineNumber, r.endColumn + (close ? 1 : 0))
      const seen = new Set(ENVS.map((e) => e[0]))
      return list([...ENVS.map(([n, body, d]) => ({ label: { label: n, description: d }, kind: K.Struct, insertText: `${n}}${body}\\end{${n}}`, insertTextRules: SNIP, range: rr, sortText: '0' + n })),
        ...packaged.filter((p) => p.env && !seen.has(p.name)).map((p) => ({ label: { label: p.name, description: p.pkg }, kind: K.Struct, insertText: `${p.name}}\n\t$0\n\\end{${p.name}}`, insertTextRules: SNIP, range: rr, sortText: '1' + p.name }))])
    }
    if ((m = /\\end\s*\{([^}]*)$/.exec(line))) {
      const r = range(m[1].length), open: string[] = []
      for (const x of model.getValueInRange(new monaco.Range(1, 1, pos.lineNumber, Math.max(1, pos.column - m[0].length))).matchAll(/\\(begin|end)\s*\{([^}]*)\}/g)) { if (x[1] === 'begin') open.push(x[2]); else { const i = open.lastIndexOf(x[2]); if (i >= 0) open.length = i } }
      return list(open.reverse().map((n, i) => ({ label: n, kind: K.Struct, insertText: n, range: r, sortText: String(i) })))
    }
    if ((m = /\\(includegraphics|input|include|addbibresource|bibliography|lstinputlisting|includepdf)\s*(?:\[[^\]]*\])?\s*\{([^}]*)$/.exec(line))) {
      const want = m[1].startsWith('include') && m[1] !== 'include' ? IMAGE : m[1].startsWith('in') ? /\.tex$/ : m[1] === 'lstinputlisting' ? /./ : /\.bib$/
      const dir = root.value?.includes('/') ? root.value.slice(0, root.value.lastIndexOf('/') + 1) : ''
      const r = range(m[2].length), cmd = m[1]
      return list((project.value?.tree ?? []).filter((f) => want.test(f.path) && f.path.startsWith(dir) && f.path !== root.value).map((f) => { const p = f.path.slice(dir.length); return { label: p, kind: K.File, insertText: cmd === 'input' || cmd === 'include' || cmd === 'bibliography' ? p.replace(/\.(tex|bib)$/, '') : p, range: r, filterText: p } }))
    }
    if ((m = /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*,)?\s*([^},]*)$/.exec(line))) { const r = range(m[2].length); return list(PKGS.map(([n, d]) => ({ label: { label: n, description: d }, kind: K.Module, insertText: n, range: r }))) }
    if ((m = /\\([A-Za-z]*)$/.exec(line))) {
      const r = range(m[0].length), seen = new Set(CORE.map((c) => c[0]))
      const out: monaco.languages.CompletionItem[] = CORE.map(([n, a, d]) => ({ label: { label: '\\' + n, description: d }, kind: K.Function, insertText: '\\' + n + a, insertTextRules: snip(a), range: r, filterText: '\\' + n, sortText: '0' + n, command: /\$1\}/.test(a) && /ref|cite|begin|input|include|usepackage/.test(n) ? { id: 'editor.action.triggerSuggest', title: '' } : undefined }))
      for (const [k, v] of Object.entries(ix?.macros ?? {})) if (!seen.has(k.slice(1))) { seen.add(k.slice(1)); const n = Math.max(0, ...[...v.matchAll(/(?<!\\)#(\d)/g)].map((x) => +x[1])); const d = liveOf(ix!, k); out.push({ label: { label: k, description: d ? `live, ${d.title}` : 'your macro' }, kind: K.Variable, insertText: k + args(n), insertTextRules: snip(args(n)), range: r, filterText: k, sortText: '0' + k, detail: d ? v.replace(/^\\ensuremath\{([\s\S]*)\}$/, '$1') : v }) }
      for (const c of packaged) if (!c.env && !seen.has(c.name)) { seen.add(c.name); out.push({ label: { label: '\\' + c.name, description: c.pkg }, kind: K.Function, insertText: '\\' + c.name + args(Math.max(0, c.args)), insertTextRules: c.args > 0 ? SNIP : undefined, range: r, filterText: '\\' + c.name, sortText: '2' + c.name }) }
      return list(out)
    }
    if ((m = /(?:^|[^A-Za-z0-9])(@[A-Za-z0-9*.=<>]{0,2})$/.exec(line))) { const r = range(m[1].length); return list(Object.entries(AT).map(([k, v]) => ({ label: { label: '@' + k, description: '\\' + v }, kind: K.Snippet, insertText: '\\' + v, range: r, filterText: '@' + k, sortText: k.length + k }))) }
    return list([])
  },
})
/** Without places to fill in it’s plain text, so that Enter after a finished command still starts a new line. */
const snip = (s: string) => (s.includes('$') ? SNIP : undefined)
const args = (n: number) => Array.from({ length: n }, (_, i) => `{$${i + 1}}`).join('')
export const kindOf = (env?: string) => (!env ? 'Section' : /figure/.test(env) ? 'Figure' : /table/.test(env) ? 'Table' : 'Equation')

monaco.languages.registerLinkedEditingRangeProvider(lang, { // renaming \begin{x} renames its \end{x}
  provideLinkedEditingRanges(model, pos) {
    const l = model.getLineContent(pos.lineNumber)
    const hit = [...l.matchAll(/\\(begin|end)\{([^}\s]*)\}/g)].find((m) => { const a = m.index + m[1].length + 3; return pos.column >= a && pos.column <= a + m[2].length })
    if (!hit) return
    const name = hit[2], fwd = hit[1] === 'begin', all = model.findMatches(`\\\\(begin|end)\\{${name.replace(/[*]/g, '\\*')}\\}`, false, true, true, null, true)
    const at = all.findIndex((x) => x.range.startLineNumber === pos.lineNumber && x.range.startColumn === hit.index + 1)
    for (let i = at, d = 0; i >= 0 && i < all.length; i += fwd ? 1 : -1) {
      d += (all[i].matches![1] === 'begin') === fwd ? 1 : -1
      if (d === 0) return { ranges: [all[at], all[i]].map(({ range: r, matches }) => new monaco.Range(r.startLineNumber, r.startColumn + matches![1].length + 2, r.startLineNumber, r.endColumn - 1)) }
    }
  },
})
monaco.languages.registerFoldingRangeProvider(lang, {
  provideFoldingRanges(model) {
    const out: monaco.languages.FoldingRange[] = [], envs: [string, number][] = [], secs: [number, number][] = [], n = model.getLineCount()
    const rank: Record<string, number> = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4 }
    const close = (lv: number, end: number) => { while (secs.length && secs.at(-1)![0] >= lv) { const [, s] = secs.pop()!; if (end > s) out.push({ start: s, end }) } }
    for (let i = 1; i <= n; i++) {
      const l = model.getLineContent(i).replace(/(^|[^\\])%.*$/, '$1')
      const s = /^\s*\\(part|chapter|section|subsection|subsubsection)\b/.exec(l)
      if (s) { close(rank[s[1]], i - 1); secs.push([rank[s[1]], i]) }
      for (const m of l.matchAll(/\\(begin|end)\s*\{([^}]*)\}/g)) {
        if (m[1] === 'begin') envs.push([m[2], i])
        else { const k = envs.findLastIndex((e) => e[0] === m[2]); if (k >= 0) { if (m[2] === 'document') close(0, i - 1); if (i > envs[k][1] + 1) out.push({ start: envs[k][1], end: i }); envs.length = k } }
      }
    }
    close(0, n)
    return out
  },
})
monaco.languages.registerDefinitionProvider(lang, {
  provideDefinition(model, pos) {
    const t = target(model, pos)
    const to = t?.kind === 'ref' ? index.value?.labels.find((l) => l.key === t.key) : t?.kind === 'cite' ? index.value?.cites.find((c) => c.key === t.key) : undefined
    const file = t?.kind === 'file' ? findFile(t.key) : undefined
    if (to) setTimeout(() => go(to.file, to.line)); else if (file) setTimeout(() => go(file))
    return to || file ? [{ uri: model.uri, range: monaco.Range.fromPositions(pos) }] : []
  },
})
const findFile = (n: string) => { const dir = root.value?.includes('/') ? root.value.slice(0, root.value.lastIndexOf('/') + 1) : ''; return project.value?.tree.find((f) => [dir + n, `${dir}${n}.tex`, `${dir}${n}.bib`].includes(f.path) && f.text)?.path }
monaco.languages.registerDocumentFormattingEditProvider(lang, {
  displayName: 'latexindent',
  async provideDocumentFormattingEdits(model) {
    const { text } = await api<{ text: string }>('POST', P('/format'), { text: model.getValue() })
    return text === model.getValue() ? [] : [{ range: model.getFullModelRange(), text }]
  },
})
monaco.languages.registerDocumentSymbolProvider(lang, {
  provideDocumentSymbols: () => (index.value?.outline ?? []).filter((o) => o.file === active.value).map((o) => { const range = new monaco.Range(o.line, 1, o.line, 200); return { name: `${o.number} ${o.title}`.trim() || '…', detail: '', kind: monaco.languages.SymbolKind.String, tags: [], range, selectionRange: range } }),
})

function target(model: monaco.editor.ITextModel, pos: monaco.IPosition): { kind: 'ref' | 'cite' | 'file' | 'image' | 'live'; key: string } | undefined {
  const l = model.getLineContent(pos.lineNumber)
  for (const m of l.matchAll(/\\[A-Za-z]+/g)) if (pos.column - 1 >= m.index && pos.column - 1 <= m.index + m[0].length && index.value?.live.some((d) => m[0].startsWith('\\' + d.prefix)) && (index.value.macros[m[0]] ?? index.value.blocks[m[0]]) !== undefined) return { kind: 'live', key: m[0] }
  for (const m of l.matchAll(/\\([A-Za-z]+)\*?((?:\s*\[[^\]]*\])*)\s*\{([^}]*)\}/g)) {
    const a = m.index, b = a + m[0].length
    if (pos.column - 1 < a || pos.column - 1 > b) continue
    const kind = /ref$/.test(m[1]) ? 'ref' : /cite/i.test(m[1]) ? 'cite' : m[1] === 'includegraphics' ? 'image' : /^(input|include|addbibresource|bibliography)$/.test(m[1]) ? 'file' : undefined
    if (!kind) continue
    const s = b - 1 - m[3].length
    let key = m[3].split(',')[0].trim(), at = s
    for (const k of m[3].split(',')) { if (pos.column - 1 >= at && pos.column - 1 <= at + k.length) key = k.trim(); at += k.length + 1 }
    return { kind, key }
  }
}
/** The maths under a position, however it was written. */
function mathAt(model: monaco.editor.ITextModel, pos: monaco.IPosition): { src: string; display: boolean } | undefined {
  const from = Math.max(1, pos.lineNumber - 40), text = model.getValueInRange(new monaco.Range(from, 1, Math.min(model.getLineCount(), pos.lineNumber + 40), 1e6))
  const at = model.getOffsetAt(pos) - model.getOffsetAt({ lineNumber: from, column: 1 })
  for (const m of text.matchAll(/\\begin\{((?:equation|align|gather|multline|eqnarray|alignat)\*?)\}[\s\S]*?\\end\{\1\}|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$\$[\s\S]*?\$\$|(?<!\\)\$(?:[^$\\\n]|\\[\s\S]|\n(?!\s*\n))+\$/g)) if (at >= m.index && at <= m.index + m[0].length) return { src: m[0], display: !/^(\$[^$]|\\\()/.test(m[0]) }
}

/** A small card with the real thing on it when resting on a reference, citation, image or some maths. */
export function hovers(ed: monaco.editor.IStandaloneCodeEditor): () => void {
  const card = document.createElement('div')
  card.className = 'peek'
  let timer = 0, last = ''
  const hide = () => { clearTimeout(timer); card.remove(); last = '' }
  const subs = [
    ed.onMouseMove((e) => {
      const pos = e.target.position
      if (!pos || e.target.type !== monaco.editor.MouseTargetType.CONTENT_TEXT) return hide()
      const model = ed.getModel()
      if (!model || model.getLanguageId() !== 'latex') return
      const t = target(model, pos), mt = t ? undefined : mathAt(model, pos), key = t ? t.kind + t.key : mt?.src ?? ''
      if (!key) return hide()
      if (key === last) return
      hide(); last = key
      timer = window.setTimeout(() => {
        const ix = index.value, ctx = { ix, image: imageUrl }
        let html = ''
        if (mt) html = renderBlock(mt.src, ctx)
        else if (t!.kind === 'ref') { const l = ix?.labels.find((x) => x.key === t!.key); html = l ? `<small>${kindOf(l.env)} ${esc(l.number ?? '')}${l.page ? `, page ${esc(l.page)}` : ''}</small>${kindOf(l.env) === 'Equation' ? math(l.context.replace(/\\(begin|end)\{(equation|gather|multline)\*?\}/g, '').replace(/\{align\*?\}/g, '{aligned}').replace(/\\label\{[^}]*\}/g, ''), true, ctx) : renderBlock(l.context, ctx)}` : `<small>There’s nothing labelled “${esc(t!.key)}”.</small>` }
        else if (t!.kind === 'cite') { const c = ix?.cites.find((x) => x.key === t!.key); html = c ? c.type === 'bibitem' ? esc(c.title) : `<b>${esc(c.title)}</b><br>${esc(c.author)} (${esc(c.year)})<br><i>${esc(c.journal)}</i>` : `<small>“${esc(t!.key)}” isn’t in the bibliography.</small>` }
        else if (t!.kind === 'live') html = `<small>From your live data, ${esc(liveOf(ix!, t!.key)!.title)}</small>${/tikzpicture/.test(ix!.blocks[t!.key] ?? '') ? '<br>A graph' : renderBlock(ix!.blocks[t!.key]?.startsWith('\\begin{aligned}') ? `\\[${t!.key}\\]` : t!.key, ctx)}`
        else if (t!.kind === 'image') { const u = imageUrl(t!.key); html = u && !/\.(pdf|eps)(&|$)/i.test(u) ? `<img src="${esc(u)}" alt="">` : `<small>${u ? esc(t!.key) : `Can’t find “${esc(t!.key)}”.`}</small>` }
        if (!html) return
        card.innerHTML = html
        document.body.append(card)
        const x = e.event.browserEvent.clientX, y = e.event.browserEvent.clientY, r = card.getBoundingClientRect()
        card.style.left = `${Math.max(8, Math.min(x - 20, innerWidth - r.width - 12))}px`
        card.style.top = `${y + 22 + r.height > innerHeight ? y - r.height - 16 : y + 20}px`
      }, 320)
    }),
    ed.onMouseLeave(hide), ed.onDidScrollChange(hide), ed.onDidChangeModelContent(hide), ed.onDidChangeModel(hide),
  ]
  return () => { hide(); subs.forEach((s) => s.dispose()) }
}

/** Problems from the build, underlined and written at the end of the line they're on. */
export function problems(ed: monaco.editor.IStandaloneCodeEditor): () => void {
  const lens = ed.createDecorationsCollection()
  const draw = () => {
    const d = active.value && docs.get(active.value), list = build.value?.diagnostics ?? []
    if (!d || ed.getModel() !== d.model) return
    const here = list.map((x) => ({ ...helpFor(x), severity: x.severity, follows: x.follows })).filter((x) => x.file === d.path && x.line <= d.model.getLineCount())
    monaco.editor.setModelMarkers(d.model, 'tex', here.map((x) => ({ startLineNumber: x.line, startColumn: d.model.getLineFirstNonWhitespaceColumn(x.line) || 1, endLineNumber: x.line, endColumn: d.model.getLineMaxColumn(x.line), message: `${x.title}\n${x.why}`, severity: x.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning })))
    const first = new Map<number, (typeof here)[0]>()
    for (const x of here) if (!x.follows && (!first.has(x.line) || x.severity === 'error')) first.set(x.line, x)
    lens.set([...first.values()].map((x) => ({ range: new monaco.Range(x.line, d.model.getLineMaxColumn(x.line), x.line, d.model.getLineMaxColumn(x.line)), options: { after: { content: '   ' + x.title.slice(0, 120), inlineClassName: `lens ${x.severity}` }, showIfCollapsed: true, isWholeLine: false } })))
  }
  const a = effect(() => { void build.value; void active.value; draw() }), b = ed.onDidChangeModel(() => setTimeout(draw))
  return () => { a(); b.dispose(); lens.clear() }
}
