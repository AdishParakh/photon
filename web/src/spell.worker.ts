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
const blank = (m: string) => m.replace(/[^\n]/g, ' ')

/** Hide everything that isn't prose, keeping positions the same. */
function prose(s: string) {
  const b = s.search(/\\begin\s*\{document\}/)
  if (b > 0) s = blank(s.slice(0, b)) + s.slice(b)
  return s
    .replace(/(^|[^\\])%.*$/gm, (m, a) => a + blank(m.slice(a.length)))
    .replace(/\\begin\{(equation|align|gather|multline|eqnarray|tikzpicture|circuitikz|verbatim|lstlisting|minted|axis|displaymath)\*?\}[\s\S]*?\\end\{\1\*?\}/g, blank)
    .replace(/\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$\$[\s\S]*?\$\$|\$(?:[^$\\]|\\[\s\S])*?\$/g, blank)
    .replace(/\\(?:label|[A-Za-z]*ref|[A-Za-z]*cite[A-Za-z]*|includegraphics|input|include|begin|end|usepackage|bibliography|bibliographystyle|addbibresource|url|href|SI|si|qty|unit|num|vspace|hspace|setlength|hypersetup|pagenumbering|pagestyle|thispagestyle|definecolor|color|textcolor|fontsize|selectfont|setstretch|newcommand|renewcommand|texttt|lstinputlisting|affiliation|email|software|facilities|dataset|orcid)\*?(?:\s*\[[^\]]*\])*\s*\{[^}]*\}(?:\{[^}]*\})?/g, blank)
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
      if (w.length < 4 || /^\p{Lu}+s?$/u.test(w) || /\p{Ll}\p{Lu}/u.test(w) || own.has(w.toLowerCase()) || /\d/.test(text[x.index - 1] ?? '')) continue
      let ok = cache.get(w)
      if (ok === undefined) { ok = spell.correct(w) as boolean; cache.set(w, ok) }
      if (!ok) bad.push({ at: x.index, word: x[0] })
      if (bad.length >= 300) break
    }
    postMessage({ type: 'checked', id: m.id, bad })
  } else if (m.type === 'suggest') { postMessage({ type: 'suggested', id: m.id, list: spell ? spell.suggest(m.word).slice(0, 6) : [] }) }
}
