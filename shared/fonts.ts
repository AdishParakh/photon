// Fonts for the ribbon. One line at the end of the preamble sets the whole document's font, so it wins over the template's.
export interface Font {
  id: string; name: string; note?: string; sans?: boolean
  /** Packages that change the words, and ones that change the maths to match. */
  text: string; maths?: string
  /** File name stem and endings, for documents that pick fonts with fontspec. */
  file: [stem: string, regular: string, bold: string, italic: string, both: string]; ext?: string
  /** What the instant preview should use. */
  live: 'cm' | 'times' | 'pagella' | 'sans' | 'schola' | 'garamond' | 'charter' | 'carlito'
}
const GYRE: [string, string, string, string] = ['-regular', '-bold', '-italic', '-bolditalic'], CAPS: [string, string, string, string] = ['-Regular', '-Bold', '-Italic', '-BoldItalic']
export const FONTS: Font[] = [
  { id: 'modern', name: 'Latin Modern', note: 'LaTeX’s own', text: '\\usepackage{lmodern}', file: ['lmroman10', ...GYRE], live: 'cm' },
  { id: 'times', name: 'Times', text: '\\usepackage{newtxtext}', maths: '\\usepackage{newtxmath}', file: ['texgyretermes', ...GYRE], live: 'times' },
  { id: 'palatino', name: 'Palatino', text: '\\usepackage{tgpagella}', maths: '\\usepackage{mathpazo}', file: ['texgyrepagella', ...GYRE], live: 'pagella' },
  { id: 'garamond', name: 'Garamond', text: '\\usepackage{ebgaramond}', file: ['EBGaramond', ...CAPS], live: 'garamond' },
  { id: 'charter', name: 'Charter', text: '\\usepackage{XCharter}', file: ['XCharter', '-Roman', '-Bold', '-Italic', '-BoldItalic'], live: 'charter' },
  { id: 'schoolbook', name: 'Century Schoolbook', text: '\\usepackage{tgschola}', file: ['texgyreschola', ...GYRE], live: 'schola' },
  { id: 'arial', name: 'Arial', note: 'Helvetica style', sans: true, text: '\\usepackage{tgheros}', file: ['texgyreheros', ...GYRE], live: 'sans' },
  { id: 'calibri', name: 'Calibri', note: 'Carlito', sans: true, text: '\\usepackage{carlito}', file: ['Carlito', ...CAPS], ext: 'ttf', live: 'carlito' },
]
const LINE = /^[^%\n]*% Photon font: (\w+)[^\n]*\n?/m
const MATHS = /^(newtxmath|newpxmath|mathpazo|mathptmx|unicode-math|libertinust1math|eulervm|fourier|mathdesign|kpfonts|stix2?|txfonts|pxfonts|lucidabr|cmbright)$/
const preamble = (src: string) => { const at = src.search(/^[^%\n]*\\begin\s*\{document\}/m); return at < 0 ? undefined : at }

export const fontOf = (src: string) => { const at = preamble(src), id = LINE.exec(at === undefined ? src : src.slice(0, at))?.[1]; return FONTS.find((f) => f.id === id) }

/** The document with another font, or with its own again if `id` is empty. `loaded` names every package in use. */
export function withFont(src: string, id: string, loaded: string[] = []): string {
  const at = preamble(src), f = FONTS.find((x) => x.id === id)
  if (at === undefined) throw new Error('This isn’t the main file of a document. Pick the main file under “Showing” first.')
  const was = LINE.exec(src.slice(0, at)), pre = src.slice(0, at).replace(LINE, '')
  if (!f) return pre + src.slice(at)
  if (/\\documentclass[^{]*\{(quantumarticle|mnras)\}/.test(pre)) throw new Error('This journal sets its own font and doesn’t allow another.')
  // Two sets of maths fonts can't be loaded together, so one that's already there stays.
  const mine = was?.[0] ?? '', others = loaded.filter((x) => !mine.includes(`{${x}}`)), taken = others.some((x) => MATHS.test(x)) || new RegExp(`\\\\usepackage[^\\n]*\\b(newtxmath|newpxmath|mathpazo|mathptmx|unicode-math)\\b`).test(pre)
  const [stem, r, b, i, bi] = f.file, spec = `\\set${f.sans ? 'sans' : 'main'}font{${stem}}[Extension=.${f.ext ?? 'otf'}, UprightFont=*${r}, BoldFont=*${b}, ItalicFont=*${i}, BoldItalicFont=*${bi}]`
  const line = (/\\usepackage[^\n]*\{[^}]*(fontspec|unicode-math)/.test(pre) || others.includes('fontspec') ? spec : `\\usepackage[T1]{fontenc}${f.maths && !taken ? f.maths : ''}${f.text}`)
    + `\\renewcommand{\\familydefault}{\\${f.sans ? 'sf' : 'rm'}default}${/\\documentclass[^{]*\{beamer\}/.test(pre) && !f.sans ? '\\usefonttheme{serif}' : ''} % Photon font: ${f.id}\n`
  return (pre && !pre.endsWith('\n') ? pre + '\n' : pre) + line + src.slice(at)
}
/** The document with its text at another size, in points. */
export function withSize(src: string, pt: number): string {
  const m = /^[^%\n]*?\\documentclass\s*(?:\[([^\]]*)\])?/m.exec(src)
  if (!m) throw new Error('This isn’t the main file of a document. Pick the main file under “Showing” first.')
  const had = m[1], koma = /\bfontsize\s*=\s*[\d.]+(pt)?/, plain = /(^|,)(\s*)\d+(\.\d+)?pt(?=\s*(,|$))/
  const now = had === undefined || !had.trim() ? `${pt}pt` : koma.test(had) ? had.replace(koma, `fontsize=${pt}pt`) : plain.test(had) ? had.replace(plain, `$1$2${pt}pt`) : `${pt}pt, ${had.trimStart()}`
  const head = m[0].replace(/\s*\[[^\]]*\]$/, '')
  return src.slice(0, m.index) + `${head}[${now}]` + src.slice(m.index + m[0].length)
}
