// Sources in a document that lists them itself, in \begin{thebibliography}, rather than in a .bib file.
import { inner, parseBib } from './bib.ts'

/** Split at each "and", but not inside brackets, where it's part of a name. */
const each = (t: string) => { const out = ['']; let d = 0; for (const w of t.split(/(\s+)/)) { if (!d && w === 'and') { out.push(''); continue } d += (w.match(/\{/g)?.length ?? 0) - (w.match(/\}/g)?.length ?? 0); out[out.length - 1] += w } return out.map((n) => n.trim()).filter(Boolean) }
const people = (t: string) => each(t).map((n) => { const p = /^\{.*\}$/.test(n) ? [n] : n.split(/\s*,\s*/); return (p.length > 2 ? `${p[2]} ${p[0]} ${p[1]}` : p.length === 2 ? `${p[1]} ${p[0]}` : p[0]).replace(/^\{(.*)\}$/, '$1').trim() }).map((n) => (n === 'others' ? '\\emph{et al.}' : n))
const family = (n: string) => (/^\{.*\}$/.test(n) ? n.slice(1, -1) : n.includes(',') ? n.split(',')[0] : n.split(/\s+/).pop()!).trim()
/** Write BibTeX entries as \bibitem lines. With `named`, each has the [Taylor(1997)] that natbib needs. */
export function items(bib: string, named = false): string {
  const b = parseBib(bib)
  return b.entries.map((e) => {
    const g = (...names: string[]) => { for (const n of names) { const f = e.fields.find((x) => x.name === n), v = f && inner(f.raw, b.strings).replace(/\s+/g, ' ').trim(); if (v) return v } return '' }
    const who = people(g('author', 'editor', 'organization')), url = g('url'), doi = g('doi'), vol = g('volume'), no = g('number')
    const where = [g('journal', 'journaltitle', 'booktitle', 'publisher', 'school', 'institution', 'howpublished'), vol && (no ? `${vol}(${no})` : vol), g('pages'), g('year', 'date').slice(0, 4)].filter(Boolean).join(', ')
    const said = [who.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)}` : who[0], g('title') && `\\emph{${g('title')}}`, where, g('note'), url ? `\\url{${url}}` : doi && `doi:${doi.replace(/(?<!\\)([_%#&])/g, '\\$1')}`].filter(Boolean) as string[]
    const f = each(g('author', 'editor', 'organization')).map(family)
    return `\\bibitem${named ? `[${f.length > 2 ? `${f[0]} et~al.` : f.join(' and ') || e.key}(${g('year', 'date').slice(0, 4)})]` : ''}{${e.key}} ${said.map((s) => (/[.?!]\}*$/.test(s) ? s : `${s}.`)).join(' ')}`
  }).join('\n')
}
/** Where new ones go: just before the end of the list. Notes after a % don't count. */
export function listEnd(src: string): number {
  const at = [...src.matchAll(/^[^%\n]*?(\\end\{thebibliography\})/gm)].at(-1)
  return at && /^[^%\n]*\\begin\{thebibliography\}/m.test(src) ? at.index + at[0].length - at[1].length : -1
}
/** Does a list written by hand name its sources as Taylor (1997)? */
export const isNamed = (src: string) => /^[^%\n]*\\bibitem\s*\[(?:[^\]{}]|\{[^{}]*\})*\(/m.test(src)
