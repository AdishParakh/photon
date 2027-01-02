import './problem.css'
import { effect, signal } from '@preact/signals'
import { useEffect, useMemo } from 'preact/hooks'
import type { Diagnostic } from '../../server/texlog'
import { explain, packageSpot, type Ctx, type Edit, type Fix, type Help } from '../../shared/fixes'
import { q } from './api'
import { docs, go, onEdit, openDoc } from './docs'
import { monaco } from './monaco'
import { active, base, build, canEdit, dialog, index, P, project, root, toast } from './state'
import { lacking } from './tools'

// What each file says now. Files open in a tab come from the editor, and the rest are fetched once for each version on disk.
const store = new Map<string, { at: string; text: string }>(), loaded = signal(0), typed = signal(0)
const stamp = (path: string) => `${project.value?.id} ${project.value?.tree.find((f) => f.path === path)?.mtime ?? ''}`
const textOf = (path: string) => docs.get(path)?.model.getValue() ?? store.get(path)?.text
const wanted = () => [...new Set([root.value, ...(index.value?.files ?? []), ...(index.value?.bibFiles ?? []), ...(build.value?.diagnostics ?? []).map((d) => d.file)])].filter((p): p is string => !!p && /\.(tex|bib|ltx|cls|sty)$/i.test(p))
async function gather() {
  let fresh = false
  await Promise.all(wanted().map(async (path) => {
    const at = stamp(path)
    if (docs.has(path) || store.get(path)?.at === at) return
    const r = await fetch(P('/raw') + q({ path })).catch(() => undefined)
    if (r?.ok) { store.set(path, { at, text: await r.text() }); fresh = true }
  }))
  if (fresh) loaded.value++
}
const context = (): Ctx => {
  const ix = index.value
  return { root: root.value ?? '', packages: [...(ix?.packages ?? []), ...(ix?.loaded ?? [])], labels: ix?.labels ?? [], cites: ix?.cites ?? [], macros: [...Object.keys(ix?.macros ?? {}), ...Object.keys(ix?.blocks ?? {})], files: (project.value?.tree ?? []).map((f) => f.path), texts: Object.fromEntries(wanted().flatMap((p) => { const t = textOf(p); return t === undefined ? [] : [[p, t]] })) }
}
const unread = (d: Diagnostic): Help => ({ title: d.message, why: 'Look at this line and the one above it for a typing mistake.', fixes: [], file: d.file, line: d.line })
function work(d: Diagnostic): Help {
  const t = textOf(d.file)
  if (t === undefined) return unread(d)
  try { return explain(d, t, context()) } catch (e) { console.warn(e); return unread(d) } // The message alone is better than no list.
}

let watching = false, soon = 0
function watch() {
  if (watching) return
  watching = true
  onEdit.add(() => { clearTimeout(soon); soon = window.setTimeout(() => { typed.value++ }, 300) })
  // The same fixes in the editor itself, when the mouse is over an underlined problem.
  monaco.editor.registerCommand('photon.fix', (_a, d: Diagnostic, label: string) => void applyFix(d, label))
  monaco.languages.registerCodeActionProvider({ scheme: 'photon' }, { provideCodeActions(model, range, about) {
    const path = active.value, actions: monaco.languages.CodeAction[] = []
    if (canEdit.value && path && docs.get(path)?.model === model) for (const d of build.value?.diagnostics ?? []) {
      const h = d.follows || used.value.has(d) ? undefined : helpFor(d)
      if (h?.file === path && h.line >= range.startLineNumber && h.line <= range.endLineNumber) for (const f of h.fixes) if (!f.setup) actions.push({ title: f.label, kind: 'quickfix', diagnostics: about.markers.filter((m) => m.startLineNumber === h.line), command: { id: 'photon.fix', title: f.label, arguments: [d, f.label] } })
    }
    return { actions, dispose() {} }
  } })
  effect(() => { const some = !!build.value?.diagnostics.length; void index.value; void project.value?.tree; if (some) void gather() })
}
let known = new WeakMap<Diagnostic, Help>(), knownAt = '', was: unknown
/** What a problem means, where it is and how to put it right. Worked out once for each build. */
export function helpFor(d: Diagnostic): Help {
  watch()
  const at = `${loaded.value} ${root.value}`
  if (at !== knownAt || was !== index.value) { known = new WeakMap(); knownAt = at; was = index.value }
  let h = known.get(d)
  if (!h) { h = work(d); known.set(d, h) }
  return h
}

const used = signal(new Map<Diagnostic, Help>()), pressed = new Set<Diagnostic>()
/** Make one of the changes helpFor offered. It's all one step to undo in each file, and files that aren't open work too. */
export async function applyFix(d: Diagnostic, label: string): Promise<boolean> {
  if (pressed.has(d) || used.value.has(d)) return false // A second press while the first is still at work.
  const id = project.value?.id, touched = (f?: Fix) => [...new Set([...(f?.edits ?? []).map((e) => e.file), ...(f?.package && root.value ? [root.value] : [])])]
  pressed.add(d)
  try {
    await gather()
    let h = work(d), f = h.fixes.find((f) => f.label === label)
    // Somebody may have typed while a file was opening, and then the change can belong in another file.
    for (let p; (p = touched(f).find((p) => !docs.has(p))); ) {
      if (project.value?.id !== id) return false
      await openDoc(p)
      h = work(d); f = h.fixes.find((f) => f.label === label)
    }
    if (project.value?.id !== id) return false
    if (touched(f).some((p) => docs.get(p)!.readOnly)) throw new Error('You can view this project but not change it.')
    if (!f) { toast('This part has changed since the page was last built, so that no longer fits. Wait for the next build and look again.', 'error'); return false }
    if (f.setup) { dialog.value = { name: 'setup', need: 'package', item: f.setup }; return true }
    const files = new Map<string, Edit[]>()
    for (const e of f.edits ?? []) files.set(e.file, [...(files.get(e.file) ?? []), e])
    if (f.package && root.value) {
      const at = packageSpot(textOf(root.value)!, f.package)
      if (at !== undefined) { const p = docs.get(root.value)!.model.getPositionAt(at); files.set(root.value, [...(files.get(root.value) ?? []), { file: root.value, line: p.lineNumber, col: p.column, endLine: p.lineNumber, endCol: p.column, text: f.line + '\n' }]) }
      if (index.value) index.value = { ...index.value, packages: [...index.value.packages, f.package] }
    }
    for (const [p, list] of files) {
      const o = docs.get(p)!
      o.undo.stopCapturing()
      o.model.pushEditOperations([], list.map((e) => ({ range: new monaco.Range(e.line, e.col, e.endLine, e.endCol), text: e.text })), () => null)
      o.undo.stopCapturing()
    }
    used.value = new Map([...[...used.value].filter(([x]) => build.value?.diagnostics.includes(x)), [d, h]])
    const first = f.edits?.[0]
    if (first) go(first.file, first.line, first.col)
    if (f.package) toast(`Added the ${f.package} package at the top of ${base(root.value!)}.`)
    return true
  } catch (e) { toast((e as Error).message, 'error'); return false } finally { pressed.delete(d) }
}

const open = signal<{ list?: Diagnostic[]; d?: Diagnostic }>({})
/** One line in the list of problems. Clicking it goes there and opens the explanation. */
export function ProblemRow({ d }: { d: Diagnostic }) {
  useEffect(() => { watch(); void gather() }, [])
  const list = build.value?.diagnostics ?? [], done = used.value.get(d), first = list.find((x) => !x.follows && x.severity === 'error') ?? list.find((x) => !x.follows)
  const shown = (open.value.list === list ? open.value.d : first) === d, ix = index.value, now = useMemo(() => (shown && !done ? work(d) : undefined), [shown, done, d, ix, typed.value, loaded.value]), h = done ?? now ?? helpFor(d), fixes = canEdit.value && !done ? h.fixes.filter((f) => !f.setup) : [], lack = fixes.length ? undefined : lacking(d.message)
  return <div class={`problem${shown ? ' open' : ''}${d.follows ? ' after' : ''}`}>
    <div class="prob"><button aria-expanded={shown} onClick={() => { open.value = { list, d: shown && open.value.list === list ? undefined : d }; go(h.file, h.line) }}><i class={done ? 'done' : d.severity} /><span>{h.title}</span><small>{done ? 'Changed' : `${base(h.file)}:${h.line}`}</small></button>
      {lack && <button class="btn" onClick={() => { dialog.value = { name: 'setup', need: 'package', item: lack } }}>Install it</button>}
      {!shown && fixes[0] && !d.follows && <button class="btn" title={fixes[0].label} onClick={() => void applyFix(d, fixes[0].label)}>Fix</button>}</div>
    {shown && <div class="why"><p>{h.why}</p>
      {d.follows && <p class="hint">This one probably comes from another problem in the list, so look at that first.</p>}
      {done ? <p class="hint">Changed. The list updates with the next build. To take it back, undo.</p> : fixes.map((f) => <div class="way"><button class="btn" onClick={() => void applyFix(d, f.label)}>{f.label}</button>
        {f.package && <code class="now">{f.line}</code>}
        {f.show?.map((s) => <Change {...s} />)}</div>)}
      {(d.raw ?? d.message) !== h.title && <details><summary>What LaTeX said</summary><code>{d.raw ?? d.message}{d.near ? `\n${d.near}${d.rest ?? ''}` : ''}</code></details>}</div>}
  </div>
}
/** A line before and after, with the part that's different picked out. Only the piece around it is shown when the line is long. */
function Change({ was, now }: { was: string; now: string }) {
  let a = 0, b = 0
  while (a < was.length && a < now.length && was[a] === now[a]) a++
  while (b < was.length - a && b < now.length - a && was[was.length - 1 - b] === now[now.length - 1 - b]) b++
  const from = a > 50 ? a - 40 : 0, tail = b > 50 ? 40 : b, line = (t: string, kind: 'was' | 'now') => <code class={kind}>{from ? '…' : ''}{t.slice(from, a)}{t.length - b > a && <mark>{t.slice(a, t.length - b)}</mark>}{t.slice(t.length - b, t.length - b + tail)}{tail < b ? '…' : ''}</code>
  return <div class="change" role="group" aria-label="The line before and after">{was.trim() && line(was, 'was')}{now.trim() ? line(now, 'now') : <small>This line is taken out.</small>}</div>
}
