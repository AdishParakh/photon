// Takes what the app read out of a PDF and turns it into a document. The PDF itself is never opened here.
// Nothing that arrives is trusted: numbers, text and pictures are checked, and file names are worked out again on this side.
import type { Imported } from './docx.ts'
import { fromPdf, refuse } from '../shared/pdf.ts'
import { LIMITS, type Box, type PdfLayout, type Run } from '../shared/pdflayout.ts'
import { HttpError } from './util.ts'

const bad = () => new HttpError(400, 'That PDF couldn’t be read.')
const num = (x: unknown, lo: number, hi: number) => { if (typeof x !== 'number' || !Number.isFinite(x) || x < lo || x > hi) throw bad(); return x }
const str = (x: unknown, max: number) => { if (typeof x !== 'string' || x.length > max) throw bad(); return x.replace(/[\u0000-\u001f\u007f-\u009f]/g, '\ufffd') }
const list = (x: unknown, max: number) => { if (!Array.isArray(x) || x.length > max) throw bad(); return x as Record<string, unknown>[] }

export function readLayout(x: Record<string, unknown>): PdfLayout {
  let left = LIMITS.runs
  const pages = list(x?.pages, LIMITS.pages).map((p) => {
    const w = num(p?.w, 20, 15000), h = num(p?.h, 20, 15000), far = 20000
    const runs = list(p.runs, LIMITS.pageRuns).map((r): Run => {
      const o: Run = { t: str(r?.t, 2000), x: num(r.x, -far, far), y: num(r.y, -far, far), w: num(r.w, -far, far), s: num(r.s, 0.5, 5000) }
      if (r.b === 1) o.b = 1; if (r.i === 1) o.i = 1; if (r.tt === 1) o.tt = 1; if (r.m) o.m = num(r.m, 1, 5) as 1
      return o
    })
    if ((left -= runs.length) < 0) throw bad()
    const boxes = list(p.boxes, LIMITS.boxes).map((b): Box => ({ x: num(b?.x, 0, far), y: num(b.y, 0, far), w: num(b.w, 0, far), h: num(b.h, 0, far), k: ['image', 'path', 'form', 'rule'].includes(b.k as string) ? b.k as Box['k'] : 'path', ...(b.n === undefined ? {} : { n: num(b.n, 0, 1e6) }) }))
    return { w, h, runs, boxes }
  })
  if (!pages.length) throw bad()
  const links = x.links === undefined ? [] : list(x.links, 3000).map((l) => ({ page: num(l?.page, 0, LIMITS.pages), x: num(l.x, -20000, 20000), y: num(l.y, -20000, 20000), w: num(l.w, 0, 20000), h: num(l.h, 0, 20000), to: str(l.to, 1000) })).filter((l) => /^(https?|mailto):/i.test(l.to))
  return { pages, links, ...(x.title === undefined ? {} : { title: str(x.title, 300) }) }
}

/** The request is a length, that much JSON, then the pictures one after another. */
export function readPdf(b: Buffer): Imported {
  const n = b.length > 4 ? b.readUInt32BE(0) : 0
  if (!n || n > 60e6 || n + 4 > b.length) throw bad()
  let head: Record<string, unknown>
  try { head = JSON.parse(b.subarray(4, 4 + n).toString()) } catch { throw bad() }
  const doc = readLayout(head?.layout as Record<string, unknown>), no = refuse(doc)
  if (no) throw new HttpError(400, no)
  const { crops, ...out } = fromPdf(doc), sizes = list(head.sizes, LIMITS.crops) as unknown[], files: Record<string, Buffer> = {}
  if (sizes.length !== crops.length) throw bad()
  let at = 4 + n
  crops.forEach((c, i) => {
    const data = b.subarray(at, at += num(sizes[i], 1, 60e6))
    if (data.length !== sizes[i] || data.length < 45 || data.readUInt32BE(0) !== 0x89504e47 || data.toString('latin1', 12, 16) !== 'IHDR' || data.readUInt32BE(16) > 4000 || data.readUInt32BE(20) > 4000) throw bad()
    files[c.file] = Buffer.from(data)
  })
  if (at !== b.length) throw bad()
  return { ...out, files }
}
