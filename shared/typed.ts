// Words typed in a box, or a file's name, on their way into LaTeX.
/** Commands whose brackets hold a name, an address, a unit or chemistry, which has to stay exactly as it is. */
const NAMED = /\\(?:[A-Za-z]*ref|[A-Za-z]*cite[A-Za-z]*|label|url|path|href|input|include|includegraphics)\*?(?:\s*\[[^\]]*\])*\s*\{[^{}]*\}|\\(?:ce|ensuremath|si|SI|qty|unit|num|ang)(?:\s*\[[^\]]*\])?(?:\s*\{(?:[^{}]|\{[^{}]*\})*\})+/y
/** Split into pieces to leave alone (maths, commands that hold a name) and pieces to work on. */
function pieces(s: string): { text: string; keep: boolean }[] {
  const out: { text: string; keep: boolean }[] = []
  let plain = ''
  const keep = (text: string) => { if (plain) out.push({ text: plain, keep: false }); plain = ''; out.push({ text, keep: true }) }
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\') {
      NAMED.lastIndex = i
      const m = NAMED.exec(s)
      const end = s[i + 1] === '(' ? s.indexOf('\\)', i) : -1
      if (end > 0) { keep(s.slice(i, end + 2)); i = end + 1 } else if (m) { keep(m[0]); i += m[0].length - 1 } else { plain += s.slice(i, i + 2); i++ }
      continue
    }
    if (s[i] === '$' && /\S/.test(s[i + 1] ?? ' ')) {
      // Maths has nothing but maths against its dollar signs, and isn't followed by a number: “$5 to $10” isn't maths.
      let j = i + 1; while (j < s.length && s[j] !== '$') j += s[j] === '\\' ? 2 : 1
      if (j > i + 1 && j < s.length && /\S/.test(s[j - 1]) && (!/\d/.test(s[j + 1] ?? '') || /^[\\^_|<>'-]/.test(s.slice(i + 1, j)))) { keep(s.slice(i, j + 1)); i = j; continue }
    }
    plain += s[i]
  }
  if (plain) out.push({ text: plain, keep: false })
  return out
}
/** Letters and signs that plain LaTeX can only print as maths. */
const SIGNS: Record<string, string> = Object.fromEntries('α alpha β beta γ gamma δ delta ε varepsilon ζ zeta η eta θ theta ϑ vartheta ι iota κ kappa λ lambda μ mu ν nu ξ xi π pi ρ rho σ sigma τ tau υ upsilon φ varphi ϕ phi χ chi ψ psi ω omega Γ Gamma Δ Delta ∆ Delta Θ Theta Λ Lambda Ξ Xi Π Pi Σ Sigma Υ Upsilon Φ Phi Ψ Psi Ω Omega \u2126 Omega − - ≤ leq ≥ geq ≠ neq ≈ approx ≡ equiv ∝ propto ∞ infty √ surd ∑ sum ∫ int ∂ partial ∇ nabla ∈ in ⇌ rightleftharpoons ⇒ Rightarrow ∙ cdot ⋅ cdot ∓ mp ∥ parallel ⊥ perp ∠ angle ℓ ell ħ hbar ℏ hbar ∗ ast ∼ sim ≪ ll ≫ gg ↔ leftrightarrow ⇔ Leftrightarrow ⇄ rightleftharpoons'.split(' ').map((c, i, a) => [c, a[i + 1]]).filter((_, i) => i % 2 === 0))
const LOW = '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₕₖₗₘₙₚₛₜᵢⱼᵣᵤᵥ', DOWN = '0123456789+-=()aeoxhklmnpstijruv', HIGH = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱˣ', DIGIT = '0123456789+-=()nix'
const HAT: Record<string, string> = { '\u0302': 'hat', '\u0304': 'bar', '\u0305': 'bar', '\u0307': 'dot', '\u20d7': 'vec' }
const sign = (c: string) => (Object.hasOwn(SIGNS, c) ? (SIGNS[c] === '-' ? '-' : `\\${SIGNS[c]}`) : '')
const low = (m: string) => `_{${[...m].map((c) => DOWN[LOW.indexOf(c)]).join('')}}`, high = (m: string) => `^{${[...m].map((c) => DIGIT[HIGH.indexOf(c)]).join('')}}`
const SMALL = /[₀-₉₊-₎ₐₑₒₓₕ-ₜᵢⱼᵣᵤᵥ]+/g, RAISED = /[⁰¹²³⁴-ⁿⁱˣ]+/g, TOPPED = /([A-Za-zα-ωΑ-Ω])([\u0302\u0304\u0305\u0307\u20d7])/g, topped = (_m: string, c: string, k: string) => `\\${HAT[k]}{${sign(c) || c}}`
/** θ and its like inside $…$, where they need no dollar signs of their own. */
const inside = (s: string) => s.replace(TOPPED, topped).replace(SMALL, low).replace(RAISED, high).replace(/./gu, (c, i: number, t: string) => { const k = sign(c); return k.length > 1 && /[A-Za-z]/.test(t[i + 1] ?? '') ? `${k} ` : k || c })
const signs = (s: string) => s.replace(/[\u2009\u202f]/g, '\\,').replace(/[˚ᵒ]/g, '°').replace(/[∅⌀]/g, '$$\\emptyset$$').replace(/[⅓⅔]/g, (c) => `$\\frac{${c === '⅓' ? 1 : 2}}{3}$`).replace(TOPPED, (m, c, k) => `$${topped(m, c, k)}$`).replace(SMALL, (m) => `$${low(m)}$`).replace(RAISED, (m) => (/^[¹²³]$/.test(m) ? m : `$${high(m)}$`)).replace(/[′″]+/g, (m) => `$${m.replace(/′/g, "'").replace(/″/g, "''")}$`)
  .split(/((?<!\\)\$[^$]*(?<!\\)\$)/).map((t, i) => (i % 2 ? inside(t) : t.replace(/./gu, (c) => (sign(c) ? `$${sign(c)}$` : c)))).join('')
/** One bracket without its partner, or a lone \ at the end, would take the rest of the document with it. */
function even(s: string): string {
  const open: number[] = [], odd = new Set<number>()
  for (let i = 0; i < s.length; i++) { if (s[i] === '\\') { if (i === s.length - 1) odd.add(i); i++ } else if (s[i] === '{') open.push(i); else if (s[i] === '}' && open.pop() === undefined) odd.add(i) }
  open.forEach((i) => odd.add(i))
  return odd.size ? [...s.split('')].map((c, i) => (!odd.has(i) ? c : c === '\\' ? '\\textbackslash{}' : `\\${c}`)).join('') : s
}
/** What only works in maths, typed without the dollar signs: \theta, \theta_0, \frac{1}{T}, 90^\circ. */
const MATHS = new RegExp(`((?<!\\\\)\\^(?:\\{[^{}$]*\\}|\\\\circ(?![A-Za-z]))|\\\\(?:frac\\{[^{}$]*\\}\\{[^{}$]*\\}|(?:sqrt|vec|bar|hat|dot)\\{[^{}$]*\\}|(?:${[...new Set(Object.values(SIGNS)), 'times', 'pm', 'div', 'circ', 'rightarrow', 'to'].filter((w) => w !== '-').join('|')})(?![A-Za-z]))(?:[_^](?:\\{[^{}$]*\\}|[-+]?[A-Za-z0-9]+))*)`)
/** Make typed words safe for LaTeX, leaving maths and commands alone. $5 is money, and the 2 in cm^2 goes up. */
export const safe = (s: string): string => even(pieces(s).map((p) => (p.keep ? (/^(\$|\\\()/.test(p.text) ? inside(p.text) : p.text) : p.text.split(MATHS).map((t, i, all) => (i % 2 ? `$${inside(t.replace(/([_^])([-+]?[A-Za-z0-9]+)/g, '$1{$2}'))}$` : words(t, all))).join(''))).join('')).replace(/^\s*(?=\[)/, '{}') // after \\ or \toprule, LaTeX takes [NaOH] for a length
const words = (t: string, all: string[]) => signs(t
  .replace(/(?<!\\)([&%#_$])/g, '\\$1').replace(/(?<!\\)"([^"]*)(?<!\\)"/g, "``$1''")
  .replace(/(?<=[\p{L}\p{N})\]])\^([-+−]?[\p{L}\p{N}]+)/gu, (_m, a: string) => `$^{${a.replace('−', '-')}}$`).replace(/(?<![\\$])\^/g, '\\textasciicircum{}')
  .replace(/(?<![\\$])[<>]/g, '$$$&$$').replace(/(?<![\\$])\|/g, (m) => (all.some((x) => /\\(?:verb|lstinline|mintinline)/.test(x)) ? m : '$|$')).replace(/(^|\s)~(?=\d)/g, '$1$\\sim$'))
/** The other way, for showing in a box again. Only changes what would come back just the same. */
export function unsafe(s: string): string {
  s = s.trim()
  const bare = pieces(s.replace(/^\{\}(?=\[)/, '')).map((p) => (p.keep ? p.text : p.text.replace(/\\([&%#_$])/g, '$1'))).join('')
  const nice = bare.replace(/``((?:(?!'').)*)''/g, '"$1"').replace(/\$([<>|])\$/g, '$1').replace(/\$\^\{([^{}$]*)\}\$/g, (_m, a: string) => (/^[-+]?[\p{L}\p{N}]+$/u.test(a) ? `^${a}` : `^{${a}}`)).replace(/\$\\sim\$(?=\d)/g, '~').replace(/\\textasciicircum\{\}/g, '^')
  const signed = nice.replace(/\$(?:\\([A-Za-z]+)|(-))\$/g, (m, w, d) => Object.keys(SIGNS).find((k) => SIGNS[k] === (w ?? d)) ?? m).replace(/\$_\{([\d+\-=()aeoxhklmnpstijruv]+)\}\$/g, (_m, a: string) => [...a].map((c) => LOW[DOWN.indexOf(c)]).join(''))
  return [signed, nice, bare].find((x) => safe(x) === s) ?? s
}

const clean = (p: string) => p.split('/').reduce<string[]>((a, x) => { if (x === '..' && a.length && a.at(-1) !== '..') a.pop(); else if (x && x !== '.') a.push(x); return a }, []).join('/')
const between = (dir: string, to: string) => { const a = dir ? dir.split('/') : [], b = to.split('/'); while (a.length && b.length > 1 && a[0] === b[0]) { a.shift(); b.shift() } return [...a.map(() => '..'), ...b].join('/') }
/** What to write in \input to bring in a file. */
export const inputName = (path: string, root: string) => between(root.slice(0, Math.max(0, root.lastIndexOf('/'))), path).replace(/\.tex$/i, '')
const NAMES = /(\\(?:input|include|includeonly|subfile|includegraphics|addbibresource|bibliography|lstinputlisting|includepdf|includestandalone|verbatiminput|csvautotabular|csvautobooktabular|csvreader|pgfplotstableread)\*?\s*(?:\[[^\]]*\]\s*)?\{)([^{}\\#]*)(\})/g
export const moved = (p: string, from: string, to: string) => (p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : p)
/**
 * A file or folder was renamed: change every place a document names it. `dirs` are the folders LaTeX looked from, and
 * `now` the ones it looks from afterwards. If the main document itself has moved, `has` says which names were real files.
 */
export function follow(src: string, dirs: string[], from: string, to: string, now = dirs.map((d) => moved(d, from, to)), has: (p: string) => boolean = () => false): string {
  const bare = (p: string) => p.replace(/\.(tex|bib|png|jpe?g|pdf|eps)$/i, '')
  const one = (raw: string) => {
    const name = raw.trim(); if (!name || name.startsWith('/')) return raw
    for (const [i, d] of dirs.entries()) {
      const at = clean(`${d}/${name}`), short = at !== from && at === bare(from) && !/\.\w{2,4}$/.test(name)
      if (!short && moved(at, from, to) === at && (d === now[i] || !has(at))) continue
      const next = between(now[i], short ? bare(to) : moved(at, from, to))
      return next === clean(name) ? raw : raw.replace(name, () => (name.startsWith('./') ? './' : '') + next)
    }
    return raw
  }
  const folders = (list: string) => list.replace(/\{([^{}]*)\}/g, (m, n: string) => { const at = clean(`${dirs[0]}/${n}`), next = moved(at, from, to); return next === at && dirs[0] === now[0] ? m : `{${between(now[0], next)}/}` })
  return src.replace(NAMES, (_m, a, names: string, z) => a + names.split(',').map(one).join(',') + z).replace(/(\\graphicspath\s*\{)((?:\s*\{[^{}]*\})+)/, (_m, a, l: string) => a + folders(l))
}

const CODE = /\\(begin|end)\s*\{(verbatim|Verbatim|lstlisting|minted|tikzpicture|circuitikz|axis|equation|align|alignat|gather|multline|eqnarray|displaymath|flalign|math|filecontents)\*?\}/g
/** Is the writing at the end of `before` ordinary words, and not maths, code, a comment or a name? */
export function inProse(before: string): boolean {
  const start = before.search(/\\begin\s*\{document\}/)
  if (start < 0 && /\\documentclass/.test(before)) return false
  if ([...before.matchAll(CODE)].at(-1)?.[1] === 'begin') return false
  const line = before.slice(before.lastIndexOf('\n') + 1), para = before.slice(Math.max(before.search(/\n[ \t]*\n(?![\s\S]*\n[ \t]*\n)/), 0)).replace(/(^|[^\\])%.*$/gm, '$1').replace(/\\[\\$]/g, '')
  if (/(^|[^\\])%/.test(line) || /\\verb\*?(\W)(?:(?!\1).)*$/.test(line)) return false
  if (((para.match(/\$/g) ?? []).length & 1) || para.lastIndexOf('\\[') > para.lastIndexOf('\\]') || para.lastIndexOf('\\(') > para.lastIndexOf('\\)')) return false
  return !/\\(?:input|include|includegraphics|label|[A-Za-z]*ref|[A-Za-z]*cite[A-Za-z]*|url|href|path|usepackage|addbibresource|bibliography|texttt|lstinline|mintinline|begin|end|vspace|hspace|def|newcommand|renewcommand|directlua)\*?(?:\s*\[[^\]]*\])*(?:\s*\{[^{}]*\})?\s*[{[][^{}]*$/.test(para)
}
/** What a key just typed should turn into: quotes that print as quotes, and a per cent sign after a number that doesn't hide the rest of the line. */
export function asTyped(key: string, before: string, after = ''): { back: number; put: string; ahead?: number } | undefined {
  // The editor adds \] after \[ by itself. Typing \] then steps over it, and the [ in \\[2pt] shouldn’t have had one.
  if (key === '[' || key === ']' || key === ')') {
    const slashes = /(\\*).$/.exec(before)![1].length, close = key === ')' ? '\\)' : '\\]'
    return after.startsWith(close) && (key === '[' ? slashes > 1 && slashes % 2 === 0 : slashes % 2 === 1) ? { back: 0, put: '', ahead: 2 } : undefined
  }
  if (key !== '"' && key !== '%') return
  const was = before.slice(0, -1)
  if (key === '%') return /\d$/.test(was) && inProse(was) ? { back: 1, put: '\\%' } : undefined
  // Typed twice, it's a plain " after all.
  if (/(``|'')$/.test(was)) return { back: 3, put: '"' }
  if (/["\\]$/.test(was) || !inProse(was)) return
  return { back: 1, put: /(^|[\s([{~–—-])$/.test(was) ? '``' : "''" }
}
