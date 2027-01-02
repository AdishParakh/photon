// The parts students lean on that had been tried least: bringing documents in, the start screen, the lessons, search and downloads.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fromDocx, googleDoc } from '../server/docx.ts'
import { mathText } from '../server/omml.ts'
import { zip } from '../server/zip.ts'
import { findTool, toolEnv } from '../server/config.ts'
import { finds, shelfOf } from '../shared/find.ts'
import { formatDoc } from '../shared/format.ts'
import { plain, TEMPLATES } from '../shared/ib.ts'
import { fromPdf } from '../shared/pdf.ts'
import { fill, MORE } from '../shared/templates.ts'
import { LESSONS, START, uncommented, type Seen } from '../shared/lessons.ts'
import { lookup, page } from '../server/lookup.ts'
import type { Project } from '../server/project.ts'
import { interpreters } from '../server/python.ts'
import { start, until } from './help.ts'
import { png } from './sample-docx.ts'

// ---------- Word files ----------
const NS = 'xmlns:w="w" xmlns:m="m" xmlns:wp="wp" xmlns:a="a" xmlns:pic="pic" xmlns:r="r" xmlns:mc="mc" xmlns:wps="wps"'
const r = (t: string, f = '') => `<w:r><w:rPr>${f}</w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`, br = '<w:r><w:br/></w:r>'
const p = (x: string, s = '', more = '') => `<w:p><w:pPr>${s ? `<w:pStyle w:val="${s}"/>` : ''}${more}</w:pPr>${x}</w:p>`
const mr = (t: string, pr = '') => `<m:r><m:rPr>${pr}</m:rPr><m:t xml:space="preserve">${t}</m:t></m:r>`, M = (x: string) => `<m:oMath>${x}</m:oMath>`
const pic = (n: number) => `<w:r><w:drawing><wp:inline><wp:extent cx="3600000" cy="2400000"/><wp:docPr id="1"/><a:blip r:embed="rId${n}"/></wp:inline></w:drawing></w:r>`
const li = (t: string, id: number) => p(r(t), '', `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr>`)
const tc = (x: string) => `<w:tc>${x.startsWith('<') ? x : p(r(x))}</w:tc>`, tbl = (...rows: string[][]) => `<w:tbl>${rows.map((c) => `<w:tr>${c.map(tc).join('')}</w:tr>`).join('')}</w:tbl>`
const note = (i: number) => `<w:r><w:footnoteReference w:id="${i}"/></w:r>`
function word(body: string, media: Record<string, Buffer> = {}) {
  const f = (name: string, s: string | Buffer) => ({ path: name, data: Buffer.from(s as string), mtime: Date.now() }), style = (id: string, name: string, from = '') => `<w:style w:styleId="${id}"><w:name w:val="${name}"/>${from && `<w:basedOn w:val="${from}"/>`}</w:style>`
  const list = (id: number, fmt: string, mark: string) => `<w:abstractNum w:abstractNumId="${id}"><w:lvl w:ilvl="0"><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${mark}"/></w:lvl></w:abstractNum>`
  return fromDocx(zip([
    f('word/document.xml', `<w:document ${NS}><w:body>${body}</w:body></w:document>`),
    f('word/_rels/document.xml.rels', `<Relationships>${Object.keys(media).map((k, i) => `<Relationship Id="rId${i + 1}" Target="media/${k}"/>`).join('')}</Relationships>`),
    f('word/styles.xml', `<w:styles ${NS}>${style('Title', 'Title')}${style('Author', 'Author', 'Title')}${style('Caption', 'caption')}${style('Quote', 'Quote')}${style('Heading1', 'heading 1')}${style('Mine', 'Essay heading', 'Heading1')}</w:styles>`),
    f('word/numbering.xml', `<w:numbering ${NS}>${list(1, 'decimal', '%1.')}${list(2, 'bullet', '-')}${list(3, 'decimal', '[%1]')}${[1, 2, 3].map((i) => `<w:num w:numId="${i}"><w:abstractNumId w:val="${i}"/></w:num>`).join('')}</w:numbering>`),
    f('word/footnotes.xml', `<w:footnotes ${NS}>${[1, 2, 3].map((i) => `<w:footnote w:id="${i}">${p(r(`Note ${i}.`))}</w:footnote>`).join('')}</w:footnotes>`),
    ...Object.entries(media).map(([k, v]) => f(`word/media/${k}`, v)),
  ]))
}
/** Runs LaTeX on it as a new plain document, and hands back what went wrong. */
function latex(d: Awaited<ReturnType<typeof word>>): string[] {
  const tool = findTool('pdflatex'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-corner-'))
  try {
    for (const [f, x] of Object.entries({ ...plain('Mine', d), ...d.files })) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), x) }
    const out = tool ? spawnSync(tool, ['-interaction=nonstopmode', 'main.tex'], { cwd: dir, env: toolEnv(), timeout: 60_000 }).stdout.toString() : ''
    return out.split('\n').filter((l) => /^!|Float too large/.test(l))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

test('Word: brackets and stars at the start of a line or a table row, and pictures before line breaks, still build', async () => {
  const d = await word(p(r('Line') + br + r('[bracket]') + br + r('*star')) + p(r('Table 1. Ions')) + tbl(['Ion', 'Count'], ['[Na+]', '1'], ['*p', '2']) + p(pic(1) + br + br + r('Words after the picture.')), { 'a.png': png() })
  assert.deepEqual(latex(d), [])
  assert.match(d.body, /\{\}\[Na\+\] & 1/); assert.match(d.body, /^Words after the picture/m)
})
test('Word: what people type inside equations comes through', async () => {
  const d = await word(p(M(mr('sin\u2061x')) + r(' and ') + M(mr('H₂O+x²')) + r(' and ') + M(mr('x\u00a0')) + r(' end.')) + p(M(mr('f=x if x&gt;0 and y otherwise'))) + p(M(mr('T=25℃\u200b 中'))) + p(M(mr('a') + mr('when ', '<m:nor/>') + mr('b'))) + p(M(mr('R', '<m:scr m:val="double-struck"/><m:sty m:val="p"/>'))))
  assert.deepEqual(latex(d), [])
  for (const x of ['$\\sin x$', '$H_{2}O+x^{2}$', '$x$ end.', 'x~\\text{if}~x>0~\\text{and}~y~\\text{otherwise}', '\\text{when~}b', '\\mathbb{R}']) assert.ok(d.body.includes(x), `${x} is missing from\n${d.body}`)
  assert.equal(mathText('constant value'), '\\text{constant value}'); assert.equal(mathText('x^{2} if').includes('2 if'), false)
})
test('Word: an equation numbered Word’s own way, with #(1), gets a number that can be referred to', async () => {
  const d = await word(p(M(`<m:eqArr><m:e>${mr('E=mc#')}<m:d><m:e>${mr('1')}</m:e></m:d></m:e></m:eqArr>`)) + p(r('By Equation 1 it is.')))
  assert.match(d.body, /\\begin\{equation\}\n {2}E=mc\n {2}\\label\{eq:1\}/); assert.match(d.body, /Equation~\\eqref\{eq:1\}/)
})
test('Word: headings keep the numbers that are words, and a style of one’s own still makes a heading', async () => {
  const d = await word(p(r('Pendulums'), 'Title') + p(r('Sam Lee'), 'Author') + p(r('1. Aim'), 'Mine') + p(r('Text.')) + p(r('2 Method'), 'Mine') + p(r('2023 results'), 'Mine') + p(r('50 ways to go'), 'Mine') + p(r('Short.'), 'Quote'))
  assert.deepEqual([...d.body.matchAll(/\\section\{([^}]*)\}/g)].map((m) => m[1]), ['Aim', 'Method', '2023 results', '50 ways to go'])
  assert.match(d.body, /\\begin\{quote\}\nShort\./); assert.ok(!/Large/.test(d.body))
})
test('Word: text boxes, captions without a number, Symbol signs and pictures with odd endings aren’t lost', async () => {
  const words = `<w:txbxContent>${p(r('Words in a box.'))}</w:txbxContent>`, box = `<w:r><mc:AlternateContent><mc:Choice><w:drawing><wp:docPr id="9"/><wps:txbx>${words}</wps:txbx></w:drawing></mc:Choice><mc:Fallback><w:pict>${words}</w:pict></mc:Fallback></mc:AlternateContent></w:r>`
  const d = await word(p(r('Before.') + box) + p(pic(1)) + p(r('The set-up'), 'Caption') + p(`<w:r><w:sym w:font="Symbol" w:char="F044"/></w:r>` + r('x is 5') + `<w:r><w:sym w:font="Symbol" w:char="F0B0"/></w:r>` + r(', in Timișoara, 3‰.')), { 'a.jfif': png() })
  assert.equal(d.body.match(/Words in a box/g)?.length, 1)
  assert.match(d.body, /\\caption\{The set-up\}/); assert.match(d.body, /\$\\Delta\$x is 5\\textdegree\{\}, in Timișoara, 3‰/)
  assert.deepEqual(Object.keys(d.files), ['figures/figure-1.png']); assert.deepEqual(d.notes.filter((x) => /couldn/.test(x)), []); assert.deepEqual(latex(d), [])
})
test('Word: footnotes in tables and captions, and a table longer than a page', async () => {
  const d = await word(p(r('Table 1: Lengths') + note(1)) + tbl(['A', '<w:p>' + r('B') + note(2) + '</w:p>'], ['1', '2']) + p(r('Table 2: Times')) + tbl(['Trial', 'Time'], ...Array.from({ length: 70 }, (_, i) => [`Trial ${i + 1}`, '1'])) + p(r('See Table 2.')))
  assert.deepEqual(latex(d), [])
  assert.match(d.body, /\\begin\{longtable\}\{lc\}\n {4}\\caption\{Times\}\\label\{tab:2\} \\\\/); assert.match(d.body, /minipage[\s\S]*Note 2/); assert.match(d.body, /\\footnotetext\[\\value\{footnote\}\]\{Note 1\.\}/)
})
test('Word: a numbered list of sources keeps its numbers, and a link written as a field is still a link', async () => {
  const field = (k: string) => `<w:r><w:fldChar w:fldCharType="${k}"/></w:r>`
  const d = await word(p(r('1 Intro'), 'Heading1') + p(r('As shown [2], see ') + field('begin') + '<w:r><w:instrText> HYPERLINK "https://x.org/a" </w:instrText></w:r>' + field('separate') + r('this site') + field('end') + r('.')) + p(r('References'), 'Heading1') + li('Smith.', 3) + li('Jones.', 3))
  assert.match(d.body, /\\item\[\{\[1\]\}\] Smith\.\n\\item\[\{\[2\]\}\] Jones\./); assert.match(d.body, /\\href\{https:\/\/x\.org\/a\}\{this site\}\./)
  assert.deepEqual(latex(d), [])
})

test('Word: brackets after spaces, stacked subscripts, odd brackets, a root’s index and a first line in brackets still build', async () => {
  const eq = (x: string) => p(M(x)), e = (x: string) => `<m:e>${x}</m:e>`
  const d = await word(p(r('Line') + br + r(' [1] bracket') + br + r('  *star')) + eq(`<m:sSub>${e(mr('x₁'))}<m:sub>${mr('2')}</m:sub></m:sSub>`)
    + eq(`<m:d><m:dPr><m:begChr m:val="⟦"/><m:endChr m:val="⟧"/></m:dPr>${e(`<m:f><m:num>${mr('1')}</m:num><m:den>${mr('2')}</m:den></m:f>`)}</m:d>`)
    + eq(`<m:rad><m:deg>${mr('[n]')}</m:deg>${e(`<m:rad><m:deg>${mr('[m]')}</m:deg>${e(mr('x'))}</m:rad>`)}</m:rad>`) + eq(`<m:eqArr>${e(mr('[a]=1'))}${e(mr('[b]=2'))}</m:eqArr>`))
  assert.deepEqual(latex(d), []); assert.match(d.body, /\{\}\[a\]=1/)
  assert.equal(mathText('s = ut + at'), 's=ut+at'); assert.equal(mathText('x if y'), 'x~\\text{if}~y')
})
test('Word: a heading keeps its footnote, and only loses a number that was numbering', async () => {
  const h = (t: string, more = '') => p(r(t) + more, 'Heading1'), d = await word(h('1', '<w:r><w:tab/></w:r>' + r('Aim') + note(1)) + p(r('Text.')) + h('2', '<w:r><w:tab/></w:r>' + r('Method')) + h('2.1 Parts') + h('1.5 degrees of warming') + h('1 in 5 people') + h('V. Woolf') + p(r('1. milk')) + p(r('6. eggs')) + h('7 ways to win'))
  assert.deepEqual([...d.body.matchAll(/\\section(?:\[[^\]]*\])?\{([^\\}]*)/g)].map((m) => m[1]), ['Aim', 'Method', 'Parts', '1.5 degrees of warming', '1 in 5 people', 'V. Woolf', '7 ways to win'])
  assert.match(d.body, /\\section\[Aim\]\{Aim\\footnote\{Note 1\.\}\}/); assert.deepEqual(latex(d), [])
})
test('Word: a text box in a table, grouped pictures, notes in a long table and an empty list of sources lose nothing', async () => {
  const box = `<w:r><w:pict><w:txbxContent>${p(r('Words in a box.'))}</w:txbxContent></w:pict></w:r>`, cell = (x: string) => `<w:p>${x}</w:p>`
  const d = await word(p(r('Table 1: Lengths') + note(1)) + tbl(['A', cell(r('B') + note(2))], ...Array.from({ length: 40 }, (_, i) => [`${i}`, i ? '1' : cell(r('C') + note(3) + box)])) + p(pic(1).replace('</wp:inline>', '<a:blip r:embed="rId2"/></wp:inline>')) + p(r('References'), 'Heading1'), { 'a.png': png(), 'b.png': png() })
  assert.match(d.body, /C\\footnote\{Note 3\.\} Words in a box\./); assert.ok(d.notes.some((x) => x.startsWith('1 chart or drawing')))
  assert.match(d.body, /\\end\{longtable\}\n\\footnotetext\[\\numexpr\\value\{footnote\}-2\\relax\]\{Note 1\.\}\n\\footnotetext\[\\numexpr\\value\{footnote\}-1\\relax\]\{Note 2\.\}/)
  assert.ok(!d.body.includes('\\begin{list}')); assert.deepEqual(latex(d), [])
})

// ---------- templates ----------
test('a Word file with a table and a picture builds in every template that takes one', async () => {
  const d = await word(p(r('Intro'), 'Heading1') + p(r('Table 1. Ions')) + tbl(['Ion', 'Count'], ['Na', '1']) + p(pic(1)), { 'a.png': png() })
  for (const m of MORE.filter((x) => x.takes)) {
    const t = fill(m, 'Mine', m.options?.[1][0][0], d)['main.tex'].split('\\begin{document}')
    for (const x of ['booktabs', 'graphicx', 'amsmath', 'array']) assert.match(t[0], new RegExp(`\\\\usepackage(\\[[^\\]]*\\])?\\{[^}]*\\b${x}\\b`), `${m.id} has no ${x}`)
    assert.ok(t[1].includes('\\toprule') && t[1].includes('\\includegraphics'))
  }
})

// ---------- the lessons ----------
const seen = (body: string, more: Partial<Seen> = {}): Seen => ({ text: `\\begin{document}\n${body}\n\\end{document}`, ok: true, built: true, ix: { outline: [], labels: [], cites: [] }, ...more })
const step = (l: number, n: number) => (s: string, was = '', more: Partial<Seen> = {}) => LESSONS[l - 1].steps[n - 1].done(seen(s, more), seen(was).text)
test('lessons: right answers count however they’re written', () => {
  assert.ok(step(1, 1)(`${START} I like it.`)); assert.ok(step(1, 2)(`${START}\n\nÉl está aquí.`))
  assert.ok(step(1, 2)(`${START}\r\n\r\nA new one.`))
  assert.ok(step(2, 2)('A {\\bfseries bold} word.'))
  for (const x of ['\\begin{equation}T=1\\end{equation}', '\\section{method}\\begin{align}T&=1\\end{align}', '\\section{Method}x\\section{Method two}\\begin{equation}\\label{eq:a}T=1\\end{equation}']) assert.ok(step(4, 1)(x), x)
  for (const x of ['so $g=9.81$ here', 'so \\(f(x)\\) here', 'costs \\$5 and $x$']) assert.ok(step(4, 2)(x), x)
  const fig = (c: string, w = '') => `\\begin{figure}${c}\\includegraphics${w}{figures/pendulum.png}\\end{figure}`
  for (const x of ['\\caption{My pendulum}', '\\caption[short]{A \\textbf{bold} one}']) assert.ok(step(5, 1)(fig(x)), x)
  for (const x of ['0.5', '.5', '0.50']) assert.ok(step(5, 2)(fig('', `[width=${x}\\textwidth]`)), x)
  const ix = { outline: [], labels: [{ key: 'fig:a+(b', env: 'figure' }, { key: 'eq:mine', env: 'align' }], cites: [{ key: 'smith+20', number: 1 }] }
  assert.ok(step(6, 1)('\\cref{fig:a+(b,eq:mine}', '', { ix })); assert.ok(step(6, 2)('\\eqref{eq:mine}', '', { ix })); assert.ok(step(8, 1)('\\cite[p.~5]{smith+20}', '', { ix }))
  const table = (n: number, rule = 'hline') => `\\begin{table}\\caption{Lengths}\\begin{tabular}{lc}\\${rule} ${'1 & 2 \\\\ '.repeat(n)}\\end{tabular}\\end{table}`
  assert.ok(step(7, 1)(table(3))); assert.ok(step(7, 2)(table(4), table(3))); assert.ok(step(7, 2)(table(3, 'toprule'), table(2, 'toprule')))
})
test('lessons: wrong or unfinished answers don’t', () => {
  assert.ok(!step(1, 1)(START)); assert.ok(!step(1, 2)(`${START} Same paragraph, more words.`))
  const list = (...x: string[]) => `\\begin{itemize}${x.map((i) => `\n\\item ${i}`).join('')}\n\\end{itemize}`
  assert.ok(!step(3, 1)(list('First point', 'Second point'))); assert.ok(!step(3, 2)(list('string', 'bob', ''))); assert.ok(step(3, 2)(list('string', 'bob', 'ruler')))
  assert.ok(!step(4, 1)('\\begin{equation}\\label{eq:energy}E=mc^2\\end{equation}')); assert.ok(!step(4, 1)('\\begin{equation*}E=m\\end{equation*}')); assert.ok(!step(4, 2)('costs \\$5 and \\$6'))
  assert.ok(!step(4, 3)('\\begin{equation}T=1\\end{equation}', '\\begin{equation}T=1\\end{equation}')); assert.ok(step(4, 3)('\\begin{equation}T=2\\end{equation}', '\\begin{equation}T=1\\end{equation}'))
  assert.ok(!step(4, 3)('\\begin{equation}T = 1\\end{equation}', '\\begin{equation}T=1\\end{equation}'))
  const t = Date.now(); assert.ok(!step(4, 2)(`one $ and ${'then more words '.repeat(3000)}`)); assert.ok(Date.now() - t < 1000, 'a lone $ makes the lesson freeze the editor')
  assert.ok(!step(5, 1)('\\begin{figure}\\includegraphics{a.png}\\caption{A pendulum}\\end{figure}'))
  assert.ok(!step(7, 1)('\\begin{table}\\caption{Lengths}\\begin{tabular}{lc} & \\\\ & \\\\ & \\\\ & \\\\\\end{tabular}\\end{table}'))
  assert.ok(!step(9, 1)('', '', { built: undefined })); assert.ok(step(9, 1)('', '', { built: false })); assert.ok(!step(9, 2)('', '', { built: undefined }))
  assert.equal(uncommented('5\\% of it % a note'), '5\\% of it ')
})

// ---------- looking up a source ----------
test('a DOI, an arXiv number or an ISBN is understood however it was copied', async () => {
  const real = globalThis.fetch, asked: string[] = []
  globalThis.fetch = (async (u: URL) => { asked.push(String(u)); return new Response(/openlibrary/.test(String(u)) ? '{"ISBN:9780306406157":{"title":"B"}}' : '{"title":"A"}') }) as typeof fetch
  try {
    for (const [raw, want] of [
      ['10.1016/S0140-6736(97)11096-0', 'S0140-6736(97)11096-0'], ['10.1000/abc(12)', 'abc(12)'], ['(10.1000/abc)'.slice(1), 'abc'], ['https://doi.org/10.1000/abc(12).', 'abc(12)'], ['doi.org/10.1000/abc', 'abc'], ['https://www.doi.org/10.1000/abc', 'abc'], ['DOI: https://doi.org/10.1000/abc?x=1', 'abc'],
      ['10.1002/(SICI)1097-4636(199823)43:4<391::AID-JBM5>3.0.CO;2-I', '(SICI)1097-4636(199823)43:4<391::AID-JBM5>3.0.CO;2-I'], ['https://doi.org/10.1000/a%2Fb', 'a/b'], ['\u200b10.1000/abc', 'abc'],
    ]) { asked.length = 0; await lookup(raw, true); assert.equal(decodeURIComponent(asked[0]).replace(/^https:\/\/doi\.org\/10\.\d+\//, ''), want, raw) }
    for (const raw of ['arXiv:1706.03762v5 [cs.CL]', 'https://www.arxiv.org/abs/1706.03762', 'arxiv.org/pdf/1706.03762v2.pdf', 'https://arxiv.org/html/1706.03762v7']) { asked.length = 0; await lookup(raw, true); assert.equal(asked[0], 'https://doi.org/10.48550/arXiv.1706.03762', raw) }
    asked.length = 0; await lookup('hep-th/9901001', true); assert.equal(asked[0], 'https://doi.org/10.48550/arXiv.hep-th/9901001')
    for (const raw of ['978\u20110\u2011306\u201140615\u20117', 'ISBN 978–0–306–40615–7']) assert.equal((await lookup(raw, true)).fields.title, 'B', raw)
    globalThis.fetch = (async () => new Response(Buffer.from('<meta name=author content=Zo\xeb><title>Caf\xe9 culture</title>', 'latin1'), { headers: { 'content-type': 'text/html; charset=windows-1252' } })) as typeof fetch
    assert.deepEqual((({ title, author }) => [title, author])((await lookup('http://8.8.8.8/a.html', true)).fields), ['Café culture', 'Zoë'])
    assert.equal(page('<meta content="See /?name=Sam" name="author">').author, 'See /?name=Sam')
  } finally { globalThis.fetch = real }
})

// ---------- Python ----------
test('a Python that has since been deleted isn’t used to run scripts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-corner-')), gone = path.join(dir, 'gone/bin/python')
  try { assert.ok(!interpreters({ dir, meta: { python: gone } } as unknown as Project).includes(gone)) } finally { fs.rmSync(dir, { recursive: true }) }
})
test('a script that asks for typing says why it stopped', async () => {
  const s = await start(5710)
  try {
    const d = path.join(s.dir, 'projects', 'Plots & more'); fs.mkdirSync(`${d}/a b`, { recursive: true }); fs.writeFileSync(`${d}/main.tex`, ''); fs.writeFileSync(`${d}/a b/x.py`, 'n = input("Name? ")\n')
    const p = (await s.me.call('POST', '/api/projects', { dir: d })).json, ev = s.me.events(p.id); await ev.open()
    await s.me.call('POST', `/api/p/${p.id}/python`, { path: 'a b/x.py' })
    const end = await until(() => ev.seen.find((e) => e.type === 'py' && e.event === 'end'), 'the script to stop'); ev.end()
    assert.equal(end.code, 1); assert.match(ev.seen.filter((e) => e.event === 'out').map((e) => e.text).join(''), /Put the value in the script instead/)
  } finally { await s.stop() }
})

// ---------- names, links and search ----------
test('formatting a document with signs in its name leaves a title LaTeX can print', () => {
  const t = formatDoc('\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}', TEMPLATES[0], { name: 'x^2 ~ a\\b {c} & 50%' }).text
  assert.ok(t.includes('\\title{x\\textasciicircum{}2 \\textasciitilde{} a\\textbackslash{}b \\{c\\} \\& 50\\%}'), t.slice(0, 900))
})
test('Google Docs links work from a school account, and without the https', async () => {
  const real = globalThis.fetch, asked: string[] = [], id = 'a'.repeat(30)
  globalThis.fetch = (async (u: string) => { asked.push(String(u)); return new Response('ok', { headers: { 'content-type': 'application/octet-stream' } }) }) as typeof fetch
  try {
    for (const l of [`docs.google.com/document/d/${id}/edit`, ` https://docs.google.com/a/school.edu/document/d/${id}/edit?usp=sharing `, `https://docs.google.com/document/u/0/d/${id}/edit#heading=h.1`]) await googleDoc(l)
    assert.deepEqual(new Set(asked), new Set([`https://docs.google.com/document/d/${id}/export?format=docx`]))
  } finally { globalThis.fetch = real }
})
test('finding a document: any word order, accents or not, and the folders everybody has don’t count', () => {
  assert.ok(finds('Re\u0301sume\u0301 notes', 'notes résumé')); assert.ok(finds('Résumé', 'resume')); assert.ok(!finds('Waves', 'waves ia')); assert.ok(finds('Waves', ''))
  assert.deepEqual(shelfOf('/Users/sam/Documents/Photon Documents/Waves', '/Users/sam'), []); assert.deepEqual(shelfOf('C:\\Users\\sam\\School\\Physics\\ia', 'C:\\Users\\sam'), ['School', 'Physics'])
  assert.deepEqual(shelfOf('/Users/samantha/Physics/ia', '/Users/sam'), ['Users', 'samantha', 'Physics'])
})
test('PDF: a table row that starts with a bracket or a star still builds', () => {
  const run = (t: string, x: number, y: number, w = t.length * 5) => ({ t, x, y, w, s: 11 }), rule = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, k: 'rule' as const }), words = 'The period of a pendulum depends on how long it is, and hardly at all on how far it is pulled back.'
  const t = fromPdf({ pages: [{ w: 600, h: 800, runs: [run(words, 50, 80, 480), run(words, 50, 95, 480), run('Ion', 54, 210), run('Count', 124, 210), run('[Na+]', 54, 230), run('14', 124, 230), run('*star', 54, 243), run('15', 124, 243)], boxes: [...[198, 217, 250].map((y) => rule(50, y, 150, 0.7)), ...[50, 120, 199].map((x) => rule(x, 198, 0.7, 52))] }] }).body
  assert.match(t, /^\s*\{\}\[Na\+\]/m, t); assert.ok(!/^\s*[[*]/m.test(t), t)
})
