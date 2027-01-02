import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { nameTex } from '../../shared/expr'
import { read as letters } from '../../shared/fit'
import { commands, compute, freePrefix, fresh, heading, merge, newColumn, paste, plotOf, read, renameSym, symFor, upToDate, usedIn, write, type Column, type Computed, type Live, type Made, type Plot } from '../../shared/livedata'
import { applyDiff } from '../../shared/merge'
import { inputName } from '../../shared/typed'
import { plainName, symbol } from '../../shared/uncertain'
import { api, q } from './api'
import { Modal } from './dialogs'
import { editor, openDoc } from './docs'
import { Icon } from './icons'
import { ensurePackage, insertBlock, insertInline, replaceLines, slug, uniqueLabel } from './insert'
import { monaco } from './monaco'
import { renderBlock } from './render'
import { base, canEdit, dialog, index, P, project, root, toast } from './state'
import { Facts, FITS, Maths, Sketch } from './tools'
import './livedata.css'

const close = () => { dialog.value = undefined }
const none = { image: () => undefined }
const plain = (t: string) => t.replace(/^\\ensuremath\{([\s\S]*)\}$/, '$1')
const Value = ({ m }: { m: Made }) => (m.tex.startsWith('\\ensuremath') ? <Maths t={plain(m.tex)} /> : <>{m.text}</>)
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

/** The file goes in once, at the end of the settings at the top, so that its commands work everywhere. */
async function link(path: string) {
  if (index.value?.root === root.value && index.value?.live.some((x) => x.file === path)) return // brought in already, perhaps by another file
  const d = await openDoc(root.value!), src = d.text.toString(), at = src.search(/^[^%\n]*\\begin\s*\{document\}/m), name = inputName(path, root.value!)
  if (at < 0) throw new Error('Photon couldn’t find \\begin{document}, so there’s nowhere to bring the data in.')
  if ([...src.replace(/(?<!\\)%.*$/gm, '').matchAll(/\\(?:input|include)\s*\{\s*(?:\.\/)?([^{}]*?)(?:\.tex)?\s*\}/g)].some((m) => m[1] === name)) return
  const p = d.model.getPositionAt(at)
  d.model.applyEdits([{ range: monaco.Range.fromPositions(p), text: `\\input{${name}}\n` }])
}
const figure = (name: string, caption: string, label: string) => `\\begin{figure}[htbp]\n  \\centering\n  \\${name}\n  \\caption{${caption || 'Describe this graph'}}\n  \\label{${label}}\n\\end{figure}`
const table = (name: string, label: string) => `\\begin{table}[htbp]\n  \\centering\n  \\caption{Describe this table}\n  \\label{${label}}\n  \\${name}\n\\end{table}`

// ---------- changing the readings ----------
type Tab = 'readings' | 'graph' | 'results'
export function DataForm() {
  const file = dialog.value!.file as string | undefined, edit = dialog.value!.edit as { from: number; to: number } | undefined, from = dialog.value!.start as Live | undefined
  const [l, setL] = useState<Live | undefined>(() => (file ? undefined : from ?? fresh())), [tab, setTab] = useState<Tab>('readings'), [no, setNo] = useState(''), [bad, setBad] = useState(0), [busy, setBusy] = useState(false)
  const first = useRef(l), src = useRef(''), [uses, setUses] = useState<string[]>([])
  useEffect(() => {
    if (file) openDoc(file).then((d) => { const r = read((src.current = d.text.toString())); if (!r) return setNo('This file has lost the lines Photon keeps its readings in, so it can’t be opened here.'); if (r.newer) return setNo('This data was last changed in a newer Photon, which keeps things this one would lose. Update Photon to change it. Your document still works as it is.'); first.current = r.live; setBad(r.bad); setL(r.live); if (r.live.prefix) void used(r.live.prefix).then(setUses) }).catch((e) => setNo((e as Error).message))
  }, [])
  const o = useMemo(() => l && compute({ ...l, prefix: l.prefix || 'x' }), [l]), was = useMemo(() => (file && first.current ? compute(first.current).made : []), [first.current]), late = useMemo(() => !!file && !!first.current && !upToDate(src.current, was), [was])
  if (no) return <Modal title="Live data" foot={<button class="main" onClick={close}>Close</button>}><p class="hint warn">{no}</p></Modal>
  if (!l || !o) return <Modal title="Live data"><p class="hint">Opening…</p></Modal>
  const set = (x: Partial<Live>) => setL({ ...l, ...x }), dirty = l !== first.current, some = l.columns.some((c) => o.cells[c.id].some(Boolean))
  const had = late ? commands(src.current) : undefined, moved = o.made.filter((m) => { const k = '\\' + m.name, a = had ? had.short[k] ?? had.long[k] : was.find((x) => x.name === m.name)?.tex; return a !== undefined && a !== m.tex }), hit = new Set(moved.map((m) => m.name)), touched = uses.filter((u) => hit.has(u)).length
  const save = async () => {
    setBusy(true)
    try {
      const out = await store(l, first.current!, file, src.current)
      if (edit) replaceLines(edit.from, edit.to, figure(`${out.live.prefix}Graph`, dialog.value!.caption ?? '', dialog.value!.label ?? uniqueLabel('fig', l.title || 'graph')))
      if (!file) { dialog.value = { name: 'live', file: out.file }; toast(`Your readings are in ${out.file}.${out.added ? ` Photon also added the packages they need to ${base(root.value!)}.` : ''}`); return }
      close()
      const flips = out.live.results.flatMap((w, i) => { const a = compute(first.current!).results[i], b = out.made.results[i]; return a && a.sym === b.sym && a.agrees !== undefined && b.agrees !== undefined && a.agrees !== b.agrees ? [`${w.name.trim() || plainName(b.sym)} ${b.agrees ? 'now agrees' : 'no longer agrees'} with the accepted value, so read your conclusion again.`] : [] })
      toast([touched ? `Updated ${many(touched, 'place')} in your document.` : 'Saved.', ...flips, ...(out.gone.length ? [`Your document still uses ${out.gone.map((g) => `\\${g}`).join(', ')}, which this data no longer gives. It shows as ?? until you take it out.`] : [])].join(' '), out.gone.length ? 'error' : undefined)
    } catch (e) { toast((e as Error).message, 'error') } finally { setBusy(false) }
  }
  const TABS: [Tab, string][] = [['readings', 'Readings'], ['graph', 'Graph'], ['results', 'Results']]
  return <Modal wide="more" held={dirty && some} title={file ? `Live data: ${l.title || base(file)}` : 'New live data'} foot={<>
    <span class="left hint">{!canEdit.value ? 'You can look at this, but only people who can edit the project can change it.' : touched ? `This changes ${many(touched, 'place')} in your document.` : ''}</span>
    <button onClick={close}>Cancel</button><button class="main" disabled={!some || busy || !canEdit.value || (!!file && !dirty && !bad && !late)} onClick={() => void save()}>{file ? 'Update everything' : 'Save'}</button></>}>
    <div class="livehead"><div class="seg" role="group" aria-label="Part">{TABS.map(([k, n]) => <button class={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}>{n}</button>)}</div>
      <label>Name <input value={l.title} placeholder="Pendulum" onInput={(e) => set({ title: e.currentTarget.value })} /></label></div>
    {bad > 0 && <p class="hint warn">{many(bad, 'line')} of this data couldn’t be read, perhaps because two people changed it at once. Check the readings, then press Update everything.</p>}
    {late && !bad && <p class="hint warn">The numbers in your document don’t match these readings, perhaps because the file was changed by hand. Press Update everything to put them right.</p>}
    {tab === 'readings' ? <Readings l={l} o={o} setL={setL} /> : tab === 'graph' ? <Plotting l={l} o={o} set={set} /> : <Results l={l} o={o} set={set} />}
  </Modal>
}
/** The commands in the document that belong to this data, once for each time they're used. */
const used = async (prefix: string) => { const s = await api<{ files: Record<string, string> }>('GET', P('/sources') + q({ root: root.value })); const all = (index.value?.live ?? []).map((x) => x.prefix); return Object.values(s.files).flatMap((t) => usedIn(t.replace(/(?<!\\)%.*$/gm, ''), prefix, all)) }
async function store(l: Live, was: Live, file: string | undefined, src: string): Promise<{ file: string; live: Live; made: Computed; gone: string[]; added: boolean }> {
  const r = root.value!, dir = r.includes('/') ? r.slice(0, r.lastIndexOf('/') + 1) : ''
  let live = { ...l, title: l.title.trim() || 'Data' }
  if (!file) {
    live = { ...live, prefix: freePrefix(live.title, Object.keys({ ...index.value?.macros, ...index.value?.blocks }).map((k) => k.slice(1)), (index.value?.live ?? []).map((x) => x.prefix)) }
  }
  const d = file ? await openDoc(file) : undefined, uses = file ? [...new Set(await used(live.prefix))] : []
  if (d?.readOnly) throw new Error('You can view this project but not change it.')
  let added = false
  for (const [n, t] of [['amsmath'], ['booktabs'], ...(compute(live).graph ? [['pgfplots', '\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}']] : [])]) added = (await ensurePackage(n, t, true)) || added
  // Nothing waits from here until the file is written, so that nobody’s change can slip in between.
  const now = d?.text.toString() ?? ''
  if (d && now !== src) { const theirs = read(now); if (theirs) live = merge(was, live, theirs.live) } // somebody else has been in it since
  const made = compute(live), all = new Set(made.made.map((m) => m.name)), text = write(live, made.made, uses), gone = uses.filter((u) => !all.has(u))
  if (d) { d.undo.trackedOrigins.add('live'); d.undo.stopCapturing(); d.y.transact(() => applyDiff(d.text, now, text), 'live'); d.undo.stopCapturing(); await link(file!); return { file: file!, live, made, gone, added } }
  const taken = new Set(project.value!.tree.map((f) => f.path)), stem = `${dir}data/${slug(live.title) || 'data'}`
  let path = `${stem}.tex`; for (let k = 2; taken.has(path); k++) path = `${stem}-${k}.tex`
  await api('PUT', P('/upload') + q({ path }), new Blob([text])); await link(path)
  return { file: path, live, made, gone, added }
}

function Readings({ l, o, setL }: { l: Live; o: Computed; setL: (l: Live) => void }) {
  const before = useRef<Live | undefined>(undefined), grid = useRef<HTMLTableElement>(null), next = useRef<[number, string] | undefined>(undefined)
  const col = (id: string, x: Partial<Column>) => setL({ ...l, columns: l.columns.map((c) => (c.id === id ? { ...c, ...x } : c)) })
  const cell = (i: number, id: string, v: string) => setL({ ...l, rows: l.rows.map((r, k) => (k === i ? { ...r, [id]: v } : r)) })
  const at = (i: number, id: string) => grid.current?.querySelector<HTMLInputElement>(`[data-at="${i}:${id}"]`)
  useEffect(() => { if (next.current) { at(...next.current)?.focus(); next.current = undefined } })
  const move = (e: KeyboardEvent, i: number, id: string) => {
    const by = e.key === 'Enter' ? (e.shiftKey ? -1 : 1) : e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!by || i + by < 0) return
    e.preventDefault()
    if (i + by < l.rows.length) { const x = at(i + by, id); x?.focus(); x?.select(); return }
    if (e.key === 'Enter') { next.current = [i + 1, id]; setL({ ...l, rows: [...l.rows, {}] }) }
  }
  const put = (e: ClipboardEvent, i: number, c: number) => { const s = e.clipboardData?.getData('text/plain') ?? ''; if (!/[\t\n]/.test(s.trim())) return; e.preventDefault(); setL(paste(l, s, i, c)) }
  /** Leaving the name fills in the unit and a letter, if they're still empty. */
  const named = (c: Column) => { const h = heading(c.name), sym = c.sym || (c.name.trim() && !c.formula ? symFor(h.name, l.columns.map((x) => x.sym)) : ''); if (h.name !== c.name || sym !== c.sym) setL(renameSym({ ...l, columns: l.columns.map((x) => (x.id === c.id ? { ...x, name: h.name, unit: x.unit || h.unit } : x)) }, c.id, sym)) }
  const more = (x: Partial<Column> = {}) => { const c = newColumn(l, x); next.current = [-1, c.id]; setL({ ...l, columns: [...l.columns, c] }) }
  const drop = (c: Column) => setL({ ...l, columns: l.columns.filter((x) => x.id !== c.id), rows: l.rows.map(({ [c.id]: _, ...r }) => r) })
  const mean = (c: Column) => /^\s*(mean|average|avg)\s*\(/i.test(c.formula), why = l.columns.filter((c) => o.why[c.id]), T = (c: Column) => (c.sym ? plainName(c.sym) : c.name || 'this column')
  return <>
    <div class="gridwrap datagrid"><table class="gridedit" ref={grid}><thead>
      <tr><th scope="row">Name</th>{l.columns.map((c) => <td><input data-at={`-1:${c.id}`} aria-label="Name of this column" value={c.name} placeholder="Length" onInput={(e) => col(c.id, { name: e.currentTarget.value })} onBlur={() => named(c)} /></td>)}</tr>
      <tr><th scope="row">Letter</th>{l.columns.map((c) => <td><input class="mono" aria-label={`Letter for ${c.name || 'this column'}`} spellcheck={false} value={c.sym} placeholder={c.formula ? 'If you need one' : 'L'} onFocus={() => { before.current = undefined }} onInput={(e) => setL(renameSym((before.current ??= l), c.id, e.currentTarget.value.replace(/[^\p{L}\d_]/gu, '')))} /></td>)}</tr>
      <tr><th scope="row">Unit</th>{l.columns.map((c) => <td><input aria-label={`Unit of ${c.name || 'this column'}`} spellcheck={false} value={c.unit} placeholder={(c.formula && o.units[c.id]) || 'm'} onInput={(e) => col(c.id, { unit: e.currentTarget.value })} /></td>)}</tr>
      <tr><th scope="row" title="The same for every reading. To give one reading its own, type it like 1.27 ± 0.05.">Uncertainty ±</th>{l.columns.map((c) => <td>{mean(c) ? <select aria-label={`How to find the uncertainty of ${T(c)}`} value={c.spread ?? 'range'} onChange={(e) => col(c.id, { spread: e.currentTarget.value as 'range' })}><option value="range">Half the range</option><option value="sem">Standard error</option></select> : c.formula ? <span class="auto">Worked out</span> : <input aria-label={`Uncertainty of ${c.name || 'this column'}`} spellcheck={false} value={c.error} placeholder="0.01 or 2%" onInput={(e) => col(c.id, { error: e.currentTarget.value })} />}</td>)}</tr>
      <tr><th scope="row" title="Leave this empty for readings you type in.">Formula</th>{l.columns.map((c) => <td><input class="mono" aria-label={`Formula for ${c.name || 'this column'}`} spellcheck={false} value={c.formula} placeholder="None" onInput={(e) => col(c.id, { formula: e.currentTarget.value })} /></td>)}</tr>
    </thead><tbody>{l.rows.map((r, i) => <tr><th scope="row">{i + 1}</th>{l.columns.map((c, j) => { const x = o.cells[c.id][i]; return c.formula.trim() ? <td class="auto">{x ? <Maths t={cellTex(l, o, c, i)} /> : ''}</td> : <td><input data-at={`${i}:${c.id}`} class={r[c.id]?.trim() && !x ? 'bad' : ''} aria-label={`${c.name || `Column ${j + 1}`}, reading ${i + 1}`} inputMode="decimal" spellcheck={false} value={r[c.id] ?? ''} onInput={(e) => cell(i, c.id, e.currentTarget.value)} onKeyDown={(e) => move(e, i, c.id)} onPaste={(e) => put(e, i, j)} /></td> })}{l.rows.length > 1 && <td class="rm"><button aria-label={`Remove reading ${i + 1}`} onClick={() => setL({ ...l, rows: l.rows.filter((_, k) => k !== i) })}>×</button></td>}</tr>)}</tbody>
      <tfoot><tr><th scope="row">In the table</th>{l.columns.map((c) => <td><label><input type="checkbox" checked={!c.hidden} aria-label={`Show ${T(c)} in the table`} onChange={(e) => col(c.id, { hidden: !e.currentTarget.checked || undefined })} /></label>{l.columns.length > 1 && <button class="txt" onClick={() => drop(c)}>Remove</button>}</td>)}</tr></tfoot></table></div>
    <div class="row"><button onClick={() => { next.current = [l.rows.length, l.columns.find((c) => !c.formula)?.id ?? '']; setL({ ...l, rows: [...l.rows, {}] }) }}><Icon n="plus" s={14} /> Reading</button><button onClick={() => more()}><Icon n="plus" s={14} /> Column</button><button onClick={() => { const c = l.columns.findLast((x) => x.sym && !x.formula); more({ name: c ? `${c.name} squared` : '', formula: c ? `${c.sym}^2` : 'x^2' }) }}><Icon n="plus" s={14} /> Worked-out column</button></div>
    {why.map((c) => <p class="hint warn" role="status">{T(c)}: {o.why[c.id]}</p>)}
    <p class="hint">Paste cells straight from a spreadsheet into any box. For repeated readings, add a column for each and a worked-out one with a formula like <code>mean(T_1, T_2, T_3)</code>.</p>
  </>
}
/** A worked-out cell as the table in the document shows it. */
function cellTex(l: Live, o: Computed, c: Column, i: number) { const t = o.made.find((m) => m.form === 'table')?.tex.split('\n').filter((x) => / \\\\$/.test(x)) ?? [], shown = l.columns.filter((x) => !x.hidden && o.cells[x.id].some(Boolean)), rows = l.rows.flatMap((_, k) => (shown.some((x) => o.cells[x.id][k]) ? [k] : [])), at = shown.indexOf(c); return at < 0 ? String(+o.cells[c.id][i]!.value.toPrecision(3)) : (t.slice(-rows.length)[rows.indexOf(i)]?.replace(/ \\\\$/, '').split(' & ')[at] ?? '').trim().replace(/^\$|\$$/g, '') }

function Plotting({ l, o, set }: { l: Live; o: Computed; set: (x: Partial<Live>) => void }) {
  const p = l.plot, on = (x: Partial<Plot>) => set({ plot: { ...p!, ...x } }), f = o.fit, full = l.columns.filter((c) => o.cells[c.id].some(Boolean)), name = (c: Column) => [c.name || 'Column', c.sym ? plainName(c.sym) : ''].filter(Boolean).join(', ')
  const names = useMemo(() => { try { return p?.kind === 'custom' ? letters(p.formula ?? '').names : [] } catch { return [] } }, [p?.kind, p?.formula]), [boxes, setBoxes] = useState(Object.values(p?.guess ?? {}).some(Boolean))
  if (!p) return <p class="hint">This data has no graph. <button class="txt" onClick={() => set({ plot: plotOf(l.columns[0]?.id ?? '', l.columns[1]?.id ?? '') })}>Add one</button></p>
  const sure = o.graph?.bars || (o.lines !== undefined), Pick = ({ k, n }: { k: 'x' | 'y'; n: string }) => <label class="lab">{n}<select value={p[k]} onChange={(e) => on({ [k]: e.currentTarget.value })}>{!full.some((c) => c.id === p[k]) && <option value={p[k]}>Choose a column</option>}{full.map((c) => <option value={c.id}>{name(c)}</option>)}</select></label>
  const tick = (k: 'bars' | 'extremes' | 'equation' | 'zero' | 'residuals' | 'weighted', t: string) => <label class="tick"><input type="checkbox" checked={p[k]} onChange={(e) => on({ [k]: e.currentTarget.checked })} /> {t}</label>
  return <div class="cols graph"><div>
    <div class="two">{Pick({ k: 'x', n: 'Along the bottom' })}{Pick({ k: 'y', n: 'Up the side' })}</div>
    <label class="lab" for="lfit">Line through the points</label><select id="lfit" value={p.kind} onChange={(e) => on({ kind: e.currentTarget.value as Plot['kind'], sure: 'fit' })}>{FITS.map(([k, n]) => <option value={k}>{n}</option>)}</select>
    {p.kind === 'custom' && <><label class="formula"><Maths t="y =" /><input class="mono" aria-label="Formula for y" spellcheck={false} value={p.formula ?? ''} placeholder="a e^(-b x) + c" onInput={(e) => on({ formula: e.currentTarget.value })} /></label><p class="hint">Use x for the bottom axis, and letters such as a and b for the numbers Photon should find.</p>
      {names.length > 0 && (boxes || /starting value/.test(o.plotWhy) ? <div class="guess">{names.map((n) => <label><Maths t={nameTex(n)} /><input aria-label={`Starting value for ${n}`} placeholder="Auto" value={p.guess?.[n] ?? ''} onInput={(e) => { setBoxes(true); on({ guess: { ...p.guess, [n]: e.currentTarget.value } }) }} /></label>)}</div> : f && <p class="hint">Not the curve you expected? <button class="txt" onClick={() => setBoxes(true)}>Type starting values</button></p>)}</>}
    {o.plotWhy && <p class="hint warn" role="status">{o.plotWhy}</p>}{f?.note && <p class="hint warn">{f.note}</p>}
    {o.lines && <label class="lab">Uncertainty of the gradient<select value={p.sure} onChange={(e) => on({ sure: e.currentTarget.value as 'fit', ...(e.currentTarget.value === 'lines' ? { extremes: true } : {}) })}><option value="fit">From the best fit</option><option value="lines">From the steepest and shallowest lines</option></select></label>}
    {sure && tick('bars', 'Show error bars')}{sure && p.kind !== 'none' && tick('weighted', 'Let points with smaller error bars count for more')}{o.lines && tick('extremes', 'Show the steepest and shallowest lines')}{f && tick('equation', 'Show the equation')}{f && tick('residuals', 'Show the residuals underneath')}{tick('zero', 'Start the axes at zero')}
    <p><button class="txt" onClick={() => set({ plot: undefined })}>Do without a graph</button></p>
  </div><div>{o.graph ? <Sketch g={o.graph} f={f} /> : <p class="hint">Your graph appears here once both columns have readings in them.</p>}{f && <Facts f={f} ex={o.lines} />}</div></div>
}

function Results({ l, o, set }: { l: Live; o: Computed; set: (x: Partial<Live>) => void }) {
  const one = <T,>(a: T[], i: number, x: Partial<T>) => a.map((v, k) => (k === i ? { ...v, ...x } : v)), mine = new Set(o.results.map((r) => r.sym)), list = [...o.known].filter(([s]) => !mine.has(s)), main = list.filter(([s]) => !/^(min|max)_/.test(s))
  const W = l.results.length ? l.results : [{ formula: '', name: '', unit: '', accepted: '' }], K = l.constants
  return <div class="cols results"><div>
    <h3>Work out a result</h3>
    {W.map((w, i) => { const r = o.results[i], up = (x: Partial<typeof w>) => set({ results: one(W, i, x) }), best = r?.q && o.made.find((m) => m.name === r.cmd); return <div class="res">
      <label class="lab">Formula<input class="mono" spellcheck={false} autocomplete="off" value={w.formula} placeholder="g = 4pi^2/m" onInput={(e) => up({ formula: e.currentTarget.value })} /></label>
      <div class="three"><label class="lab">What it is<input value={w.name} placeholder="Gravity" onInput={(e) => up({ name: e.currentTarget.value })} /></label><label class="lab">Unit<input spellcheck={false} value={w.unit} placeholder={r?.q?.unit || 'Chosen for you'} onInput={(e) => up({ unit: e.currentTarget.value })} /></label><label class="lab">Accepted value<input inputMode="decimal" value={w.accepted} placeholder="If there is one" onInput={(e) => up({ accepted: e.currentTarget.value })} /></label></div>
      {best && <p class="ans"><Maths t={`${symbol(r.sym)} = ${plain(best.tex)}`} />{r.agrees !== undefined && <small class={r.agrees ? 'ok' : ''}>{r.difference !== undefined ? `${r.difference} from the accepted value, ` : 'The accepted value is '}{r.agrees ? 'within' : 'outside'} the uncertainty</small>}{r.agrees === undefined && r.difference !== undefined && <small>{r.difference} from the accepted value</small>}</p>}
      {r?.why && <p class="hint warn" role="status">{r.why}</p>}{r?.warnings.map((x) => <p class="hint warn">{x}</p>)}
      {l.results.length > 0 && <button class="txt" onClick={() => set({ results: l.results.filter((_, k) => k !== i) })}>Remove</button>}</div> })}
    <p><button class="btn" onClick={() => set({ results: [...W, { formula: '', name: '', unit: '', accepted: '' }] })}><Icon n="plus" s={14} /> Another result</button></p>
    <h3>Constants</h3>
    {K.map((k, i) => <><div class="const"><input class="mono" aria-label="Letter" spellcheck={false} value={k.sym} placeholder="M" onInput={(e) => set({ constants: one(K, i, { sym: e.currentTarget.value.replace(/[^\p{L}\d_]/gu, '') }) })} /><span>=</span><input aria-label="Value" value={k.value} placeholder="0.250" onInput={(e) => set({ constants: one(K, i, { value: e.currentTarget.value }) })} /><span>±</span><input aria-label="Uncertainty" value={k.error} placeholder="0" onInput={(e) => set({ constants: one(K, i, { error: e.currentTarget.value }) })} /><input aria-label="Unit" spellcheck={false} value={k.unit} placeholder="kg" onInput={(e) => set({ constants: one(K, i, { unit: e.currentTarget.value }) })} /><button class="icon" aria-label={`Remove ${k.sym || 'this constant'}`} onClick={() => set({ constants: K.filter((_, j) => j !== i) })}>×</button></div>{o.constants[i] && <p class="hint warn">{o.constants[i]}</p>}</>)}
    <p><button class="btn" onClick={() => set({ constants: [...K, { sym: '', value: '', error: '', unit: '' }] })}><Icon n="plus" s={14} /> Constant</button></p>
    <div class="two"><label class="lab">Combine uncertainties by<select value={l.method} onChange={(e) => set({ method: e.currentTarget.value as 'add' })}><option value="add">Adding them</option><option value="quadrature">Adding in quadrature</option></select></label><label class="lab">Round them to<select value={l.sf} onChange={(e) => set({ sf: +e.currentTarget.value })}><option value={1}>1 significant figure</option><option value={2}>2 significant figures</option></select></label></div>
  </div><div><h3>Letters you can use</h3>{main.length ? <dl class="known">{main.map(([s, k]) => { const m = o.made.find((x) => x.name === k.cmd); return <><dt><code>{s}</code></dt><dd>{k.what}{m ? <b><Maths t={plain(m.tex)} /></b> : <b>{+k.q.value.toPrecision(4)} {k.q.unit}</b>}</dd></> })}</dl> : <p class="hint">Once there are readings and a graph, its gradient and intercept appear here.</p>}
    {list.length > main.length && <p class="hint">For the smallest or largest reading, write <code>min_</code> or <code>max_</code> in place of <code>mean_</code>.</p>}</div></div>
}

// ---------- putting results in the document ----------
const FORMS: [Made['form'], string][] = [['full', 'With its uncertainty'], ['value', 'Without its uncertainty'], ['error', 'Only the uncertainty'], ['percent', 'The uncertainty as a percentage']]
export function LiveForm() {
  const want = dialog.value!.file as string | undefined, files = [...new Set([...(want ? [want] : []), ...(index.value?.live ?? []).map((x) => x.file)])]
  const [at, setAt] = useState(want ?? files[0]), [got, setGot] = useState<{ file: string; live?: Live; o?: Computed; no?: string }>()
  useEffect(() => { if (at) openDoc(at).then((d) => { const r = read(d.text.toString()); setGot(r ? { file: at, live: r.live, o: compute(r.live) } : { file: at, no: 'This file has lost the lines Photon keeps its readings in.' }) }).catch((e) => setGot({ file: at, no: (e as Error).message })) }, [at])
  if (!files.length) return <DataForm />
  const now = got && got.file === at ? got : undefined, o = now?.o, l = now?.live, ro = !canEdit.value
  const line = (m: Made) => { if (insertInline(`\\${m.name}{}`)) close() }
  const block = (s: string) => { if (insertBlock(s)) close() }
  const numbers = (g: Made['group']) => o?.made.filter((m) => m.group === g && (m.form === 'full' || ((m.form === 'plain' || m.form === 'equation') && !m.of))) ?? []
  const section = (t: string, g: Made['group']) => numbers(g).length > 0 && <><h3>{t}</h3>{numbers(g).map((m) => <Row key={m.name} m={m} all={o!.made} put={line} ro={ro} />)}</>
  const res = o?.made.filter((m) => m.form === 'working') ?? [], t = o?.made.find((m) => m.form === 'table'), gr = o?.made.find((m) => m.form === 'graph')
  return <Modal wide="more" title="Put in live results" foot={<><button class="left" disabled={ro} onClick={() => { dialog.value = { name: 'data' } }}>New live data</button><button disabled={!l} onClick={() => { dialog.value = { name: 'data', file: at } }}>Change the readings</button><button class="main" onClick={close}>Done</button></>}>
    <p class="hint">These follow your readings. When a reading changes, every one of them in your document changes too.</p>
    {files.length > 1 && <label class="lab">From<select value={at} onChange={(e) => setAt(e.currentTarget.value)}>{files.map((f) => <option value={f}>{index.value?.live.find((x) => x.file === f)?.title || base(f)}</option>)}</select></label>}
    {now?.no ? <p class="hint warn">{now.no}</p> : !o || !l ? <p class="hint">Opening…</p> : <div class="cols picker"><div>
      {t && <><h3>Table</h3><div class="paper small" dangerouslySetInnerHTML={{ __html: renderBlock(t.tex, none) }} /><p><button class="btn" disabled={ro} onClick={() => block(table(t.name, uniqueLabel('tab', l.title)))}>Insert the table</button></p>{l.rows.length > 40 && <p class="hint warn">This table is too long for one page, so the end of it would be cut off. Hide it in an appendix, or show fewer readings.</p>}</>}
      {gr && o.graph && <><h3>Graph</h3><Sketch g={o.graph} f={o.fit} /><p><button class="btn" disabled={ro} onClick={() => block(figure(gr.name, '', uniqueLabel('fig', l.title)))}>Insert the graph</button></p></>}
    </div><div>
      {section('Your results', 'result')}
      {res.map((m) => <p><button class="btn" disabled={ro} onClick={() => block(`\\begin{equation*}\n  \\${m.name}\n\\end{equation*}`)}>Insert the working for {m.label}</button></p>)}
      {o.results.map((r) => { const b = r.accepted === undefined ? undefined : r.cmd, d = b && r.difference !== undefined, a = r.agrees !== undefined, n = b && o.results.filter((x) => x.accepted !== undefined).length > 1 ? o.made.find((m) => m.name === b)!.label : ''; return b && <p><button class="btn" disabled={ro} onClick={() => { if (insertInline(`${unfinished() ? '. ' : ''}The accepted value is \\${b}Accepted{}.${d ? ` The result differs from it by \\${b}Difference{}${a ? ', which' : '.'}` : a ? ' It' : ''}${a ? ` is \\${b}Agreement{} the uncertainty.` : ''}`)) close() }}>Insert a comparison with the accepted value{n && ` of ${n}`}</button></p> })}
      {section('From the graph', 'graph')}
      {section('From the readings', 'column')}
    </div></div>}
  </Modal>
}
/** The cursor is after words that don’t end their sentence yet. */
const unfinished = () => { const at = editor?.getSelection()?.getEndPosition(), t = at && editor?.getModel()?.getLineContent(at.lineNumber).slice(0, at.column - 1).trimEnd(); return !!t && !/[.!?]$|\\end\{\w+\*?\}$/.test(t) }
function Row({ m, all, put, ro }: { m: Made; all: Made[]; put: (m: Made) => void; ro: boolean }) {
  const ways = m.of ? all.filter((x) => x.of === m.of && FORMS.some(([f]) => f === x.form)) : [], [form, setForm] = useState<Made['form']>(m.form), now = ways.find((w) => w.form === form) ?? m
  return <div class="pick"><span>{m.label}</span><b><Value m={now} /></b>{ways.length > 1 ? <select aria-label={`How to show ${m.label}`} value={form} onChange={(e) => setForm(e.currentTarget.value as 'full')}>{FORMS.filter(([f]) => ways.some((w) => w.form === f)).map(([f, n]) => <option value={f}>{n}</option>)}</select> : <i />}<button class="btn" disabled={ro} aria-label={`Insert ${m.label}`} onClick={() => put(now)}>Insert</button></div>
}
