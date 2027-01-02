import path from 'node:path'

/**
 * Reads the .synctex map that TeX writes beside a PDF. It records which source line
 * produced each box on each page, which is how clicks and the live overlay find their place.
 */
/** `d` is how far the box goes below the line the letters stand on. `of` is the piece of text it came from, the same for every line of a paragraph. */
export interface LineBox { x: number; y: number; w: number; h: number; d: number; of: string; items: { tag: number; line: number; x: number }[] }
export interface SyncMap { inputs: Map<number, string>; pages: Map<number, LineBox[]>; /** The line spacing the document asks for, when that's known. */ spacing?: number; /** Nothing in the document sets a spacing that can't be worked out from reading it. */ plain?: boolean }
export interface Rect { page: number; x: number; y: number; w: number; h: number; exact: boolean; col: { x: number; w: number }; leading: number; parts: { page: number; y: number; h: number; n: number }[] }

const BP = 72 / 72.27 / 65536 // TeX scaled points to PDF points

export function parseSynctex(text: string): SyncMap {
  const inputs = new Map<number, string>(), pages = new Map<number, LineBox[]>()
  let unit = 1, xo = 0, yo = 0, page = 0, lastV = 0
  if (text.includes('\r\n')) text = text.replace(/\r\n/g, '\n') // MiKTeX
  let boxes: LineBox[] = []
  const stack: (LineBox | null)[] = []
  let pos = 0
  const n = text.length
  const re = /^.(\d+),(\d+)(?:,-?\d+)?:(-?\d+),(=|-?\d+)(?::(-?\d+),(-?\d+),(-?\d+))?/
  while (pos < n) {
    let end = text.indexOf('\n', pos)
    if (end < 0) end = n
    const c = text[pos]
    const line = text.slice(pos, end)
    pos = end + 1
    switch (c) {
      case 'I': { const m = /^Input:(\d+):(.*)$/.exec(line); if (m) inputs.set(+m[1], m[2]); break }
      case 'U': unit = +line.slice(5) || 1; break
      case 'X': if (line.startsWith('X Offset:')) xo = +line.slice(9) || 0; break
      case 'Y': if (line.startsWith('Y Offset:')) yo = +line.slice(9) || 0; break
      case '{': page = +line.slice(1); boxes = []; stack.length = 0; break
      case '}': pages.set(page, boxes.filter((b) => b.items.length && b.h > 0 && b.w > 0)); break
      case ']': case ')': stack.pop(); break
      case '[': case '(': case 'h': case 'v': case 'x': case 'k': case 'g': case '$': case 'r': {
        const m = re.exec(line)
        if (!m) break
        const v = m[4] === '=' ? lastV : +m[4]
        lastV = v
        const x = (+m[3] * unit + xo) * BP, y = (v * unit + yo) * BP
        if (c === '[') { stack.push(null); break }
        if (c === '(') {
          const H = +m[6] * unit * BP, D = +m[7] * unit * BP
          const box: LineBox = { x, y: y - H, w: +m[5] * unit * BP, h: H + D, d: D, of: `${m[1]}:${m[2]}`, items: [] }
          // A box nested directly in a line belongs to that line: keep its items there too.
          boxes.push(box)
          stack.push(box)
          break
        }
        for (let i = stack.length - 1; i >= 0 && stack[i]; i--) stack[i]!.items.push({ tag: +m[1], line: +m[2], x })
        break
      }
    }
  }
  return { inputs, pages }
}

const WIN = typeof process !== 'undefined' && process.platform === 'win32' // the phone app uses this file too, and a browser has no process
/** TeX writes C:/folder/./file.tex. Everything else on Windows says C:\folder\file.tex. */
const norm = (p: string, win = WIN) => (win ? path.win32.normalize(p) : p.replace(/\/\.\//g, '/'))

/** On Windows, TeX can garble the folder it's working in when the name has letters its older code can't write. What follows /./ or /../ is always right, so put the known folder in front, except for what it read from the output folder `out`. */
export function rehome(map: SyncMap, cwd: string, out: string): SyncMap {
  for (const [tag, p] of map.inputs) { const i = p.search(/\/\.\.?\//); if (i >= 0 && !p.startsWith(out + '/')) map.inputs.set(tag, cwd + p.slice(i)) }
  return map
}

export function tagsFor(map: SyncMap, file: string, win = WIN): Set<number> {
  const out = new Set<number>(), same = (a: string) => (win ? a.toLowerCase() === path.win32.normalize(file).toLowerCase() : a === file)
  for (const [tag, p] of map.inputs) if (same(norm(p, win))) out.add(tag)
  return out
}

/** The space from one line to the next that a document asks for, in PDF points: its text size, and then any stretching. `more` is its own style files. */
export function lineSpacing(src: string, more = ''): number {
  const bare = (s: string) => s.replace(/(?<!\\)%.*/g, ''), text = bare(src), at = text.search(/\\begin\s*\{document\}/), m = /\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/.exec(text)
  const size = +(/\b(\d+)(?:\.\d+)?\s*pt\b/.exec(m?.[1] ?? '')?.[1] ?? (/^(beamer|scr|moderncv)/.test(m?.[2] ?? '') ? 11 : 10))
  const base = ({ 8: 9.5, 9: 11, 10: 12, 11: 13.6, 12: 14.5, 14: 17, 17: 22, 20: 25 } as Record<number, number>)[size] ?? size * 1.2
  const near = size > 11 ? 2 : size > 10 ? 1 : 0, half = [1.25, 1.213, 1.241][near], double = [1.667, 1.618, 1.655][near]
  let by = 1
  // The start of the text counts too, because that's where \doublespacing is often put.
  for (const x of `${bare(more)}\n${at < 0 ? text : text.slice(0, at + 600)}`.matchAll(/\\(singlespacing|onehalfspacing|doublespacing)\b|\[(?:[^\]]*,)?\s*(singlespacing|onehalfspacing|doublespacing)\s*(?:,[^\]]*)?\]\s*\{setspace\}|\\(?:setstretch|linespread|renewcommand\s*\{?\\baselinestretch\}?)\s*\{\s*(\d*\.?\d+)\s*\}/g)) {
    const k = x[1] ?? x[2]
    by = k ? (k[0] === 's' ? 1 : k[0] === 'o' ? half : double) : +x[3]
  }
  return base * (by > 0.5 && by < 4 ? by : 1) * 72 / 72.27
}

/** One of LaTeX's usual kinds of document, without a spacing of its own making. */
export const plainSpacing = (src: string, more = '') => /\\documentclass\s*(?:\[[^\]]*\])?\s*\{(?:ext)?(?:article|report|book|letter|memoir|scrartcl|scrreprt|scrbook)\}/.test(src)
  && !/\\(?:baselineskip|leading|fontsize|@setfontsize|normalsize)\b|\{leading\}/.test(`${more}\n${src.split(/\\begin\s*\{document\}/)[0]}`.replace(/(?<!\\)%.*/g, ''))

/**
 * The gaps between lines of the same paragraph, and how often each turns up. Space around paragraphs, headings and equations never counts,
 * and nor does a line that tall maths has pushed away, where there's nothing left between the two but TeX's least space.
 */
function gapsIn(boxes: LineBox[], into = new Map<number, number>()) {
  const last = new Map<string, LineBox>()
  for (const b of boxes) {
    if (b.w <= 90 || b.w >= 1200) continue
    const k = `${b.of} ${b.x.toFixed(1)} ${b.w.toFixed(1)}`, a = last.get(k), gap = a ? b.y + b.h - b.d - (a.y + a.h - a.d) : 0
    last.set(k, b)
    if (a && gap > 7 && gap < 60 && gap > a.d + b.h - b.d + 1.1) { const g = Math.round(gap * 50) / 50; into.set(g, (into.get(g) ?? 0) + 1) }
  }
  return into
}
const spacings = new WeakMap<SyncMap, number>()
/** How far apart the lines of ordinary text are. */
function spacingOf(map: SyncMap): number {
  const had = spacings.get(map); if (had) return had
  const all = new Map<number, number>()
  for (const boxes of map.pages.values()) gapsIn(boxes, all)
  const gaps = [...all].sort((a, b) => b[1] - a[1] || a[0] - b[0]), asked = map.spacing
  // A short document can have more lines in its footnotes or its program code than in its text, so what it asked for comes first.
  const size = [...map.inputs.values()].map((f) => /(?:^|[\\/])(?:size|bk)(\d+)\.clo$/.exec(f)?.[1]).find(Boolean)
  const out = (asked ? gaps.find(([g]) => Math.abs(g - asked) < asked * 0.04) : undefined)?.[0] ?? (map.plain ? asked : undefined) ?? gaps[0]?.[0] ?? asked ?? (size ? lineSpacing(`\\documentclass[${size}pt]{article}`) : 13)
  spacings.set(map, out)
  return out
}

/** Where on the page do source lines `from`..`to` land? Falls back to the nearest earlier line. */
const widths = new WeakMap<SyncMap, Map<number, number>>()

export function forward(map: SyncMap, file: string, from: number, to: number): Rect | undefined {
  const tags = tagsFor(map, file)
  if (!tags.size) return
  const find = (a: number, b: number) => {
    const hits: { page: number; box: LineBox; n: number }[] = []
    for (const [page, boxes] of map.pages) for (const box of boxes) {
      let k = 0
      for (const it of box.items) if (it.line >= a && it.line <= b && tags.has(it.tag)) k++
      if (k) hits.push({ page, box, n: k })
    }
    return hits
  }
  let hits = find(from, to), exact = true
  if (!hits.length) {
    exact = false
    let best = 0
    for (const boxes of map.pages.values()) for (const b of boxes) for (const it of b.items)
      if (it.line < from && it.line > best && tags.has(it.tag)) best = it.line
    if (!best) return
    hits = find(best, best)
  }
  // Headers and footers are tagged with whatever line TeX was on, so keep only the main cluster.
  hits.sort((a, b) => a.page - b.page || a.box.x - b.box.x || a.box.y - b.box.y)
  const clusters: { page: number; x: number; y: number; r: number; b: number; n: number }[] = []
  for (const { page, box, n } of hits) {
    const c = clusters.find((c) => c.page === page && box.x < c.r + 2 && box.x + box.w > c.x - 2 && box.y < c.b + 45 && box.y + box.h > c.y - 45)
    if (c) { c.x = Math.min(c.x, box.x); c.y = Math.min(c.y, box.y); c.r = Math.max(c.r, box.x + box.w); c.b = Math.max(c.b, box.y + box.h); c.n += n }
    else clusters.push({ page, x: box.x, y: box.y, r: box.x + box.w, b: box.y + box.h, n })
  }
  const c = clusters.reduce((a, b) => (b.n > a.n ? b : a))
  // A block can run over the end of a page or column. Page numbers and the like are too small to count as a piece of it.
  const all = clusters.reduce((a, x) => a + x.n, 0), parts = clusters.filter((x) => x === c || x.n >= Math.max(8, all * 0.05)).map((x) => ({ page: x.page, y: x.y, h: x.b - x.y, n: x.n }))
  // The text column this sits in: of the lines around it, the width used most across the whole document.
  // Counting only this page isn't enough, because a long table can have more rows than there are lines of text.
  const mid = (c.x + c.r) / 2, wide = (b: LineBox) => b.w > 90 && b.w < 1200
  let common = widths.get(map)
  if (!common) {
    widths.set(map, common = new Map())
    for (const boxes of map.pages.values()) for (const b of boxes) if (wide(b)) common.set(Math.round(b.w), (common.get(Math.round(b.w)) ?? 0) + 1)
  }
  const often = (b: LineBox) => common.get(Math.round(b.w)) ?? 0
  const lines = (map.pages.get(c.page) ?? []).filter((b) => wide(b) && b.x <= mid && b.x + b.w >= mid)
  const top = lines.reduce<LineBox | undefined>((a, b) => (!a || often(b) > often(a) ? b : a), undefined)
  const col = top ? { x: top.x, w: top.w } : { x: c.x, w: c.r - c.x }
  // A quotation or a list of sources can have a spacing of its own. A few lines of it are enough to tell.
  const here = [...gapsIn(hits.filter((h) => h.page === c.page && h.box.y >= c.y - 0.1 && h.box.y < c.b && Math.abs(h.box.w - col.w) < col.w / 2).map((h) => h.box).sort((a, b) => a.y - b.y))].sort((a, b) => b[1] - a[1])[0]
  return { page: c.page, x: c.x, y: c.y, w: c.r - c.x, h: c.b - c.y, exact, col, leading: here?.[1] >= 3 ? here[0] : spacingOf(map), parts }
}

export function inverse(map: SyncMap, page: number, x: number, y: number, win = WIN): { file: string; line: number } | undefined {
  let best: LineBox | undefined, score = Infinity
  for (const b of map.pages.get(page) ?? []) {
    const dx = Math.max(b.x - x, 0, x - b.x - b.w), dy = Math.max(b.y - y, 0, y - b.y - b.h)
    const s = Math.hypot(dx, dy) * 1e6 + b.w * b.h
    if (s < score) { score = s; best = b }
  }
  if (!best) return
  const it = best.items.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a))
  const file = map.inputs.get(it.tag)
  return file ? { file: norm(file, win), line: it.line } : undefined
}
