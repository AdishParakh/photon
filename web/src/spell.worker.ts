import nspell from 'nspell'
import enAff from '../../node_modules/dictionary-en/index.aff?url'
import enDic from '../../node_modules/dictionary-en/index.dic?url'
import gbAff from '../../node_modules/dictionary-en-gb/index.aff?url'
import gbDic from '../../node_modules/dictionary-en-gb/index.dic?url'

let spell: any, lang = ''
const own = new Set<string>()
const cache = new Map<string, boolean>()
const load = async (l: string) => {
  if (l === lang) return
  const [a, d] = await Promise.all((l === 'en-gb' ? [gbAff, gbDic] : [enAff, enDic]).map((u) => fetch(u).then((r) => r.text())))
  spell = nspell(a, d); lang = l; cache.clear()
}
/** Slips too short to check like other words, since most short words a dictionary lacks are names and symbols. */
const SLIPS: Record<string, string> = { teh: 'the', hte: 'the', eht: 'the', tje: 'the', adn: 'and', nad: 'and', anf: 'and', ahs: 'has', hsa: 'has', wsa: 'was', nto: 'not', wih: 'with', wth: 'with', tha: 'that', thn: 'then', thi: 'this', hve: 'have', alot: 'a lot' }
/** How far apart two words are, where letters that swapped places count least. */
function far(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + +(a[i - 1] !== b[j - 1]))
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + .5)
  }
  return d[a.length][b.length]
}
function suggest(word: string): string[] {
  const w = word.toLowerCase(), big = word[0] !== w[0], cap = (s: string) => big ? s[0].toUpperCase() + s.slice(1) : s
  const list = (spell.suggest(word.replace(/’/g, "'")) as string[]).map((s, i) => ({ s, n: far(w, s.toLowerCase()) + (!big && s !== s.toLowerCase() ? .6 : 0) + i / 1000 })).sort((a, b) => a.n - b.n).map((x) => cap(x.s))
  return [...new Set([...(SLIPS[w] ? [cap(SLIPS[w])] : []), ...list])].slice(0, 6)
}
const blank = (m: string) => m.replace(/[^\n]/g, ' ')

/** Hide everything that isn't prose, keeping positions the same. */
function prose(s: string) {
  const b = s.search(/\\begin\s*\{document\}/)
  if (b > 0) s = blank(s.slice(0, b)) + s.slice(b)
  return s
    .replace(/(^|[^\\])%.*$/gm, (m, a) => a + blank(m.slice(a.length)))
    .replace(/\\begin\{(equation|align|gather|multline|eqnarray|tikzpicture|circuitikz|verbatim|lstlisting|minted|axis|displaymath)\*?\}[\s\S]*?\\end\{\1\*?\}/g, blank)
    .replace(/\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$\$[\s\S]*?\$\$|\$(?:[^$\\]|\\[\s\S])*?\$/g, blank)
    .replace(/\\begin\s*\{[^}]*\}\s*\[(?:[!htbpH]+|[^\]\n]*=[^\]\n]*)\]/g, blank)
    .replace(/\\(?:label|bibitem|[A-Za-z]*ref|[A-Za-z]*cite[A-Za-z]*|includegraphics|input|include|begin|end|usepackage|bibliography|bibliographystyle|addbibresource|url|href|SI|si|qty|unit|num|vspace|hspace|setlength|hypersetup|pagenumbering|pagestyle|thispagestyle|definecolor|color|textcolor|fontsize|selectfont|setstretch|newcommand|renewcommand|texttt|lstinputlisting|affiliation|email|software|facilities|dataset|orcid)\*?(?:\s*\[[^\]]*\])*\s*\{[^}]*\}(?:\{[^}]*\})?/g, blank)
    .replace(/\\[A-Za-z@]+\*?(?:\[[^\]]*\])?/g, blank).replace(/https?:\/\/\S+/g, blank)
}
self.onmessage = async (e: MessageEvent) => {
  const m = e.data
  if (m.type === 'check') {
    await load(m.lang)
    own.clear(); for (const w of m.words) own.add(w.toLowerCase())
    const text: string = m.latex ? prose(m.text) : m.text, bad: { at: number; word: string }[] = []
    for (const x of text.matchAll(/[\p{L}][\p{L}'’]*[\p{L}]/gu)) {
      const w = x[0].replace(/’/g, "'").replace(/'s$/, '')
      if ((w.length < 4 && !SLIPS[w.toLowerCase()]) || /^\p{Lu}+s?$/u.test(w) || /\p{Ll}\p{Lu}/u.test(w) || own.has(w.toLowerCase()) || /\d/.test(text[x.index - 1] ?? '')) continue
      let ok = cache.get(w)
      if (ok === undefined) { ok = spell.correct(w) as boolean; cache.set(w, ok) }
      if (!ok) bad.push({ at: x.index, word: x[0] })
      if (bad.length >= 300) break
    }
    postMessage({ type: 'checked', id: m.id, bad })
  } else if (m.type === 'suggest') { postMessage({ type: 'suggested', id: m.id, list: spell ? suggest(m.word) : [] }) }
}
