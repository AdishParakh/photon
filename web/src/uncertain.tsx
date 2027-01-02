import { useMemo, useRef, useState } from 'preact/hooks'
import { amount, answerTex, formulaTex, plainName, readFormula, readRow, readWorking, rowOf, runOn, solve, symbol, workingTex, type Method, type Row, type Working } from '../../shared/uncertain'
import { Modal, once } from './dialogs'
import { docs } from './docs'
import { ensurePackage, insertBlock, insertInline, replaceLines } from './insert'
import { math, renderBlock } from './render'
import { active, dialog } from './state'
import './uncertain.css'

const close = () => { dialog.value = undefined }
const none = { image: () => undefined }
const Maths = ({ t }: { t: string }) => <span dangerouslySetInnerHTML={{ __html: math(t, false, none) }} />
const tried = <T,>(f: () => T): { ok?: T; no?: string } => { try { return { ok: f() } } catch (e) { return { no: (e as Error).message } } }
const METHODS: [Method, string, string][] = [['add', 'Add the uncertainties', 'The largest the uncertainty could be. This is the usual way at school and in the IB.'], ['quadrature', 'Add in quadrature', 'The square root of the sum of the squares, for measurements that don’t affect each other. This is usual at university.']]
const fresh = (): Working => ({ formula: '', rows: {}, method: 'add', unit: '', sf: 1 })

export function UncertainForm() {
  const edit = dialog.value!.edit as { from: number; to: number } | undefined
  const was = useMemo(() => { const m = edit && active.value && docs.get(active.value)?.model; return m ? readWorking(m.getValueInRange({ startLineNumber: edit!.from, startColumn: 1, endLineNumber: edit!.to, endColumn: 1e6 })) : undefined }, [])
  const [w, setW] = useState<Working>(was ?? { ...fresh(), ...(dialog.value!.start as Partial<Working> | undefined) })
  const start = useRef(w)
  const set = (x: Partial<Working>) => setW({ ...w, ...x }), row = (n: string, x: Partial<Row>) => set({ rows: { ...w.rows, [n]: { ...rowOf(w, n), ...x } } })
  const f = useMemo(() => tried(() => readFormula(w.formula)), [w.formula]), last = useRef<string[]>([])
  // While a formula is half typed, the boxes for the last whole one stay where they are.
  if (f.ok) last.current = f.ok.names
  const names = f.ok?.names ?? (w.formula.trim() ? last.current : [])
  const rows = names.map((n) => ({ n, r: rowOf(w, n), is: tried(() => readRow(n, rowOf(w, n))) }))
  const waiting = rows.filter(({ r }) => !(r.many ? r.readings?.trim() : r.value.trim())).map((x) => plainName(x.n)), bad = rows.some((x) => x.is.no)
  const s = useMemo(() => (f.ok && !bad ? tried(() => { const s = solve(w); return { ...s, block: workingTex(w) } }) : {}), [w]), r = s.ok?.result
  // A wrong unit for the answer shouldn’t hide what the right ones are.
  const loose = useMemo(() => (r || !w.unit || bad || !f.ok ? r : tried(() => solve({ ...w, unit: '' })).ok?.result), [w])
  const most = r && r.steps.length > 1 ? [...r.steps].sort((a, b) => b.part - a.part)[0] : undefined, run = names.find((n) => runOn(n))
  const put = once(() => ensurePackage('amsmath'), () => { if (edit ? replaceLines(edit.from, edit.to, s.ok!.block) : insertBlock(s.ok!.block)) close() })
  const split = (n: string) => { set({ formula: w.formula.replace(/[A-Za-z]\w*'*/g, (x) => (x === n ? runOn(n)!.join(' ') : x)) }) }
  const METHOD = METHODS.find((m) => m[0] === w.method)!
  return <Modal wide="more" held={w !== start.current && !!w.formula.trim()} title={edit ? 'Edit this uncertainty working' : 'Work out an uncertainty'} foot={<><button onClick={close}>Cancel</button>{!edit && <button disabled={!r} onClick={() => { insertInline(answerTex(w)); close() }}>Insert just the answer</button>}<button class="main" disabled={!r} onClick={() => void put()}>{edit ? 'Update the working' : 'Insert the working'}</button></>}>
    <div class="cols unc"><div>
      <label class="lab" for="uform">Formula</label>
      <input id="uform" class="mono" autofocus spellcheck={false} autocomplete="off" value={w.formula} placeholder="g = 4pi^2 L/T^2" onInput={(e) => set({ formula: e.currentTarget.value })} />
      {!w.formula.trim() ? <p class="hint">Type it as you’d say it, with a space between letters that multiply: <code>E = 1/2 m v^2</code>. A box appears for each quantity.</p> : f.no ? <p class="hint warn">{f.no}</p> : <div class="shown"><Maths t={`${f.ok!.name ? `${symbol(f.ok!.name)} = ` : ''}${formulaTex(f.ok!.e)}`} /></div>}
      {f.ok && run && <p class="hint">Photon reads <b>{run}</b> as one quantity. <button class="txt" onClick={() => split(run)}>Make it {runOn(run)!.map(plainName).join(' × ')}</button></p>}
      {names.length > 0 && <div class="rows"><div class="q head"><span /><span>Value</span><span /><span>Uncertainty</span><span>Unit</span></div>{rows.map(({ n, r, is }) => {
        const name = plainName(n), typed = r.many ? r.readings?.trim() : r.value.trim() || r.error.trim() || r.unit.trim(), q = is.ok?.q
        return <div key={n}>
          {r.many ? <div class="q"><b><Maths t={symbol(n)} /></b><input class="span" aria-label={`Readings of ${name}`} value={r.readings ?? ''} placeholder="1.42, 1.45, 1.39" spellcheck={false} onInput={(e) => row(n, { readings: e.currentTarget.value })} /><input class="unit" aria-label={`Unit of ${name}`} value={r.unit} placeholder="s" spellcheck={false} autocomplete="off" onInput={(e) => row(n, { unit: e.currentTarget.value })} /><select class="span" aria-label={`Uncertainty of ${name}`} value={r.spread ?? 'range'} onChange={(e) => row(n, { spread: e.currentTarget.value as 'range' })}><option value="range">Half the range</option><option value="sem">Standard error of the mean</option></select></div>
            : <div class="q"><b><Maths t={symbol(n)} /></b><input aria-label={`Value of ${name}`} value={r.value} placeholder="0.50" spellcheck={false} autocomplete="off" onInput={(e) => row(n, { value: e.currentTarget.value })} /><i>±</i><input aria-label={`Uncertainty of ${name}`} value={r.error} placeholder="0.01 or 2%" spellcheck={false} autocomplete="off" onInput={(e) => row(n, { error: e.currentTarget.value })} /><input aria-label={`Unit of ${name}`} value={r.unit} placeholder="m" spellcheck={false} autocomplete="off" onInput={(e) => row(n, { unit: e.currentTarget.value })} /></div>}
          <div class="under"><button class="txt" onClick={() => row(n, r.many ? { many: false } : { many: true, spread: r.spread ?? 'range' })}>{r.many ? 'Type one value instead' : 'I have several readings'}</button>{typed && is.no ? <span class="hint warn">{is.no}</span> : q && (r.many || /%/.test(r.error)) ? <span class="hint">{r.many ? 'Mean: ' : ''}{amount(q.value, q.error, q.unit, { sf: 2 })}</span> : null}</div>
        </div>
      })}</div>}
      {names.length > 0 && <><span class="lab" id="uhow">How to combine them</span><div class="seg" role="group" aria-labelledby="uhow">{METHODS.map(([k, t]) => <button class={w.method === k ? 'on' : ''} aria-pressed={w.method === k} onClick={() => set({ method: k })}>{t}</button>)}</div><p class="hint">{METHOD[2]}</p>
        <div class="two"><label class="lab">Unit of the answer<input list="uunits" value={w.unit} placeholder={loose ? loose.unit || 'No unit' : 'Chosen for you'} spellcheck={false} autocomplete="off" onInput={(e) => set({ unit: e.currentTarget.value })} /></label><datalist id="uunits">{loose?.choices.filter(Boolean).map((u) => <option value={u} />)}</datalist>
          <label class="lab">Round the uncertainty to<select value={w.sf} onChange={(e) => set({ sf: +e.currentTarget.value })}><option value={1}>1 significant figure</option><option value={2}>2 significant figures</option></select></label></div></>}
    </div><div>
      <span class="lab">Answer</span>
      {r ? <div class="facts" aria-live="polite"><Maths t={answerTex(w).slice(1, -1)} />{r.error > 0 && r.value !== 0 && <small>That’s an uncertainty of {+((100 * r.error) / Math.abs(r.value)).toPrecision(2)}%.{most && most.part > 0.6 && most.part < 0.9999 ? ` Most of it comes from ${plainName(most.name)}, so measuring that better would help the most.` : ''}</small>}</div>
        : <p class={s.no ? 'hint warn' : 'hint'}>{s.no ?? (f.no && names.length ? 'The answer comes back when the formula is finished.' : names.length && waiting.length ? `Fill in ${waiting.length > 1 ? `${waiting.slice(0, -1).join(', ')} and ${waiting.at(-1)}` : waiting[0]} to see the answer.` : names.length ? 'Fix the box marked on the left to see the answer.' : 'The answer appears here once there’s a formula and some values.')}</p>}
      {s.ok && s.ok.warnings.length > 0 && <ul class="notes">{s.ok.warnings.map((x) => <li>{x}</li>)}</ul>}
      {s.ok && <><span class="lab">Working</span><div class="paper small" dangerouslySetInnerHTML={{ __html: renderBlock(s.ok.block, none) }} /></>}
    </div></div>
  </Modal>
}
