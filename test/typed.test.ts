import assert from 'node:assert/strict'
import test from 'node:test'
import { asTyped, follow, safe, unsafe } from '../shared/typed.ts'
import { turned } from '../shared/photo.ts'

test('words typed in a box are safe in LaTeX, and come back as they were', () => {
  for (const [a, b] of [['A & B', 'A \\& B'], ['10% of #3', '10\\% of \\#3'], ['$5', '\\$5'], ['$5 to $10', '\\$5 to \\$10'], ['between $5-$10', 'between \\$5-\\$10'], ['x_1', 'x\\_1'], ['a^2', 'a$^{2}$'], ['m s^-2', 'm s$^{-2}$'], ['p < 0.05', 'p $<$ 0.05'], ['"so"', "``so''"], ['~5 cm', '$\\sim$5 cm'], ['£3', '£3']] as const) { assert.equal(safe(a), b); assert.equal(unsafe(b), a) }
  for (const same of ['$x^2$ and $y_1$', '$a < b$', '\\textbf{x} 5\\%', '\\$5', 'See~\\ref{a}', '', '$T$ (s)', '$5x + 2$', '$\\$5$', 'cm$^{2}$', "``so''"]) assert.equal(safe(same), same)
  assert.equal(safe('Cost ($) of $x$'), 'Cost (\\$) of $x$'); assert.equal(safe(safe('a^2 & $5 < 3')), safe('a^2 & $5 < 3')); assert.equal(safe('^'), '\\textasciicircum{}')
})
test('renaming a file changes the places that name it, and nothing else', () => {
  const f = (s: string, from: string, to: string, dirs = ['']) => follow(s, dirs, from, to)
  assert.equal(f('\\input{parts/results} \\input{./parts/results.tex} \\input{parts/results2}', 'parts/results.tex', 'parts/findings.tex'), '\\input{parts/findings} \\input{./parts/findings.tex} \\input{parts/results2}')
  assert.equal(f('\\includegraphics[width=3cm]{fig/a b.png}\\includegraphics{fig/c}', 'fig', 'pictures'), '\\includegraphics[width=3cm]{pictures/a b.png}\\includegraphics{pictures/c}')
  assert.equal(f('\\bibliography{one, two}\\addbibresource{two.bib}', 'two.bib', 'src/three.bib'), '\\bibliography{one, src/three}\\addbibresource{src/three.bib}')
  assert.equal(f('\\input{intro}', 'work/intro.tex', 'start.tex', ['', 'work']), '\\input{../start}'); assert.equal(f('results parts/results.tex \\label{parts/results}', 'parts/results.tex', 'x.tex'), 'results parts/results.tex \\label{parts/results}')
})
test('pictures in a \\graphicspath folder are followed too', () => {
  assert.equal(follow('\\graphicspath{{fig/}{other/}}\\includegraphics{a}', ['', 'fig', 'other'], 'fig', 'art/pics'), '\\graphicspath{{art/pics/}{other/}}\\includegraphics{a}')
  assert.equal(follow('\\graphicspath{{fig/}}\\includegraphics{a}', ['', 'fig'], 'fig/a.png', 'fig/b.png'), '\\graphicspath{{fig/}}\\includegraphics{b}')
})
test('moving a whole document, or only its main file', () => {
  assert.equal(follow('\\input{parts/a}', ['work'], 'work', 'old/work'), '\\input{parts/a}')
  assert.equal(follow('\\input{parts/a}\\input{gone}\\graphicspath{{fig/}}', [''], 'main.tex', 'work/main.tex', ['work'], (p) => p === 'parts/a'), '\\input{../parts/a}\\input{gone}\\graphicspath{{../fig/}}')
})
test('quotes and per cent signs are put right as they’re typed, but only in ordinary writing', () => {
  const t = (s: string) => { const r = asTyped(s.at(-1)!, s); return r ? s.slice(0, -r.back) + r.put : s }, doc = '\\documentclass{article}\n\\begin{document}\n'
  for (const [a, b] of [['She said "', 'She said ``'], ['She said ``yes"', "She said ``yes''"], ['("', '(``'], ['rose 5%', 'rose 5\\%'], ['so ``"', 'so "'], ['a $x$ rose 12.5%', 'a $x$ rose 12.5\\%'], ['\\textbf{now "', '\\textbf{now ``'], ['cost \\$5 up 3%', 'cost \\$5 up 3\\%'], ['\\begin{equation}\nx\n\\end{equation}\n"', '\\begin{equation}\nx\n\\end{equation}\n``'], ['$a$ and\n\n"', '$a$ and\n\n``']] as const) { assert.equal(t(a), b, a); assert.equal(t(doc + a), doc + b, a) }
  for (const a of ['word %', '$x = 5%', '% so "', '\\begin{verbatim}\n"', '\\begin{tikzpicture}\n at 5%', '\\includegraphics{"', '\\includegraphics[width=5%', '\\label{"', '\\verb|"', '\\\\"', '\\"', '\\[ 5%', '\\href{http://a/b%205%', '\\documentclass{article}\n"', '5\\%']) assert.equal(t(a), a)
})
test('a photo taken on its side is noticed', () => {
  const exif = (o: number, le: boolean) => { const b = new Uint8Array(60), v = new DataView(b.buffer); v.setUint16(0, 0xffd8); v.setUint16(2, 0xffe1); v.setUint16(4, 50); v.setUint32(6, 0x45786966); v.setUint16(12, le ? 0x4949 : 0x4d4d); v.setUint16(14, 42, le); v.setUint32(16, 8, le); v.setUint16(20, 1, le); v.setUint16(22, 0x112, le); v.setUint16(24, 3, le); v.setUint32(26, 1, le); v.setUint16(30, o, le); return b }
  for (const le of [true, false]) for (const o of [1, 3, 6, 8]) assert.equal(turned(exif(o, le)), o)
  for (const b of [new Uint8Array(0), new Uint8Array([0xff, 0xd8]), new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 0, 1]), exif(99, true), exif(6, true).slice(0, 25)]) assert.equal(turned(b), 1)
})
test('brackets the editor closed by itself are stepped over', () => {
  const t = (before: string, after: string) => { const r = asTyped(before.at(-1)!, before, after); return r ? before.slice(0, before.length - r.back) + r.put + '|' + after.slice(r.ahead ?? 0) : before + '|' + after }
  assert.equal(t('\\[ x \\]', '\\]'), '\\[ x \\]|'); assert.equal(t('\\( x \\)', '\\) y'), '\\( x \\)| y'); assert.equal(t('a \\\\[', '\\]'), 'a \\\\[|'); assert.equal(t('\\[', '\\]'), '\\[|\\]'); assert.equal(t('[a]', ''), '[a]|'); assert.equal(t('\\\\[2pt]', ''), '\\\\[2pt]|')
})
