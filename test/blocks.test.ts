import assert from 'node:assert/strict'
import test from 'node:test'
import { ASIDE, beside, HEAD, listed, parseFigure, parseTable, short, spot, wrapped, writeFigure, writeTable, blockAt, slot } from '../shared/blocks.ts'
import { safe, unsafe } from '../shared/typed.ts'

const table = (body: string, { place = '[htbp]', spec = 'lc', top = '  \\centering\n  \\caption{A}\n  \\label{tab:a}\n', end = '' } = {}) => `\\begin{table}${place}\n${top}  \\begin{tabular}{${spec}}\n${body}\n  \\end{tabular}\n${end}\\end{table}`
const again = (s: string) => { const t = parseTable(s); return t && writeTable(t, t.label) }
test('a table that’s opened and closed again comes back exactly as it was', () => {
  const rows = '    \\toprule\n    A & B \\\\\n    \\midrule\n    1 & 2 \\\\\n    \\bottomrule'
  for (const s of [table(rows), table(rows, { place: '[H]' }), table(rows, { place: '' }), table(rows, { top: '  \\centering\n' }), table(rows, { top: '' }), table(rows, { top: '  \\centering\n', end: '  \\caption{Below}\n  \\label{tab:b}\n' }),
    table('    \\hline\n    A & B \\\\\n    \\hline\n    1 & 2 \\\\\n    \\hline'), table('    \\toprule\n    1 & 2 \\\\\n    3 & 4 \\\\\n    \\bottomrule'),
    table('    \\toprule\n    $\\pm 5\\%$ & \\cite{smith_2020} \\\\\n    \\midrule\n    \\url{http://a.b/c_d?x=1&y=2#z} & Schr\\"odinger and G\\"odel \\\\\n    $^{14}$C & x$^{2}$y \\\\\n    5\\% & a\\_b \\& c \\\\\n    \\bottomrule')]) assert.equal(again(s), s)
})
test('a table the form would spoil is left alone', () => {
  for (const s of [table('    \\hline\n    1 & 2 \\\\\n    \\hline\n    3 & 4 \\\\\n    \\hline\n    5 & 6 \\\\\n    \\hline'), table('    \\toprule\n    A & B \\\\\n    m & s \\\\\n    \\midrule\n    1 & 2 \\\\\n    \\bottomrule'), table('    1 & 2 \\\\', { spec: '|l|c|' }), table('    1 & 2 \\\\[4pt]\n    3 & 4'), table('    \\multicolumn{2}{c}{A} \\\\'), table('    1 & 2 \\\\ % note')]) assert.equal(parseTable(s), undefined, s)
})
test('a figure that’s opened and closed again comes back exactly as it was', () => {
  const fig = (pic: string, rest = '  \\caption{See \\cite{smith_2020}, 5\\%}\n  \\label{fig:my_plot}\n', place = '[htbp]') => `\\begin{figure}${place}\n  \\centering\n  ${pic}\n${rest}\\end{figure}`
  for (const s of [fig('\\includegraphics[width=0.8\\textwidth]{a.png}'), fig('\\includegraphics{a.png}'), fig('\\includegraphics[scale=0.5]{a.png}'), fig('\\includegraphics[width=\\textwidth]{a.png}', undefined, '[H]'), fig('\\includegraphics[width=0.8\\textwidth]{a.png}', ''), fig('\\includegraphics[width=0.5\\linewidth, angle=90]{a_b.png}')]) { const f = parseFigure(s)!; assert.equal(writeFigure(f, f.file, '\\textwidth', f.label), s) }
  const f = parseFigure(fig('\\includegraphics{a.png}'))!
  assert.match(writeFigure({ ...f, width: 50 }, f.file, '\\textwidth', f.label), /\[width=0\.5\\textwidth\]\{a\.png\}/)
  assert.match(writeFigure({ file: 'b.png', caption: '', width: 80 }, 'b.png', '\\textwidth', 'fig:b'), /\[htbp\]\n {2}\\centering\n.*\n {2}\\caption\{Describe this figure\}/)
})
test('headings with a label, and bold over more than one paragraph', () => {
  assert.equal(HEAD.exec('\\section{Introduction}\\label{sec:introduction}')![4], 'Introduction'); assert.deepEqual(HEAD.exec('\\section[Results]{Results\\footnote{So far.}}')!.slice(2, 5), ['section', '[Results]', 'Results\\footnote{So far.}']); assert.equal(HEAD.exec('  \\section*{The \\emph{big {one}}}')![4], 'The \\emph{big {one}}'); assert.equal(HEAD.exec('\\section{A} and {b}'), null)
  assert.equal(wrapped('One one.\n\nTwo two.\n', 'textbf'), '\\textbf{One one.}\n\n\\textbf{Two two.}\n'); assert.equal(wrapped('\\textbf{a} and \\textbf{b}', 'textbf'), '\\textbf{\\textbf{a} and \\textbf{b}}'); assert.equal(wrapped('\\textbf{a \\emph{b} \\}}', 'textbf'), 'a \\emph{b} \\}')
})
test('what’s shown in a box always goes back to what was there', () => {
  for (const s of ['$\\pm 5\\%$', '\\cite{a_b}', '\\ref{fig:my_plot} 5\\%', 'G\\"odel, Schr\\"odinger', '$^{14}$C', 'x$^{2}$y', 'H$_2$O', '\\$5 to \\$10', "``so'' he said", '\\textasciicircum{}', 'a\\textasciicircum{}b', '$<$ 5', '\\texttt{a\\_b}', '$\\sim$5', 'R$^{2}$ = 0.99']) assert.equal(safe(unsafe(s)), s, s)
})
test('bold goes on words and comes off again, and never round the frame of a list, a table or a heading', () => {
  const same = (t: string, want: string) => { assert.equal(wrapped(t, 'textbf'), want); assert.equal(wrapped(want, 'textbf'), t, `and off again: ${want}`) }
  same('one ', '\\textbf{one} '); same('One.\n\nTwo.', '\\textbf{One.}\n\n\\textbf{Two.}')
  same('First\n  \\item Second $x^2$', '\\textbf{First}\n  \\item \\textbf{Second $x^2$}'); same('\\begin{itemize}\n  \\item One\n\\end{itemize}', '\\begin{itemize}\n  \\item \\textbf{One}\n\\end{itemize}')
  same('0.2 & 0.90 \\\\\n    \\hline\n    0.4', '\\textbf{0.2} & \\textbf{0.90} \\\\\n    \\hline\n    \\textbf{0.4}'); same('\\section{A $x$}\\label{sec:a}\nWords.\n\n% a note\nMore.', '\\section{A $x$}\\label{sec:a}\n\\textbf{Words.}\n\n% a note\n\\textbf{More.}')
  same('Before\n\\begin{equation}\n  a = b\n\n\\end{equation}\nafter \\% 5', '\\textbf{Before}\n\\begin{equation}\n  a = b\n\n\\end{equation}\n\\textbf{after \\% 5}')
  for (const t of ['the \\emph{first', 'of} them', 'so $x', 'a}{b']) assert.equal(wrapped(t, 'textbf'), undefined, t)
  assert.equal(wrapped('\\section{A}', 'textbf'), '\\section{A}')
})
test('a place for something new never splits a command, maths or a name', () => {
  const at = (s: string, math = false) => { const i = s.indexOf('|'), t = s.replace('|', ''), p = spot(t, i), x = math ? p.out : p.at; return `${p.in}: ${t.slice(0, x)}|${t.slice(x)}` }
  assert.equal(at('a wo|rd'), 'text: a wo|rd'); assert.equal(at('See \\ref{tab:o|ne} now'), 'text: See \\ref{tab:one}| now'); assert.equal(at('\\sec|tion{In {a} b}\nx'), 'text: \\section{In {a} b}|\nx'); assert.equal(at('\\section{In|tro}'), 'text: \\section{In|tro}'); assert.equal(at('\\textbf{a}|'), 'text: \\textbf{a}|')
  assert.equal(at('is $T = 2\\p|i r$ long', true), 'maths: is $T = 2\\pi r$| long'); assert.equal(at('is $T = 2\\p|i r$ long'), 'maths: is $T = 2\\pi| r$ long'); assert.equal(at('5\\$ and |x'), 'text: 5\\$ and |x'); assert.equal(at('$a$ and |x'), 'text: $a$ and |x')
  assert.equal(at('\\begin{equa|tion}\n  a\n\\end{equation}'), 'edge: \\begin{equation}|\n  a\n\\end{equation}'); assert.equal(at('\\begin{tabular}{l|c}'), 'edge: \\begin{tabular}{lc}|'); assert.equal(at('\\begin{align*}\n  a|b\n\\end{align*} x', true), 'display: \\begin{align*}\n  ab\n\\end{align*}| x'); assert.equal(at('\\begin{align}\n  a\n\\end{align} x|y'), 'text: \\begin{align}\n  a\n\\end{align} x|y'); assert.equal(at('\\[ a| \\]'), 'display: \\[ a| \\]')
  assert.equal(at('5\\% % no|te'), 'note: 5\\% % no|te'); assert.equal(at('% note\nwo|rd'), 'text: % note\nwo|rd'); assert.equal(at('lost $ here\n\nne|xt'), 'text: lost $ here\n\nne|xt')
})
test('the list buttons make a list, change its kind, and take it away again', () => {
  const go = (s: string, a: number, b: number, env: 'itemize' | 'enumerate' = 'itemize') => { const l = s.split('\n'), x = listed(l, a, b, env); return x && [...l.slice(0, x.from - 1), x.text, ...l.slice(x.to)].join('\n') }
  const three = 'Before.\n\nOne\nTwo\nThree\n\nAfter.', list = 'Before.\n\n\\begin{itemize}\n  \\item One\n  \\item Two\n  \\item Three\n\\end{itemize}\n\nAfter.'
  assert.equal(go(three, 3, 5), list); assert.equal(go(list, 4, 5), 'Before.\n\nOne\n\nTwo\n\nThree\n\nAfter.'); assert.equal(go(list, 5, 5, 'enumerate'), list.replaceAll('itemize', 'enumerate'))
  assert.equal(go('1. One\n- Two', 1, 2), '\\begin{itemize}\n  \\item One\n  \\item Two\n\\end{itemize}')
  assert.equal(go('One long\nparagraph.\n\n% a note\nTwo.', 1, 5), '\\begin{itemize}\n  \\item One long\n    paragraph.\n  % a note\n  \\item Two.\n\\end{itemize}')
  const nested = '\\begin{enumerate}\n  \\item One\n  \\begin{itemize}\n    \\item In\n  \\end{itemize}\n  \\item Two\n\\end{enumerate}'
  assert.equal(go(nested, 6, 6, 'enumerate'), 'One\n\\begin{itemize}\n  \\item In\n\\end{itemize}\n\nTwo'); assert.equal(go(nested, 4, 4, 'enumerate'), nested.replaceAll('itemize', 'enumerate'))
  for (const s of ['\\section{A}\nOne', 'One\n\\begin{equation}\n  a\n\\end{equation}', '\\begin{itemize}\n  \\item One\n\\end{itemize}\nTwo']) assert.equal(go(s, 1, s.split('\n').length), undefined, s)
  for (const s of ['\\maketitle', '% note', '\\[ a \\]', '  \\item One']) assert.ok(ASIDE.test(s), s); for (const s of ['\\textbf{A} b', '5\\% of it', '\\LaTeX{} notes', '\\inputs']) assert.ok(!ASIDE.test(s), s)
})
test('bold leaves alone what LaTeX won’t take inside it: code, addresses with a %, and the frames of joined cells', () => {
  const same = (t: string, want: string) => { assert.equal(wrapped(t, 'textbf'), want); assert.equal(wrapped(want, 'textbf'), t, `and off again: ${want}`) }
  same('Use \\verb|a & b| here.', '\\textbf{Use} \\verb|a & b| \\textbf{here.}'); same('See \\url{http://a.b/c%20d} now', '\\textbf{See} \\url{http://a.b/c%20d} \\textbf{now}'); same('See \\url{http://a.b/c} now', '\\textbf{See \\url{http://a.b/c} now}'); same('A \\href{http://a.b/c%20d}{link} b', '\\textbf{A} \\href{http://a.b/c%20d}{link} \\textbf{b}')
  same('\\multicolumn{2}{c}{Head} \\\\ \\cmidrule(lr){1-2}\na & b \\\\ \\addlinespace\nc', '\\multicolumn{2}{c}{\\textbf{Head}} \\\\ \\cmidrule(lr){1-2}\n\\textbf{a} & \\textbf{b} \\\\ \\addlinespace\n\\textbf{c}'); same('One.\\par Two.', '\\textbf{One.}\\par \\textbf{Two.}')
  for (const t of ['A\\footnote{One.\n\nTwo.} b', '{\\small One.\n\nTwo.}']) assert.equal(wrapped(t, 'textbf'), undefined, t)
})
test('code with a $ in it isn’t maths', () => {
  for (const s of ['Use \\verb|$| and |more', '\\begin{verbatim}\ncost $5\n\\end{verbatim}\nand |more']) { const i = s.lastIndexOf('|'), t = s.slice(0, i) + s.slice(i + 1); assert.deepEqual(spot(t, i), { at: i, in: 'text', out: i }, s) }
  assert.equal(spot('Use \\verb|a b| c', 11).at, 14)
})
test('a list keeps the words whole, and isn’t made where it can’t build', () => {
  const go = (s: string, a: number, b: number, env: 'itemize' | 'enumerate' = 'itemize') => listed(s.split('\n'), a, b, env)?.text, list = (...p: string[]) => `\\begin{itemize}\n${p.map((x) => `  \\item ${x}\n`).join('')}\\end{itemize}`
  assert.equal(go('[NaOH] was low\nTwo', 1, 2), list('{}[NaOH] was low', 'Two')) // or LaTeX takes [NaOH] as the bullet
  assert.equal(go('One $a\n= b$ x\nTwo', 1, 3), list('One $a\n    = b$ x', 'Two')); assert.equal(go('One \\emph{a\nb} x % {\nTwo', 1, 3), list('One \\emph{a\n    b} x % {', 'Two'))
  for (const e of ['tabular}{l', 'equation', 'align*', 'verbatim']) assert.equal(go(`\\begin{${e}}\na\nb\n\\end{${e.replace(/\}.*/, '')}}`, 2, 3), undefined, e)
  assert.equal(go('\\begin{table}\n\\begin{tabular}{l}\na\n\\end{tabular}\n\\end{table}\nOne\nTwo', 6, 7), list('One', 'Two')); assert.equal(go('\\begin{quote}\nOne\nTwo\n\\end{quote}', 2, 3), list('One', 'Two'))
  assert.equal(go('\\begin{enumerate}[label={[\\arabic*]}, start=3]\n  \\item One\n\\end{enumerate}', 2, 2), list('One'))
})
test('words never go before a point in a list or a line of a table, or into the brackets that open maths', () => {
  const at = (s: string) => { const i = s.indexOf('|'), t = s.replace('|', ''), o = beside(t, i); return o === undefined ? undefined : `${t.slice(0, o)}|${t.slice(o)}` }
  assert.equal(at('\\begin{itemize}\n |  \\item[x] A'), '\\begin{itemize}\n   \\item[x] |A'); assert.equal(at('a\n|\\itemsep'), 'a\n|\\itemsep'); assert.equal(at('\\item A| b'), '\\item A| b'); assert.equal(at('a \\\\\n | \\hline\nb'), undefined)
  assert.equal(at('a & b \\\\|\n  \\hline'), 'a & b| \\\\\n  \\hline'); assert.equal(at('a & b \\\\|\nc'), 'a & b \\\\|\nc'); assert.equal(at('\\toprule\n  |  \\multicolumn{2}{c}{A} & b'), '\\toprule\n    \\multicolumn{2}{c}{|A} & b'); assert.equal(at('\\begin{tabular}{lc}|\n\\toprule'), undefined); assert.equal(at('\\begin{itemize}|\n\\item A'), '\\begin{itemize}\n\\item |A'); assert.equal(at('\\begin{thebibliography}{9}|\n\\bibitem{a} A'), '\\begin{thebibliography}{9}\n\\bibitem{a} |A')
  assert.equal(at('|'), '|')
  const here = (s: string) => { const i = s.indexOf('|'), t = s.replace('|', ''), p = spot(t, i); return `${p.in}: ${t.slice(0, p.at)}|${t.slice(p.at)}` }
  assert.equal(here('\\[| a \\]'), 'display: \\[| a \\]'); assert.equal(here('\\|(a\\)'), 'maths: \\(|a\\)'); assert.equal(here('\\(a\\)| b'), 'text: \\(a\\)| b'); assert.equal(here('\\cmidrule(l|r){1-2} a'), 'text: \\cmidrule(lr){1-2}| a'); assert.equal(here('\\section|{A} b'), 'text: \\section{A}| b'); assert.equal(here('\\multicolumn{2}|{c}{A} b'), 'text: \\multicolumn{2}{c}{|A} b'); assert.equal(here('\\href{http://a|.b/c%20d}{this} b'), 'text: \\href{http://a.b/c%20d}{|this} b'); assert.equal(here('\\href{a}{th|is} b'), 'text: \\href{a}{th|is} b'); assert.equal(here('\\SI{5|}{m} b'), 'text: \\SI{5}{m}| b'); assert.equal(here('\\frac{a|}{b}'), 'text: \\frac{a|}{b}'); assert.equal(here('\\section[S]|{A} b'), 'text: \\section[S]{A}| b'); assert.equal(here('$\\frac{a}|{b}$'), 'maths: $\\frac{a}{b}|$'); assert.equal(here('\\verb|!a b! c'), 'text: \\verb!a b!| c'); assert.equal(here('\\al|pha{}'), 'text: \\alpha{}|'); assert.equal(here('\\bibitem[x]{a|b} c'), 'text: \\bibitem[x]{ab}| c')
  assert.equal(here('$a \\text{ if $b$ th|en} c$'), 'text: $a \\text{ if $b$ th|en} c$'); assert.equal(here('$a \\text{ if $|b$} c$'), 'maths: $a \\text{ if $|b$} c$'); assert.equal(here('$a \\text{ if $b$} |c$'), 'maths: $a \\text{ if $b$} |c$')
  assert.equal(wrapped('\\bibitem{a} Old. 1999.', 'textbf'), '\\bibitem{a} \\textbf{Old. 1999.}')
})
test('a heading with a footnote has a short form for the contents, or it won’t build', () => {
  assert.equal(short('Words\\footnote{A {b} c} here'), '[Words here]'); assert.equal(short('A [b]\\footnote[2]{c}'), '[{A [b]}]'); assert.equal(short('Words'), ''); assert.equal(HEAD.exec('\\section{A}\\label{b} % note')![5], '\\label{b} % note'); assert.equal(HEAD.exec('\\section{5\\% of it}')![4], '5\\% of it')
})
test('a year or a number that starts a line isn’t taken for a point’s number', () => {
  const l = (s: string) => listed(s.split('\n'), 1, s.split('\n').length, 'enumerate')!.text
  assert.match(l('1905. Einstein wrote it.\n1915. He wrote more.'), /\\item 1905\. Einstein[^]*\\item 1915\. He/); assert.match(l('The mass was\n12. Then it fell.'), /\\item 12\. Then/)
  assert.equal(l('1. One\n2) Two\n- Three'), '\\begin{enumerate}\n  \\item One\n  \\item Two\n  \\item Three\n\\end{enumerate}')
})
test('a table with no lines doesn’t gain any, and a figure of two pictures is left alone', () => {
  const t = '\\begin{table}[h]\n  \\centering\n  \\caption{A}\n  \\begin{tabular}{lc}\n    a & 1 \\\\\n    b & 2 \\\\\n  \\end{tabular}\n\\end{table}', x = parseTable(t)!
  assert.equal(writeTable(x, x.label), t); assert.match(writeTable({ ...x, header: true }, x.label), /\\toprule\n    a & 1 \\\\\n    \\midrule[^]*\\bottomrule/)
  assert.equal(parseFigure('\\begin{figure}\n  \\includegraphics{a.png}\n  \\includegraphics{b.png}\n  \\caption{A}\n\\end{figure}'), undefined); assert.equal(parseFigure('\\begin{figure}\n  \\includegraphics{a.png}\n  \\small\n\\end{figure}'), undefined)
})

test('something new goes inside the slide or the poster block the cursor is in, and a wrapper round the document isn’t climbed out of', () => {
  const of = (t: string) => { const l = t.split('\n'); return { getLineCount: () => l.length, getLineContent: (i: number) => l[i - 1] } }
  /** Puts NEW in where `slot` says, with the cursor on the line that has the |. */
  const put = (t: string, cls: string, text = 'NEW') => {
    const line = t.slice(0, t.indexOf('|')).split('\n').length, l = t.replace('|', '').split('\n'), p = slot(of(l.join('\n')), line, text, cls)
    const w = p.frame ? `<${text}>` : text, at = l[p.line - 1]
    l[p.line - 1] = p.col ? `${at.slice(0, p.col - 1)}+${w}+${at.slice(p.col - 1)}` : `${at}+${w}`
    return l.join('\n')
  }
  const deck = (a: string, b = '') => `\\begin{document}\n\\begin{frame}{One}\n${a}\n\\end{frame}${b}\n\n\\begin{frame}{Two}\nLast.\n\\end{frame}\n\\end{document}`
  assert.equal(put(deck('Some |words\non two lines.\n\nMore.'), 'beamer'), deck('Some words\non two lines.+NEW\n\nMore.'))
  assert.equal(put(deck('\\begin{itemize}\n\\item |a\n\\end{itemize}'), 'beamer'), deck('\\begin{itemize}\n\\item a\n\\end{itemize}+NEW'))
  assert.equal(put(deck('\\begin{columns}\n\\begin{column}{0.5\\textwidth}\nLe|ft.\n\\end{column}\n\\end{columns}'), 'beamer'), deck('\\begin{columns}\n\\begin{column}{0.5\\textwidth}\nLeft.+NEW\n\\end{column}\n\\end{columns}'))
  assert.equal(put(deck('Words.').replace('Words.\n', 'Words.\n|'), 'beamer'), deck('Words.+NEW'), 'on the last line of a slide')
  assert.equal(put(deck('Words.', '\n|'), 'beamer'), deck('Words.', '\n+<NEW>'), 'between two slides it gets one of its own')
  assert.equal(put(deck('So|me words.'), 'beamer', '\\section{New heading}'), deck('Some words.').replace('\\end{frame}', '\\end{frame}+\\section{New heading}'), 'a heading goes between slides')
  const wall = (a: string, b = 'Text') => `\\begin{document}\n\\maketitle\n\\begin{columns}\n\\column{0.5}\n\\block{The {big} question}{${a}}\n\\column{0.5}\\block{Two}{${b}}\n\\end{columns}\n\\end{document}`
  assert.equal(put(wall('Why 5\\% \\{of|\\} it?'), 'tikzposter'), wall('Why 5\\% \\{of\\} it?+NEW+'))
  assert.equal(put(wall('\nWhy?|\n\nBecause.\n'), 'tikzposter'), wall('\nWhy?+NEW\n\nBecause.\n'))
  assert.equal(put(wall('\\begin{itemize}\n\\item |a % with a }\n\\end{itemize}'), 'tikzposter'), wall('\\begin{itemize}\n\\item a % with a }\n\\end{itemize}+NEW+'))
  const far = wall('One'), at = slot(of(far), 2, 'NEW', 'tikzposter'); assert.deepEqual([at.near, at.line], ['The {big} question', 5]); assert.equal(slot(of(far), 7, 'NEW', 'tikzposter').near, 'Two')
  const wrap = '\\begin{document}\n\\begin{doublespace}\nOne\ntwo.\n\nThree.\n\\end{doublespace}\n\\end{document}'
  assert.deepEqual(blockAt(of(wrap), 3), { from: 3, to: 4 }); assert.deepEqual(blockAt(of(wrap), 6), { from: 6, to: 6 }); assert.equal(blockAt(of(wrap), 2), undefined)
  assert.deepEqual(blockAt(of('\\begin{document}\n\\begin{itemize}\n\\item a\n\\end{itemize}\n\\end{document}'), 3), { from: 2, to: 4 })
})
