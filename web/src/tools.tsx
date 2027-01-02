import { signal } from '@preact/signals'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { BY, CATS } from '../../shared/templates'
import { TEMPLATES } from '../../shared/ib'
import { countWords, bodyOf, paragraphs, toText } from '../../shared/text'
import type { Finding, Report } from '../../shared/check'
import { equation, fit, gradients, graphTex, parseData, plusMinus, range, readGraph, withUncertainty, type Graph, type Kind } from '../../shared/fit'
import { fromGraph } from '../../shared/livedata'
import { api, q } from './api'
import { Modal, once } from './dialogs'
import { GraphTabs } from './draw'
import { docs, editor, go } from './docs'
import { ensurePackage, insertBlock, replaceLines, safe, uniqueLabel } from './insert'
import { monaco } from './monaco'
import { math } from './render'
import { active, attempt, base, dialog, me, P, project, root, toast } from './state'
import { mac } from './os'

const close = () => { dialog.value = undefined }

// ---------- graph ----------
import './graph.css'
import { nameTex, toTex } from '../../shared/expr'
import { whichWay } from '../../shared/uncertain'
import { read, restName, restRange, show, trail, verdict, work, type Fit } from '../../shared/fit'
export const FITS: [Kind, string][] = [['linear', 'Straight line'], ['quadratic', 'Quadratic curve'], ['power', 'Power law'], ['exponential', 'Exponential curve'], ['sine', 'Sine wave'], ['custom', 'My own formula'], ['none', 'No line, only points']]
export const Maths = ({ t }: { t: string }) => <span dangerouslySetInnerHTML={{ __html: math(t, false, { image: () => undefined }) }} />
export function GraphForm() {
  const edit = dialog.value!.edit as { from: number; to: number } | undefined
  const was = useMemo(() => { const m = edit && active.value && docs.get(active.value)?.model; return m ? readGraph(m.getValueInRange({ startLineNumber: edit!.from, startColumn: 1, endLineNumber: edit!.to, endColumn: 1e6 })) : undefined }, [])
  const [g, setG] = useState<Graph>(was ?? { weighted: true, ...(dialog.value!.start ?? { data: '', x: '', y: '', caption: '', kind: 'linear', bars: true, extremes: false, equation: true, zero: false, dx: '', dy: '' }) })
  const set = (x: Partial<Graph>) => setG({ ...g, ...x }), own = g.kind === 'custom', [boxes, setBoxes] = useState(Object.values(was?.guess ?? {}).some(Boolean))
  const start = useRef(g)
  const d = useMemo(() => parseData(g.data), [g.data]), p = useMemo(() => withUncertainty(g, d.points), [d, g.dx, g.dy]), sure = p.some((k) => k.dx || k.dy), ex = g.kind === 'linear' ? gradients(p) : undefined
  const { fit: f, why } = useMemo((): ReturnType<typeof work> => (p.length > 1 && !(own && !g.formula?.trim()) ? work(p, g.kind, g) : { why: '' }), [p, g.kind, g.weighted, g.formula, g.guess])
  const letters = useMemo(() => { try { return own ? read(g.formula ?? '').names : [] } catch { return [] } }, [own, g.formula]), line = g.kind === 'linear' ? 'line' : 'curve'
  const typed = (v: string) => { const h = parseData(v).heads, first = !g.data.trim(); set({ data: v, ...(h.length > 1 && (first || !g.x) ? { x: h[0] } : {}), ...(h.length > 1 && (first || !g.y) ? { y: h[1] } : {}) }) }
  // A graph from before there was a choice keeps its old way of fitting until something about the fit is changed.
  const pick = (kind: Kind) => set({ kind, weighted: g.weighted || (was && kind === was.kind && was.weighted === undefined ? undefined : false) }), logs = g.weighted === undefined && (g.kind === 'power' || g.kind === 'exponential')
  const ok = p.length >= 2 && g.x.trim() && g.y.trim()
  const put = once(() => ensurePackage('pgfplots', '\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}'), () => { const t = graphTex(g, safe, g.label ?? uniqueLabel('fig', g.caption || `${g.y} ${g.x}`)); if (edit ? replaceLines(edit.from, edit.to, t) : insertBlock(t)) close() })
  return <Modal wide held={g !== start.current && !!g.data.trim()} title={edit ? 'Edit this graph' : 'Draw a graph from data'} foot={<><button class="left" disabled={!ok} title="Keep the readings in one place, so that the numbers in your writing change with them" onClick={() => { dialog.value = { name: 'data', start: fromGraph(g), edit, caption: edit ? safe(g.caption) : undefined, label: g.label } }}>{edit ? 'Make it live' : 'Use as live data'}</button>{p.length >= 2 && !ok && <span class="hint">Name both axes first.</span>}<button onClick={close}>Cancel</button><button class="main" disabled={!ok} onClick={() => void put()}>{edit ? 'Update graph' : 'Insert graph'}</button></>}>
    {!edit && <GraphTabs on="graph" />}
    <div class="cols graph"><div>
      <label class="lab" for="gdata">Data</label>
      <textarea id="gdata" class="mono" rows={9} spellcheck={false} value={g.data} placeholder={'Paste columns from a spreadsheet, or type them:\n\nx, y\n0.2, 0.90\n0.4, 1.27\n0.6, 1.55'} onInput={(e) => typed(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Escape') e.currentTarget.blur() }} />
      <p class="hint">{d.odd ? `Some lines are skipped. ${whichWay(d.odd)}` : d.bad.length ? `Line ${d.bad[0]} isn’t two numbers, so it’s skipped.` : 'Columns: x, y, then the uncertainty in y. With four: x, y, uncertainty in x, uncertainty in y.'}</p>
      <div class="two"><label class="lab">Along the bottom<input value={g.x} placeholder="Length (m)" onInput={(e) => set({ x: e.currentTarget.value })} /></label><label class="lab">Up the side<input value={g.y} placeholder="Period (s)" onInput={(e) => set({ y: e.currentTarget.value })} /></label></div>
      {d.columns < 4 && <div class="two"><label class="lab">Uncertainty in x<input value={g.dx} placeholder="Same for all, or blank" onInput={(e) => set({ dx: e.currentTarget.value })} /></label>{d.columns < 3 && <label class="lab">Uncertainty in y<input value={g.dy} placeholder="Same for all, or blank" onInput={(e) => set({ dy: e.currentTarget.value })} /></label>}</div>}
      <label class="lab" for="gcap">Caption</label><input id="gcap" value={g.caption} placeholder="What does the graph show?" onInput={(e) => set({ caption: e.currentTarget.value })} />
      {f && <Facts f={f} ex={ex} />}
    </div><div>
      <label class="lab" for="gfit">Line through the points</label><select id="gfit" value={g.kind} onChange={(e) => pick(e.currentTarget.value as Kind)}>{FITS.map(([k, n]) => <option value={k}>{n}</option>)}</select>
      {own && <><label class="formula"><Maths t="y =" /><input class="mono" aria-label="Formula for y" spellcheck={false} autocomplete="off" value={g.formula ?? ''} placeholder="a e^(-b x) + c" onInput={(e) => set({ formula: e.currentTarget.value })} /></label>
        <p class="hint">Use x for the bottom axis, and letters such as a and b for the numbers Photon should find.</p>
        {letters.length > 0 && (boxes || /starting value/.test(why) ? <div class="guess">{letters.map((n) => <label><Maths t={nameTex(n)} /><input inputMode="decimal" aria-label={`Starting value for ${n}`} placeholder="Auto" value={g.guess?.[n] ?? ''} onInput={(e) => { setBoxes(true); set({ guess: { ...g.guess, [n]: e.currentTarget.value } }) }} /></label>)}</div> : f && <p class="hint">Not the curve you expected? <button class="txt" onClick={() => setBoxes(true)}>Type starting values</button></p>)}</>}
      {why && <p class="hint warn" role="status">{why}</p>}
      <Sketch g={g} f={f} />
      {sure && <label class="tick"><input type="checkbox" checked={g.bars} onChange={(e) => set({ bars: e.currentTarget.checked })} /> Show error bars</label>}
      {sure && g.kind !== 'none' && <label class="tick"><input type="checkbox" checked={!!g.weighted} onChange={(e) => set({ weighted: e.currentTarget.checked })} /> Let points with smaller error bars count for more</label>}
      {f?.note && <p class="hint warn">{f.note}</p>}
      {ex && <label class="tick"><input type="checkbox" checked={g.extremes} onChange={(e) => set({ extremes: e.currentTarget.checked })} /> Show the steepest and shallowest lines</label>}
      {f && <label class="tick"><input type="checkbox" checked={g.equation} onChange={(e) => set({ equation: e.currentTarget.checked })} /> Show the equation</label>}
      {f && <label class="tick"><input type="checkbox" checked={!!g.residuals} onChange={(e) => set({ residuals: e.currentTarget.checked })} /> Show the residuals underneath</label>}
      {f && g.residuals && <p class="hint">A residual is how far a point is above or below the {line}. If they follow a pattern rather than scattering about zero, try another kind of line.{g.bars && p.some((k) => k.dx) ? ' Their error bars include the uncertainty in x.' : ''}</p>}
      <label class="tick"><input type="checkbox" checked={g.zero} onChange={(e) => set({ zero: e.currentTarget.checked })} /> Start the axes at zero</label>
      {logs && f && <p class="hint">An older version of Photon made this graph. It fitted a straight line after taking logs, which gives small values more weight. <button class="txt" onClick={() => set({ weighted: false })}>Fit the curve itself</button></p>}
    </div></div>
  </Modal>
}
/** What the fit found, with how sure it is and what that rests on. */
export function Facts({ f, ex }: { f: Fit; ex?: ReturnType<typeof gradients> }) {
  const line = f.kind === 'linear' ? 'line' : 'curve', most = Math.max(...f.rest!.map((q) => Math.abs(q.y + f.at(q.x)))), exact = f.rest!.every((q) => Math.abs(q.y) <= 1e-12 * most), say = verdict(f), chi = f.chi2! < 1e-9 ? 0 : f.chi2!
  const order = f.kind === 'linear' || f.kind === 'quadratic' ? f.c.map((_, i) => f.c.length - 1 - i) : f.c.map((_, i) => i), value = (v: number, s?: number) => (s === undefined || (exact && !f.weighted) ? show(v) : plusMinus(v, s)), turn = f.kind === 'sine' ? (2 * Math.PI) / f.c[1] : 0
  return <><div class="facts"><div><Maths t={equation(f, true)} /></div>
    {ex ? <div class="from">From the fit</div> : f.kind !== 'linear' && <div class="from">In the form <Maths t={`y = ${toTex(f.expr!)}`} /></div>}
    <div class="vals">{order.map((i) => <><span>{f.kind === 'linear' ? (i ? 'Gradient' : 'Intercept') : <Maths t={nameTex(f.names![i])} />}</span><b>{value(f.c[i], f.se?.[i])}</b></>)}{turn > 0 && <><span>Period, <Maths t="2\pi / b" /></span><b>{value(turn, f.se && (turn * f.se[1]) / f.c[1])}</b></>}</div>
    {ex && <><div class="from">From the steepest and shallowest lines</div><div>Gradient: <b>{plusMinus(f.c[1], ex.dm)}</b></div><div>Intercept: <b>{plusMinus(f.c[0], ex.dc)}</b></div></>}
    <div class="from">How well it fits</div><div>R² = {f.r2.toFixed(4)}</div>{f.weighted && f.dof! > 0 && <><div>χ² = {show(chi)}, with {f.dof} {f.dof === 1 ? 'degree' : 'degrees'} of freedom</div><div>Reduced χ² = {show(chi / f.dof!)}, where about 1 is expected</div></>}</div>
    {say && <p class="hint">{say.text}</p>}
    <p class="hint">{f.weighted ? 'Each ± from the fit is one standard uncertainty, worked out from your error bars.' : !f.se ? `There are only as many points as values to find, so there’s no telling how uncertain they are. Add another point.` : exact ? `Every point is exactly on the ${line}, so the fit has no uncertainty to show.` : `Each ± from the fit is one standard uncertainty, worked out from how far the points scatter about the ${line}.`}{f.kind === 'sine' ? ' The angle is in radians.' : ''}</p>
    {ex && <p class="hint">For the steepest and shallowest lines, the ± is half the difference between them, drawn through the error bars of the first and last points.</p>}</>
}
const ticks = (a: number, b: number) => { const w = 10 ** Math.floor(Math.log10((b - a) / 4)), s = [1, 2, 5, 10].map((k) => k * w).find((k) => (b - a) / k <= 6)!, out: number[] = []; for (let v = Math.ceil(a / s) * s; v <= b + s * 1e-9; v += s) out.push(+v.toPrecision(10)); return out }
export function Sketch({ g, f }: { g: Graph; f?: Fit }) {
  const p = withUncertainty(g, parseData(g.data).points)
  if (p.length < 2) return <div class="sketch empty"><p>Your graph appears here once there are two points.</p></div>
  const box = range(p, g.zero), [x0, x1, y0, y1] = box, rest = g.residuals ? f : undefined, W = 380, L = 46, B = 206, E = rest ? 280 : B, H = E + 34, X = (x: number) => L + ((x - x0) / (x1 - x0)) * (W - L - 8), Y = (y: number) => B - ((y - y0) / (y1 - y0)) * (B - 8), ex = g.extremes && g.kind === 'linear' ? gradients(p) : undefined
  const from = g.kind === 'power' ? Math.max(x0, Math.min(...p.map((k) => k.x)) / 4) : x0, runs = !f ? [] : f.kind === 'sine' || f.kind === 'custom' ? trail(f, box) : [Array.from({ length: 61 }, (_, i) => { const x = from + ((x1 - from) * i) / 60; return [x, f.at(x)] })]
  const top = rest ? restRange(rest, g.bars, box) : 1, Z = (v: number) => 248 - (v / top) * 32, tens = 10 ** Math.floor(Math.log10(top)), step = ([5, 2].find((k) => k * tens <= top) ?? 1) * tens, name = restName(g.y)
  return <svg class="sketch" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={rest ? 'Preview of the graph, with the residuals underneath' : 'Preview of the graph'}><clipPath id="gclip"><rect x={L} y={8} width={W - L - 8} height={B - 8} /></clipPath>
    {ticks(x0, x1).map((t) => <><line class="grid" x1={X(t)} x2={X(t)} y1={8} y2={B} />{rest && <line class="grid" x1={X(t)} x2={X(t)} y1={216} y2={E} />}<text x={X(t)} y={E + 13} text-anchor="middle">{t}</text></>)}{ticks(y0, y1).map((t) => <><line class="grid" x1={L} x2={W - 8} y1={Y(t)} y2={Y(t)} /><text x={L - 5} y={Y(t) + 3} text-anchor="end">{t}</text></>)}
    <rect class="frame" x={L} y={8} width={W - L - 8} height={B - 8} /><g clip-path="url(#gclip)">{runs.map((r) => <path class="fit" d={r.map(([x, y], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(y).toFixed(1)}`).join('')} />)}{ex?.lines.map((l) => <line class="ex" x1={X(x0)} y1={Y(l.m * x0 + l.c)} x2={X(x1)} y2={Y(l.m * x1 + l.c)} />)}
      {p.map((k) => <g class="pt">{g.bars && k.dy && <line x1={X(k.x)} x2={X(k.x)} y1={Y(k.y - k.dy)} y2={Y(k.y + k.dy)} />}{g.bars && k.dx && <line x1={X(k.x - k.dx)} x2={X(k.x + k.dx)} y1={Y(k.y)} y2={Y(k.y)} />}<path d={`M${X(k.x) - 3} ${Y(k.y) - 3}l6 6m0-6l-6 6`} /></g>)}</g>
    {rest && <>{[-step, 0, step].map((t) => <><line class="grid" x1={L} x2={W - 8} y1={Z(t)} y2={Z(t)} /><text x={L - 5} y={Z(t) + 3} text-anchor="end">{+t.toPrecision(6)}</text></>)}<rect class="frame" x={L} y={216} width={W - L - 8} height={E - 216} /><line class="fit" x1={L} x2={W - 8} y1={Z(0)} y2={Z(0)} />
      {rest.rest!.map((k) => <g class="pt">{g.bars && k.s > 0 && <line x1={X(k.x)} x2={X(k.x)} y1={Z(k.y - k.s)} y2={Z(k.y + k.s)} />}<path d={`M${X(k.x) - 3} ${Z(k.y) - 3}l6 6m0-6l-6 6`} /></g>)}<text x={11} y={248} text-anchor="middle" transform="rotate(-90 11 248)">{name.length > 15 ? 'Residual' : name}</text></>}
    <text x={(W + L) / 2} y={H - 4} text-anchor="middle">{g.x}</text><text x={11} y={B / 2} text-anchor="middle" transform={`rotate(-90 11 ${B / 2})`}>{g.y}</text></svg>
}

// ---------- check before handing in ----------
export function CheckForm() {
  const key = `photon-as-${project.value!.id}:${root.value}`, [r, setR] = useState<Report>(), [as, setAs] = useState(localStorage.getItem(key) ?? '')
  const load = () => { setR(undefined); void attempt(api('GET', P('/check') + q({ root: root.value, as: as || undefined })).then(setR)) }
  useEffect(load, [as])
  const choose = (v: string) => { try { localStorage.setItem(key, v) } catch {} setAs(v) }
  const jump = (f: Finding) => { if (f.file) { close(); go(f.file, f.line) } }, fix = r?.findings.filter((f) => f.level === 'fix') ?? [], look = r?.findings.filter((f) => f.level === 'look') ?? [], most = Math.max(1, ...(r?.sections.map((s) => s.words) ?? []))
  const list = (l: Finding[], c: string) => <div class="finds">{l.map((f) => <button disabled={!f.file} onClick={() => jump(f)}><i class={c} /><span>{f.text}</span>{f.file && <small>{base(f.file)}:{f.line}</small>}</button>)}</div>
  return <Modal wide title="Check before handing in" foot={<><button class="left" onClick={load}>Check again</button><button class="main" onClick={close}>Done</button></>}>
    <label class="lab" for="as">What is it for?</label><select id="as" value={as || r?.template || ''} onChange={(e) => choose(e.currentTarget.value)}><option value="" disabled={!!r?.template && !as}>Choose, to check its limits</option>{CATS.map(([c, n]) => <optgroup label={n}>{BY[c].map((m) => <option value={m.id}>{m.name}</option>)}</optgroup>)}{([['ia', 'IB internal assessments'], ['ee', 'IB extended essays'], ['core', 'IB TOK and HL essay']] as const).map(([k, n]) => <optgroup label={n}>{TEMPLATES.filter((t) => t.kind === k).map((t) => <option value={t.id}>{t.subject}{k === 'core' ? '' : ` ${k.toUpperCase()}`}</option>)}</optgroup>)}</select>
    {!r ? <p class="hint">Reading the document…</p> : <>
      {!fix.length && r.template && <p class="hint good">Nothing has to be fixed. Read it through once more yourself: this can’t judge the writing.</p>}
      {fix.length > 0 && <><h3>Fix these</h3>{list(fix, 'error')}</>}{look.length > 0 && <><h3>Worth a look</h3>{list(look, 'warning')}</>}
      {r.good.length > 0 && <><h3>All good</h3><ul class="plain">{r.good.map((x) => <li>{x}</li>)}</ul></>}
      {r.sections.length > 1 && <><h3>Words in each part</h3><div class="parts">{r.sections.map((s) => <button style={{ '--in': `${Math.max(0, s.level - 1) * 14}px` } as any} onClick={() => { close(); go(s.file, s.line) }}><span>{s.title}</span><i><b style={{ width: `${(s.words / most) * 100}%` }} /></i><small>{s.words.toLocaleString()}</small></button>)}</div><p class="hint">Counted without equations, captions, tables and footnotes, so the parts may not add up to the exact total.</p></>}
    </>}
  </Modal>
}

// ---------- plain text and reading aloud ----------
export async function copyPlain() {
  const m = editor?.getModel(), s = editor?.getSelection()
  if (!m || !/\.tex$/.test(active.value ?? '')) return toast('Open a .tex file first.', 'error')
  const some = s && !s.isEmpty(), t = toText(some ? m.getValueInRange(s) : bodyOf(m.getValue()))
  try { await navigator.clipboard.writeText(t); toast(`Copied ${some ? 'your selection' : 'this file'} as plain text: ${countWords(t).toLocaleString()} words, ${t.length.toLocaleString()} characters.`) } catch { toast('Couldn’t copy. Click in the editor and try again.', 'error') }
}
export const reading = signal(false)
let marks: monaco.editor.IEditorDecorationsCollection | undefined, turn = 0
export function stopReading() { turn++; speechSynthesis.cancel(); marks?.clear(); reading.value = false }
export function readAloud() {
  const ed = editor, m = ed?.getModel()
  if (!ed || !m || !/\.tex$/.test(active.value ?? '')) return toast('Open a .tex file first.', 'error')
  stopReading()
  const list = paragraphs(m.getValue(), ed.getPosition()?.lineNumber ?? 1), mine = turn
  if (!list.length) return toast('There’s nothing to read after the cursor.', 'error')
  marks = ed.createDecorationsCollection(); reading.value = true
  const next = (i: number) => {
    if (mine !== turn) return
    const p = list[i]
    if (!p || ed.getModel() !== m) return stopReading()
    marks!.set([{ range: new monaco.Range(p.from, 1, p.to, 1), options: { isWholeLine: true, className: 'spoken' } }]); ed.revealLinesInCenterIfOutsideViewport(p.from, p.to)
    // Long passages can stop a voice halfway, so give it a sentence or two at a time.
    const bits = p.text.match(/[^.!?]+[.!?]*["”’)]*\s*/g) ?? [p.text]
    bits.forEach((b, k) => { const u = new SpeechSynthesisUtterance(b); u.lang = 'en'; u.onerror = (e) => { if (mine === turn && !/cancel|interrupt/.test(e.error)) { stopReading(); toast('This computer has no voice to read with.', 'error') } }; if (k === bits.length - 1) u.onend = () => next(i + 1); speechSynthesis.speak(u) })
  }
  next(0)
}

// ---------- installing what's missing ----------
interface Setup { what?: string; step: string; done: number; total: number; running: boolean; error?: string; finished?: string; tex: boolean; git: boolean; python: boolean }
export const setup = signal<Setup | undefined>()
let watching = false
/** Follows an install until it ends, even with the window closed, then lets the rest of the app know. */
export async function watchSetup() {
  if (watching) return
  watching = true
  try {
    for (;;) {
      const s = await api<Setup>('GET', '/api/setup').catch(() => undefined)
      if (s) setup.value = s
      if (s && !s.running) {
        if (s.finished) { me.value = await api('GET', '/api/me'); toast(s.finished); if (s.what !== 'python' && project.value && root.value) void attempt(api('POST', P('/build'), { root: root.value })) }
        else if (s.error && dialog.value?.name !== 'setup') toast(s.error, 'error')
        return
      }
      await new Promise((r) => setTimeout(r, 500))
    }
  } finally { watching = false }
}
export const setupLine = (s: Setup) => `${s.step}${s.total ? ` ${Math.floor((100 * s.done) / s.total)}%` : '…'}`
/** The package file, engine or module a message says is missing, if Photon could fetch it. */
export const lacking = (m: string) => !me.value?.ownTex ? undefined : /^(xelatex) isn’t installed/.exec(m)?.[1] ?? /File [`'‘"]([\w.+-]+\.(?:sty|cls|def|ldf|bst|bbx|cbx|lbx|fd|clo))['’"] not found/.exec(m)?.[1] ?? (/biblatex.*Style '([\w-]+)' not found/.exec(m)?.[1] ?? '').replace(/(.+)/, '$1.bbx') ?? undefined
export function SetupForm() {
  const { need, item } = dialog.value as unknown as { need: string; item?: string }, s = setup.value, busy = s?.running
  const [asked, setAsked] = useState(!!busy), [apple, setApple] = useState(false), can = me.value?.canInstall
  const go = async () => { setAsked(true); const r = await attempt(api('POST', '/api/setup', need === 'tex' ? { what: 'tex' } : need === 'module' ? { what: 'python', name: item } : { what: 'package', name: item }).then(() => true)); if (r) { setup.value = { ...(setup.value ?? { tex: false, git: false, python: false }), step: 'Starting', done: 0, total: 0, running: true, error: undefined, finished: undefined }; void watchSetup() } else setAsked(false) }
  const visit = (u: string) => (window.photon ? window.photon.openExternal(u) : void window.open(u)), Site = ({ u }: { u: string }) => <button class="txt" onClick={() => visit(`https://${u}`)}>{u}</button>
  useEffect(() => { // Apple's installer runs in its own window, so keep looking until it's done.
    if (!apple) return
    const t = setInterval(() => void api<Setup>('GET', '/api/setup').then((x) => { if (x.git && x.python) { clearInterval(t); close(); toast('Apple’s tools are ready. Try again.') } }, () => {}), 3000)
    return () => clearInterval(t)
  }, [apple])
  if (!mac && (need === 'git' || need === 'python')) { const git = need === 'git', u = git ? 'git-scm.com/downloads/win' : 'www.python.org/downloads'; return <Modal title={git ? 'Overleaf sync needs Git' : 'Running scripts needs Python'} foot={<><button onClick={close}>Close</button><button class="main" onClick={() => visit(`https://${u}`)}>Open the download page</button></>}><p>{git ? 'Git' : 'Python'} is free, and isn’t on this computer yet. Get it from its makers at <Site u={u} />, run the installer with the choices it suggests, then come back and try again.</p></Modal> }
  if (need === 'git' || need === 'python') return <Modal title={need === 'git' ? 'Overleaf sync needs Git' : 'Running scripts needs Python'} foot={<><button onClick={close}>{apple ? 'Close' : 'Not now'}</button>{!apple && <button class="main" onClick={() => { setApple(true); void attempt(api('POST', '/api/setup', { what: 'apple' })) }}>Install from Apple</button>}</>}>
    {apple ? <p>Apple’s window has opened, perhaps behind this one. Press <b>Install</b> there. Photon notices when it’s finished.</p> : <p>{need === 'git' ? 'Git' : 'Python'} is part of Apple’s free Command Line Tools, which aren’t on this Mac yet. Apple’s own installer will open and ask you before it downloads anything. It can take a while.</p>}</Modal>
  const tex = need === 'tex', title = tex ? 'Photon needs LaTeX' : `Add ${item}?`
  if (tex && !can) return <Modal title={title} foot={<button class="main" onClick={close}>Close</button>}>{mac ? <p>Install a TeX distribution such as TeX Live from tug.org/texlive, then reopen Photon.</p> : <><p>LaTeX is the free program that turns your writing into a finished PDF. Get TeX Live from <Site u="tug.org/texlive/windows.html" />: download <b>install-tl-windows.exe</b>, run it and keep the choices it suggests. It’s several GB and can take an hour or more.</p><p class="hint">MiKTeX, from <Site u="miktex.org/download" />, is smaller and works too. If you pick it, choose to install missing packages “Always”. Reopen Photon when it’s done.</p></>}</Modal>
  if (asked && s && (busy || s.finished || s.error)) return <Modal title={s.finished ? 'All set' : s.error ? 'It didn’t finish' : tex ? 'Installing LaTeX' : `Adding ${item ?? ''}`} foot={busy ? <><button class="left" onClick={() => void api('POST', '/api/setup', { cancel: true })}>Stop</button><button class="main" onClick={close}>Carry on in the background</button></> : s.error ? <><button onClick={close}>Close</button><button class="main" onClick={() => void go()}>Try again</button></> : <button class="main" onClick={close}>Done</button>}>
    {busy ? <><p aria-live="polite">{setupLine(s)}</p><progress class="wide" {...(s.total ? { value: s.done, max: s.total } : {})} />{tex && <p class="hint">{s.step === 'Downloading' && s.total ? `${Math.round(s.done / 1e6)} of ${Math.round(s.total / 1e6)} MB. ` : ''}Keep Photon open. You can write while it installs, and the page appears when it’s ready.</p>}</> : s.error ? <p class="err">{s.error}</p> : <p>{s.finished}</p>}</Modal>
  return <Modal title={title} foot={<><button onClick={close}>Not now</button><button class="main" onClick={() => void go()}>{tex ? 'Install LaTeX' : 'Add it'}</button></>}>
    {tex ? <><p>LaTeX is the free program that turns your writing into a finished PDF. {me.value?.tex ? 'This downloads a fresh copy and replaces the one Photon installed.' : 'It isn’t on this computer yet. Photon can install it for you.'}</p>
      <ul class="plain"><li>About 300 MB to download, and 1 GB once installed</li><li>Usually 5 to 10 minutes, and you can write while it works</li><li>From TeX Live, the official source, with its signature checked</li><li>{mac ? 'Kept in your own Library folder, so it needs no password' : 'Kept in Photon’s own folder, so it needs no password'}</li></ul>
      {mac && <p class="hint">Or install the full MacTeX yourself from <button class="txt" onClick={() => (window.photon ? void window.photon.openExternal('https://tug.org/mactex') : window.open('https://tug.org/mactex'))}>tug.org/mactex</button>. It has everything, and takes several GB.</p>}</>
      : <p>{need === 'module' ? <>Your script uses <b>{item}</b>, which isn’t installed. Photon can add it from PyPI, Python’s official package site, to a folder of its own.</> : <>Your document uses <b>{item}</b>, which isn’t installed. Photon can add it, and any packages it relies on, from TeX Live, with the signature checked.</>}</p>}
  </Modal>
}
