import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { balanced, COLOURS, css, drawingTex, PX, readDrawing, type P2, type Shape } from '../../shared/draw'
import { followLine, recognise, toCm, trace, type Label, type Pixels } from '../../shared/trace'
import { commas, readNumber, twoWays, whichWay } from '../../shared/uncertain'
import { Modal, once } from './dialogs'
import { docs } from './docs'
import { Icon } from './icons'
import { ensurePackage, insertBlock, replaceLines, safe, uniqueLabel } from './insert'
import { renderBlock } from './render'
import { keys } from './os'
import { bitmap } from './picture'
import { active, dialog, index, toast } from './state'

const close = () => { dialog.value = undefined }
const U = 40 // screen units to a centimetre
const r2 = (v: number) => Math.round(v * 100) / 100

export const GraphTabs = ({ on }: { on: 'graph' | 'points' }) => <div class="seg" role="group" aria-label="Where the graph comes from">{([['graph', 'Type or paste data'], ['points', 'Read a picture of a graph']] as const).map(([k, n]) => <button class={k === on ? 'on' : ''} aria-pressed={k === on} onClick={() => { if (k !== on) dialog.value = { name: k } }}>{n}</button>)}</div>

// ---------- pictures ----------
export interface Picture { url: string; px: Pixels; canvas: HTMLCanvasElement }
export async function loadPicture(from: Blob | string, most = 1100): Promise<Picture> {
  if (typeof from !== 'string' && from.size > 40e6) throw new Error('That picture is very large. Use one under 40 MB.')
  const bmp = await bitmap(typeof from === 'string' ? await (await fetch(from)).blob() : from).catch((e) => { throw e instanceof DOMException ? new Error('That picture can’t be opened. Use a PNG or JPG.') : e })
  // Big enough to keep thin lines, small enough to be quick.
  const k = Math.min(1, most / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k))
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close()
  if (c.width < 20 || c.height < 20) throw new Error('That picture is too small to read.')
  return { canvas: c, px: g.getImageData(0, 0, c.width, c.height), url: c.toDataURL('image/jpeg', 0.85) }
}
export function PictureDrop({ onPick, busy, children }: { onPick: (f: Blob) => void; busy: boolean; children: any }) {
  const pick = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const paste = (e: ClipboardEvent) => { const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/')); if (f) { e.preventDefault(); onPick(f) } }
    addEventListener('paste', paste); return () => removeEventListener('paste', paste)
  }, [onPick])
  return <div class="drop bigdrop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) onPick(f) }}>
    <button disabled={busy} onClick={() => pick.current!.click()}><Icon n="up" /> {busy ? 'Reading the picture…' : 'Choose a picture'}</button><span>or drop one here, or press {keys('⌘V')} to paste a screenshot</span>{children}
    <input ref={pick} type="file" accept="image/*,.heic,.heif" hidden onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) onPick(f) }} /></div>
}

// ---------- drawing ----------
type Tool = 'pick' | 'line' | 'arrow' | 'box' | 'oval' | 'pen' | 'text'
const TOOLS: [Tool, string, string][] = [['pick', 'Select', 'Click a shape to change or move it'], ['line', 'Line', 'Drag to draw a line'], ['arrow', 'Arrow', 'Drag to draw an arrow'], ['box', 'Box', 'Drag to draw a box'], ['oval', 'Circle', 'Drag to draw a circle or an oval'], ['pen', 'Pen', 'Draw freely. Photon tidies it into the shape it looks like'], ['text', 'Text', 'Click where the words should go']]
const shift = (s: Shape, x: number, y: number): Shape => { const m = ([a, b]: P2): P2 => [r2(a + x), r2(b + y)]; return s.kind === 'line' ? { ...s, pts: s.pts.map(m) } : s.kind === 'box' ? { ...s, a: m(s.a), b: m(s.b) } : s.kind === 'oval' ? { ...s, c: m(s.c) } : { ...s, at: m(s.at) } }
const scaled = (s: Shape, k: number): Shape => { const m = ([a, b]: P2): P2 => [r2(a * k), r2(b * k)]; return s.kind === 'line' ? { ...s, pts: s.pts.map(m) } : s.kind === 'box' ? { ...s, a: m(s.a), b: m(s.b) } : s.kind === 'oval' ? { ...s, c: m(s.c), rx: r2(s.rx * k), ry: r2(s.ry * k) } : { ...s, at: m(s.at) } }
const knobs = (s: Shape): P2[] => (s.kind === 'line' ? s.pts : s.kind === 'box' ? [s.a, s.b] : s.kind === 'oval' ? [[s.c[0] + s.rx, s.c[1]], [s.c[0], s.c[1] + s.ry]] : [])
const drag = (s: Shape, i: number, p: P2): Shape => s.kind === 'line' ? { ...s, pts: s.pts.map((q, j) => (j === i ? p : q)) } : s.kind === 'box' ? (i ? { ...s, b: p } : { ...s, a: p }) : s.kind === 'oval' ? (i ? { ...s, ry: Math.max(0.05, r2(Math.abs(p[1] - s.c[1]))) } : { ...s, rx: Math.max(0.05, r2(Math.abs(p[0] - s.c[0]))) }) : s
/** The same smooth curve TikZ draws through these points. */
function smooth(p: P2[], closed?: boolean): string {
  const n = p.length, at = (i: number) => (closed ? p[(i + n) % n] : p[Math.max(0, Math.min(n - 1, i))]), k = 0.1925, f = (v: number) => (v * U).toFixed(1)
  let d = `M${f(p[0][0])} ${f(p[0][1])}`
  for (let i = 0; i < (closed ? n : n - 1); i++) { const a = at(i - 1), b = at(i), c = at(i + 1), e = at(i + 2), s1 = !closed && i === 0 ? 0 : k, s2 = !closed && i === n - 2 ? 0 : k; d += `C${f(b[0] + (c[0] - a[0]) * s1)} ${f(b[1] + (c[1] - a[1]) * s1)} ${f(c[0] - (e[0] - b[0]) * s2)} ${f(c[1] - (e[1] - b[1]) * s2)} ${f(c[0])} ${f(c[1])}` }
  return d + (closed ? 'Z' : '')
}
const pathOf = (s: Shape): string => {
  const f = ([x, y]: P2) => `${(x * U).toFixed(1)} ${(y * U).toFixed(1)}`
  if (s.kind === 'line') return s.smooth && s.pts.length > 2 ? smooth(s.pts, s.closed) : 'M' + s.pts.map(f).join('L') + (s.closed ? 'Z' : '')
  if (s.kind === 'box') return `M${f(s.a)}L${f([s.b[0], s.a[1]])}L${f(s.b)}L${f([s.a[0], s.b[1]])}Z`
  if (s.kind === 'oval') return `M${f([s.c[0] - s.rx, s.c[1]])}a${s.rx * U} ${s.ry * U} 0 1 0 ${2 * s.rx * U} 0a${s.rx * U} ${s.ry * U} 0 1 0 ${-2 * s.rx * U} 0`
  return ''
}
function View({ s, k = 1 }: { s: Shape; k?: number }) {
  if (s.kind === 'text') { const html = renderBlock(safe(s.text), { ix: index.value, image: () => undefined }).replace(/<\/?p>/g, ''); return <foreignObject x={s.at[0] * U} y={s.at[1] * U} width="1" height="1"><div class="word" style={{ color: css(s.colour), fontSize: `${14 / k}px` }} dangerouslySetInnerHTML={{ __html: html }} /></foreignObject> }
  const w = (PX[s.width] * 1.45) / k, c = css(s.colour), id = COLOURS.findIndex((x) => x[0] === s.colour), a = s.kind === 'line' ? s.arrow : undefined
  return <path d={pathOf(s)} fill={s.fill ? c : 'none'} fill-opacity={0.15} stroke={c} stroke-width={w} stroke-linecap="round" stroke-linejoin="round" stroke-dasharray={s.dashed ? `${4.5 / k} ${4.5 / k}` : undefined} marker-end={a === 'end' || a === 'both' ? `url(#tip${id})` : undefined} marker-start={a === 'start' || a === 'both' ? `url(#tip${id})` : undefined} />
}
type Todo = Label & { crop: string; text: string; colour: string }

export function DrawForm() {
  const d0 = dialog.value!, edit = d0.edit as { from: number; to: number } | undefined
  const was = useMemo(() => { const m = edit && active.value && docs.get(active.value)?.model; return m ? readDrawing(m.getValueInRange({ startLineNumber: edit!.from, startColumn: 1, endLineNumber: edit!.to, endColumn: 1e6 })) : undefined }, [])
  const [shapes, setShapes] = useState<Shape[]>(was?.shapes ?? []), [size, setSize] = useState({ w: Math.max(was?.w ?? 12, 2), h: Math.max(was?.h ?? 7, 2) }), [caption, setCaption] = useState<string>(was?.caption ?? d0.caption ?? ''), [wide, setWide] = useState(was?.w ?? 0)
  const [tool, setTool] = useState<Tool>('pick'), [sel, setSel] = useState(-1), [look, setLook] = useState<{ colour: string; width: Shape['width']; dashed: boolean; fill: boolean }>({ colour: 'black', width: 'thick', dashed: false, fill: false })
  const [todos, setTodos] = useState<Todo[]>([]), [nowTodo, setNowTodo] = useState(-1), [pic, setPic] = useState<{ url: string; w: number; h: number; at: string } | undefined>(), [show, setShow] = useState(true), [busy, setBusy] = useState(false), [live, setLive] = useState<Shape>()
  const past = useRef<{ s: Shape[]; w: number; h: number }[]>([]), next = useRef<typeof past.current>([]), board = useRef<SVGSVGElement>(null), hand = useRef<{ kind: 'new' | 'move' | 'knob' | 'pen'; from: P2; i: number; k?: number; start?: Shape; pts?: P2[]; moved?: boolean } | undefined>(undefined), words = useRef<HTMLInputElement>(null)
  const mark = () => { past.current = [...past.current.slice(-80), { s: shapes, ...size }]; next.current = [] }
  const change = (s: Shape[]) => { mark(); setShapes(s) }
  const step = (a: typeof past, b: typeof past) => { const t = a.current.pop(); if (!t) return; b.current.push({ s: shapes, ...size }); setShapes(t.s); setSize({ w: t.w, h: t.h }); setSel(-1) }
  const cur = shapes[sel], set = (x: Record<string, unknown>) => change(shapes.map((s, i) => (i === sel ? { ...s, ...x } as Shape : s)))
  const restyle = (x: Partial<typeof look>) => { setLook({ ...look, ...x }); if (cur) set(x) }

  const bring = async (f: Blob | string) => {
    setBusy(true)
    try {
      const p = await loadPicture(f)
      await new Promise((r) => setTimeout(r, 30)) // let "Reading" appear first
      const t = trace(p.px), c = toCm(t, 12)
      if (!c.shapes.length && !c.labels.length) throw new Error('Photon couldn’t find any lines in that picture. Dark lines on a plain background work best.')
      if (c.shapes.length > 250) throw new Error('That picture is too detailed to turn into shapes. This works for diagrams and sketches. Use Figure to add a photo.')
      const pad = 0.4, all = c.shapes.map((s) => shift(s, pad, pad))
      mark(); setShapes(all); setSize({ w: r2(c.w + 2 * pad), h: r2(c.h + 2 * pad) }); setWide(0); setSel(-1); setTool('pick')
      const W = p.canvas.width, H = p.canvas.height, k = c.k * U
      setPic({ url: p.url, w: W, h: H, at: `translate(${(pad - c.x0 * c.k) * U} ${(pad - c.y0 * c.k) * U}) scale(${k}) rotate(${(-t.tilt * 180) / Math.PI} ${W / 2} ${H / 2})` })
      setTodos(c.labels.map((l, i) => {
        const o = t.labels[i], g = document.createElement('canvas'), m = Math.max(4, o.h * 0.35); g.width = o.w + 2 * m; g.height = o.h + 2 * m
        const x = g.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, g.width, g.height)
        // The label's place is in the levelled picture, so turn the original the same way before cutting it out.
        x.translate(-(o.x - m), -(o.y - m)); x.translate(W / 2, H / 2); x.rotate(-t.tilt); x.translate(-W / 2, -H / 2); x.drawImage(p.canvas, 0, 0)
        return { ...l, x: r2(l.x + pad), y: r2(l.y + pad), crop: g.toDataURL(), text: '', colour: 'black' }
      }).sort((a, b) => a.y - b.y || a.x - b.x))
    } catch (e) { toast((e as Error).message, 'error') }
    setBusy(false)
  }
  useEffect(() => { if (d0.from) void bring(d0.from) }, [])

  const at = (e: PointerEvent, snap = true): P2 => {
    const m = board.current!.getScreenCTM()!, p: P2 = [(e.clientX - m.e) / m.a / U, (e.clientY - m.f) / m.d / U]
    if (!snap || e.altKey) return [r2(p[0]), r2(p[1])]
    let best: P2 | undefined, near = 0.22
    shapes.forEach((s, i) => { if (hand.current?.kind === 'knob' && i === hand.current.i) return; for (const q of s.kind === 'box' ? [s.a, s.b, [s.a[0], s.b[1]], [s.b[0], s.a[1]], [(s.a[0] + s.b[0]) / 2, s.a[1]], [(s.a[0] + s.b[0]) / 2, s.b[1]], [s.a[0], (s.a[1] + s.b[1]) / 2], [s.b[0], (s.a[1] + s.b[1]) / 2]] as P2[] : s.kind === 'oval' ? [s.c, [s.c[0] + s.rx, s.c[1]], [s.c[0] - s.rx, s.c[1]], [s.c[0], s.c[1] + s.ry], [s.c[0], s.c[1] - s.ry]] as P2[] : s.kind === 'line' && !s.smooth ? s.pts : []) { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < near) { near = d; best = q } } })
    return best ?? [Math.round(p[0] * 4) / 4, Math.round(p[1] * 4) / 4]
  }
  const fresh = (a: P2, b: P2, even: boolean): Shape | undefined => {
    const base = { colour: look.colour, width: look.width, dashed: look.dashed || undefined }, fill = look.fill || undefined
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.12) return
    if (tool === 'line' || tool === 'arrow') { if (even) { const t = Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / (Math.PI / 12)) * (Math.PI / 12), L = Math.hypot(b[0] - a[0], b[1] - a[1]); b = [r2(a[0] + L * Math.cos(t)), r2(a[1] + L * Math.sin(t))] } return { ...base, kind: 'line', pts: [a, b], arrow: tool === 'arrow' ? 'end' : undefined } }
    if (even) { const m = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])); b = [a[0] + Math.sign(b[0] - a[0] || 1) * m, a[1] + Math.sign(b[1] - a[1] || 1) * m] }
    if (Math.abs(a[0] - b[0]) < 0.05 || Math.abs(a[1] - b[1]) < 0.05) return
    return tool === 'box' ? { ...base, fill, kind: 'box', a, b } : { ...base, fill, kind: 'oval', c: [r2((a[0] + b[0]) / 2), r2((a[1] + b[1]) / 2)], rx: r2(Math.abs(b[0] - a[0]) / 2), ry: r2(Math.abs(b[1] - a[1]) / 2) }
  }
  const down = (e: PointerEvent) => {
    if (e.button) return
    const t = e.target as Element, i = +(t.getAttribute('data-i') ?? -1), k = t.getAttribute('data-k')
    board.current!.setPointerCapture(e.pointerId); (document.activeElement as HTMLElement | null)?.blur?.(); board.current!.focus({ preventScroll: true })
    if (tool === 'pick') { if (k !== null) hand.current = { kind: 'knob', from: at(e), i: sel, k: +k, start: cur }; else { setSel(i); if (i >= 0) hand.current = { kind: 'move', from: at(e, false), i, start: shapes[i] } } return }
    if (tool === 'text') { const p = at(e); change([...shapes, { kind: 'text', at: p, text: '', colour: look.colour, width: 'thin' }]); setSel(shapes.length); setTool('pick'); setTimeout(() => words.current?.focus(), 30); e.preventDefault(); return }
    hand.current = tool === 'pen' ? { kind: 'pen', from: at(e, false), i: -1, pts: [at(e, false)] } : { kind: 'new', from: at(e), i: -1 }
  }
  const move = (e: PointerEvent) => {
    const h = hand.current; if (!h) return
    if (h.kind === 'pen') { for (const x of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const p = at(x, false), l = h.pts!.at(-1)!; if (Math.hypot(p[0] - l[0], p[1] - l[1]) > 0.03) h.pts!.push(p) } setLive({ kind: 'line', pts: [...h.pts!], colour: look.colour, width: look.width }); return }
    if (h.kind === 'new') return setLive(fresh(h.from, at(e), e.shiftKey))
    const p = at(e, h.kind === 'knob'), x = p[0] - h.from[0], y = p[1] - h.from[1]
    if (!h.moved && Math.hypot(x, y) < 0.06) return
    if (!h.moved) { h.moved = true; mark() }
    const g = (v: number) => (e.altKey ? r2(v) : Math.round(v * 20) / 20), to = h.kind === 'move' ? shift(h.start!, g(x), g(y)) : drag(h.start!, h.k!, p)
    setShapes(shapes.map((s, i) => (i === h.i ? to : s)))
  }
  const up = (e: PointerEvent) => {
    const h = hand.current; hand.current = undefined; setLive(undefined)
    if (!h) return
    if (h.kind === 'new') { const s = fresh(h.from, at(e), e.shiftKey); if (s) { change([...shapes, s]); setSel(shapes.length) } }
    if (h.kind === 'pen' && h.pts!.length > 2) { const g = recognise(h.pts!, 0.06), s = { ...g, colour: look.colour, width: look.width, dashed: look.dashed || undefined, ...(g.kind === 'line' && !g.closed ? {} : { fill: look.fill || undefined }) } as Shape; change([...shapes, shift(s, 0, 0)]); setSel(shapes.length) }
  }
  const remove = () => { if (sel >= 0) { change(shapes.filter((_, i) => i !== sel)); setSel(-1) } }
  const key = (e: KeyboardEvent) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? step(next, past) : step(past, next); return }
    if (typing) return
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); remove() }
    if (e.key === 'Escape') { setSel(-1); setTool('pick') }
    const n = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] }[e.key]; if (n && cur) { e.preventDefault(); change(shapes.map((s, i) => (i === sel ? shift(s, n[0], n[1]) : s))) }
  }
  useEffect(() => { addEventListener('keydown', key); return () => removeEventListener('keydown', key) })

  const typed = todos.filter((t) => t.text.trim()), broken = [...shapes.filter((s) => s.kind === 'text').map((s) => (s as { text: string }).text), ...typed.map((t) => t.text), caption].find((t) => !balanced(t.replace(/%/g, '')))
  const all: Shape[] = [...shapes, ...typed.map((t): Shape => ({ kind: 'text', at: [r2(t.x + t.w / 2), r2(t.y + t.h / 2)], text: t.text.trim(), colour: t.colour, width: 'thin' }))], solid = all.filter((s) => s.kind !== 'text' || s.text.trim())
  const width = wide || Math.min(size.w, index.value?.twoColumn ? 8 : 12), k = width / size.w
  const put = once(() => ensurePackage('tikz'), () => {
    const t = drawingTex({ shapes: solid.map((s) => scaled(s, k)), w: r2(size.w * k), h: r2(size.h * k), caption }, safe, was?.label ?? uniqueLabel('fig', caption || 'drawing'))
    if (edit ? replaceLines(edit.from, edit.to, t) : insertBlock(t)) close()
  })
  const S = cur ?? look, fillable = cur ? cur.kind === 'box' || cur.kind === 'oval' || (cur.kind === 'line' && cur.closed) : tool === 'box' || tool === 'oval' || tool === 'pen'
  return <Modal wide="more" held={shapes.length > 0} title={edit ? 'Edit this drawing' : 'Make a drawing'} foot={<><span class="left hint">{broken !== undefined ? `“${broken.slice(0, 30)}” has a $ or a bracket without its partner.` : todos.length > typed.length ? `${todos.length - typed.length} ${todos.length - typed.length === 1 ? 'label is' : 'labels are'} still blank, and will be left out.` : ''}</span><button onClick={close}>Cancel</button><button class="main" disabled={!solid.length || busy || broken !== undefined} onClick={() => void put()}>{edit ? 'Update drawing' : 'Insert drawing'}</button></>}>
    <div class="studio"><div>
      <div class="bar" role="toolbar" aria-label="Drawing tools">{TOOLS.map(([t, n, tip]) => <button class={tool === t ? 'on' : ''} aria-pressed={tool === t} title={tip} onClick={() => { setTool(t); if (t !== 'pick') setSel(-1) }}>{n}</button>)}<i /><button disabled={!past.current.length} onClick={() => step(past, next)}>Undo</button><button disabled={!next.current.length} onClick={() => step(next, past)}>Redo</button><button disabled={!cur} onClick={remove}>Delete</button></div>
      <svg ref={board} class={`board${tool === 'pick' ? '' : ' pen'}`} tabIndex={0} viewBox={`0 0 ${size.w * U} ${size.h * U}`} aria-label="Drawing" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { hand.current = undefined; setLive(undefined) }}>
        <defs>{COLOURS.map(([, c], i) => <marker id={`tip${i}`} viewBox="0 0 10 10" refX="8.500" refY="5" markerWidth={8} markerHeight={8} markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 1L10 5L0 9L2.500 5z" fill={c} /></marker>)}<pattern id="dots" width={U / 2} height={U / 2} patternUnits="userSpaceOnUse"><circle class="dot" cx={0.8} cy={0.8} r={0.8} /></pattern></defs>
        <rect width={size.w * U} height={size.h * U} fill="url(#dots)" />
        {pic && show && <image href={pic.url} width={pic.w} height={pic.h} transform={pic.at} opacity={0.28} style={{ pointerEvents: 'none' }} />}
        {cur && cur.kind !== 'text' && <path class="sel" d={pathOf(cur)} stroke-width={9} />}
        {shapes.map((s) => <View s={s} k={k} />)}{live && <View s={live} k={k} />}
        {todos.map((t, i) => t.text.trim() ? <View s={{ kind: 'text', at: [t.x + t.w / 2, t.y + t.h / 2], text: t.text, colour: t.colour, width: 'thin' }} k={k} /> : <rect class={`todo${i === nowTodo ? ' now' : ''}`} x={t.x * U - 3} y={t.y * U - 3} width={t.w * U + 6} height={t.h * U + 6} />)}
        {tool === 'pick' && shapes.map((s, i) => s.kind === 'text' ? <rect class="hit in pick" data-i={i} x={s.at[0] * U - Math.max(10, s.text.length * 3.5)} y={s.at[1] * U - 11} width={Math.max(20, s.text.length * 7)} height={22} style={i === sel || !s.text.trim() ? { stroke: '#1b6a86', strokeWidth: 1, strokeDasharray: '3 3' } : undefined} /> : <path class={`hit pick${s.kind !== 'line' && s.fill ? ' in' : ''}`} data-i={i} d={pathOf(s)} />)}
        {tool === 'pick' && cur && knobs(cur).map((p, j) => <circle class="knob" data-k={j} cx={p[0] * U} cy={p[1] * U} r={cur.kind === 'line' && cur.smooth ? 3.5 : 5} />)}
      </svg>
      <p class="hint">{TOOLS.find((t) => t[0] === tool)![2]}.{tool === 'pick' && cur ? ' Drag the round handles to reshape it.' : ''} Hold Shift to keep things straight or round, and Option to ignore the grid.</p>
      {!edit && !pic && !shapes.length && <PictureDrop busy={busy} onPick={(f) => void bring(f)}><small>A photo of a sketch, a screenshot or a scan. Photon turns the lines into shapes you can edit. Or just start drawing above.</small></PictureDrop>}
      {pic && <label class="tick"><input type="checkbox" checked={show} onChange={(e) => setShow(e.currentTarget.checked)} /> Show the picture behind, to compare</label>}
      {pic && <button class="linkish" onClick={() => { setPic(undefined); change([]); setTodos([]); setSel(-1); setSize({ w: 12, h: 7 }) }}>Use a different picture</button>}
    </div><div class="props">
      {todos.length > 0 && <><b class="lab">Words in the picture</b><p class="hint">Photon can’t read writing, so type each one. Use dollar signs for maths, like $F_1$.</p><div class="todos">{todos.map((t, i) => <label><img src={t.crop} alt={`Label ${i + 1}`} /><input aria-label={`Label ${i + 1}`} value={t.text} onFocus={() => setNowTodo(i)} onBlur={() => setNowTodo(-1)} onInput={(e) => { const v = e.currentTarget.value; setTodos(todos.map((x, j) => (j === i ? { ...x, text: v } : x))) }} onKeyDown={(e) => { if (e.key === 'Enter') { const n = e.currentTarget.closest('label')!.nextElementSibling?.querySelector('input'); n ? n.focus() : e.currentTarget.blur() } }} /></label>)}</div></>}
      {cur?.kind === 'text' && <><label class="lab" for="dtext">Words</label><input id="dtext" ref={words} value={cur.text} placeholder="Try $F = ma$" onInput={(e) => { const v = e.currentTarget.value; setShapes(shapes.map((s, i) => (i === sel ? { ...s, text: v } as Shape : s))) }} /></>}
      <b class="lab">{cur ? 'This shape' : 'New shapes'}</b>
      <div class="sw" role="group" aria-label="Colour">{COLOURS.map(([c, h, n]) => <button class={S.colour === c ? 'on' : ''} title={n} aria-label={n} aria-pressed={S.colour === c} style={{ background: h }} onClick={() => restyle({ colour: c })} />)}</div>
      {cur?.kind !== 'text' && <><label class="lab">Line<select value={S.width} onChange={(e) => restyle({ width: e.currentTarget.value as Shape['width'] })}><option value="thin">Thin</option><option value="thick">Medium</option><option value="very thick">Thick</option></select></label>
        {cur?.kind === 'line' && !cur.closed && <label class="lab">Arrowhead<select value={cur.arrow ?? ''} onChange={(e) => set({ arrow: e.currentTarget.value || undefined })}><option value="">None</option><option value="end">At the end</option><option value="start">At the start</option><option value="both">At both ends</option></select></label>}
        <label class="tick"><input type="checkbox" checked={!!S.dashed} onChange={(e) => restyle({ dashed: e.currentTarget.checked })} /> Dashed</label>
        {fillable && <label class="tick"><input type="checkbox" checked={!!(S as { fill?: boolean }).fill} onChange={(e) => restyle({ fill: e.currentTarget.checked })} /> Tinted inside</label>}</>}
      <label class="lab" for="dcap">Caption</label><input id="dcap" value={caption} placeholder="What does the drawing show?" onInput={(e) => setCaption(e.currentTarget.value)} />
      <label class="lab" for="dwide">Width on the page: {r2(width)} cm</label><input id="dwide" type="range" min={3} max={16} step={0.5} value={width} onInput={(e) => setWide(+e.currentTarget.value)} />
    </div></div>
  </Modal>
}

// ---------- reading a graph ----------
type Mark = 'x1' | 'x2' | 'y1' | 'y2'
const MARKS: [Mark, string][] = [['x1', 'A number on the bottom axis'], ['x2', 'Another number on the bottom axis'], ['y1', 'A number up the side'], ['y2', 'Another number up the side']]
export function PointsForm() {
  const [pic, setPic] = useState<Picture>(), [busy, setBusy] = useState(false), [marks, setMarks] = useState<Partial<Record<Mark, P2>>>({}), [vals, setVals] = useState<Record<Mark, string>>({ x1: '', x2: '', y1: '', y2: '' }), [pts, setPts] = useState<P2[]>([]), [mode, setMode] = useState<'point' | 'curve'>('point')
  const board = useRef<SVGSVGElement>(null), waiting = MARKS.find(([m]) => !marks[m])?.[0], fill = useRef<Mark | undefined>(undefined)
  // The box for a mark opens up once the mark is placed.
  useLayoutEffect(() => { if (fill.current) document.getElementById(`cal-${fill.current}`)?.focus(); fill.current = undefined }, [marks])
  const bring = async (f: Blob) => { setBusy(true); try { const p = await loadPicture(f); setPic(p); setMarks({}); setPts([]) } catch (e) { toast((e as Error).message, 'error') } setBusy(false) }
  // An axis marked 1,000 isn’t marked 1.
  const both = Object.values(vals), plain = Object.fromEntries(MARKS.map(([m]) => [m, commas([vals[m[0] + '1' as Mark], vals[m[0] + '2' as Mark]], both)(vals[m])])) as Record<Mark, string>, unsure = Object.values(plain).find(twoWays)
  const v = Object.fromEntries(MARKS.map(([m]) => [m, twoWays(plain[m]) ? NaN : readNumber(plain[m])])) as Record<Mark, number>
  // Works for a tilted photo too: each axis is a direction across the picture, not simply left to right.
  const solve = useMemo(() => {
    const { x1, x2, y1, y2 } = marks
    if (!x1 || !x2 || !y1 || !y2 || MARKS.some(([m]) => !Number.isFinite(v[m])) || v.x1 === v.x2 || v.y1 === v.y2) return
    const ax = x2[0] - x1[0], ay = x2[1] - x1[1], bx = y2[0] - y1[0], by = y2[1] - y1[1], det = ax * by - ay * bx
    if (Math.abs(det) < 0.2 * Math.hypot(ax, ay) * Math.hypot(bx, by)) return
    const along = (p: P2, o: P2): [number, number] => { const x = p[0] - o[0], y = p[1] - o[1]; return [(x * by - y * bx) / det, (ax * y - ay * x) / det] }
    return (p: P2): P2 => [v.x1 + along(p, x1)[0] * (v.x2 - v.x1), v.y1 + along(p, y1)[1] * (v.y2 - v.y1)]
  }, [marks, vals])
  const wrong = !waiting && MARKS.every(([m]) => Number.isFinite(v[m])) && !solve
  const digits = (span: number) => Math.max(0, 2 - Math.floor(Math.log10(Math.abs(span) || 1))), show = (p: P2) => { const [x, y] = solve!(p); return [+x.toFixed(digits(v.x2 - v.x1)), +y.toFixed(digits(v.y2 - v.y1))] }
  const curve = (p: P2) => {
    const found = followLine(pic!.px, p)
    if (!found) return toast('There’s no line there. Click right on the line.', 'error')
    if (found.length < 12) return toast('Photon lost that line. Click points along it instead.', 'error')
    const n = Math.min(25, found.length); setPts([...pts, ...Array.from({ length: n }, (_, i) => found[Math.round((i * (found.length - 1)) / (n - 1))])])
  }
  const click = (e: MouseEvent) => {
    const m = board.current!.getScreenCTM()!, p: P2 = [(e.clientX - m.e) / m.a, (e.clientY - m.f) / m.d], i = (e.target as Element).getAttribute('data-p')
    if (waiting) { setMarks({ ...marks, [waiting]: p }); fill.current = waiting; return }
    if (i !== null) return setPts(pts.filter((_, j) => j !== +i))
    mode === 'curve' ? curve(p) : setPts([...pts, p])
  }
  const use = () => { const rows = pts.map(show).sort((a, b) => a[0] - b[0]); dialog.value = { name: 'graph', start: { data: rows.map((r) => r.join('\t')).join('\n'), x: '', y: '', caption: '', kind: rows.length > 20 ? 'none' : 'linear', bars: true, extremes: false, equation: true, zero: false, dx: '', dy: '' } } }
  const W = pic?.canvas.width ?? 1, H = pic?.canvas.height ?? 1, z = W / 700
  return <Modal wide="more" held={pts.length > 0} title="Draw a graph from a picture" foot={<><button onClick={close}>Cancel</button><button class="main" disabled={!solve || pts.length < 2} onClick={use}>Use {pts.length > 1 ? `these ${pts.length} points` : 'these points'}</button></>}>
    <GraphTabs on="points" />
    {!pic ? <PictureDrop busy={busy} onPick={(f) => void bring(f)}><small>A photo, scan or screenshot of a graph. You mark the axes, and Photon works out the numbers.</small></PictureDrop> : <div class="studio reads"><div>
      <p><b>{waiting ? `Click on ${({ x1: 'any numbered mark on the bottom axis', x2: 'another numbered mark on the bottom axis, far from the first', y1: 'any numbered mark up the side', y2: 'another numbered mark up the side, far from the first' })[waiting]}.` : !solve ? 'Type the numbers at those four marks.' : mode === 'curve' ? 'Click on a line, and Photon follows it.' : 'Click each point. Click one again to remove it.'}</b></p>
      <svg ref={board} class="board" viewBox={`0 0 ${W} ${H}`} onClick={click}><image href={pic.url} width={W} height={H} />
        {MARKS.map(([m], i) => marks[m] && <g><circle cx={marks[m]![0]} cy={marks[m]![1]} r={6 * z} fill="none" stroke={i < 2 ? '#0000bf' : '#008c00'} stroke-width={2 * z} /><text x={marks[m]![0] + 9 * z} y={marks[m]![1] - 7 * z} style={{ fontSize: `${13 * z}px` }} fill={i < 2 ? '#0000bf' : '#008c00'}>{vals[m] || '?'}</text></g>)}
        {pts.map((p, i) => <circle data-p={i} cx={p[0]} cy={p[1]} r={5 * z} fill="#e6730055" stroke="#e67300" stroke-width={1.6 * z} style={{ cursor: 'pointer' }} />)}</svg>
    </div><div class="props">
      <b class="lab">The axes</b><div class="calib">{MARKS.map(([m, n], i) => <label>{i < 2 ? 'Bottom' : 'Side'} mark {(i % 2) + 1}<input id={`cal-${m}`} aria-label={n} inputMode="decimal" disabled={!marks[m]} value={vals[m]} onInput={(e) => setVals({ ...vals, [m]: e.currentTarget.value })} /></label>)}</div>
      {unsure && <p class="hint warn">{whichWay(unsure)}</p>}
      {wrong && <p class="hint warn">Those marks don’t make two axes. Each pair needs two different places and two different numbers.</p>}
      <p class="hint">Only for ordinary axes, where the numbers are evenly spaced.</p>
      <div class="row"><button class="linkish" onClick={() => { setMarks({}) }}>Mark the axes again</button></div>
      {solve && <><b class="lab">The points</b><div class="seg">{([['point', 'One by one'], ['curve', 'Follow a line']] as const).map(([k, n]) => <button class={mode === k ? 'on' : ''} aria-pressed={mode === k} onClick={() => setMode(k)}>{n}</button>)}</div>
        <p class="hint">{pts.length ? `${pts.length} so far. The last is (${show(pts.at(-1)!).join(', ')}).` : 'None yet.'}</p>{pts.length > 0 && <button class="linkish" onClick={() => setPts([])}>Clear the points</button>}</>}
      <div class="row"><button class="linkish" onClick={() => setPic(undefined)}>Use a different picture</button></div>
    </div></div>}
  </Modal>
}
