import assert from 'node:assert/strict'
import test from 'node:test'
import { fromCsl, lookup, outside, page } from '../server/lookup.ts'
import { FONTS, fontOf, withFont, withSize } from '../shared/fonts.ts'
import { checkDoc } from '../shared/check.ts'
import { fill, MORE } from '../shared/templates.ts'
import { equation, fit, gradients, graphTex, parseData, plusMinus, readGraph, show, type Graph } from '../shared/fit.ts'
import { FAMILIES, findTemplate, files, TEMPLATES } from '../shared/ib.ts'
import { bodyOf, countWords, paragraphs, toText } from '../shared/text.ts'

const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} is not ${b}`)
test('LaTeX becomes the words a reader sees', () => {
  assert.equal(toText("\\textbf{Bold} and \\emph{it \\textbf{deep}}, 50\\% of ``this''~\\cite{a} -- caf\\'e, na\\\"{\\i}ve."), 'Bold and it deep, 50% of “this” – café, naïve.')
  assert.equal(toText('One\nline.\n\nTwo\\footnote{no {nested} note}. See Figure~\\ref{fig:a}.'), 'One line.\n\nTwo. See Figure.')
  assert.equal(toText('A\n\\begin{figure}\\caption{no}\\end{figure}\nB % hidden\n%TC:ignore\nskip\n%TC:endignore\nC'), 'A\n\nB\n\nC')
  assert.equal(toText('\\setstretch{1.4}\\fontsize{10}{12}\\selectfont Words'), 'Words')
  assert.equal(toText('\\begin{itemize}\n  \\item One\n  \\item[x] Two\n\\end{itemize}'), '• One\n• Two')
  assert.equal(toText('the value $x^2$ and \\href{https://a.b}{a site}', () => 'M'), 'the value M and a site')
  assert.equal(countWords('It’s 3.5 cm long, well-made.'), 5)
  assert.equal(bodyOf('\\title{x}\n\\begin{document}\nHi\n\\end{document}\nafter').trim(), 'Hi')
  assert.deepEqual(paragraphs('\\begin{document}\n\\section{A}\nOne\ntwo.\n\n\\begin{equation}\nx\n\\end{equation}\nThree.\n\\end{document}').map((p) => [p.from, p.to, p.text]), [[2, 2, 'A'], [3, 4, 'One two.'], [9, 9, 'Three.']])
})
test('changing the font or size touches one line, and can be undone', () => {
  const src = '\\documentclass[a4paper, 11pt]{article}\n\\usepackage{tgheros}\n% \\begin{document}\n\\begin{document}\nHi % Photon font: times\n\\end{document}\n'
  let now = src
  for (const f of FONTS) { now = withFont(now, f.id); assert.equal(fontOf(now)?.id, f.id); assert.equal(now.split('\n').length, src.split('\n').length + 1); assert.equal(withFont(now, f.id), now) }
  assert.equal(withFont(now, ''), src); assert.equal(fontOf(src), undefined)
  assert.match(withFont(src, 'times'), /newtxmath/); assert.ok(!/newtxmath/.test(withFont(src, 'times', ['newpxmath']))); assert.match(withFont(withFont(src, 'times'), 'palatino', ['newtxmath']), /mathpazo/)
  assert.match(withFont(src.replace('tgheros', 'fontspec'), 'times'), /\\setmainfont/)
  assert.throws(() => withFont('a chapter', 'times'), /main file/)
  for (const [a, b] of [['[a4paper, 11pt]', '[a4paper, 12pt]'], ['', '[12pt]'], ['[a4paper]', '[12pt, a4paper]'], ['[fontsize=10pt]', '[fontsize=12pt]']]) assert.ok(withSize(`% x\n\\documentclass${a}{article}\n`, 12).includes(`\\documentclass${b}{article}`), a)
})
test('data is read from spreadsheets and typing', () => {
  assert.deepEqual(parseData('Length (m)\tPeriod (s)\n0.2\t0.9\n0.4\t1.27').heads, ['Length (m)', 'Period (s)'])
  assert.deepEqual(parseData('1, 2, 0.1\n3, 4, 0.2').points[1], { x: 3, y: 4, dy: 0.2 })
  assert.deepEqual(parseData('1 2 0.1 0.2').points[0], { x: 1, y: 2, dx: 0.1, dy: 0.2 })
  assert.deepEqual(parseData('1,5;2,5').points[0], { x: 1.5, y: 2.5 })
  assert.deepEqual(parseData('1 2\nx y\n−3 4e2').bad, [2]); assert.equal(parseData('−3 4e2').points[0].x, -3)
  // A spreadsheet writes 1500 as 1,500 in one country and one and a half as 1,500 in another.
  const is = (s: string, want: number[][]) => assert.deepEqual(parseData(s).points.map((p) => [p.x, p.y]), want, s)
  is('1\t1,500\n2\t2,250.5', [[1, 1500], [2, 2250.5]]); is('1\t12 500\n2\t1,234,567', [[1, 12500], [2, 1234567]]); is('0,5\t1,500\n1,5\t2,250', [[0.5, 1.5], [1.5, 2.25]]); is('0.5\t1,500\n1.5\t2,250', [[0.5, 1500], [1.5, 2250]]); is('1,5 2,7\n2,5 4,1', [[1.5, 2.7], [2.5, 4.1]])
  const ask = parseData('1\t1,500\n2\t2,250'); assert.deepEqual([ask.points, ask.odd], [[], '1,500'])
})
test('lines and curves match known answers', () => {
  const pts = [1, 2, 3, 4, 5]
  const l = fit(pts.map((x, i) => ({ x, y: [2.2, 2.8, 3.6, 4.5, 5.1][i] })), 'linear')!
  near(l.c[1], 0.75); near(l.c[0], 1.39); near(l.r2, 1 - 0.027 / 5.652, 1e-9) // worked by hand
  const far = fit(pts.map((x) => ({ x: x + 1e6, y: 3 * (x + 1e6) - 7 })), 'linear')!; near(far.c[1], 3); near(far.c[0], -7, 1e-3)
  const sq = fit(pts.map((x) => ({ x, y: 2 * x * x - 3 * x + 1 })), 'quadratic')!; near(sq.c[2], 2); near(sq.c[1], -3); near(sq.c[0], 1); near(sq.r2, 1)
  const pw = fit(pts.map((x) => ({ x, y: 2 * x ** 0.5 })), 'power')!; near(pw.c[0], 2); near(pw.c[1], 0.5)
  const ex = fit(pts.map((x) => ({ x, y: 3 * Math.exp(-0.4 * x) })), 'exponential')!; near(ex.c[0], 3); near(ex.c[1], -0.4)
  assert.equal(fit([{ x: 1, y: -1 }, { x: 2, y: 3 }], 'power'), undefined); assert.equal(fit([{ x: 1, y: 1 }, { x: 1, y: 3 }], 'linear'), undefined)
})
test('steepest and shallowest lines go through the error bars', () => {
  for (const s of [1, -1]) {
    const g = gradients([{ x: 0, y: 0, dy: 1 }, { x: 5, y: 5 * s, dy: 1 }, { x: 10, y: 10 * s, dy: 1 }])!
    near(g.best, s); near(g.max, s + 0.2); near(g.min, s - 0.2); near(g.dm, 0.2); near(g.dc, 1)
  }
  assert.equal(gradients([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }]), undefined)
})
test('numbers are rounded the way a lab report wants', () => {
  assert.equal(plusMinus(9.7943, 0.0421), '9.79 ± 0.04'); assert.equal(plusMinus(1.2345, 0.0961), '1.2 ± 0.1'); assert.equal(plusMinus(1234, 56), '1230 ± 60')
  assert.equal(plusMinus(0.0000123, 0.000001), '(1.2 ± 0.1) × 10⁻⁵'); assert.equal(plusMinus(2, 0), '2.00'); assert.equal(show(-0.0000123, true), '-1.23 \\times 10^{-5}')
  assert.equal(equation({ kind: 'linear', c: [-1.5, 2], r2: 1, at: () => 0 }), 'y = 2.00x − 1.50')
})
test('a graph can be opened again after it’s been put in the document', () => {
  const g: Graph = { data: 'x y\n1 2\n2 4.1\n3 5.9', x: 'a_1 (m)', y: 'b', caption: '50% up', kind: 'linear', bars: true, extremes: true, equation: true, zero: false, dx: '', dy: '0.1' }
  const t = graphTex(g, (s) => s.replace(/([%_])/g, '\\$1'), 'fig:g')
  assert.deepEqual(readGraph(t), { ...g, label: 'fig:g' }); assert.deepEqual(readGraph(t.replace('Photon graph', 'Galley graph')), { ...g, label: 'fig:g' }); assert.match(t, /error bars/); assert.match(t, /Steepest/); assert.match(t, /\\caption\{50\\% up\}/)
  assert.ok(t.split('\n').filter((l) => l.includes('Photon graph')).length === 1)
})
test('the check finds what should be fixed, and leaves good work alone', () => {
  const src = String.raw`% !Photon template = ee-physics
\documentclass{article}
\newcommand{\ibcode}{abc123}
\newcommand{\ibwordtotal}{10}
\begin{document}
\section{Introduction}
I don't know the the answer, says Sam Lee. % TODO hidden is fine
\hint{write here} TODO finish
\section{Empty}
\section{Results}
\begin{figure}
\includegraphics{a}
\end{figure}
\begin{figure}
\caption{Fine waves $a$ and $b$ and $c$} \label{fig:b}
\end{figure}
As shown \cite{good, braced}.
\input{more}
\end{document}`
  const r = checkDoc({ files: { 'main.tex': src, 'more.tex': 'Text in Figure \\ref{fig:c}.' }, order: ['main.tex', 'more.tex'], root: 'main.tex', template: 'ee-physics', names: ['Sam Lee', ''], words: { text: 4100, headers: 3 }, pages: 9, problems: [], bib: { 'r.bib': '@book{good, title={T}, year=2001}\n@article{braced, author={{A Group}}, title={{Deep} work}, year={2001}}\n@book{spare, author={A}, title={T}, year={2001}}' } })
  const say = r.findings.map((f) => `${f.level} ${f.file ?? ''}:${f.line ?? ''} ${f.text}`).join('\n')
  for (const x of [/103 over the limit/, /says 10 words, but the count is 4,103/, /main\.tex:7 Your name, “Sam Lee”, appears once/, /main\.tex:3 1 blank/, /main\.tex:8 1 grey template note/, /main\.tex:8 1 reminder/, /main\.tex:9 “Empty” has nothing/, /main\.tex:11 This figure has no caption/, /main\.tex:14 1 figure or table never mentioned/, /r\.bib:3 1 source in your list is never cited: spare/, /r\.bib:1 The source “good” has no author/, /main\.tex:7 The same word is typed twice/, /short form/]) assert.match(say, x)
  assert.doesNotMatch(say, /braced/)
  assert.deepEqual(r.sections.map((s) => s.title), ['Introduction', 'Empty', 'Results'])
  const own = (template?: string) => checkDoc({ files: { 'main.tex': '\\begin{document}\n{\\small\\textls[120]{\\MakeUppercase{Word count: 4,350}}\\par}\n\nBy Sam Lee.\n\\end{document}' }, order: [], root: 'main.tex', template, names: ['Sam Lee'], bib: {}, words: { text: 4700, headers: 44 }, problems: [] })
  assert.match(own().findings.map((f) => f.text).join(), /says 4,350 words, but Photon counts 4,700.*doesn’t know what this document is for/)
  const ee = own('ee-physics'); assert.equal(ee.template, 'ee-physics'); assert.match(ee.findings.map((f) => f.text).join(), /over the limit of 4,000.*Your name/)
  const ok = checkDoc({ files: { 'main.tex': '\\documentclass{article}\n\\begin{document}\n\\section{One}\nAll is well in Table~\\ref{tab:a}.\n\\begin{table}\\caption{A}\\label{tab:a}\\end{table}\n\\end{document}' }, order: [], root: 'main.tex', bib: {}, words: { text: 6, headers: 1 }, problems: [] })
  assert.deepEqual(ok.findings.map((f) => f.text.slice(0, 19)), ['Photon doesn’t know'])
})
test('every IB template is on exactly one card, and imports land in the templates that take them', () => {
  assert.deepEqual(FAMILIES.flatMap((f) => f.ids).sort(), TEMPLATES.map((t) => t.id).sort())
  for (const f of FAMILIES) for (const id of f.ids) assert.equal(findTemplate(id)!.kind, f.kind)
  for (const m of MORE) {
    for (const [o] of m.options?.[1] ?? [['']]) { const f = m.make('A & B', o), t = Object.values(f).join('\n'); assert.ok((f['main.tex'] ?? Object.values(f)[0]).startsWith(`% !Photon template = ${m.id}\n`), m.id); assert.ok(!/(?<!@if)undefined|\$\{|\[object/.test(t), `${m.id} ${o} has a hole in it`) }
    if (!m.takes) continue
    const t = fill(m, 'X', undefined, { title: 'Mine $1', body: '\\section{Own}\nWords $& kept.' })['main.tex']
    assert.ok(t.includes('\\title{Mine $1}') && t.includes('Words $& kept.') && t.trimEnd().endsWith('\\end{document}') && (t.match(/\\section\{/g) ?? []).length === 1, m.id)
  }
})
test('fresh templates are flagged as unfinished, and college ones exist once', () => {
  for (const t of TEMPLATES) { const f = files(t, 'W'), root = `${t.docs[0].file}.tex`; assert.ok(checkDoc({ files: f, order: [root], root, template: t.id, bib: {}, problems: [] }).findings.some((x) => /grey template note/.test(x.text)), t.id) }
  assert.equal(new Set([...MORE, ...TEMPLATES].map((m) => m.id)).size, MORE.length + TEMPLATES.length)
  for (const m of MORE) for (const [k, v] of Object.entries(m.make('A & B'))) if (v.includes('\\documentclass')) assert.ok(v.startsWith(`% !Photon template = ${m.id}\n`), k)
  assert.equal(findTemplate('ee-reflection')?.docs[0].limit, 500)
})
test('looking up sources reads records properly and never reaches private addresses', async () => {
  assert.deepEqual(fromCsl({ type: 'journal-article', title: 'Deep <i>learning</i>', author: [{ family: 'LeCun', given: 'Yann' }, { literal: 'A Group' }], 'container-title': 'Nature', volume: '521', page: '436-444', issued: { 'date-parts': [[2015, 5]] } }, '10.1/x'), { kind: 'article', fields: { author: 'LeCun, Yann; A Group', title: 'Deep learning', year: '2015', journal: 'Nature', volume: '521', pages: '436-444', doi: '10.1/x' } })
  assert.deepEqual(page('<title>T &amp; U</title><meta content="The Site" property="og:site_name"><meta name="author" content="Jo Bloggs"><meta property="article:published_time" content="2024-05-01T00">'), { title: 'T & U', author: 'Jo Bloggs', year: '2024' })
  assert.deepEqual(page('<title>Acoustic levitation - Wikipedia</title>'), { title: 'Acoustic levitation', author: 'Wikipedia', year: '' })
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '0.0.0.0', '100.64.0.1']) assert.equal(outside(ip), false, ip)
  for (const ip of ['8.8.8.8', '2606:4700::1']) assert.equal(outside(ip), true, ip)
  for (const u of ['http://127.0.0.1:1/x.html', 'http://localhost/a.b', 'http://[::1]/a.b']) await assert.rejects(lookup(u, true), /can’t be looked up/, u)
  await assert.rejects(lookup('https://example.com/a', false), /only be looked up in the app/); await assert.rejects(lookup('9780306406158', true), /wrong digit/); await assert.rejects(lookup('hello', true), /Paste a DOI/)
})
