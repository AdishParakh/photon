// The check before handing in, and the poster, which needs its figures kept in place.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { checkDoc } from '../shared/check.ts'
import { MORE } from '../shared/templates.ts'

const look = (main: string, bib = '') => checkDoc({ files: { 'main.tex': main }, order: ['main.tex'], root: 'main.tex', bib: bib ? { 'refs.bib': bib } : {} })
test('template notes and sources are described as they are', () => {
  const doc = (pre: string, body: string) => `\\documentclass{article}\n${pre}\n\\begin{document}\n${body}\n\\end{document}\n`, hint = (pre: string) => look(doc(pre, '\\hint{Say why.}')).findings.find((f) => /template note/.test(f.text))?.text
  assert.equal(hint('\\usepackage[hints]{ibstyle}'), 'One grey template note still showing. Delete it, or change “hints” to “nohints” near the top.'.replace('One', hint('\\usepackage[hints]{ibstyle}')!.split(' ')[0]))
  assert.match(hint('\\usepackage{xcolor}')!, /still showing\. Delete it\.$/)
  const src = (n: number) => look(doc('\\addbibresource{refs.bib}', Array.from({ length: n }, (_, i) => `\\cite{k${i}}`).join(' ') + '\n\\printbibliography'), Array.from({ length: n }, (_, i) => `@misc{k${i}, title={T${i}}, year={2001}}`).join('\n')).good
  assert.ok(src(1).includes('Your one source is cited.')); assert.ok(src(2).includes('All 2 sources are cited.'))
})
test('figures, tables and graphs show in the poster, numbered and as wide as their column', { timeout: 90_000 }, () => {
  const poster = MORE.find((t) => t.id === 'poster')!, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-poster-')), put = (b: string) => `\\begin{${b}}[htbp]\n  \\centering\n  \\typeout{WIDE \\the\\linewidth}\n  \\rule{0.5\\linewidth}{20mm}\n  \\caption{A ${b}}\n  \\label{x:${b}}\n\\end{${b}}\n`
  try {
    const made = poster.make('My poster', 'portrait') as Record<string, string> | string, main = typeof made === 'string' ? made : made['main.tex']
    assert.match(main, /\\renewenvironment\{figure\}/)
    fs.writeFileSync(path.join(dir, 'main.tex'), main.replace(/(\\block\{[^}]*\}\{)/, (m) => `${m}See \\ref{x:figure} and \\ref{x:table}.\n\n${put('figure')}\n${put('table')}\n`))
    for (let i = 0; i < 2; i++) execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', 'main.tex'], { cwd: dir, stdio: 'ignore' })
    const log = fs.readFileSync(path.join(dir, 'main.log'), 'utf8'), aux = fs.readFileSync(path.join(dir, 'main.aux'), 'utf8')
    assert.doesNotMatch(log, /Float\(s\) lost|(Reference|Citation) .* undefined|undefined references/); assert.match(aux, /\\newlabel\{x:figure\}\{\{1\}/); assert.match(aux, /\\newlabel\{x:table\}\{\{1\}/)
    for (const w of log.matchAll(/WIDE ([\d.]+)pt/g)) assert.ok(+w[1] > 300 && +w[1] < 800, `the column came out ${w[1]}pt wide`)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
