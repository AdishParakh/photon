// Reads a PDF here in the window, where pdf.js keeps it away from the rest of the computer, and sends on only text, places and pictures.
import jbig2 from 'pdfjs-dist/wasm/jbig2.wasm?url'
import jpx from 'pdfjs-dist/wasm/openjpeg.wasm?url'
import { fromPdf, refuse } from '../../shared/pdf'
import { layout, LIMITS, trouble, type Crop } from '../../shared/pdflayout'
import { api } from './api'
import { pdfjs } from './pdf'

/** Decoders for the two kinds of picture that need one. */
class Decoders { async fetch({ filename }: { filename: string }) { const u = /jbig2/.test(filename) ? jbig2 : /openjpeg/.test(filename) ? jpx : ''; if (!u) throw new Error('not included'); return new Uint8Array(await (await fetch(u)).arrayBuffer()) } }

export async function bringPdf(f: File, say: (s: string) => void, gone: () => boolean) {
  if (f.size > LIMITS.bytes) throw new Error(`That PDF is over ${LIMITS.bytes / 1e6} MB. Split it into smaller parts first.`)
  const task = pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()), enableXfa: false, fontExtraProperties: true, useWorkerFetch: false, BinaryDataFactory: Decoders, maxImageSize: 60e6 } as Parameters<typeof pdfjs.getDocument>[0])
  const stop = () => { if (gone()) throw new Error('stopped') }
  try {
    let head, made, blobs: Blob[] = []
    try {
      const doc = await task.promise
      if (doc.numPages > LIMITS.pages) throw new Error(`pages:${doc.numPages}`)
      head = await layout(doc, pdfjs.OPS, (n, of) => { stop(); say(`Reading page ${n} of ${of}…`) })
      const no = refuse(head)
      if (no) throw new Error('no:' + no)
      made = fromPdf(head)
      let size = 0
      for (const [i, c] of made.crops.entries()) {
        stop(); say(`Saving picture ${i + 1} of ${made.crops.length}…`)
        const b = await cut(doc, c); blobs.push(b)
        if ((size += b.size) > 80e6) throw new Error('too much')
      }
    } catch (e) {
      const m = (e as Error).message
      if (m === 'stopped') return
      if (m.startsWith('pages:')) throw new Error(`That PDF has ${m.slice(6)} pages, and Photon can bring in up to ${LIMITS.pages}. Split it into smaller parts first.`)
      throw new Error(m.startsWith('no:') ? m.slice(3) : trouble(e))
    }
    say('Writing the document…')
    const json = new TextEncoder().encode(JSON.stringify({ layout: head, sizes: blobs.map((b) => b.size) })), n = new DataView(new ArrayBuffer(4))
    n.setUint32(0, json.length)
    return await api('POST', '/api/import/pdf', new Blob([n.buffer, json, ...blobs]))
  } finally { void task.destroy() }
}

async function cut(doc: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>, c: Crop): Promise<Blob> {
  const page = await doc.getPage(c.page + 1), canvas = document.createElement('canvas')
  canvas.width = Math.max(8, Math.ceil(c.w * c.dots)); canvas.height = Math.max(8, Math.ceil(c.h * c.dots))
  await page.render({ canvas, viewport: page.getViewport({ scale: c.dots, offsetX: -c.x * c.dots, offsetY: -c.y * c.dots }), annotationMode: 0, background: '#fff' }).promise
  const b = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'))
  canvas.width = canvas.height = 0
  if (!b) throw new Error('no picture')
  return b
}
