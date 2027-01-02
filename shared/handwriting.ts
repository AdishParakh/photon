// Turning a photo of maths into LaTeX: getting the picture ready for the model, and its answer ready for the document.
// The model is TexTeller 3.0. It sees one line of maths, in grey, 448 pixels square, and writes LaTeX a few letters at a time.

export interface Grey { w: number; h: number; d: Uint8ClampedArray; /** The photo’s own shades, dark on light, when `d` only shows where its writing is. */ photo?: Uint8ClampedArray }
export const SIDE = 448
const START = 0, END = 2, LONGEST = 600

export function greyOf(p: { width: number; height: number; data: ArrayLike<number> }): Grey {
  const n = p.width * p.height, d = new Uint8ClampedArray(n)
  for (let i = 0; i < n; i++) d[i] = 0.2989 * p.data[i * 4] + 0.587 * p.data[i * 4 + 1] + 0.114 * p.data[i * 4 + 2]
  return { w: p.width, h: p.height, d }
}
export function crop(g: Grey, x: number, y: number, w: number, h: number): Grey {
  const a = Math.max(0, Math.min(g.w - 1, Math.round(x))), b = Math.max(0, Math.min(g.h - 1, Math.round(y))), W = Math.max(1, Math.min(g.w - a, Math.round(w))), H = Math.max(1, Math.min(g.h - b, Math.round(h))), d = new Uint8ClampedArray(W * H)
  for (let r = 0; r < H; r++) d.set(g.d.subarray((b + r) * g.w + a, (b + r) * g.w + a + W), r * W)
  return { w: W, h: H, d }
}

/** One pass along rows or columns, with a window of 2r + 1: the largest value in it, or the average. */
function slide(src: Float32Array, w: number, h: number, r: number, down: boolean, max: boolean): Float32Array {
  const out = new Float32Array(src.length), n = down ? h : w, m = down ? w : h, step = down ? w : 1, q = new Int32Array(n)
  for (let k = 0; k < m; k++) {
    const at = down ? k : k * w
    if (max) for (let i = 0, head = 0, tail = 0, next = 0; i < n; i++) {
      for (; next < n && next <= i + r; next++) { while (tail > head && src[at + q[tail - 1] * step] <= src[at + next * step]) tail--; q[tail++] = next }
      while (q[head] < i - r) head++
      out[at + i * step] = src[at + q[head] * step]
    } else for (let i = 0, sum = 0, from = 0, to = 0; i < n; i++) {
      for (; to < n && to <= i + r; to++) sum += src[at + to * step]
      for (; from < i - r; from++) sum -= src[at + from * step]
      out[at + i * step] = sum / (to - from)
    }
  }
  return out
}
const box = (s: Float32Array, w: number, h: number, r: number) => slide(slide(s, w, h, r, false, false), w, h, r, true, false)

/** Where the writing is, as black on white, whatever the light was like: shadows, yellow paper, a whiteboard or a blackboard. Nothing if there’s no writing. */
export function clean(g: Grey): Grey | undefined {
  const { w, h } = g, n = w * h, r = Math.max(6, Math.round(Math.max(w, h) / 16))
  if (w < 8 || h < 8) return
  let s: Float32Array = Float32Array.from(g.d)
  const near = box(s, w, h, r)
  // Ink strays much further from what’s round it than the paper beside it does, so cubing shows which of the two is the ink.
  let lean = 0; for (let i = 0; i < n; i++) lean += ((s[i] - near[i]) / 16) ** 3
  const board = lean > 0; if (board) s = s.map((v) => 255 - v)
  // The paper’s own brightness at each point: spread the light over the strokes, then draw it back again, so that only the strokes have gone
  // and the edge of a shadow stays where it was. A little blur first, or one bright speck would set it.
  const wide = (a: Float32Array) => slide(slide(a, w, h, r, false, true), w, h, r, true, true), flip = (a: Float32Array) => a.map((v) => -v), rough = flip(wide(flip(wide(box(s, w, h, 1))))), paper = box(rough, w, h, Math.max(2, r >> 3))
  // Smoothing mustn’t make the dark side of a shadow’s edge look like ink, so the paper is never taken to be lighter than the darkest of it right there.
  const least = slide(slide(flip(rough), w, h, 1, false, true), w, h, 1, true, true); for (let i = 0; i < n; i++) paper[i] = Math.min(paper[i], -least[i])
  // Within r of the sides there’s nothing further out to go by, and shading that deepens towards them would look like ink. So carry on there the way the paper was going.
  const onward = (count: number, lines: number, step: number, next: number) => { if (count > 4 * r) for (let k = 0; k < lines; k++) for (const [side, way] of [[0, 1], [count - 1, -1]]) {
    const at = (i: number) => k * next + (side + way * i) * step, from = rough[at(r + 2)], slope = (from - rough[at(2 * r + 2)]) / r
    if (slope < 0) for (let i = 0; i < r + 2; i++) { const o = at(i); paper[o] = Math.min(paper[o], Math.max(from * 0.7, from + slope * (r + 2 - i))) }
  } }
  onward(w, h, 1, w); onward(h, w, w, 1)
  let dim = 0; for (let i = 0; i < n; i++) { s[i] = Math.min(1, (s[i] + 8) / (paper[i] + 8)); if (paper[i] < 242) dim++ }
  // Where the writing stops and the paper starts: the split that separates the two best.
  const levels = (a: Float32Array) => { const l = new Float64Array(256); for (let i = 0; i < n; i++) l[Math.round(a[i] * 255)]++; return l }, soft = box(s, w, h, 1), blurred = split(levels(soft), 255)
  let hist = levels(s), { cut, low, high } = split(hist, 255)
  // Faint pencil is hardly darker than the grain of a blank page. A little blur takes the grain away, though, and leaves writing at a level of its own.
  // What’s left of the grain is then all over the page, and writing isn’t.
  let under = 0; for (let i = 0; i < n; i++) if (soft[i] * 255 <= blurred.cut + 0.5) under++
  const gap = blurred.high - blurred.low, all = under > n * 0.3
  if (high - low < 22) {
    if (gap < 9 || blurred.apart < 0.78 || all) return
    if (high - low < 12) { s = soft; hist = levels(s); ({ cut, low, high } = blurred) }
  } else if (high - low < 60 && all && gap < (high - low) * 0.45) return
  // Strongly printed lines can be nearer the ink than the paper, so then it’s the ink and the lines that need telling apart.
  const ink = split(hist, cut)
  if (ink.high - ink.low > 30 && ruled(s, w, h, (ink.low + ink.high) / 510, (cut + high) / 510)) { high = ink.high; low = ink.low; cut = ink.cut }
  // Faint ruled lines sit just above the split, so white begins not far past it.
  const white = cut + (high - cut) * 0.45, black = Math.min(low, cut - 1), d = new Uint8ClampedArray(n)
  // Glare on a whiteboard fades the writing along with everything else. Faint lines and noise are gone there, so whatever still shows is writing.
  const glare = !board && dim > n / 50 ? 246 : 999
  for (let i = 0; i < n; i++) d[i] = paper[i] > glare && s[i] < 0.94 ? 0 : (255 * (s[i] * 255 - black)) / (white - black)
  // Shading that gets darker towards the side of the photo leaves a strip along it. If there’s nothing else, the page is empty.
  const strip = (b: Mark) => (b.x0 === 0 && b.x1 <= r) || (b.y0 === 0 && b.y1 <= r) || (b.x1 === w - 1 && b.x0 >= w - 1 - r) || (b.y1 === h - 1 && b.y0 >= h - 1 - r)
  if (!marks(w, h, (i) => d[i] <= 150).some((b) => b.n > 2 && !strip(b))) return
  return { w, h, d, photo: board ? g.d.map((v) => 255 - v) : g.d }
}

/** The level that best separates the darker from the lighter, up to `top`, the average of each, and how much of all the variety that explains. */
function split(hist: Float64Array, top: number) {
  let n = 0, all = 0, squares = 0, best = 0, cut = 0, low = 0, high = 0
  for (let v = 0; v <= top; v++) { n += hist[v]; all += v * hist[v]; squares += v * v * hist[v] }
  for (let v = 0, c = 0, sum = 0; v < top; v++) { c += hist[v]; sum += v * hist[v]; if (!c || c === n) continue; const a = sum / c, b = (all - sum) / (n - c), k = c * (n - c) * (a - b) ** 2; if (k > best) { best = k; cut = v; low = a; high = b } }
  return { cut, low, high, apart: best / Math.max(1, n * squares - all * all) }
}
interface Mark { n: number; /** How many of them are at its edge. */ rim: number; x0: number; y0: number; x1: number; y1: number; first: number }
/** The separate marks in a picture, where `dark` says what counts as one. */
function marks(w: number, h: number, dark: (i: number) => boolean): Mark[] {
  const seen = new Uint8Array(w * h), out: Mark[] = []
  for (let i = 0; i < seen.length; i++) if (!seen[i] && dark(i)) out.push(flood(w, h, i, dark, seen))
  return out
}
function flood(w: number, h: number, first: number, dark: (i: number) => boolean, seen: Uint8Array, each?: (i: number) => void): Mark {
  const b = { n: 0, rim: 0, x0: w, y0: h, x1: 0, y1: 0, first }, stack = [first]
  let out = false
  const to = (k: number) => { if (!seen[k]) { if (!dark(k)) { out = true; return } seen[k] = 1; stack.push(k) } }
  seen[first] = 1
  while (stack.length) {
    const p = stack.pop()!, x = p % w, y = (p - x) / w
    each?.(p); b.n++; if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y
    out = false; if (x) to(p - 1); else out = true; if (x < w - 1) to(p + 1); else out = true; if (y) to(p - w); else out = true; if (y < h - 1) to(p + w); else out = true
    if (out) b.rim++
  }
  return b
}
/** Is what lies between these two shades mostly lines right across the picture, away from anything darker? The soft edge of a pen stroke is that shade too, but never far from the stroke. */
function ruled(s: Float32Array, w: number, h: number, ink: number, cut: number): boolean {
  const near = slide(slide(s.map((v) => (v <= ink ? 1 : 0)), w, h, 3, false, true), w, h, 3, true, true), all = marks(w, h, (i) => s[i] <= cut && near[i] === 0), sum = (l: Mark[]) => l.reduce((t, b) => t + b.n, 0)
  let dark = 0, mid = 0; for (let i = 0; i < s.length; i++) if (s[i] <= ink) dark++; else if (s[i] <= cut) mid++
  // A fraction bar drawn more lightly than its numbers is long and pale too, but it stops short of the edges.
  const line = (b: Mark) => { const x = b.x1 - b.x0 + 1, y = b.y1 - b.y0 + 1; return (b.x0 === 0 || b.y0 === 0 || b.x1 === w - 1 || b.y1 === h - 1) && (x > w * 0.3 || y > h * 0.5) && (Math.min(x, y) < Math.max(x, y) * 0.06 || b.n < x * y * 0.3) }
  return dark > 30 && sum(all) > mid * 0.4 && sum(all.filter(line)) > sum(all) * 0.6
}

/** Just the writing, without the empty paper round it, the odd speck of dirt, or the corner of a desk. It’s cut from the photo as it was, because the model misreads a rough picture less often in its own greys than in hard black and white. */
export function trim(g: Grey): Grey | undefined {
  const { w, h } = g, dark = (i: number) => g.d[i] <= 150, thick = (b?: Mark) => (b ? (2 * b.n) / b.rim : 0), most = (l: Mark[]) => l.reduce<Mark | undefined>((a, b) => (a && a.n >= b.n ? a : b), undefined), atEdge = (b: Mark) => b.x0 === 0 || b.y0 === 0 || b.x1 === w - 1 || b.y1 === h - 1
  let all = marks(w, h, dark)
  const fine = thick(most(all.filter((b) => !atEdge(b)))), right = (b: Mark) => (b.x0 === 0 && b.x1 === w - 1 && b.y1 - b.y0 < h * 0.12) || (b.y0 === 0 && b.y1 === h - 1 && b.x1 - b.x0 < w * 0.12), over = all.filter((b) => atEdge(b) && right(b))
  // One line right across with writing above and below it is a fraction bar that the box was drawn close to.
  const bar = over.length === 1 && over[0].x0 === 0 && [-1, 1].every((k) => all.some((b) => b !== over[0] && !atEdge(b) && b.n > 2 * fine * fine && (k < 0 ? b.y1 < over[0].y0 : b.y0 > over[0].y1))) ? over[0] : undefined
  const edge = all.filter((b) => b !== bar && atEdge(b) && fine > 0 && (thick(b) > 2 * fine + 2 || right(b)))
  if (edge.length) { const d = g.d.slice(), seen = new Uint8Array(w * h); for (const b of edge) flood(w, h, b.first, dark, seen, (i) => { d[i] = 255 }); g = { ...g, d }; all = all.filter((b) => !edge.includes(b)) }
  // A decimal point is about as wide as the pen. Anything much smaller than that is dirt.
  const pen = thick(most(all)), keep = all.filter((b) => b.n >= Math.max(3, 0.3 * pen * pen))
  if (!keep.length) return
  const [x0, y0, x1, y1] = keep.reduce(([a, b, c, d], k) => [Math.min(a, k.x0), Math.min(b, k.y0), Math.max(c, k.x1), Math.max(d, k.y1)], [w, h, 0, 0]), m = Math.max(1, Math.round(pen / 2))
  return crop({ w, h, d: g.photo ?? g.d }, x0 - m, y0 - m, x1 - x0 + 1 + 2 * m + Math.min(0, x0 - m), y1 - y0 + 1 + 2 * m + Math.min(0, y0 - m))
}

/** The same smooth resizing the model was trained with: bicubic, averaging over more pixels when it shrinks. */
export function resize(g: Grey, W: number, H: number): Grey {
  const cubic = (x: number) => { x = Math.abs(x); return x < 1 ? (1.5 * x - 2.5) * x * x + 1 : x < 2 ? ((-0.5 * x + 2.5) * x - 4) * x + 2 : 0 }
  const pass = (src: ArrayLike<number>, w: number, h: number, to: number, down: boolean) => {
    const n = down ? h : w, m = down ? w : h, k = n / to, wide = Math.max(1, k), out = new Float32Array(to * m)
    for (let i = 0; i < to; i++) {
      const mid = (i + 0.5) * k, a = Math.max(0, Math.round(mid - 2 * wide)), b = Math.min(n, Math.round(mid + 2 * wide)), ws: number[] = []
      let t = 0; for (let j = a; j < b; j++) { const v = cubic((j + 0.5 - mid) / wide); ws.push(v); t += v }
      for (let r = 0; r < m; r++) { let v = 0; for (let j = a; j < b; j++) v += ws[j - a] * (down ? src[j * w + r] : src[r * w + j]); out[down ? i * m + r : r * to + i] = v / t }
    }
    return out.map((v) => Math.min(255, Math.max(0, Math.round(v))))
  }
  const across = W === g.w ? g.d : pass(g.d, g.w, g.h, W, false)
  return { w: W, h: H, d: Uint8ClampedArray.from(H === g.h ? across : pass(across, W, g.h, H, true)) }
}
/** As large as fits in the square, keeping its shape. */
export function size(w: number, h: number): [number, number] {
  const long = Math.max(w, h), short = Math.min(w, h)
  let s = SIDE - 1, l = Math.floor(((SIDE - 1) * long) / short)
  if (l > SIDE) { s = Math.max(1, Math.floor((SIDE * (SIDE - 1)) / l)); l = SIDE }
  return w <= h ? [s, l] : [l, s]
}
/** What the model is given: top left in the square, with nothing (which is 0 here, not white) in the rest. */
export function pixels(g: Grey): Float32Array {
  const [w, h] = size(g.w, g.h), r = resize(g, w, h), out = new Float32Array(SIDE * SIDE)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * SIDE + x] = (r.d[y * w + x] / 255 - 0.9545467) / 0.15394445
  return out
}

// ---------- reading ----------
export interface Engine {
  /** Look at a picture. */
  see(px: Float32Array): Promise<void>
  /** Put the next piece after the ones so far, and say how likely each piece is to follow. `fresh` starts a new answer about the same picture. */
  next(piece: number, fresh: boolean): Promise<Float32Array>
  /** Go back to when only this many pieces of the answer had been put, to say something else from there. Without it, they’re put again. */
  back?(pieces: number): void
}
export interface Reading { tex: string; /** Other things it might say, likeliest first. */ others: string[]; /** False when it was guessing, or had to be cut short. */ sure: boolean }

/** It can get stuck saying the same thing for ever. */
export function stuck(ids: number[]): boolean {
  for (let n = 1; n <= 16; n++) {
    const times = n === 1 ? 20 : n < 4 ? 16 : 8 // a row of ten noughts, or six rows of them, is only a matrix
    if (ids.length < n * times) continue
    let same = true
    for (let i = ids.length - n * (times - 1); same && i < ids.length; i++) same = ids[i] === ids[i - n]
    if (same) return true
  }
  return false
}
/** The likeliest piece, how likely it is, and any others that came near. */
interface Step { pa: number; near: { id: number; p: number }[] }
function pick(l: Float32Array): Step & { a: number } {
  let a = 0, sum = 0
  for (let i = 1; i < l.length; i++) if (l[i] > l[a]) a = i
  for (let i = 0; i < l.length; i++) sum += Math.exp(l[i] - l[a])
  const near: Step['near'] = [], least = l[a] + Math.log(0.08 * sum)
  for (let i = 0; i < l.length; i++) if (i !== a && l[i] > least) near.push({ id: i, p: Math.exp(l[i] - l[a]) / sum })
  return { a, pa: 1 / sum, near }
}
interface Answer { ids: number[]; steps: Step[]; done: boolean }
/** `again` says when it has come back round to an answer there is already. */
async function answer(e: Engine, lead: number[], stop?: () => boolean, again?: (ids: number[]) => boolean): Promise<Answer> {
  const ids = lead.slice(), steps: Step[] = lead.map(() => ({ pa: 1, near: [] }))
  let at: Float32Array
  if (lead.length && e.back) { e.back(lead.length - 1); at = await e.next(lead.at(-1)!, false) } else { at = await e.next(START, true); for (const id of lead) at = await e.next(id, false) }
  while (ids.length < LONGEST && !stop?.() && !again?.(ids)) {
    const t = pick(at); steps.push(t)
    if (t.a === END) return { ids, steps, done: true }
    ids.push(t.a)
    if (stuck(ids)) return { ids, steps, done: false }
    at = await e.next(t.a, false)
  }
  return { ids, steps, done: false }
}
export async function readMaths(e: Engine, px: Float32Array, words: string[], stop?: () => boolean): Promise<Reading> {
  await e.see(px)
  const one = await answer(e, [], stop), said = say(one.ids, words), first = tidy(said), all = plainly(said)
  /** Whether it has said the same thing again from `i` on. After only a \ there’s no telling yet: it could be \text or \nu. */
  const same = (ids: number[], i: number) => { const t = say(ids, words), p = plainly(t); return !/(?<!\\)(?:\\\\)*\\$/.test(t) && all.startsWith(p) && p.length >= plainly(say(one.ids.slice(0, i + 1), words)).length }
  // How sure it was of each piece. \text or \mathrm isn’t being in two minds about the writing.
  const sure = one.steps.map((s) => s.pa), forks: { i: number; id: number; p: number }[] = []
  one.steps.forEach((s, i) => { for (const x of s.near) if (x.id > END) { if (same([...one.ids.slice(0, i), x.id], i)) sure[i] += x.p; else if (x.p > 0.12) forks.push({ i, ...x }) } })
  // Where it nearly chose something else, see what it would have said. Later ones first, so that what came before them is still in its mind.
  const others: { tex: string; p: number }[] = [], seen = new Set([looks(first)])
  for (const f of forks.sort((a, b) => b.p - a.p).slice(0, one.ids.length > 120 ? 1 : 3).sort((a, b) => b.i - a.i)) {
    if (stop?.()) break
    const again = (ids: number[]) => same(ids, f.i), o = await answer(e, [...one.ids.slice(0, f.i), f.id], stop, again), t = o.done ? tidy(say(o.ids, words)) : '', l = looks(t)
    if (again(o.ids) || (o.done && l === looks(first))) sure[f.i] += f.p
    else if (t && !seen.has(l)) { seen.add(l); others.push({ tex: t, p: f.p }) }
  }
  return { tex: first, others: others.sort((a, b) => b.p - a.p).map((o) => o.tex), sure: one.done && sure.every((p) => p >= 0.6) && !/[\u3000-\u9fff]/.test(said) }
}
/** What has been said so far, whatever it’s dressed in, to tell one answer from another before they’re finished. */
const plainly = (t: string) => t.replace(/\{\s*\\(?:rm|bf|it)(?![A-Za-z])|\\(?:text(?:rm|bf|it)?|mbox|math(?:rm|bf|it)|boldsymbol|operatorname\*?)(?![A-Za-z])\s*\{?|\\(?:rm|bf|it|limits|left|right|displaystyle|q?quad)(?![A-Za-z])|\\[,;:! ]/g, ' ').replace(/\\[dt]frac/g, '\\frac').replace(/\\rightarrow/g, '\\to').replace(/\s+/g, '')

// ---------- its answer, as text ----------
/** The pieces the model writes in, in order, from its tokenizer.json. Ones that aren’t text, such as “end”, are left empty. */
export function pieces(json: { model: { vocab: Record<string, number> }; added_tokens?: { id: number; content: string; special?: boolean }[] }): string[] {
  const from = new Map<string, number>() // each byte has a letter of its own, so that every piece can be written down
  for (let b = 0, n = 0; b < 256; b++) from.set(String.fromCharCode((b >= 33 && b <= 126) || (b >= 161 && b <= 172) || (b >= 174 && b <= 255) ? b : 256 + n++), b)
  const out: string[] = [], raw = (s: string) => { let t = ''; for (const c of s) t += String.fromCharCode(from.get(c) ?? 63); return t }
  for (const [s, id] of Object.entries(json.model.vocab)) out[id] = raw(s)
  for (const t of json.added_tokens ?? []) out[t.id] = t.special ? '' : raw8(t.content)
  return out
}
const raw8 = (s: string) => String.fromCharCode(...new TextEncoder().encode(s))
/** A letter such as é can be split between two pieces, so they’re joined as bytes first. */
export const say = (ids: number[], words: string[]) => new TextDecoder().decode(Uint8Array.from(ids.map((i) => words[i] ?? '').join(''), (c) => c.charCodeAt(0)))

/** What can go inside an equation. */
const HOLDS = /^(array|[pbvBV]?matrix|smallmatrix|d?cases|aligned|gathered|subarray)$/
const STYLE = /\\(?:displaystyle|textstyle|scriptstyle|scriptscriptstyle|large|Large|LARGE|huge|Huge|normalsize|small|footnotesize|scriptsize|tiny|limits)(?![A-Za-z])\s*/g
/** Something in braces, with up to five more sets of them inside. */
const IN = (n: number): string => String.raw`(?:\\[\s\S]|[^{}\\]${n ? String.raw`|\{${IN(n - 1)}*\}` : ''})`, GROUP = String.raw`\{${IN(5)}*\}`, every = (s: string) => new RegExp(s, 'g')
const BOX = every(String.raw`\\(?:scalebox|rotatebox|raisebox)\s*${GROUP}(?:\s*\[[^[\]]*\])*\s*(?=\{)`), WORDS = every(String.raw`\\text\s*\{(${IN(3)}*)\}`), SLANT = every(String.raw`\\(text|math)(it|bf)\s*\{(${IN(3)}*)\}`), LOOSE = every(String.raw`(?<!\\)\{(\\math(?:rm|bf|cal|sf|tt)\{${IN(2)}*\})\}`), SECOND = new RegExp(String.raw`\\(?:[dt]?frac|[dt]?binom|overset|underset|stackrel)\s*${GROUP}\s*$`)
/** The names of functions, which LaTeX has commands for. */
const NAMED = 'arcsin|arccos|arctan|sinh|cosh|tanh|coth|sin|cos|tan|cot|sec|csc|log|ln|lim|max|min|exp|det|gcd'
const FIRST = every(String.raw`(\\(?:${NAMED}))\{([A-Za-z\d]|\\[A-Za-z]+)\}(?=([A-Za-z\d])?)`), NAME = every(String.raw`\\(?:(?:mathrm|text)\s*\{\s*((?:arc)?(?:sin|cos|tan)|(?:sin|cos|tan)h|cot|sec|csc|log|ln)|(?:operatorname\*?|mathop)\s*\{\s*(?:\\mathrm\s*\{\s*(?=[a-z]+\s*\}\s*\}))?(${NAMED})\s*\}?)\s*\}(?=([A-Za-z\d])?)`)
/** An equation without whatever set it apart from the text: dollar signs, \[ and \], or an environment of its own. */
export function unwrap(t: string): string {
  t = t.trim()
  for (let was = ''; was !== t;) { was = t; t = t.replace(/^(?:\\\[|\\\(|\$\$?)\s*((?:\\[^()[\]]|[^\\$])*?)\s*(?:\\\]|\\\)|\$\$?)$/, '$1').replace(/^\\begin\{(equation|displaymath|math)(\*?)\}([\s\S]*)\\end\{\1\2\}$/, '$3').trim() }
  return t
}
/** What somebody typed or pasted as an equation, so that it still builds once it’s in the document: an empty line or a stray % would stop it. */
export const typedMaths = (t: string) => unwrap(t.replace(/(?<!\\)((?:\\\\)*)%/g, '$1\\%').replace(/\n(?:[ \t]*\n)+/g, '\n'))
/** Plain, complete LaTeX that builds: no stray marks round it, and nothing left open. */
export function tidy(said: string): string {
  // First whatever it was in the middle of when it was cut short, which can be a \ and nothing else.
  let t = plain(closed(unwrap(said).replace(/^(?:\\[[(]|\$\$?)/, '').replace(/(?<!\\)((?:\\\\)*)\\$/, '$1').replace(/\\(?:begin|end)\s*(?:\{[^{}]*)?$|\\(?:text\w*|mbox)\s*$/, '').replace(/(\\sqrt)\s*\[([^[\]]*)$/, '$1[$2]').replace(/(\\sqrt\s*\[[^[\]]*\])\s*$/, '$1{}')))
  t = t.replace(/\\(begin|end)\{(align|flalign|split|gather|multline)\*?\}/g, (_, k, e) => `\\${k}{${/^(gather|multline)$/.test(e) ? 'gathered' : 'aligned'}}`).replace(/\\begin\{eqnarray\*?\}/g, '\\begin{array}{rcl}').replace(/\\end\{eqnarray\*?\}/g, '\\end{array}').replace(/\\(begin|end)\{tabular\*?\}/g, '\\$1{array}').replace(/\\begin\{align(?:ed)?at\*?\}(?:\s*\{\s*\d*\s*\})?/g, '\\begin{aligned}').replace(/\\end\{align(?:ed)?at\*?\}/g, '\\end{aligned}')
  t = t.replace(/\\(?:begin|end)\s*\{([^{}]*)\}/g, (x, e) => (HOLDS.test(e) ? x : ''))
  if (!/\\begin\s*\{array\}/.test(t)) t = t.replace(/\\hline(?![A-Za-z])|\\cline\s*\{[^{}]*\}/g, '').replace(/\\multicolumn\s*\{[^{}]*\}\s*\{[^{}]*\}/g, '')
  t = t.replace(/\\(?:label|tag)\*?\s*\{[^{}]*\}|\\(?:nonumber|notag|tag)(?![A-Za-z])/g, '').replace(/[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]+/g, ' ')
  t = t.replace(/\\intertext\s*(\{[^{}]*\})/g, '\\text$1 \\\\ ').replace(/\^\s*'/g, "'").replace(/\\ohm(?![A-Za-z])/g, '\\Omega')
  return rows(brief(whole(ended(spaced(one(fenced(low(grids(closed(measured(spelled(reaction(t)))))))))))))
}
/** Without what comes after an equation on a page: its full stop, or its number. */
const ended = (t: string): string => { const many = /\\\\/.test(t), u = t.replace(/\.(?=\s*\\end\{(?:aligned|gathered|cases|array)\}$)/, '').replace(/^(?:\\\\\s*)+|(?:\\\\|\\[,;:! ]|\\q?quad(?![A-Za-z])|(?<!\\)[,;_^]|(?<![.\\]|\\(?:right|left|[bB]igg?[lrm]?) *)\.|\s)+$/g, '').replace(/\\q?quad *(?:\\text\{)?\(\d+(?:\.\d+)*[a-z]?\)\}?$/, (x) => (many ? x : '')); return u === t ? t : ended(u) }
/** x^2 and \sin x, not x^{2} and \mathrm{sin}x, as people write them. */
const brief = (t: string) => t.replace(NAME, (_, a, b, next) => `\\${a ?? b}${next ? ' ' : ''}`).replace(FIRST, (_, f, a, next) => f + (a[0] === '\\' ? '' : ' ') + a + (next ? ' ' : '')).replace(/(?<!\\)([_^])(?:\{([A-Za-z\d*+-]|\\circ)\}|([A-Za-z\d]))( *)(?=([A-Za-z\d])?)/g, (_, k, a, b, gap, next) => k + (a ?? b) + (next && !(/\d/.test(a ?? b) && /[A-Z]/.test(next)) ? ' ' : next ? '' : gap))
const LETTERS = every(String.raw`\\(?:text|math\w+|operatorname\*?|begin|end)\s*${GROUP}(?:\s*\{[clr|\s]*\})?|\\[A-Za-z]+\*?|[A-Za-z]{3,}`)
/** Handwriting comes back as plain letters, so sin and speed would be printed like s times i times n. */
const spelled = (t: string) => t.replace(LETTERS, (x, at: number) => {
  if (x[0] === '\\') return x
  if (/_\s*\{\s*$/.test(t.slice(0, at)) && /^\s*\}/.test(t.slice(at + x.length))) return /^(?:min|init|kin|rms)$|^(?!abc)[a-z]*[aeou]/.test(x) && /^[a-z]+$/.test(x) ? `\\text{${x}}` : x
  const f = /^([A-Za-z]{0,2})((?:sin|cos|tan)h|(?:arc)?(?:sin|cos|tan)|log|ln)([A-Za-z]?)$/.exec(x)
  return f && !/^(?:using|stand|tank|tang|sink|sing|login)$/.test(x) ? `${f[1]}\\${f[2]} ${f[3]}` : /^[A-Za-z][a-z]{3,}$/.test(x) && /[aeiou]/.test(x.slice(1)) ? `\\text{${x}}` : x
})
const ELEMENT = 'A[cglmrstu]|B[aehikr]?|C[adeflmnorsu]?|D[bsy]|E[rsu]|F[elmr]?|G[ade]|H[efgos]?|I[nr]?|Kr?|L[airuv]|M[cdgnot]|N[abdehiop]?|O[gs]?|P[abdmortu]?|R[abefghnu]|S[bcegimnr]?|T[abcehilms]|U|V|W|Xe|Yb?|Z[nr]'
const NUMBER = String.raw`(?:_(?:\d|\{\s*\d+\s*\}))?`, FORMULA = every(String.raw`(?<!\\[a-zA-Z]*|[A-Za-z])((?:(?:${ELEMENT})${NUMBER}|\((?:(?:${ELEMENT})${NUMBER})+\)${NUMBER})+)(?![a-z])((?:\^(?:\{[^{}]*[+-]\s*\}|[+-]))?)((?:\((?:s|l|g|aq)\))?)`)
/** A chemical reaction in plain letters, which are printed upright. It counts as one when every letter belongs to an element, and something in it is made of two, or is marked (aq). */
function reaction(t: string): string {
  if (!/\\(?:to|(?:long)?rightarrow|rightleftharpoons)(?![A-Za-z])/.test(t) || /\\(?:math[a-z]|text)/.test(t)) return t
  const left = t.replace(FORMULA, ' ').replace(/\\[A-Za-z]+|[_^]\s*\{[^{}]*\}|e\s*\^\s*\{\s*-\s*\}/g, ' '), two = [...t.matchAll(FORMULA)].some((m) => new Set(m[1].match(every(ELEMENT))).size > 1) || /\((?:aq|s|l|g)\)/.test(t)
  return two && !/[A-Za-df-z]/.test(left) ? t.replace(FORMULA, '\\mathrm{$1$2$3}') : t
}
/** A number with units after it, which would be printed like letters that multiply. Only ones that could hardly be anything else. */
const measured = (t: string) => t.replace(/((?:=|\\approx|\\pm|\\times\s*10\s*\^\s*(?:\d|\{[-\d\s]+\}))\s*-?\s*(?:\d[\d.]*)?)\s*(mol|[cmnk]m|kg|[kMG]?Hz|[kM]?Pa|[kM]J|[kMG]?eV|k[NVW]|MW|rad|(?:km|c?m)\s*\/\s*[sh](?:\s*\^\s*(?:2|\{\s*2\s*\}))?|(c?m)\s*s\s*\^\s*\{\s*(-[12])\s*\})(?=\s*(?:$|\\\\|[&,=]))/g, (x, n, u, m, p) => (/\d\}?\s*$/.test(n) ? `${n}\\,\\mathrm{${m ? `${m}\\,s^{${p}}` : u.replace(/\s/g, '')}}` : x))
/** \left and \right only where there’s something tall between them. They put a gap after the f in f(x). */
const LOW = /\\left *(\(|\[|\||\\[{|]) *((?:(?!\\(?:left|right|middle|[dt]?frac|binom|over\w*|under\w*|begin|sum|prod|i*nt|oint|lim|sqrt|substack)(?![A-Za-z]))[\s\S])*?) *\\right *(\)|\]|\||\\[}|])/g
const low = (t: string): string => { const u = t.replace(LOW, (x, a, y, b) => (/^(?:\(\)|\[\]|\\\{\\\})$/.test(a + b) || (a === b && !/^[+-]/.test(y)) ? a + y + b : x)); return u === t ? t : low(u) }
/** Brackets round a matrix, as the one thing they are. */
const fenced = (t: string) => t.replace(/(?:\\left *)?(\\[{|]|[[(|])\s*\\begin\{(matrix|array)\}(?:\{([clr]*)\})?((?:(?!\\begin|\\end|\\hline)[\s\S])*)\\end\{\2\}\s*(?:\\right *)?(\\[}|]|[\])|.])/g, (x, a, _, spec = '', rows, b) => {
  if (/^\s*\{/.test(rows)) return x // with lines between its columns
  const k = { '()': 'p', '[]': 'b', '\\{\\}': 'B', '||': 'v', '\\|\\|': 'V' }[a + b as '()'], cols = Math.max(...rows.split('\\\\').map((r: string) => r.split(/(?<!\\)&/).length))
  return a === '\\{' && b === '.' && /\\right *\.$/.test(x) && cols < 3 ? `\\begin{cases}${rows}\\end{cases}` : k && !/[lr]/.test(spec) ? `\\begin{${k}matrix}${rows}\\end{${k}matrix}` : x
})
/** One line doesn’t need rows and columns. */
const one = (t: string) => t.replace(/\\\\\s*(?=\\end\s*\{)/g, '').replace(/^\s*\\begin\{(array|aligned|gathered)\}(?:\s*\{[clr|\s]*\})?((?:(?!\\\\|\\begin|\\hline)[\s\S])*)\\end\{\1\}\s*$/, (_, e, x) => x.replace(/(?<!\\)& *(?=[=<>])|(?<=[=<>] *)&/g, ' ').replace(/(?<!\\)&/g, e === 'array' ? '\\quad ' : ' '))
/** The older and odder ways of saying something, put in ones that work everywhere: not every kind of document has \rm, and the preview can’t show \mbox or \scalebox. */
function plain(t: string): string {
  // pdfLaTeX has no ✓, prints a — in maths as an upright line, and shows nothing at all for \mathbb{b}, which the model puts where 235 and 92 go in front of a U.
  t = modern(t.replace(/[–—]/g, '-').replace(/’/g, "'").replace(/✓/g, '$\\checkmark$').replace(/✗/g, '$\\times$').replace(/\ufffd/g, '').replace(/\\mathbb\s*\{\s*b\s*\}/g, '{}').replace(STYLE, '').replace(BOX, '\\text').replace(/\\(?:scalebox|rotatebox|raisebox)(?![A-Za-z])(?:\s*\{[^{}]*\}?)?(?:\s*\[[^[\]]*\]?)*/g, '').replace(/\\(?:mbox|hbox|vbox|fbox|framebox|textrm|textnormal|textsc)(?![A-Za-z])/g, '\\text'))
    .replace(SLANT, (x, k, f, a, at, all) => (f === 'bf' ? (k === 'text' && /[A-Za-z]{2}/.test(a) ? `\\text{${a}}` : x) : k === 'text' && /[A-Za-z]{2}/.test(a) ? `\\text{${a}}` : /(?:[_^]|\\[A-Za-z]+)\s*$/.test(all.slice(0, at)) ? `{${a}}` : ` ${a} `)).replace(/(\\[bB]igg?[lrm]?)\s*\{([^{}\\])\}/g, '$1$2')
  for (let was = ''; was !== t;) { was = t; t = t.replace(WORDS, (x, a: string, at: number) => {
    const held = /[_^]\s*$/.test(t.slice(0, at)), u = wordy(a.replace(/^\s*\{([^{}]*)\}\s*$/, '$1')).split(/(?<!\\)\$/).map((y, i) => (i % 2 ? y : /^[\s\d+\-=<>()[\].,:;!?|/*%]*$/.test(y) ? y.replace(/-{2,}/g, '-') : `\\text{${y}}`)).join('')
    return held && u !== x ? `{${u}}` : u
  }) }
  return t.replace(/\\text\s*\{\s*\}(\s*[_^])?/g, (_, a) => (a ? '{}' + a : '')).replace(LOOSE, (x, a, at, all) => { const b = all.slice(0, at), c = /(?:[_^\]]|\\[A-Za-z]+\*?)(?=\s*$)/.exec(b)?.[0]; return (c && !SPACY.test(c)) || SECOND.test(b) ? x : a }).replace(/\\math(?:op|rel|bin|ord)\s*\{\s*([^{}A-Za-z\\]|\\[A-Za-z]+)\s*\}/g, ' $1 ').replace(/(?<!\\)\^\s*(?:\\prime(?![A-Za-z])|\{\s*((?:\\prime\s*)+)\})/g, (_, a) => "'".repeat(a?.match(/p/g).length ?? 1)).replace(/(?<!\\)\{(\{[^{}]+\})\}/g, '$1').replace(/\\int\s*(\\int\s*)?\\int(?![A-Za-z])/g, (_, a) => (a ? '\\iiint' : '\\iint')).replace(/_\{in\}/g, (x, _at, all) => (/_\{out\}/.test(all) ? '_{\\text{in}}' : x))
}
/** \rm and \bf go on to the end of whatever they’re in. */
function modern(t: string): string {
  const out: string[] = [], on = [false]
  for (const x of parts(t)) {
    const f = /^\\(rm|bf|it|sf|tt|cal)$/.exec(x)?.[1], top = on.length - 1, end = /^(?:\}|&|\\\\|\\right|\\middle)$|^\\end/.test(x)
    if (on[top] && (f || end)) { out.push('}'); on[top] = false }
    if (f) { out.push(`\\math${f}{`); on[top] = true; continue }
    if (x === '{' || x === '\\left' || /^\\begin/.test(x)) on.push(false); else if (end && !/^[&\\]{1,2}$/.test(x) && x !== '\\middle' && top) on.pop()
    out.push(x)
  }
  return out.join('') + (on.at(-1) ? '}' : '')
}
const ARG = String.raw`(?:${GROUP}|\\[A-Za-z]+|[^\s\\{}])`, AT_END = String.raw`(?=\s*(?:[}&_^]|\\\\|\\(?:begin|end|right)(?![A-Za-z])|$))`
/** What stops LaTeX: two powers on one thing, a fraction with half of it missing, a mark that means something else. */
const whole = (t: string): string => { const u = mended(t); return u === t ? t : whole(u) }
const mended = (t: string) => t
  .replace(new RegExp(String.raw`([_^])(\\(?:sqrt(?:\[[^\[\]]*\])?|boxed|operatorname\*?|[ou]verline|binom\{[^{}]*\})${GROUP})`, 'g'), '$1{$2}')
  .replace(new RegExp(String.raw`(\\[dt]?frac) ?([A-Za-z\d])(?: ?([A-Za-z\d])|${AT_END})`, 'g'), (_, f, a, b) => `${f}{${a}}{${b ?? ''}}`).replace(new RegExp(String.raw`\\[bB]ig{1,2}[lrm]?${AT_END}`, 'g'), '').replace(new RegExp(String.raw`(?<!\\)[_^]${AT_END}`, 'g'), '$&{}')
  .replace(new RegExp(String.raw`(\\(?:[dt]?frac|[dt]?binom|overset|underset|stackrel))(${GROUP})?${AT_END}`, 'g'), (_, c, a) => c + (a ?? '{}') + '{}')
  .replace(new RegExp(String.raw`(\\(?:sqrt|vec|hat|bar|dot|ddot|tilde|mathring|(?:over|under)(?:line|brace)|over(?:left|right)arrow|wide(?:hat|tilde)|math(?:bb|rm|bf|it|cal|frak|scr|sf|tt)|boldsymbol|operatorname\*?|boxed|xrightarrow))${AT_END}`, 'g'), '$1{}')
  .replace(new RegExp(String.raw`\^${ARG}\s*(?:_${ARG}\s*)?(?=[\^'])|_${ARG}\s*(?:\^${ARG}\s*)?(?=_)|'(?=\^)`, 'g'), '$&{}')
/** Several lines need something to hold them, or they all come out on one. Each goes on a line of its own, as you’d type them. */
function rows(t: string): string {
  let deep = 0, amp = false, br = false
  for (const x of parts(t)) { if (x === '{' || /^\\begin/.test(x)) deep++; else if (x === '}' || /^\\end/.test(x)) deep--; else if (!deep && x === '&') amp = true; else if (!deep && x === '\\\\') br = true }
  const e = amp ? 'aligned' : br ? 'gathered' : ''
  if (e) t = `\\begin{${e}}${/^[[*]/.test(t) ? '{}' : ''}${t}\\end{${e}}`
  const p = parts(t)
  if (!/^\\begin\{(aligned|gathered)\}$/.test(p[0] ?? '') || p.reduce((n, x, i) => (/^\\begin/.test(x) ? n + 1 : /^\\end/.test(x) ? n - 1 : n) || (i < p.length - 1 ? NaN : 0), 0) !== 0) return t
  deep = 0
  return p.map((x, i) => { if (/^\\begin/.test(x)) deep++; if (/^\\end/.test(x)) deep--; return !i ? x + '\n' : i === p.length - 1 ? '\n' + x : deep === 1 && x === '\\\\' ? x + '\n' : x }).join('').replace(/\n +| +\n/g, '\n')
}
/** Rows and columns need something to hold them wherever they are, and an array has to say how many columns it has. */
function grids(t: string): string {
  const out: string[] = [], on: { k: string; at: number; by?: string; n: number; most: number; used?: boolean }[] = [], p = parts(t)
  for (let i = 0; i < p.length; i++) {
    const x = p[i], f = on.at(-1)
    if (x === '\\middle' && !on.some((o) => o.k === 'left')) continue
    out.push(x)
    if (x === '{') on.push({ k: '{', at: out.length - 1, by: p.slice(0, i).findLast((y) => y.trim()), n: 1, most: 1 })
    else if (x === '\\left') { while (p[i + 1] !== undefined) { out.push(p[++i]); if (p[i].trim()) break } on.push({ k: 'left', at: out.length - 1, n: 1, most: 1 }) }
    else if (/^\\begin/.test(x)) on.push({ k: x, at: out.length - 1, n: 1, most: 1 })
    else if (f && x === '&') { f.used = true; f.most = Math.max(f.most, ++f.n) }
    else if (f && x === '\\\\') { f.used = true; f.n = 1 }
    else if (f && (x === '}' || x === '\\right' || /^\\end/.test(x))) {
      on.pop()
      if (/^\\begin\s*\{array\}$/.test(f.k)) {
        // One that isn’t just letters for columns can keep LaTeX busy for ever.
        const spec = /^\s*(?:\[[tbc]\]\s*)?\{((?:[clr|\s]|[@!>]\{[^{}]*\}|[pmb]\{[\d.]+\w\w\}|\*\{\d\}\{[clr|]+\})*)\}/.exec(out.slice(f.at + 1, -1).join('').replace(/(?<=[{}|clr]) +/g, '')), have = spec?.[1].match(/[clr](?![^{]*\})/g)?.length ?? 0
        if (!spec?.[1].trim()) out[f.at] += `{${'c'.repeat(f.most)}}`
        else if (/^[clr|\s]*$/.test(spec[1]) && have !== f.most) { const k = out.indexOf('}', f.at + 1); out[k] = 'c'.repeat(Math.max(0, f.most - have)) + '}'; for (let j = k, n = have; n > f.most && j > f.at; j--) if (/^[clr]$/.test(out[j])) { out[j] = ''; n-- } }
      } else if (f.used && /^(\{|left)$/.test(f.k) && f.by !== '\\substack') { out[f.at] += '\\begin{matrix}'; out[out.length - 1] = '\\end{matrix}' + x }
    }
  }
  return out.join('')
}
const parts = (t: string) => t.match(/\\(?:begin|end)\s*\{[^{}]*\}|\\(?:text|mbox|textrm)\s*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}|\\(?:mathrm|operatorname\*?)\s*\{[^{}]*\}|\\[A-Za-z]+\*?|\\[\s\S]|\s+|[\s\S]/g) ?? []
const BRACKET = /^(?:[()[\]|/.<>]|\\(?:[{}|]|[lr](?:angle|floor|ceil|brace|brack|vert|Vert|group|moustache)|[vV]ert|backslash|(?:up|down|updown)arrow|(?:Up|Down|Updown)arrow))$/
/** Close what was left open, and drop what closes nothing. */
function closed(t: string): string {
  const out: string[] = [], open: { at: number; shut: string }[] = [], p = parts(t)
  const shut = (to: number) => { while (open.length > to) out.push(open.pop()!.shut) }
  for (let i = 0; i < p.length; i++) {
    const x = p[i], env = /^\\(begin|end)\s*\{([^{}]*)\}$/.exec(x)
    if (x === '{') open.push({ at: out.length, shut: '}' })
    else if (x === '\\left' || x === '\\right') {
      let j = i + 1; while (p[j] && !p[j].trim()) j++
      const mark = BRACKET.test(p[j] ?? '') ? p[j] : undefined; if (mark) i = j
      if (x === '\\left') open.push({ at: out.length, shut: '\\right.' })
      else { const k = open.findLastIndex((o) => o.shut === '\\right.'); if (k < 0) { if (mark && mark !== '.') out.push(mark); continue } shut(k + 1); open.pop() }
      out.push(x + (/^[A-Za-z]/.test(mark ?? '') ? ' ' : '') + (mark ?? '.')); continue
    } else if (env?.[1] === 'begin') open.push({ at: out.length, shut: `\\end{${env[2]}}` })
    else if (x === '}' || env) { const want = env ? `\\end{${env[2]}}` : '}', k = open.findLastIndex((o) => o.shut === want); if (k < 0) continue; shut(k + 1); open.pop() }
    out.push(x)
  }
  shut(0)
  return out.join('')
}
/** Inside words, maths needs $ round it, and a mark that means something else needs a \. */
function wordy(t: string): string {
  t = t.replace(/\\\\|\\(?:begin|end)\s*\{[^{}]*\}/g, ' ').replace(/\\[()[\]]/g, '$')
  const all = t.replace(/(?<!\\)\$/g, '').length === t.length - 2 * Math.floor((t.match(/(?<!\\)\$/g)?.length ?? 0) / 2) ? t : t.replace(/(?<!\\)\$/g, '')
  return all.split(/((?<!\\)\$[^$]*\$)/).map((x, i) => (i % 2 ? x : x.replace(/(?<!\\)[&#%]/g, '\\$&').replace(new RegExp(String.raw`((?:\\[A-Za-z]+|[A-Za-z\d])?\s*)((?:(?<!\\)[_^]\s*${ARG}\s*)+)`, 'g'), (_, a, b) => `$${(a + b).trim()}$ `).replace(/(?<!\\)[_^](?![^$]*\$)/g, ''))).join('')
}
/** What gets a space each side. */
const SPACY = /^(?:[=<>+-]|\\(?:approx|leq?|geq?|neq?|equiv|propto|sim|simeq|cong|in|notin|subset|subseteq|cup|cap|ll|gg|perp|parallel|to|rightarrow|Rightarrow|leftarrow|Leftrightarrow|rightleftharpoons|implies|iff|pm|mp|times|div|cdot))$/
/** Whether a − after this takes something away from it, rather than making what comes next negative. */
const ends = (t: string) => { const c = /\\([A-Za-z]+)\*?$/.exec(t)?.[1]; return c ? !SPACY.test('\\' + c) && !new RegExp(`^(?:${NAMED}|q?quad|int|oint|sum|prod|left|right|[bB]igg?[lrm]?)$`).test(c) : t.endsWith('|') ? t.split('|').length % 2 === 1 : /(?:[\w)\]}'!%.]|[_^][*+-])$/.test(t) }
/** The model puts spaces between nothing, or everything. Keep the ones LaTeX needs, and one each side of what sets the parts of an equation apart. */
function spaced(t: string): string {
  let out = '', deep = 0, round = 0
  for (let x of parts(t)) {
    if (!x.trim() || /^(?:\$|\\[()[\]])$/.test(x)) continue // an answer that was cut short still has the \[ it began with
    if (x === '#' || x === '%') x = '\\' + x
    const so = out.trimEnd(), first = !so || /(?:\\\\|\\begin\{\w+\})$/.test(so)
    if (x === '\\\\' && first) continue
    if (/^[[*]$/.test(x) && /(?:\\\\|\\begin\{(?:aligned|gathered)\})$/.test(so)) out += '{}' // or LaTeX takes it for a setting, and [H^+] never gets printed
    if (x === '{') deep++; if (x === '}') deep--; if (x === '(' || x === '[') round++; if (x === ')' || x === ']') round = Math.max(0, round - 1); if (x === '&' || x === '\\\\') round = 0
    if (!deep && !round && SPACY.test(x) && !/\\(?:left|right|middle)$/.test(so) && (!/^(?:[+-]|\\(?:pm|mp))$/.test(x) || ends(so))) out = `${so}${!so || so.endsWith('&') ? '' : ' '}${x} `
    else if (x === '&' || x === '\\\\') out = `${so}${so ? ' ' : ''}${x} `
    else if (/\\[A-Za-z]+\*?$/.test(out) && /^[A-Za-z\d]/.test(x)) out += ' ' + x
    else out += x.replace(/^(\\(?:begin|end|text|mathrm|operatorname\*?))\s+\{/, '$1{').replace(/^(\\(?:text|mathrm|operatorname\*?)\{)([\s\S]*)(?=\}$)/, (_, a, b) => a + (/^\\(mathrm|op)/.test(a) ? b.replace(/\s+/g, (_s: string, at: number) => (/\\[A-Za-z]+$/.test(b.slice(0, at)) ? ' ' : '')) : /^\s*(?:[A-Za-z]\s+)+[A-Za-z]\s*$/.test(b) ? b.trim().replace(/\s+/g, '') : wordy(b)))
  }
  return out.replace(/ {2,}/g, ' ').replace(/^ | $/g, '').replace(/([\^_]) /g, '$1')
}
/** The same for two answers that come out looking the same, or so nearly that it isn’t worth asking: \text or \mathrm, \to or \rightarrow, \lim_{} or \lim\limits_{}. */
export function looks(t: string): string {
  t = t.replace(/\\(?:left|right|middle|[bB]igg?[lrm]?)(?![A-Za-z])\s*\.?|\\(?:limits|displaystyle|scriptsize|q?quad)(?![A-Za-z])|\\[,;:! ]/g, ' ').replace(/\\[dt]frac/g, '\\frac').replace(/\\(?:long)?rightarrow(?![A-Za-z])/g, '\\to').replace(/\\([lgn])e(?![A-Za-z])/g, '\\$1eq').replace(/\\(?:[lr]?vert|mid)(?![A-Za-z])/g, '|').replace(/\\(?:[lr]?Vert|parallel)(?![A-Za-z])/g, '\\|').replace(/\^\s*(?:\\prime|\{\s*\\prime\s*\})/g, "'")
    .replace(/\\(begin|end)\{([pbvBV])matrix\}/g, (_, k, b) => { const e = { p: '()', b: '[]', v: '||', B: '{}', V: '‖‖' }[b as 'p']; return k === 'begin' ? e[0] + '\\begin{matrix}' : '\\end{matrix}' + e[1] }).replace(/\\begin\{array\}\s*\{[clr\s]*\}/g, '\\begin{matrix}').replace(/\\end\{array\}/g, '\\end{matrix}')
  if (/^\s*(?:\\\[)?\s*\\begin\{(?:aligned|gathered|split|align|gather)\*?\}/.test(t)) t = t.replace(/(?<!\\)&|\\(?:begin|end)\{(?:aligned|gathered|split|align|gather)\*?\}/g, ' ')
  const dress = String.raw`\\(?:text(?:rm|bf|it|sf|tt)?|[mh]box|math(?:rm|bf|it|sf|tt)|bm|boldsymbol|operatorname\*?|emph)(?![A-Za-z])\s*`
  for (let was = ''; was !== t;) { was = t; t = t.replace(every(`${dress}\\{(${IN(3)}*)\\}`), ' $1 ').replace(every(String.raw`(?<![_^]\s*)\{\s*\\(?:rm|bf|it|sf|tt)(?![A-Za-z])(${IN(3)}*)\}`), ' $1 ') }
  return t.replace(every(`${dress}\\{?`), ' ').replace(/\\(?:rm|bf|it|sf|tt)(?![A-Za-z])|\$/g, ' ').replace(/\{([^{}]*)\\choose([^{}]*)\}/g, '\\binom{$1}{$2}').replace(/\{\s*([A-Za-z\d]|\\[A-Za-z]+)\s*\}/g, ' $1 ').replace(/(\\[A-Za-z]+)\s+(?=[A-Za-z])/g, '$1~').replace(/\s+/g, '').replace(every(String.raw`(_${ARG})(\^${ARG})`), '$2$1')
}
