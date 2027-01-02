import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { clean, crop, greyOf, looks, pieces, pixels, readMaths, resize, say, SIDE, size, stuck, tidy, trim, typedMaths, type Engine, type Grey } from '../shared/handwriting.ts'

/** Two strokes and a decimal point on paper, 300 by 200, with whatever light is asked for. */
function page(paper: (x: number, y: number) => number, ink = 0.35, extra?: (x: number, y: number) => number | undefined): Grey {
  const w = 300, h = 200, d = new Uint8ClampedArray(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const on = (x >= 80 && x < 86 && y >= 60 && y < 140) || (x >= 80 && x < 200 && y >= 97 && y < 103) || (x >= 210 && x < 216 && y >= 134 && y < 140); d[y * w + x] = paper(x, y) * (on ? ink : extra?.(x, y) ?? 1) + ((x * 7919 + y * 104729) % 7) - 3 }
  return { w, h, d }
}
const INK = { w: 136, h: 80 }, near = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`)
const around = (g: Grey | undefined, what: string) => { assert.ok(g, what); near(g.w, INK.w, 12, `${what}, width`); near(g.h, INK.h, 12, `${what}, height`) }

test('the writing is found in any light', () => {
  around(trim(clean(page(() => 235))!), 'plain')
  around(trim(clean(page((x) => 240 - x * 0.55))!), 'a shadow from one side')
  around(trim(clean(page((x, y) => 110 + 115 * Math.min(1, Math.max(0, (300 - x - y) / 60))))!), 'the edge of a shadow')
  around(trim(clean(page(() => 200, 0.72))!), 'pencil')
  around(trim(clean(page(() => 230, 0.3, (_, y) => (y % 24 < 2 ? 0.86 : undefined)))!), 'ruled paper')
  const board = page(() => 230); board.d = board.d.map((v) => 255 - v); around(trim(clean(board)!), 'a blackboard')
  around(trim(clean(page(() => 230, 0.15, (x, y) => (y % 40 < 3 || x % 40 < 3 ? 0.55 : undefined)))!), 'strongly printed squares')
  around(trim(clean(page(() => 230, 0.3, (_, y) => (y > 178 ? 0.2 : undefined)))!), 'the edge of a desk')
  const speck = page(() => 235); speck.d[5 * 300 + 5] = 20; around(trim(clean(speck)!), 'a speck of dirt')
  const c = clean(page((x) => 240 - x * 0.55))!; assert.ok(c.d[100 * 300 + 120] < 60); assert.ok(c.d[20 * 300 + 280] > 235)
})
test('the model is given the photo’s own shades, dark on light', () => {
  const at = (g: Grey, x: number, y: number) => g.d[y * g.w + x], t = trim(clean(page(() => 190, 0.5))!)!; near(at(t, 60, 20), 190, 6, 'paper'); near(at(t, 60, 40), 95, 6, 'ink')
  const board = page(() => 220); board.d = board.d.map((v) => 255 - v); const b = trim(clean(board)!)!; near(at(b, 60, 20), 220, 6, 'a board, the other way round'); near(at(b, 60, 40), 77, 6, 'chalk, the other way round')
})
test('writing that glare has faded isn’t cut off', () => {
  // A bright patch on the right of a whiteboard, which adds as much light to the ink as to the board.
  const g = page(() => 215), lit = (x: number) => 120 * Math.min(1, Math.max(0, (x - 130) / 30)); g.d = g.d.map((v, i) => v + lit(i % g.w)); assert.ok(g.d[100 * 300 + 190] > 185 && g.d[50 * 300 + 190] === 255)
  around(trim(clean(g)!), 'glare')
})
test('a fraction bar is never taken for a printed line', () => {
  // Drawn more lightly than what’s above and below it, and then right across a box drawn close to it.
  const bar = (from: number, to: number, ink: number) => (x: number, y: number) => (y >= 150 && y < 154 && x >= from && x < to ? ink : y >= 166 && y < 190 && x >= 120 && x < 126 ? 0.25 : undefined), mid = (g: Grey, y: number) => { let n = 0; for (let x = 0; x < g.w; x++) if (g.d[y * g.w + x] < 190) n++; return n }
  for (const [what, g, wide] of [['light', page(() => 225, 0.25, bar(60, 240, 0.55)), 170], ['from edge to edge', page(() => 225, 0.25, bar(0, 300, 0.25)), 290]] as const) { const t = trim(clean(g)!)!; assert.ok(Math.max(...Array.from({ length: t.h }, (_, y) => mid(t, y))) >= wide, what) }
})
test('an empty page has no writing in it', () => {
  assert.ok(!clean(page(() => 230, 1))); assert.ok(!clean(page((x) => 240 - x * 0.5, 1)))
  assert.equal(clean({ w: 1, h: 1, d: new Uint8ClampedArray([9]) }), undefined); assert.equal(trim({ w: 30, h: 30, d: new Uint8ClampedArray(900).fill(255) }), undefined)
})
test('faint pencil is told from the grain of a blank page', () => {
  // Every dot is a little lighter or darker than it should be, the same way each time.
  const grainy = (g: Grey, by: number) => { let k = 1; const some = () => (k = (k * 48271) % 2147483647) / 2147483647; g.d = g.d.map((v) => v + by * (some() + some() + some() + some() - 2)); return g }
  const faint = clean(grainy(page(() => 220, 0.92), 4)); around(faint && trim(faint), 'faint pencil')
  for (const by of [2, 3, 4]) assert.ok(!clean(grainy(page(() => 220, 1), by)), `a blank page with grain of ${by}`)
})
test('shading, shadows and grain aren’t writing, and don’t hide it', () => {
  const grainy = (g: Grey, by: number) => { let k = 99; const some = () => (k = (k * 48271) % 2147483647) / 2147483647; g.d = g.d.map((v) => v + by * (some() + some() + some() + some() - 2)); return g }, blank = (g: Grey, what: string) => assert.ok(!clean(g), what)
  const fades = (k: number) => (x: number, y: number) => 240 - x * k - (y * k) / 3, corners = (x: number, y: number) => 230 - 45 * (((x - 150) / 150) ** 2 + ((y - 100) / 100) ** 2)
  for (const by of [1, 3, 5]) { for (const k of [0.3, 0.5, 0.7]) blank(grainy(page(fades(k), 1), by), `shading of ${k}, grain of ${by}`); for (const k of [0.3, 0.5]) around(trim(clean(grainy(page(fades(k), 0.6), by))!), `writing in shading of ${k}, grain of ${by}`) }
  for (const by of [6, 8, 12]) blank(grainy(page(() => 220, 1), by), `grain of ${by}`)
  blank(page((x) => (x > 150 ? 110 : 225), 1), 'a hard shadow'); blank(page((x, y) => 110 + 115 * Math.min(1, Math.max(0, (300 - x - y) / 60)), 1), 'a soft shadow')
  blank(page(corners, 1), 'dark corners'); around(trim(clean(page(corners, 0.5))!), 'writing between dark corners'); around(trim(clean(page((x) => 240 - x * 0.5, 0.85))!), 'pencil in shade')
  around(trim(clean(crop(page(() => 230), 80, 60, 136, 80))!), 'a box drawn right round the writing')
})
test('cropping stays inside the picture', () => {
  const g = page(() => 200), c = crop(g, -20, 150, 5000, 5000); assert.deepEqual([c.w, c.h], [300, 50]); assert.equal(c.d[0], g.d[150 * 300])
  assert.deepEqual([crop(g, 299.6, 199.9, 0, 0).w, crop(g, 299.6, 199.9, 0, 0).h], [1, 1]); assert.deepEqual([...greyOf({ width: 2, height: 1, data: [255, 255, 255, 255, 255, 0, 0, 255] }).d], [255, 76])
})
test('it is resized the way the model expects, top left in a square', () => {
  assert.deepEqual(size(800, 200), [448, 112]); assert.deepEqual(size(200, 800), [112, 448]); assert.deepEqual(size(50, 50), [447, 447]); assert.deepEqual(size(9000, 3), [448, 1])
  for (const [w, h] of [[800, 200], [31, 900], [3, 2000], [448, 447]]) { const [a, b] = size(w, h); assert.ok(a >= 1 && b >= 1 && a <= SIDE && b <= SIDE, `${w}x${h}`) }
  const flat = pixels({ w: 800, h: 200, d: new Uint8ClampedArray(160000).fill(255) }); near(flat[0], (1 - 0.9545467) / 0.15394445, 1e-6, 'white'); assert.equal(flat[112 * SIDE], 0); assert.equal(flat.length, SIDE * SIDE)
})
// Needs a Python that has Pillow: PHOTON_PILLOW=/path/to/python
const PILLOW = process.env.PHOTON_PILLOW
test('resizing matches Pillow’s bicubic', { skip: !PILLOW }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-hand-')), g = crop(page((x) => 240 - x * 0.4), 60, 40, 170, 120)
  fs.writeFileSync(dir + '/in', g.d)
  for (const [W, H] of [[448, 316], [60, 42]]) {
    execFileSync(PILLOW!, ['-I', '-c', `from PIL import Image; open('${dir}/out','wb').write(Image.frombytes('L',(170,120),open('${dir}/in','rb').read()).resize((${W},${H}),Image.BICUBIC).tobytes())`])
    const want = fs.readFileSync(dir + '/out'), got = resize(g, W, H).d; assert.equal(got.length, want.length)
    let worst = 0; for (let i = 0; i < got.length; i++) worst = Math.max(worst, Math.abs(got[i] - want[i])); assert.ok(worst <= 2, `off by ${worst} at ${W}x${H}`)
  }
  fs.rmSync(dir, { recursive: true })
})

const VOCAB = ['<s>', '<pad>', '</s>', '<unk>', '<mask>', '\\', 'frac', '{', '}', 'a', 'b', 'Ġ=', 'Ġc', '9', 'g', 'Ã', '©']
const TOK = { model: { vocab: Object.fromEntries(VOCAB.map((v, i) => [v, i])) }, added_tokens: [{ id: 0, content: '<s>', special: true }, { id: 1, content: '<pad>', special: true }, { id: 2, content: '</s>', special: true }, { id: 17, content: '中' }] }
test('pieces join up into text, even a letter split in two', () => {
  const w = pieces(TOK); assert.equal(say([5, 6, 7, 9, 8, 7, 10, 8, 11, 12], w), '\\frac{a}{b} = c'); assert.equal(say([15, 16], w), 'é'); assert.equal(say([0, 17, 2], w), '中'); assert.equal(say([999], w), '')
})
/** Pretends to be the model: says one thing, but nearly said another. */
function actor(main: number[], forks: Record<string, [number, number, number][]> = {}): Engine & { seen: number; calls: number } {
  let so: number[] = []
  return { seen: 0, calls: 0, async see() { this.seen++ }, async next(p, fresh) {
    this.calls++; so = fresh ? [] : [...so, p]
    const l = new Float32Array(18).fill(-20), alt = forks[so.join()] as unknown as [number, number][] | undefined
    if (alt) for (const [id, v] of alt) l[id] = v; else l[main[so.length] ?? 2] = 5
    return l
  } }
}
test('it reads until the end, and offers what it nearly said instead', async () => {
  const w = pieces(TOK), plain = actor([9, 11, 12]), r = await readMaths(plain, new Float32Array(1), w)
  assert.deepEqual(r, { tex: 'a = c', others: [], sure: true }); assert.equal(plain.seen, 1); assert.equal(plain.calls, 4)
  const torn = actor([9, 11, 13], { '9,11': [[13, 3], [14, 1.8]] } as any), t = await readMaths(torn, new Float32Array(1), w)
  assert.equal(t.tex, 'a = 9'); assert.deepEqual(t.others, ['a = g']); assert.equal(t.sure, true)
  const lost = await readMaths(actor([9, 11, 13], { '9,11': [[13, 1], [14, 0.9], [9, 0.8]] } as any), new Float32Array(1), w); assert.equal(lost.sure, false); assert.deepEqual(lost.others, ['a = g', 'a = a'])
  const close = await readMaths(actor([9, 11, 13], { '9,11': [[13, 3], [14, 2.8]] } as any), new Float32Array(1), w); assert.equal(close.sure, false)
})
test('two ways of writing what looks the same aren’t two answers', async () => {
  const V = ['<s>', '<pad>', '</s>', '<unk>', '<mask>', '\\text', '\\mathrm', '{', '}', 'kg', '5', '\\quad', 'x', 'y', '-', '\\', 'nu', 'mathrm'], w = pieces({ model: { vocab: Object.fromEntries(V.map((v, i) => [v, i])) } })
  /** Says what follows from what has been said so far, and nearly says `alt` after \`at\`. */
  const says = (next: Record<string, number>, at: string, alt: [number, number][], rewinds: boolean) => { let so: number[] = []; const e = { calls: 0, backs: [] as number[], see: async () => {}, next: async (p: number, fresh: boolean) => { e.calls++; so = fresh ? [] : [...so, p]; const l = new Float32Array(18).fill(-20), k = so.join(); if (k === at) for (const [id, v] of alt) l[id] = v; else l[next[k] ?? 2] = 5; return l }, ...(rewinds && { back: (n: number) => { e.backs.push(n); so = so.slice(0, n) } }) }; return e }
  // 5\text{kg}, or 5\mathrm{kg}: nobody needs asking, and there’s no need to hear it out.
  const unit = says({ '': 10, '10,5': 7, '10,5,7': 9, '10,5,7,9': 8 }, '10', [[5, 2], [6, 1.9]], false), a = await readMaths(unit, new Float32Array(1), w)
  assert.equal(a.sure, true); assert.deepEqual(a.others, []); assert.equal(unit.calls, 6)
  // Many pieces end in a \, which could go on to be \text or \nu, so those are heard out until it’s clear.
  const turns = says({ '': 10, '10,5': 7, '10,5,7': 9, '10,5,7,9': 8, '10,15': 17, '10,15,17': 7 }, '10', [[5, 2], [15, 1.9]], false), c = await readMaths(turns, new Float32Array(1), w)
  assert.equal(c.sure, true); assert.deepEqual(c.others, []); assert.equal(turns.calls, 6 + 4)
  const nu = await readMaths(says({ '12': 14, '12,14': 10, '15': 16, '15,16': 14, '15,16,14': 10 }, '', [[12, 2], [15, 1]], false), new Float32Array(1), w); assert.deepEqual([nu.tex, nu.others], ['x - 5', ['\\nu - 5']])
  // x-y, or x-5: it goes back to where the two part, rather than over it all again.
  for (const rewinds of [true, false]) {
    const e = says({ '': 12, '12': 14 }, '12,14', [[13, 2], [10, 1]], rewinds), b = await readMaths(e, new Float32Array(1), w)
    assert.deepEqual([b.tex, b.others, b.sure], ['x - y', ['x - 5'], true]); assert.deepEqual(e.backs, rewinds ? [2] : []); assert.equal(e.calls, rewinds ? 5 : 8)
  }
  const alike = [['\\text{kg}', '\\mathrm{kg}'], ['\\lim\\limits_{x}', '\\lim_x'], ['a\\to b', 'a \\rightarrow b'], ['\\left(x\\right)', '(x)'], ['\\begin{pmatrix}1\\\\ 2\\end{pmatrix}', '\\left(\\begin{matrix}1 \\\\ 2\\end{matrix}\\right)'], ['x^{2}_{1}', 'x_1^2'], ['{\\rm Re}z', '\\mathrm{Re}z']]
  for (const [x, y] of alike) assert.equal(looks(x), looks(y), x)
  for (const [x, y] of [['\\alpha x', '\\alpha y'], ['x^{23}', 'x^2 3'], ['ab', 'a b_1'], ['\\in t', '\\int'], ['\\frac{a}{b}', 'ab']]) assert.notEqual(looks(x), looks(y), x)
})
test('it never goes on for ever', async () => {
  const w = pieces(TOK), on: Engine = { see: async () => {}, next: async () => { const l = new Float32Array(18); l[9] = 9; return l } }, r = await readMaths(on, new Float32Array(1), w)
  assert.equal(r.sure, false); assert.ok(r.tex.length < 30)
  let n = 0; const slow = await readMaths({ see: async () => {}, next: async () => { const l = new Float32Array(18); l[9 + (n++ % 5) + (n > 50 ? 1 : 0) % 4] = 9; return l } }, new Float32Array(1), w, () => n > 30); assert.equal(slow.sure, false)
  assert.equal(stuck([1, 2, 3]), false); assert.equal(stuck(Array(20).fill(4)), true); assert.equal(stuck([1, ...Array(8).fill([5, 6, 7, 8]).flat()]), true); assert.equal(stuck([7, 7, 7, 7, 8]), false)
  // A row of ten noughts is 0&0&0…, and five rows of four of them come round every eight or nine pieces.
  assert.equal(stuck([1, ...Array(10).fill([5, 6]).flat()]), false); assert.equal(stuck([1, ...Array(5).fill([5, 6, 5, 6, 5, 6, 5, 7, 8]).flat()]), false)
})
const TIDY: [string, string][] = [
  ['\\[ T ^ { 2 } = \\frac { 4 \\pi ^ { 2 } } { g } L \\]', 'T^2 = \\frac{4\\pi^2}{g}L'],
  ['$$E=mc^2$$', 'E = mc^2'], ['\\( \\alpha x \\)', '\\alpha x'], ['\\mathbf { F } = m \\mathbf { a }', '\\mathbf{F} = m\\mathbf{a}'],
  ['\\frac{a}{b', '\\frac{a}{b}'], ['a } + b', 'a + b'], ['\\left( \\frac{1}{2} x', '\\left(\\frac{1}{2}x\\right.'], ['x \\right) + 1', 'x) + 1'],
  ['\\begin{cases} x & y \\\\ z', '\\begin{cases}x & y \\\\ z\\end{cases}'], ['\\begin{equation*} a=b \\end{equation*}', 'a = b'], ['x = 5 中文', 'x = 5'],
  ['\\text { if } x', '\\text{ if }x'], ['\\left\\{ x \\right.', '\\left\\{x\\right.'], ['\\sin x + \\ln 2', '\\sin x + \\ln 2'], ['v=\\sqrt{2gh},', 'v = \\sqrt{2gh}'], ['', ''], ['}}', ''],
  ['\\int _ { 0 } ^ { 1 } x d x \\tag{1}', '\\int_0^1 xdx'], ['a \\\\ b \\\\', '\\begin{gathered}\na \\\\\nb\n\\end{gathered}'], ['{ \\left( a } \\right)', '{\\left(a\\right.})'],
  // Several lines, in whatever it put them in, have to fit inside an equation. One line needs nothing.
  ['\\[ \\begin{align*} a & = b \\\\ & = c \\end{align*} \\]', '\\begin{aligned}\na &= b \\\\\n&= c\n\\end{aligned}'], ['a & = b \\\\ & = c', '\\begin{aligned}\na &= b \\\\\n&= c\n\\end{aligned}'], ['\\begin{gather*} x \\\\ y \\end{gather*}', '\\begin{gathered}\nx \\\\\ny\n\\end{gathered}'],
  ['\\begin{eqnarray*} x & = & 1 \\end{eqnarray*}', 'x = 1'], ['\\begin{eqnarray*} x & = & 1 \\\\ y & = & 2 \\end{eqnarray*}', '\\begin{array}{rcl}x &= & 1 \\\\ y &= & 2\\end{array}'], ['\\begin{matrix} a \\\\ [ 1 ] \\end{matrix}', '\\begin{matrix}a \\\\ {}[1]\\end{matrix}'], ['\\\\ x \\\\ \\\\ y', '\\begin{gathered}\nx \\\\\ny\n\\end{gathered}'],
  // Cut short, or not quite LaTeX.
  ['x ^ { 2 } ^ { 3 }', 'x^2{}^3'], ['x _ { 1 } ^ { 2 } _ { 3 }', 'x_1^2{}_3'], ["f ' ^ { 2 }", "f'{}^2"], ['x _', 'x'], ['a + \\frac { 1 }', 'a + \\frac{1}{}'], ['{ \\frac } + \\sqrt', '{\\frac{}{}} + \\sqrt{}'], ['5 % + # 1', '5\\% + \\#1'], ['\\hline x', 'x'],
  // Brackets at the start of a line, which LaTeX would take for a setting and not print.
  ['[ H ^ { + } ] = 1 \\\\ x = 2', '\\begin{gathered}\n{}[H^+] = 1 \\\\\nx = 2\n\\end{gathered}'], ['\\begin{align*} [ A ] & = 1 \\\\ [ B ] & = 2 \\end{align*}', '\\begin{aligned}\n{}[A] &= 1 \\\\\n{}[B] &= 2\n\\end{aligned}'],
  // Cut off after any piece, when it ran out of time. One of them is a \ and nothing else.
  ['\\[ x = \\', 'x ='], ['\\[ \\frac { x ^ 2 \\', '\\frac{x^2}{}'], ['a \\\\', 'a'], ['\\[ x = \\frac { 1 } { 2', 'x = \\frac{1}{2}'], ['\\[ x = \\begin {', 'x ='], ['\\[ x = \\begin{arr', 'x ='], ['\\( \\sqrt { b ^', '\\sqrt{b^{}}'], ['\\[ \\sqrt [ 3', '\\sqrt[3]{}'], ['a + \\text', 'a +'],
  // Rows and columns in the wrong kind of thing, or in an array that doesn’t say how many.
  ['\\begin{array} a & b \\\\ c & d \\end{array}', '\\begin{array}{cc}a & b \\\\ c & d\\end{array}'], ['\\begin{array} { c } a & b \\\\ c & d \\end{array}', '\\begin{array}{cc}a & b \\\\ c & d\\end{array}'], ['\\begin{array} { r c { l } a \\\\ b \\end{array}', '\\begin{array}{c}{\\begin{matrix}rc{l}a \\\\ b\\end{matrix}}\\end{array}'],
  ['\\left( a \\\\ b \\right)', '\\begin{pmatrix}a \\\\ b\\end{pmatrix}'], ['\\begin{alignat*} { 2 } x & = 1 \\end{alignat*}', 'x = 1'],
  ['\\text { when $ x ^ 2 $ is }', '\\text{ when }x^2\\text{ is }'], ['\\text { a & b_1 }', '\\text{ a \\& }b_1'], ['x \\_', 'x\\_'], ['x ^ \\sqrt { 2 }', 'x^{\\sqrt{2}}'], ["x ^ '", "x'"], ['\\frac 1', '\\frac{1}{}'],
  ['\\operatorname* { l i m } _ { x }', '\\lim_x'], ['5 \\mathrm { k g }', '5\\mathrm{kg}'], ['\\text { i f } x', '\\text{if}x'], ['\\mathrm { \\Delta x }', '\\mathrm{\\Delta x}'],
  // What the model says of print: commands that not every document has, or that the preview can’t show.
  ['\\[A^{\\scalebox{0.7}{$-$}1}=\\frac{1}{\\Delta}\\]', 'A^{-1} = \\frac{1}{\\Delta}'], ['{\\rm kg}\\cdot{\\rm m}', '\\mathrm{kg} \\cdot \\mathrm{m}'], ['\\mbox{NaCl (aq)}', '\\text{NaCl (aq)}'], ['x\\mathop{=}5', 'x = 5'], ['f^{\\prime\\prime}(x)', "f''(x)"], ['x ✓ — y', 'x\\checkmark - y'],
  ['\\mathbb{b}^{235}_{92}\\mathrm{U}', '{}^{235}_{92}\\mathrm{U}'], ['{\\bf v}={\\bf u}', '\\mathbf{v} = \\mathbf{u}'], ['\\frac12 m', '\\frac{1}{2}m'], ['\\mathrm{sin}x+\\operatorname{ln}2', '\\sin x + \\ln 2'],
  // What comes after an equation on a page isn’t part of it, unless there are several.
  ['E=mc^{2}.', 'E = mc^2'], ['E=mc^{2}\\qquad(1)', 'E = mc^2'], ['F=ma\\quad\\text{(2.3)}', 'F = ma'], ['f(1)', 'f(1)'], ['x=0.5', 'x = 0.5'], ['1+2+\\ldots', '1 + 2 + \\ldots'], ['\\left.x\\right.', '\\left.x\\right.'], ['a&=b\\quad(1)\\\\ c&=d\\quad(2)', '\\begin{aligned}\na &= b\\quad(1) \\\\\nc &= d\\quad(2)\n\\end{aligned}'],
  // A minus sign between two things, and one in front of something.
  ['-x-1=-2', '-x - 1 = -2'], ['f(a-b)-|-x|', 'f(a-b) - |-x|'], ['x\\in A\\cup B', 'x \\in A \\cup B'],
  // What it says of handwriting, which is letters and nothing else.
  ['dsin \\theta=n \\lambda', 'd\\sin\\theta = n\\lambda'], ['2abcosC+lnx', '2ab\\cos C + \\ln x'], ['y=coshx+arctanx', 'y = \\cosh x + \\arctan x'], ['mgh=constant', 'mgh = \\text{constant}'], ['v_{avg}+x_{ijk}', 'v_{\\text{avg}} + x_{ijk}'], ['V_{out}=V_{in}', 'V_{\\text{out}} = V_{\\text{in}}'], ['x_{in}=1', 'x_{in} = 1'],
  ['v=25m/s', 'v = 25\\,\\mathrm{m/s}'], ['c=3 \\times 10^{8}ms^{-1}', 'c = 3 \\times 10^8\\,\\mathrm{m\\,s^{-1}}'], ['F=2mg', 'F = 2mg'], ['(n+m)^{2}=n^{2}+2nm', '(n+m)^2 = n^2 + 2nm'],
  ['CaCO_{3}(s) \\rightarrow CaO(s)+CO_{2}(g)', '\\mathrm{CaCO_3(s)} \\rightarrow \\mathrm{CaO(s)} + \\mathrm{CO_2(g)}'], ['f:A \\rightarrow B', 'f:A \\rightarrow B'], ['P_{1} \\rightarrow P_{2}', 'P_1 \\rightarrow P_2'],
  ['f \\left( x \\right)+ \\left( \\frac{1}{2} \\right)', 'f(x) + \\left(\\frac{1}{2}\\right)'], ['A= \\left( \\begin{matrix} 1&2 \\\\ 3&4 \\end{matrix} \\right)', 'A = \\begin{pmatrix}1 & 2 \\\\ 3 & 4\\end{pmatrix}'], ['\\left\\{ \\begin{matrix} x&x>0 \\\\ 0&x<0 \\end{matrix} \\right.', '\\begin{cases}x & x > 0 \\\\ 0 & x < 0\\end{cases}'], ['\\left[\\begin{array}{c|c}1&2\\\\ 3&4\\end{array}\\right]', '\\left[\\begin{array}{c|c}1 & 2 \\\\ 3 & 4\\end{array}\\right]'], ['\\int \\int_{D}x', '\\iint_D x'],
]
test('the answer is plain, complete LaTeX', () => { for (const [said, want] of TIDY) assert.equal(tidy(said), want, said); for (const [, t] of TIDY) assert.equal(tidy(t), t, `twice: ${t}`) })
test('an equation typed or pasted in by hand still builds', () => {
  for (const [was, now] of [['$a = b$', 'a = b'], ['$$a = b$$', 'a = b'], ['\\[ a \\]', 'a'], ['\\begin{equation*}\n a\n\\end{equation*}', 'a'], ['x = 50%', 'x = 50\\%'], ['50\\% \\\\% b', '50\\% \\\\\\% b'], ['a\n\n  b', 'a\n  b'], ['$a$ and $b$', '$a$ and $b$'], ['a\\\\[2pt] b', 'a\\\\[2pt] b']]) assert.equal(typedMaths(was), now, was)
})
