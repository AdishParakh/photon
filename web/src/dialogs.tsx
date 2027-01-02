import { turned } from '../../shared/photo'
import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { api, q } from './api'
import { docs, go, openDoc } from './docs'
import { Icon } from './icons'
import { cite, ensurePackage, equationTex, figureTex, hold, insertBlock, insertInline, labelTarget, parseEquation, parseFigure, parseTable, refer, replaceLines, slug, tableTex, type Figure, type Table } from './insert'
import { kindOf } from './latex'
import { imageUrl } from './live'
import { monaco, themeList } from './monaco'
import { math, renderBlock } from './render'
import { made, packagesFor } from '../../shared/fixes'
import { typedMaths } from '../../shared/handwriting'
import { formatDoc } from '../../shared/format'
import { docFor, findTemplate, style, FAMILIES, familyOf, TEMPLATES, type Template } from '../../shared/ib'
import { BY, CATS, findMore, type Cat } from '../../shared/templates'
import type { More } from '../../shared/college'
import { readGraph } from '../../shared/fit'
import { isDrawing, readDrawing } from '../../shared/draw'
import { DrawForm, PointsForm } from './draw'
import { readWorking } from '../../shared/uncertain'
import { CheckForm, GraphForm, SetupForm } from './tools'
import { DataForm, LiveForm } from './livedata'
import { EquationTabs, PhotoForm } from './photo'
import { bitmap, isHeic } from './picture'
import { RecordForm } from './record'
import { UncertainForm } from './uncertain'
import { UnitsForm } from './unitcheck'
import { bringSources, ZoteroForm } from './zotero'
import { active, attempt, base, build, canEdit, dialog, IMAGE, index, isLocal, me, P, project, root, settings, setSettings, toast } from './state'
import { keys, mac } from './os'

/** `held` means there's work in it, so a stray click outside or Escape doesn't throw it away. */
export function Modal({ title, wide, held, children, foot }: { title: string; wide?: boolean | 'more'; held?: boolean; children: ComponentChildren; foot?: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null), hold = useRef(held)
  hold.current = held
  useLayoutEffect(() => { // at once, or a key pressed straight away would go into the writing behind
    const was = document.activeElement as HTMLElement | null
    const all = [...box.current!.querySelectorAll<HTMLElement>('[autofocus], input:not([type=hidden], [type=file]), textarea, select')].filter((x) => x.offsetParent), first = all.find((x) => x.hasAttribute('autofocus')) ?? all[0]
    ;(first ?? box.current!).focus()
    const key = (e: KeyboardEvent) => {
      if (!box.current) return e.preventDefault() // this key closed the form, and the writing that has the keyboard again mustn't get it too
      if (e.key === 'Escape') { e.preventDefault(); if (!hold.current) dialog.value = undefined }
      if (e.key === 'Tab') {
        const all = [...box.current!.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], math-field')].filter((x) => !(x as HTMLButtonElement).disabled && x.offsetParent)
        const i = all.indexOf(document.activeElement as HTMLElement)
        if (e.shiftKey ? i <= 0 : i === all.length - 1) { e.preventDefault(); all.at(e.shiftKey ? -1 : 0)?.focus() }
      }
    }
    addEventListener('keydown', key)
    return () => { setTimeout(() => removeEventListener('keydown', key)); was?.focus?.() }
  }, [])
  return (
    <div class="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget && !held) dialog.value = undefined }}>
      <div class={`modal${wide ? ' wide' : ''}${wide === 'more' ? ' more' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={box}>
        <header><h2>{title}</h2><button class="icon" aria-label="Close" onClick={() => { dialog.value = undefined }}><Icon n="x" /></button></header>
        <div class="mbody">{children}</div>
        {foot && <footer>{foot}</footer>}
      </div>
    </div>
  )
}
const open = (name: string, more = {}) => { dialog.value = { name, ...more } }
const close = () => { dialog.value = undefined }
const Html = ({ html, cls }: { html: string; cls?: string }) => <div class={cls} dangerouslySetInnerHTML={{ __html: html }} />
const source = () => { const d = dialog.value!, m = active.value && docs.get(active.value)?.model; return d.edit && m ? m.getValueInRange({ startLineNumber: d.edit.from, startColumn: 1, endLineNumber: d.edit.to, endColumn: 1e6 }) : '' }
let working = false
/** For a button that may have to open a file before it can do its job. Pressing it twice does it once, and not at all if the form has been closed meanwhile. */
export const once = (ready: () => Promise<unknown>, job: () => void) => async () => {
  if (working) return
  const d = dialog.value; working = true
  try { await ready(); if (dialog.value === d) job() } catch (e) { toast((e as Error).message, 'error') } finally { working = false }
}

// ---------- figure ----------
export async function upload(files: FileList | File[], into = ''): Promise<string[]> {
  const done: string[] = [], id = project.value!.id, to = P('/upload'), had = project.value!.tree.map((t) => t.path.toLowerCase())
  for (const f of files) {
    const name = f.name.normalize('NFC').replace(/[^\p{L}\p{N}._ -]/gu, '-').replace(/\s+/g, '-')
    let path = into + name
    for (let n = 2; had.includes(path.toLowerCase()); n++) path = into + name.replace(/(\.\w+)?$/, `-${n}$1`)
    if (await attempt(api('PUT', to + q({ path }), f))) { done.push(path); had.push(path.toLowerCase()) }
  }
  if (done.length && project.value?.id === id) { const t = await api('GET', P('/tree')); project.value = { ...project.value!, ...t } }
  return done
}
const here = () => { const r = root.value ?? ''; return r.slice(0, r.lastIndexOf('/') + 1) }
const picsDir = () => (project.value!.tree.some((t) => t.path.startsWith(here() + 'figures/')) ? here() + 'figures/' : here())
/** LaTeX takes PNG, JPG and PDF, and ignores which way up a photo was taken. Turn anything else into something it can use. */
async function usable(f: File): Promise<File | undefined> {
  const jpg = /\.jpe?g$/i.test(f.name)
  if (/\.(png|pdf)$/i.test(f.name) || (jpg && turned(new Uint8Array(await f.slice(0, 200_000).arrayBuffer())) === 1)) return f
  try {
    const b = await bitmap(f), photo = jpg || isHeic(f), c = new OffscreenCanvas(b.width, b.height), type = photo ? 'image/jpeg' : 'image/png'
    c.getContext('2d')!.drawImage(b, 0, 0)
    return new File([await c.convertToBlob({ type, quality: 0.93 })], jpg ? f.name : f.name.replace(/\.\w+$/, '') + (photo ? '.jpg' : '.png'), { type })
  } catch { toast('LaTeX can’t use that kind of picture. Save it as a PNG or JPG, then try again.', 'error') }
}
/** A picture was pasted or dropped into the writing: add it, and offer to put it in as a figure. */
export async function bringPicture(f: File) {
  const u = await usable(/^image\.\w+$/.test(f.name) ? new File([f], f.name.replace('image', 'pasted'), { type: f.type }) : f), [file] = u ? await upload([u], picsDir()) : []
  if (file) dialog.value = { name: 'figure', file }
}
function FigureForm() {
  if (dialog.value!.edit && readGraph(source())) return <GraphForm />
  if (dialog.value!.edit && isDrawing(source())) return readDrawing(source()) ? <DrawForm /> : <TooSpecial what="drawing" />
  const was = useMemo(() => parseFigure(source()), []), edit = dialog.value!.edit
  const dir = root.value?.includes('/') ? root.value.slice(0, root.value.lastIndexOf('/') + 1) : ''
  const images = project.value!.tree.filter((f) => IMAGE.test(f.path) && !/\.svg$|\.webp$|\.gif$/i.test(f.path) && f.path.replace(/\.pdf$/, '.tex') !== root.value)
  const [f, set] = useState<Figure>(was ?? { file: dialog.value!.file ?? '', caption: '', width: 80 })
  const start = useRef(f), [busy, setBusy] = useState(false), pick = useRef<HTMLInputElement>(null)
  if (edit && !was) return <TooSpecial what="figure" />
  const choose = async (files: FileList | null | undefined) => { if (!files?.length) return; setBusy(true); const u = await usable(files[0]), [p] = u ? await upload([u], picsDir()) : []; setBusy(false); if (p) set((x) => ({ ...x, file: p })) }
  const thumb = (p: string) => { const u = imageUrl(p.startsWith(dir) ? p.slice(dir.length) : p); return u && !/\.(pdf|eps)(&|$)/i.test(u) ? <img src={u} alt="" loading="lazy" /> : <span class="ftype">{p.split('.').pop()!.toUpperCase()}</span> }
  const go = once(async () => { await ensurePackage('graphicx') }, () => { const t = figureTex(f); if (edit ? replaceLines(edit.from, edit.to, t) : insertBlock(t)) close() })
  return (
    <Modal wide held={f !== start.current} title={edit ? 'Edit this figure' : 'Insert a figure'} foot={<><button onClick={close}>Cancel</button><button class="main" disabled={!f.file} onClick={go}>{edit ? 'Update figure' : 'Insert figure'}</button></>}>
      <div class="cols">
        <div>
          <label class="lab">Picture</label>
          <div class="drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void choose(e.dataTransfer?.files) }}>
            <button onClick={() => pick.current!.click()} disabled={busy}><Icon n="up" /> {busy ? 'Adding…' : 'Choose from your computer'}</button><span>or drop a PNG, JPG or PDF here</span>
            <input ref={pick} type="file" accept=".png,.jpg,.jpeg,.pdf,.webp,.gif" hidden onChange={(e) => void choose(e.currentTarget.files)} />
          </div>
          {images.length > 0 && <div class="thumbs">{images.slice(0, 200).map((i) => { const on = i.path === f.file || i.path === dir + f.file || i.path.replace(IMAGE, '') === dir + f.file; return <button class={on ? 'on' : ''} aria-pressed={on} title={i.path} onClick={() => set({ ...f, file: i.path })}>{thumb(i.path)}<small>{base(i.path)}</small></button> })}</div>}
        </div>
        <div>
          <label class="lab" for="cap">Caption</label>
          <textarea id="cap" rows={3} value={f.caption} placeholder="What does the picture show?" onInput={(e) => set({ ...f, caption: e.currentTarget.value })} />
          <label class="lab" for="wid">Width: {f.width}% of the {index.value?.twoColumn && !f.wide ? 'column' : 'page'}</label>
          <input id="wid" type="range" min={20} max={100} step={5} value={f.width} onInput={(e) => set({ ...f, width: +e.currentTarget.value })} />
          {index.value?.twoColumn && <label class="tick"><input type="checkbox" checked={f.wide} onChange={(e) => set({ ...f, wide: e.currentTarget.checked })} /> Stretch across both columns</label>}
          <div class="paper small">{f.file ? <div style={{ width: `${f.width}%`, margin: '0 auto' }}>{thumb(f.file)}</div> : <p class="hint">Your picture will appear here.</p>}<div class="cap"><b>Figure:</b> <span dangerouslySetInnerHTML={{ __html: renderBlock(f.caption || 'Describe this figure', { ix: index.value, image: () => undefined }).replace(/<\/?p>/g, '') }} /></div></div>
          {f.file && !edit && /\.(png|jpe?g)$/i.test(f.file) && <button class="linkish" onClick={() => { const p = f.file; dialog.value = { name: 'draw', from: imageUrl(p.startsWith(dir) ? p.slice(dir.length) : p), caption: f.caption } }}>Turn this picture into a drawing you can edit</button>}
          <p class="hint">LaTeX numbers the figure for you and may move it to where it fits best. Use <b>Refer to</b> to mention it in your text.</p>
        </div>
      </div>
    </Modal>
  )
}
const TooSpecial = ({ what }: { what: string }) => (
  <Modal title={`This ${what} is a special one`} foot={<button class="main" onClick={close}>Close</button>}><p>It uses LaTeX features the form doesn’t cover, and opening it here could lose them. You can still change it directly in the code, and the page will follow as you type.</p></Modal>
)

// ---------- table ----------
function TableForm() {
  const edit = dialog.value!.edit, was = useMemo(() => parseTable(source()), [])
  const [t, set] = useState<Table>(was ?? { rows: Array.from({ length: 4 }, () => ['', '', '']), align: ['l', 'c', 'c'], header: true, caption: '' })
  const start = useRef(t)
  if (edit && !was) return <TooSpecial what="table" />
  const cell = (r: number, c: number, v: string) => set({ ...t, rows: t.rows.map((x, i) => (i === r ? x.map((y, j) => (j === c ? v : y)) : x)) })
  const paste = (e: ClipboardEvent, r: number, c: number) => {
    const s = e.clipboardData?.getData('text/plain') ?? ''
    if (!/[\t\n]/.test(s.trim())) return
    e.preventDefault()
    const blank = t.rows.every((x) => x.every((y) => !y.trim())), g = s.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t')), cols = Math.min(20, Math.max(blank ? 1 : t.align.length, c + Math.max(...g.map((x) => x.length)))), n = Math.min(100, Math.max(blank ? 1 : t.rows.length, r + g.length))
    set({ ...t, align: Array.from({ length: cols }, (_, i) => t.align[i] ?? 'c'), rows: Array.from({ length: n }, (_, i) => Array.from({ length: cols }, (_x, j) => g[i - r]?.[j - c]?.trim() ?? t.rows[i]?.[j] ?? '')) })
  }
  const go = once(async () => { if (!t.hline && !(t.plain && !t.header)) await ensurePackage('booktabs') }, () => { const x = tableTex(t); if (edit ? replaceLines(edit.from, edit.to, x) : insertBlock(x)) close() })
  const next = { l: 'c', c: 'r', r: 'l' } as Record<string, string>, word = { l: 'left', c: 'centre', r: 'right' } as Record<string, string>
  return (
    <Modal wide held={t !== start.current} title={edit ? 'Edit this table' : 'Insert a table'} foot={<><button onClick={close}>Cancel</button><button class="main" onClick={go}>{edit ? 'Update table' : 'Insert table'}</button></>}>
      <label class="lab" for="tcap">Caption</label>
      <input id="tcap" value={t.caption} placeholder="What does the table show?" onInput={(e) => set({ ...t, caption: e.currentTarget.value })} />
      <div class="gridwrap"><table class="gridedit"><thead><tr>{t.align.map((a, c) => <th><button title={`Lined up ${word[a]}. Click to change.`} onClick={() => set({ ...t, align: t.align.map((x, i) => (i === c ? next[x] : x)) })}>{word[a]}</button>{t.align.length > 1 && <button aria-label={`Remove column ${c + 1}`} onClick={() => set({ ...t, align: t.align.filter((_, i) => i !== c), rows: t.rows.map((r) => r.filter((_, i) => i !== c)) })}>×</button>}</th>)}</tr></thead>
        <tbody>{t.rows.map((r, i) => <tr class={i === 0 && t.header ? 'head' : ''}>{r.map((v, c) => <td><input aria-label={`Row ${i + 1}, column ${c + 1}`} style={{ textAlign: ({ l: 'left', c: 'center', r: 'right' } as any)[t.align[c]] }} value={v} placeholder={i === 0 && t.header ? 'Heading' : ''} onInput={(e) => cell(i, c, e.currentTarget.value)} onPaste={(e) => paste(e, i, c)} /></td>)}{t.rows.length > 1 && <td class="rm"><button aria-label={`Remove row ${i + 1}`} onClick={() => set({ ...t, rows: t.rows.filter((_, j) => j !== i) })}>×</button></td>}</tr>)}</tbody></table></div>
      <div class="row"><button onClick={() => set({ ...t, rows: [...t.rows, t.align.map(() => '')] })}><Icon n="plus" s={14} /> Row</button><button onClick={() => set({ ...t, align: [...t.align, 'c'], rows: t.rows.map((r) => [...r, '']) })}><Icon n="plus" s={14} /> Column</button>
        <label class="tick"><input type="checkbox" checked={t.header} onChange={(e) => set({ ...t, header: e.currentTarget.checked })} /> First row is a heading</label>{index.value?.twoColumn && <label class="tick"><input type="checkbox" checked={t.wide} onChange={(e) => set({ ...t, wide: e.currentTarget.checked })} /> Stretch across both columns</label>}</div>
      <p class="hint">Copy cells from Excel, Numbers or Google Sheets and paste them into any box: the table grows to fit. Maths works too, like <code>$x^2$</code>.</p>
    </Modal>
  )
}

// ---------- equation ----------
const PAL: Record<string, [string, string][]> = {
  Common: [['\\frac{a}{b}', '\\frac{#@}{#?}'], ['x^{n}', '#@^{#?}'], ['x_{n}', '#@_{#?}'], ['\\sqrt{x}', '\\sqrt{#0}'], ['\\sqrt[n]{x}', '\\sqrt[#?]{#0}'], ['\\left(x\\right)', '\\left(#0\\right)'], ['\\pm', '\\pm'], ['\\times', '\\times'], ['\\cdot', '\\cdot'], ['\\approx', '\\approx'], ['\\neq', '\\neq'], ['\\leq', '\\leq'], ['\\geq', '\\geq'], ['\\infty', '\\infty'], ['\\rightarrow', '\\rightarrow'], ['\\propto', '\\propto']],
  Calculus: [['\\frac{dy}{dx}', '\\frac{d#?}{d#?}'], ['\\frac{\\partial f}{\\partial x}', '\\frac{\\partial #?}{\\partial #?}'], ['\\int x\\,dx', '\\int #0\\,d#?'], ['\\int_{a}^{b}', '\\int_{#?}^{#?} #0\\,d#?'], ['\\sum_{i=1}^{n}', '\\sum_{#?}^{#?} #0'], ['\\prod_{i=1}^{n}', '\\prod_{#?}^{#?} #0'], ['\\lim_{x\\to 0}', '\\lim_{#?\\to #?} #0'], ['\\nabla', '\\nabla'], ['\\Delta x', '\\Delta '], ['\\dot{x}', '\\dot{#0}'], ['\\oint', '\\oint']],
  Greek: 'alpha beta gamma delta epsilon theta lambda mu nu pi rho sigma tau phi chi psi omega eta Gamma Delta Theta Lambda Sigma Phi Psi Omega'.split(' ').map((g) => [`\\${g}`, `\\${g}`]),
  Structures: [['\\vec{v}', '\\vec{#0}'], ['\\hat{x}', '\\hat{#0}'], ['\\bar{x}', '\\bar{#0}'], ['\\left|x\\right|', '\\left|#0\\right|'], ['\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}', '\\begin{pmatrix}#?&#?\\\\#?&#?\\end{pmatrix}'], ['\\begin{cases}a\\\\b\\end{cases}', '\\begin{cases}#?&#?\\\\#?&#?\\end{cases}'], ['\\binom{n}{k}', '\\binom{#?}{#?}'], ['\\log_{b}', '\\log_{#?}'], ['\\sin', '\\sin'], ['\\cos', '\\cos'], ['\\tan', '\\tan'], ['\\ln', '\\ln'], ['e^{x}', 'e^{#?}'], ['\\text{abc}', '\\text{#?}']],
}
const READY: [string, string][] = [['Quadratic formula', 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}'], ['Mean', '\\bar{x} = \\frac{1}{n}\\sum_{i=1}^{n} x_i'], ['Standard deviation', '\\sigma = \\sqrt{\\frac{1}{n}\\sum_{i=1}^{n}\\left(x_i-\\bar{x}\\right)^2}'], ['Percentage uncertainty', '\\frac{\\Delta x}{x} \\times 100\\%'], ['Straight line', 'y = mx + c']]
function EquationForm() { return dialog.value!.edit && readWorking(source()) ? <UncertainForm /> : <EquationBox /> }
function EquationBox() {
  const edit = dialog.value!.edit, { start, photo, others, sure } = dialog.value! as { start?: string; photo?: string; others?: string[]; sure?: boolean }, was = useMemo(() => (start ? { tex: start, numbered: true, label: undefined } : parseEquation(source())), [])
  const [tex, setTex] = useState(was?.tex ?? ''), [num, setNum] = useState(was?.numbered ?? true), [inl, setInl] = useState(!!dialog.value!.inline), [tab, setTab] = useState('Common')
  const host = useRef<HTMLDivElement>(null), field = useRef<any>(null), [visual, setVisual] = useState(true)
  useEffect(() => {
    let gone = false
    void import('mathlive').then(({ MathfieldElement }) => {
      if (gone || !host.current) return
      MathfieldElement.fontsDirectory = null
      MathfieldElement.soundsDirectory = null
      const f = field.current = new MathfieldElement({ mathVirtualKeyboardPolicy: 'manual', smartFence: true } as any)
      f.setAttribute('aria-label', 'Equation')
      f.addEventListener('input', () => setTex(f.getValue('latex')))
      host.current.append(f)
      f.menuItems = []
      // Only show it visually if the visual editor keeps the meaning intact.
      f.setValue(was?.tex ?? '', { silenceNotifications: true })
      if (was && /\\(begin|intertext|SI|qty|si|num)|&/.test(was.tex)) setVisual(false)
      f.focus()
    }).catch((e) => { console.error('visual equation editor', e); setVisual(false) })
    return () => { gone = true }
  }, [])
  if (edit && !was) return <TooSpecial what="equation" />
  const type = (v: string) => { setTex(v); field.current?.setValue(v, { silenceNotifications: true }) }
  const add = (s: string) => { if (visual && field.current) { field.current.insert(s, { focus: true, selectionMode: 'placeholder' }); setTex(field.current.getValue('latex')) } else type(tex + s.replace(/#[@0?]/g, ' ')) }
  const typed = tex.replace(/\\placeholder(\[[^\]]*\])?\{\}/g, ' ').replace(/\\differentialD\s*/g, 'd').replace(/\\exponentialE/g, 'e').replace(/\\imaginaryI/g, 'i').trim(), t = edit ? typed.replace(/\n(?:[ \t]*\n)+/g, '\n') : typedMaths(typed)
  const go = once(async () => {
    if (!inl) await ensurePackage('amsmath')
    // What the equation used before, and what the document makes for itself, works already.
    const src = root.value ? (await openDoc(root.value)).model.getValue() : '', ix = index.value, own = [...Object.keys(ix?.macros ?? {}), ...made(src), ...(edit ? was!.tex.match(/\\[A-Za-z]+/g) ?? [] : [])]
    for (const p of packagesFor(t, own, [...(ix?.packages ?? []), ...(ix?.loaded ?? [])], [...docs.values()].map((d) => d.model.getValue()).join('\n'))) await ensurePackage(p.name, p.line)
  }, () => {
    const x = inl ? '' : equationTex(t, num, was?.label)
    if (inl ? insertInline(`$${t}$`) : edit ? replaceLines(edit.from, edit.to, x) : insertBlock(x)) close()
  })
  return (
    <Modal wide held={!!tex.trim() && (!!start || tex !== (was?.tex ?? ''))} title={edit ? 'Edit this equation' : inl ? 'Maths in a sentence' : 'Insert an equation'} foot={<>{photo && <button class="left" onClick={() => { dialog.value = { name: 'photo', inline: inl, typed: dialog.value!.typed } }}>Back to the photo</button>}<button onClick={close}>Cancel</button><button class="main" disabled={!tex.trim()} onClick={go}>{edit ? 'Update equation' : 'Insert'}</button></>}>
      {photo ? <div class="fromphoto"><img src={photo} alt="Your photo" /><p class={`hint${sure ? '' : ' warn'}`}>{sure ? 'Compare this with the equation below, and correct anything it misread.' : 'Photon wasn’t sure about this one. Compare it carefully with the equation below.'}</p>
        {!!others?.length && <div class="or"><span class="hint">Or is it</span>{[start!, ...others].filter((o) => o !== tex).map((o) => <button class="btn" onClick={() => type(o)} dangerouslySetInnerHTML={{ __html: math(o, false, { image: () => undefined }) }} />)}</div>}</div> : !edit && <EquationTabs on="type" inline={inl} typed={tex} />}
      <div class="seg" role="tablist">{Object.keys(PAL).map((k) => <button role="tab" aria-selected={k === tab} class={k === tab ? 'on' : ''} onClick={() => setTab(k)}>{k}</button>)}</div>
      <div class="pal">{PAL[tab].map(([show, ins]) => <button title={show} onClick={() => add(ins)} dangerouslySetInnerHTML={{ __html: math(show, false, { image: () => undefined }) }} />)}</div>
      <div class="mf" ref={host} hidden={!visual} />
      {visual && <p class="hint">Type as you’d say it: <kbd>/</kbd> makes a fraction, <kbd>^</kbd> a power, <kbd>_</kbd> a subscript, and words like <code>sqrt</code>, <code>pi</code> or <code>sum</code> turn into symbols. Use the arrow keys to move out of a box.</p>}
      <label class="lab" for="etex">The LaTeX it writes for you</label>
      <textarea id="etex" class="mono" rows={2} value={tex} spellcheck={false} onInput={(e) => type(e.currentTarget.value)} />
      <Html cls="paper small eqprev" html={tex.trim() ? math(tex, !inl, { ix: index.value, image: () => undefined }) : '<p class="hint">Your equation will appear here.</p>'} />
      <div class="row">{!edit && <label class="tick"><input type="checkbox" checked={inl} onChange={(e) => { setInl(e.currentTarget.checked); setTimeout(() => field.current?.focus(), 30) }} /> Put it inside a sentence</label>}{!inl && <label class="tick"><input type="checkbox" checked={num} onChange={(e) => { setNum(e.currentTarget.checked); setTimeout(() => field.current?.focus(), 30) }} /> Number it, so you can refer to it</label>}
        {!edit && <select aria-label="Start from a ready-made equation" value="" onChange={(e) => { if (e.currentTarget.value) type(e.currentTarget.value); e.currentTarget.value = '' }}><option value="">Start from a ready-made one…</option>{READY.map(([n, v]) => <option value={v}>{n}</option>)}</select>}</div>
    </Modal>
  )
}

// ---------- refer ----------
const MOST = 60 // drawing hundreds of equations would hold up each letter typed
function ReferForm() {
  const ix = index.value, [find, setFind] = useState(''), [kind, setKind] = useState('All'), [busy, setBusy] = useState(false)
  const all = useMemo(() => [
    ...(ix?.labels ?? []).map((l) => ({ kind: kindOf(l.env), number: l.number, text: l.env ? l.context : ix!.outline.filter((o) => o.file === l.file && o.line <= l.line).at(-1)?.title ?? l.key, key: l.key, file: l.file, line: l.line, target: undefined as any })),
    ...(ix?.targets ?? []).map((t) => ({ kind: t.kind[0].toUpperCase() + t.kind.slice(1), number: t.kind === 'section' ? ix!.outline.find((o) => o.file === t.file && Math.abs(o.line - t.line) < 2)?.number : undefined, text: t.text, key: '', file: t.file, line: t.line, target: t })),
  ].sort((a, b) => ix!.files.indexOf(a.file) - ix!.files.indexOf(b.file) || a.line - b.line), [ix])
  const eq = (s: string) => math(s.replace(/\\(begin|end)\{(equation|gather|multline)\*?\}/g, '').replace(/\{align\*?\}/g, '{aligned}').replace(/\\label\{[^}]*\}/g, ''), false, { ix, image: () => undefined })
  const list = all.filter((x) => (kind === 'All' || x.kind === kind) && `${x.kind} ${x.number ?? ''} ${x.text} ${x.key}`.toLowerCase().includes(find.trim().toLowerCase())).sort((a, b) => +(b.number === find.trim()) - +(a.number === find.trim())) // the one with just that number comes first
  const pick = async (x: (typeof all)[0]) => { setBusy(true); const key = x.key || (await attempt(labelTarget(x.target))); setBusy(false); if (key) { refer(x.kind, key); close() } }
  return (
    <Modal wide title="Refer to something">
      <p class="hint top">Pick a figure, table, equation or section. Its number is filled in for you, and stays right if things move.</p>
      <div class="row"><input autofocus class="grow" placeholder="Search by number, caption or name" aria-label="Search" value={find} onInput={(e) => setFind(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && list[0]) void pick(list[0]) }} />
        <div class="seg">{['All', 'Figure', 'Table', 'Equation', 'Section'].map((k) => <button class={k === kind ? 'on' : ''} aria-pressed={k === kind} onClick={() => setKind(k)}>{k === 'All' ? k : k + 's'}</button>)}</div></div>
      <div class="picks">{list.slice(0, MOST).map((x) => <button disabled={busy} onClick={() => void pick(x)}><b>{x.kind} {x.number}</b><span>{x.kind === 'Equation' ? <Html html={eq(x.text)} /> : <Html html={renderBlock(x.text || x.key, { ix, image: () => undefined })} />}</span></button>)}
        {list.length > MOST && <p class="hint pad">{(list.length - MOST).toLocaleString()} more. Type part of a name or a number to find one.</p>}
        {!list.length && <p class="hint pad">{all.length ? 'Nothing matches that search.' : 'There’s nothing to refer to yet. Insert a figure, table, equation or heading first.'}</p>}</div>
    </Modal>
  )
}

// ---------- cite ----------
const KINDS: Record<string, { name: string; fields: [string, string, boolean?][] }> = {
  article: { name: 'Journal article', fields: [['author', 'Authors', true], ['title', 'Title', true], ['journal', 'Journal', true], ['year', 'Year', true], ['volume', 'Volume'], ['pages', 'Pages'], ['doi', 'DOI']] },
  book: { name: 'Book', fields: [['author', 'Authors', true], ['title', 'Title', true], ['publisher', 'Publisher', true], ['year', 'Year', true], ['edition', 'Edition']] },
  online: { name: 'Website', fields: [['title', 'Page title', true], ['author', 'Author or organisation', true], ['url', 'Web address', true], ['year', 'Year'], ['urldate', 'Date you read it']] },
  misc: { name: 'Something else', fields: [['title', 'Title', true], ['author', 'Author', true], ['year', 'Year'], ['howpublished', 'Where it’s from'], ['url', 'Web address']] },
}
function CiteForm() {
  const ix = index.value, [mode, setMode] = useState<'pick' | 'new' | 'paste'>(ix?.cites.length ? 'pick' : 'new'), [find, setFind] = useState(''), [sel, setSel] = useState<string[]>([]), [inText, setInText] = useState(false)
  const [kind, setKind] = useState('article'), [f, setF] = useState<Record<string, string>>({ urldate: new Date().toISOString().slice(0, 10) }), [raw, setRaw] = useState(''), [find2, setFind2] = useState(''), [busy, setBusy] = useState(false)
  const list = (ix?.cites ?? []).filter((c) => `${c.author} ${c.title} ${c.year} ${c.key}`.toLowerCase().includes(find.toLowerCase()))
  const add = (keys: string[]) => { cite(keys, inText); close() }
  const make = async () => {
    let entry = raw.trim()
    if (mode === 'new') {
      const names = f.author.split(/\s*[;\n]\s*|\s+and\s+/).filter(Boolean), last = names[0].includes(',') ? names[0].split(',')[0] : names[0].trim().split(/\s+/).pop()!
      let key = (slug(last).replace(/-/g, '') || 'source') + (f.year ?? '')
      for (let i = 0; ix?.cites.some((c) => c.key === key); i++) key = key.replace(/[a-z]?$/, '') + String.fromCharCode(97 + i)
      const esc2 = (k: string, v: string) => (/^(url|doi)$/.test(k) ? v : v.replace(/(?<!\\)([&%#_])/g, '\\$1'))
      const org = kind === 'online' && names.length === 1 && names[0].trim().includes(' ') && !names[0].includes(',')
      entry = `@${kind}{${key},\n${KINDS[kind].fields.filter(([k]) => f[k]?.trim()).map(([k]) => `  ${k} = {${k === 'author' ? (org ? `{${esc2(k, names[0])}}` : names.map((n) => esc2(k, n)).join(' and ')) : k === 'pages' ? f[k].replace(/\s*[-–]+\s*/, '--') : esc2(k, f[k].trim())}},`).join('\n')}\n}`
    }
    setBusy(true); const keys = await attempt(bringSources(entry)); setBusy(false)
    if (keys) add(keys)
  }
  const fill = async () => { setBusy(true); const r = await attempt(api('POST', '/api/lookup', { id: find2.trim() })); if (r) { setKind(r.kind); setF({ urldate: f.urldate, ...Object.fromEntries(Object.entries(r.fields as Record<string, string>).filter(([, v]) => v)) }) } setBusy(false) }
  const missing = mode === 'new' ? KINDS[kind].fields.some(([k, , need]) => need && !f[k]?.trim()) : !raw.trim()
  return (
    <Modal wide held={!!raw.trim() || Object.entries(f).some(([k, v]) => k !== 'urldate' && v.trim())} title="Cite a source" foot={<><label class="tick left"><input type="checkbox" checked={inText} onChange={(e) => setInText(e.currentTarget.checked)} /> Name the author in my sentence</label><button onClick={close}>Cancel</button>{mode === 'pick' ? <button class="main" disabled={!sel.length} onClick={() => add(sel)}>Cite{sel.length > 1 ? ` ${sel.length} sources` : ''}</button> : <button class="main" disabled={missing || busy} onClick={() => void make()}>Add and cite</button>}</>}>
      <div class="seg">{([['pick', 'My sources'], ['new', 'Add a new source'], ['paste', 'Paste BibTeX']] as const).map(([k, n]) => <button class={mode === k ? 'on' : ''} aria-pressed={mode === k} onClick={() => setMode(k)}>{n}</button>)}<button aria-pressed={false} onClick={() => open('zotero')}>{isLocal.value ? 'From Zotero' : 'From a file'}</button></div>
      {mode === 'pick' && <><input placeholder="Search by author, title or year" aria-label="Search sources" value={find} onInput={(e) => setFind(e.currentTarget.value)} />
        <div class="picks">{list.map((c) => { const on = sel.includes(c.key); return <button class={on ? 'on' : ''} aria-pressed={on} onDblClick={() => add([c.key])} onClick={() => setSel(on ? sel.filter((k) => k !== c.key) : [...sel, c.key])}><b>{c.type === 'bibitem' ? c.key : `${c.author.split(/ and /).map((a) => a.split(',')[0]).slice(0, 2).join(', ')} ${c.year}`}</b><span>{c.title}<small>{c.journal}</small></span></button> })}{!list.length && <p class="hint pad">{ix?.cites.length ? 'Nothing matches that search.' : 'No sources yet. Add your first one.'}</p>}</div></>}
      {mode === 'new' && <><div class="share fill"><input class="grow" aria-label="DOI, ISBN, arXiv number or web address" placeholder="Paste a DOI, ISBN, arXiv number or web address" value={find2} onInput={(e) => setFind2(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') void fill() }} /><button disabled={!find2.trim() || busy} onClick={() => void fill()}>{busy ? 'Looking…' : 'Fill it in'}</button></div><p class="hint">Or type the details yourself. Check what’s filled in against the source, because records can be wrong.</p></>}
      {mode === 'new' && <div class="form"><label>Type<select value={kind} onChange={(e) => setKind(e.currentTarget.value)}>{Object.entries(KINDS).map(([k, v]) => <option value={k}>{v.name}</option>)}</select></label>{KINDS[kind].fields.map(([k, n, need]) => <label>{n}{need ? '' : ' (optional)'}<input value={f[k] ?? ''} placeholder={k === 'author' ? 'Separate people with ; for example Smith, Jo; Lee, Kim' : ''} onInput={(e) => setF({ ...f, [k]: e.currentTarget.value })} /></label>)}</div>}
      {mode === 'paste' && <><p class="hint top">Google Scholar and most journals have a “Cite” button with a BibTeX option. Paste what it gives you here.</p><textarea class="mono" rows={9} spellcheck={false} value={raw} onInput={(e) => setRaw(e.currentTarget.value)} placeholder={'@article{smith2020,\n  author = {Smith, Jo},\n  title = {…},\n  year = {2020}\n}'} /></>}
    </Modal>
  )
}

// ---------- small ones ----------
const SYMS: Record<string, string> = { Greek: 'alpha beta gamma delta epsilon varepsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega', Relations: 'leq geq neq approx equiv sim simeq propto ll gg in notin subset subseteq perp parallel', Operators: 'times div cdot pm mp ast circ oplus otimes cup cap wedge vee partial nabla sum prod int oint infty angle', Arrows: 'rightarrow leftarrow leftrightarrow Rightarrow Leftarrow Leftrightarrow uparrow downarrow mapsto longrightarrow', Other: 'hbar ell Re Im forall exists emptyset aleph prime degree dagger star ldots cdots vdots' }
function SymbolForm() {
  const [find, setFind] = useState('')
  const put = (s: string) => { insertInline(s === 'degree' ? '\\textdegree{}' : `$\\${s}$`); close() } // inside maths it goes in without the $
  return <Modal title="Insert a symbol"><input autofocus placeholder="Search, for example “arrow” or “alpha”" aria-label="Search symbols" value={find} onInput={(e) => setFind(e.currentTarget.value)} />
    <div class="syms">{Object.entries(SYMS).map(([g, s]) => { const l = s.split(' ').filter((x) => x.toLowerCase().includes(find.toLowerCase()) || g.toLowerCase().includes(find.toLowerCase())); return l.length ? <section><h3>{g}</h3><div class="pal">{l.map((x) => <button title={x} aria-label={x} onClick={() => put(x)} dangerouslySetInnerHTML={{ __html: math(x === 'degree' ? '{}^{\\circ}' : `\\${x}`, false, { image: () => undefined }) }} />)}</div></section> : null })}</div></Modal>
}
function AskForm() {
  const d = dialog.value!, [v, setV] = useState<string>(d.value ?? ''), [busy, setBusy] = useState(false)
  const ok = async () => { if (!v.trim() || busy) return; setBusy(true); try { await d.ok(v.trim()); if (dialog.value === d) close() } catch (e) { toast((e as Error).message, 'error') } setBusy(false) }
  return <Modal title={d.title} foot={<><button onClick={close}>Cancel</button><button class="main" disabled={busy || !v.trim()} onClick={ok}>{d.action}</button></>}><label class="lab" for="ask">{d.label}</label><input id="ask" autofocus value={v} onInput={(e) => setV(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') void ok() }} onFocus={(e) => { const i = v.lastIndexOf('.'), s = v.lastIndexOf('/') + 1; if (d.value) e.currentTarget.setSelectionRange(s, i > s ? i : v.length) }} />{d.hint && <p class="hint">{d.hint}</p>}</Modal>
}
/** For things that need a Photon server, until there is one. */
function SoonForm() { const d = dialog.value!; return <Modal title={d.title} foot={<><button class="left txt" onClick={() => open('share', { own: true })}>I run my own server</button><button class="main" onClick={close}>OK</button></>}><p>{d.text}</p></Modal> }
function ConfirmForm() { const d = dialog.value!; return <Modal title={d.title} foot={<><button onClick={close}>Cancel</button><button class={d.danger ? 'main danger' : 'main'} onClick={() => { close(); void attempt(Promise.resolve(d.ok())) }}>{d.action}</button></>}><p>{d.text}</p>{d.list && <ul class="plain">{d.list.map((x: string) => <li>{x}</li>)}</ul>}</Modal> }

/** Look for a newer Photon because the person asked. */
export async function checkUpdate() {
  const r = await attempt(api('POST', '/api/update'))
  if (!r) return
  me.value = { ...me.value!, update: r.update }; setSettings({ skip: '' })
  if (!r.update) toast(`You have the latest Photon (${r.version}).`)
  else if (r.update.step === 'getting') toast(`Photon ${r.update.version} is downloading. You can go on working, and it says when it’s ready.`)
  else if (r.update.step === 'ready') toast(`Photon ${r.update.version} is ready. It goes in when you quit Photon.`)
}
export function UpdateNote() {
  const u = me.value?.update, [more, setMore] = useState(false)
  if (!u || settings.value.skip === u.version || u.step === 'getting') return null
  const ready = u.step === 'ready'
  const get = (to: string) => { if (window.photon) window.photon.openExternal(to); else window.open(to, '_blank', 'noopener') }
  return <div class="update" role="status"><span>{ready ? <><b>Photon {u.version} is ready.</b> It goes in when you quit Photon, or you can restart now.</> : <><b>Photon {u.version} is out.</b> You have {me.value!.version}.</>}</span><i class="gap" />{u.notes && <button class="txt" aria-expanded={more} onClick={() => setMore(!more)}>What’s new</button>}{ready ? <button class="btn" onClick={() => void attempt(api('POST', '/api/update/restart'))}>Restart now</button> : <button class="btn" onClick={() => { get(u.download ?? u.page); if (u.download) toast(mac ? 'Downloading in your browser. Quit Photon, then drag the new one into Applications.' : 'Downloading in your browser. Quit Photon, then extract the new one and open Photon.exe in it.') }}>Get it</button>}<button class="icon" title={ready ? 'Hide this' : 'Skip this version'} aria-label={ready ? 'Hide this' : 'Skip this version'} onClick={() => setSettings({ skip: u.version })}><Icon n="x" s={14} /></button>{more && <pre>{u.notes}</pre>}</div>
}
function AccountForm() {
  const a = me.value!.account, [f, setF] = useState({ url: '', name: '', password: '', code: '' }), [fresh, setFresh] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [left, setLeft] = useState<{ id: string; name: string }[]>([]), [note, setNote] = useState('')
  const again = async () => { me.value = await api('GET', '/api/me') }
  useEffect(() => { if (a) void api('GET', '/api/projects').then((l) => setLeft(l.filter((p: any) => !p.remote && !p.missing)), () => {}) }, [a?.url])
  const go = async (b: object) => { setBusy(true); setErr(''); try { await api('POST', '/api/account', b); setF({ ...f, password: '', code: '' }); await again() } catch (e) { setErr((e as Error).message) } setBusy(false) }
  const all = async () => { setBusy(true); const bad: string[] = []; for (const [i, p] of left.entries()) { setNote(`Sending ${i + 1} of ${left.length}: ${p.name}`); await api('POST', `/api/p/${p.id}/cloud`).catch((e) => bad.push(e.message)) } setNote(''); setErr(bad.join(' ')); setBusy(false); setLeft((await api('GET', '/api/projects').catch(() => [])).filter((p: any) => !p.remote && !p.missing)); if (!bad.length) toast('Your documents are on their way to your other devices.') }
  const F = ({ k, n, t, p }: { k: keyof typeof f; n: string; t?: string; p?: string }) => <label>{n}<input type={(t ?? 'text') as 'text'} placeholder={p} value={f[k]} onInput={(e) => setF({ ...f, [k]: e.currentTarget.value })} /></label>
  if (a) return <Modal title="Your devices" foot={<><button class="left" disabled={busy} onClick={() => void go({ out: true })}>Sign out</button><button class="main" onClick={close}>Done</button></>}><p>Signed in as <b>{a.name}</b> on {a.url.replace('https://', '')}. Sign in with the same name in Photon on your other computers. Photon for iPhone will join in with a future update.</p>{err && <p class="err">{err}</p>}
    <label class="tick"><input type="checkbox" checked={a.auto} onChange={(e) => void go({ auto: e.currentTarget.checked })} /> Put new documents on all my devices</label>
    {note ? <p class="hint">{note}</p> : left.length > 0 && <><p class="hint">{left.length === 1 ? `“${left[0].name}” is` : `${left.length} documents are`} only on this computer. You can also add them one at a time under Share.</p><button class="btn" disabled={busy} onClick={() => void all()}>Put {left.length === 1 ? 'it' : 'them all'} on my devices</button></>}</Modal>
  return <Modal title={fresh ? 'Create an account' : 'Your documents on all your devices'} foot={<><button class="left txt" onClick={() => setFresh(!fresh)}>{fresh ? 'I already have an account' : 'I have a sign-up code'}</button><button class="main" disabled={busy || !f.url.trim() || !f.name.trim() || !f.password || (fresh && !f.code.trim())} onClick={() => void go({ ...f, code: fresh ? f.code : '' })}>{busy ? 'Signing in…' : fresh ? 'Create account' : 'Sign in'}</button></>}>
    <p class="hint top">Your documents are kept on a Photon server as well as here, so you can work on them from another computer while this one is off. You need the address of a Photon server. Signing in from Photon for iPhone is coming in a future update.</p>{err && <p class="err">{err}</p>}<div class="form">{F({ k: 'url', n: 'Server address', p: 'photon.example.com' })}{F({ k: 'name', n: 'Name' })}{F({ k: 'password', n: 'Password', t: 'password' })}{fresh && F({ k: 'code', n: 'Sign-up code' })}</div></Modal>
}
function ShareForm() {
  const p = project.value!, [data, setData] = useState<any>(), [link, setLink] = useState(''), own = !!dialog.value?.own, hosted = me.value!.mode === 'hosted' || !!p.remote?.account
  const load = () => attempt(api('GET', P('/share')).then(setData))
  useEffect(() => { if (p.role === 'owner') void load() }, [])
  const make = (role: string) => attempt(api('POST', P('/share'), { role }).then(load)), copy = (u: string) => navigator.clipboard.writeText(u).then(() => toast('Link copied.'), () => toast('Couldn’t copy. Select the link and copy it by hand.', 'error'))
  const find = (r: string) => data?.links.find((l: any) => l.role === r)?.url
  return <Modal wide title={`Share “${p.name}”`} foot={<>{data?.links.length > 0 && <button class="left danger" onClick={() => void attempt(api('POST', P('/unshare')).then(load).then(() => toast('Sharing is off. The old links no longer work.')))}>Switch off all links</button>}<button class="main" onClick={close}>Done</button></>}>
    {p.role !== 'owner' ? <p>Only the owner of this project can create share links.</p> : <>
      <p class="hint top">{hosted ? 'Anyone with a link can join, even without an account.' : 'Friends open the link in any browser, or paste it into Photon on their own computer. It works while Photon is open here and they’re on the same network as you.'}</p>
      {([['edit', 'Can edit'], ['view', 'Can only view']] as const).map(([r, n]) => <div class="share"><b>{n}</b>{find(r) ? <><input readOnly value={find(r)} aria-label={`${n} link`} onFocus={(e) => e.currentTarget.select()} /><button onClick={() => void copy(find(r))}>Copy</button></> : <button onClick={() => void make(r)}>Create link</button>}</div>)}
      {!hosted && <p class="hint">On this kind of link, text travels unencrypted, so use a network you trust.{mac ? ' While a project is shared, LaTeX is locked into its folder so nobody can use it to read your other files.' : ' People with the “edit” link could make LaTeX read your other files, so only give it to people you trust.'}</p>}</>}
    {isLocal.value && !p.remote && <><h3>Work together from anywhere</h3>{me.value!.account ? <div class="share"><p class="hint grow">Put this document in your account. It opens on your other devices, and links work over the internet even while this computer is off.</p><button onClick={() => void attempt(api('POST', P('/cloud')).then(async () => { project.value = { ...project.value!, ...(await api('GET', P())) }; await load(); toast('It’s on its way to your other devices.') }))}>Put it on all my devices</button></div> : own ? <><p class="hint top">If you have a Photon server, create an <b>empty</b> project on it, copy its “Can edit” link and paste it here. This folder is sent up and stays in step, even after working offline.</p><div class="share"><input class="grow" placeholder="https://your-server/j/…" aria-label="Server project link" value={link} onInput={(e) => setLink(e.currentTarget.value)} /><button disabled={!link.trim()} onClick={() => void attempt(api('POST', '/api/join-remote', { link, projectId: p.id }).then(() => { toast('Connected. Sending your files now.'); close(); location.reload() }))}>Connect</button></div></> : <div class="share"><p class="hint grow">Share over the internet, even while this computer is asleep.</p><button onClick={() => open('account')}>Sign in</button><button class="txt" onClick={() => open('share', { own: true })}>Use a server link</button></div>}</>}
    {p.remote && <><h3>Connected</h3><p>{p.remote.account ? 'This document is on all your devices, by way of ' : 'This folder stays in step with a project on '}<b>{p.remote.url}</b>.</p>{p.remote.note && <p class="hint">{p.remote.note}</p>}<button onClick={() => void attempt(api('POST', P('/unlink-remote')).then(() => location.reload()))}>Disconnect and keep my copy</button></>}
  </Modal>
}
function OverleafForm() {
  const p = project.value!, o = p.overleaf, [url, setUrl] = useState(o?.url ?? ''), [token, setToken] = useState(''), [busy, setBusy] = useState(false), [clash, setClash] = useState<string[] | undefined>(o?.conflicts), [err, setErr] = useState(o?.error ?? '')
  const run = async (b: object) => {
    setBusy(true); setErr('')
    try {
      const r = await api('POST', P('/overleaf'), b)
      if (r.status === 'conflict') setClash(r.conflicts)
      else if (r.status) { setClash(undefined); toast(`In step with Overleaf. ${r.pulled} file${r.pulled === 1 ? '' : 's'} came in, ${r.pushed} went out.`); close() }
      project.value = { ...project.value!, ...(await api('GET', P())) }
    } catch (e) { setErr((e as Error).message) }
    setToken(''); setBusy(false)
  }
  return <Modal wide title="Sync with Overleaf" foot={<>{o && <button class="left" onClick={() => void run({ unlink: true }).then(close)}>Unlink</button>}<button onClick={close}>Close</button>{o ? <button class="main" disabled={busy} onClick={() => void run({})}>{busy ? 'Syncing…' : 'Sync now'}</button> : <button class="main" disabled={busy || !url.trim()} onClick={() => void run({ url, token })}>{busy ? 'Connecting…' : 'Connect and sync'}</button>}</>}>
    {err && <p class="err">{err}</p>}
    {clash ? <><p><b>You and a friend changed the same lines.</b> Pick whose version of those lines to keep. Changes elsewhere are merged either way, and the replaced version stays in History.</p><ul class="plain">{clash.map((c) => <li>{c}</li>)}</ul><div class="row"><button class="main" disabled={busy} onClick={() => void run({ ...(o ? {} : { url }), prefer: 'mine' })}>Keep my lines</button><button disabled={busy} onClick={() => void run({ ...(o ? {} : { url }), prefer: 'theirs' })}>Keep Overleaf’s lines</button></div></>
      : <><p class="hint top">Friends stay on Overleaf while you work here. Changes swap in batches rather than letter by letter. Overleaf’s Git access may need a paid plan on the project owner’s account.</p>
        {!o && <div class="form"><label>Overleaf project address<input value={url} placeholder="https://www.overleaf.com/project/…" onInput={(e) => setUrl(e.currentTarget.value)} /></label><label>Git token (from Overleaf, Account settings)<input type="password" autocomplete="off" value={token} placeholder="Leave empty if this computer already has it" onInput={(e) => setToken(e.currentTarget.value)} /></label></div>}
        {!o && <p class="hint">The token goes into {mac ? 'your Mac’s keychain' : 'Windows’ own password store'}, not into Photon’s files. If both sides already have files, they’re combined.</p>}
        {o && <><p>Linked to <b>{o.url}</b>.{o.lastSync ? ` Last synced ${new Date(o.lastSync).toLocaleString()}.` : ''}</p><label class="tick"><input type="checkbox" checked={o.auto} onChange={(e) => void run({ auto: e.currentTarget.checked })} /> Sync by itself every minute while this project is open</label></>}</>}
  </Modal>
}
function SettingsForm() {
  const s = settings.value, p = project.value, [py, setPy] = useState(p?.python?.[0] ?? '')
  return <Modal title="Settings" foot={<button class="main" onClick={close}>Done</button>}><div class="form">
    <label>Theme<select value={s.theme} onChange={(e) => setSettings({ theme: e.currentTarget.value })}>{themeList.map((t) => <option value={t.id}>{t.name}</option>)}</select></label>
    <label>Text size in the editor<input type="number" min={9} max={28} value={s.fontSize} onChange={(e) => setSettings({ fontSize: Math.min(28, Math.max(9, +e.currentTarget.value || 13)) })} /></label>
    <label>Spelling<select value={s.spell} onChange={(e) => setSettings({ spell: e.currentTarget.value })}><option value="en">English (US)</option><option value="en-gb">English (UK)</option><option value="off">Off</option></select></label>
    {isLocal.value && <label>Your name, as friends see it<input value={s.displayName} onChange={(e) => setSettings({ displayName: e.currentTarget.value.trim().slice(0, 40) })} /></label>}
    {p?.python && <label>Python<input list="pys" value={py} onInput={(e) => setPy(e.currentTarget.value)} onChange={(e) => void attempt(api('POST', P('/python'), { interpreter: e.currentTarget.value }).then((r) => { project.value = { ...project.value!, python: r.interpreters }; toast('Python changed for this project.') }))} /><datalist id="pys">{p.python.map((x) => <option value={x} />)}</datalist></label>}
  </div>
    <label class="tick"><input type="checkbox" checked={s.live} onChange={(e) => setSettings({ live: e.currentTarget.checked })} /> Redraw what I’m typing on the page straight away</label>
    <label class="tick"><input type="checkbox" checked={s.follow} onChange={(e) => setSettings({ follow: e.currentTarget.checked })} /> Scroll the page to follow my typing</label>
    {me.value!.mode === 'desktop' && isLocal.value && <label class="tick"><input type="checkbox" checked={s.savePdf} onChange={(e) => setSettings({ savePdf: e.currentTarget.checked })} /> Keep an up-to-date PDF next to the .tex file</label>}
    {isLocal.value && me.value!.version && <><label class="tick"><input type="checkbox" checked={s.updates} onChange={(e) => setSettings({ updates: e.currentTarget.checked })} /> Keep Photon up to date by itself</label><p class="hint">You have Photon {me.value!.version}. <button class="txt" onClick={() => void checkUpdate()}>Check now</button>{s.updates && ' New versions download quietly and go in when you quit.'}</p></>}
    {me.value!.ownTex && <p><button class="btn" onClick={() => { dialog.value = { name: 'setup', need: 'tex' } }}>Reinstall LaTeX</button></p>}
    <p class="hint">Photon is built with other people’s free software. <button class="txt" onClick={() => { dialog.value = { name: 'thanks' } }}>See what, and its licences</button></p>
  </Modal>
}
function ThanksForm() {
  const [t, setT] = useState('')
  useEffect(() => { void attempt(fetch('/notices.txt').then(async (r) => { const s = await r.text(); if (!r.ok || s.startsWith('<')) throw new Error('This copy of Photon was built without the list.'); setT(s) })) }, [])
  return <Modal wide title="Software in Photon" foot={<button class="main" onClick={close}>Done</button>}><pre class="thanks" tabIndex={0} aria-label="Licences">{t}</pre></Modal>
}
function HistoryForm() {
  const [path] = useState(active.value!), [list, setList] = useState<number[]>([]), [at, setAt] = useState<number>(), [got, setGot] = useState<{ at: number; text: string }>()
  const text = got && got.at === at ? got.text : undefined
  useEffect(() => { void attempt(api('GET', P('/history') + q({ path })).then(setList)) }, [])
  const show = (t: number) => { setAt(t); void attempt(api('GET', P('/history') + q({ path, at: t })).then((r) => setGot({ at: t, text: r.text }))) }
  const back = () => { const d = docs.get(path); if (!d || text === undefined) return; d.undo.stopCapturing(); d.model.pushEditOperations([], [{ range: d.model.getFullModelRange(), text }], () => null); toast('Restored. Undo brings back what you had.'); close() }
  return <Modal wide title={`History of ${base(path)}`} foot={<><button onClick={close}>Close</button><button class="main" disabled={text === undefined || docs.get(path)?.readOnly} onClick={back}>Restore this version</button></>}>{list.length ? <div class="hist"><div class="picks">{list.map((t) => <button class={t === at ? 'on' : ''} onClick={() => show(t)}>{new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</button>)}</div><pre>{at ? text ?? 'Loading…' : 'Pick a time to see the file as it was.'}</pre></div> : <p>There are no earlier versions yet. Photon saves one every few minutes while you’re writing.</p>}</Modal>
}
function KeysForm() {
  const K: [string, string][] = [['⌘B  ⌘I  ⌘U', 'Bold, italic, underline'], ['⌘E', 'Insert an equation'], ['⌘⇧R', 'Refer to something'], ['⌘⇧C', 'Cite a source'], ['⌘P', 'Open a file by name'], ['⌘⇧F', 'Search the whole project'], ['⌘/', 'Turn lines into comments and back'], ['⌘⌥J', 'Show this line on the page'], ['⌘⌥B', 'Rebuild from scratch'], ['⇧⌥F', 'Tidy the code (latexindent)'], ['⌘.', 'Fix a spelling'], ['Double-click the page', 'Jump to the code for it'], ['⌘-click a reference', 'Jump to what it points to'], ['@a, @b, @D …', 'Greek letters: α, β, Δ …'], ['F1', 'Every editor command']]
  return <Modal title="Keyboard shortcuts" foot={<button class="main" onClick={close}>Done</button>}><dl class="keys">{K.map(([k, v]) => <><dt><kbd>{keys(k)}</kbd></dt><dd>{v}</dd></>)}</dl></Modal>
}
function QuickOpen() {
  const [f, setF] = useState(''), [i, setI] = useState(0)
  const fuzzy = (p: string) => { let k = 0; const l = p.toLowerCase(); for (const c of f.toLowerCase()) { k = l.indexOf(c, k) + 1; if (!k) return false } return true }
  const list = project.value!.tree.filter((t) => fuzzy(t.path)).sort((a, b) => +base(b.path).toLowerCase().includes(f.toLowerCase()) - +base(a.path).toLowerCase().includes(f.toLowerCase())).slice(0, 40)
  const open = (p: string) => { close(); dialog.peek(); void import('./sidebar').then((m) => m.openFile(p)) }
  return <Modal title="Open a file"><input autofocus aria-label="File name" placeholder="Type part of the name" value={f} onInput={(e) => { setF(e.currentTarget.value); setI(0) }} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(i + 1, list.length - 1)) } if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(0, i - 1)) } if (e.key === 'Enter' && list[i]) open(list[i].path) }} /><div class="picks slim">{list.map((t, k) => <button class={k === i ? 'on' : ''} onClick={() => open(t.path)}><span>{base(t.path)}<small>{t.path}</small></span></button>)}</div></Modal>
}
const span = (t: Template) => t.pages ? `${t.pages[0]} to ${t.pages[1]} pages` : t.docs.length > 1 && t.docs.every((d) => d.limit === t.docs[0].limit) ? `${t.docs.length} × ${t.docs[0].limit} words` : t.docs.length > 1 ? `${t.docs.length} parts` : t.docs[0].limit ? `${t.docs[0].limit.toLocaleString()} words` : ''
const FROM = { ib: 'Checked against an IB publication', schools: 'Checked against school sites, not the IB’s own guide', unsure: 'Not confirmed. Check this one with your teacher' }
type Pick = { kind?: string; id?: string }
const IBKINDS = [['ia', 'IA'], ['ee', 'Extended essay'], ['core', 'TOK and HL essay']] as const
/** The IB part: one card for each kind of document, then the subject. */
function IbPicker({ kind, id, set }: { kind: string; id: string; set: (x: Pick) => void }) {
  const t = findTemplate(id), fam = familyOf(id), list = FAMILIES.filter((f) => f.kind === kind), groups = [...new Set(list.map((f) => f.group))]
  return <>
    <div class="seg sub">{IBKINDS.map(([k, n]) => <button class={k === kind ? 'on' : ''} aria-pressed={k === kind} onClick={() => set({ kind: k, id: '' })}>{n}</button>)}</div>
    <div class="picks">{groups.map((g) => <section><h3>{g}</h3>{list.filter((f) => f.group === g).map((f) => <button class={f === fam ? 'on' : ''} aria-pressed={f === fam} onClick={() => { if (f !== fam) set({ id: f.ids[0] }) }}><b>{f.name}</b><small>{f.ids.length > 1 ? `${f.ids.length} ${f.name === 'History' || /anthro/.test(f.name) ? 'versions' : f.name === 'HL essay' || f.name === 'Mathematics' ? 'courses' : 'subjects'}` : span(findTemplate(f.ids[0])!)}</small></button>)}</section>)}</div>
    {fam && fam.ids.length > 1 && <label class="opt">Which one<select value={id} onChange={(e) => set({ id: e.currentTarget.value })}>{fam.ids.map((x) => <option value={x}>{findTemplate(x)!.subject}</option>)}</select><small>{span(t!)}</small></label>}
    {t && <p class={t.from === 'unsure' ? 'hint warn' : 'hint'}><b>{t.task}{t.guide ? `, ${t.guide.toLowerCase()}` : ''}.</b> {FROM[t.from]}.</p>}
  </>
}
function NewForm() {
  const bring = !!dialog.value?.bring, quick = findMore(dialog.value?.pick ?? ''), [cat, setCat] = useState<string>(bring ? '' : quick ? CATS.find(([c]) => BY[c].includes(quick))![0] : 'general'), [kind, setKind] = useState('ia'), [id, setId] = useState(quick?.id ?? ''), [opt, setOpt] = useState(quick?.options?.[1][0][0] ?? ''), [name, setName] = useState(quick?.name ?? ''), [own, setOwn] = useState(false), [busy, setBusy] = useState(''), [find, setFind] = useState('')
  const [link, setLink] = useState(''), [got, setGot] = useState<{ id: string; title: string; count: Record<string, number>; notes: string[] }>(), pick = useRef<HTMLInputElement>(null)
  const t = cat === 'ib' ? findTemplate(id) : undefined, m = cat && cat !== 'ib' ? findMore(id) : undefined, word = find.trim().toLowerCase()
  const usable = (c: Cat) => BY[c].filter((x) => !bring || x.takes), cats = [...CATS.filter(([c]) => usable(c).length), ['ib', 'IB'], ['', bring ? 'Plain' : 'Blank']] as [string, string][]
  const suggest = (n: string) => { if (!own) setName(n) }
  const ibName = (x?: Template) => x ? (x.kind === 'core' ? x.subject.replace(':', ',') : `${x.subject.replace(/:.*/, '')} ${x.kind === 'ia' ? 'IA' : 'EE'}`) : ''
  const go = (c: string) => { setCat(c); setId(''); setFind(''); suggest('') }
  const choose = (x: More, c: string) => { setCat(c); setId(x.id); setOpt(x.options?.[1][0][0] ?? ''); suggest(x.name) }
  const setIb = (x: Pick) => { if (x.kind !== undefined) setKind(x.kind); if (x.id !== undefined) { setId(x.id); suggest(ibName(findTemplate(x.id))) } }
  const [said, setSaid] = useState(''), shut = useRef(false)
  useEffect(() => () => { shut.current = true }, [])
  const fetchDoc = async (f?: File) => {
    setBusy('read'); setSaid('Reading the document…'); setGot(undefined)
    const r = await attempt(!f ? api('POST', '/api/import?link', { link: link.trim() }) : /\.pdf$/i.test(f.name) || f.type === 'application/pdf' ? import('./pdfin').then((p) => p.bringPdf(f, setSaid, () => shut.current)) : api('POST', '/api/import', f))
    if (r) setGot(r)
    setBusy('')
  }
  const ready = !!name.trim() && (!cat || !!t || !!m) && (!bring || !!got) && !busy
  const ok = async () => { if (!ready) return; setBusy('make'); try { const p = await api('POST', '/api/projects', { name: name.trim(), template: cat ? id : undefined, option: m ? opt : undefined, import: got?.id }); close(); location.hash = `/p/${p.id}`; if (got) open('brought', { notes: got.notes, count: got.count }) } catch (e) { toast((e as Error).message, 'error') } setBusy('') }
  const card = (x: More, c: string) => <button class={x === m ? 'on tall' : 'tall'} aria-pressed={x === m} onClick={() => choose(x, c)}><b>{x.name}</b><small>{x.about}</small></button>
  // A search looks through every tab, options and IB subjects included.
  const hits = word ? CATS.map(([c, n]) => [c, n, usable(c).filter((x) => `${x.name} ${x.about} ${x.group} ${x.options?.[1].map((o) => o[1]).join(' ') ?? ''}`.toLowerCase().includes(word))] as const).filter(([, , l]) => l.length) : [], ibHits = word ? TEMPLATES.filter((x) => `ib ${ibName(x)} ${x.subject}`.toLowerCase().includes(word)) : []
  return <Modal wide title={bring ? 'Bring in a document' : 'New document'} foot={<>{!ready && !busy && !!name.trim() && <span class="left hint" role="status">{bring && !got ? 'Get your document first, at the top.' : `Now pick what it is, or ${bring ? 'Plain' : 'Blank'}.`}</span>}<button onClick={close}>Cancel</button><button class="main" disabled={!ready} onClick={ok}>{busy === 'make' ? 'Creating…' : 'Create'}</button></>}>
    {bring && <><label class="lab" for="gdoc">Google Docs link</label><div class="share"><input id="gdoc" class="grow" value={link} placeholder="https://docs.google.com/document/d/…" onInput={(e) => setLink(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && link.trim()) void fetchDoc() }} /><button disabled={!link.trim() || !!busy} onClick={() => void fetchDoc()}>Get it</button><button disabled={!!busy} onClick={() => pick.current!.click()}>Choose a file</button><input ref={pick} type="file" hidden accept=".docx,.pdf" onChange={(e) => { const f = e.currentTarget.files?.[0]; if (f) void fetchDoc(f); e.currentTarget.value = '' }} /></div>
      {busy === 'read' ? <p class="hint">{said}</p> : got ? <p class="hint good">Ready: {found(got.count)}{got.title ? `, from “${got.title}”` : ''}. Now pick what it is.</p> : <p class="hint">A file can be Word (.docx) or PDF. If you have both, choose Word: a PDF loses the code for equations, so those come in as pictures. For a Google Docs link, set sharing to “Anyone with the link”, or download it as Word and choose that file. Your original isn’t changed.</p>}</>}
    <div class="pickbar"><div class="seg">{cats.map(([c, n]) => <button class={c === cat && !word ? 'on' : ''} aria-pressed={c === cat} onClick={() => go(c)}>{n}</button>)}</div><input type="search" placeholder="Find a template" aria-label="Find a template" value={find} onInput={(e) => { setFind(e.currentTarget.value); setId(''); suggest('') }} /></div>
    {word ? <div class="picks">{hits.map(([c, n, l]) => <section><h3>{n}</h3>{l.map((x) => card(x, c))}</section>)}{ibHits.length > 0 && <section><h3>IB</h3>{ibHits.map((x) => <button class={x === t ? 'on' : ''} aria-pressed={x === t} onClick={() => { setCat('ib'); setIb({ kind: x.kind, id: x.id }) }}><b>{ibName(x)}</b><small>{span(x)}</small></button>)}</section>}{!hits.length && !ibHits.length && <p class="hint">Nothing matches that. Try a journal, a subject, or a word such as letter.</p>}</div>
      : cat === 'ib' ? <IbPicker {...{ kind, id, set: setIb }} />
      : cat ? <div class="picks">{[...new Set(usable(cat as Cat).map((x) => x.group))].map((g) => <section><h3>{g}</h3>{usable(cat as Cat).filter((x) => x.group === g).map((x) => card(x, cat))}</section>)}</div>
      : <p class="hint top">{bring ? 'A plain layout with your title and text.' : 'A plain page with a title and one heading, for anything else.'}</p>}
    {m?.options && <label class="opt">{m.options[0]}<select value={opt} onChange={(e) => setOpt(e.currentTarget.value)}>{m.options[1].map(([o, n]) => <option value={o}>{n}</option>)}</select></label>}
    {m && <ul class="plain">{m.rules.map((x) => <li>{x}</li>)}</ul>}
    <label class="lab" for="newname">Name</label><input id="newname" value={name} onInput={(e) => { setName(e.currentTarget.value); setOwn(!!e.currentTarget.value) }} onKeyDown={(e) => { if (e.key === 'Enter') void ok() }} />{isLocal.value && <p class="hint">It’s saved in Documents, in a folder called Photon Documents.</p>}
  </Modal>
}
const found = (c: Record<string, number>) => { const l = [`${c.words.toLocaleString()} words`, ...([['equations', 'equation'], ['figures', 'figure'], ['tables', 'table'], ['footnotes', 'footnote']] as const).filter(([k]) => c[k]).map(([k, n]) => `${c[k]} ${n}${c[k] === 1 ? '' : 's'}`)]; return l.length < 2 ? l[0] : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` }
function BroughtForm() { const d = dialog.value!; return <Modal title="Your document is in" foot={<button class="main" onClick={close}>Start checking</button>}><p>Photon brought over {found(d.count)}. Read it through once beside the original, equations first.</p>{d.notes.length > 0 && <><h3>Worth checking</h3><ul class="plain">{d.notes.map((x: string) => <li>{x}</li>)}</ul></>}</Modal> }

/** Give a document that already exists the layout of an IA or EE. */
function FormatForm() {
  const now = findTemplate(build.value?.template), [kind, setKind] = useState<string>(now?.kind ?? 'ia'), [id, setId] = useState(now?.id ?? ''), [add, setAdd] = useState(false), [src, setSrc] = useState<string>(), [busy, setBusy] = useState(false)
  const file = root.value!, t = findTemplate(id)
  useEffect(() => { void openDoc(file).then((d) => setSrc(d.model.getValue())) }, [])
  const plan = useMemo(() => {
    if (!t || src === undefined) return
    try { return { ok: formatDoc(src, t, { name: project.value!.name, loaded: [...(index.value?.packages ?? []), ...(index.value?.loaded ?? [])], headings: index.value?.outline.map((o) => o.title), addMissing: add, file, words: build.value?.words ? counted(build.value, t) : undefined }) } } catch (e) { return { no: (e as Error).message } }
  }, [src, id, add, build.value?.words])
  const apply = async () => {
    if (!plan?.ok || !t) return
    setBusy(true)
    const d = await openDoc(file), was = d.model.getValue()
    if (was !== src) { setSrc(was); setBusy(false); return toast('The document changed just now. Look over the list again, then apply.') }
    const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/') + 1) : ''
    if (await attempt(api('PUT', P('/upload') + q({ path: dir + 'ibstyle.sty' }), new Blob([style(t)])))) {
      // Change only the parts that differ, so nobody else's cursor jumps, and leave one step to undo.
      const cut = (s: string) => s.search(/\\begin\s*\{document\}/), a = cut(was), b = cut(plan.ok.text), edits = [[was.slice(0, a), plan.ok.text.slice(0, b), 0], [was.slice(a), plan.ok.text.slice(b), a]] as const
      d.undo.stopCapturing()
      d.model.applyEdits(edits.flatMap(([x, y, at]) => {
        if (x === y) return []
        let i = 0, j = 0
        while (i < x.length && x[i] === y[i]) i++
        while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++
        return [{ range: monaco.Range.fromPositions(d.model.getPositionAt(at + i), d.model.getPositionAt(at + x.length - j)), text: y.slice(i, y.length - j) }]
      }))
      d.undo.stopCapturing()
      close(); go(file, 1); toast(`Formatted as ${t.kind === 'ee' ? 'an extended essay' : t.task.toLowerCase()}. Undo puts it back.`)
    }
    setBusy(false)
  }
  const o = plan?.ok
  return <Modal wide title="Format as IB work" foot={<><button onClick={close}>Cancel</button><button class="main" disabled={!o || busy} onClick={() => void apply()}>Format this document</button></>}>
    <IbPicker {...{ kind, id, set: (x) => { if (x.kind !== undefined) setKind(x.kind); if (x.id !== undefined) setId(x.id) } }} />
    {plan?.no && <p class="hint warn">{plan.no}</p>}
    {!t && <p class="hint">Pick a subject to see what will change. Your writing stays as it is, and you can undo it.</p>}
    {o && <div class="plan"><div><h3>What changes</h3><ul class="plain">{o.done.map((x) => <li>{x}</li>)}</ul></div><div><h3>For you to check</h3>{o.check.length ? <ul class="plain">{o.check.map((x) => <li>{x}</li>)}</ul> : <p class="hint">Nothing.</p>}{o.missing.length > 0 || add ? <label class="check"><input type="checkbox" checked={add} onChange={(e) => setAdd(e.currentTarget.checked)} /> Add headings for parts it doesn’t seem to have: {o.missing.join(', ')}</label> : null}</div></div>}
  </Modal>
}
/** What the marker looks for, and how the length compares. */
function RulesForm() {
  const b = build.value, t = findTemplate(b?.template)
  if (!t || !b) return null
  const d = docFor(t, b.root), n = counted(b, t), sum = t.criteria.reduce((a, c) => a + c[1], 0)
  const write = async () => {
    const f = await openDoc(b.root), m = /\\newcommand\{\\ibwordtotal\}\{([^}]*)\}/.exec(f.model.getValue())
    if (!m) return toast('The word count line isn’t in this document any more.', 'error')
    const at = m.index + m[0].length - 1 - m[1].length
    f.model.applyEdits([{ range: monaco.Range.fromPositions(f.model.getPositionAt(at), f.model.getPositionAt(at + m[1].length)), text: String(n) }]); toast(`Word count set to ${n.toLocaleString()}.`)
  }
  return <Modal title={`${t.subject}: ${t.task.toLowerCase()}`} foot={<>{canEdit.value && t.fields.some((f) => f[1] === 'wordtotal') && b.words && <button class="left" onClick={() => void attempt(write())}>Write {n.toLocaleString()} on the page</button>}<button class="main" onClick={close}>Done</button></>}>
    {d.limit && !b.words ? <p>Counting the words…</p> : d.limit ? <p><b>{n.toLocaleString()}</b> of {d.min ? `${d.min.toLocaleString()} to ` : 'at most '}{d.limit.toLocaleString()} words{d.label ? ` in ${d.label}` : ''}.{n > d.limit ? ` That’s ${(n - d.limit).toLocaleString()} over.` : ''}</p> : t.pages && <p><b>{b.pages}</b> pages. {t.pages[0]} to {t.pages[1]} is the usual range.</p>}
    {b.words && <p class="hint"><b>How Photon got this number:</b> {b.words.text.toLocaleString()} words in your paragraphs, lists and quotations{t.headers ? `, plus ${b.words.headers.toLocaleString()} in headings` : `. The ${b.words.headers.toLocaleString()} in headings are left out`}. It also leaves out {b.words.other.toLocaleString()} in captions and footnotes, and everything in the title page, contents, tables, equations, citations, code, grey notes and bibliography. An appendix is counted unless you put <code>%TC:ignore</code> on the line before it and <code>%TC:endignore</code> after it.</p>}
    {t.notCounted && <p class="hint"><b>The IB doesn’t count:</b> {t.notCounted}</p>}
    {t.criteria.length > 0 && <><h3>How it’s marked</h3><table class="crit">{t.criteria.map(([c, m]) => <tr><td>{c}</td><td>{m}</td></tr>)}{!/economics/.test(t.id) && <tr><th>Total</th><th>{sum}</th></tr>}</table>{t.id === 'ia-economics' && <p class="hint">45 marks in all: 14 for each commentary, and 3 for the rubric.</p>}</>}
    <h3>Rules to keep</h3><ul class="plain">{t.rules.map((x) => <li>{x}</li>)}</ul>
    <p class={t.from === 'unsure' ? 'hint warn' : 'hint'}>{FROM[t.from]}{t.guide ? ` (${t.guide.toLowerCase()})` : ''}. {t.note} Your teacher and the current guide have the last word.</p>
  </Modal>
}
export const counted = (b: { words?: { text: number; headers: number } }, t: Template) => (b.words?.text ?? 0) + (t.headers ? b.words?.headers ?? 0 : 0)

export function Dialogs() {
  const F = { figure: FigureForm, table: TableForm, equation: EquationForm, refer: ReferForm, cite: CiteForm, symbol: SymbolForm, ask: AskForm, confirm: ConfirmForm, share: ShareForm, account: AccountForm, overleaf: OverleafForm, settings: SettingsForm, thanks: ThanksForm, history: HistoryForm, record: RecordForm, keys: KeysForm, new: NewForm, rules: RulesForm, soon: SoonForm, format: FormatForm, graph: GraphForm, uncertain: UncertainForm, live: LiveForm, data: DataForm, photo: PhotoForm, draw: DrawForm, points: PointsForm, check: CheckForm, units: UnitsForm, setup: SetupForm, zotero: ZoteroForm, brought: BroughtForm, open: QuickOpen }[dialog.value?.name ?? '']
  const edit = dialog.value?.edit
  useMemo(() => hold(edit), [edit])
  return F ? <F key={`${dialog.value!.name} ${dialog.value!.file ?? ''}`} /> : null
}
