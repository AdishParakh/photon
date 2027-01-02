// Turns the equations inside Word files (OMML, which is also what Google Docs exports) into LaTeX.
export interface Node { n: string; a: Record<string, string>; c: Node[]; t: string }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s: string) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1))) : ENT[e] ?? m))
/** A small XML reader. Text sits in nodes named "#". It ignores doctypes, so nothing outside the file is ever loaded. */
export function xml(s: string): Node {
  const top: Node = { n: '', a: {}, c: [], t: '' }, stack = [top]
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g
  for (let m; (m = re.exec(s)); ) {
    const at = stack.at(-1)!
    if (m[1] !== undefined || m[6] !== undefined) at.c.push({ n: '#', a: {}, c: [], t: m[1] ?? decode(m[6]) })
    else if (m[2]) { if (stack.length > 1) stack.pop() }
    else if (m[3]) {
      const node: Node = { n: m[3], a: {}, c: [], t: '' }
      for (const x of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.a[x[1]] = decode(x[2] ?? x[3])
      at.c.push(node)
      if (!m[5]) { if (stack.length > 400) throw new Error('This file is nested too deeply to read.'); stack.push(node) }
    }
  }
  return top
}
export const kid = (x: Node | undefined, n: string) => x?.c.find((c) => c.n === n)
export const kids = (x: Node | undefined, n: string) => x?.c.filter((c) => c.n === n) ?? []
export const all = (x: Node, n: string): Node[] => x.c.flatMap((c) => (c.n === n ? [c] : all(c, n)))
export const textOf = (x: Node): string => (x.n === '#' ? x.t : x.c.map(textOf).join(''))
const val = (x: Node | undefined, n: string) => { const k = kid(x, n); return k && (k.a['m:val'] ?? k.a['w:val'] ?? '') }

const pairs = (s: string) => Object.fromEntries(s.trim().split(/\s+/).map((x) => { const c = [...x][0]; return [c, x.slice(c.length)] }))
/** Symbols and the command for each. */
export const SYMBOL: Record<string, string> = pairs(String.raw`α\alpha β\beta γ\gamma δ\delta ε\varepsilon ϵ\epsilon ζ\zeta η\eta θ\theta ϑ\vartheta ι\iota κ\kappa λ\lambda μ\mu µ\mu ν\nu ξ\xi π\pi ϖ\varpi ρ\rho ϱ\varrho σ\sigma ς\varsigma τ\tau υ\upsilon φ\varphi ϕ\phi χ\chi ψ\psi ω\omega Γ\Gamma Δ\Delta Θ\Theta Λ\Lambda Ξ\Xi Π\Pi Σ\Sigma Υ\Upsilon Φ\Phi Ψ\Psi Ω\Omega Ω\Omega ∆\Delta
×\times ÷\div ·\cdot ⋅\cdot ∙\cdot ±\pm ∓\mp ∗\ast ⋆\star ∘\circ ⊕\oplus ⊗\otimes ⊙\odot ≤\leq ≥\geq ⩽\leq ⩾\geq ≠\neq ≈\approx ≃\simeq ≅\cong ≡\equiv ∼\sim ∝\propto ≪\ll ≫\gg ≺\prec ≻\succ ∈\in ∉\notin ∋\ni ⊂\subset ⊃\supset ⊆\subseteq ⊇\supseteq ∪\cup ∩\cap ∅\emptyset ∖\setminus ∀\forall ∃\exists ∄\nexists ¬\neg ∧\wedge ∨\vee ⊥\perp ∥\parallel ∣\mid ∠\angle ∡\measuredangle △\triangle □\square
→\rightarrow ←\leftarrow ↔\leftrightarrow ⇒\Rightarrow ⇐\Leftarrow ⇔\Leftrightarrow ↑\uparrow ↓\downarrow ↦\mapsto ⟶\longrightarrow ⟹\Longrightarrow ⇌\rightleftharpoons ⇄\rightleftarrows ∞\infty ∂\partial ∇\nabla ∑\sum ∏\prod ∐\coprod ∫\int ∬\iint ∭\iiint ∮\oint √\surd …\ldots ⋯\cdots ⋮\vdots ⋱\ddots ∴\therefore ∵\because ℏ\hbar ℎh ℓ\ell ℜ\Re ℑ\Im ℵ\aleph ℝ\mathbb{R} ℕ\mathbb{N} ℤ\mathbb{Z} ℚ\mathbb{Q} ℂ\mathbb{C} ⟨\langle ⟩\rangle 〈\langle 〉\rangle ⌊\lfloor ⌋\rfloor ⌈\lceil ⌉\rceil ‖\| †\dagger ‡\ddagger °^{\circ} ′' ″'' ‴''' −- –- —- ∕/ ⁄/ ∶: £\text{£} €\text{€} Å\text{Å}`)
const NAMES = 'arcsin|arccos|arctan|sinh|cosh|tanh|coth|sin|cos|tan|cot|sec|csc|log|ln|lim|max|min|exp|det|dim|gcd|sup|inf|arg|deg|ker'
const ACC: Record<string, string> = { '̂': 'hat', '^': 'hat', '̃': 'tilde', '~': 'tilde', '̄': 'bar', '¯': 'bar', '̅': 'overline', '⃗': 'vec', '→': 'vec', '⃖': 'overleftarrow', '̇': 'dot', '̈': 'ddot', '⃛': 'dddot', '̌': 'check', '̆': 'breve', '́': 'acute', '̀': 'grave' }
const NARY: Record<string, string> = { '∑': '\\sum', '∏': '\\prod', '∐': '\\coprod', '∫': '\\int', '∬': '\\iint', '∭': '\\iiint', '∮': '\\oint', '⋃': '\\bigcup', '⋂': '\\bigcap', '⋁': '\\bigvee', '⋀': '\\bigwedge' }
const FENCE: Record<string, string> = { '{': '\\{', '}': '\\}', '|': '|', '‖': '\\|', '⟨': '\\langle ', '⟩': '\\rangle ', '〈': '\\langle ', '〉': '\\rangle ', '⌊': '\\lfloor ', '⌋': '\\rfloor ', '⌈': '\\lceil ', '⌉': '\\rceil ', '<': '\\langle ', '>': '\\rangle ', '': '.' }
const ESC: Record<string, string> = { '\\': '\\backslash ', '{': '\\{', '}': '\\}', '%': '\\%', '#': '\\#', '&': '\\&', $: '\\$', _: '\\_', '^': '\\hat{}', '~': '\\sim ', '\u00a0': '~' }

const UP = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ', DOWN = '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₙₘₜ', UPS = '0123456789+-=()ni', DOWNS = '0123456789+-=()aeoxnmt'
/** Short words people type inside an equation, which would otherwise be read as letters multiplied together. */
const WORD = /^(if|is|or|and|for|the|of|at|as|to|in|on|by|let|not|so|but|all|any)$/
/** Typed characters inside an equation. */
export function mathText(s: string, upright = false): string {
  // Letters from the mathematical alphabets are ordinary letters to LaTeX.
  const plain = [...s].map((c) => { const p = c.codePointAt(0)!; return p >= 0x1d400 && p <= 0x1d7ff ? c.normalize('NFKC') : c }).join('').replace(/\u2061/g, ' ').replace(/[\u00ad\u200b-\u200f\u2060-\u2064\ufe0f\ufeff]/g, '')
  let out = ''
  for (const m of plain.matchAll(/[A-Za-z]+|\s+|[⁰¹²³⁴-ⁿⁱ]+|[₀-₎ₐ-ₜ]+|[^A-Za-z\s]/gu)) {
    const x = m[0], before = plain.slice(0, m.index), after = plain.slice(m.index + x.length)
    if (/^\s/.test(x)) { if (x.includes('\u00a0') || x.length > 2 || (upright && /[A-Za-z]$/.test(before) && /^[A-Za-z]/.test(after))) out += '~'; continue }
    if ([...x].every((c) => UP.includes(c)) || [...x].every((c) => DOWN.includes(c))) { const up = UP.includes(x[0]); out += `${out ? '' : '{}'}${up ? '^' : '_'}{${[...x].map((c) => (up ? UPS[UP.indexOf(c)] : DOWNS[DOWN.indexOf(c)])).join('')}}`; continue }
    if (/^[A-Za-z]/.test(x)) {
      const fn = new RegExp(`^(${NAMES})$`).exec(x)
      if (!fn && (x.length > 3 || (WORD.test(x) && /(^|[^\s+\-−*/=(^])\s+$|^$/.test(before) && /^(\s+[^\s+\-−*/=)^]|\s*$)/.test(after) && /\s/.test(plain)))) { const gap = /\s$/.test(before) && !out.endsWith('~') ? '~' : ''; out += upright && x === plain ? `\\mathrm{${x}}` : `${gap}\\text{${x}}${/^\s/.test(after) ? '~' : ''}`; continue }
      out += fn ? `\\${x} ` : upright && x.length > 1 ? `\\mathrm{${x}}` : upright ? `\\mathrm{${x}}` : x
      continue
    }
    const sym = SYMBOL[x]
    out += ESC[x] ?? (sym === undefined ? (x.codePointAt(0)! < 128 ? x : `\\text{${x}}`) : /[a-zA-Z]$/.test(sym) && sym[0] === '\\' ? sym + ' ' : sym)
  }
  // "constant value" reads better as one piece of text than as two that touch.
  return out.replace(/(?<=\\text\{[^{}]*)\}~+\\text\{/g, ' ').replace(/~~+/g, '~')
}
const tidy = (s: string) => s.replace(/ +(?=[\^_{}),.;:=+\-*/&|\]]|$)/g, '').replace(/ {2,}/g, ' ').replace(/^~+|~+$/g, '').trim()
const one = (s: string) => (/^(\w|\\[a-zA-Z]+)$/.test(s) ? s : `{${s}}`)

export function omml(x: Node | undefined): string { return tidy(body(x)) }
function body(x: Node | undefined): string { return x ? x.c.map(el).join('') : '' }
function el(x: Node): string {
  const p = kid(x, x.n + 'Pr'), g = (n: string) => omml(kid(x, n))
  switch (x.n) {
    case 'm:r': {
      const pr = kid(x, 'm:rPr'), t = kids(x, 'm:t').map(textOf).join('')
      if (kid(pr, 'm:nor')) return t.trim() ? `\\text{${t.replace(/\\/g, '\u0000').replace(/([%#&$_{}])/g, '\\$1').replace(/\u0000/g, '\\textbackslash{}').replace(/\^/g, '\\textasciicircum{}').replace(/~/g, '\\textasciitilde{}').replace(/^\s+|\s+$/g, '~')}}` : '~'
      const sty = val(pr, 'm:sty'), scr = val(pr, 'm:scr')
      const m = mathText(t, sty === 'p' && !scr)
      return scr === 'double-struck' ? `\\mathbb{${m}}` : scr === 'script' ? `\\mathcal{${m}}` : sty === 'b' || sty === 'bi' ? `\\boldsymbol{${m}}` : m
    }
    case 'm:f': { const t = val(p, 'm:type'); return t === 'lin' || t === 'skw' ? `${one(g('m:num'))}/${one(g('m:den'))}` : t === 'noBar' ? `\\binom{${g('m:num')}}{${g('m:den')}}` : `\\frac{${g('m:num')}}{${g('m:den')}}` }
    case 'm:sSup': return base(g('m:e')) + sup(g('m:sup'))
    case 'm:sSub': return `${under(g('m:e'))}_{${g('m:sub')}}`
    case 'm:sSubSup': return `${under(g('m:e'))}_{${g('m:sub')}}${sup(g('m:sup'))}`
    case 'm:sPre': return `{}_{${g('m:sub')}}^{${g('m:sup')}}${g('m:e')}`
    case 'm:rad': { const d = g('m:deg'); return `\\sqrt${d ? `[${d.includes(']') ? `{${d}}` : d}]` : ''}{${g('m:e')}}` }
    case 'm:nary': {
      const c = val(p, 'm:chr') ?? '∫', a = g('m:sub'), b = g('m:sup')
      return `${NARY[c] ?? mathText(c).trim()}${a ? `_{${a}}` : ''}${b ? `^{${b}}` : ''} ${g('m:e')} `
    }
    case 'm:d': {
      const a = val(p, 'm:begChr') ?? '(', b = val(p, 'm:endChr') ?? ')', inner = kids(x, 'm:e').map((e) => omml(e)).join(val(p, 'm:sepChr') === undefined ? ', ' : mathText(val(p, 'm:sepChr')!))
      // A bracket round one array is a matrix or a set of cases.
      const arr = /^\\begin\{(matrix|aligned)\}([\s\S]*)\\end\{\1\}$/.exec(inner)
      if (arr && (arr[2].match(/\\begin/g) ?? []).length === 0) {
        if (a === '{' && !b) return `\\begin{cases}${arr[2]}\\end{cases}`
        const k = arr[1] === 'matrix' && ({ '()': 'p', '[]': 'b', '||': 'v', '{}': 'B', '‖‖': 'V' } as Record<string, string>)[a + b]
        if (k) return `\\begin{${k}matrix}${arr[2]}\\end{${k}matrix}`
      }
      const big = /\\(frac|sum|prod|int|sqrt|begin|binom)/.test(inner) || !a || !b, F = (c: string) => FENCE[c] ?? mathText(c).trim(), grows = (c: string) => c in FENCE || /^[()[\]/]$/.test(c)
      return big ? `${grows(a) ? `\\left${F(a)}` : `${F(a)}\\left.`}${/[a-z]$/.test(F(a)) ? ' ' : ''}${inner}\\right${grows(b) ? F(b) : `.${F(b)}`}` : `${F(a)}${inner}${F(b)}`
    }
    case 'm:func': { const f = g('m:fName'); return `${/^\\(text|mathrm)\{([A-Za-z]+)\}$/.test(f) ? f.replace(/^\\\w+/, '\\operatorname') : f}${/^\(/.test(g('m:e')) ? '' : ' '}${g('m:e')} ` }
    case 'm:limLow': { const e = g('m:e'); return /^\\(lim|max|min|sup|inf|sum|prod)$/.test(e) ? `${e}_{${g('m:lim')}} ` : `\\underset{${g('m:lim')}}{${e}}` }
    case 'm:limUpp': return `\\overset{${g('m:lim')}}{${g('m:e')}}`
    case 'm:acc': { const c = val(p, 'm:chr') ?? '̂', e = g('m:e'), k = ACC[c] ?? 'hat'; return `\\${e.length > 2 && !/^\\[a-z]+$/i.test(e) ? ({ hat: 'widehat', tilde: 'widetilde', bar: 'overline', vec: 'overrightarrow' } as Record<string, string>)[k] ?? k : k}{${e}}` }
    case 'm:bar': return `\\${val(p, 'm:pos') === 'top' ? 'overline' : 'underline'}{${g('m:e')}}`
    case 'm:groupChr': { const c = val(p, 'm:chr') ?? '⏟'; return c === '⏞' ? `\\overbrace{${g('m:e')}}` : c === '⏟' ? `\\underbrace{${g('m:e')}}` : `\\overset{${mathText(c).trim()}}{${g('m:e')}}` }
    case 'm:borderBox': return `\\boxed{${g('m:e')}}`
    case 'm:m': return `\\begin{matrix}${kids(x, 'm:mr').map((r) => kids(r, 'm:e').map((e) => omml(e)).join(' & ')).join(' \\\\ ')}\\end{matrix}`
    case 'm:eqArr': return `\\begin{aligned}${kids(x, 'm:e').map((e) => omml(e).replace(/\\&/g, '&')).join(' \\\\ ').replace(/^(?=\s*\[)/, '{}')}\\end{aligned}`
    case 'm:ctrlPr': case 'm:rPr': case '#': return ''
    default: return x.n.endsWith('Pr') ? '' : body(x)
  }
}
const base = (s: string) => (!s ? '{}' : s.length === 1 || /^\w_\{[^{}]*\}$/.test(s) || /^\\[a-zA-Z]+$/.test(s) || /^\\(vec|hat|bar|dot|mathrm|text|mathbb|boldsymbol|overline)\{[^{}]*\}$/.test(s) || /^\([^()]*\)$/.test(s) || /^\\left[\s\S]*\\right.$/.test(s) ? s : `{${s}}`)
/** What a subscript goes under. One that already has a subscript needs braces, or LaTeX stops. */
const under = (s: string) => (s.endsWith('}') && s.includes('_{') && !s.startsWith('\\') ? `{${s}}` : base(s))
const sup = (s: string) => (/^'+$/.test(s) ? s : s === '^{\\circ}' ? s : `^{${s}}`)
