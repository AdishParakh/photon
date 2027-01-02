import { api, q } from './api'
import { docs, editor, onEdit, type OpenDoc } from './docs'
import type { monaco } from './monaco'
import { pdfjs, type PdfView } from './pdf'
import { blockAt } from '../../shared/blocks'
import { renderBlock, type Ctx } from './render'
import { active, IMAGE, index, P, project, pub, root, settings } from './state'
import type { Rect } from '../../server/synctex'


export function imageUrl(name: string): string | undefined {
  const r = root.value, p = project.value
  if (!r || !p || !name) return
  const dir = r.includes('/') ? r.slice(0, r.lastIndexOf('/') + 1) : ''
  const want = (dir + name).split('/').reduce<string[]>((a, x) => { if (x === '..') a.pop(); else if (x && x !== '.') a.push(x); return a }, []).join('/')
  const f = p.tree.find((t) => t.path === want) ?? p.tree.find((t) => IMAGE.test(t.path) && (t.path.replace(IMAGE, '') === want || t.path.endsWith('/' + name) || t.path.replace(IMAGE, '').endsWith('/' + name)))
  return f && IMAGE.test(f.path) ? P('/raw') + q({ path: f.path, v: Math.round(f.mtime) }) : undefined
}

/** The line of a block that's being typed on, judged by how far through its text the cursor is. */
export function spot(r: Rect, through: number) {
  let left = Math.min(1, Math.max(0, through)) * r.parts.reduce((a, p) => a + p.n, 0)
  for (const [i, p] of r.parts.entries()) {
    if (left > p.n && i < r.parts.length - 1) { left -= p.n; continue }
    const h = Math.min(p.h, r.leading * 1.5)
    return { page: p.page, x: r.x, w: r.w, h, y: p.y + (p.h - h) * Math.min(1, left / Math.max(1, p.n)) }
  }
  return r
}

/**
 * Bridges the second or so between typing and the real PDF. The edited block is redrawn at once in its
 * place on the page, with the text beneath nudged along, and steps aside when the real page arrives.
 */
export class LiveOverlay {
  private box = document.createElement('div')
  private body = document.createElement('div')
  private below = document.createElement('canvas')
  private dock: HTMLElement
  private edits: { start: number; oldEnd: number; newEnd: number; path: string }[] = []
  private marks = new Map<number, { n: number; text: Map<string, string> }>()
  /** The words that the page on screen was made from. */
  private made = new Map<string, string>()
  private anchor?: { key: string; rect?: Rect; found?: Promise<void>; moved?: boolean }
  private aimed = 0
  private raf = 0
  private snip = 0
  private snipFor = ''
  private snipHtml?: HTMLCanvasElement
  private shown = false
  /** A drawing is on its way. Until it’s here, the page keeps the one it has. */
  private drawing = false
  private since = 0
  private typed = 0
  private looked = 0

  constructor(private view: PdfView, dock: HTMLElement) {
    this.dock = dock
    this.box.className = 'live'
    this.body.className = 'live-body'
    this.below.className = 'live-below'
    this.box.append(this.below, this.body)
    onEdit.add(this.edit)
    for (const k of ['wheel', 'pointerdown', 'keydown', 'touchmove']) view.el.addEventListener(k, this.look, { passive: true })
    view.onScale = () => this.place()
    view.onRender = (n) => { if (this.shown && this.anchor?.rect?.page === n) this.place() }
  }
  private look = () => { this.looked = performance.now() }
  private edit = (d: OpenDoc, e: monaco.editor.IModelContentChangedEvent) => {
    for (const c of e.changes) this.edits.push({ start: c.range.startLineNumber, oldEnd: c.range.endLineNumber, newEnd: c.range.startLineNumber + c.text.split('\n').length - 1, path: d.path })
    if (d.path !== active.value) return
    this.typed = performance.now()
    if (!settings.value.live) return
    this.since ||= performance.now()
    cancelAnimationFrame(this.raf)
    this.raf = requestAnimationFrame(() => void this.show())
  }
  /** Which line was this when the page on screen was built? */
  private then(path: string, line: number) {
    for (let i = this.edits.length - 1; i >= 0; i--) {
      const x = this.edits[i]
      if (x.path !== path) continue
      if (line > x.newEnd) line -= x.newEnd - x.oldEnd
      else if (line >= x.start) line = Math.min(line, Math.max(x.start, x.oldEnd))
    }
    return line
  }
  building(id: number) { this.marks.set(id, { n: this.edits.length, text: new Map([...docs].map(([p, d]) => [p, d.model.getValue()])) }) }
  /** Words that are typed and taken straight out again change nothing, so no new page will come to clear them away. */
  private undone() {
    if (!this.edits.length || this.marks.size || !this.edits.every((x) => { const m = docs.get(x.path)?.model, was = this.made.get(x.path); return m && m.getValueLength() === was?.length && m.getValue() === was })) return false
    this.edits = []
    return true
  }
  /** Remember the words of files that haven't been touched since this page was made. */
  private note() { for (const [p, d] of docs) if (!this.edits.some((x) => x.path === p)) this.made.set(p, d.model.getValue()) }
  /** A new page is on screen. Forget what it already includes. */
  published(id: number) {
    // A full build isn't announced, but it has everything that the builds before it had.
    const last = [...this.marks].filter(([k]) => k <= id).sort((a, b) => a[0] - b[0]).at(-1)?.[1]
    if (last) {
      this.edits.splice(0, last.n)
      this.made = last.text
      for (const [k, v] of this.marks) if (k <= id) this.marks.delete(k); else v.n -= last.n
    }
    this.note()
    this.anchor = undefined
    if (!this.edits.length || this.undone()) { this.hide(); void this.follow() }
    else if (this.shown) void this.show()
    this.aim()
  }
  hide() { this.shown = false; this.box.remove(); this.dock.replaceChildren(); this.dock.hidden = true; this.snipHtml = undefined; this.snipFor = '' }

  private async show() {
    if (this.undone()) return this.hide()
    const path = active.value, d = path && docs.get(path), r = root.value
    if (!d || !r || !editor || !/\.(tex|tikz)$/.test(path)) return
    const at = editor.getPosition()!.lineNumber, b = blockAt(d.model, at)
    if (!b || (index.value?.root === r && !index.value.files.includes(path))) return this.hide()
    const src = d.model.getValueInRange({ startLineNumber: b.from, startColumn: 1, endLineNumber: b.to, endColumn: 1e6 })
    if (src.length > 30_000) return
    const ctx: Ctx = { ix: index.value, image: imageUrl }
    const t0 = performance.now()
    const html = renderBlock(src, ctx)
    this.body.innerHTML = html
    this.body.dataset.ms = (performance.now() - t0).toFixed(1)
    this.shown = true
    if (ctx.needsTex) this.real(src, r)
    else { this.snipHtml = undefined; this.snipFor = '' }
    if (this.snipHtml) this.body.replaceChildren(this.snipHtml)
    this.drawing = !!ctx.needsTex && !this.snipHtml

    const a = this.seek(path, b, r)
    if (a.found) { await a.found; if (this.anchor !== a) return }
    if (a.rect && !a.moved && settings.value.follow) this.view.reveal(spot(a.rect, this.through(d, b)))
    a.moved = true
    if (this.shown) this.place()
  }
  /** How far through its block the cursor is, from 0 to 1. */
  private through(d: OpenDoc, b: { from: number; to: number }) {
    const now = editor!.getPosition()!, size = (endLineNumber: number, endColumn: number) => d.model.getValueLengthInRange({ startLineNumber: b.from, startColumn: 1, endLineNumber, endColumn })
    return size(Math.max(b.from, now.lineNumber), now.column) / Math.max(1, size(b.to, d.model.getLineMaxColumn(b.to)))
  }
  /** A new page can push what you’re writing out of sight, such as when a contents list grows. Bring it back, unless you’ve gone to look at something else. */
  private async follow() {
    const path = active.value, d = path && docs.get(path), r = root.value
    if (!d || !r || !editor || !settings.value.follow || this.typed <= this.looked || !/\.(tex|tikz)$/.test(path)) return
    const b = blockAt(d.model, editor.getPosition()!.lineNumber)
    if (!b) return
    const a = this.seek(path, b, r)
    if (a.found) await a.found
    if (this.anchor === a && a.rect && !a.moved && this.typed > this.looked) { a.moved = true; this.view.reveal(spot(a.rect, this.through(d, b))) }
  }
  /** Find where a block sits on the page. */
  private seek(path: string, b: { from: number; to: number }, r: string) {
    const from = this.then(path, b.from), to = Math.max(from, this.then(path, b.to)), key = `${path}:${from}:${pub.value}`
    if (this.anchor?.key === key) return this.anchor
    const a = this.anchor = { key } as NonNullable<LiveOverlay['anchor']>
    a.found = api<{ rect?: Rect }>('GET', P('/forward') + q({ root: r, path, from, to })).then((x) => { a.rect = x.rect }, () => {}).finally(() => { a.found = undefined })
    return a
  }
  /** The cursor has moved: look up its place now, so the first keystroke doesn't have to wait. */
  aim() {
    clearTimeout(this.aimed)
    this.aimed = window.setTimeout(() => {
      const path = active.value, d = path && docs.get(path), r = root.value
      if (!d || !r || !editor || !pub.value || !settings.value.live || !/\.(tex|tikz)$/.test(path)) return
      const b = blockAt(d.model, editor.getPosition()!.lineNumber)
      if (b) this.seek(path, b, r)
      if (!this.made.has(path)) this.note()
    }, 60)
  }
  /** Circuits, plots and the like need real TeX: typeset just this block, which takes well under a second. */
  private real(src: string, r: string) {
    clearTimeout(this.snip)
    if (this.snipFor === src) return
    this.snip = window.setTimeout(async () => {
      this.snipFor = src
      const code = src.replace(/\\begin\{(figure|table|wrapfigure)\*?\}(\[[^\]]*\])?(\{[^}]*\}\{[^}]*\})?/g, '\\begin{center}\\def\\@captype{$1}').replace(/\\end\{(figure|table|wrapfigure)\*?\}/g, '\\end{center}').replace(/\\label\{[^}]*\}/g, '')
      const res = await fetch(P('/snippet'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root: r, code: `\\makeatletter ${code}\\makeatother` }) }).catch(() => undefined)
      if (!res || res.status !== 200 || this.snipFor !== src || !this.shown) return
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()) }).promise
      const page = await doc.getPage(1), k = this.view.scale * (window.devicePixelRatio || 1), v = page.getViewport({ scale: k }), c = document.createElement('canvas')
      c.width = v.width; c.height = v.height; c.style.width = `${v.width / (window.devicePixelRatio || 1)}px`; c.style.display = 'block'
      await page.render({ canvas: c, viewport: v }).promise
      void doc.loadingTask.destroy()
      if (this.snipFor !== src || !this.shown) return
      this.snipHtml = c
      this.drawing = false
      this.body.replaceChildren(c)
      this.place()
    }, 160)
  }
  private place() {
    if (!this.shown) return
    if (this.drawing) { this.box.remove(); this.dock.hidden = true; return }
    const r = this.anchor?.rect, page = r && this.view.pages[r.page - 1]
    const ix = index.value, s = this.view.scale
    this.body.className = `live-body f-${ix?.font ?? 'cm'}`
    // A block that runs over a page break can't be drawn in one place, so it's shown underneath until the real page arrives.
    if (!r || r.parts.length > 1 || !page?.canvas || !page.canvas.width) {
      this.box.remove()
      if (this.anchor && (!r || r.parts.length > 1)) { this.dock.hidden = false; this.body.removeAttribute('style'); this.dock.replaceChildren(this.body) }
      return
    }
    this.dock.hidden = true; this.dock.replaceChildren()
    if (this.body.parentElement !== this.box) this.box.append(this.body)
    const col = r.w > r.col.w * 1.15 ? { x: r.x, w: r.w } : r.col
    // A brand-new paragraph has no place yet, so it goes just under the text before it.
    const top = r.exact ? r.y : r.y + r.h + r.leading * 0.35, oldH = r.exact ? r.h : 0
    Object.assign(this.body.style, { fontSize: `${(ix?.fontSize ?? 10) * s * (ix?.font === 'times' ? 0.98 : 1)}px`, lineHeight: `${r.leading * s}px`, width: `${col.w * s}px` })
    Object.assign(this.box.style, { left: `${(col.x - 3) * s}px`, top: `${(top - 1.5) * s}px`, width: `${(col.w + 6) * s}px`, paddingLeft: `${3 * s}px` })
    if (this.box.parentElement !== page.div) page.div.append(this.box)
    // Slide a copy of the rest of the column up or down to make room.
    const newH = this.body.offsetHeight / s, limit = page.h - 62, from = top + oldH + 1.5
    const delta = newH + (r.exact ? 0 : r.leading * 0.6) - oldH
    const c = this.below, k = page.canvas.width / page.w
    if (Math.abs(delta) > 1 && limit - from > 4) {
      const h = Math.max(1, limit - from - Math.max(0, delta))
      c.width = Math.round((col.w + 6) * k); c.height = Math.round((limit - top + 1.5) * k)
      Object.assign(c.style, { width: `${(col.w + 6) * s}px`, height: `${(limit - top + 1.5) * s}px`, display: 'block' })
      const g = c.getContext('2d')!
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
      g.drawImage(page.canvas, Math.round((col.x - 3) * k), Math.round(from * k), c.width, Math.round(h * k), 0, Math.round((from + delta - top + 1.5) * k), c.width, Math.round(h * k))
      this.box.style.minHeight = ''
    } else { c.style.display = 'none'; this.box.style.minHeight = `${(oldH + 3) * s}px` }
    this.timed()
  }
  /** How long the last keystroke took to reach the page, for the tests. */
  private timed() { if (this.since) { this.box.dataset.lag = (performance.now() - this.since).toFixed(1); this.since = 0 } }
  destroy() { onEdit.delete(this.edit); for (const k of ['wheel', 'pointerdown', 'keydown', 'touchmove']) this.view.el.removeEventListener(k, this.look); cancelAnimationFrame(this.raf); clearTimeout(this.snip); clearTimeout(this.aimed); this.hide() }
}
