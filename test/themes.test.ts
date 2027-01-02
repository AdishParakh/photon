// Every theme has to colour the whole app, and stay readable while doing it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { THEMES } from '../web/src/themes.ts'
const light = (c: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
for (const [id, t] of Object.entries(THEMES)) test(`${t.name} is readable everywhere`, () => {
  const u = t.ui, bad: string[] = []
  for (const [k, c] of Object.entries(u)) assert.match(c, /^#[0-9a-f]{6}$/, `${id} ${k}`)
  const need = (fg: keyof typeof u, bgs: (keyof typeof u)[], least: number) => { for (const b of bgs) { const c = contrast(u[fg], u[b]); if (c < least) bad.push(`${fg} on ${b}: ${c.toFixed(2)}, needs ${least}`) } }
  need('ink', ['bg', 'panel', 'raise', 'tint'], 7); need('soft', ['bg', 'panel', 'raise'], 4.5); need('accent', ['bg', 'panel', 'raise', 'tint'], 4)
  need('on', ['accent', 'red'], 4.5); for (const c of ['red', 'amber', 'green'] as const) need(c, ['bg', 'panel', 'raise'], 4.5)
  if (contrast('#ffffff', u.toast) < 7) bad.push('messages')
  for (const c of [u.bg, u.panel, u.raise, u.desk]) if (light(c) > 0.18 === t.dark) bad.push(c + ' is the wrong way round')
  assert.deepEqual(bad, [])
})
test('no two themes share their surroundings', () => { const all = Object.values(THEMES).map((t) => t.ui.bg + t.ui.panel + t.ui.accent); assert.equal(new Set(all).size, all.length) })
