import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fromDocx, googleDoc, unzip } from '../server/docx.ts'
import { mathText, omml, xml } from '../server/omml.ts'
import { zip } from '../server/zip.ts'
import { formatDoc } from '../shared/format.ts'
import { files, findTemplate, TEMPLATES } from '../shared/ib.ts'
import { sample } from './sample-docx.ts'

const r = (t: string) => `<m:r><m:t>${t}</m:t></m:r>`
const tex = (x: string) => omml(xml(`<m:oMath>${x}</m:oMath>`).c[0])
test('equations', () => {
  assert.equal(tex(`<m:f><m:num>${r('a')}</m:num><m:den>${r('b')}</m:den></m:f>`), '\\frac{a}{b}')
  assert.equal(tex(`<m:rad><m:deg>${r('3')}</m:deg><m:e>${r('x')}</m:e></m:rad>`), '\\sqrt[3]{x}')
  assert.equal(tex(`<m:sSubSup><m:e>${r('v')}</m:e><m:sub>${r('0')}</m:sub><m:sup>${r('2')}</m:sup></m:sSubSup>`), 'v_{0}^{2}')
  assert.equal(tex(`<m:nary><m:naryPr><m:chr m:val="∫"/></m:naryPr><m:sub>${r('0')}</m:sub><m:sup>${r('∞')}</m:sup><m:e>${r('x')}</m:e></m:nary>`), '\\int_{0}^{\\infty} x')
  assert.equal(tex(`<m:acc><m:accPr><m:chr m:val="⃗"/></m:accPr><m:e>${r('F')}</m:e></m:acc>${r('=0')}`), '\\vec{F}=0')
  assert.equal(tex(`<m:func><m:fName><m:limLow><m:e>${r('lim')}</m:e><m:lim>${r('x→0')}</m:lim></m:limLow></m:fName><m:e>${r('f')}</m:e></m:func>`), '\\lim_{x\\rightarrow 0} f')
  assert.equal(tex(`<m:d><m:dPr><m:begChr m:val="{"/><m:endChr m:val=""/></m:dPr><m:e><m:eqArr><m:e>${r('a')}</m:e><m:e>${r('b')}</m:e></m:eqArr></m:e></m:d>`), '\\begin{cases}a \\\\ b\\end{cases}')
  assert.equal(mathText('𝑥≤𝜋').trim(), 'x\\leq \\pi')
  assert.match(tex(r('50% of {x}')), /50\\%.*\\\{x\\\}/)
})
test('a Word file laid out like a Google Docs export', async () => {
  const d = await fromDocx(sample())
  assert.deepEqual(d.count, { words: 108, equations: 6, figures: 1, tables: 1, footnotes: 1 })
  assert.equal(d.title, 'How does length affect the period of a pendulum?')
  for (const x of ['\\section{Introduction}', '\\subsection{Theory}', '\\label{eq:1}', '\\eqref{eq:1}', 'Figure~\\ref{fig:1}', '\\begin{bmatrix}', '$v=\\sqrt{2gh}$', '\\setcounter{enumi}{2}', '\\multicolumn{2}{c}{Both}', '\\pounds{}5 \\&', 'x_{i}^{2}']) assert.ok(d.body.includes(x), `${x} is missing from\n${d.body}`)
  assert.ok(!/[\u0001\u0002]/.test(d.body))
  assert.equal(Object.keys(d.files)[0], 'figures/figure-1.png')
})
test('files that aren’t Word files, or try to unpack to something huge, are refused', async () => {
  await assert.rejects(fromDocx(Buffer.from('hello there, this is not a zip file at all')), /isn’t a Word file/)
  const z = zip([{ path: 'a', data: Buffer.alloc(5e6), mtime: Date.now() }])
  assert.throws(() => unzip(z, 1e6).get('a')!())
})
test('only Google Docs links are fetched', async () => {
  for (const u of ['http://127.0.0.1/x', 'https://evil.example/document/d/aaaaaaaaaaaaaaaaaaaaaaaa', 'https://docs.google.com.evil.example/document/d/aaaaaaaaaaaaaaaaaaaaaaaa', 'file:///etc/passwd']) await assert.rejects(googleDoc(u), /isn’t a Google Docs link/)
})
test('a zip made here opens elsewhere', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gz-')), 'a.zip')
  fs.writeFileSync(f, zip([{ path: 'a.txt', data: Buffer.from('one'), mtime: Date.now() }, { path: 'b/ü.txt', data: Buffer.from('two'), mtime: Date.now() }]))
  assert.match(execFileSync('unzip', ['-t', f]).toString(), /No errors/)
  fs.rmSync(path.dirname(f), { recursive: true })
})
test('every template makes its files', () => {
  assert.equal(new Set(TEMPLATES.map((t) => t.id)).size, TEMPLATES.length)
  for (const t of TEMPLATES) {
    const f = files(t, 'My work')
    assert.ok(f['ibstyle.sty'], t.id)
    for (const d of t.docs) assert.match(f[`${d.file}.tex`], new RegExp(`Photon template = ${t.id}`))
    assert.ok(!Object.values(f).some((x) => /(?<!@if)undefined|\$\{|\[object/.test(x)), `${t.id} has a hole in it`)
  }
})
test('a document made with the old second look can still be formatted, and keeps what was typed', () => {
  const src = '% !Photon template = ee-physics, adish\n\\documentclass[a4paper, 12pt]{article}\n\\usepackage[hints]{ibstyle} % old\n\\title{Waves}\n\\newcommand{\\ibquestion}{How fast?}\n\\newcommand{\\ibsession}{May 2027}\n\\begin{document}\n%TC:ignore\n\\frontpage\n%TC:endignore\nText.\n\\end{document}\n'
  const a = formatDoc(src, findTemplate('ee-physics')!, { name: 'Waves' }).text
  assert.match(a, /^% !Photon template = ee-physics\n/); assert.ok(a.includes('{How fast?}')); assert.equal(formatDoc(a, findTemplate('ee-physics')!, { name: 'Waves' }).text, a)
})
test('formatting keeps the writing, hides the name, and settles after one go', () => {
  const src = '\\documentclass[10pt,twocolumn]{article}\n\\usepackage{amsmath}\n\\title{Waves}\n\\author{Sam Smith}\n\\begin{document}\n\\maketitle\n\\tableofcontents\n\\section{Introduction}\nSome text, 50\\% done. By Sam Smith.\n\\end{document}\n'
  const t = findTemplate('ee-physics')!
  {
    const a = formatDoc(src, t, { name: 'Waves', words: 7 }), live = a.text.split('\n').filter((l) => !l.trimStart().startsWith('%')).join('\n')
    assert.ok(live.includes('\\section{Introduction}\nSome text, 50\\% done. By Sam Smith.\n\\end{document}'))
    assert.ok(!/\\author|twocolumn|\\maketitle|\\tableofcontents/.test(live))
    assert.ok(live.includes('\\ibwordtotal}{7}'))
    assert.ok(a.check.some((x) => /Your name is still in the text, on line \d+/.test(x)))
    assert.equal(formatDoc(a.text, t, { name: 'Waves', words: 7 }).text, a.text)
  }
  assert.throws(() => formatDoc('just a chapter', t, { name: 'x' }), /main file/)
})
