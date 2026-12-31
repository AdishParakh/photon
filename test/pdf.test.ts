// PDFs made here with pdflatex, or put together by hand, read back and turned into documents again.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fromPdf, refuse } from '../shared/pdf.ts'
import { layout, trouble, type PdfLayout, type Run } from '../shared/pdflayout.ts'
import { start } from './help.ts'
import { png } from './sample-docx.ts'

const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs' as string)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-pdf-')), KEEP = { verbosity: 0, fontExtraProperties: true }
let s: Awaited<ReturnType<typeof start>>
before(async () => { s = await start(5088); fs.writeFileSync(path.join(dir, 'photo.png'), png(60, 30)) })
after(async () => { await s.stop(); fs.rmSync(dir, { recursive: true, force: true }) })
const read = async (data: Uint8Array) => layout(await pdfjs.getDocument({ data: new Uint8Array(data), ...KEEP }).promise, pdfjs.OPS)
const make = async (name: string, tex: string) => {
  fs.writeFileSync(path.join(dir, name + '.tex'), tex)
  for (let i = 0; i < 2; i++) execFileSync('pdflatex', ['-interaction=nonstopmode', name], { cwd: dir, stdio: 'ignore', env: { ...process.env, PATH: process.env.PATH + ':/Library/TeX/texbin' } })
  return read(fs.readFileSync(path.join(dir, name + '.pdf')))
}
const send = (l: PdfLayout, pics = fromPdf(l).crops.map(() => png(8, 8))) => { const j = Buffer.from(JSON.stringify({ layout: l, sizes: pics.map((p) => p.length) })), n = Buffer.alloc(4); n.writeUInt32BE(j.length); return Buffer.concat([n, j, ...pics]) }
const LOTS = 'The current in the channel depends on the voltage, and a difficult configuration of electrodes gives an unusually efficient flow. The measurements took several afternoons, and the temperature of the laboratory stayed within one degree throughout. '

test('a report comes back with its parts', async () => {
  const l = await make('report', String.raw`\documentclass[11pt,a4paper]{article}\usepackage[T1]{fontenc}\usepackage{lmodern,amsmath,booktabs,graphicx,fancyhdr,hyperref}\usepackage[margin=2.5cm]{geometry}
\pagestyle{fancy}\fancyhead[L]{Flow in channels}\fancyhead[R]{\leftmark}\title{Flow \& Pressure}\author{Sam Lee}\date{May 2026}
\begin{document}\maketitle\tableofcontents\section{Introduction}${LOTS.repeat(3)}It cost \$5, or 50\% of the budget\_x, and was \textbf{very} \emph{slow}.\footnote{A note about \emph{speed}.}
\section{Theory}\subsection{Current}The field is $E = V/w$ and $v_{1}^{2}$ rises with $\alpha x$. See Equation \eqref{j} and Figure~\ref{a}. The sum $\sum_{i=1}^n i$ and root $\sqrt{2}$ are here.
\begin{equation}\label{j}J = \sigma \left(\frac{V}{w}\right)\end{equation}
${LOTS.repeat(9)}
\begin{figure}[h]\centering\includegraphics[width=5cm]{photo}\caption{The channel, seen from above.}\label{a}\end{figure}
\begin{table}[h]\centering\caption{Speeds.}\begin{tabular}{lcc}\toprule Trial & Volts & Speed\\\midrule One & 1.0 & 2.31\\ Two & 2.0 & 4.55\\\bottomrule\end{tabular}\end{table}
Causes: \begin{itemize}\item Weak seals, which rarely lasted long enough to finish a whole afternoon of measurements without a leak somewhere.\item Heat.\begin{itemize}\item In the north.\item In the south.\end{itemize}\end{itemize}\begin{enumerate}\item First.\item Second.\end{enumerate}
\section{End}${LOTS.repeat(5)}\begin{thebibliography}{9}\bibitem{a} A. Smith, \emph{Flow}, 2001.\bibitem{b} B. Jones, \emph{Salt}, 2010.\end{thebibliography}\end{document}`)
  assert.equal(refuse(l), undefined)
  const d = fromPdf(l), t = d.body
  assert.equal(d.title, 'Flow \\& Pressure')
  for (const x of ['\\section{Introduction}', '\\section{Theory}\n\\subsection{Current}', '\\section{End}', '\\$5, or 50\\% of the budget\\_x', '\\textbf{very} \\textit{slow}.\\footnote{A note about \\textit{speed}.}', '$E=V/w$', '$v_{1}^{2}$', '$\\alpha x$', 'Equation~\\eqref{eq:1} and Figure~\\ref{fig:1}', '\\caption{The channel, seen from above.}\n  \\label{fig:1}', '\\caption{Speeds.}', 'One & 1.0 & 2.31 \\\\', '\\item Heat.\n  \\begin{itemize}\n    \\item In the north.', '\\begin{enumerate}\n  \\item First.\n  \\item Second.', '\\section*{References}', '\\textit{Flow}, 2001.']) assert.ok(t.includes(x), `missing ${x}\n${t}`)
  assert.ok(!/Contents|Flow in channels|INTRODUCTION|THEORY/.test(t), 'headers and contents are left out')
  assert.ok(!/diffi-|af-\s|[ﬁﬂﬃ]/.test(t), 'words are whole again')
  assert.match(t, /The sum \\raisebox[^$]*equation-\d+\.png\}\}[^$]*root \\raisebox/, 'a sum and a root are pictures, never lost')
  assert.match(t, /% A PDF doesn't keep the code for an equation[^\n]*\n\\begin\{equation\}/)
  assert.deepEqual([d.count.figures, d.count.tables, d.count.footnotes], [1, 1, 1])
  assert.ok(t.replace(/\s+/g, ' ').split(LOTS.trim()).length - 1 >= 14, 'long paragraphs survive lines and pages')
})

test('two columns are read down, then across', async () => {
  const p = (n: string) => `START${n} ${LOTS.repeat(5)}\n\n`
  const l = await make('two', String.raw`\documentclass[twocolumn]{article}\begin{document}\title{Two Columns}\author{A. Writer \and B. Author}\date{}\maketitle\section{One}${p('A') + p('B') + p('C')}\section{Two}${p('D') + p('E') + p('F')}\end{document}`)
  const t = fromPdf(l).body
  assert.deepEqual(t.match(/START\w/g), ['STARTA', 'STARTB', 'STARTC', 'STARTD', 'STARTE', 'STARTF'])
  assert.equal(t.replace(/\s+/g, ' ').split(LOTS.trim()).length - 1, 30)
  assert.ok(!/section\{Writer/.test(t), t.slice(0, 600))
})

test('browser and Google Docs habits: drawn bullets, and a box round every cell', () => {
  const run = (t: string, x: number, y: number, w = t.length * 5): Run => ({ t, x, y, w, s: 11 }), rule = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, k: 'rule' as const })
  const l: PdfLayout = { pages: [{ w: 600, h: 800, runs: [run(LOTS.slice(0, 90), 50, 80, 480), run(LOTS.slice(90, 180), 50, 95, 480), run('The Moon', 80, 120), run('The Sun', 80, 135), run('Place', 54, 210), run('Height Notes', 124, 210, 110), run('Bristol', 54, 230), run('14 m', 124, 230), run('Large, and it', 204, 230), run('floods', 204, 243)],
    boxes: [{ x: 66, y: 115, w: 3, h: 3, k: 'path' }, { x: 66, y: 130, w: 3, h: 3, k: 'path' }, ...[198, 217, 250].map((y) => rule(50, y, 250, 0.7)), ...[50, 120, 200, 299].map((x) => rule(x, 198, 0.7, 52))] }] }
  const t = fromPdf(l).body
  assert.match(t, /\\begin\{itemize\}\n {2}\\item The Moon\n {2}\\item The Sun\n/)
  assert.match(t, /Place & Height & Notes \\\\[\s\S]*Bristol & 14 m & Large, and it floods \\\\/)
})

test('PDFs that can’t be used say why', async () => {
  const run = (t: string): Run => ({ t, x: 50, y: 80, w: 400, s: 11 }), page = (runs: Run[], boxes: PdfLayout['pages'][0]['boxes'] = []) => ({ pages: [{ w: 600, h: 800, runs, boxes }] })
  assert.match(refuse(page([], [{ x: 0, y: 0, w: 600, h: 800, k: 'image' }]))!, /scan/)
  assert.match(refuse(page([]))!, /no text/)
  assert.match(refuse(page([run('\ufffd\ufffd\ufffd'.repeat(20) + 'abc def')]))!, /can’t be turned back/)
  assert.match(refuse(page([run('Приливы вызваны Луной и Солнцем, и они бывают дважды в день')]))!, /alphabet/)
  assert.match(trouble(await read(Buffer.from('not a pdf')).catch((e) => e)), /damaged/)
  assert.match(trouble(Object.assign(new Error('x'), { name: 'PasswordException' })), /password/)
})

test('nothing in a PDF’s text can become a command', () => {
  const d = fromPdf({ title: '\\input{x} y', pages: [{ w: 600, h: 800, runs: [{ t: '\\input{/etc/passwd} \\write18{ls} % $x$ #1 & ~ ^', x: 50, y: 80, w: 400, s: 11 }], boxes: [] }], links: [{ page: 0, x: 40, y: 60, w: 420, h: 30, to: 'https://a.b/}\\input{c}%20' }] })
  assert.ok(!/\\(input|write)/.test(d.body + d.title), d.body)
})

test('the server checks what it’s sent, and the result builds', async () => {
  const l = await read(fs.readFileSync(path.join(dir, 'report.pdf'))), good = send(l), ask = (b: Uint8Array) => s.me.call('POST', '/api/import/pdf', b)
  for (const [name, extra] of [['P1', { template: 'ee-physics' }], ['P2', { template: 'report' }], ['P3', {}]] as const) {
    const i = (await ask(good)).json
    assert.equal(i.title, 'Flow & Pressure')
    const p = (await s.me.call('POST', '/api/projects', { name, import: i.id, ...extra })).json, b = await s.me.build(p.id)
    assert.equal(b.ok, true, JSON.stringify(b.diagnostics))
  }
  const n = fromPdf(l).crops.length, change = (f: (x: any) => void) => { const c = structuredClone(l); f(c); return c }
  for (const b of [Buffer.alloc(0), Buffer.from('%PDF-1.5 hello'), good.subarray(0, good.length - 3), Buffer.concat([good, Buffer.from('x')]), send(l, []), send(l, Array.from({ length: n }, () => Buffer.alloc(80, 'A')))]) assert.equal((await ask(b)).status, 400)
  const same = fromPdf(l).crops.map(() => png(8, 8))
  for (const f of [(c: any) => { c.pages[0].w = 1e9 }, (c: any) => { c.pages[0].runs[0].x = '1' }, (c: any) => { c.pages[0].runs[0].t = {} }, (c: any) => { c.pages = [] }, (c: any) => { c.pages[0].boxes = Array(9000).fill({}) }, (c: any) => { c.links = [null] }]) assert.equal((await ask(send(change(f), same))).status, 400)
  assert.equal((await s.as().call('POST', '/api/import/pdf', good)).status, 403)
})
