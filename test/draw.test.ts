import assert from 'node:assert/strict'
import { test } from 'node:test'
import { balanced, drawingTex, isDrawing, readDrawing, type Drawing, type P2, type Shape } from '../shared/draw.ts'
import { followLine, recognise, toCm, trace } from '../shared/trace.ts'

const same = (s: string) => s
test('a drawing survives being written as TikZ and read back', () => {
  const base = { colour: 'black', width: 'thick' as const }, shapes: Shape[] = [
    { ...base, kind: 'line', pts: [[0, 0], [3, 1]], arrow: 'end' }, { ...base, kind: 'line', pts: [[0, 0], [3, 1], [2, 4]], closed: true, fill: true, colour: 'blue!75!black' },
    { ...base, kind: 'line', pts: [[0, 0], [1, 2], [3, 1], [4, 4]], smooth: true, dashed: true, arrow: 'both' }, { ...base, kind: 'line', pts: [[0, 0], [1, 2], [3, 1]], smooth: true, closed: true, width: 'very thick' },
    { ...base, kind: 'box', a: [1, 1], b: [4, 2.5], fill: true }, { ...base, kind: 'oval', c: [2, 2], rx: 1, ry: 0.5, width: 'thin' }, { kind: 'text', at: [2, 3], text: '$F_{1}$ on a {slope}', colour: 'red!75!black', width: 'thin' }]
  const tex = drawingTex({ shapes, w: 8, h: 5, caption: 'Forces on {it}' }, same, 'fig:a'), back = readDrawing(tex)!
  assert.ok(isDrawing(tex)); assert.equal(back.shapes.length, shapes.length); assert.equal(back.caption, 'Forces on {it}'); assert.equal(back.label, 'fig:a')
  assert.equal(drawingTex(back as Drawing, same, 'fig:a'), tex)
  assert.equal(readDrawing(tex.replace('rectangle', 'grid')), undefined, 'a hand-made change is left alone')
  assert.ok(balanced('$x$ {a}') && balanced('50\\%') && !balanced('$x') && !balanced('}a{') && !balanced('a % b'))
})

/** A white page with thick strokes on it. */
function page(w: number, h: number, strokes: { p: P2[]; rgb?: number[] }[], shade = false) {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) { const v = shade ? 130 + (110 * (i % w)) / w : 255; data.set([v, v, v, 255], i * 4) }
  for (const { p, rgb = [20, 20, 20] } of strokes) for (let i = 1; i < p.length; i++) { const [a, b] = [p[i - 1], p[i]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2) || 1; for (let k = 0; k <= n; k++) { const x = Math.round(a[0] + ((b[0] - a[0]) * k) / n), y = Math.round(a[1] + ((b[1] - a[1]) * k) / n); for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (dx * dx + dy * dy < 6) data.set(rgb, ((y + dy) * w + x + dx) * 4) } }
  return { data, width: w, height: h }
}
const ring = (x: number, y: number, r: number): P2[] => Array.from({ length: 73 }, (_, i) => [x + r * Math.cos((i * Math.PI) / 36), y + r * Math.sin((i * Math.PI) / 36)])
for (const shade of [false, true]) test(`a picture becomes shapes${shade ? ', with a shadow across it' : ''}`, () => {
  const t = trace(page(800, 500, [
    { p: [[60, 60], [260, 60], [260, 160], [60, 160], [60, 60]] }, { p: ring(600, 120, 70), rgb: [200, 20, 20] }, { p: [[60, 300], [360, 300]] }, { p: [[335, 285], [360, 300], [335, 315]] },
    ...Array.from({ length: 9 }, (_, i) => ({ p: [[420 + i * 38, 400], [440 + i * 38, 400]] as P2[] })), { p: [[100, 380], [108, 400]] }, { p: [[120, 380], [112, 398]] }], shade))
  const find = (f: (s: Shape) => boolean) => t.shapes.filter(f), box = find((s) => s.kind === 'box')[0] as any, oval = find((s) => s.kind === 'oval')[0] as any
  assert.ok(box && Math.abs(box.a[0] - 60) < 4 && Math.abs(box.b[1] - 160) < 4); assert.ok(oval && Math.abs(oval.rx - 70) < 4 && Math.abs(oval.c[0] - 600) < 4); assert.equal(oval.colour, 'red!75!black')
  assert.equal(find((s) => s.kind === 'line' && !!s.arrow).length, 1); assert.equal(find((s) => !!s.dashed).length, 1); assert.equal(t.shapes.length, 4); assert.equal(t.labels.length, 1)
  const c = toCm(t, 12); assert.ok(Math.abs(c.w - 12) < 0.01); assert.ok(readDrawing(drawingTex({ shapes: c.shapes, w: c.w, h: c.h, caption: '' }, same, 'fig:x')))
})
test('blank and busy pictures don’t break anything', () => {
  assert.equal(trace(page(300, 200, [])).shapes.length, 0); assert.equal(toCm(trace(page(300, 200, [])), 12).shapes.length, 0)
  const noisy = page(300, 200, []); let s = 5; for (let i = 0; i < noisy.data.length; i++) if (i % 4 < 3) noisy.data[i] = (s = (s * 16807) % 2147483647) % 256
  trace(noisy)
})
test('pen strokes are tidied', () => {
  const wobble = (p: P2[]) => p.map(([x, y], i): P2 => [x + Math.sin(i * 1.7) * 0.03, y + Math.cos(i * 2.3) * 0.03]), along = (...c: P2[]) => c.slice(1).flatMap((b, i) => Array.from({ length: 20 }, (_, k): P2 => [c[i][0] + ((b[0] - c[i][0]) * k) / 20, c[i][1] + ((b[1] - c[i][1]) * k) / 20]))
  assert.equal(recognise(wobble(along([0, 0], [4, 0.1])), 0.06).kind, 'line'); assert.equal(recognise(wobble(along([0, 0], [4, 0], [4, 2], [0, 2], [0, 0.1])), 0.06).kind, 'box'); assert.equal(recognise(wobble(ring(3, 3, 1.5)), 0.06).kind, 'oval')
  const tri = recognise(wobble(along([0, 0], [4, 0], [2, 3], [0, 0])), 0.06); assert.ok(tri.kind === 'line' && tri.closed && tri.pts.length === 3)
})
test('a coloured line on a graph is followed from end to end', () => {
  const y = (x: number) => 200 + 120 * Math.sin(x / 90), wave: P2[] = Array.from({ length: 121 }, (_, i) => [60 + i * 5, y(60 + i * 5)])
  // A black axis and a black dot cross it, and the blur of a small screenshot makes the flat parts pale.
  const g = page(720, 400, [{ p: [[40, 200], [700, 200]] }, { p: wave, rgb: [30, 30, 230] }, { p: [[300, y(300)], [303, y(300)]] }], true), found = followLine(g, [400, y(400) + 1])!
  assert.ok(found[0][0] < 66 && found.at(-1)![0] > 654, `${found[0]} to ${found.at(-1)}`); assert.ok(found.every(([x, v]) => Math.abs(v - y(x)) < 6)); assert.equal(followLine(g, [400, 20]), undefined)
})
