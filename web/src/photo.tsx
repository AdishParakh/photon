import { useEffect, useRef, useState } from 'preact/hooks'
import { clean, crop, greyOf, trim, type Reading } from '../../shared/handwriting'
import { api } from './api'
import { Modal } from './dialogs'
import { loadPicture, PictureDrop, type Picture } from './draw'
import { mac } from './os'
import { attempt, dialog, me, toast } from './state'
import './photo.css'

const close = () => { dialog.value = undefined }
interface State { can: boolean; ready: boolean; running: boolean; done: number; total: number; error?: string }
interface Box { x: number; y: number; w: number; h: number }
/** The photo stays here while Photon is open, so the next line of the same page is one click away. */
let last: Picture | undefined, lastBox: Box | undefined
/** `typed` is what’s been written so far, so that a look at the other tab doesn’t lose it. */
export const EquationTabs = ({ on, inline, typed }: { on: 'type' | 'photo'; inline?: boolean; typed?: string }) => !me.value?.reader ? null : <div class="seg" role="group" aria-label="Where the equation comes from">{([['type', 'Type it'], ['photo', 'Read a photo']] as const).map(([k, n]) => <button class={k === on ? 'on' : ''} aria-pressed={k === on} onClick={() => { if (k !== on) dialog.value = k === 'photo' ? { name: 'photo', inline, typed } : { name: 'equation', inline, start: typed } }}>{n}</button>)}</div>

/** The part that was read, as it is in the photo, so that anything lost in the cleaning shows up when the two are compared. */
function part(p: Picture, b: Box): string { const { width: W, height: H } = p.canvas, c = document.createElement('canvas'), w = (c.width = Math.max(1, Math.round(b.w * W))), h = (c.height = Math.max(1, Math.round(b.h * H))); c.getContext('2d')!.drawImage(p.canvas, b.x * W, b.y * H, w, h, 0, 0, w, h); return c.toDataURL('image/jpeg', 0.85) }
function turn(p: Picture): Picture {
  const c = document.createElement('canvas'); c.width = p.canvas.height; c.height = p.canvas.width
  const g = c.getContext('2d', { willReadFrequently: true })!; g.translate(c.width, 0); g.rotate(Math.PI / 2); g.drawImage(p.canvas, 0, 0)
  return { canvas: c, px: g.getImageData(0, 0, c.width, c.height), url: c.toDataURL('image/jpeg', 0.85) }
}

export function PhotoForm() {
  const { inline, typed } = dialog.value! as { inline?: boolean; typed?: string }, [s, setS] = useState<State>(), [pic, setPic] = useState(last), [box, putBox] = useState(lastBox), [busy, setBusy] = useState(false), [no, setNo] = useState(''), [sureToDelete, setSure] = useState(false)
  const setBox = (b: Box | undefined) => putBox((lastBox = b))
  const look = () => api<State>('GET', '/api/reader').then(setS, () => {}), gone = useRef(false)
  useEffect(() => { void look(); return () => { gone.current = true } }, [])
  useEffect(() => { if (!s?.running) return; const t = setInterval(look, 500); return () => clearInterval(t) }, [s?.running])
  const tell = (what: string) => void attempt(api<State>('POST', '/api/reader', { what }).then(setS))
  const bring = async (f: Blob) => { if (busy) return; setBusy(true); setNo(''); try { setPic((last = await loadPicture(f, 2400))); setBox(undefined) } catch (e) { toast((e as Error).message, 'error') } setBusy(false) }
  const read = async () => {
    setBusy(true); setNo(''); await new Promise((r) => setTimeout(r, 30)) // let “Reading” appear first
    if (gone.current) return
    const b = box ?? { x: 0, y: 0, w: 1, h: 1 }, { width: W, height: H } = pic!.px, white = clean(crop(greyOf(pic!.px), b.x * W, b.y * H, b.w * W, b.h * H)), g = white && trim(white)
    if (!g) { setBusy(false); return setNo('Photon can’t see any writing there. Drag a box round the maths, or try a clearer photo.') }
    try {
      const body = new Uint8Array(4 + g.d.length); new DataView(body.buffer).setUint16(0, g.w, true); new DataView(body.buffer).setUint16(2, g.h, true); body.set(g.d, 4)
      const r = await api<Reading>('POST', '/api/reader/read', new Blob([body]))
      if (gone.current) return
      if (r.tex) dialog.value = { name: 'equation', start: r.tex, others: r.others, sure: r.sure, photo: part(pic!, b), inline, typed }
      else setNo('Photon couldn’t make that out. Try a box round a smaller part, or a clearer photo.')
    } catch (e) { setNo((e as Error).message) }
    setBusy(false)
  }
  const mb = (n: number) => Math.round(n / 1e6), size = `${mb(s?.total ?? 0)} MB`, left = `${mb((s?.total ?? 0) - (s?.done ?? 0))} MB`
  if (s && !s.ready) return <Modal wide title="Equation from a photo" foot={s.running ? <><button class="left" onClick={() => tell('stop')}>Stop</button><button class="main" onClick={close}>Carry on in the background</button></> : <><button onClick={close}>Not now</button><button class="main" onClick={() => tell('get')}>{s.done ? `Carry on (${left} left)` : `Download (${size})`}</button></>}>
    <EquationTabs on="photo" inline={inline} typed={typed} />
    <p>Take a photo of handwritten or printed maths, and Photon turns it into an equation you can edit.</p>
    {s.running ? <><p aria-live="polite">Downloading, {mb(s.done)} of {size}</p><progress class="wide" value={s.done} max={s.total} /><p class="hint">You can go on writing. It stops if you quit Photon, and carries on from there next time.</p></>
      : <><p>It needs a handwriting reader, which is a {size} download, once.</p><ul class="plain"><li>It runs on this computer, and your photos never leave it</li><li>It works without the internet once it’s here</li><li>It’s TexTeller, which is free and open source, and Photon checks that what arrives is genuine</li></ul></>}
    {s.error && <p class="err">{s.error}</p>}
  </Modal>
  return <Modal wide title="Equation from a photo" foot={<><button class="left" disabled={busy || !s} onClick={() => { if (sureToDelete) tell('remove'); setSure(!sureToDelete) }}>{sureToDelete ? `Delete it? It’s ${size} to download again` : 'Delete the reader'}</button><button onClick={close}>Cancel</button><button class="main" disabled={!pic || busy || !s} onClick={() => void read()}>{busy && pic ? 'Reading…' : 'Read it'}</button></>}>
    <EquationTabs on="photo" inline={inline} typed={typed} />
    {!pic ? <PictureDrop busy={busy} onPick={(f) => void bring(f)}><small>{mac ? 'From an iPhone: open the photo, tap Share, then Copy Photo, and paste it here. Or send it with AirDrop.' : 'From a phone: send the photo to yourself, save it, then choose it here.'}</small></PictureDrop>
      : <><p class="hint">Drag a box round one equation. Photon reads one at a time.</p>
        <Snap pic={pic} box={box} set={(b) => { if (!busy) { setBox(b); setNo('') } }} />
        <div class="row"><button disabled={busy} onClick={() => { setPic((last = turn(pic))); setBox(undefined) }}>Turn it</button>{box && <button disabled={busy} onClick={() => setBox(undefined)}>Use the whole photo</button>}<button disabled={busy} onClick={() => { setPic((last = undefined)); setBox(undefined); setNo('') }}>Another photo</button></div></>}
    {no && <p class="hint warn" role="status">{no}</p>}
  </Modal>
}
function Snap({ pic, box, set }: { pic: Picture; box?: Box; set: (b: Box | undefined) => void }) {
  const el = useRef<HTMLDivElement>(null), from = useRef<[number, number] | undefined>(undefined)
  const at = (e: PointerEvent): [number, number] => { const r = el.current!.getBoundingClientRect(), in1 = (v: number) => Math.min(1, Math.max(0, v)); return [in1((e.clientX - r.left) / r.width), in1((e.clientY - r.top) / r.height)] }
  const nudge = (e: KeyboardEvent) => {
    const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key]; if (!d) return
    e.preventDefault(); const b = box ?? { x: 0.1, y: 0.3, w: 0.8, h: 0.3 }, k = 0.02, lim = (v: number, hi: number) => Math.min(hi, Math.max(0, v))
    set(e.shiftKey ? { ...b, w: Math.max(0.03, Math.min(1 - b.x, b.w + d[0] * k)), h: Math.max(0.03, Math.min(1 - b.y, b.h + d[1] * k)) } : { ...b, x: lim(b.x + d[0] * k, 1 - b.w), y: lim(b.y + d[1] * k, 1 - b.h) })
  }
  return <div class="snapwrap"><div class="snap" ref={el} tabIndex={0} role="group" aria-label="Your photo. Drag a box round the maths, or use the arrow keys to move the box, and Shift with them to change its size." onKeyDown={nudge}
    onPointerDown={(e) => { e.preventDefault(); el.current!.focus({ preventScroll: true }); el.current!.setPointerCapture(e.pointerId); from.current = at(e) }}
    onPointerMove={(e) => { const a = from.current; if (!a) return; const b = at(e), n = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) }; if (n.w > 0.01 && n.h > 0.01) set(n) }}
    onPointerUp={() => { from.current = undefined }} onPointerCancel={() => { from.current = undefined }}>
    <img src={pic.url} alt="" draggable={false} />{box && <i style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} />}</div></div>
}
