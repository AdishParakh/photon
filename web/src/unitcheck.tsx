import { useEffect, useMemo, useState } from 'preact/hooks'
import { checkUnits, readUnits, withUnits, type Equation, type Quantity, type Status, type Units } from '../../shared/unitcheck'
import { api, q } from './api'
import { Modal } from './dialogs'
import { go, openDoc } from './docs'
import { monaco } from './monaco'
import { esc, math } from './render'
import { base, canEdit, dialog, index, P, root, toast } from './state'
import './unitcheck.css'

const close = () => { dialog.value = undefined }
const MARK: Record<Status, [sign: string, cls: string, name: string]> = { ok: ['✓', 'ok', 'Units match'], bad: ['!', 'bad', 'Units don’t match'], needs: ['?', 'off', 'Not checked'], unsure: ['–', 'off', 'Not checked'], skip: ['–', 'off', 'Not checked'] }
const tex = (t: string) => math(t, false, { ix: index.value, image: () => undefined })
/** Plain words with maths between dollar signs. */
function Say({ t, cls }: { t: string; cls?: string }) {
  const html = useMemo(() => t.split(/\$([^$]+)\$/).map((x, i) => (i % 2 ? tex(x) : esc(x))).join(''), [t])
  return <span class={cls} dangerouslySetInnerHTML={{ __html: html }} />
}
const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`

/** Live numbers, as commands the checker can read: their file is left out of the document’s own text. */
const liveMacros = () => Object.entries(index.value?.macros ?? {}).filter(([k]) => index.value!.live.some((d) => k.startsWith('\\' + d.prefix))).map(([k, v]) => `\\newcommand{${k}}{${v}}`).join('\n')

export function UnitsForm() {
  const [src, setSrc] = useState<{ files: Record<string, string>; order: string[]; root: string }>(), [units, setUnits] = useState<Units>({}), [was, setWas] = useState<Units>({}), [at, setAt] = useState(''), [busy, setBusy] = useState(false), [no, setNo] = useState('')
  const load = () => { setNo(''); api('GET', P('/sources') + q({ root: root.value })).then((s) => { const u = readUnits(s.files[s.root] ?? ''); setUnits(u); setWas(u); setSrc(s) }).catch((e) => setNo((e as Error).message)) }
  useEffect(load, [])
  const r = useMemo(() => src && checkUnits({ ...src, files: { ...src.files, ' live': liveMacros() }, units }), [src, units])
  const set = (x: Units) => setUnits({ ...units, ...x }), used = (u: Units) => JSON.stringify(Object.entries(u).filter(([, v]) => v.trim())), dirty = canEdit.value && used(units) !== used(was)
  const empty = (s: Quantity) => !s.unit.trim(), ready = r?.symbols.filter((s) => empty(s) && s.guesses[0]?.sure) ?? [], n = (...s: Status[]) => r!.equations.filter((e) => s.includes(e.status)).length
  const list = r && [...r.equations.filter((e) => e.status === 'bad'), ...r.equations.filter((e) => e.status !== 'bad')]
  /** Writes the units into the main file, and says how many lines that moved everything after it by. */
  const save = async (): Promise<number | undefined> => {
    if (!dirty) return 0
    setBusy(true)
    try {
      const d = await openDoc(src!.root), old = d.model.getValue(), now = withUnits(old, units)
      if (d.readOnly) throw new Error('You can view this project but not change it.')
      if (now !== old) {
        let i = 0, j = 0
        while (i < old.length && old[i] === now[i]) i++
        while (j < old.length - i && j < now.length - i && old[old.length - 1 - j] === now[now.length - 1 - j]) j++
        d.undo.stopCapturing()
        d.model.pushEditOperations([], [{ range: monaco.Range.fromPositions(d.model.getPositionAt(i), d.model.getPositionAt(old.length - j)), text: now.slice(i, now.length - j) }], () => null)
        d.undo.stopCapturing()
      }
      return now.split('\n').length - old.split('\n').length
    } catch (e) { toast((e as Error).message, 'error') } finally { setBusy(false) }
  }
  const jump = async (e: Equation) => { const by = await save(); if (by === undefined) return; close(); go(e.file, e.line + (e.file === src!.root ? by : 0)) }
  const done = async () => { if (await save() !== undefined) close() }
  const next = (e: KeyboardEvent) => { if (e.key !== 'Enter') return; const all = [...(e.currentTarget as HTMLElement).closest('.syms')!.querySelectorAll('input')]; all[all.indexOf(e.currentTarget as HTMLInputElement) + 1]?.focus() }
  return <Modal wide="more" held={dirty} title="Check the units" foot={<>{!canEdit.value && <span class="left hint">You can try units here, but only people who can edit this project can save them.</span>}{dirty && <span class="left hint">Your units are kept in the document, in one line readers never see.</span>}{dirty && <button onClick={close}>Cancel</button>}<button class="main" disabled={busy} onClick={() => void done()}>{dirty ? 'Save units' : 'Done'}</button></>}>
    {no ? <p class="hint warn" role="alert">Photon couldn’t read this document. {no} <button class="txt" onClick={load}>Try again</button></p> : !r || !list ? <p class="hint">Reading the document…</p> : !list.length ? <p class="hint">There are no equations to check yet. Insert one, then open this again.</p> : <div class="cols units"><div>
      <p class="sum" aria-live="polite">{n('bad') > 0 && <b class="bad">{many(n('bad'), 'doesn’t match', 'don’t match')}</b>}{n('ok') > 0 && <b class="ok">{many(n('ok'), 'matches', 'match')}</b>}{n('needs') > 0 && <span>{many(n('needs'), 'needs units first', 'need units first')}</span>}{n('unsure', 'skip') > 0 && <span>{n('unsure', 'skip')} can’t be checked</span>}</p>
      <div class="finds eqs">{list.map((e) => <button title={`Go to line ${e.line}`} onClick={() => void jump(e)}><i class={MARK[e.status][1]} role="img" aria-label={MARK[e.status][2]}>{MARK[e.status][0]}</i><span><Say cls="eq" t={`$${e.tex}$`} /><Say cls="why" t={e.text} /></span><small>{base(e.file)}:{e.line}</small></button>)}</div>
    </div><div>
      <p class="hint">What is each letter measured in? Type <code>m s^-2</code> or <code>m/s^2</code>, or <code>none</code> for a plain number. The equations are checked as you type.</p>
      {ready.length > 0 && <p><button class="btn" onClick={() => set(Object.fromEntries(ready.map((s) => [s.name, s.guesses[0].unit])))}>Use {many(ready.length, 'unit', 'units')} found in your document</button></p>}
      <div class="syms">{r.symbols.map((s) => <div key={s.name} class={empty(s) ? 'todo' : ''}>
        <label><Say t={`$${s.tex}$`} /><input aria-label={`Unit of ${s.name}`} value={units[s.name] ?? ''} placeholder="Unit" spellcheck={false} autocomplete="off" autocapitalize="off" onFocus={() => setAt(s.name)} onBlur={() => setAt('')} onKeyDown={next} onInput={(e) => set({ [s.name]: e.currentTarget.value })} /></label>
        <div>{s.error && at !== s.name ? <span class="hint warn">{s.error}</span> : empty(s) && s.guesses.slice(0, 2).map((g) => <span class="hint"><button class="txt" aria-label={`Use ${g.unit} for ${s.name}`} onClick={() => set({ [s.name]: g.unit })}>Use {g.unit}</button>{' '}<Say t={g.why} /></span>)}</div>
      </div>)}</div>
      <p class="hint">If a letter stands for two different things, give one of them a subscript, such as <Say t="$T_s$" />, so each can have its own unit.</p>
    </div></div>}
  </Modal>
}
