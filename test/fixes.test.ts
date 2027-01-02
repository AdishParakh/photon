import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { findTool, toolEnv } from '../server/config.ts'
import { parseLog, type Diagnostic } from '../server/texlog.ts'
import { applyEdits, distance, explain, loads, made, nearest, packagesFor, packageSpot, type Ctx, type Fix } from '../shared/fixes.ts'

const r = String.raw, doc = (body: string, pre = '') => `\\documentclass{article}\n${pre}\\begin{document}\n${body}\n\\end{document}\n`, use = (...n: string[]) => n.map((x) => `\\usepackage{${x}}\n`).join('')
const ctx = (src: string, more: Partial<Ctx> = {}): Ctx => {
  const line = (i: number) => src.slice(0, i).split('\n').length, keys = (re: RegExp) => [...src.matchAll(re)].map((m) => ({ key: m[1], file: 'main.tex', line: line(m.index) }))
  return { root: 'main.tex', packages: [...src.matchAll(/^\\usepackage\s*(?:\[[^\]]*\])?\{([^}]*)\}/gm)].flatMap((m) => m[1].split(',')), labels: keys(/\\label\{([^}]*)\}/g), cites: keys(/\\bibitem\{([^}]*)\}/g), files: ['main.tex', 'dot.png'], macros: [...src.matchAll(/\\(?:newcommand|DeclareMathOperator)\*?\{?(\\\w+)/g)].map((m) => m[1]), texts: { 'main.tex': src }, ...more }
}
/** What the editor does when a button is pressed: the changes first, then the package. */
const press = (src: string, f: Fix) => { const now = f.edits ? applyEdits(src, f.edits) : src, at = f.package ? packageSpot(now, f.package) : undefined; return at === undefined ? now : now.slice(0, at) + f.line + '\n' + now.slice(at) }
const error = (message: string, line: number, more: Partial<Diagnostic> = {}): Diagnostic => ({ file: 'main.tex', line, severity: 'error', message, raw: message, ...more })
const own = (p: string) => { const m = /(?:^|[\\/])((?:parts[\\/])?[\w ]+\.(?:tex|bbl))"?$/.exec(p); return m?.[1].replace(/\\/g, '/') }
const parse = (log: string) => parseLog(log, own, 'main.tex')

// ----- reading the log -----
test('a log from Windows is read like any other', () => {
  for (const at of ['C:\\Users\\me\\main.tex', 'C:/Users/me/main.tex', './main.tex', 'C:\\Users\\Jo Smith (school)\\main.tex', '"C:/Users/Jo Smith/main.tex"', '\\\\server\\share\\main.tex']) for (const nl of ['\n', '\r\n']) {
    const [d, ...more] = parse(['This is pdfTeX, Version 3.141592653 (MiKTeX 24.1)', `(${at}`, `${at}:12: Undefined control sequence.`, 'l.12 Some \\texbf', '                {bold} text', 'No pages of output.', ')'].join(nl))
    assert.deepEqual([d.file, d.line, d.message, d.cmd, d.near, d.rest, more.length], ['main.tex', 12, 'Unknown command \\texbf', '\\texbf', 'Some \\texbf', '{bold} text', 0], at)
  }
  // Without file names in the errors, the brackets say which file it was.
  const log = ['(C:\\Users\\me\\main.tex', '(C:\\Program Files\\MiKTeX\\tex\\latex\\base\\article.cls)', '(C:\\Users\\me\\parts\\one.tex', '! Undefined control sequence.', 'l.3 \\foo', '        bar', ')', "LaTeX Warning: Reference `a' on page 1 undefined on input line 9.", ')'].join('\r\n')
  assert.deepEqual(parse(log).map((d) => [d.file, d.line, d.severity]), [['parts/one.tex', 3, 'error'], ['main.tex', 9, 'warning']])
  // A mistake inside one of LaTeX's own files still belongs to the document.
  const [d] = parse('C:\\Program Files\\MiKTeX\\tex\\latex\\x\\x.sty:88: Undefined control sequence.\r\nl.88 \\foo\r\n')
  assert.deepEqual([d.file, d.line, d.inside, d.near], ['main.tex', 1, 'x.sty', undefined])
})
test('lines that MiKTeX folds at 79 characters are joined up again', () => {
  const whole = ["C:\\Users\\someone\\Documents\\Photon Documents\\Chemistry\\main.tex:41: LaTeX Error: File `a-rather-long-name-for-a-picture.png' not found.", '', 'See the LaTeX manual or LaTeX Companion for explanation.', 'l.41 ...cs[width=5cm]{a-rather-long-name-for-a-picture.png}', ''], fold = whole.flatMap((l) => l.match(/.{1,79}/g) ?? [''])
  assert.ok(fold.length > whole.length)
  for (const l of [whole, fold]) { const [d] = parse(l.join('\r\n')); assert.deepEqual([d.file, d.line, d.message], ['main.tex', 41, "File `a-rather-long-name-for-a-picture.png' not found."]) }
  // A line that's 79 long by chance, in a log that isn't folded, stays as it is.
  const long = 'x'.repeat(79), log = [`${'y'.repeat(200)}`, long, './main.tex:2: Undefined control sequence.', 'l.2 \\foo', ''].join('\n')
  assert.equal(parse(log)[0].line, 2)
})
test('letters TeX writes as codes come back as letters', () => {
  const [d] = parse('./main.tex:3: Undefined control sequence.\nl.3 caf^^c3^^a9 \\foo\n')
  assert.equal(d.near, 'café \\foo')
})
test('messages other parts of Photon look for haven’t changed', () => {
  const log = ["./main.tex:2: LaTeX Error: File `tikz-cd.sty' not found.", '', './main.tex:5: Missing $ inserted.', '<inserted text> ', '                $', 'l.5 my_', '       file', "./main.tex:9: LaTeX Error: Environment align undefined.", '', "l.9 \\begin{align}", '', '! Biber: Cannot find x.bib', 'LaTeX Warning: Label `a\' multiply defined.', ''].join('\n')
  assert.deepEqual(parse(log).map((d) => d.message), ["File `tikz-cd.sty' not found.", 'Missing $: this needs to be in maths mode (or a $ was never closed)', 'Environment align undefined.', 'Biber: Cannot find x.bib', "Label `a' multiply defined."])
})

// ----- working out what to say -----
test('the fix is for the text as it is now, not as it was', () => {
  const src = doc('One.\n\nSome \\texbf{bold} text.'), d = error('Unknown command \\texbf', 5, { raw: 'Undefined control sequence.', cmd: '\\texbf', near: 'Some \\texbf', rest: '{bold} text.' })
  const h = explain(d, src, ctx(src))
  assert.equal(h.title, 'LaTeX doesn’t know the command \\texbf'); assert.equal(h.line, 5)
  assert.deepEqual(h.fixes.map((f) => [f.label, f.show]), [['Change \\texbf to \\textbf', [{ was: 'Some \\texbf{bold} text.', now: 'Some \\textbf{bold} text.' }]]])
  const moved = src.replace('One.', 'One.\nTwo.\n\nThree.'), m = explain(d, moved, ctx(moved))
  assert.equal(m.line, 8); assert.equal(applyEdits(moved, m.fixes[0].edits!), moved.replace('texbf', 'textbf'))
  const gone = src.replace('texbf', 'textbf'); assert.deepEqual(explain(d, gone, ctx(gone)).fixes, [])
})
test('a file with Windows line endings keeps them', () => {
  const src = doc('\\begin{itemize}\n\\item a\n\nText after.').replace(/\n/g, '\r\n'), ended = error('\\begin{itemize} on input line 3 ended by \\end{document}.', 7, { raw: 'LaTeX Error: \\begin{itemize} on input line 3 ended by \\end{document}.', near: '\\end{document}', rest: '' })
  assert.equal(applyEdits(src, explain(ended, src, ctx(src)).fixes[0].edits!), src.replace('\\item a\r\n', '\\item a\r\n\\end{itemize}\r\n'))
  const typo = doc('Some \\texbf{x}').replace(/\n/g, '\r\n'); assert.equal(applyEdits(typo, explain(error('Unknown command \\texbf', 3, { raw: 'Undefined control sequence.', cmd: '\\texbf', near: 'Some \\texbf', rest: '{x}' }), typo, ctx(typo)).fixes[0].edits!), typo.replace('texbf', 'textbf'))
})
test('it says nothing rather than guess', () => {
  const none: [string, Diagnostic][] = [
    [doc('\\zzyzx'), error('Unknown command \\zzyzx', 3, { raw: 'Undefined control sequence.', cmd: '\\zzyzx', near: '\\zzyzx', rest: '' })],
    [doc('See \\ref{fig:a}.'), { file: 'main.tex', line: 3, severity: 'warning', message: "Reference `fig:a' undefined" }],
    [doc('\\vspace{99999cm}'), error('Dimension too large.', 3, { near: '\\vspace{99999cm}', rest: '' })],
    [doc('Hi'), error('Something nobody has seen before', 3)], ['', error('Missing closing brace }', 9, { raw: 'Missing } inserted.' })],
    [doc('$x$'), error('This took too long to build, so it was stopped. There may be an endless loop.', 1)], [doc('x'), error('TeX capacity exceeded, sorry [input stack size=10000].', 3)],
    // Commented out and printed word for word, so there's nothing wrong with either.
    [doc('% \\texbf{x}\n\\begin{verbatim}\n\\texbf{x}\n\\end{verbatim}'), error('Unknown command \\texbf', 3, { raw: 'Undefined control sequence.', cmd: '\\texbf', near: '\\texbf', rest: '{x}' })]]
  for (const [src, d] of none) { const h = explain(d, src, ctx(src)); assert.deepEqual(h.fixes, [], d.message); assert.ok(h.title && h.why && !/!/.test(h.title + h.why), d.message) }
})
test('only the first real problem gets fixes', () => {
  const log = ['./main.tex:3: Undefined control sequence.', 'l.3 \\beign', '          {itemize}', '', './main.tex:4: LaTeX Error: Lonely \\item--perhaps a missing list environment.', '', 'l.4 \\item', '         a', '', './main.tex:5: LaTeX Error: \\begin{document} ended by \\end{itemize}.', '', 'l.5 \\end{itemize}', '', './main.tex:9: Undefined control sequence.', 'l.9 \\texbf', '          {x}', ''].join('\n')
  const ds = parse(log), src = doc('\\beign{itemize}\n\\item a\n\\end{itemize}\n\n\n\n\\texbf{x}')
  assert.deepEqual(ds.map((d) => !!d.follows), [false, true, true, false])
  assert.deepEqual(ds.map((d) => explain(d, src, ctx(src)).fixes.length), [1, 0, 0, 1])
})
test('names are matched the way people mistype them', () => {
  assert.equal(distance('beign', 'begin'), 1); assert.equal(distance('alpah', 'alpha'), 1); assert.equal(distance('a', 'abc'), 2)
  assert.deepEqual(nearest('itemzie', ['itemize', 'enumerate']), ['itemize']); assert.deepEqual(nearest('foo', ['bar', 'bazaar']), [])
  const src = doc('See \\ref{sec:into}.\n\\section{A}\\label{sec:intro}'), h = explain({ file: 'main.tex', line: 3, severity: 'warning', message: "Reference `sec:into' undefined" }, src, ctx(src))
  assert.equal(h.fixes[0].show![0].now, 'See \\ref{sec:intro}.')
})
test('a picture that isn’t there is matched to one that is', () => {
  const go = (name: string, files: string[], root = 'main.tex', file = root) => { const src = doc(`\\includegraphics{${name}}`, use('graphicx')); return explain(error(`File \`${name}' not found`, 4, { file, near: `\\includegraphics{${name}}`, rest: '' }), src, ctx(src, { root, files, texts: { [root]: src } })) }
  assert.equal(go('dto.png', ['dot.png', 'cat.png']).fixes[0].edits![0].text, 'dot.png')
  assert.equal(go('Graph 1.png', ['graph_1.png']).fixes[0].edits![0].text, 'graph_1.png')
  assert.equal(go('dot.png', ['pictures/dot.png']).fixes[0].edits![0].text, 'pictures/dot.png')
  assert.equal(go('dto.png', ['essay/pictures/dot.png'], 'essay/main.tex').fixes[0].edits![0].text, 'pictures/dot.png')
  assert.deepEqual(go('dot.png', ['cat.png']).fixes, []); assert.match(go('dot.png', ['dot.webp']).why, /PNG, JPEG and PDF/)
})
test('mistakes in other files are fixed there', () => {
  const part = 'Some \\texbf{bold} text.\n\n\\begin{align}\na &= b\n\\end{align}\n', main = doc('\\input{parts/one}'), texts = { 'main.tex': main, 'parts/one.tex': part }, c = { ...ctx(main), files: Object.keys(texts), texts }
  const a = explain(error('Unknown command \\texbf', 1, { file: 'parts/one.tex', raw: 'Undefined control sequence.', cmd: '\\texbf', near: 'Some \\texbf', rest: '{bold} text.' }), part, c)
  assert.deepEqual([a.file, a.fixes[0].edits!.map((e) => e.file)], ['parts/one.tex', ['parts/one.tex']])
  const b = explain(error('Environment align undefined.', 3, { file: 'parts/one.tex', raw: 'LaTeX Error: Environment align undefined.', near: '\\begin{align}', rest: '' }), part, c)
  assert.equal(b.fixes[0].package, 'amsmath'); assert.equal(press(main, b.fixes[0]), main.replace('\\begin{document}', '\\usepackage{amsmath}\n\\begin{document}'))
  // The same name given to two things in different files: the second is the one to change.
  const two = { 'main.tex': doc('\\section{A}\\label{a}\n\\input{parts/one}'), 'parts/one.tex': '\\section{B}\\label{a}\n' }
  const h = explain({ file: 'main.tex', line: 1, severity: 'warning', message: "Label `a' multiply defined." }, two['main.tex'], { ...ctx(two['main.tex']), texts: two, files: Object.keys(two), labels: [{ key: 'a', file: 'main.tex', line: 3 }, { key: 'a', file: 'parts/one.tex', line: 1 }] })
  assert.deepEqual([h.file, h.line, h.fixes[0].edits!.map((e) => e.file)], ['parts/one.tex', 1, ['parts/one.tex']])
})
test('files Photon writes are never changed by hand', () => {
  const live = '% Photon live data. In Photon, press “Edit this data” to change the readings.\n% Photon data: {"title":"A","prefix":"a"}\n\\newcommand{\\aTable}{\\texbf{x}}\n', main = doc('\\aTable', '\\input{data/a}\n'), texts = { 'main.tex': main, 'data/a.tex': live }, c = { ...ctx(main), files: Object.keys(texts), texts, macros: ['\\aTable', '\\aGradient'] }
  const h = explain(error('Unknown command \\texbf', 3, { file: 'data/a.tex', raw: 'Undefined control sequence.', cmd: '\\texbf', near: '\\texbf', rest: '{x}' }), live, c)
  assert.deepEqual(h.fixes, []); assert.match(h.why, /Update everything/)
  // One of its commands used above the line that brings the file in
  const early = explain(error('Unknown command \\aGradient', 4, { raw: 'Undefined control sequence.', cmd: '\\aGradient', near: '\\aGradient', rest: '' }), main, c)
  assert.match(early.title, /used before it’s made/); assert.deepEqual(early.fixes, [])
})
test('writing that ran into an \\end is moved, not taken out', () => {
  const src = doc('\\begin{abstract}\nWe did it.\n\\end{abstract and it worked}.'), h = explain(error('LaTeX Error: \\begin{abstract} on input line 3 ended by \\end{abstract and it worked}.', 5), src, ctx(src))
  for (const f of h.fixes) assert.match(applyEdits(src, f.edits!), /and it worked/); assert.equal(h.fixes.length, 1)
})
test('a short slip in a sentence isn’t taken for a symbol', () => {
  const src = doc('See Section~\\re{fsec:a} for it.'), h = explain(error('Unknown command \\re', 3, { raw: 'Undefined control sequence.', cmd: '\\re', near: 'See Section~\\re', rest: '{fsec:a} for it.' }), src, ctx(src))
  assert.ok(!h.fixes.some((f) => f.label.includes('Re')), h.fixes.map((f) => f.label).join())
})
test('the packages an equation needs', () => {
  assert.deepEqual(packagesFor('\\qty{5}{\\metre} + \\mathbb{R}').map((p) => p.name).sort(), ['amssymb', 'siunitx']); assert.deepEqual(packagesFor('\\frac{1}{2} + \\alpha'), [])
  assert.deepEqual(packagesFor('\\qty{x}', ['\\qty']), []); assert.deepEqual(packagesFor('\\begin{aligned} a \\end{aligned}').map((p) => p.name), ['amsmath'])
})
test('a package never breaks what the document has already', () => {
  const names = (...a: Parameters<typeof packagesFor>) => packagesFor(...a).map((p) => p.name)
  for (const font of ['newtxmath', 'newpxmath', 'mathabx', 'MnSymbol', 'unicode-math']) assert.deepEqual(names('\\mathbb{R}', [], [font]), [], font)
  assert.deepEqual(names('\\mathbb{R}', [], ['amsmath']), ['amssymb']); assert.deepEqual(names('\\abs{x}', [], ['commath']), []); assert.deepEqual(names('\\dv{x}{t}', [], ['braket']), ['physics'])
  assert.deepEqual(made('\\newcommand{\\abs}[1]{|#1|}\n% \\newcommand{\\no}{}\n\\DeclarePairedDelimiter\\norm{\\|}{\\|}\\def\\x{1}\\renewcommand*\\y{}'), ['\\abs', '\\norm', '\\x', '\\y'])
  assert.equal(loads('physics'), '\\usepackage{physics}'); assert.match(loads('physics', ['siunitx']), /\\qty\\SI/); assert.match(loads('physics', [], '$6 \\div 2$'), /\\div\\divisionsymbol/); assert.doesNotMatch(loads('physics', [], '\\divide'), /divisionsymbol/)
  const src = doc('$\\mathbb{R}$', use('newtxmath')), h = explain(error('Undefined control sequence.', 4, { cmd: '\\mathbb', near: '$\\mathbb', rest: '{R}$' }), src, ctx(src)); assert.ok(!h.fixes.some((f) => f.package === 'amssymb'))
})
test('where a package line goes', () => {
  const at = (src: string, p: string) => { const i = packageSpot(src, p); return i === undefined ? undefined : src.slice(0, i).split('\n').length }
  assert.equal(at(doc('x'), 'amsmath'), 2); assert.equal(at(doc('x', use('graphicx', 'xcolor')), 'amsmath'), 4); assert.equal(at(doc('x', use('graphicx', 'hyperref')), 'amsmath'), 3)
  assert.equal(at(doc('x', use('hyperref')), 'cleveref'), 3); assert.equal(at(doc('x', use('graphicx,amsmath')), 'amsmath'), undefined); assert.equal(at(doc('x', '% \\usepackage{amsmath}\n'), 'amsmath'), 2); assert.equal(at('a chapter', 'amsmath'), undefined)
})
test('odd documents don’t break it', () => {
  const bad = ['', '\n', '\\', '{', '}', '$', '\\begin', '\\begin{', '\\end{x}', '%', '$$', '\\[', '\\begin{verbatim}', '\\verb|', '[', '\\left(', '{'.repeat(3000), '$a_'.repeat(500), '\\begin{a}'.repeat(300)]
  const said = ['Undefined control sequence.', 'Missing $ inserted.', 'Missing } inserted.', 'Extra }, or forgotten $.', "Too many }'s.", 'File ended while scanning use of \\textbf .', 'Misplaced alignment tab character &.', 'Extra alignment tab has been changed to \\cr.', 'LaTeX Error: \\begin{a} on input line 1 ended by \\end{b}.', 'Emergency stop.', 'Illegal unit of measure (pt inserted).', 'Double superscript.', "LaTeX Error: There's no line here to end.", 'LaTeX Error: Missing \\begin{document}.', 'Missing \\right. inserted.', 'LaTeX Error: Unicode character α (U+03B1)']
  for (const src of bad) for (const raw of said) for (const line of [0, 1, 99]) { const h = explain(error(raw, line, { near: src.slice(0, 50) }), src, ctx(src)); assert.ok(h.title); for (const f of h.fixes) if (f.edits) applyEdits(src, f.edits) }
})
test('whatever state a document is in, a fix only ever takes out LaTeX, never writing', () => {
  let seed = 20250601
  const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }, pick = <T,>(x: T[]) => x[Math.floor(rnd() * x.length)]
  const src = doc('\\section{Motion}\\label{sec:a}\nA ball falls for $t = 2$ s, so $d = \\frac{1}{2} g t^{2}$.\n\n\\begin{itemize}\n  \\item Drop \\textbf{the ball}.\n  \\item Time it.\n\\end{itemize}\n\n\\begin{align}\n  v &= u + at \\\\\n  s &= \\left( u + v \\right) t\n\\end{align}\n\n\\begin{table}[h]\n\\centering\n\\begin{tabular}{lc}\n  \\hline\n  Mass & Time \\\\\n  \\hline\n\\end{tabular}\n\\caption{My 20\\% result}\n\\end{table}\nIt cost \\$5, as Section~\\ref{sec:a} says.', use('amsmath'))
  const said = ['Undefined control sequence.', 'Missing $ inserted.', 'Missing } inserted.', 'Extra }, or forgotten $.', "Too many }'s.", 'File ended while scanning use of \\textbf .', 'Paragraph ended before \\textbf was complete.', 'Misplaced alignment tab character &.', 'Extra alignment tab has been changed to \\cr.', 'LaTeX Error: \\begin{itemize} on input line 6 ended by \\end{document}.', 'Emergency stop.', 'Double superscript.', "LaTeX Error: There's no line here to end.", 'LaTeX Error: Missing \\begin{document}.', 'Missing \\right. inserted.', "LaTeX Error: Something's wrong--perhaps a missing \\item.", 'Misplaced \\noalign.', 'LaTeX Error: Bad math environment delimiter.', 'Argument of \\frac has an extra }.']
  const writing = (t: string) => t.replace(/\\(begin|end)\s*\{[^}]*\}?|\\[a-zA-Z]+/g, ' ').match(/[A-Za-z]{4,}/g) ?? []
  for (let n = 0; n < 1500; n++) {
    let s = src
    for (let k = 1 + Math.floor(rnd() * 4); k--; ) { const i = Math.floor(rnd() * s.length); s = rnd() < 0.5 ? s.slice(0, i) + s.slice(i + 1) : s.slice(0, i) + pick(['{', '}', '$', '\\', '&', '\n\n', '_', '^', '[', '%']) + s.slice(i) }
    const lines = s.split('\n'), line = 1 + Math.floor(rnd() * lines.length), t = lines[line - 1], raw = pick(said), cut = Math.floor(rnd() * t.length)
    for (const f of explain(error(raw, line, { near: t.slice(0, cut), rest: t.slice(cut) }), s, ctx(s)).fixes) if (f.edits) {
      const now = applyEdits(s, f.edits); assert.notEqual(now, s, f.label)
      for (const w of writing(s)) assert.ok(now.includes(w), `“${f.label}” took out ${w} from\n${s}`)
    }
  }
})
test('a long document with a mistake on every line is still quick', () => {
  const src = doc(Array.from({ length: 3000 }, (_, i) => `Some \\texbf{x} and my_file & $a and ${i}`).join('\n')), c = ctx(src), t = performance.now()
  for (let i = 0; i < 20; i++) for (const raw of ['Undefined control sequence.', 'Missing $ inserted.', 'Misplaced alignment tab character &.']) explain(error(raw, 3 + i * 100, { cmd: /^Un/.test(raw) ? '\\texbf' : undefined, near: 'Some \\texbf', rest: '{x} and my_file & $a' }), src, c)
  assert.ok(performance.now() - t < 20_000)
})

// ----- with the real thing -----
/** What someone wrote, and what pressing the first button should leave. Each answer was written by hand, not copied from Photon. */
const CASES: [name: string, was: string, now: string, pre?: string, preNow?: string][] = [
  ['physics beside siunitx, which has a \\qty of its own', r`$\dv{x}{t} = \qty{5}{\metre}$ and $6 \div 2$`, r`$\dv{x}{t} = \qty{5}{\metre}$ and $6 \div 2$`, use('siunitx'), use('siunitx', 'physics') + '\\AtBeginDocument{\\RenewCommandCopy\\qty\\SI}\n\\AtBeginDocument{\\let\\div\\divisionsymbol}\n'],
  ['a capital symbol with letters swapped', r`$\Delat L$`, r`$\Delta L$`],
  ['a misspelt \\item', '\\begin{itemize}\n\\item a\n\\tem b\n\\end{itemize}', '\\begin{itemize}\n\\item a\n\\item b\n\\end{itemize}'],
  ['a subscript that swallowed the equals sign', r`So $K_{\mathrm{eq} = 10^{-3.5}$.`, r`So $K_{\mathrm{eq}} = 10^{-3.5}$.`],
  ['an equation with no end before a quotation', '\\begin{equation}\na = b\n\\begin{quote}\nWords.\n\\end{quote}', '\\begin{equation}\na = b\n\\end{equation}\n\\begin{quote}\nWords.\n\\end{quote}'],
  ['an ion', 'Some SO_4^2- ions', 'Some \\ce{SO4^{2-}} ions', '', '\\usepackage[version=4]{mhchem}\n'],
  // Commands and packages
  ['a command from a package', r`\includegraphics{dot.png}`, r`\includegraphics{dot.png}`, '', use('graphicx')],
  ['a misspelt command', r`Some \texbf{bold} text`, r`Some \textbf{bold} text`],
  ['a command with letters swapped', r`\beign{itemize}${'\n'}\item a${'\n'}\end{itemize}`, r`\begin{itemize}${'\n'}\item a${'\n'}\end{itemize}`],
  ['two commands stuck together', r`$\alphax$ here`, r`$\alpha x$ here`],
  ['a missing backslash', 'begin{itemize}\n\\item a\n\\end{itemize}', '\\begin{itemize}\n\\item a\n\\end{itemize}'],
  ['an environment from a package', '\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}', '\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}', '', use('amsmath')],
  ['matrices', r`$\begin{pmatrix} a & b \\ c & d \end{pmatrix}$`, r`$\begin{pmatrix} a & b \\ c & d \end{pmatrix}$`, '', use('amsmath')],
  ['a unit run together', r`\SI{3}{\metre\persecond}`, r`\SI{3}{\metre\per\second}`, use('siunitx')],
  ['a blackboard letter', r`$\mathbb{R}$`, r`$\mathbb{R}$`, use('amsmath'), use('amsmath', 'amssymb')],
  ['a theorem that hasn’t been set up', '\\begin{theorem}\nx\n\\end{theorem}', '\\begin{theorem}\nx\n\\end{theorem}', '', '\\newtheorem{theorem}{Theorem}\n'],
  ['a package before hyperref', r`\textcolor{red}{x}`, r`\textcolor{red}{x}`, use('hyperref'), use('xcolor', 'hyperref')],
  ['a package loaded too late', 'Hi\n\\usepackage{amsmath}\nthere', 'Hi\nthere', '', use('amsmath')],
  ['the same package twice, with settings', 'x', 'x', '\\usepackage{geometry}\n\\usepackage[margin=1in]{geometry}\n', '\\usepackage[margin=1in]{geometry}\n'],
  ['a misspelt package', 'x', 'x', use('grapicx'), use('graphicx')],
  // Environments
  ['a misspelt environment', '\\begin{itemzie}\n\\item a\n\\end{itemzie}', '\\begin{itemize}\n\\item a\n\\end{itemize}'],
  ['begin and end that don’t match', '\\begin{itemize}\n\\item a\n\\end{enumerate}', '\\begin{itemize}\n\\item a\n\\end{itemize}'],
  ['a list that never ends', '\\begin{itemize}\n\\item a\n\nText after.', '\\begin{itemize}\n\\item a\n\\end{itemize}\n\nText after.'],
  ['a centred part inside a figure', '\\begin{figure}\n\\begin{center}\nx\n\\end{figure}\n\nText', '\\begin{figure}\n\\begin{center}\nx\n\\end{center}\n\\end{figure}\n\nText'],
  ['a figure that never ends', '\\begin{figure}[h]\n\\centering\nx\n\\caption{y}\n\nText after here.\n\nMore.', '\\begin{figure}[h]\n\\centering\nx\n\\caption{y}\n\\end{figure}\n\nText after here.\n\nMore.'],
  ['an equation that never ends', '\\begin{equation}\nx = 1\n\nText after the equation with words.\n\nMore.', '\\begin{equation}\nx = 1\n\\end{equation}\n\nText after the equation with words.\n\nMore.'],
  ['an end with no begin', '\\begin{center}\nx\n\\end{center}\n\\end{center}', '\\begin{center}\nx\n\\end{center}'],
  ['a table with no begin', 'a & b \\\\\nc & d\n\\end{tabular}', '\\begin{tabular}{ll}\na & b \\\\\nc & d\n\\end{tabular}'],
  ['a list with no item', '\\begin{itemize}\nfirst\n\\item b\n\\end{itemize}', '\\begin{itemize}\n\\item first\n\\item b\n\\end{itemize}'],
  // Braces
  ['a brace missing from a heading', '\\section{Intro\nText\n\nMore text', '\\section{Intro}\nText\n\nMore text'],
  ['a brace missing from bold text', 'Some \\textbf{important', 'Some \\textbf{important}'],
  ['a brace missing from a fraction', r`So $\frac{1}{2$ is half.`, r`So $\frac{1}{2}$ is half.`],
  ['a brace missing from the top of a fraction', r`$\frac{a{b}$ x`, r`$\frac{a}{b}$ x`],
  ['a brace missing from a power', r`So $e^{x + 1$ is.`, r`So $e^{x + 1}$ is.`],
  ['a brace missing from a label', '\\section{A}\\label{a\nText here\n\nMore', '\\section{A}\\label{a}\nText here\n\nMore'],
  ['a brace missing from a caption', '\\begin{figure}\n\\caption{Hello there\n\\label{fig:a}\n\\end{figure}\n\nText\n\nMore.', '\\begin{figure}\n\\caption{Hello there}\n\\label{fig:a}\n\\end{figure}\n\nText\n\nMore.'],
  ['one brace too many', 'Hello} there', 'Hello there'], ['one too many in maths', 'So $a+b}$ is', 'So $a+b$ is'], ['one too many after bold text', r`\textbf{a}} b`, r`\textbf{a} b`],
  ['an opening brace missing', r`\section Intro}`, r`\section{Intro}`],
  ['a square bracket missing', r`\includegraphics[width=1cm{dot.png}`, r`\includegraphics[width=1cm]{dot.png}`, use('graphicx')],
  // Characters that need a backslash
  ['a percent sign that hides a brace', '\\textbf{50% of people} like.\n\nNext', '\\textbf{50\\% of people} like.\n\nNext'],
  ['a percent sign in a caption', '\\begin{figure}\n\\caption{About 50% of it}\n\\end{figure}', '\\begin{figure}\n\\caption{About 50\\% of it}\n\\end{figure}'],
  ['and', 'Salt & pepper', 'Salt \\& pepper'], ['hash', 'We are #1 here', 'We are \\#1 here'], ['a file name', 'The my_file name\n\nNext', 'The my\\_file name\n\nNext'],
  ['a dollar price', 'It costs $5 today.\n\nNext para', 'It costs \\$5 today.\n\nNext para'],
  ['two prices', 'Price $5 and $x = 2$ here.\n\nNext', 'Price \\$5 and $x = 2$ here.\n\nNext'],
  ['and in a heading', r`\section{Cats & dogs}`, r`\section{Cats \& dogs}`],
  // Maths
  ['maths in the middle of a sentence', 'speed v_1 was 3.\n\nNext', 'speed $v_1$ was 3.\n\nNext'], ['a power in a sentence', 'area x^2 here\n\nNext', 'area $x^2$ here\n\nNext'],
  ['a Greek letter in a sentence', 'angle \\alpha is\n\nNext', 'angle $\\alpha$ is\n\nNext'], ['a fraction in a sentence', 'half \\frac{1}{2} is\n\nNext', 'half $\\frac{1}{2}$ is\n\nNext'],
  ['a dollar that’s never closed', 'The value $x = 3 is here.\n\nNext para', 'The value $x = 3$ is here.\n\nNext para'],
  ['a dollar that’s never opened', 'The value x = 3$ is here.\n\nNext para', 'The value $x = 3$ is here.\n\nNext para'],
  ['a dollar missing in an item', '\\begin{itemize}\n\\item When $x = 2\n\\item Then $y = 3$.\n\\end{itemize}', '\\begin{itemize}\n\\item When $x = 2$\n\\item Then $y = 3$.\n\\end{itemize}'],
  ['dollars inside an equation', '\\begin{equation}\n$x = 1$\n\\end{equation}', '\\begin{equation}\nx = 1\n\\end{equation}'],
  ['align inside an equation', '\\begin{equation}\n\\begin{align}\na &= b\n\\end{align}\n\\end{equation}', '\\begin{align}\na &= b\n\\end{align}', use('amsmath')],
  ['an equation with lines to match up', '\\begin{equation}\na &= b \\\\\nc &= d\n\\end{equation}', '\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}', use('amsmath')],
  ['a blank line in an equation', '\\begin{equation}\nx = 1\n\n+ 2\n\\end{equation}\nText', '\\begin{equation}\nx = 1\n+ 2\n\\end{equation}\nText'],
  ['a blank line in align', '\\begin{align}\nx &= 1 \\\\\n\ny &= 2\n\\end{align}', '\\begin{align}\nx &= 1 \\\\\ny &= 2\n\\end{align}', use('amsmath')],
  ['two powers', '$x^2^3$', '$x^{2^3}$'], ['two lowered parts', '$a_1_2$', '$a_{1_2}$'],
  ['left with no right', r`$\left( \frac{a}{b} )$ text`, r`$\left( \frac{a}{b} \right)$ text`], ['right with no left', r`$( x \right)$ text`, r`$\left( x \right)$ text`],
  ['left before a brace', r`$\left{ x \right}$`, r`$\left\{ x \right\}$`],
  ['left and right on two lines', '\\begin{align}\na &= \\left( b \\\\\n &+ c \\right)\n\\end{align}', '\\begin{align}\na &= \\left( b \\right. \\\\\n &\\left. + c \\right)\n\\end{align}', use('amsmath')],
  // Tables and lines
  ['a line break with nothing to break', 'Text\n\n\\\\\nmore', 'Text\n\nmore'],
  ['too many columns', '\\begin{tabular}{lc}\na & b & c \\\\\nd & e & f \\\\\n\\end{tabular}', '\\begin{tabular}{lcc}\na & b & c \\\\\nd & e & f \\\\\n\\end{tabular}'],
  ['a row that doesn’t end', '\\begin{tabular}{lc}\na & b\nc & d \\\\\n\\end{tabular}', '\\begin{tabular}{lc}\na & b \\\\\nc & d \\\\\n\\end{tabular}'],
  ['a line under a row that doesn’t end', '\\begin{tabular}{lc}\n\\hline\na & b\n\\hline\n\\end{tabular}', '\\begin{tabular}{lc}\n\\hline\na & b \\\\\n\\hline\n\\end{tabular}'],
  ['a table with no columns set up', '\\begin{tabular}\na & b & c \\\\\n\\end{tabular}', '\\begin{tabular}{lll}\na & b & c \\\\\n\\end{tabular}'],
  // Files, names and the document itself
  ['a picture with a typo', r`\includegraphics{dto.png}`, r`\includegraphics{dot.png}`, use('graphicx')],
  ['a label with a typo', '\\section{A}\\label{sec:intro}\nSee \\ref{sec:into}.', '\\section{A}\\label{sec:intro}\nSee \\ref{sec:intro}.'],
  ['a source with a typo', 'See \\cite{smth}.\n\\begin{thebibliography}{9}\n\\bibitem{smith} A\n\\end{thebibliography}', 'See \\cite{smith}.\n\\begin{thebibliography}{9}\n\\bibitem{smith} A\n\\end{thebibliography}'],
  ['a label used twice', '\\section{A}\\label{a}\n\\section{B}\\label{a}\nSee \\ref{a}.', '\\section{A}\\label{a}\n\\section{B}\\label{a-2}\nSee \\ref{a}.'],
  ['a picture that’s far too wide', r`\includegraphics[width=80\textwidth]{dot.png}`, r`\includegraphics[width=0.8\textwidth]{dot.png}`, use('graphicx')],
  ['a Greek letter pasted in', 'angle α here', 'angle $\\alpha$ here'], ['a Greek letter pasted into maths', '$α + 3$', '$\\alpha + 3$'], ['an invisible character', 'a\u200bb', 'ab'],
  ['a figure that has to stay put', '\\begin{figure}[H]\nx\n\\end{figure}', '\\begin{figure}[H]\nx\n\\end{figure}', '', use('float')],
  ['a misspelt colour', r`\textcolor{greeen}{x}`, r`\textcolor{green}{x}`, use('xcolor')],
  // What turned up by breaking whole reports at random
  ['align with no end, and words after it', '\\begin{align}\n  a &= b \\\\\n  c &= d\nwhere $a$ is the length.\n\nMore words.', '\\begin{align}\n  a &= b \\\\\n  c &= d\n\\end{align}\nwhere $a$ is the length.\n\nMore words.', use('amsmath')],
  ['no \\] before another equation', '\\[\n  a = b\n\\begin{equation}\n  c = d\n\\end{equation}', '\\[\n  a = b\n\\]\n\\begin{equation}\n  c = d\n\\end{equation}'],
  ['alph for alpha', r`The angle $\alph$ here.`, r`The angle $\alpha$ here.`], ['a chapter in an article', r`\chapter{One}`, r`\section{One}`],
  ['a unit with no package', r`It is \qty{9.8}{\metre}.`, r`It is \qty{9.8}{\metre}.`, '', use('siunitx')],
  ['end with a letter missing', '\\begin{itemize}\n\\item a\n\\en{itemize}', '\\begin{itemize}\n\\item a\n\\end{itemize}'], ['ref with a letter missing', '\\section{A}\\label{sec:a}\nSee \\re{sec:a}.', '\\section{A}\\label{sec:a}\nSee \\ref{sec:a}.'],
  ['a dollar missing after a shortcut', r`The $\avg{T} the average.`, r`The $\avg{T}$ the average.`, '\\newcommand{\\avg}[1]{\\langle #1 \\rangle}\n'],
  ['a shortcut that has its own maths', r`The \gas{} is x_1 here.`, r`The \gas{} is $x_1$ here.`, '\\newcommand{\\gas}{CO$_2$}\n'],
]
const WHOLE: [name: string, was: string, now: string][] = [
  ['an & in the title', '\\documentclass{article}\n\\title{Salt & Pepper}\n\\begin{document}\n\\maketitle\n\\end{document}\n', '\\documentclass{article}\n\\title{Salt \\& Pepper}\n\\begin{document}\n\\maketitle\n\\end{document}\n'],
  ['a formula in the title', '\\documentclass{article}\n\\title{CO_2 use}\n\\begin{document}\n\\maketitle\n\\end{document}\n', '\\documentclass{article}\n\\usepackage[version=4]{mhchem}\n\\title{\\ce{CO2} use}\n\\begin{document}\n\\maketitle\n\\end{document}\n'],
  ['a package above \\documentclass', '\\usepackage{amsmath}\n\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n', '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nx\n\\end{document}\n'],
  ['a heading above \\begin{document}', '\\documentclass{article}\n\\section{Intro}\n\\begin{document}\nx\n\\end{document}\n', '\\documentclass{article}\n\\begin{document}\n\\section{Intro}\nx\n\\end{document}\n'],
  ['no \\begin{document}', '\\documentclass{article}\n\\usepackage{amsmath}\nHello there.\n\nMore\n\\end{document}\n', '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nHello there.\n\nMore\n\\end{document}\n'],
  ['no \\end{document}', '\\documentclass{article}\n\\begin{document}\nHello\n', '\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}\n'],
  ['no \\documentclass', '\\begin{document}\nHi\n\\end{document}\n', '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n'],
  ['a \\documentclass with no backslash', 'documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n', '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n'],
  ['a misspelt \\documentclass', '\\documentclas[12pt]{article}\n\\begin{document}\nHi\n\\end{document}\n', '\\documentclass[12pt]{article}\n\\begin{document}\nHi\n\\end{document}\n'],
  ['only words', 'Hello there\n', '\\documentclass{article}\n\\begin{document}\nHello there\n\\end{document}\n'],
  ['a misspelt \\begin{document}', '\\documentclass{article}\n\\begin{docment}\nx\n\\end{document}\n', '\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n'],
  ['a misspelt \\end{document}', '\\documentclass{article}\n\\begin{document}\nx\n\\end{docment}\n', '\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n'],
  ['a misspelt document type', '\\documentclass{artcle}\n\\begin{document}\nx\n\\end{document}\n', '\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n'],
  ['a brace missing from a package', '\\documentclass{article}\n\\usepackage{amsmath\n\\begin{document}\nx\n\\end{document}\n', '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nx\n\\end{document}\n'],
]
const TEX = findTool('pdflatex'), PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
/** One run of LaTeX, asked for the way Photon asks. */
const build = (dir: string, file = 'main.tex') => new Promise<string>((ok, no) => {
  const p = spawn(TEX!, ['-recorder', '-synctex=1', '-interaction=nonstopmode', '-file-line-error', '-output-directory=out', file], { cwd: dir, env: { ...toolEnv(), max_print_line: '10000', error_line: '254', half_error_line: '238' } })
  p.stdout.resume(); p.stderr.resume(); p.on('error', no); p.on('close', () => ok(fs.readFileSync(path.join(dir, 'out', 'main.log'), 'utf8')))
})
const problems = async (dir: string) => { let log = await build(dir); if (/Reference|Citation|Label|multiply/.test(log)) log = await build(dir); return parse(log) }

test('real mistakes are found by LaTeX, fixed with one press, and gone', { skip: !TEX && 'LaTeX isn’t installed here' }, async () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-fixes-')), list = [...CASES.map(([name, a, b, p = '', q = p]) => [name, doc(a, p), doc(b, q)]), ...WHOLE], bad: string[] = []
  const folder = (name: string, files: Record<string, string>) => { const d = path.join(top, name); fs.mkdirSync(path.join(d, 'out'), { recursive: true }); for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(d, f), t); fs.writeFileSync(path.join(d, 'dot.png'), PNG); return d }
  const one = async (id: string, name: string, was: Record<string, string>, now: Record<string, string>) => {
    const d = (await problems(folder(id, was))).find((x) => !x.follows)
    if (!d) return bad.push(`${name}: LaTeX didn’t mind`)
    const src = was[d.file], all = Object.values(was).join('\n'), c = { ...ctx(was['main.tex']), texts: was, files: [...Object.keys(was), 'dot.png'] }, keys = (k: 'labels' | 'cites') => Object.entries(was).flatMap(([file, t]) => ctx(t)[k].map((x) => ({ ...x, file })))
    const h = explain(d, src, { ...c, labels: keys('labels'), cites: keys('cites'), macros: ctx(all).macros }), f = h.fixes[0]
    if (!f) return bad.push(`${name}: no fix for “${d.message}” (${h.title})`)
    const got = Object.fromEntries(Object.entries(was).map(([file, t]) => { const mine = f.edits?.filter((e) => e.file === file); return [file, press(t, { ...f, edits: mine?.length ? mine : undefined, package: file === 'main.tex' ? f.package : undefined })] }))
    for (const file of Object.keys(was)) if (got[file] !== now[file]) return bad.push(`${name}: “${f.label}” left\n${got[file]}\nnot\n${now[file]}`)
    if (f.edits && !f.show?.length) bad.push(`${name}: nothing to show`)
    const after = await problems(folder(id + '-after', got))
    if (after.length) bad.push(`${name}: still ${after.map((x) => x.message).join(', ')}`)
  }
  const jobs = [...list.map(([name, a, b], i) => () => one(`${i}`, name, { 'main.tex': a }, { 'main.tex': b })),
    ...CASES.map(([name, a, b, p = '', q = p], i) => () => one(`in-${i}`, `${name}, in a file of its own`, { 'main.tex': doc('\\input{part}', p), 'part.tex': a + '\n' }, { 'main.tex': doc('\\input{part}', q), 'part.tex': b + '\n' }))]
  await Promise.all(Array.from({ length: Math.min(8, os.availableParallelism()) }, async () => { for (let q; (q = jobs.shift()); ) await q() }))
  fs.rmSync(top, { recursive: true, force: true })
  assert.ok(list.length > 75); assert.deepEqual(bad, [], bad.join('\n\n'))
})
test('mistakes in a second file, in a folder with spaces in its name', { skip: !TEX && 'LaTeX isn’t installed here' }, async () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'photon fixes (1) ')), main = doc('\\input{parts/one}'), part = 'Café and words.\n\nSome \\texbf{bold} text.\n\n\\begin{itemize}\n\\item a\n'
  fs.mkdirSync(path.join(top, 'parts')); fs.mkdirSync(path.join(top, 'out')); fs.writeFileSync(path.join(top, 'main.tex'), main); fs.writeFileSync(path.join(top, 'parts', 'one.tex'), part)
  const ds = (await problems(top)).filter((d) => !d.follows), texts = { 'main.tex': main, 'parts/one.tex': part }, c = { ...ctx(main), texts, files: Object.keys(texts) }
  assert.deepEqual([ds[0].file, ds[0].line], ['parts/one.tex', 3]); assert.equal(press(part, explain(ds[0], part, c).fixes[0]), part.replace('texbf', 'textbf'))
  let now = part
  for (const d of ds) { const f = explain(d, d.file === 'main.tex' ? main : now, { ...c, texts: { ...texts, 'parts/one.tex': now } }).fixes.find((x) => x.edits?.every((e) => e.file === 'parts/one.tex')); if (f) now = applyEdits(now, f.edits!) }
  fs.writeFileSync(path.join(top, 'parts', 'one.tex'), now); const left = await problems(top)
  fs.rmSync(top, { recursive: true, force: true }); assert.deepEqual(left.filter((d) => /texbf/.test(d.message)), [])
})
