import { counterLines, fieldLines, FRONT, magic, sectionTex, type Template } from './ib.ts'

/** The text of a `{group}` starting at or after `at`, and where it ends. */
function group(s: string, at: number): [string, number] | undefined {
  const o = s.indexOf('{', at)
  if (o < 0) return
  for (let i = o, d = 0; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue }
    if (s[i] === '{') d++
    else if (s[i] === '}' && !--d) return [s.slice(o + 1, i), i + 1]
  }
}
/** Where `re` first matches outside a comment. */
function live(s: string, re: RegExp): RegExpExecArray | undefined {
  for (const m of s.matchAll(new RegExp(re.source, re.flags.replace('g', '') + 'g'))) {
    if (!/(^|[^\\])%/.test(s.slice(s.lastIndexOf('\n', m.index) + 1, m.index))) return m as RegExpExecArray
  }
}
const comment = (s: string) => s.split('\n').map((l) => (l.trim() ? `% ${l}` : l)).join('\n')
const words = (s: string) => new Set(s.toLowerCase().replace(/\\[a-z]+/g, ' ').match(/[a-z]{4,}/g) ?? [])
/** A name as somebody typed it, with the signs that mean something to LaTeX made to print. */
const typed = (s: string) => s.replace(/[&%$#_{}^~\\]/g, (c) => ({ '^': '\\textasciicircum{}', '~': '\\textasciitilde{}', '\\': '\\textbackslash{}' })[c] ?? `\\${c}`)
const quote = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const list = (x: string[]) => (x.length < 2 ? x.join('') : `${x.slice(0, -1).join(', ')} and ${x.at(-1)}`)

export interface Formatted { text: string; done: string[]; check: string[]; missing: string[] }
export interface FormatOptions { name: string; loaded?: string[]; headings?: string[]; addMissing?: boolean; file?: string; words?: number }

/** Restyle an existing document as a piece of IB work. The writing itself is never changed. */
export function formatDoc(src: string, t: Template, o: FormatOptions): Formatted {
  const done: string[] = [], check: string[] = [], fields = t.fields
  const at = live(src, /\\begin\s*\{document\}/)
  if (!at) throw new Error('This isn’t the main file of a document. Pick the main file under “Showing” first.')
  let pre = src.slice(0, at.index), body = src.slice(at.index + at[0].length)

  // What an earlier format left behind.
  const have: Record<string, string> = {}
  pre = pre.replace(/^%\s*!(?:Photon|Galley) template = .*\n/m, '').replace(/^\\usepackage(\[[^\]]*\])?\{ibstyle\}.*\n/m, '').replace(/^%TC:(macro \\hint|envir quote 0).*\n/gm, '')
  for (let m; (m = /^\\newcommand\{\\ib(\w+)\}/m.exec(pre)); ) {
    const g = group(pre, m.index + m[0].length)
    if (!g) break
    have[m[1]] = g[0]
    pre = pre.slice(0, m.index) + pre.slice(g[1]).replace(/^[ \t]*\n/, '')
  }

  const cls = live(pre, /\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]+)\}/)
  if (!cls) throw new Error('This isn’t the main file of a document. Pick the main file under “Showing” first.')
  const chapters = !!live(body, /\\chapter\b/), kind = cls[2].trim()
  const plain = /^(ext)?(article|report|book)$|^scr(artcl|reprt|book)$|^memoir$|^amsart$/.test(kind)
  if (!plain) throw new Error(`This document uses the “${kind}” layout, which has commands of its own that would stop working. Start a new document from the template and copy your text across.`)
  const now = chapters ? kind : 'article'
  const keep = (cls[1] ?? '').split(',').map((x) => x.trim()).filter((x) => x && !/^(\d+pt|[ab]\dpaper|letterpaper|legalpaper|twocolumn|onecolumn|landscape|titlepage|notitlepage|fontsize=.*|paper=.*)$/.test(x))
  pre = pre.slice(0, cls.index) + `\\documentclass[${['a4paper', `${t.size}pt`, ...keep].join(', ')}]{${now}}` + pre.slice(cls.index + cls[0].length)
  if (kind === 'amsart') {
    // amsart brings these along. Its contents-page tweaks have no meaning anywhere else.
    pre = pre.replace(/^(\\documentclass[^\n]*\n)/m, '$1\\usepackage{amsmath, amssymb, amsthm}\n').replace(/^[ \t]*\\def\\l@\w+\{\\@tocline.*$/gm, (l) => comment(l))
  }
  if (/twocolumn/.test(cls[1] ?? '')) done.push('One column instead of two.')

  const author = live(pre, /^[ \t]*\\author\b/m)
  let who = ''
  if (author) {
    const opt = /^\s*\\author\s*\[[^\]]*\]/.exec(pre.slice(author.index)), g = group(pre, author.index + (opt?.[0].length ?? 0))
    who = g ? g[0].replace(/\\(thanks|footnote)\{[^}]*\}|\\[a-zA-Z]+|[{}\\]/g, ' ').trim() : ''
    if (g && who) { pre = pre.slice(0, author.index) + comment(pre.slice(author.index, g[1])) + pre.slice(g[1]); done.push('Your name is hidden, because IB work is marked without names.') }
  }

  const all = pre + '\n' + body
  const other = !live(pre, /\\usepackage[^\n]*\{[^}]*\bbiblatex\b/) && !o.loaded?.includes('biblatex')
    && (!!live(all, /\\bibliography\s*\{|\\begin\s*\{thebibliography\}|\\usepackage[^\n]*\{[^}]*\b(natbib|cite|apacite)\b/) || !!o.loaded?.some((x) => /^(natbib|cite|apacite)$/.test(x)))

  // The front page.
  let front = '', untitled = !live(pre, /\\title\b/) && !live(body, /\\title\b/)
  if (!live(body, /\\frontpage\b/)) {
    const cut = (from: number, to: number, put: string) => { body = body.slice(0, from) + put + body.slice(to) }
    const head = live(body, /\\(section|chapter)\b/)?.index ?? body.length
    const tp = live(body, /\\begin\s*\{titlepage\}/), end = tp && live(body.slice(tp.index), /\\end\s*\{titlepage\}/)
    // Many people centre a title page by hand. Take one that ends in a page break before the first heading.
    const byHand = !tp && live(body.slice(0, head), /\\begin\s*\{center\}[\s\S]*?\\end\s*\{center\}\s*\\(newpage|clearpage|pagebreak)\b/)
    const mt = live(body, /\\maketitle\b/)
    if ((tp && end) || byHand) {
      const from = (tp ?? byHand as RegExpExecArray).index, stop = tp && end ? from + end.index + end[0].length : from + (byHand as RegExpExecArray)[0].length
      front = body.slice(from, stop)
      cut(from, stop, `% Your old title page:\n${comment(front)}\n${FRONT}\n`)
      const again = live(body, /\\maketitle\b/); if (again) cut(again.index, again.index + again[0].length, '')
      // Read what we can from the old page.
      const boxes = [...front.matchAll(/\\parbox(?:\[[^\]]*\])*\{[^}]*\}/g)].map((m) => group(front, m.index + m[0].length)?.[0].replace(/\\(centering|large|Large|itshape|normalsize|small|par|bfseries)\b\s*/g, '').trim()).filter((x): x is string => !!x)
      if (untitled && boxes[0]) { pre = pre.trimEnd() + `\n\n\\title{${boxes[0]}}\n`; untitled = false; if (boxes[1] && fields.some((f) => f[1] === 'question')) have.question ??= boxes[1] }
      const code = /\b([a-z]{3}\d{3})\b/.exec(front.replace(/\\[a-zA-Z]+/g, ' ')); if (code) have.code ??= code[1]
      const typed = /word\s*count\D{0,20}?(\d[\d,]*)/i.exec(front); if (typed && /^0?$/.test(have.wordtotal ?? '')) have.wordtotal = typed[1]
      check.push('Your old title page is kept as a comment. Copy anything you still need into the lines at the top.')
    } else if (mt) cut(mt.index, mt.index + mt[0].length, `\n${FRONT}\n`)
    else body = `\n${FRONT}\n` + body
    const names = list(fields.map((f) => f[0][0].toLowerCase() + f[0].slice(1)))
    done.push(t.front === 'cover' ? `A cover page with the title and ${names}.` : `A title block with ${names}.`)
  }
  if (fields.some((f) => f[1] === 'wordtotal')) {
    if (/^0?$/.test(have.wordtotal ?? '')) { if (o.words) have.wordtotal = String(o.words) }
    else if (o.words && +have.wordtotal.replace(/\D/g, '') !== o.words) check.push(`Your front page says ${have.wordtotal} words. Photon counts ${o.words.toLocaleString('en')}. Yours is kept, so check which is right.`)
  }
  if (untitled) { pre = pre.trimEnd() + `\n\n\\title{${typed(o.name)}}\n`; check.push('Write your title in the \\title line near the top.') }
  if (t.contents) {
    const toc = live(body, /^[ \t]*\\tableofcontents[ \t]*$/m)
    if (toc) body = body.slice(0, toc.index) + comment(toc[0]) + body.slice(toc.index + toc[0].length)
    done.push('A contents page, with page numbers starting after it.')
  }
  done.unshift(`An Arial-style font at ${t.size} points, ${{ single: 'single', onehalf: '1.5', double: 'double' }[t.spacing]} line spacing and numbered A4 pages.`)
  // Details the last format asked for and this one doesn't. They print nothing, but somebody wrote them.
  const spare = Object.entries(have).filter(([k, v]) => v.trim() && !fields.some((f) => f[1] === k)).map(([k, v]) => `\\newcommand{\\ib${k}}{${v}}\n`).join('')
  pre = `${magic(t)}\n` + pre.trimEnd() + `\n\\usepackage[${['hints', ...(other ? ['nobib'] : [])].join(', ')}]{ibstyle} % the IB layout. Keep this after your other packages\n${fieldLines(t, have)}\n${spare}\n${counterLines(t)}\n`

  const hit = who.split(/\s+and\s+|,/).map((x) => x.trim()).find((x) => x.length > 4 && live(body, new RegExp(quote(x))))
  if (hit) check.push(`Your name is still in the text, on line ${(pre + '\\begin{document}' + body.slice(0, live(body, new RegExp(quote(hit)))!.index)).split('\n').length}.`)
  if (live(body, /\\begin\s*\{abstract\}/)) check.push(t.kind === 'ee' ? 'It has an abstract. Extended essays shouldn’t have one.' : 'It has an abstract. IB work doesn’t need one, and it counts towards the limit.')
  for (const [f, m, v] of fields) if ((have[m] ?? v) === v && m !== 'pagetotal' && !(m === 'subject' && t.id !== 'ee-interdisciplinary')) check.push(`Fill in “${f}” near the top.`)

  const doc = t.docs.find((d) => o.file?.replace(/^.*\//, '') === `${d.file}.tex`) ?? t.docs[0]
  const heads = (o.headings ?? [...body.matchAll(/\\(?:chapter|section|subsection)\*?\s*(?:\[[^\]]*\]\s*)?\{([^}]*)\}/g)].map((m) => m[1])).map(words)
  // Headings that are only placeholders ("First line of argument") can't be missing.
  const lost = doc.sections.filter(([h]) => !/line of argument|aspect$|Taking it further|Exploring the math|first work|second work/.test(h))
    .filter(([h]) => { const w = [...words(h)]; return w.length > 0 && !heads.some((x) => w.some((y) => [...x].some((z) => z.slice(0, 6) === y.slice(0, 6)))) })
  if (o.addMissing && lost.length) {
    const i = live(body, /^[ \t]*(%TC:ignore\s*\n\s*)?\\(printbibliography|bibliography\b|appendix|begin\s*\{thebibliography\}|end\s*\{document\})/m)?.index ?? body.length
    body = body.slice(0, i).trimEnd() + '\n\n' + lost.map(([h, hint]) => sectionTex([h, hint])).join('\n') + '\n' + body.slice(i)
  }
  return { text: pre + '\\begin{document}' + body, done, check, missing: lost.map((x) => x[0]) }
}
