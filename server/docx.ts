import { execFile } from 'node:child_process'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { texText } from '../shared/totex.ts'
import { all, kid, kids, omml, textOf, xml, type Node } from './omml.ts'
import { HttpError } from './util.ts'

export interface Imported { title: string; body: string; extra: string; files: Record<string, Buffer>; notes: string[]; count: { words: number; equations: number; figures: number; tables: number; footnotes: number } }

/** Read a .zip, with a cap on how much it may unpack to. */
export function unzip(b: Buffer, cap = 250e6): Map<string, () => Buffer> {
  let e = b.length - 22
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--
  if (e < 0) throw new HttpError(400, 'That isn’t a Word file. In Google Docs, use File, Download, Microsoft Word (.docx).')
  const out = new Map<string, () => Buffer>()
  let left = cap
  for (let i = 0, p = b.readUInt32LE(e + 16), n = b.readUInt16LE(e + 10); i < n && b.readUInt32LE(p) === 0x02014b50; i++) {
    const how = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42)
    out.set(b.toString('utf8', p + 46, p + 46 + nl), () => {
      const s = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), raw = b.subarray(s, s + size)
      const d = how === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, left) })
      if ((left -= d.length) < 0) throw new HttpError(413, 'That file is too big to bring in.')
      return d
    })
    p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32)
  }
  return out
}

/** Get a Google Doc as a Word file. This works when its link sharing is on. */
export async function googleDoc(link: string): Promise<Buffer> {
  const id = /^(?:https?:\/\/)?docs\.google\.com\/(?:a\/[\w.-]+\/)?document\/(?:u\/\d+\/)?d\/(?!e\/)([\w-]{20,})/.exec(link.trim().replace(/^<(.*)>$/, '$1'))?.[1]
  if (!id) throw new HttpError(400, 'That isn’t a Google Docs link. It should start with https://docs.google.com/document/d/')
  const shut = 'Google won’t let Photon open that document. In Google Docs press Share and choose “Anyone with the link”, or use File, Download, Microsoft Word (.docx) and pick the file here.'
  let r: Response
  try { r = await fetch(`https://docs.google.com/document/d/${id}/export?format=docx`, { signal: AbortSignal.timeout(60_000) }) } catch { throw new HttpError(502, 'Couldn’t reach Google Docs. Check your internet connection.') }
  if (!r.ok || !/officedocument|octet-stream/.test(r.headers.get('content-type') ?? '')) { await r.body?.cancel(); throw new HttpError(403, shut) }
  const parts: Uint8Array[] = []; let n = 0
  for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { if ((n += c.length) > 100e6) throw new HttpError(413, 'That document is too big to bring in.'); parts.push(c) }
  return Buffer.concat(parts)
}

/** Lifts the footnotes out of a piece of LaTeX, leaving `mark` where each one was. */
function takeNotes(s: string, mark = ''): { text: string; notes: string[] } {
  const notes: string[] = []
  let text = ''
  for (let i = 0; i < s.length;) {
    if (!s.startsWith('\\footnote{', i)) { text += s[i++]; continue }
    let j = i + 10
    for (let d = 1; j < s.length && d; j++) { if (s[j] === '\\') j++; else if (s[j] === '{') d++; else if (s[j] === '}') d-- }
    notes.push(s.slice(i + 10, j - 1)); text += mark; i = j
  }
  return { text, notes }
}

const ROMAN = 'I II III IV V VI VII VIII IX X XI XII XIII XIV XV XVI XVII XVIII XIX XX'.split(' ')
const FIG = String.raw`Figure|Fig\.?|Graph|Image|Diagram|Chart|Picture`
/** What a picture really is, whatever its name says. Word keeps some JPEGs as .jfif or .tmp, and LaTeX goes by the ending. */
const sniff = (b: Buffer) => { const h = b.toString('latin1', 0, 12); return h.startsWith('\x89PNG') ? 'png' : h.startsWith('\xff\xd8\xff') ? 'jpg' : h.startsWith('%PDF') ? 'pdf' : h.startsWith('GIF8') ? 'gif' : h.startsWith('BM') ? 'bmp' : /^(II\*\0|MM\0\*)/.test(h) ? 'tiff' : /^RIFF[\s\S]{4}WEBP/.test(h) ? 'webp' : undefined }
/** The Symbol font puts Greek and maths signs where letters usually are. Word still uses it for Insert, Symbol. */
const SYMBOLS: Record<number, string> = Object.fromEntries([['A', 'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ'], ['a', 'αβχδεφγηιϕκλμνοπθρστυϖωξψζ'], ['\xa2', '′≤⁄∞'], ['\xab', '↔←↑→↓°±″≥×∝∂•÷≠≡≈…'], ['\xc4', '⊗⊕∅∩∪⊃⊇'], ['\xcc', '⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓'], ['\xe5', '∑'], ['\xf2', '∫'], ['-', '−'], ['@', '≅'], ['"', '∀'], ['$', '∃'], ['^', '⊥'], ['~', '∼']].flatMap(([from, to]) => [...to].map((c, i) => [from.charCodeAt(0) + i, c])))
const DINGS: Record<number, string> = { 0xfc: '✓', 0xfe: '✓', 0xa7: '•', 0xd8: '•', 0x9f: '•', 0x6c: '•', 0x6e: '•', 0xe0: '→', 0xdf: '←', 0xe1: '↑', 0xe2: '↓', 0xa8: '☐', 0x6f: '☐' }
const special = (c: number, font = '') => { const n = c >= 0xf000 && c <= 0xf0ff ? c - 0xf000 : c; return (/wingding/i.test(font) ? DINGS : SYMBOLS)[n] ?? String.fromCodePoint(n >= 32 && n < 127 && !/wingding|webding/i.test(font) ? n : c || 63) }

export async function fromDocx(b: Buffer): Promise<Imported> {
  const z = unzip(b), read = (p: string) => (z.has(p) ? xml(z.get(p)!().toString('utf8')) : undefined)
  const main = kid(kid(read('word/document.xml'), 'w:document'), 'w:body')
  if (!main) throw new HttpError(400, 'That isn’t a Word file. In Google Docs, use File, Download, Microsoft Word (.docx).')
  const rels = (p: string) => new Map(kids(kid(read(p), 'Relationships'), 'Relationship').map((r) => [r.a.Id, r.a.Target]))
  const docRels = rels('word/_rels/document.xml.rels'), noteRels = rels('word/_rels/footnotes.xml.rels')
  const styles = new Map(kids(kid(read('word/styles.xml'), 'w:styles'), 'w:style').map((s) => [s.a['w:styleId'], s]))
  const notesXml = new Map([['w:footnotes', 'w:footnote'], ['w:endnotes', 'w:endnote']].flatMap(([a, x]) => kids(kid(read(`word/${a.slice(2)}.xml`), a), x).map((n) => [`${x}${n.a['w:id']}`, n] as const)))
  const nums = kid(read('word/numbering.xml'), 'w:numbering'), abs = new Map(kids(nums, 'w:abstractNum').map((n) => [n.a['w:abstractNumId'], n]))
  const lists = new Map(kids(nums, 'w:num').map((n) => [n.a['w:numId'], abs.get(kid(n, 'w:abstractNumId')?.a['w:val'] ?? '')]))

  const files: Record<string, Buffer> = {}, count = { words: 0, equations: 0, figures: 0, tables: 0, footnotes: 0 }
  const lost = new Map<string, number>(), notes: string[] = [], pkgs = new Set<string>(), named = new Map<string, string>()
  const miss = (k: string) => lost.set(k, (lost.get(k) ?? 0) + 1)
  const strange = new Set<string>()

  const plainText = (s: string) => texText(s, strange)
  /** An equation, with anything LaTeX can't print inside one written another way. */
  const maths = (x: Node) => omml(x).replace(/[^\u0000-\u007f]+/g, plainText)
  /** Words in a text box belong to the document too. They’re kept twice, the second time for old versions of Word. */
  const boxes = (x: Node): Node[] => (x.n === 'w:txbxContent' ? [x] : x.n === 'mc:AlternateContent' ? boxes(kid(x, 'mc:Choice') ?? kid(x, 'mc:Fallback') ?? { ...x, n: '', c: [] }) : x.c.flatMap(boxes))
  const own = (x: Node, n: string): Node[] => x.c.flatMap((c) => (c.n === 'w:txbxContent' ? [] : c.n === n ? [c] : own(c, n)))
  /** Mark "Figure 3" and the like, to be linked once every caption has been seen. */
  const marks = (s: string) => s.replace(new RegExp(String.raw`\b(${FIG}|Table|Equation|Eq\.?|Eqn\.?)([ ~]+)(\(?)(\d{1,3})(\)?)(?![\d.]*\d)`, 'gi'), '\u0001$1|$3$4$5|$4\u0002')
  /** People who used a LaTeX add-on have $$...$$ in the text. */
  const escape = (s: string) => s.split(/(\$\$[\s\S]+?\$\$|\\\([\s\S]+?\\\)|\$[^$\n]*\\[a-zA-Z]+[^$\n]*\$)/).map((x, i) => {
    if (i % 2 === 0) return marks(plainText(x))
    count.equations++
    return `$${x.replace(/^(\$\$?|\\\()|(\$\$?|\\\))$/g, '').replace(/[“”]/g, '"').replace(/’/g, "'").trim()}$`
  }).join('')

  type Fmt = { b?: boolean; i?: boolean; u?: boolean; s?: boolean; v?: string; m?: boolean; h?: string }
  interface Piece { t: string; f: Fmt; raw?: 'math' | 'image' | 'note' | 'break'; w?: number }
  const on = (x: Node | undefined) => !!x && !/^(0|false|none|off)$/.test(x.a['w:val'] ?? '1')

  const picture = async (d: Node, link?: string): Promise<Piece | undefined> => {
    const code = /[?&;]latex=([^#]+)|codecogs\.com\/[^?]*\?(?!latex=)([^#]+)/.exec(link ?? ''), alt = all(d, 'wp:docPr')[0]?.a.descr ?? ''
    if (code || /^\s*\$\$?[\s\S]+\$\s*$/.test(alt)) { // an equation drawn as a picture by an add-on, with its LaTeX kept in the link
      try { count.equations++; return { t: code ? decodeURIComponent((code[1] ?? code[2]).replace(/\+/g, ' ')).replace(/^\s*\\(inline|displaystyle|large|dpi\{\d+\})\s*/g, '').trim() : alt.replace(/^\s*\$+|\$+\s*$/g, ''), f: {}, raw: 'math' } } catch { /* keep the picture */ }
    }
    const id = own(d, 'a:blip')[0]?.a['r:embed'] ?? own(d, 'v:imagedata')[0]?.a['r:id'], to = id && docRels.get(id)
    for (const more of own(d, 'a:blip').slice(1)) if (more.a['r:embed'] && more.a['r:embed'] !== id) miss('drawing') // only the first of a group comes over
    if (!to) { if (boxes(d).length) return; if (all(d, 'c:chart').length) { miss('chart'); return { t: '\\textbf{[A chart was here. Save it as a picture and add it with Figure.]}', f: {} , raw: 'break' } } miss('drawing'); return }
    const src = to.startsWith('/') ? to.slice(1) : path.posix.normalize(`word/${to}`)
    let name = named.get(src)
    if (!name) {
      const data = z.get(src)?.()
      if (!data) { miss('drawing'); return }
      let ext = sniff(data) ?? path.extname(src).slice(1).toLowerCase(), d2: Buffer | undefined = data
      if (ext === 'jpeg') ext = 'jpg'
      if (!/^(png|jpg|pdf)$/.test(ext)) { d2 = await toPng(data, ext); ext = 'png' }
      if (!d2) { miss('picture type'); return }
      name = `figures/figure-${named.size + 1}.${ext}`
      named.set(src, name); files[name] = d2
    }
    if (all(d, 'a:srcRect').some((r) => Object.values(r.a).some((v) => +v > 1000))) miss('crop')
    const cx = +(all(d, 'wp:extent')[0]?.a.cx ?? 0) / 914400 / 6.27
    return { t: name, f: {}, raw: 'image', w: cx ? Math.min(1, Math.max(0.05, Math.round(cx * 100) / 100)) : 0.7 }
  }

  const pieces = async (p: Node, f: Fmt = {}, link?: string, r = docRels): Promise<Piece[]> => {
    const out: Piece[] = []
    const fields: { code: string; to?: string }[] = [], before = f
    for (const x of p.c) {
      if (fields.length) { const to = fields.findLast((y) => y.to)?.to; f = to ? { ...before, h: to } : before }
      if (x.n === 'w:r') {
        const pr = kid(x, 'w:rPr'), g: Fmt = { ...f }, st = styles.get(kid(pr, 'w:rStyle')?.a['w:val'] ?? ''), sp = kid(st, 'w:rPr')
        const has = (n: string) => (kid(pr, n) ? on(kid(pr, n)) : on(kid(sp, n)))
        if (has('w:b')) g.b = true
        if (has('w:i')) g.i = true
        if (!link && kid(pr, 'w:u') && on(kid(pr, 'w:u'))) g.u = true
        if (has('w:strike')) g.s = true
        const v = kid(pr, 'w:vertAlign')?.a['w:val']; if (v === 'superscript' || v === 'subscript') g.v = v
        if (/courier|consolas|mono|menlo/i.test((kid(pr, 'w:rFonts') ?? kid(sp, 'w:rFonts'))?.a['w:ascii'] ?? '')) g.m = true
        for (const y of x.c.flatMap((y) => (y.n === 'mc:AlternateContent' ? (kid(y, 'mc:Choice') ?? kid(y, 'mc:Fallback'))?.c ?? [] : [y]))) {
          if (y.n === 'w:fldChar') { // a link can also be written as a field, in pieces
            const k = y.a['w:fldCharType'], last = fields.at(-1)
            if (k === 'begin') fields.push({ code: '' }); else if (k === 'end') { fields.pop(); f = before } else if (last) last.to = /^\s*HYPERLINK\s+"([^"]+)"/i.exec(last.code)?.[1]
          }
          else if (y.n === 'w:instrText') { if (fields.length) fields.at(-1)!.code += textOf(y) }
          else if (y.n === 'w:t') { const t = textOf(y), font = kid(pr, 'w:rFonts')?.a['w:ascii']; out.push({ t: /[\uf020-\uf0ff]/.test(t) ? t.replace(/[\uf020-\uf0ff]/g, (c) => special(c.charCodeAt(0), font)) : t, f: g }) }
          else if (y.n === 'w:tab') out.push({ t: '\t', f: {} })
          else if (y.n === 'w:br' || y.n === 'w:cr') { if (y.a['w:type'] !== 'page') out.push({ t: '\n', f: {}, raw: 'break' }) }
          else if (y.n === 'w:noBreakHyphen') out.push({ t: '-', f: g })
          else if (y.n === 'w:sym') out.push({ t: special(parseInt(y.a['w:char'] ?? '3f', 16) || 63, y.a['w:font']), f: g })
          else if (y.n === 'w:drawing' || y.n === 'w:pict' || y.n === 'w:object') { const i = await picture(y, link ?? (r.get(all(y, 'a:hlinkClick')[0]?.a['r:id'] ?? '') || undefined)); if (i) out.push(i) }
          else if (y.n === 'w:footnoteReference' || y.n === 'w:endnoteReference') {
            const n = notesXml.get(`${y.n.replace('Reference', '')}${y.a['w:id']}`)
            if (n) { count.footnotes++; out.push({ t: (await Promise.all(kids(n, 'w:p').map(async (q) => inline(trimmed(await pieces(q, {}, undefined, noteRels)))))).filter(Boolean).join(' '), f: {}, raw: 'note' }) }
          }
        }
      } else if (x.n === 'm:oMath') {
        // Word numbers an equation by ending it with #(1).
        const t = maths(x), no = /^\\begin\{aligned\}((?:(?!\\\\)[\s\S])*?)\\#\(?(\d+(?:\.\d+)?)\)?\\end\{aligned\}$/.exec(t)
        if (t) { count.equations++; out.push({ t: no ? no[1].trim() : t.replace(/\\#(?=\(?\d+[.)\d]*(?: \\\\|\\end))/g, '\\qquad '), f: {}, raw: 'math' }) }
        if (no) out.push({ t: `(${no[2]})`, f: {} })
      }
      else if (x.n === 'm:oMathPara') out.push(...await pieces(x, f, link, r))
      else if (x.n === 'w:hyperlink') { const to = r.get(x.a['r:id'] ?? ''); out.push(...await pieces(x, { ...f, h: to }, to, r)) }
      else if (x.n === 'w:commentRangeStart') miss('comment')
      else if (/^(w:ins|w:smartTag|w:sdt|w:sdtContent|w:fldSimple|w:moveTo|w:customXml|w:dir|w:bdo)$/.test(x.n)) out.push(...await pieces(x, f, link, r))
      else if (x.n === 'w:del') miss('suggestion')
    }
    return out
  }
  const trimmed = (l: Piece[]) => { const o = l.map((x) => ({ ...x })); while (o.length && !o[0].raw && !o[0].t.trimStart()) o.shift(); if (o.length && !o[0].raw) o[0].t = o[0].t.trimStart(); while (o.length && (!o.at(-1)!.raw || o.at(-1)!.t === '\n') && !o.at(-1)!.t.trimEnd()) o.pop(); if (o.length && !o.at(-1)!.raw) o.at(-1)!.t = o.at(-1)!.t.trimEnd(); return o }
  const same = (a: Fmt, b: Fmt) => a.b === b.b && a.i === b.i && a.u === b.u && a.s === b.s && a.v === b.v && a.m === b.m && a.h === b.h
  const inline = (l: Piece[], bare: Fmt = {}): string => {
    const merged: Piece[] = []
    for (const x of l) { const p = merged.at(-1); if (p && !p.raw && !x.raw && (same(p.f, x.f) || !x.t.trim())) p.t += x.t; else merged.push({ ...x }) }
    return merged.map((x) => {
      if (x.raw === 'math') return `$${x.t}$`
      if (x.raw === 'image') return `\\includegraphics[width=${x.w}\\textwidth]{${x.t}}`
      if (x.raw === 'note') return `\\footnote{${x.t}}`
      if (x.raw === 'break') return x.t === '\n' ? '\\\\\n' : x.t
      const [, a, t, z2] = /^(\s*)([\s\S]*?)(\s*)$/.exec(x.t.replace(/\t/g, ' '))!
      if (!t) return x.t.replace(/\t/g, ' ')
      const f = x.f, web = f.h && /^https?:|^mailto:/.test(f.h) ? f.h.replace(/[\\{}]/g, '').replace(/([%#&])/g, '\\$1') : ''
      let s = web && t.replace(/\/$/, '') === f.h!.replace(/\/$/, '') ? `\\url{${web}}` : escape(t)
      if (web && !s.startsWith('\\url')) s = `\\href{${web}}{${s}}`
      if (f.m) s = `\\texttt{${s}}`
      if (f.v) s = `\\text${f.v}{${s}}`
      if (f.s) { pkgs.add('\\usepackage[normalem]{ulem}'); s = `\\sout{${s}}` }
      if (f.u) s = `\\underline{${s}}`
      if (f.i && !bare.i) s = `\\textit{${s}}`
      if (f.b && !bare.b) s = `\\textbf{${s}}`
      return a + s + z2
    }).join('').replace(/ {2,}/g, ' ').replace(/^(\s*\\\\\n)+|(\\\\\n\s*)+$/g, '').replace(/\\\\\n(?=\s*[[*])/g, '\\\\\n{}') // LaTeX takes a [ or * after a line break as part of the command
  }

  // ----- blocks -----
  const flat = (x: Node): Node[] => x.c.flatMap((c) => (c.n === 'w:sdt' ? (/Table of Contents/i.test(all(c, 'w:docPartGallery')[0]?.a['w:val'] ?? '') ? [] : flat(kid(c, 'w:sdtContent') ?? c)) : /^w:(ins|customXml|moveTo)$/.test(c.n) ? flat(c) : [c]))
  interface Block { long?: { notes: number; after: string }; kind: 'p' | 'h' | 'title' | 'li' | 'table' | 'fig' | 'eq'; tex: string; plain: string; level?: number; list?: { id: string; lv: number; num: boolean; mark?: string }; centre?: boolean; items?: Piece[]; no?: string; cap?: string; label?: string; indent?: boolean; italic?: boolean; st?: string }
  const blocks: Block[] = []
  const ownName = (id?: string) => (kid(styles.get(id ?? ''), 'w:name')?.a['w:val'] ?? id ?? '').toLowerCase()
  /** The name of a style, or of the one it was made from when that says more: somebody’s own “Essay heading” is still a heading. */
  const styleName = (id?: string) => {
    for (let s = id, i = 0; s && i < 9; s = kid(styles.get(s), 'w:basedOn')?.a['w:val'], i++) { const n = ownName(s); if (/^(heading ?[1-6]|((table|image) )?caption|(intense )?quote|block text|toc .*|table of figures)$/.test(n)) return n }
    return ownName(id)
  }
  /** The paragraphs and tables in something, with what’s in a text box after the paragraph that holds it. */
  const parts = (x: Node): Node[] => flat(x).filter((y) => y.n === 'w:p' || y.n === 'w:tbl').flatMap((y) => (y.n === 'w:p' ? [y, ...boxes(y).flatMap(parts)] : [y]))
  const nodes = parts(main)
  const isHead = (s: string) => /^heading ?([1-6])$/.exec(s)?.[1]
  const styled = nodes.some((x) => x.n === 'w:p' && isHead(styleName(kid(kid(x, 'w:pPr'), 'w:pStyle')?.a['w:val'])) && textOf(x).trim())
  for (const x of nodes) {
    if (x.n === 'w:tbl') { const t = await table(x); if (t) blocks.push(t); continue }
    const pr = kid(x, 'w:pPr'), st = styleName(kid(pr, 'w:pStyle')?.a['w:val']), l = trimmed(await pieces(x)), plain = l.filter((y) => !y.raw).map((y) => y.t).join('').trim()
    if (!l.length) continue
    const links = kids(x, 'w:hyperlink')
    if (/^toc |table of figures/.test(st) || (links.length && links.every((h) => /^_(heading|Toc)/i.test(h.a['w:anchor'] ?? '')) && /\d+$/.test(plain) && x.c.every((c) => c.n !== 'w:r' || !textOf(c).trim()))) continue // the old contents page
    if (/^(table of )?contents$/i.test(plain)) continue
    const imgs = l.filter((y) => y.raw === 'image'), maths = l.filter((y) => y.raw === 'math'), centre = /center/.test(kid(pr, 'w:jc')?.a['w:val'] ?? '')
    const text = l.filter((y) => !y.raw), bold = text.length > 0 && text.every((y) => y.f.b || !y.t.trim()), italic = text.length > 0 && text.every((y) => y.f.i || !y.t.trim())
    const heading = isHead(st)
    if (st === 'title' && !imgs.length) { blocks.push({ kind: 'title', tex: inline(l, { b: true, i: true }), plain }); continue }
    if (heading && plain && !imgs.length) { blocks.push({ kind: 'h', level: +heading, tex: inline(l, { b: true, i: true }), plain }); continue }
    const np = kid(pr, 'w:numPr') ?? kid(kid(styles.get(kid(pr, 'w:pStyle')?.a['w:val'] ?? ''), 'w:pPr'), 'w:numPr'), id = kid(np, 'w:numId')?.a['w:val']
    if (!styled && bold && !imgs.length && !maths.length && plain.length <= 90 && !/[.,;:]$/.test(plain) && !centre && (!id || id === '0')) { blocks.push({ kind: 'h', level: /^\d+\.\d+/.test(plain) ? 2 : 1, tex: inline(l, { b: true, i: true }), plain }); continue }
    if (id && id !== '0' && lists.has(id) && !(maths.length && !plain)) {
      const lv = +(kid(np, 'w:ilvl')?.a['w:val'] ?? 0), how = kids(lists.get(id), 'w:lvl').find((v) => +v.a['w:ilvl'] === lv), fmt = kid(how, 'w:numFmt')?.a['w:val'], mark = kid(how, 'w:lvlText')?.a['w:val']
      blocks.push({ kind: 'li', tex: inline(l), plain, list: { id, lv, num: !!fmt && fmt !== 'bullet' && fmt !== 'none', mark: /^[[(]?%\d[\])]?\.?$/.test(mark ?? '') ? mark : '%1.' } }); continue
    }
    if (imgs.length && !plain) {
      for (const y of imgs) blocks.push({ kind: 'fig', tex: `\\includegraphics[width=${y.w}\\textwidth]{${y.t}}`, plain: '' })
      for (const m of maths) blocks.push({ kind: 'eq', tex: m.t, plain: '' })
      continue
    }
    const no = /^[\s.,]*(?:\(?(?:Eq(?:uation|n)?\.?\s*)?\(?(\d+(?:\.\d+)?)\)+)?[\s.,]*$/i.exec(plain), typed = /^\$\$([\s\S]+)\$\$$/.exec(plain)
    if (typed && !typed[1].includes('$$') && l.every((y) => !y.raw)) { count.equations++; blocks.push({ kind: 'eq', tex: typed[1].replace(/’/g, "'").trim(), plain: '' }); continue }
    if (maths.length && no) { // an equation on its own line, maybe with a number typed beside it
      const lines: string[] = ['']
      for (const y of l) if (y.raw === 'math') lines[lines.length - 1] += (lines.at(-1) ? ' \\quad ' : '') + y.t; else if (y.raw === 'break') lines.push('')
      const full = lines.filter(Boolean)
      full.forEach((t, i) => blocks.push({ kind: 'eq', tex: t, plain: '', no: i === full.length - 1 ? no[1] : undefined }))
      continue
    }
    // A picture among words: the picture becomes a figure right after the paragraph.
    const words = l.filter((y) => y.raw !== 'image' || (y.w ?? 0) < 0.12)
    blocks.push({ kind: 'p', tex: inline(words), plain, centre, italic, st, indent: +(kid(pr, 'w:ind')?.a['w:left'] ?? kid(pr, 'w:ind')?.a['w:start'] ?? 0) >= 700 })
    for (const y of imgs) if ((y.w ?? 0) >= 0.12) blocks.push({ kind: 'fig', tex: `\\includegraphics[width=${y.w}\\textwidth]{${y.t}}`, plain: '' })
  }

  async function table(t: Node): Promise<Block | undefined> {
    const rows = kids(t, 'w:tr'), n = Math.max(...rows.map((r) => kids(r, 'w:tc').reduce((a, c) => a + +(kid(kid(c, 'w:tcPr'), 'w:gridSpan')?.a['w:val'] ?? 1), 0)), 0)
    if (!n) return
    const longest = Array<number>(n).fill(0), out: string[] = [], sizes: number[][] = []
    let merged = false
    for (const r of rows) {
      const cells: string[] = [], size: number[] = []; let at = 0
      for (const c of kids(r, 'w:tc')) {
        const pr = kid(c, 'w:tcPr'), span = +(kid(pr, 'w:gridSpan')?.a['w:val'] ?? 1), vm = kid(pr, 'w:vMerge')
        const inside = parts(c), ps = await Promise.all(inside.filter((y) => y.n === 'w:p').map(async (p) => inline(trimmed(await pieces(p))))), s = vm && vm.a['w:val'] !== 'restart' ? '' : ps.filter(Boolean).join(' ').replace(/\\\\\n/g, ' ')
        if (inside.some((y) => y.n === 'w:tbl')) miss('nested table')
        if (vm) merged = true
        if (span === 1) longest[at] = Math.max(longest[at], size[at] = textOf(c).trim().length)
        cells.push(span > 1 ? `\\multicolumn{${span}}{c}{${s}}` : s); at += span
      }
      while (at++ < n) cells.push('')
      if (/^[[*]/.test(cells[0])) cells[0] = `{}${cells[0]}`
      sizes.push(size)
      out.push(`    ${cells.join(' & ')} \\\\`)
    }
    if (rows.length === 1 && n === 1) return { kind: 'p', tex: `\\fbox{\\parbox{0.95\\textwidth}{${out[0].trim().replace(/\\\\$/, '').trim()}}}`, plain: '' }
    count.tables++
    if (merged) miss('merged cells')
    const wide = longest.reduce((a, b2) => a + Math.max(4, b2), 0) > 78, sum = longest.reduce((a, b2) => a + Math.min(60, Math.max(8, b2)), 0)
    const cols = wide ? longest.map((c) => `>{\\raggedright\\arraybackslash}p{${(((Math.min(60, Math.max(8, c)) / sum) * (0.96 - n * 0.025))).toFixed(2)}\\textwidth}`).join('') : 'l' + 'c'.repeat(n - 1)
    // A table that floats can't be split, so the bottom of a long one would run off the page.
    const tall = sizes.reduce((a, r) => a + Math.max(1, ...r.map((c, i) => (wide ? Math.ceil(c / (88 * Math.min(60, Math.max(8, longest[i])) / sum)) : 1))), 0)
    if (tall > 36) {
      pkgs.add('\\usepackage{longtable}')
      // The top row is repeated on every page, and a note inside it would vanish. Its words go after the table instead.
      const head = takeNotes(out[0], '\\footnotemark{}'), after = head.notes.length + out.slice(1).join('').split('\\footnote{').length - 1
      return { kind: 'table', long: { notes: after, after: head.notes.map((t2, i) => `\\footnotetext[\\numexpr\\value{footnote}-${after - 1 - i}\\relax]{${t2}}\n`).join('') }, plain: '', tex: `${cols}|    \\toprule\n${head.text}\n    \\midrule\n    \\endhead\n${out.slice(1).join('\n')}\n    \\bottomrule` }
    }
    return { kind: 'table', plain: '', tex: `${wide ? '  \\small\n' : ''}  \\begin{tabular}{${cols}}\n    \\toprule\n${out[0]}\n    \\midrule\n${out.slice(1).join('\n')}${out.length > 1 ? '\n' : ''}    \\bottomrule\n  \\end{tabular}` }
  }

  // Captions sit just above or below what they describe.
  const refs = new Map<string, string>()
  const capOf = (b2: Block | undefined, re: string) => {
    if (b2?.kind !== 'p' || b2.plain.length > 500) return
    if (/caption$/.test(b2.st ?? '') && !new RegExp(String.raw`^(?:${FIG}|Table)\s*\d`, 'i').test(b2.plain)) return { no: undefined } // no number typed, but Word says it’s a caption
    const m = new RegExp(String.raw`^(?:${re})\s*(\d+)?\s*([.:–—-]?)\s*`, 'i').exec(b2.plain)
    return m && (m[2] || ((b2.centre || b2.italic) && b2.plain.length < 200)) ? { no: m[1] } : undefined
  }
  blocks.forEach((x, i) => {
    if (x.kind !== 'fig' && x.kind !== 'table') return
    const re = x.kind === 'fig' ? FIG : 'Table', order = x.kind === 'fig' ? [i + 1, i - 1] : [i - 1, i + 1]
    for (const j of order) {
      const c = blocks[j] && !blocks[j].cap ? capOf(blocks[j], re) : undefined
      if (!c) continue
      const strip = new RegExp(String.raw`^((?:\\text(?:bf|it)\{|\\underline\{)*)(?:\u0001[^\u0002]*\u0002|(?:${re})\s*\d*)\s*[.:–—-]*\s*(\}*)\s*[.:–—-]*\s*`, 'i')
      let t = blocks[j].tex.replace(strip, (_m, a: string, z2: string) => a.replace(/\\\w+\{/g, (o) => o).split(/(?<=\{)/).slice(0, Math.max(0, (a.match(/\{/g) ?? []).length - z2.length)).join(''))
      const whole = /^\\text(?:it|bf)\{([\s\S]*)\}$/.exec(t); if (whole && !/\}[^{}]*\{/.test(whole[1])) t = whole[1]
      x.cap = t.trim() || '\\ldots'
      if (c.no) { x.label = `${x.kind === 'fig' ? 'fig' : 'tab'}:${c.no}`; if (refs.has(x.label)) x.label = undefined; else refs.set(x.label, x.label) }
      blocks[j].kind = 'p'; blocks[j].tex = ''; blocks[j].cap = 'used'
      break
    }
  })
  for (const x of blocks) if (x.kind === 'eq' && x.no) { const l = `eq:${x.no}`; if (!refs.has(l)) { refs.set(l, l); x.label = l } }

  const heads = blocks.filter((x) => x.kind === 'h')
  // “2 Method” loses its number, because LaTeX adds one. “2023 results”, “1.5 degrees” and “V. Woolf” are only words.
  const nos = heads.map(({ plain: t }) => { const m = /^\s*(?:((?:\d{1,2}\.)*)(\d{1,2})([.)]?)|([IVX]+)\.)\s+(\S)/.exec(t); return m && (m[4] ? { up: 'R', n: ROMAN.indexOf(m[4]) + 1, sure: m[4].length > 1, low: true } : { up: m[1], n: +m[2], sure: !!m[3], low: /\p{Ll}/u.test(m[5]) }) })
  const every = new Set(nos.map((m) => m && m.up + m.n)), took = new Set<string>()
  nos.forEach((m, i) => {
    if (!m || !(m.sure || took.has(m.up + (m.n - 1)) || (m.n === 1 ? !m.low || (every.has(`${m.up}2`) && !nos.some((o) => o && !o.low && o.up === m.up && o.n === 1)) : !m.low && every.has(m.up + (m.n + 1))))) return
    took.add(m.up + m.n); for (const k of ['tex', 'plain'] as const) heads[i][k] = heads[i][k].replace(/^\s*(?:[\d.]+\)?|[IVX]+\.)[\s~]+(?=\S)/, '')
  })
  const top = Math.min(...heads.map((h) => h.level!), 6)
  const title = blocks.find((x) => x.kind === 'title'), first = blocks.findIndex((x) => x.kind === 'h')
  const LV = ['section', 'subsection', 'subsubsection', 'paragraph', 'paragraph', 'paragraph']
  let out = '', refsOpen = false, begin = '' // the list of sources starts with its first source, as LaTeX stops at an empty one
  const refsItem = (s: string) => { out += `${begin}\\item${s}\n`; begin = '' }, closeRefs = () => { if (refsOpen) out += `${begin ? '' : '\\end{list}\n'}%TC:endignore\n\n`; refsOpen = false }
  const stack: { num: boolean; id: string }[] = [], counts = new Map<string, number>()
  const short = (s: string) => (/[[\]]/.test(s) ? `{${s.trim()}}` : s.trim())
  /** A footnote can't sit in a caption by itself. The number goes up before, and the words come after. */
  const noted = (x: Block, draw: (cap: string) => string) => {
    const { text, notes: n } = takeNotes(x.cap ?? ''), at = x.long?.notes ? `\\numexpr\\value{footnote}-${x.long.notes}\\relax` : '\\value{footnote}', after = x.long?.after ?? ''
    return n.length ? `\\stepcounter{footnote}\n${draw(`\\caption[${short(text)}]{${text}\\footnotemark[\\value{footnote}]}`)}\\footnotetext[${at}]{${n.join(' ')}}\n${after}\n` : `${draw(x.cap ? `\\caption{${x.cap}}` : '')}${after}\n`
  }
  const closeTo = (n: number) => { while (stack.length > n) { const s = stack.pop()!; out += `${'  '.repeat(stack.length)}\\end{${s.num ? 'enumerate' : 'itemize'}}\n`; if (!stack.length) out += '\n' } }
  blocks.forEach((x, i) => {
    if (x.kind !== 'li') closeTo(0)
    if (i === 0 && first > 1) out += '% ----- Your old front page. Move what you need into the lines at the top, then delete it. -----\n'
    if (i === first && first > 1) out += '% ----- End of the old front page -----\n\n'
    switch (x.kind) {
      case 'title': if (x !== title) out += `\\begin{center}\\Large ${x.tex}\\end{center}\n\n`; break
      case 'h': {
        closeRefs()
        if (/^(references?( list)?|bibliography|works? cited|sources|list of references)$/i.test(x.plain.trim().replace(/[:.]$/, ''))) { out += `%TC:ignore\n\\section*{${x.tex}}\n`; begin = `\\begin{list}{}{${blocks[i + 1]?.list?.num ? '\\setlength{\\leftmargin}{2.5em}\\setlength{\\labelwidth}{2em}' : '\\setlength{\\leftmargin}{1.5em}\\setlength{\\itemindent}{-1.5em}'}}\n`; refsOpen = true; lost.set('bibliography', 1); break }
        const bit = takeNotes(x.tex) // the contents page and the top of the page take the heading without its note
        out += `\\${LV[x.level! - top]}${bit.notes.length ? `[${short(bit.text)}]` : ''}{${x.tex}}\n`; break
      }
      case 'li': {
        const { lv, num, id, mark } = x.list!
        // The text refers to these by number, so each keeps the one it had.
        if (refsOpen) { const k = (counts.get(id) ?? 0) + 1; if (num) counts.set(id, k); refsItem(`${num ? `[{${mark!.replace(/%\d/, String(k))}}]` : ''} ${!num && /^\[/.test(x.tex) ? '{}' : ''}${x.tex}`); break }
        const depth = Math.min(4, lv + 1)
        if (stack.length > depth || (stack.length === depth && (stack[depth - 1].num !== num || (stack[depth - 1].id !== id && depth === 1)))) closeTo(stack.length > depth ? depth : depth - 1)
        while (stack.length < depth) {
          out += `${'  '.repeat(stack.length)}\\begin{${num ? 'enumerate' : 'itemize'}}\n`
          stack.push({ num, id })
          if (num && depth === 1 && counts.get(id)) out += `  \\setcounter{enumi}{${counts.get(id)}}\n`
          if (stack.length < depth) out += `${'  '.repeat(stack.length)}\\item\n`
        }
        if (num && depth === 1) counts.set(id, (counts.get(id) ?? 0) + 1)
        out += `${'  '.repeat(depth)}\\item ${/^\[/.test(x.tex) ? '{}' : ''}${x.tex}\n`; break
      }
      case 'eq': out += x.label ? `\\begin{equation}\n  ${x.tex}\n  \\label{${x.label}}\n\\end{equation}\n\n` : `\\[\n  ${x.tex}\n\\]\n\n`; break
      case 'fig': count.figures++; out += noted(x, (cap) => `\\begin{figure}[htbp]\n  \\centering\n  ${x.tex}\n${cap && `  ${cap}\n`}${cap && x.label ? `  \\label{${x.label}}\n` : ''}\\end{figure}\n`); break
      case 'table': {
        const label = x.label ? `\\label{${x.label}}` : ''
        if (x.long) { const [cols, ...rest] = x.tex.split('|'); out += noted(x, (cap) => `\\begin{longtable}{${cols}}\n${cap && `    ${cap}${label} \\\\\n`}${rest.join('|')}\n\\end{longtable}\n`); break }
        // Inside a minipage, notes in the cells come out under the table instead of getting lost.
        const notes = x.tex.includes('\\footnote{')
        out += noted(x, (cap) => `\\begin{table}[htbp]\n  \\centering\n${cap && `  ${cap}\n${label && `  ${label}\n`}`}${notes ? '  \\begin{minipage}{\\textwidth}\\centering\n' : ''}${x.tex}\n${notes ? '  \\end{minipage}\n' : ''}\\end{table}\n`); break
      }
      default: if (x.tex && refsOpen) refsItem(` ${/^\[/.test(x.tex) ? '{}' : ''}${x.tex}`); else if (x.tex) out += x.centre ? `\\begin{center}\n${x.tex}\n\\end{center}\n\n` : (x.indent && x.plain.length > 60) || /quote$|block text/.test(x.st ?? '') ? `\\begin{quote}\n${x.tex}\n\\end{quote}\n\n` : `${x.tex}\n\n`
    }
  })
  closeTo(0); closeRefs()

  let linked = 0
  const link = (s: string) => s.replace(/\u0001([^|]*)\|([^|]*)\|(\d+)\u0002/g, (_m, word: string, shown: string, no: string) => {
    const k = /^eq/i.test(word) ? 'eq' : /^table/i.test(word) ? 'tab' : 'fig', l = refs.get(`${k}:${no}`)
    if (!l) return `${word}~${shown}`
    linked++
    return `${word}~\\${k === 'eq' ? 'eqref' : 'ref'}{${l}}`
  })
  const bare = (s: string) => s.replace(/\u0001([^|]*)\|([^|]*)\|\d+\u0002/g, '$1 $2')
  out = out.split('\n').map((l) => (/^\s*\\(sub)*section|^\s*\\paragraph/.test(l) ? bare(l) : link(l))).join('\n').replace(/\n{3,}/g, '\n\n').trim()
  count.words = blocks.reduce((a, x) => a + (x.plain.match(/\S+/g)?.length ?? 0), 0)

  const n = (k: string) => lost.get(k) ?? 0, many = (c: number, a: string, b2 = a + 's') => `${c} ${c === 1 ? a : b2}`
  if (linked) notes.push(`${many(linked, 'mention')} of figures, tables and equations ${linked === 1 ? 'is now a live link' : 'are now live links'}, so the numbers update by themselves.`)
  if (!styled && heads.length) notes.push('It had no heading styles, so short bold lines became headings. Check that they’re right.')
  if (!heads.length) notes.push('No headings were found. Add them with the style menu at the top left.')
  if (n('bibliography')) notes.push('Your list of sources came over as plain text, exactly as you wrote it. To have LaTeX format it, add each source with Cite.')
  if (n('picture type')) notes.push(`${many(n('picture type'), 'picture')} couldn’t be converted. Save ${n('picture type') === 1 ? 'it' : 'them'} as PNG and add ${n('picture type') === 1 ? 'it' : 'them'} with Figure.`)
  if (n('chart') || n('drawing')) notes.push(`${many(n('chart') + n('drawing'), 'chart or drawing', 'charts or drawings')} couldn’t be read. Take a screenshot of each and add it with Figure.`)
  if (n('crop')) notes.push(`${many(n('crop'), 'cropped picture')} will show uncropped.`)
  if (n('merged cells')) notes.push('A table has cells merged downwards. They’re separate cells now, so check it.')
  if (n('nested table')) notes.push('A table inside another table was left out.')
  if (n('comment') || n('suggestion')) notes.push('Comments were left out, and suggested deletions were treated as accepted.')
  if (strange.size) notes.push(`These characters couldn’t be carried over and show as a question mark: ${[...strange].slice(0, 20).join(' ')}`)
  if (count.figures && blocks.some((x) => x.kind === 'fig' && !x.cap)) notes.push('Some figures have no caption, because none was found next to them.')
  return { title: title ? bare(title.tex) : '', body: out, extra: [...pkgs].join('\n'), files, notes, count }
}

/** Windows' own picture reader, asked through PowerShell. The file names go in by the environment, so nothing in them is ever read as a command. */
export const windowsPng = (from: string, to: string, root = process.env.SystemRoot ?? 'C:\\Windows'): { cmd: string; args: string[]; env: Record<string, string> } => ({
  cmd: path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  args: ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Drawing; $i=[System.Drawing.Image]::FromFile($env:PHOTON_FROM); try { $i.Save($env:PHOTON_TO, [System.Drawing.Imaging.ImageFormat]::Png) } finally { $i.Dispose() }"],
  env: { PHOTON_FROM: from, PHOTON_TO: to },
})
/** Pictures LaTeX can't read. macOS can convert most of them, and Windows a few. */
async function toPng(data: Buffer, ext: string): Promise<Buffer | undefined> {
  const win = process.platform === 'win32'
  if (!(win ? /^(gif|bmp|tiff?)$/ : process.platform === 'darwin' ? /^(gif|bmp|tiff?|webp|heic)$/ : /^$/).test(ext) || !ext) return
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'photon-img-'))
  try {
    await fsp.writeFile(path.join(dir, `a.${ext}`), data)
    const go = win ? windowsPng(path.join(dir, `a.${ext}`), path.join(dir, 'b.png')) : { cmd: '/usr/bin/sips', args: ['-s', 'format', 'png', path.join(dir, `a.${ext}`), '--out', path.join(dir, 'b.png')], env: {} }
    await new Promise<void>((ok, no) => execFile(go.cmd, go.args, { timeout: 20_000, windowsHide: true, env: { ...process.env, ...go.env } }, (e) => (e ? no(e) : ok())))
    return await fsp.readFile(path.join(dir, 'b.png'))
  } catch { return } finally { await fsp.rm(dir, { recursive: true, force: true }) }
}
