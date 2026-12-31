// Reads what a PDF puts on each page: runs of text with their fonts and places, and where the pictures and lines are.
// It works with pdf.js in the browser and in Node, and draws nothing. Everything here is measured in points from the top left.
export interface Run { t: string; x: number; y: number; w: number; s: number; b?: 1; i?: 1; tt?: 1; m?: 1 | 2 | 3 | 4 | 5 }
/** In a run, `m` marks a maths font: 1 ordinary, 2 script letters, 3 blackboard, 4 fraktur, 5 large signs and brackets. In a box, `k`: a picture, a drawing made of paths, a figure placed as one piece, or a straight line. `n` is how many dots a picture has per point. */
export interface Box { x: number; y: number; w: number; h: number; k: 'image' | 'path' | 'form' | 'rule'; n?: number }
export interface PdfPage { w: number; h: number; runs: Run[]; boxes: Box[] }
export interface PdfLayout { title?: string; pages: PdfPage[]; links?: { page: number; x: number; y: number; w: number; h: number; to: string }[] }
/** A part of a page to be saved as a picture. */
export interface Crop { file: string; page: number; x: number; y: number; w: number; h: number; dots: number }
/** Limits for one PDF. `pageRuns` and `boxes` are for each page. */
export const LIMITS = { bytes: 80e6, pages: 300, runs: 400_000, pageRuns: 12_000, boxes: 1500, crops: 400 }

const BOLD = /bold|black|heavy|semib|demi|medi(?!um)|cmbx|cmb\d|cmssbx|sfbx|ecbx|ecsx|[-,]bd|tb$|zb$/i, SLANT = /ital|obli|slant|cmti|cmsl|cmbxti|cmbxsl|sfti|ecti|ecsl|ecbi|cmssi|ti$|[-,]it\b/i
const MATHS = /cmmi|cmsy|cmex|cmbsy|cmmib|msam|msbm|eufm|eusm|eurm|rsfs|math|txmi|txsy|txex|txsym|pxmi|pxsy|pxex|pxsym|fplm|zplm|zpsy|zpex|rtxmi|ntx.*(mi|sy|ex)|stix(size|int|gen)|euler|bbm|dsrom|esint|^symbol|wasy|lasy|stmary|mnsymbol/i, TYPE = /mono|courier|cmtt|sftt|ectt|consol|menlo|typewriter|lmtt|inconsolata|\btt/i

type M = number[]
const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]
const box = (m: M, x0: number, y0: number, x1: number, y1: number) => {
  const xs = [x0, x1].flatMap((x) => [y0, y1].map((y) => m[0] * x + m[2] * y + m[4])), ys = [x0, x1].flatMap((x) => [y0, y1].map((y) => m[1] * x + m[3] * y + m[5]))
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
}
const round = <T extends object>(o: T): T => { for (const k in o) if (typeof o[k] === 'number') (o as any)[k] = Math.round((o[k] as number) * 100) / 100; return o }

/** `doc` is a pdf.js document and `OPS` its table of drawing commands. */
export async function layout(doc: any, OPS: Record<string, number>, step?: (page: number, of: number) => void): Promise<PdfLayout> {
  const pages: PdfPage[] = [], links: NonNullable<PdfLayout['links']> = []
  let total = 0
  for (let n = 1; n <= doc.numPages; n++) {
    step?.(n, doc.numPages)
    const page = await doc.getPage(n), v = page.getViewport({ scale: 1 }), ops = await page.getOperatorList(), text = await page.getTextContent({ includeMarkedContent: false })
    const fonts = new Map<string, { b: boolean; i: boolean; m: 0 | 1 | 2 | 3 | 4 | 5; tt: boolean }>()
    const font = (id: string) => {
      let f = fonts.get(id)
      if (!f) {
        let o: any; try { o = page.commonObjs.get(id) } catch { /* not loaded */ }
        const name = String(o?.name ?? '').replace(/^[A-Z]{6}\+/, '')
        fonts.set(id, f = { b: !!(o?.bold || o?.black) || BOLD.test(name), i: !!o?.italic || SLANT.test(name), m: !MATHS.test(name) ? 0 : /cmex|extension|[a-z]ex(\d|$|-|a)|esint/i.test(name) ? 5 : /msbm|bbm|dsrom/i.test(name) ? 3 : /eufm/i.test(name) ? 4 : /cmsy|cmbsy|rsfs|eusm|txsy|pxsy|mathsymbols|zpsy/i.test(name) ? 2 : 1, tt: TYPE.test(name) })
      }
      return f
    }
    const runs: Run[] = []
    for (const it of text.items) {
      if (typeof it.str !== 'string' || !it.str.trim()) continue
      if (runs.length >= LIMITS.pageRuns) throw new Error('too much')
      const t = mul(v.transform, it.transform), s = Math.hypot(t[2], t[3])
      if (Math.abs(t[1]) > Math.abs(t[0]) * 0.1 || t[0] < 0 || s < 1 || t[4] < -20 || t[4] > v.width + 20 || t[5] < -20 || t[5] > v.height + 20) continue // sideways, or off the page
      const f = font(it.fontName), r: Run = round({ t: it.str.slice(0, 2000).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '\ufffd'), x: t[4], y: t[5], w: it.width, s })
      if (f.b) r.b = 1; if (f.i) r.i = 1; if (f.m) r.m = f.m; if (f.tt) r.tt = 1
      runs.push(r)
      if (++total > LIMITS.runs) throw new Error('too much')
    }
    const boxes: Box[] = [], stack: M[] = []
    let m: M = [...v.transform], inside = 0
    const add = (b: { x: number; y: number; w: number; h: number }, k: Box['k'], dots?: number) => {
      const x = Math.max(0, b.x), y = Math.max(0, b.y), w = Math.min(v.width, b.x + b.w) - x, h = Math.min(v.height, b.y + b.h) - y
      if (!(w >= 0 && h >= 0) || (w < 0.05 && h < 0.05) || boxes.length >= LIMITS.boxes) return
      boxes.push(round({ x, y, w, h, k, ...(dots ? { n: dots } : {}) }))
    }
    for (let i = 0; i < ops.fnArray.length; i++) {
      const f = ops.fnArray[i], a = ops.argsArray[i]
      if (f === OPS.save) stack.push(m)
      else if (f === OPS.restore) m = stack.pop() ?? m
      else if (f === OPS.transform) m = mul(m, a)
      else if (f === OPS.paintFormXObjectBegin) {
        stack.push(m); if (a[0]) m = mul(m, a[0])
        // Only the outermost piece counts. A page wrapped whole in one form isn't a figure.
        if (!inside++ && a[1]) { const b = box(m, a[1][0], a[1][1], a[1][2], a[1][3]); if (b.w * b.h < v.width * v.height * 0.7) add(b, 'form') }
      }
      else if (f === OPS.paintFormXObjectEnd) { m = stack.pop() ?? m; inside = Math.max(0, inside - 1) }
      else if (f === OPS.paintImageXObject || f === OPS.paintInlineImageXObject || f === OPS.paintImageMaskXObject || f === OPS.paintImageXObjectRepeat || f === OPS.paintSolidColorImageMask) {
        const b = box(m, 0, 0, 1, 1), px = f === OPS.paintImageXObject ? a[1] : f === OPS.paintInlineImageXObject ? a[0]?.width : a[0]?.width
        add(b, 'image', px && b.w ? px / b.w : undefined)
      }
      else if (f === OPS.constructPath && a[2] && a[0] !== OPS.endPath && a[0] !== OPS.clip && a[0] !== OPS.eoClip) {
        const q = a[2] as ArrayLike<number>
        if (!Number.isFinite(q[0]) || !Number.isFinite(q[3])) continue
        const b = box(m, q[0], q[1], q[2], q[3])
        add(b, Math.min(b.w, b.h) <= 1.6 ? 'rule' : 'path')
      }
    }
    for (const a of await page.getAnnotations().catch(() => [])) if (a.subtype === 'Link' && typeof a.url === 'string' && /^(https?|mailto):/i.test(a.url) && links.length < 3000) { const b = box(v.transform, a.rect[0], a.rect[1], a.rect[2], a.rect[3]); links.push(round({ page: n - 1, ...b, to: a.url.slice(0, 1000) })) }
    pages.push({ w: Math.round(v.width), h: Math.round(v.height), runs, boxes })
    page.cleanup()
  }
  const info = await doc.getMetadata().catch(() => undefined), title = String(info?.info?.Title ?? '').trim().slice(0, 300)
  return { ...(title ? { title } : {}), pages, ...(links.length ? { links } : {}) }
}

/** What went wrong, in words, when pdf.js can't open a file. */
export function trouble(e: unknown): string {
  const n = (e as Error)?.name ?? '', t = (e as Error)?.message ?? ''
  if (n === 'PasswordException') return 'That PDF is locked with a password. Open it in Preview, export a copy without the password, and choose the copy.'
  if (t === 'too much') return 'That PDF is too big to bring in. Split it into smaller parts first.'
  if (n === 'InvalidPDFException' || n === 'FormatError') return 'That PDF is damaged, or isn’t a PDF. Try opening it in Preview and exporting it again.'
  return 'That PDF couldn’t be read. Try opening it in Preview and exporting it again.'
}
