// Formulas typed the way people write them: 4pi^2 L/T^2, a sin(bx + c) + d. Read, worked out, differentiated and turned into LaTeX.
export type Expr =
  | { t: 'n'; v: number; s?: string }
  | { t: 'v'; name: string }
  | { t: 'c'; name: 'pi' | 'e' | 'deg' }
  | { t: '+' | '-' | '*' | '/' | '^'; a: Expr; b: Expr }
  | { t: 'neg'; a: Expr }
  | { t: 'f'; name: Fn; a: Expr }
export const FUNCTIONS = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'exp', 'ln', 'log', 'sqrt', 'cbrt', 'abs'] as const
export type Fn = (typeof FUNCTIONS)[number]
/** `names` are the quantities already known about. `single` reads anything else as one-letter names side by side, so bx is b times x. */
export interface ReadOptions { names?: string[]; single?: boolean }
/** Its message is written for the person typing. */
export class ExprError extends Error {}

const ALIAS: Record<string, Fn> = { arcsin: 'asin', arccos: 'acos', arctan: 'atan', log10: 'log', root: 'sqrt' }
const GREEK: Record<string, string> = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta', κ: 'kappa', λ: 'lambda', μ: 'mu', µ: 'mu', ν: 'nu', ξ: 'xi', π: 'pi', ρ: 'rho', σ: 'sigma', τ: 'tau', φ: 'phi', χ: 'chi', ψ: 'psi', ω: 'omega', Γ: 'Gamma', Δ: 'Delta', Θ: 'Theta', Λ: 'Lambda', Σ: 'Sigma', Φ: 'Phi', Ψ: 'Psi', Ω: 'Omega' }
const WORDS = new Set(Object.values(GREEK))
const UP: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-' }
const alias = (s: string) => (Object.hasOwn(ALIAS, s) ? ALIAS[s] : undefined)
const isFn = (s: string): s is Fn => (FUNCTIONS as readonly string[]).includes(s)
type Tok = { k: 'n' | 'id' | 'op'; s: string; sp?: boolean }

/** One typed word can be several quantities side by side. Cut it at the longest names first. */
function cut(word: string, o: ReadOptions): string[] {
  const known = new Set(o.names ?? [])
  if (known.has(word) || isFn(word) || alias(word) || word === 'pi' || word === 'e' || (WORDS.has(word) && !o.names?.length)) return [word]
  if (!o.single && !o.names?.length) return [word]
  const out: string[] = []
  for (let i = 0; i < word.length; ) {
    let hit = ''
    for (const n of [...known, 'pi', ...WORDS, ...FUNCTIONS]) if (n.length > hit.length && word.startsWith(n, i) && (n.length > 1 || known.has(n)) && (!isFn(n) || i + n.length === word.length)) hit = n
    hit ||= /^[A-Za-z](_[A-Za-z0-9]+|[0-9]+)?'*/.exec(word.slice(i))?.[0] ?? word[i]
    out.push(hit); i += hit.length
  }
  // Without `single`, only cut a word when every piece is something known. Otherwise it's a name of its own.
  return o.single || out.every((x) => known.has(x) || x === 'pi' || x === 'e' || isFn(x)) ? out : [word]
}
function tokens(src: string, o: ReadOptions): Tok[] {
  let s = src.replace(/[−–]/g, '-').replace(/[×·⋅∙]/g, '*').replace(/÷/g, '/').replace(/\*\*/g, '^').replace(/√/g, ' sqrt ').replace(/[\[{]/g, '(').replace(/[\]}]/g, ')')
  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+/g, (m) => `^(${[...m].map((c) => UP[c]).join('')})`).replace(/∆/g, 'Δ').replace(/\u2126/g, 'Ω')
  // A Greek letter is a quantity of its own, so πr is pi times r. A delta belongs to what follows it, as in Δt.
  s = s.replace(/(_?)([α-ωΑ-Ωµ])(?=([A-Za-z])?)/gu, (_, low, c, next) => (GREEK[c] ? `${low || ' '}${GREEK[c]}${next && !/[Δδ]/.test(c) ? ' ' : ''}` : low + c))
  const out: Tok[] = []
  for (let i = 0; i < s.length; ) {
    const r = s.slice(i), sp = /^\s+/.exec(r)
    if (sp) { i += sp[0].length; if (out.length) out.at(-1)!.sp = true; continue }
    const n = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(r)
    if (n) { out.push({ k: 'n', s: n[0] }); i += n[0].length; continue }
    const w = /^[A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9]+)*'*/.exec(r)
    if (w) { for (const x of cut(w[0], o)) out.push({ k: 'id', s: x }); i += w[0].length; continue }
    if (/^[-+*/^()|°]/.test(r)) { out.push({ k: 'op', s: r[0] }); i++; continue }
    if (r[0] === '%') throw new ExprError('Write a percentage as a decimal, so 5% is 0.05.')
    if (r[0] === ',') throw new ExprError('Use a full stop for decimals, not a comma.')
    if (r[0] === '=') throw new ExprError('Leave out the = sign here. Only the right-hand side is needed.')
    throw new ExprError(`“${r[0]}” can’t be used in a formula.`)
  }
  return out
}
export function parse(src: string, o: ReadOptions = {}): Expr {
  const t = tokens(src, o)
  if (!t.length) throw new ExprError('Type a formula first.')
  let i = 0, bars = 0, deep = 0
  const at = (s: string) => t[i]?.k === 'op' && t[i].s === s
  const need = (s: string) => { if (!at(s)) throw new ExprError(s === ')' ? 'A bracket was opened but never closed.' : `Expected “${s}”.`); i++ }
  const sum = (): Expr => {
    if (++deep > 200) throw new ExprError('That formula is too deeply nested.')
    let a = product()
    while (at('+') || at('-')) { const op = t[i++].s as '+' | '-'; a = { t: op, a, b: product() } }
    deep--
    return a
  }
  const starts = () => { const x = t[i]; return !!x && (x.k !== 'op' || x.s === '(' || (x.s === '|' && !bars)) }
  const product = (): Expr => {
    let a = unary()
    for (;;) {
      if (at('*') || at('/')) { const op = t[i++].s as '*' | '/'; a = { t: op, a, b: unary() } }
      else if (starts()) { if (t[i].k === 'n' && t[i - 1]?.k === 'n') throw new ExprError('There are two numbers side by side. Put × or another sign between them.'); a = { t: '*', a, b: power() } }
      else return a
    }
  }
  const unary = (): Expr => { if (at('-')) { i++; return { t: 'neg', a: unary() } } if (at('+')) { i++; return unary() } return power() }
  const power = (): Expr => {
    let a = atom()
    while (at('°')) { i++; a = { t: '*', a, b: { t: 'c', name: 'deg' } } }
    if (at('^')) { i++; const b = at('-') || at('+') ? unary() : power(); return { t: '^', a, b } }
    return a
  }
  const atom = (): Expr => {
    const x = t[i]
    if (!x) throw new ExprError('The formula stops too early.')
    if (x.k === 'n') { i++; return { t: 'n', v: Number(x.s), s: x.s } }
    if (at('(')) { i++; const was = bars; bars = 0; const a = sum(); need(')'); bars = was; return a }
    if (at('|')) { i++; bars++; const a = sum(); if (!at('|')) throw new ExprError('A | was opened but never closed.'); i++; bars--; return { t: 'f', name: 'abs', a } }
    if (x.k === 'op') throw new ExprError(x.s === ')' ? 'There’s a closing bracket with nothing to close.' : `“${x.s}” needs something on both sides.`)
    i++
    const name = x.s, known = o.names?.includes(name), fn = known ? undefined : isFn(name) ? name : alias(name)
    if (fn) {
      let up: Expr | undefined
      if (at('^')) { i++; up = at('-') ? unary() : atom() } // sin^2(x)
      if (!at('(')) { if (fn === 'sqrt' && t[i] && (t[i].k !== 'op')) { const a: Expr = { t: 'f', name: fn, a: atom() }; return a } throw new ExprError(`Put brackets after ${name}, like ${name}(x).`) }
      i++; const was = bars; bars = 0; const a = sum(); need(')'); bars = was
      if (up && up.t === 'neg') throw new ExprError(`${name} to a negative power is unclear. Use arc${name} or 1/${name}(x).`)
      const f: Expr = { t: 'f', name: fn, a }
      return up ? { t: '^', a: f, b: up } : f
    }
    if (!known && (name === 'pi' || name === 'e')) return { t: 'c', name }
    return { t: 'v', name }
  }
  const out = sum()
  if (i < t.length) throw new ExprError(t[i].s === ')' ? 'There’s a closing bracket with nothing to close.' : `“${t[i].s}” isn’t expected there.`)
  return out
}
/** A letter as formulas know it: θ is theta and ΔT is DeltaT. Empty if it has nothing a formula could use. */
export const plainSym = (s: string) => s.normalize('NFC').replace(/[\u2206]/g, 'Δ').replace(/\u2126/g, 'Ω').replace(/./gu, (c) => GREEK[c] ?? c).normalize('NFD').replace(/[^A-Za-z0-9_']/g, '').replace(/^[\d_']+|_+(?='*$)/g, '').replace(/__+/g, '_')
/** What a letter already stands for in every formula, if anything: e, pi, sin. */
export const meant = (s: string) => (s === 'e' ? '2.718' : s === 'pi' ? '3.142' : isFn(s) || alias(s) ? `the function ${s}` : '')
/** Every quantity in the formula, in the order they first appear. */
export function variables(e: Expr): string[] {
  const out = new Set<string>(), go = (x: Expr) => { if (x.t === 'v') out.add(x.name); if ('a' in x) go(x.a); if ('b' in x) go(x.b) }
  go(e); return [...out]
}
const FN: Record<Fn, (x: number) => number> = { sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, exp: Math.exp, ln: Math.log, log: Math.log10, sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs }
export const CONST = { pi: Math.PI, e: Math.E, deg: Math.PI / 180 }
/** NaN when something has no real answer, or a quantity has no value. */
export function evaluate(e: Expr, at: Record<string, number>): number {
  switch (e.t) {
    case 'n': return e.v
    case 'c': return CONST[e.name]
    case 'v': return Object.hasOwn(at, e.name) ? at[e.name] : NaN
    case 'neg': return -evaluate(e.a, at)
    case 'f': return FN[e.name](evaluate(e.a, at))
    case '+': return evaluate(e.a, at) + evaluate(e.b, at)
    case '-': return evaluate(e.a, at) - evaluate(e.b, at)
    case '*': return evaluate(e.a, at) * evaluate(e.b, at)
    case '/': return evaluate(e.a, at) / evaluate(e.b, at)
    case '^': return evaluate(e.a, at) ** evaluate(e.b, at)
  }
}
export const N = (v: number): Expr => ({ t: 'n', v })
const is = (e: Expr, v: number) => e.t === 'n' && e.v === v
const add = (a: Expr, b: Expr): Expr => (is(a, 0) ? b : is(b, 0) ? a : a.t === 'n' && b.t === 'n' ? N(a.v + b.v) : b.t === 'neg' ? sub(a, b.a) : { t: '+', a, b })
const sub = (a: Expr, b: Expr): Expr => (is(b, 0) ? a : is(a, 0) ? neg(b) : a.t === 'n' && b.t === 'n' ? N(a.v - b.v) : { t: '-', a, b })
const neg = (a: Expr): Expr => (a.t === 'neg' ? a.a : a.t === 'n' ? N(-a.v) : { t: 'neg', a })
const mul = (a: Expr, b: Expr): Expr => (is(a, 0) || is(b, 0) ? N(0) : is(a, 1) ? b : is(b, 1) ? a : a.t === 'n' && b.t === 'n' ? N(a.v * b.v) : a.t === 'neg' ? neg(mul(a.a, b)) : b.t === 'neg' ? neg(mul(a, b.a)) : b.t === 'n' ? mul(b, a) : a.t === 'n' && b.t === '*' && b.a.t === 'n' ? mul(N(a.v * b.a.v), b.b) : { t: '*', a, b })
const div = (a: Expr, b: Expr): Expr => (is(a, 0) ? N(0) : is(b, 1) ? a : a.t === 'neg' ? neg(div(a.a, b)) : { t: '/', a, b })
const pow = (a: Expr, b: Expr): Expr => (is(b, 0) ? N(1) : is(b, 1) ? a : { t: '^', a, b })
const f = (name: Fn, a: Expr): Expr => ({ t: 'f', name, a })
const has = (e: Expr, v: string) => variables(e).includes(v)
/** How fast the formula changes with one of its quantities, as another formula. */
export function diff(e: Expr, v: string): Expr {
  if (!has(e, v)) return N(0)
  switch (e.t) {
    case 'v': return N(1)
    case 'neg': return neg(diff(e.a, v))
    case '+': return add(diff(e.a, v), diff(e.b, v))
    case '-': return sub(diff(e.a, v), diff(e.b, v))
    case '*': return add(mul(diff(e.a, v), e.b), mul(e.a, diff(e.b, v)))
    case '/': return has(e.b, v) ? (has(e.a, v) ? div(sub(mul(diff(e.a, v), e.b), mul(e.a, diff(e.b, v))), pow(e.b, N(2))) : neg(div(mul(e.a, diff(e.b, v)), pow(e.b, N(2))))) : div(diff(e.a, v), e.b)
    case '^': {
      if (!has(e.b, v)) return mul(mul(e.b, pow(e.a, e.b.t === 'n' ? N(e.b.v - 1) : sub(e.b, N(1)))), diff(e.a, v))
      const ln = e.a.t === 'c' && e.a.name === 'e' ? N(1) : f('ln', e.a)
      return mul(e, has(e.a, v) ? add(mul(diff(e.b, v), ln), div(mul(e.b, diff(e.a, v)), e.a)) : mul(diff(e.b, v), ln))
    }
    case 'f': {
      const u = e.a, sq = pow(u, N(2)), d: Record<Fn, () => Expr> = {
        sin: () => f('cos', u), cos: () => neg(f('sin', u)), tan: () => div(N(1), pow(f('cos', u), N(2))), asin: () => div(N(1), f('sqrt', sub(N(1), sq))), acos: () => neg(div(N(1), f('sqrt', sub(N(1), sq)))), atan: () => div(N(1), add(N(1), sq)),
        sinh: () => f('cosh', u), cosh: () => f('sinh', u), tanh: () => div(N(1), pow(f('cosh', u), N(2))), exp: () => e, ln: () => div(N(1), u), log: () => div(N(1), mul(u, f('ln', N(10)))), sqrt: () => div(N(1), mul(N(2), e)), cbrt: () => div(N(1), mul(N(3), pow(e, N(2)))), abs: () => div(u, e),
      }
      return mul(d[e.name](), diff(u, v))
    }
  }
  return N(0)
}

/** T_0 becomes T_{0}, theta becomes \theta, and longer names stand upright. */
export function nameTex(name: string): string {
  const [, head, sub, prime] = /^(.*?)(?:_(.+?))?('*)$/.exec(name)!, m = /^([A-Za-z])(\d+)$/.exec(head)
  const one = (s: string) => (WORDS.has(s) ? `\\${s}` : s.length === 1 || /^\d+$/.test(s) ? s : `\\mathrm{${s.replace(/_/g, '\\_')}}`)
  return (m ? `${m[1]}_{${m[2]}}` : one(head)) + (sub ? `_{${one(sub)}}` : '') + prime
}
const numTex = (v: number, s?: string) => { const [m, x] = (s ?? String(v)).toLowerCase().split('e'); return x ? `${m} \\times 10^{${Number(x)}}` : m }
/** `put` swaps a quantity for something else, such as its value, when writing out the working. */
export function toTex(e: Expr, put?: (name: string) => string | undefined): string {
  const P = { '+': 1, '-': 1, neg: 2, '*': 3, '/': 5, '^': 4, f: 5, n: 5, v: 5, c: 5 } as const
  const wrap = (s: string) => `\\left(${s}\\right)`
  const digits = (s: string) => /^[-\d.(]|^\\left\(/.test(s)
  const go = (x: Expr): string => {
    switch (x.t) {
      case 'n': return numTex(x.v, x.s)
      case 'c': return x.name === 'pi' ? '\\pi' : x.name === 'deg' ? '^{\\circ}' : '\\mathrm{e}'
      case 'v': return put?.(x.name) ?? nameTex(x.name)
      case 'neg': return `-${P[x.a.t] < 3 ? wrap(go(x.a)) : go(x.a)}`
      case '+': case '-': return `${go(x.a)} ${x.t} ${x.b.t === 'neg' || (x.t === '-' && P[x.b.t] === 1) || (x.b.t === 'n' && x.b.v < 0) ? wrap(go(x.b)) : go(x.b)}`
      case '*': {
        const a = P[x.a.t] < 3 ? wrap(go(x.a)) : go(x.a), b = P[x.b.t] < 3 || (x.b.t === 'n' && x.b.v < 0) ? wrap(go(x.b)) : go(x.b)
        return x.b.t === 'c' && x.b.name === 'deg' ? a + b : put || (digits(b) && !b.startsWith('\\left(')) ? `${a} \\times ${b}` : `${a} ${b}`
      }
      case '/': return `\\frac{${go(x.a)}}{${go(x.b)}}`
      case '^': {
        if (x.a.t === 'f' && !/^(sqrt|cbrt|abs|exp)$/.test(x.a.name) && x.b.t === 'n' && x.b.v > 0) return go(x.a).replace(/^(\\operatorname\{\w+\}|\\\w+)/, (m) => `${m}^{${go(x.b)}}`)
        const a = go(x.a), simple = x.a.t === 'v' ? !put?.(x.a.name) : x.a.t === 'c' || (x.a.t === 'n' && x.a.v >= 0 && !/times/.test(a)) || (x.a.t === 'f' && x.a.name === 'abs')
        return `${simple ? a : wrap(a)}^{${go(x.b)}}`
      }
      case 'f': {
        const a = go(x.a)
        if (x.name === 'sqrt') return `\\sqrt{${a}}`
        if (x.name === 'cbrt') return `\\sqrt[3]{${a}}`
        if (x.name === 'abs') return `\\left|${a}\\right|`
        if (x.name === 'exp') return `\\mathrm{e}^{${a}}`
        return `${{ asin: '\\arcsin', acos: '\\arccos', atan: '\\arctan' }[x.name as string] ?? (x.name === 'log' ? '\\log_{10}' : `\\${x.name}`)}${wrap(a)}`
      }
    }
  }
  return go(e)
}
