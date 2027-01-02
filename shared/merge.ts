import diff from 'fast-diff'
import type * as Y from 'yjs'

/** Turn one text into another inside a shared document, touching only what differs so that other people's typing survives. */
export function applyDiff(text: Y.Text, from: string, to: string) {
  let i = 0
  for (const [op, s] of diff(from, to)) {
    if (op === 0) i += s.length
    else if (op === -1) text.delete(i, s.length)
    else { text.insert(i, s); i += s.length }
  }
}

/** The colours people's cursors are drawn in. Only these are ever put on the page, whatever another app sends. */
export const COLOURS = ['#c8372d', '#1b7f5c', '#8a4fb0', '#c26a12', '#2563b8', '#a8326f', '#4d7a18', '#0f7f8c']
export const colourOf = (id: string) => COLOURS[[...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % COLOURS.length]

/** Files that belong to one computer: LaTeX's leftovers, hidden files and build settings. They are never sent anywhere. */
export const staysHere = (rel: string) => /(^|\/)(\.|latexmkrc$|node_modules\/|venv\/|__pycache__\/|__MACOSX\/)|\.(aux|fls|fdb_latexmk|synctex\.gz|synctex\(busy\)|out|toc|bbl|blg|bcf|run\.xml|lof|lot|nav|snm|vrb|log)$/.test(rel)
export const copyName = (rel: string) => rel.replace(/(\.[^./]*)?$/, (x) => ` (my copy)${x}`)
