// Building: the page follows what's typed, and nothing odd in the document, the sources or the computer stops it for long.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test, { after, afterEach, before } from 'node:test'
import zlib from 'node:zlib'
import { findTool } from '../server/config.ts'
import { Builder, PATIENCE } from '../server/compile.ts'
import { forward, lineSpacing, parseSynctex, plainSpacing } from '../server/synctex.ts'
import { files, TEMPLATES } from '../shared/ib.ts'
import { MORE } from '../shared/templates.ts'
import { start, until } from './help.ts'

let s: Awaited<ReturnType<typeof start>>, n = 0
before(async () => { s = await start(5610) })
after(() => s.stop())
const opened = new Set<() => void>()
afterEach(() => opened.forEach((end) => end()))

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const doc = (body: string, pre = '', opt = '') => `\\documentclass${opt}{article}\n${pre}\n\\begin{document}\n${body}\n\\end{document}\n`
/** The words in a PDF made by pdfTeX, with the gaps between letters taken out. */
const words = (pdf: Buffer) => {
  let out = ''
  for (let i = 0; (i = pdf.indexOf('stream\n', i)) >= 0; i += 7) {
    if (pdf.subarray(i - 3, i).toString() === 'end') continue
    try { const x = zlib.inflateSync(pdf.subarray(i + 7)).toString('latin1'); if (/\bBT\b/.test(x) && x.includes('TJ')) out += x + '\n' } catch { /* a picture */ }
  }
  return [...out.matchAll(/\[((?:\((?:\\.|[^\\)])*\)|[-\d.\s])*)\]\s*TJ/g)].map((m) => m[1].replace(/\)([-\d.\s]+)\(/g, (_a, k) => (+k < -200 ? ' ' : '')).replace(/^\(|\)$/g, '')).join('\n')
}
/** Opens a document the way the app does: somebody is looking at it, and typing in it. */
async function open(all: Record<string, string | Buffer>, root = 'main.tex') {
  const dir = path.join(s.dir, `doc ${++n}`); fs.mkdirSync(dir)
  for (const [f, t] of Object.entries(all)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t) }
  const id = (await s.me.call('POST', '/api/projects', { dir })).json.id as string, e = s.me.events(id); await e.open()
  const text = await s.me.type(id, root)
  const end = () => { if (opened.delete(end)) { text.end(); e.end() } }; opened.add(end)
  const builds = () => e.seen.filter((m) => m.type === 'build').map((m) => m.info)
  const page = async () => { const r = await s.me.call('GET', `/api/p/${id}/pdf?root=${root}`); return r.status === 200 ? words(r.body) : '' }
  return {
    dir, id, e, builds, page, file: (f: string) => path.join(dir, f),
    look: () => e.ws.send(JSON.stringify({ type: 'root', root })),
    /** Waits until a build that began after now, and everything it set off, is over. */
    settled: async (what: string, ms = 40_000) => { const from = e.seen.length; await until(() => e.seen.slice(from).some((m) => m.type === 'build' && !m.info.held), what, ms); return builds().at(-1) },
    shows: (re: RegExp, ms = 40_000) => until(async () => re.test(await page()), `the page to show ${re}`, ms),
    swap: (a: string, b: string) => { const at = text.text.toString().indexOf(a); assert.ok(at >= 0, a); text.text.doc!.transact(() => { text.text.delete(at, a.length); text.text.insert(at, b) }) },
    bib: async (t: string) => assert.equal((await s.me.call('PUT', `/api/p/${id}/upload?path=refs.bib`, Buffer.from(t))).status, 200),
    end,
  }
}
const running = (what: string) => execFileSync('ps', ['-axo', 'pid=,command=']).toString().split('\n').filter((l) => l.includes(what) && !l.includes('ps -axo'))
const BOOK = (title: string, key = 'k') => `@book{${key}, author={Ann Lee}, title={${title}}, year={2001}, publisher={P}}\n`

test('the PDF beside the .tex follows plain typing, without being written on every keystroke', { timeout: 120_000 }, async () => {
  const d = await open({ 'main.tex': doc('Start here.') }); d.look()
  await until(() => fs.existsSync(d.file('main.pdf')), 'main.pdf')
  await wait(4000)
  let writes = 0, was = fs.statSync(d.file('main.pdf')).mtimeMs
  const watch = setInterval(() => { const now = fs.statSync(d.file('main.pdf')).mtimeMs; if (now !== was) { writes++; was = now } }, 50).unref()
  for (let i = 0; i < 12; i++) { d.swap('here', `more${i} here`); await wait(400) }
  const during = writes
  await until(() => /more11/.test(words(fs.readFileSync(d.file('main.pdf')))), 'main.pdf to catch up', 15_000)
  clearInterval(watch)
  assert.ok(during <= 1, `written ${during} times in five seconds of typing`)
  d.end()
})
test('a PDF that something else made is never written over, and one waiting to be saved is saved on the way out', { timeout: 120_000 }, async () => {
  const own = Buffer.from('%PDF-1.7\n1 0 obj <</Producer (Microsoft Word)>> endobj\n%%EOF\n')
  const a = await open({ 'main.tex': doc('Mine.'), 'main.pdf': own }); a.look()
  await until(() => a.builds().some((b) => b.kind === 'full' && b.ok), 'the full build')
  a.swap('Mine', 'Changed'); await a.shows(/Changed/); await wait(4000)
  assert.ok(fs.readFileSync(a.file('main.pdf')).equals(own), 'somebody’s own PDF was written over'); a.end()
  const b = await open({ 'main.tex': doc('First words.') }); b.look()
  await until(() => fs.existsSync(b.file('main.pdf')), 'main.pdf'); await wait(3500)
  b.swap('First', 'Last'); await b.shows(/Last/)
  await s.me.call('POST', `/api/p/${b.id}/forget`)
  assert.match(words(fs.readFileSync(b.file('main.pdf'))), /Last/); b.end()
  for (const engine of ['xelatex', 'lualatex']) if (findTool(engine)) {
    const c = await open({ 'main.tex': `% !TEX program = ${engine}\n${doc('Before.')}` }); c.look()
    await until(() => fs.existsSync(c.file('main.pdf')), `${engine} to finish`, 60_000); await wait(3000)
    const was = fs.readFileSync(c.file('main.pdf')); c.swap('Before', 'Afterwards it is longer')
    await until(() => !fs.readFileSync(c.file('main.pdf')).equals(was), `main.pdf from ${engine} to be replaced`); c.end()
  }
})

test('changing a source changes the page, and a source can be added after it’s cited', { timeout: 180_000 }, async () => {
  for (const [pre, end] of [['\\usepackage{biblatex}\\addbibresource{refs.bib}', '\\printbibliography'], ['', '\\bibliographystyle{plain}\\bibliography{refs}']]) {
    const d = await open({ 'main.tex': doc(`See \\cite{k}.\n\n${end}`, pre), 'refs.bib': BOOK('Waves') }); d.look()
    await d.shows(/Waves/)
    await d.bib(BOOK('Tides')); await d.shows(/Tides/)
    d.swap('See', 'See \\cite{later} and'); await wait(3000)
    await d.bib(BOOK('Tides') + BOOK('Currents', 'later')); await d.shows(/Currents/)
    await until(() => d.builds().at(-1).diagnostics.length === 0, 'the warnings to go')
    d.end()
  }
  // A document without sources has nothing to do when one changes.
  const d = await open({ 'main.tex': doc('Plain.'), 'refs.bib': BOOK('Waves') }); d.look()
  await until(() => d.builds().some((b) => b.kind === 'full'), 'the full build'); await wait(1500)
  const had = d.e.seen.filter((m) => m.type === 'building').length; await d.bib(BOOK('Tides')); await wait(2500)
  assert.equal(d.e.seen.filter((m) => m.type === 'building').length, had); d.end()
})

const LOOP = '\\renewcommand{\\epsilon}{\\epsilon}$\\epsilon$'
/** Keeps TeX busy for a while without it printing anything. */
const SLOW = '\\newcount\\n\\newcount\\m\\def\\slow#1{\\m=0 \\loop\\ifnum\\m<#1 \\advance\\m by 1 {\\n=0 \\loop\\ifnum\\n<400000 \\advance\\n by 1 \\repeat}\\repeat}'
test('an endless loop is dropped once it’s been put right, whether it says nothing, prints or makes pages', { timeout: 180_000 }, async () => {
  const d = await open({ 'main.tex': doc('Hello there.') }); d.look()
  await until(() => d.builds().some((b) => b.kind === 'full'), 'the first build'); await d.shows(/Hello/)
  for (const [i, loop] of [LOOP, '\\def\\x{\\typeout{again}\\x}\\x', '\\def\\x{\\null\\newpage\\x}\\x'].entries()) {
    d.swap('there', `there ${loop}`); await wait(3000)
    const t = Date.now(); d.swap(loop, `mended${i}`); await d.shows(new RegExp(`mended${i}`), 30_000)
    assert.ok(Date.now() - t < 25_000, `${loop} took ${Date.now() - t} ms`)
    assert.ok(!d.builds().some((b) => b.diagnostics.some((x: any) => /too long/.test(x.message))), 'nothing is said about the one that was dropped')
  }
  d.end()
})
test('nothing keeps running after Photon is closed', { timeout: 60_000 }, async () => {
  const d = await open({ 'main.tex': doc('Hello there.') }); d.look(); await d.shows(/Hello/)
  const live = await (s.app as any).live.get(d.id), cache = (live.builder('main.tex') as any).cache as string
  d.swap('there', `there ${LOOP}`); await until(() => running(cache).length, 'the loop to start')
  await wait(1000); await live.stop(); await wait(500)
  assert.deepEqual(running(cache), []); d.end()
})
test('a slow document is left to finish, however much is typed meanwhile', { timeout: 180_000 }, async () => {
  const usual = { ...PATIENCE }
  try {
    // A picture that takes a while in silence, and then many pages, all in the very first build.
    const d = await open({ 'main.tex': doc(`First. \\slow{130}\n\n${'\\slow{5}x\\newpage\n'.repeat(12)}`, SLOW) }); d.look()
    const first = (await until(() => d.e.seen.find((m) => m.type === 'building'), 'the build to begin')).id
    let over = false; void (async () => { for (let i = 0; !over && opened.size; i++) { d.swap('First', `First${i}`); await wait(500) } })()
    await until(() => d.builds().length, 'a page', 90_000); over = true
    assert.equal(d.builds()[0].id, first, 'the first build was stopped'); assert.ok(d.builds()[0].hasPdf); d.end()
    // What counts is how long TeX says nothing, not how long it takes altogether.
    PATIENCE.quiet = 4000
    const e = await open({ 'main.tex': doc('\\slow{4}x\\newpage\n'.repeat(25), SLOW) }); e.look()
    const b = await until(() => e.builds()[0], 'the long build', 90_000)
    assert.ok(b.ok && b.ms > 4500, JSON.stringify(b)); e.end()
    const f = await open({ 'main.tex': doc(LOOP) }); f.look()
    const c = await until(() => f.builds()[0], 'the loop to be stopped', 30_000)
    assert.match(c.diagnostics[0].message, /took too long/); const cache = (await (s.app as any).live.get(f.id)).builder('main.tex').cache as string
    await until(() => !running(cache).length, 'it to be left alone'); await wait(2500); assert.deepEqual(running(cache), [], 'it isn’t tried again by itself'); f.end()
  } finally { Object.assign(PATIENCE, usual) }
})

test('without latexmk, references, sources and the saved PDF still work', { timeout: 180_000 }, async () => {
  const bin = path.join(s.dir, 'bin'), was = { PATH: process.env.PATH, OWN: process.env.PHOTON_OWN_TEX }; fs.mkdirSync(bin)
  const tex = ['pdflatex', 'kpsewhich', 'bibtex', 'biber', 'makeindex'].map((t) => [t, findTool(t)!])
  const only = (out: string[] = []) => { fs.rmSync(bin, { recursive: true }); fs.mkdirSync(bin); for (const [t, p] of tex) if (!out.includes(t)) fs.symlinkSync(p, path.join(bin, t)) }
  try {
    process.env.PATH = `${bin}:/usr/bin:/bin`; process.env.PHOTON_OWN_TEX = '1'
    if (findTool('latexmk')) return // it's somewhere that can't be hidden
    const body = 'See \\cite{k} and page~\\pageref{end}.\\label{end}', full = (d: Awaited<ReturnType<typeof open>>) => until(() => d.builds().find((b) => b.kind === 'full'), 'the full build', 60_000)
    only()
    const a = await open({ 'main.tex': doc(`${body}\n\\bibliographystyle{plain}\\bibliography{refs}`), 'refs.bib': BOOK('Waves') }); a.look()
    const r = await full(a); assert.ok(r.ok); assert.deepEqual(r.diagnostics, []); assert.match(await a.page(), /Waves/); assert.match(await a.page(), /page 1/)
    await until(() => fs.existsSync(a.file('main.pdf')), 'main.pdf'); a.end()
    only(['biber'])
    const b = await open({ 'main.tex': doc(`${body}\n\\printbibliography`, '\\usepackage{biblatex}\\addbibresource{refs.bib}'), 'refs.bib': BOOK('Waves') }); b.look()
    assert.ok((await full(b)).diagnostics.some((x: any) => /Biber/.test(x.message) && x.line === 2), JSON.stringify(b.builds().at(-1))); b.end()
  } finally { process.env.PATH = was.PATH; if (was.OWN === undefined) delete process.env.PHOTON_OWN_TEX; else process.env.PHOTON_OWN_TEX = was.OWN }
})

test('a document can be called y = x^2 study, whatever it’s made from', { timeout: 120_000 }, async () => {
  for (const name of ['y = x^2 study', 'a ~ b $& 50% {x}']) {
    const p = (await s.me.call('POST', '/api/projects', { name })).json, b = await s.me.build(p.id)
    assert.deepEqual([b.ok, b.diagnostics], [true, []], name)
  }
  for (const t of ['essay', 'report']) { const p = (await s.me.call('POST', '/api/projects', { name: `${t} x^2 ~ 1`, template: t })).json, b = await s.me.build(p.id); assert.ok(b.ok, JSON.stringify(b.diagnostics)) }
  const title = 'q\\textasciicircum{}2 \\textasciitilde{} 1 \\% \\{a\\}', main = (f: Record<string, string>) => Object.values(f).join('\n')
  for (const m of MORE) { const f = main(m.make('q^2 ~ 1 % {a}')); assert.ok(!/q\^2/.test(f), m.id); if (f.includes('q\\text')) assert.ok(f.includes(title), m.id) }
  for (const t of TEMPLATES) assert.ok(!/q\^2/.test(main(files(t, 'q^2 ~ 1'))), t.id)
})

test('the live preview knows how far apart the lines are', { timeout: 120_000 }, async () => {
  const dir = path.join(s.dir, 'lines'); fs.mkdirSync(dir)
  const long = 'Short paragraph with a few (words) to go over the end of the line and then on to another, so that there are at least two lines in it.', near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 0.3, `${what}: ${a.toFixed(2)}, not ${b}`)
  const many = `\\section{One}\n${long}\n\nOne line.\n\n\\subsection{Two}\nOne more\\footnote{${long} ${long}}.\n\n\\begin{equation}a=\\frac{b}{c}\\end{equation}\n\n${long}`
  const skips = 'One line.\n\nTwo lines.\n\nThree lines.\n\nFour lines.', P = 72 / 72.27
  for (const [what, src, want] of [
    ['10 pt', doc(many), 12], ['11 pt', doc(many, '', '[11pt]'), 13.6], ['12 pt', doc(many, '', '[12pt]'), 14.5],
    ['double', doc(many, '\\usepackage{setspace}\\doublespacing', '[12pt]'), 24], ['one and a half', doc(many, '\\usepackage{setspace}\n\\onehalfspacing', '[11pt]'), 16.5],
    ['gaps between paragraphs', doc(skips, '\\usepackage[skip=10pt]{parskip}', '[11pt]'), 13.6],
    ['one line at 10 pt', doc('One line.'), 12], ['one line at 11 pt', doc('One line.', '', '[a4paper, 11pt]'), 13.6], ['one line at 12 pt', doc('One line.', '', '[12pt]'), 14.5], ['one double-spaced line', doc('One line.', '\\usepackage[doublespacing]{setspace}', '[12pt]'), 24],
    ['tall maths in a line', doc(`${'word '.repeat(22)}$\\displaystyle\\frac{a}{b}$ ${'word '.repeat(12)}`), 12], ['a quotation', doc(`\\begin{quote}${long}\\end{quote}`, '', '[11pt]'), 13.6],
    ['one line and a long footnote', doc(`One line.\n\nMore\\footnote{${`${long} `.repeat(6)}}`, '', '[12pt]'), 14.5], ['one line and program code', doc(`One line.\n\\begin{lstlisting}[basicstyle=\\small]\n${'x = 1\n'.repeat(20)}\\end{lstlisting}`, '\\usepackage{listings}', '[11pt]'), 13.6],
    ['a spacing of its own', doc(`One line.\n\n${long}`, '\\AtBeginDocument{\\fontsize{11}{19}\\selectfont}'), 19],
  ] as const) {
    fs.writeFileSync(path.join(dir, 'a.tex'), src); execFileSync(findTool('pdflatex')!, ['-synctex=1', '-interaction=batchmode', 'a.tex'], { cwd: dir })
    const map = parseSynctex(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'a.synctex.gz'))).toString()), at = src.split('\n').findIndex((l) => /^(One|word|\\begin\{quote)/.test(l)) + 1
    Object.assign(map, { spacing: lineSpacing(src), plain: plainSpacing(src) })
    near(forward(map, path.join(dir, 'a.tex'), at, at)!.leading, want * P, what)
  }
  for (const [src, want] of [['\\documentclass[12pt]{article}\n% \\doublespacing\n\\begin{document}', 14.5], ['\\documentclass{beamer}\n\\begin{document}', 13.6], ['\\documentclass[11pt]{article}\\linespread{1.5}\\begin{document}', 20.4], ['', 12]] as const) near(lineSpacing(src), want * P, src)
  // And in the app, where the page is built from a shortcut that leaves out the preamble.
  const d = await open({ 'main.tex': doc('One line.', '\\usepackage{setspace}\n\\doublespacing', '[12pt]') }); d.look(); await d.shows(/One/)
  for (let i = 0; i < 3; i++) { d.swap('One', 'One more'); await d.shows(new RegExp(`One${' more'.repeat(i + 1)}`)) }
  near((await s.me.call('GET', `/api/p/${d.id}/forward?root=main.tex&path=main.tex&from=5`)).json.rect.leading, 24 * P, 'in the app'); d.end()
})

test('a document that stops using a package starts again from clean files by itself', { timeout: 300_000 }, async () => {
  const bibs: Record<string, [string, string, RegExp]> = {
    biblatex: ['\\usepackage{biblatex}\\addbibresource{refs.bib}', '\\printbibliography', /see \[1\]/], natbib: ['\\usepackage{natbib}', '\\bibliographystyle{plainnat}\\bibliography{refs}', /see Lee \[2001\]/],
    hyperref: ['\\usepackage{hyperref}', '\\bibliographystyle{plain}\\bibliography{refs}', /see \[1\]/], cleveref: ['\\usepackage{cleveref}', '\\cref{one}\\bibliographystyle{plain}\\bibliography{refs}', /see \[1\]/],
    none: ['', '\\bibliographystyle{plain}\\bibliography{refs}', /see \[1\]/],
  }
  const src = (k: string, cls = 'article') => doc(`\\section{One}\\label{one}\nPart \\ref{one}, see \\cite{k}.\n\n${bibs[k][1]}`, bibs[k][0]).replace('{article}', `{${cls}}`)
  const d = await open({ 'main.tex': src('biblatex'), 'refs.bib': BOOK('Waves') }); d.look()
  let was = 'biblatex'; await d.shows(bibs.biblatex[2])
  for (const k of ['none', 'natbib', 'hyperref', 'biblatex', 'natbib', 'none', 'cleveref', 'biblatex', 'hyperref', 'none', 'beamer', 'none']) {
    const from = d.e.seen.length, id = d.builds().at(-1).id, text = k === 'beamer' ? '\\documentclass{beamer}\n\n\\begin{document}\n\\section{One}\n\\begin{frame}See \\cite{k}.\\end{frame}\n\\begin{frame}\\bibliographystyle{plain}\\bibliography{refs}\\end{frame}\n\\end{document}\n' : src(k)
    fs.writeFileSync(d.file('main.tex'), text) // replaced on disk
    let bad = ''
    await until(async () => { const p = await d.page(); if (/mdfivesum|nty.global|\[\?\]|12001/.test(p)) bad = p; return d.builds().length && d.e.seen.slice(from).some((m) => m.type === 'build' && m.info.kind === 'full' && m.info.ok && m.info.id > id) }, `${was} to become ${k}`, 60_000)
    const made = d.e.seen.slice(from).filter((m) => m.type === 'build').map((m) => m.info)
    assert.deepEqual(made.flatMap((b) => b.diagnostics.filter((x: any) => x.severity === 'error')), [], `${was} to ${k}`)
    assert.equal(bad, '', `${was} to ${k} showed a broken page`)
    if (k !== 'beamer') assert.match(await d.page(), bibs[k][2], `${was} to ${k}`)
    was = k
  }
  // Only the line is deleted, and \printbibliography is still there: one real mistake to mention, nothing about files the writer has never seen.
  fs.writeFileSync(d.file('main.tex'), src('biblatex')); await until(() => /\[1\]/.test(JSON.stringify(d.builds().at(-1))) || d.builds().at(-1).kind === 'full', 'biblatex again'); await d.shows(/Ann/); await wait(2000)
  const from = d.e.seen.length; d.swap(bibs.biblatex[0], '')
  await until(() => d.e.seen.slice(from).some((m) => m.type === 'build' && !m.info.held), 'the mistake to be shown')
  const said = d.builds().at(-1).diagnostics.filter((x: any) => x.severity === 'error')
  assert.deepEqual(said.map((x: any) => x.cmd), ['\\printbibliography'], JSON.stringify(said)); d.end()
})
test('a mistake in a heading doesn’t cost the references', { timeout: 120_000 }, async () => {
  const d = await open({ 'main.tex': doc('\\tableofcontents\n\\section{One}\\label{a}\nPart \\ref{b}.\n\\section{Two}\\label{b}\nEnd.') }); d.look()
  await d.shows(/Part 2/)
  for (const bad of ['\\nope', '\\nope Two', '\\nopes Two']) {
    d.swap('{Two', `{${bad}`); await until(() => d.builds().at(-1)?.ok === false && !d.builds().at(-1).held, 'the mistake to be shown')
    assert.ok(d.builds().at(-1).diagnostics.every((x: any) => !x.inside), 'only the heading is to blame')
    const from = d.e.seen.length; d.swap(`{${bad}`, '{Two')
    const b = await until(() => d.e.seen.slice(from).find((m) => m.type === 'build' && m.info.ok), 'the page after it’s put right'); assert.ok(b); assert.match(await d.page(), /Part 2/)
  }
  d.end()
})

test('a PDF is never left half written, notes made in it are kept, and closing early still saves the last page', { timeout: 120_000 }, async () => {
  const d = await open({ 'main.tex': doc('Start.', SLOW) }); d.look()
  await until(() => fs.existsSync(d.file('main.pdf')), 'main.pdf'); await wait(3000)
  // A new heading asks for a full build, and the document is closed before that's over.
  d.swap('Start', 'Changed \\slow{30}\\section{New}'); await d.shows(/Changed/); await wait(3200)
  await s.me.call('POST', `/api/p/${d.id}/forget`); d.end()
  const whole = fs.readFileSync(d.file('main.pdf')); assert.match(words(whole), /Changed/)
  assert.deepEqual(fs.readdirSync(d.dir).sort(), ['main.pdf', 'main.tex'])
  fs.writeFileSync(d.file('main.tex'), doc('Later.'))
  for (const [what, had, stays] of [['cut short', whole.subarray(0, 3000), false], ['empty', Buffer.alloc(0), false], ['with a note added', Buffer.concat([whole, Buffer.from('\n9 0 obj <</Type /Annot /Contents (Check this)>> endobj\nstartxref\n1\n%%EOF\n')]), true]] as const) {
    fs.writeFileSync(d.file('main.pdf'), had)
    const id = (await s.me.call('POST', '/api/projects', { dir: d.dir })).json.id, e = s.me.events(id); await e.open(); e.ws.send(JSON.stringify({ type: 'root', root: 'main.tex' }))
    await until(() => e.seen.some((m) => m.type === 'build' && m.info.kind === 'full' && m.info.ok), 'the full build'); await wait(3500)
    const now = fs.readFileSync(d.file('main.pdf')); assert.equal(now.equals(had), stays, what); if (!stays) assert.match(words(now), /Later/, what)
    await s.me.call('POST', `/api/p/${id}/forget`); e.end()
  }
})
test('a mistake in a source doesn’t turn the citations into question marks at the next letter', { timeout: 180_000 }, async () => {
  for (const [pre, end] of [['', '\\bibliographystyle{plain}\\bibliography{refs}'], ['\\usepackage{biblatex}\\addbibresource{refs.bib}', '\\printbibliography']]) {
    const d = await open({ 'main.tex': doc(`See \\cite{k}.\n\n${end}`, pre), 'refs.bib': BOOK('Tides & Sea') }); d.look()
    await until(() => d.builds().some((b) => b.kind === 'full' && !b.ok), 'the mistake to be found', 60_000); await d.shows(/Tides/); await wait(2500)
    const from = d.builds().length; d.swap('See', 'Seen'); await d.shows(/Seen/); await wait(3500)
    assert.match(await d.page(), /Seen \[1\]/); assert.ok(d.builds().slice(from).every((b) => b.diagnostics.some((x: any) => /Misplaced/.test(x.message))), 'the mistake is still there, so it’s still listed')
    assert.ok(!fs.existsSync(d.file('main.pdf')), 'a page with a mistake isn’t saved')
    await d.bib(BOOK('Tides & Sea') + BOOK('Waves', 'later')); d.swap('Seen', 'Seen \\cite{later} and'); await d.shows(/Seen \[2\]/); await d.shows(/Waves/)
    await d.bib(BOOK('Tides') + BOOK('Waves', 'later')); await until(() => d.builds().at(-1).ok && d.builds().at(-1).kind === 'full', 'it to be put right'); assert.match(await d.page(), /\[2\]/); d.end()
  }
})
test('a full build that had to wait for another document still comes, whatever is typed meanwhile', { timeout: 120_000 }, async () => {
  const a = await open({ 'main.tex': doc('Big \\label{x}\\slow{70}.', SLOW) }); a.look(); await until(() => a.builds().length, 'the big one', 60_000); await wait(1600)
  const b = await open({ 'main.tex': doc('Hi \\ref{y}.\\label{y}') }); b.look(); await until(() => b.builds().length, 'the small one'); await wait(1600)
  b.swap('Hi', 'Hello'); await b.shows(/Hello/); await wait(1600)
  assert.ok(!a.builds().some((x) => x.kind === 'full'), 'too quick to say anything')
  await until(() => b.builds().some((x) => x.kind === 'full'), 'its full build', 60_000); await until(() => fs.existsSync(b.file('main.pdf')), 'main.pdf'); a.end(); b.end()
})
test('a build isn’t given up on because the computer slept or Photon was busy', { timeout: 90_000 }, async () => {
  const usual = { ...PATIENCE }
  try {
    PATIENCE.quiet = 2500
    const d = await open({ 'main.tex': doc('\\slow{3}x\\newpage\n'.repeat(40), SLOW) }); d.look(); await until(() => d.e.seen.some((m) => m.type === 'building'), 'the build to begin'); await wait(1500)
    await new Promise<void>((r) => fs.stat(s.dir, () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3500); r() }))
    assert.deepEqual((await until(() => d.builds()[0], 'the page', 60_000)).diagnostics, []); d.end()
  } finally { Object.assign(PATIENCE, usual) }
})
test('starting clean is only for a document that needs it, and never shows half-finished numbers', { timeout: 180_000 }, async (t) => {
  const passes = t.mock.method(Builder.prototype as any, 'pass')
  for (const [pre, end, most] of [['\\usepackage{biblatex}\\addbibresource{refs.bib}', '\\cite{k}\\printbibliography', 1], ['\\usepackage{hyperref}', '\\nope', 2]] as const) {
    const had = passes.mock.callCount(), d = await open({ 'main.tex': doc(`\\section{A}\\label{a}\nPart \\ref{a}.\n${end}`, pre), 'refs.bib': BOOK('Waves') }); let first = 0
    d.e.ws.on('message', (m) => { if (!first && JSON.parse(String(m)).type === 'build') first = passes.mock.callCount() - had }); d.look()
    await until(() => first, 'the first page', 60_000); assert.ok(first <= most, `${first} passes before the first page with ${pre}`); d.end()
  }
  const pre = '\\usepackage{biblatex}', d = await open({ 'main.tex': doc(`\\tableofcontents\n\\section{One}\nIntro. Part \\ref{two}.\n${'Words go here and there to fill. '.repeat(3000)}\n\\section{Two}\\label{two}`, pre) }); d.look()
  await until(() => d.builds().some((b) => b.kind === 'full'), 'the full build', 60_000); await wait(1500)
  const shown = new Set<string>(); let over = false
  const look = (async () => { while (!over) { shown.add((await d.page()).slice(0, 200)); await wait(30) } })()
  d.swap(pre, ''); for (let i = 0; i < 25; i++) { await wait(200); d.swap('Intro', `Intro${i}`) }
  await until(async () => /Intro24/.test(await d.page()), 'the page to catch up'); over = true; await look
  assert.deepEqual([...shown].filter((p) => p.includes('??') || !/Two[^]*One/.test(p)), []); d.end()
})
test('the page goes on following what’s typed while a mistake is left for later, however long the document', { timeout: 120_000 }, async () => {
  const d = await open({ 'main.tex': doc('Intro \\nope\\slow{45}', SLOW) }); d.look(); await until(() => d.builds().some((b) => !b.held), 'the first page', 60_000); await wait(1000)
  const from = d.builds().length, id = d.builds().at(-1).id; let over = false
  void (async () => { for (let i = 0; !over && opened.size; i++) { d.swap('Intro', `Intro${i}`); await wait(300) } })()
  const b = await until(() => d.builds()[from], 'a page while typing', 60_000); over = true; assert.ok(b.id <= id + 2, `${b.id - id - 1} pages were skipped`); d.end()
})

test('sources in the folder above the document are found, with latexmk and without', { timeout: 120_000 }, async () => {
  for (const hand of ['', '1']) {
    if (hand) process.env.PHOTON_BY_HAND = hand
    try {
      const d = await open({ 'refs.bib': '@article{a,author={Ann Bee},title={Honey},journal={J},year={2001}}\n', 'report/main.tex': doc('Hi \\cite{a}.\n\\bibliographystyle{plain}\n\\bibliography{../refs}') }, 'report/main.tex')
      d.look(); await d.shows(/Honey/)
    } finally { delete process.env.PHOTON_BY_HAND }
  }
})
