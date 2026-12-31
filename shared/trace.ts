// Turns a picture of a diagram into shapes, on this computer. Finds the ink, thins it to centre lines, follows them, and names what it finds.
import { COLOURS, type P2, type Shape } from './draw.ts'

export interface Pixels { data: Uint8ClampedArray | Uint8Array; width: number; height: number }
/** Somewhere with writing on it, which a person has to type in. Measured in pixels. */
export interface Label { x: number; y: number; w: number; h: number }
export interface Traced { shapes: Shape[]; labels: Label[]; ink: number; /** How far the picture was turned to make it level, in radians. */ tilt: number }

const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1])
const off = (p: P2, a: P2, b: P2) => { const L = dist(a, b); return L < 1e-9 ? dist(p, a) : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / L }
export function simplify(p: P2[], eps: number): P2[] {
  if (p.length < 3) return p
  const keep = new Uint8Array(p.length), todo: [number, number][] = [[0, p.length - 1]]
  keep[0] = keep[p.length - 1] = 1
  while (todo.length) { const [a, b] = todo.pop()!; let far = 0, at = 0; for (let i = a + 1; i < b; i++) { const d = off(p[i], p[a], p[b]); if (d > far) { far = d; at = i } } if (far > eps) { keep[at] = 1; todo.push([a, at], [at, b]) } }
  return p.filter((_, i) => keep[i])
}
const evenly = (p: P2[], step: number): P2[] => { const out: P2[] = [p[0]]; let left = step; for (let i = 1; i < p.length; i++) { let a = p[i - 1]; const b = p[i]; let d = dist(a, b); while (d >= left && d > 0) { a = [a[0] + ((b[0] - a[0]) * left) / d, a[1] + ((b[1] - a[1]) * left) / d]; out.push(a); d = dist(a, b); left = step } left -= d } return out }
const angle = (a: P2, b: P2) => Math.atan2(b[1] - a[1], b[0] - a[0])
const turn = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))

/** Which simple shape is this pen stroke? `size` is the width of the line in the same units. Used for traced pictures and for drawing by hand. */
export function recognise(raw: P2[], size: number, closedAlready = false): { kind: 'line'; pts: P2[]; closed?: boolean; smooth?: boolean } | { kind: 'box'; a: P2; b: P2 } | { kind: 'oval'; c: P2; rx: number; ry: number } {
  const xs = raw.map((p) => p[0]), ys = raw.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), W = x1 - x0, H = y1 - y0, big = Math.hypot(W, H)
  let len = 0; for (let i = 1; i < raw.length; i++) len += dist(raw[i - 1], raw[i])
  const eps = Math.max(size * 0.9, big * 0.018), a = raw[0], b = raw.at(-1)!
  const closed = closedAlready || (raw.length > 8 && len > size * 12 && dist(a, b) < Math.max(size * 4, len * 0.11) && Math.min(W, H) > size * 3)
  if (!closed) {
    if (Math.max(...raw.map((p) => off(p, a, b))) <= Math.max(eps, len * 0.025) && len < dist(a, b) * 1.15) return { kind: 'line', pts: straighten([a, b]) }
  } else {
    const c: P2 = [(x0 + x1) / 2, (y0 + y1) / 2], rx = W / 2, ry = H / 2
    const round = raw.map((p) => Math.abs(Math.hypot((p[0] - c[0]) / rx, (p[1] - c[1]) / ry) - 1)), mean = round.reduce((s, v) => s + v, 0) / round.length
    // Every edge of a box is close to one of its sides. A circle never gets near the corners.
    const side = raw.map((p) => Math.min(Math.abs(p[0] - x0), Math.abs(p[0] - x1), Math.abs(p[1] - y0), Math.abs(p[1] - y1))), flat = side.reduce((s, v) => s + v, 0) / side.length
    const nearCorner = ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]).every((k) => Math.min(...raw.map((p) => dist(p, k))) < Math.max(size * 2.5, Math.min(W, H) * 0.2))
    if (nearCorner && flat < Math.max(size * 0.9, Math.min(W, H) * 0.06)) return { kind: 'box', a: [x0, y0], b: [x1, y1] }
    if (mean < 0.07 + (size * 0.35) / Math.min(rx, ry)) { const same = Math.abs(rx - ry) < Math.max(rx, ry) * 0.1 + size * 0.5, r = (rx + ry) / 2; return { kind: 'oval', c, rx: same ? r : rx, ry: same ? r : ry } }
  }
  // Start a closed shape at a corner, so the join isn't in the middle of a side.
  let p = raw
  if (closed) { const c: P2 = [(x0 + x1) / 2, (y0 + y1) / 2]; let k = 0; raw.forEach((q, i) => { if (dist(q, c) > dist(raw[k], c)) k = i }); p = [...raw.slice(k), ...raw.slice(0, k + 1)] }
  let s = simplify(p, eps * (closed ? 1.4 : 1.15))
  if (closed && s.length > 3 && dist(s[0], s.at(-1)!) < eps * 3) s = s.slice(0, -1)
  // Straight pieces fit almost exactly with very few corners, however slight the bend. An arc never does.
  if (!closed) { const tight = simplify(p, Math.max(size * 0.6, big * 0.006)); if (tight.length <= 4 && tight.every((q, i) => !i || dist(q, tight[i - 1]) > Math.max(size * 5, len * 0.06))) return { kind: 'line', pts: square(tight, false) } }
  const segs = s.length - (closed ? 0 : 1), ends = (i: number): [P2, P2] => [s[i % s.length], s[(i + 1) % s.length]], bends = Array.from({ length: closed ? segs : segs - 1 }, (_, i) => { const [u, v] = ends(i), [, w] = ends(i + 1); return turn(angle(u, v), angle(v, w)) })
  const straight = Array.from({ length: segs }, (_, i) => dist(...ends(i))), sharp = bends.filter((t) => t > 0.6).length
  if (segs <= 10 && sharp >= bends.length * 0.75 && Math.min(...straight) > Math.max(size * 3, len * 0.04)) return { kind: 'line', pts: square(s, closed), closed: closed || undefined }
  const m = Math.min(24, Math.max(closed ? 8 : 4, Math.round(len / Math.max(size * 7, len / 24)))), e = evenly(p, len / m)
  if (!closed && dist(e.at(-1)!, p.at(-1)!) > size) e.push(p.at(-1)!); else if (!closed) e[e.length - 1] = p.at(-1)!
  while (closed && e.length > 4 && dist(e[0], e.at(-1)!) < (len / m) * 0.6) e.pop()
  return { kind: 'line', pts: e, closed: closed || undefined, smooth: true }
}
/** The same for each side of a shape with corners. */
function square(p: P2[], closed: boolean): P2[] { const q = p.map((v): P2 => [v[0], v[1]]); for (let i = 0; i < q.length - (closed ? 0 : 1); i++) { const a = q[i], b = q[(i + 1) % q.length], [c, d] = straighten([a, b], 0.09); if (c[1] === d[1]) a[1] = b[1] = c[1]; else if (c[0] === d[0]) a[0] = b[0] = c[0] } return q }
/** Nearly level lines become level, and nearly upright ones upright. */
function straighten([a, b]: P2[], lean = 0.06): P2[] { const dx = Math.abs(a[0] - b[0]), dy = Math.abs(a[1] - b[1]); if (dy < dx * lean) { const y = (a[1] + b[1]) / 2; return [[a[0], y], [b[0], y]] } if (dx < dy * lean) { const x = (a[0] + b[0]) / 2; return [[x, a[1]], [x, b[1]]] } return [a, b] }

/** Ink is whatever is clearly darker than the paper around it, so shadows on a photo don't count. */
export function findInk({ data, width: w, height: h }: Pixels): Uint8Array {
  const g = new Float32Array(w * h)
  let all = 0
  for (let i = 0; i < w * h; i++) { const k = i * 4, a = data[k + 3] / 255; const r = data[k] * a + 255 * (1 - a), e = data[k + 1] * a + 255 * (1 - a), b = data[k + 2] * a + 255 * (1 - a); g[i] = Math.min(0.3 * r + 0.59 * e + 0.11 * b, (r + e + b) / 3, Math.min(r, e, b) * 0.5 + 0.5 * (0.3 * r + 0.59 * e + 0.11 * b)); all += g[i] }
  if (all / (w * h) < 110) for (let i = 0; i < g.length; i++) g[i] = 255 - g[i] // chalk on a blackboard
  const S = new Float64Array((w + 1) * (h + 1))
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1] + row } }
  const R = Math.max(12, Math.round(Math.max(w, h) / 16)), ink = new Uint8Array(w * h), depth = new Float32Array(w * h)
  let deepest = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = Math.max(0, x - R), b = Math.min(w, x + R + 1), c = Math.max(0, y - R), d = Math.min(h, y + R + 1)
    const v = depth[y * w + x] = (S[d * (w + 1) + b] - S[c * (w + 1) + b] - S[d * (w + 1) + a] + S[c * (w + 1) + a]) / ((b - a) * (d - c)) - g[y * w + x]
    if (v > deepest) deepest = v
  }
  const cut = Math.max(16, deepest * 0.22)
  for (let i = 0; i < ink.length; i++) ink[i] = depth[i] > cut ? 1 : 0
  return ink
}

/** Zhang and Suen's thinning: wears the ink down to lines one pixel wide. */
function thin(src: Uint8Array, w: number, h: number): Uint8Array {
  const s = src.slice()
  for (let x = 0; x < w; x++) s[x] = s[(h - 1) * w + x] = 0
  for (let y = 0; y < h; y++) s[y * w] = s[y * w + w - 1] = 0
  let live: number[] = []
  for (let i = 0; i < s.length; i++) if (s[i]) live.push(i)
  for (let more = true; more; ) {
    more = false
    for (const odd of [false, true]) {
      const gone: number[] = []
      for (const i of live) {
        const a = s[i - w], b = s[i - w + 1], c = s[i + 1], d = s[i + w + 1], e = s[i + w], f = s[i + w - 1], g = s[i - 1], k = s[i - w - 1], n = a + b + c + d + e + f + g + k
        if (n < 2 || n > 6) continue
        if (+(!a && b) + +(!b && c) + +(!c && d) + +(!d && e) + +(!e && f) + +(!f && g) + +(!g && k) + +(!k && a) !== 1) continue
        if (odd ? a && c && g || a && e && g : a && c && e || c && e && g) continue
        gone.push(i)
      }
      for (const i of gone) s[i] = 0
      if (gone.length) { more = true; live = live.filter((i) => s[i]) }
    }
  }
  // Take out the pixels that only make a staircase, so every point on a line has two neighbours.
  for (const i of live) { if (!s[i]) continue; const a = s[i - w], c = s[i + 1], e = s[i + w], g = s[i - 1]; if ((a && c && !s[i + w - 1] && !e && !g) || (c && e && !s[i - w - 1] && !a && !g) || (e && g && !s[i - w + 1] && !a && !c) || (g && a && !s[i + w + 1] && !c && !e)) s[i] = 0 }
  return s
}

interface Blob { px: number[]; x0: number; y0: number; x1: number; y1: number }
function blobs(ink: Uint8Array, w: number, h: number): Blob[] {
  const seen = new Uint8Array(ink.length), out: Blob[] = []
  for (let s = 0; s < ink.length; s++) {
    if (!ink[s] || seen[s]) continue
    const px = [s], b: Blob = { px, x0: w, y0: h, x1: 0, y1: 0 }
    seen[s] = 1
    for (let q = 0; q < px.length; q++) {
      const i = px[q], x = i % w, y = (i - x) / w
      if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y
      for (let dy = -1; dy < 2; dy++) for (let dx = -1; dx < 2; dx++) { const X = x + dx, Y = y + dy, k = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && ink[k] && !seen[k]) { seen[k] = 1; px.push(k) } }
    }
    out.push(b)
  }
  return out
}
/** How far each inked pixel is from the edge of the ink, roughly in pixels. */
function depthOf(ink: Uint8Array, w: number, h: number): Float32Array {
  const d = new Float32Array(ink.length)
  for (let i = 0; i < d.length; i++) d[i] = ink[i] ? 1e6 : 0
  const at = (i: number, k: number, c: number) => { if (k < 0 || k >= d.length) { if (d[i] > c) d[i] = c } else if (d[k] + c < d[i]) d[i] = d[k] + c }
  for (let i = 0; i < d.length; i++) if (d[i]) { at(i, i - 1, 1); at(i, i - w, 1); at(i, i - w - 1, 1.414); at(i, i - w + 1, 1.414) }
  for (let i = d.length - 1; i >= 0; i--) if (d[i]) { at(i, i + 1, 1); at(i, i + w, 1); at(i, i + w + 1, 1.414); at(i, i + w - 1, 1.414) }
  return d
}

interface Stroke { p: P2[]; closed: boolean; from: number; to: number }
/** Follow the thinned lines from junction to junction. Junctions are numbered, and loose ends are -1. */
function follow(s: Uint8Array, w: number): { strokes: Stroke[]; nodes: P2[] } {
  const N8 = [1, w + 1, w, w - 1, -1, -w - 1, -w, -w + 1], near = (i: number) => N8.map((d) => i + d).filter((k) => s[k]), pt = (i: number): P2 => [i % w, Math.floor(i / w)]
  const node = new Map<number, number>(), nodes: P2[] = [], used = new Set<string>(), strokes: Stroke[] = [], all: number[] = [], done = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) if (s[i]) all.push(i)
  for (const i of all) if (!node.has(i) && near(i).length > 2) { const group = [i], id = nodes.length; node.set(i, id); for (let q = 0; q < group.length; q++) for (const k of near(group[q])) if (!node.has(k) && near(k).length > 2) { node.set(k, id); group.push(k) } nodes.push(group.map(pt).reduce((a, b) => [a[0] + b[0], a[1] + b[1]] as P2, [0, 0]).map((v) => v / group.length) as P2) }
  const walk = (start: number, first: number, from: number) => {
    const p = [start]; let prev = start, at = first, to = -1
    for (;;) {
      if (node.has(at)) { to = node.get(at)!; p.push(at); break }
      p.push(at); done[at] = 1
      const next = near(at).filter((k) => k !== prev && (!done[k] || node.has(k)) && !(p.length === 2 && node.has(k) && node.get(k) === from))
      if (!next.length) break
      const go = next.find((k) => node.has(k)) ?? next.sort((a, b) => dist(pt(a), pt(at)) - dist(pt(b), pt(at)))[0]
      prev = at; at = go
    }
    const q = p.map(pt); if (from >= 0) q[0] = nodes[from]; if (to >= 0) q[q.length - 1] = nodes[to]
    strokes.push({ p: q, closed: false, from, to })
  }
  for (const [i, id] of node) for (const k of near(i)) if (!node.has(k) && !done[k]) { const key = `${i},${k}`; if (!used.has(key)) { used.add(key); walk(i, k, id) } }
  for (const i of all) if (!done[i] && !node.has(i) && near(i).length === 1) { done[i] = 1; walk(i, near(i)[0], -1) }
  for (const i of all) if (!done[i] && !node.has(i) && near(i).length === 2) { done[i] = 1; const p = [i]; let at = near(i)[0]; while (at !== undefined && !done[at]) { done[at] = 1; p.push(at); at = near(at).find((k) => !done[k])! } strokes.push({ p: p.map(pt), closed: true, from: -1, to: -1 }) }
  return { strokes, nodes }
}
const heading = (s: Stroke, atStart: boolean, reach: number) => { const p = atStart ? s.p : [...s.p].reverse(); let i = 1, L = 0; while (i < p.length - 1 && L < reach) { L += dist(p[i - 1], p[i]); i++ } const j = Math.min(i, Math.max(1, Math.floor(i / 4))); return angle(p[j - 1] ?? p[0], p[i]) }
/** At each crossing, join the two lines that carry straight on. Leftover two-way junctions are joined whatever their angle. */
function join(strokes: Stroke[], nodes: P2[], size: number): Stroke[] {
  let list = strokes.slice()
  for (let n = 0; n < nodes.length; n++) for (;;) {
    const ends = list.flatMap((s) => [...(s.from === n ? [{ s, start: true }] : []), ...(s.to === n ? [{ s, start: false }] : [])])
    let best: [number, number, number] | undefined
    for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
      const bend = Math.PI - turn(heading(ends[i].s, ends[i].start, size * 6), heading(ends[j].s, ends[j].start, size * 6))
      if ((bend < 0.5 || ends.length === 2) && (!best || bend < best[0])) best = [bend, i, j]
    }
    if (!best) break
    const a = ends[best[1]], b = ends[best[2]]
    if (a.s === b.s) { a.s.closed = true; a.s.from = a.s.to = -1; continue }
    const left = a.start ? { p: [...a.s.p].reverse(), from: a.s.to } : a.s, right = b.start ? b.s : { p: [...b.s.p].reverse(), to: b.s.from }
    list = list.filter((s) => s !== a.s && s !== b.s)
    list.push({ p: [...left.p, ...right.p.slice(1)], closed: false, from: left.from, to: right.to })
  }
  return list
}
/** Close the pinholes that thinning leaves: two loose ends side by side, with nothing else there, are one line. */
function mend(strokes: Stroke[], near: number): Stroke[] {
  let list = strokes
  for (let more = true; more; ) {
    more = false
    const ends = list.filter((s) => !s.closed).flatMap((s) => [{ s, start: true, q: s.p[0] }, { s, start: false, q: s.p[s.p.length - 1] }])
    for (const e of ends) {
      const by = ends.filter((o) => o !== e && dist(o.q, e.q) < near)
      if (by.length !== 1) continue
      const [o] = by
      if (o.s === e.s) { if (lengthOf(e.s.p) < near * 5) continue; e.s.closed = true; e.s.from = e.s.to = -1 }
      else {
        const a = e.start ? [...e.s.p].reverse() : e.s.p, b = o.start ? o.s.p : [...o.s.p].reverse()
        list = [...list.filter((s) => s !== e.s && s !== o.s), { p: [...a, ...b], closed: false, from: e.start ? e.s.to : e.s.from, to: o.start ? o.s.to : o.s.from }]
      }
      more = true; break
    }
  }
  return list
}
const lengthOf = (p: P2[]) => { let l = 0; for (let i = 1; i < p.length; i++) l += dist(p[i - 1], p[i]); return l }
const smoothed = (p: P2[], closed: boolean, r = 2): P2[] => p.map((q, i) => { if (!closed && (i < r || i >= p.length - r)) return q; let x = 0, y = 0; for (let k = -r; k <= r; k++) { const z = p[(i + k + p.length) % p.length]; x += z[0]; y += z[1] } return [x / (2 * r + 1), y / (2 * r + 1)] })

export function trace(img: Pixels): Traced {
  const { width: w, height: h, data } = img, ink = findInk(img), all = blobs(ink, w, h), long = Math.max(w, h)
  const count = all.reduce((a, b) => a + b.px.length, 0)
  // Drop specks, and the dark edge of the table a photographed page is lying on.
  const parts = all.filter((b) => b.px.length > Math.max(6, long * 0.008) && !((b.x0 < 2 || b.y0 < 2 || b.x1 > w - 3 || b.y1 > h - 3) && b.px.length > 0.35 * (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1) && Math.min(b.x1 - b.x0, b.y1 - b.y0) > long * 0.012))
  const keep = new Uint8Array(ink.length); for (const b of parts) for (const i of b.px) keep[i] = 1
  const depth = depthOf(keep, w, h), bones = thin(keep, w, h)
  const widths: number[] = []; for (let i = 0; i < bones.length; i++) if (bones[i]) widths.push(depth[i] * 2 - 0.6)
  widths.sort((a, b) => a - b)
  const size = Math.max(1.2, widths[widths.length >> 1] ?? 2)

  // Colours are judged against the paper, because lamps and shadows tint a photo.
  const paper = [0, 0, 0]; let clear = 0
  for (let i = 0; i < ink.length; i += 7) if (!ink[i]) { for (let k = 0; k < 3; k++) paper[k] += data[i * 4 + k]; clear++ }
  const tint = paper.map((v) => { const m = v / Math.max(1, clear); return m > 110 && data.length ? 235 / m : 1 })
  const colourOf = (px: Iterable<number>): string => {
    let r = 0, g = 0, b = 0, n = 0
    for (const i of px) { r += data[i * 4]; g += data[i * 4 + 1]; b += data[i * 4 + 2]; n++ }
    if (!n) return 'black'
    r *= tint[0] / n; g *= tint[1] / n; b *= tint[2] / n
    const max = Math.max(r, g, b), min = Math.min(r, g, b)
    if (max - min < 45 || (max - min) / max < 0.25) return 'black'
    const H = ((max === r ? ((g - b) / (max - min) + 6) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4) * 60)
    return COLOURS[H < 16 || H > 335 ? 2 : H < 50 ? 5 : H < 170 ? 4 : H < 262 ? 3 : 6][0]
  }

  // Small separate marks are either dashes in a line or writing.
  const extent = (b: Blob) => Math.max(b.x1 - b.x0, b.y1 - b.y0) + 1, small = parts.filter((b) => extent(b) < long * 0.075), shapes: Shape[] = [], labels: Label[] = [], taken = new Set<Blob>()
  const W: Shape['width'] = 'thick'
  const ends = (b: Blob): [P2, P2] => { // the long axis of a mark
    let x = 0, y = 0; for (const i of b.px) { x += i % w; y += Math.floor(i / w) } x /= b.px.length; y /= b.px.length
    let a = 0, c = 0, d = 0; for (const i of b.px) { const u = (i % w) - x, v = Math.floor(i / w) - y; a += u * u; c += v * v; d += u * v }
    const t = Math.atan2(2 * d, a - c) / 2, C = Math.cos(t), S = Math.sin(t); let lo = 0, hi = 0; for (const i of b.px) { const k = ((i % w) - x) * C + (Math.floor(i / w) - y) * S; if (k < lo) lo = k; if (k > hi) hi = k }
    return [[x + lo * C, y + lo * S], [x + hi * C, y + hi * S]]
  }
  // Dashes: thin marks of about the same length, evenly spaced along one line. Letters are too tall to pass.
  const dashes = small.map((b) => { const e = ends(b); return { b, c: [(e[0][0] + e[1][0]) / 2, (e[0][1] + e[1][1]) / 2] as P2, L: dist(...e) + 1, e } }).filter(({ b, L }) => L > size * 1.2 && b.px.length / L < size * 1.75)
  type Dash = (typeof dashes)[0]
  const across = (d: Dash, t: number) => Math.max(...d.e.map((q) => Math.abs((q[0] - d.c[0]) * Math.sin(t) - (q[1] - d.c[1]) * Math.cos(t)))) * 2
  const runs: { a: P2; z: P2; px: number[]; gap: number }[] = []
  for (const d of [...dashes].sort((x, y) => y.L - x.L)) {
    if (taken.has(d.b)) continue
    let best: Dash[] = [], gapOf = 0
    for (const o of dashes.filter((o) => o !== d && !taken.has(o.b) && dist(o.c, d.c) < d.L * 3.2 + size * 2).sort((x, y) => dist(x.c, d.c) - dist(y.c, d.c)).slice(0, 6)) {
      const gap = dist(o.c, d.c), run = [d, o]
      for (const way of [0, 1]) for (;;) {
        const tip = way ? run[run.length - 1] : run[0], other = way ? run[0] : run[run.length - 1], t = angle(other.c, tip.c), aim: P2 = [tip.c[0] + Math.cos(t) * gap, tip.c[1] + Math.sin(t) * gap]
        const next = dashes.find((k) => !run.includes(k) && !taken.has(k.b) && dist(k.c, aim) < Math.max(gap * 0.38, size * 1.5) && off(k.c, other.c, tip.c) < size * 1.6 && k.L < d.L * 1.8 && k.L > d.L * 0.3)
        if (!next) break
        way ? run.push(next) : run.unshift(next)
      }
      const t = angle(run[0].c, run[run.length - 1].c)
      if (run.length > best.length && run.every((k) => across(k, t) < size * 1.5 + 1)) { best = run; gapOf = gap }
    }
    if (best.length < (d.L > size * 3 ? 4 : 5)) continue
    for (const k of best) taken.add(k.b)
    const a = best[0], z = best[best.length - 1], t = angle(a.c, z.c)
    runs.push({ a: [a.c[0] - (Math.cos(t) * a.L) / 2, a.c[1] - (Math.sin(t) * a.L) / 2], z: [z.c[0] + (Math.cos(t) * z.L) / 2, z.c[1] + (Math.sin(t) * z.L) / 2], px: best.flatMap((k) => k.b.px), gap: gapOf })
  }
  // One dashed line that something crosses arrives in pieces.
  for (let i = 0; i < runs.length; i++) for (let j = i + 1; j < runs.length; j++) {
    const A = runs[i], B = runs[j], far = ([[A.a, B.a], [A.a, B.z], [A.z, B.a], [A.z, B.z]] as [P2, P2][]).sort((x, y) => dist(...y) - dist(...x))[0], between = dist(...far) - dist(A.a, A.z) - dist(B.a, B.z)
    if (between > Math.max(A.gap * 5, long * 0.12) || [A.a, A.z, B.a, B.z].some((q) => off(q, ...far) > size * 2)) continue
    runs[i] = { a: far[0], z: far[1], px: [...A.px, ...B.px], gap: Math.max(A.gap, B.gap) }; runs.splice(j, 1); j = i
  }
  // Leftover dashes lying on a dashed line belong to it.
  for (let more = true; more; ) {
    more = false
    for (const b of small) {
      if (taken.has(b) || extent(b) > size * 12) continue
      const [p, q] = ends(b), c: P2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
      for (const k of runs) {
        if (off(p, k.a, k.z) > size * 1.3 || off(q, k.a, k.z) > size * 1.3 || b.px.length > (dist(p, q) + 1) * size * 1.9) continue
        const t = angle(k.a, k.z), u = (c[0] - k.a[0]) * Math.cos(t) + (c[1] - k.a[1]) * Math.sin(t), L = dist(k.a, k.z), reach = Math.max(k.gap * 4, long * 0.05)
        if (u < -reach || u > L + reach) continue
        taken.add(b); more = true
        const end = (d: number): P2 => [k.a[0] + Math.cos(t) * d, k.a[1] + Math.sin(t) * d], half = dist(p, q) / 2
        if (u - half < 0) k.a = end(u - half); else if (u + half > L) k.z = end(u + half)
        break
      }
    }
  }
  const dashed = runs

  // Solid dots stay as dots. Whatever small marks are left get gathered into labels.
  const words: Label[] = []
  for (const b of small) {
    if (taken.has(b)) continue
    const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1, fill = b.px.length / (bw * bh)
    if (fill > 0.68 && fill < 0.9 && Math.abs(bw - bh) < 0.25 * Math.max(bw, bh) && Math.min(bw, bh) > size * 1.9) { taken.add(b); shapes.push({ kind: 'oval', c: [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], rx: bw / 2, ry: bw / 2, fill: true, colour: colourOf(b.px), width: W }); continue }
    if (extent(b) < long * 0.06 || extent(b) < size * 9) { taken.add(b); words.push({ x: b.x0, y: b.y0, w: bw, h: bh }) }
  }
  const tall = [...words].sort((a, b) => a.h - b.h)[Math.floor(words.length * 0.75)]?.h ?? 0
  for (const g of words) { const hit = () => labels.findIndex((l) => l !== g && g.x < l.x + l.w + tall * 0.9 && g.x + g.w > l.x - tall * 0.9 && g.y < l.y + l.h + tall * 0.25 && g.y + g.h > l.y - tall * 0.25); for (let k = hit(); k >= 0; k = hit()) { const [l] = labels.splice(k, 1), x = Math.min(l.x, g.x), y = Math.min(l.y, g.y); g.w = Math.max(l.x + l.w, g.x + g.w) - x; g.h = Math.max(l.y + l.h, g.y + g.h) - y; g.x = x; g.y = y } labels.push(g) }

  for (const b of parts) if (taken.has(b)) for (const i of b.px) bones[i] = 0
  let { strokes, nodes } = follow(bones, w)
  // Two short barbs folded back from the tip of a longer line are an arrowhead. This comes before tidying, because a small solid head thins down to barbs only a few dots long.
  const tips: P2[] = [], rub = (s: Stroke) => { for (const q of s.p.slice(s.from >= 0 ? 1 : 0, s.to >= 0 ? -1 : undefined)) bones[q[1] * w + q[0]] = 0 }
  nodes.forEach((n, i) => {
    const here = strokes.filter((s) => (s.from === i) !== (s.to === i)), barbs = here.filter((s) => (s.from < 0 || s.to < 0) && lengthOf(s.p) < long * 0.07), rest = here.filter((s) => !barbs.includes(s))
    if (barbs.length < 2 || barbs.length > 3 || rest.length !== 1 || lengthOf(rest[0].p) < size * 4) return
    const main = heading(rest[0], rest[0].from === i, size * 8), wings = barbs.filter((s) => { const t = turn(main, angle(n, s.from === i ? s.p[s.p.length - 1] : s.p[0])); return t > 0.15 && t < 1.35 && lengthOf(s.p) > Math.max(2.5, size * 0.6) })
    if (wings.length === 2) { wings.forEach(rub); tips.push(n) }
  })
  if (tips.length) ({ strokes, nodes } = follow(bones, w))
  // Loose hairs shorter than the line is wide come from thinning, not from the drawing.
  for (let k = 0; k < 2; k++) {
    const hairs = strokes.filter((s) => !s.closed && (s.from < 0) !== (s.to < 0) && lengthOf(s.p) < size * 1.6 + 2)
    if (!hairs.length) break
    hairs.forEach(rub)
    ;({ strokes, nodes } = follow(bones, w))
  }
  const tipped = (p: P2) => tips.some((t) => dist(t, p) < size * 3)
  strokes = join(strokes.filter((s) => ((s.from < 0) === (s.to < 0) || lengthOf(s.p) > size * 3)), nodes, size)
  strokes = mend(strokes, size * 2)
  const px = (p: P2) => Math.round(p[1]) * w + Math.round(p[0])
  // A photo is rarely quite level. If the long straight runs all lean the same small way, turn everything back.
  const lean: [number, number][] = []
  for (const g of [...strokes.map((s) => simplify(s.p, size * 1.5)), ...dashed.map((d) => [d.a, d.z])]) for (let i = 1; i < g.length; i++) { const L = dist(g[i - 1], g[i]), t = angle(g[i - 1], g[i]), d = t - Math.round(t / (Math.PI / 2)) * (Math.PI / 2); if (L > long * 0.06 && Math.abs(d) < 0.12) lean.push([d, L]) }
  lean.sort((a, b) => a[0] - b[0])
  const total = lean.reduce((a, l) => a + l[1], 0); let half = 0, tilt = 0
  for (const [d, L] of lean) { half += L; if (half >= total / 2) { tilt = d; break } }
  if (lean.length < 3 || lean.filter(([d]) => Math.abs(d - tilt) < 0.02).reduce((a, l) => a + l[1], 0) < total * 0.6) tilt = 0
  const C = Math.cos(-tilt), S = Math.sin(-tilt), level = ([x, y]: P2): P2 => [(x - w / 2) * C - (y - h / 2) * S + w / 2, (x - w / 2) * S + (y - h / 2) * C + h / 2]
  for (const d of dashed) shapes.push({ kind: 'line', pts: straighten([level(d.a), level(d.z)]), dashed: true, colour: colourOf(d.px), width: W })
  for (const s of shapes) if (s.kind === 'oval') s.c = level(s.c)
  for (const l of labels) { const [x, y] = level([l.x + l.w / 2, l.y + l.h / 2]); l.x = x - l.w / 2; l.y = y - l.h / 2 }
  for (const s of strokes) {
    const L = lengthOf(s.p); if (L < Math.max(size * 3, long * 0.012)) continue
    // A solid arrowhead shows up as ink that swells just before the end of the line.
    const solid = (p: P2[], met: boolean): boolean => { let far = 0, at = 0, d = 0, base = 0, k = 0; for (let i = 1; i < p.length; i++) { d += dist(p[i - 1], p[i]); const t = depth[px(p[i])] * 2; if (d < size * 9 && d < L * 0.45) { if (t > far) { far = t; at = d } } else { base += t; k++ } } return k > 3 && (!met || at > size * 1.3) && far > (base / k) * 1.6 + 0.8 && at < size * 7 }
    const end = !s.closed && (tipped(s.p[s.p.length - 1]) || solid([...s.p].reverse(), s.to >= 0)), start = !s.closed && (tipped(s.p[0]) || solid(s.p, s.from >= 0))
    let p = smoothed(s.p, s.closed)
    // Thinning eats into the ends of a line, so give back half its width.
    if (!s.closed && p.length > 4) { const grow = (q: P2[], tip: boolean) => { const k = Math.min(q.length - 1, 6), t = angle(q[k], q[0]), m = tip ? size * 0.5 : size * 0.4; q[0] = [q[0][0] + Math.cos(t) * m, q[0][1] + Math.sin(t) * m] }; if (s.from < 0) grow(p, start); if (s.to < 0) { p.reverse(); grow(p, end); p.reverse() } }
    const got = recognise(p.map(level), size, s.closed), colour = colourOf(s.p.filter((_, i) => i % 2 === 0).map(px))
    shapes.push({ ...got, ...(got.kind === 'line' && !got.closed && (end || start) ? { arrow: end && start ? 'both' : end ? 'end' : 'start' } : {}), colour, width: W } as Shape)
  }
  snap(shapes, Math.max(size * 2.6, long * 0.008))
  return { shapes, labels: labels.filter((l) => Math.max(l.w, l.h) > size * 1.5), ink: count / (w * h), tilt }
}
/** Ends that nearly touch are made to touch. */
function snap(shapes: Shape[], r: number) {
  const pts = shapes.flatMap((s) => (s.kind === 'line' && !s.smooth ? s.pts.map((_, i) => ({ s, i })) : []))
  const done = new Set<string>()
  pts.forEach((a, k) => {
    if (done.has(String(k))) return
    const at = a.s.pts[a.i], group = pts.map((b, j) => ({ b, j })).filter(({ b, j }) => !done.has(String(j)) && dist(b.s.pts[b.i], at) < r && (b === a || b.s !== a.s))
    if (group.length < 2) return
    const x = group.reduce((t, { b }) => t + b.s.pts[b.i][0], 0) / group.length, y = group.reduce((t, { b }) => t + b.s.pts[b.i][1], 0) / group.length
    for (const { b, j } of group) { done.add(String(j)); b.s.pts[b.i] = [x, y] }
  })
}

/** From pixels to centimetres, scaled so the drawing is `wide` across, with straight runs lined up. */
export function toCm(t: Traced, wide: number): { shapes: Shape[]; labels: Label[]; w: number; h: number; k: number; x0: number; y0: number } {
  const X: number[] = [], Y: number[] = [], add = (x: number, y: number) => { X.push(x); Y.push(y) }
  for (const s of t.shapes) if (s.kind === 'line') s.pts.forEach((p) => add(...p)); else if (s.kind === 'box') { add(...s.a); add(...s.b) } else if (s.kind === 'oval') { add(s.c[0] - s.rx, s.c[1] - s.ry); add(s.c[0] + s.rx, s.c[1] + s.ry) }
  for (const l of t.labels) { add(l.x, l.y); add(l.x + l.w, l.y + l.h) }
  if (!X.length) return { shapes: [], labels: [], w: wide, h: wide * 0.6, k: 1, x0: 0, y0: 0 }
  const lo = (a: number[]) => a.reduce((m, v) => Math.min(m, v), Infinity), hi = (a: number[]) => a.reduce((m, v) => Math.max(m, v), -Infinity)
  const x0 = lo(X), y0 = lo(Y), pw = Math.max(1, hi(X) - x0), ph = Math.max(1, hi(Y) - y0), k = Math.min(wide / pw, 16 / ph), r = (v: number) => Math.round(v * 100) / 100, f = ([x, y]: P2): P2 => [r((x - x0) * k), r((y - y0) * k)]
  const shapes = t.shapes.map((s): Shape => s.kind === 'line' ? { ...s, pts: s.pts.map(f) } : s.kind === 'box' ? { ...s, a: f(s.a), b: f(s.b) } : s.kind === 'oval' ? { ...s, c: f(s.c), rx: r(s.rx * k), ry: r(s.ry * k) } : { ...s, at: f(s.at) })
  return { shapes, labels: t.labels.map((l) => ({ x: r((l.x - x0) * k), y: r((l.y - y0) * k), w: r(l.w * k), h: r(l.h * k) })), w: r(pw * k), h: r(ph * k), k, x0, y0 }
}

/** Follow a line of one colour both ways from where it was clicked, as on a graph. Gives nothing if there's no line there. */
export function followLine({ data, width: w, height: h }: Pixels, p: P2): P2[] | undefined {
  const get = (x: number, y: number) => { const i = (y * w + x) * 4; return [data[i], data[i + 1], data[i + 2]] }, shades: number[][] = [[], [], []]
  for (let i = 0; i < w * h; i += 53) for (let k = 0; k < 3; k++) shades[k].push(data[i * 4 + k])
  const paper = shades.map((v) => v.sort((a, b) => a - b)[v.length >> 1]), cx = Math.round(p[0]), cy = Math.round(p[1]), away = (c: number[]) => Math.hypot(...c.map((v, k) => v - paper[k]))
  let seed: number[] = paper, best = 0, sy = cy
  for (let y = Math.max(0, cy - 6); y <= Math.min(h - 1, cy + 6); y++) for (let x = Math.max(0, cx - 3); x <= Math.min(w - 1, cx + 3); x++) { const c = get(x, y), m = away(c) - Math.hypot(x - cx, y - cy) * 6; if (m > best) { best = m; seed = c; sy = y } }
  const ink = seed.map((v, k) => v - paper[k]), I = Math.hypot(...ink)
  if (I < 60) return
  // A blurred line is part ink and part paper, so ask how much ink there is and whether it's the right colour.
  const like = (x: number, y: number) => { const d = get(x, y).map((v, k) => v - paper[k]), t = (d[0] * ink[0] + d[1] * ink[1] + d[2] * ink[2]) / (I * I); return t > 0.35 && Math.hypot(...d.map((v, k) => v - t * ink[k])) < Math.max(28, I * 0.25) }
  const found: P2[] = [], gap = Math.max(14, w * 0.045)
  for (const way of [1, -1]) {
    let y = sy, slope = 0, lost = 0
    for (let x = cx + (way < 0 ? -1 : 0); x >= 0 && x < w; x += way) {
      const guess = y + slope * (lost + 1), reach = 5 + Math.abs(slope) * 1.5 + lost * 0.6; let hit: [number, number] | undefined
      for (let k = Math.max(0, Math.round(guess - reach)); k <= Math.min(h - 1, guess + reach); k++) { if (!like(x, k)) continue; let top = k; while (top > 0 && like(x, top - 1)) top--; while (k < h - 1 && like(x, k + 1)) k++; const mid = (top + k) / 2, d = Math.abs(mid - guess); if (!hit || d < hit[1]) hit = [mid, d] }
      if (!hit) { if (++lost > gap) break; continue }
      slope = slope * 0.8 + ((hit[0] - y) / (lost + 1)) * 0.2; y = hit[0]; lost = 0; found.push([x, y])
    }
  }
  return found.sort((a, b) => a[0] - b[0])
}
