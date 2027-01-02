import { mathText, SYMBOL } from '../server/omml.ts'

const ACCENTS: Record<string, string> = { '“': '``', '”': "''", '„': ',,', '‘': '`', '’': "'", '–': '--', '—': '---', '…': '\\ldots{}', '\u00a0': '~', '\u2009': '\\,', '\u202f': '\\,', '\u2002': ' ', '\u2003': ' ', '\u2011': '-', '\u2010': '-', '•': '\\textbullet{}', '€': '\\texteuro{}', '£': '\\pounds{}', '©': '\\textcopyright{}', '®': '\\textregistered{}', '™': '\\texttrademark{}', '°': '\\textdegree{}', '§': '\\S{}', '¶': '\\P{}', '½': '$\\frac{1}{2}$', '¼': '$\\frac{1}{4}$', '¾': '$\\frac{3}{4}$', '′': "$'$", '″': "$''$", 'ﬁ': 'fi', 'ﬂ': 'fl', 'ħ': '$\\hbar$', '☐': '$\\square$', '✓': '$\\checkmark$', 'ʼ': "'", 'ʻ': '`' }
/** Letters and signs LaTeX prints as they are, besides the plain accented ones. */
const FINE = 'șțȘȚǍǎǏǐǑǒǓǔ‰℃№‹›‚‡ẞ₤₩₦₫₱'
/** Greek letters LaTeX has no command for, because they look just like ours. */
const GREEK = 'ΑΒΕΖΗΙΚΜΝΟΡΤΧο', LATIN = 'ABEZHIKMNOPTXo'
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ', SUPS = '0123456789+-=()ni', SUB = '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₙₘₜ', SUBS = '0123456789+-=()aeoxnmt'
const HEX: Record<string, string> = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', $: '\\$', '&': '\\&', '#': '\\#', '^': '\\textasciicircum{}', _: '\\_', '~': '\\textasciitilde{}', '%': '\\%', '<': '\\textless{}', '>': '\\textgreater{}', '|': '\\textbar{}', '"': "''" }
/** Accents that sit on or under a letter, for letters that need two. */
const MARKS: Record<string, string> = { '\u0300': '\\`', '\u0301': "\\'", '\u0302': '\\^', '\u0303': '\\~', '\u0304': '\\=', '\u0306': '\\u', '\u0307': '\\.', '\u0308': '\\"', '\u0323': '\\d', '\u0331': '\\b' }

/** Ordinary text, written so that LaTeX prints it as it is. Characters it has no way to print go into `strange`. */
export function texText(s: string, strange: Set<string>): string {
  let out = ''
  for (const c of s.normalize('NFC')) {
    const p = c.codePointAt(0)!, u = SUP.indexOf(c), d = SUB.indexOf(c)
    if (HEX[c]) out += HEX[c]
    else if (p < 128) out += c
    else if (ACCENTS[c]) out += ACCENTS[c]
    else if (u >= 0) out += `\\textsuperscript{${SUPS[u]}}`
    else if (d >= 0) out += `\\textsubscript{${SUBS[d]}}`
    else if (/[\u200b-\u200f\ufeff\u00ad\u2028\u2060\ufe0f]/.test(c)) continue
    else if (SYMBOL[c]) out += `$${SYMBOL[c]}$`
    else if (p < 0x180 || FINE.includes(c)) out += c // Latin letters with accents
    else if (GREEK.includes(c)) out += LATIN[GREEK.indexOf(c)]
    else if (p >= 0x1e00 && p < 0x1f00 && [...c.normalize('NFD')].slice(1).every((m) => MARKS[m])) { const [b, ...m] = c.normalize('NFD'); out += m.reduce((x, k) => `${MARKS[k]}{${x}}`, b) }
    else if (p >= 0x1d400 && p <= 0x1d7ff) out += `$${mathText(c)}$`
    else { strange.add(c); out += '?' }
  }
  return out.replace(/\}\\text(super|sub)script\{/g, (m, k, i) => (out.slice(0, i).lastIndexOf(`\\text${k}script{`) > out.slice(0, i).lastIndexOf(`\\text${k === 'sub' ? 'super' : 'sub'}script{`) && /^\w*$/.test(out.slice(out.slice(0, i).lastIndexOf('{') + 1, i)) ? '' : m))
    .replace(/\$\$/g, '')
}
