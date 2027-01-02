import { spot } from '../../shared/blocks'
import { asTyped, inputName } from '../../shared/typed'
import { findMore } from '../../shared/templates'
import { copyPlain, lacking, readAloud, reading, setup, setupLine, stopReading, watchSetup } from './tools'
import { effect, signal } from "@preact/signals"
import { Component, render, type ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { api, q } from './api'
import { colourOf, closeTab, docs, editor, go, jump, openDoc, onEdit, remoteCursors, renamed, setEditor, swapped, takeLine } from './docs'
import { docFor, findTemplate } from '../../shared/ib'
import { bringPicture, checkUpdate, counted, Dialogs, Modal, UpdateNote } from './dialogs'
import { Home } from './home'
import { Icon } from './icons'
import { comment, footnote, heading, link, list, liveAt, restyle, styleOf, surrounding, wrap } from './insert'
import { FONTS } from '../../shared/fonts'
import { hovers, problems } from './latex'
import { helpFor, ProblemRow } from './problem'
import { startCourse } from './lessons'
import { LiveOverlay } from './live'
import { monaco, useTheme } from './monaco'
import { PdfView } from './pdf'
import { Side } from './sidebar'
import { recheck } from './spell'
import * as S from './state'
import { active, attempt, base, build, building, canEdit, context, cursor, dialog, index, isLocal, IMAGE, me, P, panel, project, pub, pyOut, root, settings, setSettings, side, spellCount, tabs, toast, toasts } from './state'
import 'katex/dist/katex.min.css'
import './style.css'
import { computer, keys, mac } from './os'

effect(() => useTheme(settings.value.theme))

// ---------- project connection ----------
let events: WebSocket | undefined, view: PdfView | undefined, live: LiveOverlay | undefined, ixTimer = 0
const loadIndex = (wait = 60) => { clearTimeout(ixTimer); ixTimer = window.setTimeout(async () => { const r = root.value; if (!r || !project.value) return; const ix = await api('GET', P('/index') + q({ root: r })).catch(() => undefined); if (ix && root.value === r) index.value = ix }, wait) }
let showing = 0, wanted = 0
async function showPdf(id: number) {
  wanted = id
  if (showing || !view) return
  while (wanted && view) {
    const now = showing = wanted, r = root.value!
    wanted = 0
    const ok = await view.load(P('/pdf') + q({ root: r, id: now })).catch(() => false)
    if (ok && !wanted) live?.published(now)
  }
  showing = 0
}
function connect(id: string) {
  const ws = events = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws/events/${id}`)
  ws.onopen = () => { S.online.value = true; if (root.value) ws.send(JSON.stringify({ type: 'root', root: root.value })) }
  ws.onclose = (e) => {
    if (events !== ws) return
    S.online.value = false
    if (e.code === 4403) { toast('The owner switched off this share link.', 'error'); location.hash = '/'; return }
    setTimeout(() => { if (events === ws) connect(id) }, 1500)
  }
  ws.onmessage = async (e) => {
    const m = JSON.parse(e.data)
    if (m.type === 'building' && m.root === root.value) { building.value = true; live?.building(m.id) }
    else if (m.type === 'build' && m.info.root === root.value) {
      building.value = false; build.value = m.info
      if (m.pub && m.pub !== pub.value) { pub.value = m.pub; void showPdf(m.pub) }
      loadIndex(0)
    } else if (m.type === 'tree') { const t = await api('GET', P('/tree')).catch(() => undefined); if (t && project.value) project.value = { ...project.value, ...t } }
    else if (m.type === 'index') loadIndex()
    else if (m.type === 'update') me.value = { ...me.value!, update: m.update }
    else if (m.type === 'people') project.value = { ...project.value!, people: m.people }
    else if (m.type === 'renamed') { renamed(m.from, m.to); if (root.value === m.from) root.value = m.to }
    else if (m.type === 'dictionary') project.value = { ...project.value!, dictionary: [...new Set([...project.value!.dictionary, m.word])] }
    else if (m.type === 'mirror') { if (project.value?.remote) project.value = { ...project.value, remote: { ...project.value.remote, state: m.state, note: m.note } }; if (m.note && /denied|paused/.test(m.state)) toast(m.note, 'error') }
    else if (m.type === 'overleaf') { if (project.value?.overleaf) project.value = { ...project.value, overleaf: { ...project.value.overleaf, busy: m.busy, error: m.error, conflicts: m.conflicts, lastSync: m.lastSync ?? project.value.overleaf.lastSync } }; if (m.conflicts && dialog.value?.name !== 'overleaf') toast('You and a friend on Overleaf changed the same lines. Open Overleaf sync to choose.', 'error') }
    else if (m.type === 'py') {
      if (m.event === 'start') { pyOut.value = { running: true, path: m.path, lines: '' }; panel.value = 'python' }
      else if (m.event === 'out') pyOut.value = { ...pyOut.value, lines: (pyOut.value.lines + m.text).slice(-200_000) }
      else pyOut.value = { ...pyOut.value, running: false, lack: m.lack, status: m.killed ? 'Stopped' : m.code === 0 ? `Finished in ${(m.ms / 1000).toFixed(1)}s` : `Failed${m.error ? `: ${m.error}` : ''}` }
    }
  }
}
effect(() => { const r = root.value; if (r && events?.readyState === 1) events.send(JSON.stringify({ type: 'root', root: r })); build.value = undefined; pub.value = 0; index.value = undefined; if (r) loadIndex(0) })

async function runPython(path: string, approve = false) {
  try { await api('POST', P('/python'), { path, approve }) }
  catch (e) {
    const g = (e as any).data?.guestEdits as string[] | undefined
    if (!g) return toast((e as Error).message, 'error')
    dialog.value = { name: 'confirm', title: 'Run code changed by someone else?', text: 'Other people have edited these Python files. Running a script gives it the same access to your computer as you have, so read the changes first.', list: g, action: 'I’ve checked it. Run it', ok: () => runPython(path, true) }
  }
}
async function showOnPage(path?: string, line?: number) {
  path ??= active.value; line ??= editor?.getPosition()?.lineNumber
  if (!path || !line || !root.value) return
  const r = await api('GET', P('/forward') + q({ root: root.value, path, from: line })).catch(() => ({}))
  if (r.rect) view?.reveal(r.rect, true, true)
}
const rebuild = () => attempt(api('POST', P('/build'), { root: root.value }))
const open = (name: string, more = {}) => { dialog.value = { name, ...more } }

// ---------- editor ----------
/** What had been closed by itself after the cursor, here and on the line it came from, and what Return then took along to a new line. */
let last = { line: 0, text: '' }, before = last, taken: { m: monaco.editor.ITextModel; line: number; text: string } | undefined
/** Say where the cursor is, and what it’s in. */
function tell() {
  const m = editor?.getModel(), at = editor?.getPosition(), s = editor?.getSelection()
  if (!m || !at || !s) return
  // The closing $ is only added on a line that has been coloured in, and straight after Enter it hasn’t been yet.
  ;(m as unknown as { tokenization?: { forceTokenization(line: number): void } }).tokenization?.forceTokenization(at.lineNumber)
  if (last.line !== at.lineNumber) before = last
  last = { line: at.lineNumber, text: added(m, at.lineNumber, at.column) }
  live?.aim()
  cursor.value = { line: at.lineNumber, col: at.column, selected: s.isEmpty() ? 0 : m.getValueInRange(s).split(/\s+/).filter(Boolean).length }
  const tex = m.getLanguageId() === 'latex', c = tex ? surrounding(m, at.lineNumber) : undefined, file = tex && active.value ? liveAt(m, at.lineNumber, active.value, c?.from, c?.to) : undefined
  context.value = file ? { kind: 'data', from: at.lineNumber, to: at.lineNumber, file } : c
}
const odd = (l: string) => (l.match(/(?<!\\)(?:\\\\)*\$/g)?.length ?? 0) % 2 === 1 // an opening $ without its partner
/** What the editor closed by itself, straight after the cursor. */
function added(m: monaco.editor.ITextModel, line: number, col: number) {
  let end = col
  for (let d: monaco.editor.IModelDecoration | undefined; (d = m.getDecorationsInRange(new monaco.Range(line, end, line, end + 1)).find((x) => x.options.inlineClassName === 'auto-closed-character' && x.range.startColumn <= end && x.range.endColumn > end)); ) end = d.range.endColumn
  return m.getLineContent(line).slice(col - 1, end - 1)
}
let shifted: { m: monaco.editor.ITextModel; line: number } | undefined
function tidyKey(ed: monaco.editor.IStandaloneCodeEditor, key: string) {
  const m = ed.getModel(), at = ed.getPosition(), was = shifted
  if (key === '\n' || key === '$') shifted = undefined
  if (key === '\n') taken = m && at && before.text && before.line === at.lineNumber - 1 && m.getLineContent(at.lineNumber).slice(at.column - 1).startsWith(before.text) ? { m, line: at.lineNumber, text: before.text } : undefined
  else if (')]}'.includes(key) && m && at && taken?.m === m && taken.line === at.lineNumber && taken.text[0] === key && m.getLineContent(at.lineNumber).slice(at.column - 1).startsWith(taken.text)) { // typed by hand on the next line, so the one that came along isn't needed
    taken.text = taken.text.slice(1)
    return void ed.executeEdits('typed', [{ range: new monaco.Range(at.lineNumber, at.column, at.lineNumber, at.column + 1), text: '' }])
  }
  const code = key !== '\n' && m && at && m.getLanguageId() === 'latex' ? /(?<!\\)\\verb\*?([^A-Za-z\s*{])((?:(?!\1).)*)\1$/.exec(m.getLineContent(at.lineNumber).slice(0, at.column - 1)) : null
  if (code && m && at) { // a $ or a bracket inside \verb|$| has no partner, so what was closed for it goes
    let open = ''
    for (const c of code[2]) if (c === '$' && open.endsWith('$')) open = open.slice(0, -1); else if ('$([{'.includes(c)) open += c; else if (open && c === ')]}'['([{'.indexOf(open.at(-1)!)]) open = open.slice(0, -1)
    const want = [...open].reverse().map((c) => '$)]}'['$([{'.indexOf(c)]).join('')
    if (want && added(m, at.lineNumber, at.column).startsWith(want)) return void ed.executeEdits('typed', [{ range: new monaco.Range(at.lineNumber, at.column, at.lineNumber, at.column + want.length), text: '' }])
  }
  if ('$)]'.includes(key) && m && at && m.getLanguageId() === 'latex') { // maths like ]0,1[ has been closed by hand, so what was closed for it goes
    const up = m.getLineContent(at.lineNumber).slice(0, at.column - 1), shut = key === '$' ? '$' : `\\${key}`
    if (was?.m === m && was.line === at.lineNumber - 1 && /^[^$]*[^\s$([{\\]\$$/.test(up) && added(m, at.lineNumber, at.column) === '$') { // it was maths over two lines after all
      const end = m.getLineMaxColumn(was.line)
      return void ed.executeEdits('typed', [{ range: new monaco.Range(was.line, end - 1, was.line, end), text: '' }, { range: new monaco.Range(at.lineNumber, at.column, at.lineNumber, at.column + 1), text: '' }])
    }
    if (/(?<!\\)(?:\\\\)*$/.test(up.slice(0, -shut.length)) && up.endsWith(shut) && (key !== '$' || !/(?<!\\)(?:\\\\)*\\\$$/.test(up) && !odd(up))) {
      const n = added(m, at.lineNumber, at.column).lastIndexOf(shut)
      if (n >= 0) return void ed.executeEdits('typed', [{ range: new monaco.Range(at.lineNumber, at.column, at.lineNumber, at.column + n + shut.length), text: '' }])
    }
  }
  if (key === '\n' && m && at && at.lineNumber > 1 && m.getLanguageId() === 'latex' && m.getLineContent(at.lineNumber)[at.column - 1] === '$') { // the $ that Photon closed for you stays with its maths, or with the price it turned out to be
    const up = at.lineNumber - 1, was = m.getLineContent(up), end = was.length + 1
    if (odd(was) && !/(?<!\\)%|\$$/.test(was)) shifted = { m, line: up }, ed.executeEdits('typed', [{ range: new monaco.Range(up, end, up, end), text: '$' }, { range: new monaco.Range(at.lineNumber, at.column, at.lineNumber, at.column + 1), text: '' }])
    return
  }
  if (key === '$' && m && at && m.getLanguageId() === 'latex') { // a sign of money, \$, has no partner
    const l = m.getLineContent(at.lineNumber), up = l.slice(0, at.column - 1)
    if (/(?<!\\)(?:\\\\)*\\\$$/.test(up) && l[at.column - 1] === '$' && odd(l)) ed.executeEdits('typed', [{ range: new monaco.Range(at.lineNumber, at.column, at.lineNumber, at.column + 1), text: '' }])
    return
  }
  if ((key === ')' || key === ']') && m && at && m.getLanguageId() === 'latex') { // in [0,1) the ] that Photon closed for you isn't wanted
    const l = m.getLineContent(at.lineNumber), from = l.lastIndexOf('$', at.column - 2) + 1, part = l.slice(from).split('$')[0], n = (r: RegExp) => part.match(r)?.length ?? 0
    if (l[at.column - 1] === (key === ')' ? ']' : ')') && added(m, at.lineNumber, at.column) && n(/[)\]]/g) > n(/[([]/g) && /maths|display/.test(spot(m.getValue(), m.getOffsetAt(at)).in)) return void ed.executeEdits('typed', [{ range: new monaco.Range(at.lineNumber, at.column, at.lineNumber, at.column + 1), text: '' }])
  }
  if (!'"%[])'.includes(key) || !m || !at || ed.getSelections()?.length !== 1 || !/\.tex$/.test(active.value ?? '')) return
  const fix = asTyped(key, m.getValueInRange(new monaco.Range(1, 1, at.lineNumber, at.column)), m.getLineContent(at.lineNumber).slice(at.column - 1))
  if (fix) ed.executeEdits('typed', [{ range: new monaco.Range(at.lineNumber, at.column - fix.back, at.lineNumber, at.column + (fix.ahead ?? 0)), text: fix.put, forceMoveMarkers: true }])
}
function Editor() {
  const host = useRef<HTMLDivElement>(null), [state, setState] = useState<'ok' | 'loading' | string>('loading')
  useEffect(() => {
    const ed = monaco.editor.create(host.current!, {
      model: null, automaticLayout: true, wordWrap: 'on', fontSize: settings.value.fontSize, fontFamily: 'Menlo, "SF Mono", Consolas, "DejaVu Sans Mono", monospace', lineHeight: 1.6, minimap: { enabled: false }, scrollBeyondLastLine: true, smoothScrolling: true, padding: { top: 12, bottom: 12 },
      linkedEditing: true, readOnlyMessage: { value: 'You can look at this but not change it.' }, quickSuggestions: { other: true, comments: false, strings: true }, acceptSuggestionOnEnter: 'smart', wordBasedSuggestions: 'off', unicodeHighlight: { ambiguousCharacters: false }, renderLineHighlight: 'line', lineNumbersMinChars: 3, occurrencesHighlight: 'off', stickyScroll: { enabled: false }, bracketPairColorization: { enabled: false }, guides: { indentation: false }, fixedOverflowWidgets: true, tabSize: 2, 'semanticHighlighting.enabled': false, accessibilitySupport: 'auto',
    })
    setEditor(ed)
    const C = monaco.KeyCode, M = monaco.KeyMod, run = (k: number, f: () => void) => ed.addCommand(k, f), cur = () => docs.get(active.value ?? '')
    run(M.CtrlCmd | C.KeyZ, () => cur()?.undo.undo()); run(M.CtrlCmd | M.Shift | C.KeyZ, () => cur()?.undo.redo()); if (!mac) run(M.CtrlCmd | C.KeyY, () => cur()?.undo.redo())
    const tex = (f: () => void) => () => { if (ed.getModel()?.getLanguageId() === 'latex') f() }
    run(M.CtrlCmd | C.KeyB, tex(() => wrap('textbf'))); run(M.CtrlCmd | C.KeyI, tex(() => wrap('textit'))); run(M.CtrlCmd | C.KeyU, tex(() => wrap('underline')))
    const off = [
      hovers(ed), problems(ed),
      effect(() => ed.updateOptions({ fontSize: settings.value.fontSize })),
      ...[ed.onDidChangeCursorPosition(tell), (ed as unknown as { onDidType(f: (k: string) => void): monaco.IDisposable }).onDidType((k) => tidyKey(ed, k))].map((d) => () => d.dispose()),
    ]
    const pic = (e: ClipboardEvent | DragEvent) => {
      const t = 'clipboardData' in e ? e.clipboardData : e.dataTransfer, moved = t?.getData('photon/path') ?? '', f = [...(t?.files ?? [])].find((x) => /^(image\/.+|application\/pdf)$/.test(x.type))
      if (ed.getModel()?.getLanguageId() !== 'latex' || ed.getOption(monaco.editor.EditorOption.readOnly) || !(f ? e.type === 'drop' || !t!.getData('text/plain') : IMAGE.test(moved))) return
      e.preventDefault(); e.stopPropagation()
      if (e.type === 'drop') { const at = ed.getTargetAtClientPoint((e as DragEvent).clientX, (e as DragEvent).clientY)?.position; if (at) ed.setPosition(at) }
      if (f) void bringPicture(f); else dialog.value = { name: 'figure', file: moved }
    }
    host.current!.addEventListener('paste', pic, true); host.current!.addEventListener('drop', pic, true)
    const check = () => recheck()
    onEdit.add(check)
    return () => { off.forEach((f) => f()); onEdit.delete(check); setEditor(undefined); ed.dispose() }
  }, [])
  const path = active.value
  useEffect(() => {
    const ed = editor!
    let off: (() => void) | undefined, gone = false
    if (!path) { ed.setModel(null); setState('ok'); return }
    if (!docs.has(path)) setState('loading')
    openDoc(path).then((d) => {
      if (gone) return
      ed.setModel(d.model); ed.updateOptions({ readOnly: d.readOnly })
      if (d.view) ed.restoreViewState(d.view)
      host.current!.style.visibility = 'visible' // a hidden editor can’t be given the keyboard, and the first words typed would be lost
      const l = takeLine(); if (l) jump(...l); else ed.focus()
      tell()
      off = remoteCursors(ed, d); setState('ok')
      if (/\.tex$/.test(path) && path !== root.value) void api('GET', P('/root') + q({ path })).then((r) => { if (r.root && active.value === path) root.value = r.root }).catch(() => {})
    }, (e) => { if (!gone) setState(e.message) })
    return () => { gone = true; const d = docs.get(path); if (d && ed.getModel() === d.model) d.view = ed.saveViewState(); off?.() }
  }, [path, swapped.value])
  return <div class="edwrap"><div class="ed" ref={host} style={{ visibility: path && state === 'ok' ? 'visible' : 'hidden' }} />{!path ? <div class="empty"><p>Pick a file on the left to start writing.</p></div> : state !== 'ok' && <div class="empty"><p>{state === 'loading' ? 'Opening…' : state}</p></div>}</div>
}

function Page() {
  const el = useRef<HTMLDivElement>(null), dock = useRef<HTMLDivElement>(null), [at, setAt] = useState([0, 0])
  useEffect(() => {
    const v = view = new PdfView(el.current!)
    live = new LiveOverlay(v, dock.current!)
    v.onPage = (n, of) => setAt([n, of])
    v.onPoint = async (page, x, y) => { const r = await api('GET', P('/inverse') + q({ root: root.value!, page, x, y })).catch(() => ({})); if (r.path) go(r.path, r.line); getSelection()?.removeAllRanges() }
    if (pub.value) void showPdf(pub.value)
    return () => { live?.destroy(); v.destroy(); view = live = undefined }
  }, [])
  useEffect(() => { view?.clear(); live?.hide(); if (root.value) view?.el.scrollTo({ top: 0 }) }, [root.value])
  useEffect(() => live?.hide(), [active.value])
  const b = build.value, errs = b?.diagnostics.filter((d) => d.severity === 'error') ?? [], worst = errs.find((d) => !d.follows) ?? errs[0], help = worst && helpFor(worst), lack = worst && !help.fixes.some((f) => f.edits) ? lacking(worst.message) : undefined
  const apart = !errs.length && /\.tex$/.test(active.value ?? '') && root.value && index.value?.root === root.value && !index.value.files.includes(active.value!)
  return <section class="pdfpane" aria-label="Finished page">
    <div class="pbar"><span>{at[1] ? `Page ${at[0]} of ${at[1]}` : ''}</span><i />
      <button class="icon" title="Smaller" aria-label="Zoom out" onClick={() => view?.setZoom(view.scale / 1.15)}>−</button><button class="txt" onClick={() => view?.setZoom('fit')}>Fit</button><button class="icon" title="Larger" aria-label="Zoom in" onClick={() => view?.setZoom(view.scale * 1.15)}>+</button>
      <a class="btn" href={pub.value ? P('/pdf') + q({ root: root.value, download: 1 }) : undefined} aria-disabled={!pub.value}><Icon n="down" s={15} /> PDF</a></div>
    {lack ? <button class="held" onClick={() => need('package', lack)}><b>{lack} isn’t installed.</b> Click here and Photon can add it.</button> : help && !(b?.need === 'trust' && isLocal.value) && <button class="held" title="See what it means and how to fix it" onClick={() => { panel.value = 'problems'; go(help.file, help.line) }}><b>{b!.held ? 'Showing the last good page.' : 'Something needs fixing.'}</b> {base(help.file)} line {help.line}: {help.title}</button>}
    {b?.need === 'trust' && isLocal.value && <button class="held" onClick={askTrust}><b>This page isn’t being built.</b> Other people can edit this document. Click here to read what that means and decide.</button>}
    {apart && <p class="held apart">{base(active.value!)} isn’t part of {base(root.value!)} yet, so it doesn’t show here. To bring it in, write <code>{`\\input{${inputName(active.value!, root.value!)}}`}</code> where you want it.</p>}
    <div class="pdf" ref={el} tabIndex={0} aria-label="PDF preview" />
    {!pub.value && <div class="empty over"><p>{!root.value ? 'Open a .tex file to see its page here.' : !me.value?.tex ? <NeedTex /> : b?.need === 'trust' ? 'The page isn’t being built, because other people can edit this document.' : b && !b.hasPdf ? (errs.length ? 'LaTeX couldn’t make a page yet. Check the problems below.' : 'There’s nothing on the page yet. Start writing between \\begin{document} and \\end{document}, and it appears here.') : 'Building the page for the first time…'}</p></div>}
    <div class="dock" ref={dock} hidden />
  </section>
}

const askOlder = () => { if (project.value?.role !== 'view') dialog.value = { name: 'confirm', title: 'Save these files in today’s format?', text: 'This document has files from an older program, which wrote accents and symbols in a different way. Photon can save them as UTF-8, which every LaTeX can read, including Overleaf. The words stay the same, and Photon keeps a copy of the old files.', action: 'Save them as UTF-8', ok: async () => { const r = await attempt(api<{ changed: string[] }>('POST', P('/modernise'))); if (r) { swapped.value++; toast(`${r.changed.length === 1 ? 'One file was' : `${r.changed.length} files were`} saved as UTF-8.`) } } } }
const askTrust = () => { dialog.value = { name: 'confirm', title: 'Do you trust everyone who can edit this?', text: 'LaTeX can read the files on your computer. On a Mac, Photon locks it into the document’s folder when other people can edit, but Windows has no such lock. Someone who can edit this document could make it copy text from your other files into the PDF. Only agree if you know and trust everyone with an “edit” link.', action: 'I trust them. Build it', ok: async () => { await api('POST', P('/trust')); await rebuild() } } }
const need = (what: string, item?: string) => { dialog.value = { name: 'setup', need: what, item } }
const NeedTex = ({ home }: { home?: boolean }) => setup.value?.running ? <>{setup.value.what === 'tex' ? 'Installing LaTeX. ' : ''}{setupLine(setup.value)}</> : me.value?.canInstall ? <>{home ? 'Photon needs LaTeX to turn your writing into a PDF, and it isn’t on this computer yet.' : 'Your page will appear here once LaTeX is installed.'}<br /><button class="btn" onClick={() => need('tex')}>Install LaTeX</button></> : isLocal.value ? <>Photon needs LaTeX to turn your writing into a PDF, and it isn’t on this computer yet.<br /><button class="btn" onClick={() => need('tex')}>How to get LaTeX</button></> : <>LaTeX isn’t installed on this computer, so there’s no page to show.</>

// ---------- ribbon ----------
// These live outside Ribbon. Made inside it, every button would be replaced on each update, and a press that was under way would be lost.
const readOnly = () => !canEdit.value || !active.value?.endsWith('.tex')
const Big = ({ n, i, f, k }: { n: string; i: string; f: () => void; k?: string }) => <button class="big" disabled={readOnly()} title={k ? `${n} (${keys(k)})` : n} onMouseDown={(e) => e.preventDefault()} onClick={f}><Icon n={i} s={20} /><span>{n}</span></button>
const Small = ({ n, f, children }: { n: string; f: () => void; children: any }) => <button class="small" disabled={readOnly()} title={keys(n)} aria-label={keys(n)} onMouseDown={(e) => e.preventDefault()} onClick={f}>{children}</button>
function Ribbon() {
  const ed = active.value?.endsWith('.tex'), ro = !canEdit.value || !ed, c = context.value
  const ix = index.value, pt = ix?.fontSize ?? 10, whole = ro || !root.value
  void cursor.value
  const style = ed && editor?.getModel() ? styleOf(editor.getModel()!, cursor.value.line) : ''
  return <div class="ribbon" role="toolbar" aria-label="Formatting">
    <div class="grp"><div class="pickers"><select aria-label="Style" disabled={ro} value={style} onChange={(e) => heading(e.currentTarget.value)}><option value="">Normal text</option>{index.value?.outline.some((o) => o.level === 1) && <option value="chapter">Chapter</option>}<option value="section">Heading</option><option value="subsection">Subheading</option><option value="subsubsection">Small heading</option></select>
        <select aria-label="Font" title="Font for the whole document" disabled={whole} value={ix?.pick ?? ''} onChange={(e) => void restyle({ font: e.currentTarget.value })}><option value="">Default font</option>{FONTS.map((f) => <option value={f.id}>{f.name}{f.note ? ` (${f.note})` : ''}</option>)}</select>
        <select class="size" aria-label="Text size" title="Text size for the whole document, in points" disabled={whole} value={String(pt)} onChange={(e) => void restyle({ size: +e.currentTarget.value })}>{[...new Set([10, 11, 12, pt])].sort((a, b) => a - b).map((n) => <option value={String(n)}>{n} pt</option>)}</select></div>
      <div class="set"><Small n="Bold (⌘B)" f={() => wrap('textbf')}><b>B</b></Small><Small n="Italic (⌘I)" f={() => wrap('textit')}><i>I</i></Small><Small n="Underline (⌘U)" f={() => wrap('underline')}><u>U</u></Small><Small n="Bullet list" f={() => list('itemize')}><Icon n="ul" /></Small><Small n="Numbered list" f={() => list('enumerate')}><Icon n="ol" /></Small><Small n="Turn into a comment, or back (⌘/)" f={comment}><span class="pct">%</span></Small></div></div>
    <div class="grp"><Big n="Equation" i="eq" k="⌘E" f={() => open('equation')} /><Big n="Symbol" i="sym" f={() => open('symbol')} /><Big n="Figure" i="figure" f={() => open('figure')} /><Big n="Table" i="table" f={() => open('table')} /><Big n="Graph" i="graph" f={() => open('graph')} /><Big n="Drawing" i="draw" f={() => open('draw')} /></div>
    <div class="grp"><Big n="Live data" i="live" f={() => open('live')} /><Big n="Uncertainty" i="pm" f={() => open('uncertain')} /></div>
    <div class="grp"><Big n="Refer to" i="ref" k="⌘⇧R" f={() => open('refer')} /><Big n="Cite" i="cite" k="⌘⇧C" f={() => open('cite')} /><Big n="Footnote" i="foot" f={footnote} /><Big n="Link" i="link" f={() => open('ask', { title: 'Add a link', label: 'Web address', action: 'Add link', value: 'https://', ok: link })} /></div>
    <div class="grp">{findTemplate(build.value?.template) && <button class="big" disabled={!root.value || !canEdit.value} title="Give this document the layout of a subject’s IA or EE" onClick={() => open('format')}><Icon n="files" s={20} /><span>IB format</span></button>}<button class="big" disabled={!root.value} title="Look for anything to fix before you hand it in" onClick={() => open('check')}><Icon n="check" s={20} /><span>Check</span></button><button class="big" disabled={!root.value} title="Check that the units in your equations match" onClick={() => open('units')}><Icon n="units" s={20} /><span>Units</span></button></div>
    {c && !ro && <div class="grp ctx"><button class="btn" title={`Edit this ${c.kind}`} onMouseDown={(e) => e.preventDefault()} onClick={() => open(c.kind, c.file ? { file: c.file } : { edit: { from: c.from, to: c.to } })}><Icon n="edit" s={15} /> Edit this {c.kind}</button></div>}
    {active.value?.endsWith('.py') && project.value?.python && <div class="grp ctx"><button class="btn" onClick={() => (pyOut.value.running ? void api('POST', P('/python'), { stop: true }) : void runPython(active.value!))}><Icon n={pyOut.value.running ? 'stop' : 'play'} s={14} /> {pyOut.value.running ? 'Stop' : 'Run this script'}</button></div>}
  </div>
}

function Panel() {
  const list = build.value?.diagnostics ?? [], py = pyOut.value, pre = useRef<HTMLPreElement>(null)
  useEffect(() => { pre.current?.scrollTo({ top: 1e9 }) }, [py.lines])
  if (!panel.value) return null
  return <section class="panel" aria-label={panel.value === 'problems' ? 'Problems' : 'Python output'}><div class="ptabs"><button class={panel.value === 'problems' ? 'on' : ''} onClick={() => { panel.value = 'problems' }}>Problems{list.length ? ` (${list.length})` : ''}</button>{project.value?.python && <button class={panel.value === 'python' ? 'on' : ''} onClick={() => { panel.value = 'python' }}>Python</button>}<i />{panel.value === 'python' && py.running && <button onClick={() => void api('POST', P('/python'), { stop: true })}>Stop</button>}<button class="icon" aria-label="Close panel" onClick={() => { panel.value = '' }}><Icon n="x" s={14} /></button></div>
    {panel.value === 'problems' ? <div class="probs">{list.map((d) => <ProblemRow d={d} />)}{!list.length && <p class="hint pad">No problems. The document builds cleanly.</p>}</div>
      : <>{py.lack && me.value?.canInstall && <p class="pad">Your script needs <b>{py.lack}</b>. <button class="btn" onClick={() => need('module', py.lack)}>Install it</button></p>}<pre ref={pre}>{py.path ? `▶ ${py.path}\n` : 'Open a .py file and press “Run this script”. If it makes a figure or table your document uses, the page updates by itself.'}{py.lines}{py.status && !py.running ? `\n${py.status}` : ''}</pre></>}</section>
}

function Status() {
  const b = build.value, e = b?.diagnostics.filter((d) => d.severity === 'error').length ?? 0, w = (b?.diagnostics.length ?? 0) - e, p = project.value!, c = cursor.value
  const r = p.remote, o = p.overleaf, t = findTemplate(b?.template), d = t && b && docFor(t, b.root), n = t && b ? counted(b, t) : 0, lim = findMore(b?.template)?.words
  return <footer class="status"><button onClick={() => { panel.value = panel.value === 'problems' ? '' : 'problems' }}><i class={`lamp ${e ? 'bad' : building.value ? 'busy' : b && me.value?.tex ? 'good' : ''}`} />{e ? `${e} error${e > 1 ? 's' : ''}` : !me.value?.tex ? 'No LaTeX yet' : b ? 'No errors' : 'Not built yet'}{w ? `, ${w} warning${w > 1 ? 's' : ''}` : ''}</button>
    {b && me.value?.tex && <span title="How long the last build took">{(b.ms / 1000).toFixed(1)}s</span>}
    {t && b ? <button class={d?.limit && n > d.limit ? 'bad' : ''} title="How it’s marked, and what counts" onClick={() => open('rules')}>{t.pages ? `${b.pages} of ${t.pages[0]} to ${t.pages[1]} pages` : !b.words ? 'Counting words…' : `${n.toLocaleString()}${d?.limit ? ` of ${d.limit.toLocaleString()}` : ''} words`}</button>: lim && b?.words ? <button class={b.words.text > lim ? 'bad' : ''} title="Check before handing in" onClick={() => open('check')}>{`${b.words.text.toLocaleString()} of ${lim.toLocaleString()} words`}</button> : b?.words && <span title={`Headings: ${b.words.headers}. Captions and notes: ${b.words.other}.`}>{b.words.text.toLocaleString()} {b.words.text === 1 ? 'word' : 'words'}</span>}
    {c.selected > 0 && <span>{c.selected} selected</span>}
    {spellCount.value > 0 && <span>{spellCount.value} spelling</span>}
    {setup.value?.running && <button onClick={() => need(setup.value!.what === 'tex' ? 'tex' : 'package')}>{setupLine(setup.value)}</button>}
    {reading.value && <button onClick={stopReading}>Stop reading</button>}
    <i class="gap" />
    {!S.online.value && <span class="warn">Reconnecting…</span>}
    {r && <span class={r.state === 'live' ? '' : 'warn'} title={r.note}>{({ live: 'In step with friends', connecting: 'Connecting to friends…', offline: 'Offline. Changes will merge later', denied: 'Access removed', paused: 'Syncing paused' } as any)[r.state ?? 'connecting']}</span>}
    {o && <button onClick={() => open('overleaf')} class={o.error || o.conflicts ? 'warn' : ''}>{o.busy ? 'Overleaf: syncing…' : o.conflicts ? 'Overleaf: choose a version' : o.error ? 'Overleaf: needs attention' : 'Overleaf: in step'}</button>}
    <span>Line {c.line}, column {c.col}</span>
    <button onClick={() => open('keys')}>Shortcuts</button></footer>
}

/** A file's name, with as many of its folders as it takes to tell it from the other open tabs. */
const tabName = (t: string) => { const end = (x: string, n: number) => x.split('/').slice(-n).join('/'); let n = 1; while (n < t.split('/').length && tabs.value.some((x) => x !== t && end(x, n) === end(t, n))) n++; return end(t, n) }
function Workspace() {
  const p = project.value!, drag = (which: 'split' | 'side') => (e: PointerEvent) => {
    const t = e.currentTarget as HTMLElement
    t.setPointerCapture(e.pointerId)
    const box = t.parentElement!.getBoundingClientRect()
    const mv = (m: PointerEvent) => (which === 'split' ? setSettings({ split: Math.min(80, Math.max(20, ((m.clientX - box.left) / box.width) * 100)) }) : setSettings({ side: Math.min(480, Math.max(160, m.clientX - box.left - 58)) }))
    t.addEventListener('pointermove', mv); t.addEventListener('pointerup', () => t.removeEventListener('pointermove', mv), { once: true })
  }
  const others = p.people.filter((x) => x.id !== me.value!.who!.id).map((x) => (x.id === 'local' && x.name === 'Me' ? { ...x, name: 'Owner' } : x)), more = useState(false)
  const menuBox = useRef<HTMLDivElement>(null)
  // Closes on a press anywhere else, or Escape, but never while one of its own items is being pressed.
  useEffect(() => { if (!more[0]) return; const away = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuBox.current?.contains(e.target as globalThis.Node)) more[1](false) }; addEventListener('pointerdown', away, true); addEventListener('keydown', away); return () => { removeEventListener('pointerdown', away, true); removeEventListener('keydown', away) } }, [more[0]])
  const roots = [...new Set([...(root.value ? [root.value] : []), ...p.tree.filter((f) => /\.tex$/.test(f.path) && !/(^|\/)(backups?|build|generated)\//i.test(f.path)).map((f) => f.path)])].slice(0, 60)
  return <div class="work">
    <header class="top"><button class="icon" title="All projects" aria-label="All projects" onClick={() => { location.hash = '/' }}><Icon n="home" /></button><h1>{p.name}</h1>
      {roots.length > 1 && <label class="rootsel" title="Which document to show on the right">Showing<select value={root.value ?? ''} onChange={(e) => { root.value = e.currentTarget.value; go(e.currentTarget.value) }}>{roots.map((r) => <option value={r}>{base(r) === 'main.tex' && r.includes('/') ? r : base(r)}</option>)}</select></label>}
      <i class="gap" />
      <div class="people">{others.slice(0, 6).map((x) => <span title={`${x.name}${x.role === 'view' ? ' (viewing)' : ''}`} style={{ background: colourOf(x.id) }}>{x.name.slice(0, 1).toUpperCase()}</span>)}</div>
      <button class="btn" onClick={() => open('share')}><Icon n="share" s={15} /> Share</button>
      <div class="more" ref={menuBox}><button class="btn" aria-expanded={more[0]} onClick={() => more[1](!more[0])}>More</button>{more[0] && <div class="menu" onClick={() => more[1](false)}>
        {isLocal.value && <button onClick={() => open('overleaf')}>Sync with Overleaf</button>}{!findTemplate(build.value?.template) && <button disabled={!root.value || !canEdit.value} onClick={() => open('format')}>Format as IB work</button>}{canEdit.value && <button disabled={!active.value} onClick={() => open('history')}>History of this file</button>}{p.role === 'owner' && <button onClick={() => open('record')}>Record of your drafts</button>}{canEdit.value && <button disabled={!active.value?.endsWith('.tex')} onClick={() => void editor?.getAction('editor.action.formatDocument')?.run()}>Tidy the code</button>}<button onClick={() => void copyPlain()}>Copy as plain text</button><button onClick={readAloud}>Read aloud from the cursor</button><button onClick={() => void rebuild()}>Rebuild from scratch</button><button onClick={() => window.open(P('/zip'))}>Download everything (.zip)</button><button onClick={() => open('keys')}>Keyboard shortcuts</button></div>}</div></header>
    <UpdateNote /><Ribbon />
    <main class="mainrow" style={{ '--side': `${side.value ? settings.value.side : 0}px` } as any}><Side />{side.value && <div class="grip" onPointerDown={drag('side')} role="separator" aria-orientation="vertical" aria-label="Resize side panel" />}
      <div class="split" style={{ '--l': `${settings.value.split}%` } as any} onPointerDownCapture={() => { if (side.value && matchMedia('(max-width: 820px)').matches) side.value = '' }}><section class="left" aria-label="Editor"><div class="tabs" role="tablist">{tabs.value.map((t) => <div class={t === active.value ? 'tab on' : 'tab'}><button role="tab" aria-selected={t === active.value} title={t} onClick={() => { active.value = t }} onAuxClick={(e) => { if (e.button === 1) closeTab(t) }}>{tabName(t)}</button><button class="x" aria-label={`Close ${tabName(t)}`} onClick={() => closeTab(t)}>×</button></div>)}</div><Editor /><Panel /></section>
        <div class="grip" onPointerDown={drag('split')} role="separator" aria-orientation="vertical" aria-label="Resize page" /><Page /></div></main>
    <Status />
  </div>
}

// ---------- outside a project ----------
function Gate({ token }: { token?: string }) {
  const m = me.value!, [f, setF] = useState<Record<string, string>>({}), [mode, setMode] = useState(m.firstRun ? 'signup' : 'login'), [inv, setInv] = useState<any>(), [err, setErr] = useState('')
  useEffect(() => { if (token) api('GET', `/api/invite/${token}`).then(setInv, (e) => setErr(e.message)) }, [token])
  const F = ({ k, n, t }: { k: string; n: string; t?: string }) => <label>{n}<input type={(t ?? 'text') as 'text'} autocomplete={k === 'password' ? (mode === 'login' ? 'current-password' : 'new-password') : k === 'name' ? 'username' : 'off'} value={f[k] ?? ''} onInput={(e) => { f[k] = e.currentTarget.value }} /></label>
  const send = async (e: Event) => { e.preventDefault(); setErr(''); setF({ ...f }); try { if (token) { const r = await api('POST', '/api/join', { token, name: f.name }); history.replaceState(null, '', '/'); location.hash = `/p/${r.projectId}`; location.reload() } else { await api('POST', `/api/${mode}`, f); location.reload() } } catch (x) { setErr((x as Error).message) } }
  return <div class="home"><form class="gate form" onSubmit={send}><img src="/icon.svg" alt="" width="52" height="52" />
    {token ? <><h1>{inv ? `Join “${inv.project}”` : 'Join a project'}</h1>{inv && <p>{inv.role === 'edit' ? 'You’ll be able to edit it together.' : 'You’ll be able to view it, but not change it.'}</p>}{inv && !m.who && F({ k: 'name', n: 'Your name' })}</> : m.mode === 'desktop' ? <><h1>Open Photon from the app</h1><p>This address only works from the Photon app on this computer, or with a share link.</p></> : <><h1>{mode === 'login' ? 'Sign in' : 'Create your account'}</h1>{F({ k: 'name', n: 'Name' })}{F({ k: 'password', n: 'Password', t: 'password' })}{mode === 'signup' && F({ k: 'code', n: m.firstRun ? 'Sign-up code (printed in the server’s log)' : 'Sign-up code' })}</>}
    {token && inv && m.phone && /iPhone|iPod/.test(navigator.userAgent) && <><a class="btn main" href={`${m.phone}#/j/${encodeURIComponent(location.origin)}/${token}`}>Open in Photon for iPhone</a><p class="hint">If Photon is on your Home Screen, open it there and choose Join a friend, then paste this link.</p></>}
    {err && <p class="err">{err}</p>}{(token ? inv : m.mode === 'hosted') && <button class="main">{token ? 'Join' : mode === 'login' ? 'Sign in' : 'Create account'}</button>}
    {!token && m.mode === 'hosted' && <button type="button" class="txt" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>{mode === 'login' ? 'I have a sign-up code' : 'I already have an account'}</button>}</form></div>
}
function Preview() { const p = dialog.value?.name === 'preview' && dialog.value.path; if (!p) return null; const u = P('/raw') + q({ path: p }); return <Modal wide title={base(p)}>{/\.(pdf|eps)$/i.test(p) ? <p><a class="btn" href={u + '&download=1'}><Icon n="down" s={15} /> Download this file</a></p> : <img class="full" src={u} alt={base(p)} />}</Modal> }

const route = signal(location.hash.slice(1) || "/")
addEventListener('hashchange', () => { route.value = location.hash.slice(1) || '/' })
async function enter(id: string) {
  leave()
  try { project.value = await api('GET', `/api/p/${id}`) } catch (e) { toast((e as Error).message, 'error'); location.hash = '/'; return }
  connect(id)
  const p = project.value!, saved = JSON.parse(localStorage.getItem(`photon-tabs-${id}`) ?? 'null'), ok = (x?: string) => !!x && p.tree.some((t) => t.path === x)
  tabs.value = (saved?.tabs ?? []).filter(ok)
  const r = ok(saved?.root) ? saved.root : undefined
  const main = p.tree.find((t) => t.path === 'main.tex') ?? p.tree.filter((t) => /\.tex$/.test(t.path) && !/(^|\/)(backups?|build|generated|sections?|chapters?|figures?|tables?)\//i.test(t.path)).sort((a, b) => a.path.split('/').length - b.path.split('/').length || b.size - a.size)[0]
  const start = ok(saved?.active) ? saved.active : main?.path
  root.value = r ?? (main ? (await api('GET', P('/root') + q({ path: start && /\.tex$/.test(start) ? start : main.path })).catch(() => ({}))).root ?? main.path : undefined)
  if (start) go(start)
}
function leave() { if (project.value) dialog.value = undefined; stopReading(); const w = events; events = undefined; w?.close(); for (const t of [...docs.values()]) t.close(); active.value = undefined; tabs.value = []; root.value = undefined; project.value = undefined; context.value = undefined; panel.value = '' }
effect(() => { const p = project.value; if (p && active.value) localStorage.setItem(`photon-tabs-${p.id}`, JSON.stringify({ tabs: tabs.value, active: active.value, root: root.value })) })

function App() {
  const r = route.value, id = /^\/p\/([\w-]+)/.exec(r)?.[1], token = /^\/j\/([\w-]+)/.exec(location.pathname)?.[1]
  useEffect(() => { if (id && me.value?.who) void enter(id); else leave() }, [id])
  useEffect(() => { document.title = project.value ? `${project.value.name} · Photon` : 'Photon' }, [project.value?.name])
  return <>{(!id || !project.value) && <div class="dragbar" />}{token || !me.value?.who ? <Gate token={token} /> : me.value.who.kind === 'guest' && !id ? <div class="home"><div class="gate"><h1>You’re signed in as a guest</h1><p>Open your share link again to get back to the project.</p></div></div> : !id ? <Home need={<NeedTex home />} /> : project.value ? <Workspace key={project.value.id} /> : <div class="empty"><p>Opening…</p></div>}<Dialogs /><Preview /><div class="toasts" role="status">{toasts.value.map((t) => <div class={t.kind} key={t.id}>{t.text}</div>)}</div></>
}
/** If drawing the page ever goes wrong, say so and offer a way back, rather than leaving an empty window. */
class Guard extends Component<{ children?: ComponentChildren }, { oops?: string }> {
  state: { oops?: string } = {}
  static getDerivedStateFromError(e: unknown) { return { oops: String((e as Error)?.message ?? e).slice(0, 300) } }
  componentDidCatch(e: unknown) { console.error(e) }
  render() {
    return this.state.oops === undefined ? this.props.children : <div class="home"><div class="dragbar" /><div class="gate"><h1>Something went wrong on this page</h1><p>Your writing is saved. Opening the page again usually fixes it.</p><button class="main" onClick={() => location.reload()}>Open it again</button><button class="txt" onClick={() => { location.hash = '/'; location.reload() }}>Go to all projects</button><p class="hint">If it keeps happening, tell whoever gave you Photon: {this.state.oops}</p></div></div>
  }
}
const commands: Record<string, () => void> = { undo: () => (document.activeElement?.closest('.monaco-editor') ? docs.get(active.value ?? '')?.undo.undo() : document.execCommand('undo')), redo: () => (document.activeElement?.closest('.monaco-editor') ? docs.get(active.value ?? '')?.undo.redo() : document.execCommand('redo')), settings: () => open('settings'), keys: () => open('keys'), home: () => { location.hash = '/' }, closeTab: () => { if (active.value && !dialog.value) closeTab(active.value) } }
commands.update = () => void checkUpdate()
commands.learn = () => void startCourse()
window.photon?.onMenu((c) => commands[c]?.())
if (window.photon && mac) document.documentElement.classList.add('mac')
addEventListener('keydown', (e) => {
  if (!project.value || dialog.value || !(mac ? e.metaKey : e.ctrlKey && !e.getModifierState('AltGraph'))) return // AltGr types letters on many keyboards, and Windows reports it as Ctrl+Alt
  const k = e.key.toLowerCase(), go2 = (f: () => void) => { e.preventDefault(); e.stopPropagation(); f() }, tex = active.value?.endsWith('.tex') && canEdit.value
  if (e.altKey && e.code === 'KeyJ') go2(() => void showOnPage())
  else if (e.altKey && e.code === 'KeyB') go2(() => void rebuild())
  else if (e.altKey) return
  else if (k === 'p' && !e.shiftKey) go2(() => open('open'))
  else if (k === 's') go2(() => toast('Everything saves by itself.'))
  else if (k === 'f' && e.shiftKey) go2(() => { side.value = 'search'; setTimeout(() => document.getElementById('psearch')?.focus(), 30) })
  else if (k === 'e' && !e.shiftKey && tex) go2(() => open('equation'))
  else if (k === 'r' && e.shiftKey && tex) go2(() => open('refer'))
  else if (k === 'c' && e.shiftKey && tex) go2(() => open('cite'))
}, true)
addEventListener('photon:show', (e) => { const d = (e as CustomEvent).detail; void showOnPage(d.path, d.line) })
addEventListener('dragover', (e) => e.preventDefault()); addEventListener('drop', (e) => e.preventDefault())
me.value = await api('GET', '/api/me').catch(() => ({ mode: 'hosted', firstRun: false, tex: true }) as S.Me)
// On the start screen no document is open to pass on news of an update, so ask now and then.
if (me.value?.who?.kind === 'local') { const look = () => void api('GET', '/api/me').then((m) => { if (me.value && JSON.stringify(m.update) !== JSON.stringify(me.value.update)) me.value = { ...me.value, update: m.update } }, () => {}); setTimeout(look, 8000); setInterval(look, 60e3) }
{ const n = me.value?.news; if (n) { void api('POST', '/api/update/seen').catch(() => {}); toast(n.ok ? `Photon is now version ${n.version}.` : `Photon ${n.version} couldn’t go in, so you still have ${me.value!.version}. Nothing was lost.`, n.ok ? undefined : 'error') } }
if (me.value?.settings && Object.keys(me.value.settings).length) settings.value = { ...settings.value, ...me.value.settings }
addEventListener('photon:need', (e) => { const n = (e as CustomEvent).detail; if (n === 'older') return void askOlder(); if (!isLocal.value) return; if (n === 'trust') askTrust(); else if (me.value?.canInstall || n !== 'xelatex') need(n === 'xelatex' ? 'package' : n, n === 'xelatex' ? n : undefined) })
// Pick up an install that's still going, or offer one the first time.
if (me.value?.canInstall) { void watchSetup(); if (!me.value.tex) need('tex') }
render(<Guard><App /></Guard>, document.getElementById('app')!)
// Fetch the maths fonts now, so the first equation typed doesn't flash up blank.
for (const f of document.fonts) if (/^"?KaTeX_(Main|Math|AMS|Size)/.test(f.family)) void f.load().catch(() => {})
