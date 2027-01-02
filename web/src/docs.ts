import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { COLOURS, colourOf } from '../../shared/merge'
import { signal } from '@preact/signals'
import { api, q } from './api'
import { languageOf, monaco } from './monaco'
import { active, canEdit, me, P, project, tabs, toast } from './state'

export { colourOf }

export interface OpenDoc { path: string; id: string; y: Y.Doc; text: Y.Text; model: monaco.editor.ITextModel; provider: WebsocketProvider; undo: Y.UndoManager; readOnly: boolean; /** Until when changes belong to the step before, so that one undo takes back a piece together with what it needed. */ joined: number; view?: monaco.editor.ICodeEditorViewState | null; close: () => void }
export const docs = new Map<string, OpenDoc>()
const opening = new Map<string, Promise<OpenDoc>>()
export let editor: monaco.editor.IStandaloneCodeEditor | undefined
export const setEditor = (e: monaco.editor.IStandaloneCodeEditor | undefined) => { editor = e }
export const onEdit = new Set<(d: OpenDoc, e: monaco.editor.IModelContentChangedEvent) => void>()

/** Join a shared file. Resolves once its text has arrived. */
export function openDoc(path: string): Promise<OpenDoc> {
  const have = docs.get(path)
  if (have) return Promise.resolve(have)
  let p = opening.get(path)
  if (!p) { p = connect(path).finally(() => opening.delete(path)); opening.set(path, p) }
  return p
}

async function connect(path: string): Promise<OpenDoc> {
  const info = await api<{ docId: string; readOnly: boolean }>('GET', P('/doc') + q({ path }))
  const y = new Y.Doc(), text = y.getText('t')
  const provider = new WebsocketProvider(`${location.origin.replace(/^http/, 'ws')}/ws/doc/${project.value!.id}`, info.docId, y, { disableBc: true, maxBackoffTime: 4000 })
  const who = me.value!.who!
  const uid = project.value!.remote ? `${who.id}:${me.value!.settings?.displayName ?? ''}` : who.id
  // Until they give Photon their name, the person on this computer is called Me, which would puzzle a friend.
  provider.awareness.setLocalStateField('user', { name: who.kind === 'local' && who.name === 'Me' ? (project.value!.remote ? 'A friend' : 'Owner') : who.name, id: uid, color: colourOf(uid) })
  provider.on('connection-close', (e: { code: number } | null) => {
    if (e?.code === 4404 || e?.code === 4403) { provider.shouldConnect = false; void replaced(doc) }
  })
  await new Promise<void>((ok, no) => {
    const t = setTimeout(() => { provider.destroy(); no(new Error('That file didn’t open. Check your connection and try again.')) }, 15_000)
    provider.once('sync', () => { clearTimeout(t); ok() })
  })
  const model = monaco.editor.createModel(text.toString(), languageOf(path), monaco.Uri.from({ scheme: 'photon', authority: info.docId.toLowerCase().replace(/[^a-z0-9]/g, 'x'), path: '/' + path }))
  model.updateOptions({ bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false } })
  model.setEOL(monaco.editor.EndOfLineSequence.LF)
  const origin = { local: true }
  const undo = new Y.UndoManager(text, { trackedOrigins: new Set([origin]), captureTimeout: 500 })
  let applying = false, began = 0
  const observer = (e: Y.YTextEvent, tr: Y.Transaction) => {
    if (tr.origin === origin) return
    applying = true
    let i = 0
    const edits: monaco.editor.IIdentifiedSingleEditOperation[] = []
    let old = 0 // positions are taken in the old text, so that all edits can go in together
    for (const op of e.delta) {
      if (op.retain) { old += op.retain; i += op.retain }
      else if (op.insert) { const at = model.getPositionAt(old); edits.push({ range: monaco.Range.fromPositions(at), text: op.insert as string, forceMoveMarkers: tr.origin === undo }) }
      else if (op.delete) { edits.push({ range: monaco.Range.fromPositions(model.getPositionAt(old), model.getPositionAt(old + op.delete)), text: '' }); old += op.delete }
    }
    model.applyEdits(edits)
    if (tr.origin === undo && editor?.getModel() === model && edits.length) {
      const r = edits.at(-1)!
      const at = model.getPositionAt(Math.min(model.getValueLength(), model.getOffsetAt(monaco.Range.getStartPosition(r.range)) + (r.text?.length ?? 0)))
      editor.setPosition(at); editor.revealPositionInCenterIfOutsideViewport(at)
    }
    if (model.getValue() !== text.toString()) model.setValue(text.toString()) // should never happen, but text must never drift
    applying = false
  }
  text.observe(observer)
  const sub = model.onDidChangeContent((e) => {
    // One undo takes back a line, or a couple of seconds of typing. Without this, writing steadily is all one step.
    if (!applying && Date.now() > doc.joined && (Date.now() - began > 2000 || e.changes.some((c) => c.text.includes('\n')))) { undo.stopCapturing(); undo.captureTimeout = 500; began = Date.now() }
    if (!applying) y.transact(() => {
      for (const c of [...e.changes].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
        if (c.rangeLength) text.delete(c.rangeOffset, c.rangeLength)
        if (c.text) text.insert(c.rangeOffset, c.text)
      }
    }, origin)
    onEdit.forEach((f) => f(doc, e))
  })
  const doc: OpenDoc = {
    path, id: info.docId, y, text, model, provider, undo, readOnly: info.readOnly || !canEdit.value, joined: 0,
    close() { docs.delete(doc.path); text.unobserve(observer); sub.dispose(); undo.destroy(); provider.destroy(); y.destroy(); model.dispose() },
  }
  docs.set(path, doc)
  return doc
}

/** Start a step that what comes next belongs to as well. */
export function join(d: OpenDoc) { if (Date.now() > d.joined) d.undo.stopCapturing(); d.undo.captureTimeout = 3000; d.joined = Date.now() + 3000 }
/** End the step, so that the next change is one of its own. */
export function part(d?: OpenDoc) { if (d) { d.joined = 0; d.undo.captureTimeout = 500; d.undo.stopCapturing() } }

/** Goes up when an open file was swapped for a new copy, so the editor takes the new one. */
export const swapped = signal(0)
/** The file was deleted, or swapped for a new copy. Reopen it if it's still there, otherwise close its tab. */
async function replaced(doc: OpenDoc) {
  const path = doc.path, wasActive = active.value === path
  if (docs.get(path) !== doc) return
  doc.close()
  await new Promise((r) => setTimeout(r, 400))
  try {
    await api('GET', P('/doc') + q({ path }))
    if (wasActive && active.value === path) swapped.value++
  } catch {
    if (tabs.value.includes(path)) { closeTab(path); toast(`${path} was removed.`) }
  }
}
export function closeTab(path: string) {
  const i = tabs.value.indexOf(path)
  tabs.value = tabs.value.filter((t) => t !== path)
  if (active.value === path) active.value = tabs.value[Math.min(i, tabs.value.length - 1)]
  docs.get(path)?.close()
}
export function renamed(from: string, to: string) {
  const map = (p: string) => (p === from || p.startsWith(from + '/') ? to + p.slice(from.length) : p)
  for (const [k, d] of [...docs]) if (map(k) !== k) { docs.delete(k); d.path = map(k); docs.set(d.path, d); monaco.editor.setModelLanguage(d.model, languageOf(d.path)) }
  tabs.value = tabs.value.map(map)
  if (active.value) active.value = map(active.value)
}

let pendingLine: [line: number, col: number] | undefined
/** Open a file in a tab, at a line if given. */
export function go(path: string, line?: number, col = 1) {
  if (!tabs.value.includes(path)) tabs.value = [...tabs.value, path]
  if (active.value === path && docs.has(path)) { if (line) jump(line, col) }
  else { pendingLine = line ? [line, col] : undefined; active.value = path }
}
export function jump(line: number, col = 1) {
  if (!editor?.getModel()) return
  editor.setPosition({ lineNumber: line, column: col }); editor.revealLineInCenter(line); editor.focus()
}
export const takeLine = () => { const l = pendingLine; pendingLine = undefined; return l }

/** Colours and name tags for everybody else's cursor. */
export function remoteCursors(ed: monaco.editor.IStandaloneCodeEditor, d: OpenDoc): () => void {
  const marks = ed.createDecorationsCollection(), a = d.provider.awareness
  const style = document.head.appendChild(document.createElement('style'))
  const draw = () => {
    const out: monaco.editor.IModelDeltaDecoration[] = []
    let css = ''
    a.getStates().forEach((s, id) => {
      if (id === d.y.clientID || !s.sel || !s.user) return
      const at = (r: unknown) => Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(r), d.y)?.index
      const x = at(s.sel.a), h = at(s.sel.h)
      if (x == null || h == null) return
      const c = COLOURS.includes(s.user.color) ? s.user.color : COLOURS[0]
      const name = JSON.stringify(String(s.user.name).replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 24))
      const hp = d.model.getPositionAt(h)
      css += `.rc-${id}{border-left:2px solid ${c};margin-left:-1px;position:relative}.rc-${id}::after{content:${name};background:${c}}.rs-${id}{background:${c}33}`
      out.push({ range: monaco.Range.fromPositions(hp), options: { beforeContentClassName: `rcursor rc-${id}${hp.lineNumber === 1 ? ' low' : ''}` } })
      if (x !== h) out.push({ range: monaco.Range.fromPositions(d.model.getPositionAt(Math.min(x, h)), d.model.getPositionAt(Math.max(x, h))), options: { className: `rs-${id}` } })
    })
    style.textContent = css
    marks.set(out)
  }
  const send = () => {
    const s = ed.getSelection()
    if (!s || ed.getModel() !== d.model) return
    const rel = (p: monaco.Position) => Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(d.text, d.model.getOffsetAt(p)))
    a.setLocalStateField('sel', { a: rel(new monaco.Position(s.selectionStartLineNumber, s.selectionStartColumn)), h: rel(s.getPosition()) })
  }
  a.on('change', draw)
  const sub = ed.onDidChangeCursorSelection(() => queueMicrotask(send))
  draw(); send()
  return () => { a.off('change', draw); a.setLocalStateField('sel', null); sub.dispose(); marks.clear(); style.remove() }
}
