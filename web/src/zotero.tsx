import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Folder, Shelf, Why, ZoteroItem, ZoteroPage } from '../../server/zotero'
import { type Bib, decode, identOf, knows, look, merge, type Merge, readSources, type Style } from '../../shared/bib'
import { isNamed, items, listEnd } from '../../shared/byhand'
import { api, type ApiError, q } from './api'
import { Modal } from './dialogs'
import { join, openDoc } from './docs'
import { Icon } from './icons'
import { addSource, cite, ensurePackage, has } from './insert'
import { monaco } from './monaco'
import { attempt, base, canEdit, dialog, index, isLocal, P, project, root, toast } from './state'
import './zotero.css'

const close = () => { dialog.value = undefined }
const mac = /Mac|iPhone|iPad/.test(navigator.platform), many = (n: number, what = 'source') => `${n.toLocaleString()} ${what}${n === 1 ? '' : 's'}`

// ---------- where they go ----------
/** The document's .bib file, and how it likes its sources written. `way` is what's missing: nothing, the file it names, or a whole bibliography. Some list their sources by hand, and then `bib` is the file that list is in. */
interface Home { bib: string; way: 'add' | 'file' | 'natbib' | 'new' | 'hand'; style: Style; have: string; t1: boolean; any: boolean; readOnly: boolean }
async function findHome(): Promise<Home> {
  const r = root.value!, dir = r.includes('/') ? r.slice(0, r.lastIndexOf('/') + 1) : '', d = await openDoc(r), src = d.model.getValue(), there = (p: string) => project.value!.tree.some((f) => f.path === p)
  const named = index.value?.bibFiles ?? [], asked = /^[^%\n]*\\(?:bibliography|addbibresource)(?:\[[^\]]*\])?\{\s*([^,}\s]+)/m.exec(src)?.[1]
  const list = named.length ? undefined : index.value?.cites.find((c) => c.type === 'bibitem')?.file ?? (listEnd(src) >= 0 ? r : undefined), hand = list && (await openDoc(list))
  if (hand && listEnd(hand.model.getValue()) >= 0) return { bib: hand.path, way: 'hand', style: 'bibtex', have: (index.value?.cites ?? []).map((c) => `@misc{${c.key},\n  note = {by hand}\n}`).join('\n'), t1: has('fontenc'), any: has('fontspec'), readOnly: hand.readOnly }
  const way = named.length ? 'add' : asked ? 'file' : (has('natbib') || has('cite')) && !has('biblatex') ? 'natbib' : 'new'
  const bib = named[0] ?? dir + (asked ? asked.replace(/^\.\//, '').replace(/(\.bib)?$/, '.bib') : 'references.bib'), files = named.length ? named : there(bib) ? [bib] : []
  const texts = await Promise.all(files.map(openDoc))
  return { bib, way, style: has('biblatex') || way === 'new' ? 'biblatex' : 'bibtex', have: texts.map((t) => t.model.getValue()).join('\n\n'), t1: has('fontenc'), any: has('fontspec') || has('unicode-math') || /^%\s*!TE?X\s+(TS-)?program\s*=\s*(xe|lua)latex/im.test(src), readOnly: d.readOnly || texts.some((t) => t.readOnly) }
}
/** Put new sources at the end of the .bib file as one step, setting up what the document lacks first. Says whether one undo takes them back, which it can't when the file is new. */
async function putSources(h: Home, m: Merge): Promise<boolean> {
  if (new Blob([h.have, m.text]).size > 3.8e6) throw new Error(`That’s too much for ${base(h.bib)} to hold. Pick fewer sources.`)
  if (h.way === 'hand') {
    const d = await openDoc(h.bib), at = listEnd(d.model.getValue()), t = `${items(m.text, isNamed(d.model.getValue()))}\n`
    join(d)
    if (/\\url\{/.test(t) && !has('url') && !has('hyperref')) await ensurePackage('url')
    const now = listEnd(d.model.getValue())
    if (at < 0 || now < 0) throw new Error('The list of sources has changed. Try that again.')
    d.model.applyEdits([{ range: monaco.Range.fromPositions(d.model.getPositionAt(now)), text: t }])
    return true
  }
  const into = async () => { const d = await openDoc(h.bib); if (d.model.getValue().includes(m.text)) return false; const n = d.model.getLineCount(), at = d.model.getLineMaxColumn(n); d.undo.stopCapturing(); d.model.applyEdits([{ range: new monaco.Range(n, at, n, at), text: `${d.text.length ? '\n\n' : ''}${m.text}\n` }]); d.undo.stopCapturing(); return true }
  if (h.way === 'add') { const d = await openDoc(h.bib); d.undo.stopCapturing(); await addSource(m.text); d.undo.stopCapturing() }
  else if (h.way === 'new') await addSource(m.text)
  else {
    if (!project.value!.tree.some((f) => f.path === h.bib)) { await api('PUT', P('/upload') + q({ path: h.bib }), new Blob([m.text + '\n'])); project.value = { ...project.value!, ...(await api('GET', P('/tree'))) } }
    if (h.way === 'natbib') {
      const d = await openDoc(root.value!), src = d.model.getValue(), end = src.lastIndexOf('\\end{document}')
      if (end > 0) { join(d); d.model.applyEdits([{ range: monaco.Range.fromPositions(d.model.getPositionAt(end)), text: `${/^[^%\n]*\\bibliographystyle\b/m.test(src) ? '' : `\\bibliographystyle{${has('natbib') ? 'plainnat' : 'plain'}}\n`}\\bibliography{${base(h.bib).replace(/\.bib$/, '')}}\n\n` }]); toast('Set up a bibliography at the end of your document.') }
    }
  }
  const late = await into() // whichever way it went, make sure they really arrived
  if (m.url && h.style === 'bibtex' && !has('url') && !has('hyperref')) await ensurePackage('url')
  return late || h.way === 'add'
}

/** Add sources written as BibTeX, and say what to cite them by. One that's there already is used as it is, and a name that's taken gets a letter. */
export async function bringSources(text: string): Promise<string[]> {
  const from = readSources(text), h = await findHome()
  if (h.readOnly || !canEdit.value) throw new Error('You can view this project but not change it.')
  if (!from.entries.length) throw new Error('That doesn’t look like a BibTeX entry. It should start with something like @article{smith2020, and end with a }.')
  const m = merge(h.have, from, { style: h.style, t1: h.t1, keep: true })
  if (m.added.length) await putSources(h, m)
  return [...m.added, ...m.skipped].sort((a, b) => a.at - b.at).map((x) => x.key)
}

// ---------- a list with ticks ----------
interface Line { id: string; who: string; year: string; title: string; where: string; have?: string; twin?: boolean }
function Lines({ list, on, set, all, empty, note }: { list: Line[]; on: Set<string>; set: (s: Set<string>) => void; all: string; empty: string; note?: string }) {
  const [most, setMost] = useState(150), free = useMemo(() => list.filter((x) => !x.have && !x.twin), [list]), full = free.length > 0 && free.every((x) => on.has(x.id)), here = list.filter((x) => x.have).length, box = useRef<HTMLDivElement>(null)
  useEffect(() => { setMost(150); box.current?.scrollTo(0, 0) }, [list])
  const flip = (ids: string[], yes: boolean) => { const s = new Set(on); ids.forEach((i) => (yes ? s.add(i) : s.delete(i))); set(s) }
  return <>
    <div class="zall"><label class="tick"><input type="checkbox" checked={full} disabled={!free.length} onChange={(e) => flip(free.map((x) => x.id), e.currentTarget.checked)} /> {all}</label><span aria-live="polite">{note ?? `${free.length.toLocaleString()} new${here ? `, ${here.toLocaleString()} already here` : ''}`}</span></div>
    <div class="zlist" ref={box}>{list.slice(0, most).map((x) => <label key={x.id} class={`zrow${x.have || x.twin ? ' there' : on.has(x.id) ? ' on' : ''}`}><input type="checkbox" checked={on.has(x.id)} disabled={!!(x.have || x.twin)} onChange={(e) => flip([x.id], e.currentTarget.checked)} /><span>{(x.who || x.year) && <b>{x.who} {x.year}</b>}{x.title}<small>{x.have ? `Already in your sources as ${x.have}` : x.twin ? 'In this list twice, so it’s added once' : x.where}</small></span></label>)}
      {list.length > most && <button class="btn" onClick={() => setMost(most + 500)}>Show more</button>}{!list.length && <p class="hint pad">{empty}</p>}</div>
  </>
}
const search = <T extends Line>(l: T[], t: string) => { const w = t.toLowerCase().split(/\s+/).filter(Boolean); return w.length ? l.filter((x) => { const s = `${x.who} ${x.year} ${x.title} ${x.where}`.toLowerCase(); return w.every((k) => s.includes(k)) }) : l }

// ---------- when Zotero can't be reached ----------
const HEAD: Record<Why, string> = { off: 'Zotero isn’t open on this computer', blocked: 'Zotero needs to let Photon in', old: 'This Zotero is too old', busy: 'Zotero isn’t answering' }
function Stuck({ why, text, again, file, style }: { why?: Why; text: string; again: () => void; file: () => void; style: Style }) {
  const allow = <><li>In Zotero, open the <b>{mac ? 'Zotero' : 'Edit'}</b> menu and choose <b>Settings</b>.</li><li>Choose <b>Advanced</b>, then tick <b>Allow other applications on this computer to communicate with Zotero</b>.</li></>
  const back = <li>Come back here and press <b>Try again</b>.</li>
  return <div class="zhelp"><h3>{why ? HEAD[why] : 'That didn’t work'}</h3>{!why && <p>{text}</p>}
    {why === 'off' && <ol><li>Open Zotero. You need version 7 or later.</li>{allow}{back}</ol>}{why === 'blocked' && <ol>{allow}{back}</ol>}
    {why === 'old' && <ol><li>In Zotero, open the <b>Help</b> menu and choose <b>Check for Updates</b>. You need version 7 or later.</li>{allow}{back}</ol>}
    {why === 'busy' && <ol><li>It may still be starting up, or showing you a message. Have a look at it.</li>{back}</ol>}
    <div class="row"><button class="main" onClick={again}>Try again</button><button onClick={file}>Use a file instead</button></div>
    <p class="hint">{why === 'off' ? 'You only need to change that setting once. ' : ''}For a file: in Zotero, open the <b>File</b> menu, choose <b>Export Library</b>, pick <b>{style === 'bibtex' ? 'BibTeX' : 'BibLaTeX'}</b> and save it. Mendeley and EndNote can export BibTeX or RIS files too.</p></div>
}

// ---------- the dialog ----------
type Pane = 'zotero' | 'file'
interface Done { added: Line[]; skipped: number; bib: string; odd: string[]; undo: boolean; broken?: number }
/** Folders in order, each under the one it's inside, with how deep it is. */
function nest(f: Folder[]): { f: Folder; deep: number; all: Set<string> }[] {
  const keys = new Set(f.map((x) => x.key)), out: { f: Folder; deep: number; all: Set<string> }[] = [], seen = new Set<string>()
  const walk = (up: string | undefined, deep: number): string[] => f.filter((x) => (up ? x.up === up : !x.up || !keys.has(x.up)) && !seen.has(x.key)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).flatMap((x) => { seen.add(x.key); const row = { f: x, deep, all: new Set([x.key]) }; out.push(row); walk(x.key, deep + 1).forEach((k) => row.all.add(k)); return [...row.all] })
  walk(undefined, 0)
  return out
}
export function ZoteroForm() {
  const [pane, setPane] = useState<Pane>(isLocal.value ? 'zotero' : 'file'), [home, setHome] = useState<Home>(), [find, setFind] = useState(''), [on, setOn] = useState(new Set<string>()), [keep, setKeep] = useState(false), [busy, setBusy] = useState(''), [done, setDone] = useState<Done>()
  const [shelves, setShelves] = useState<Shelf[]>(), [stuck, setStuck] = useState<{ why?: Why; text: string }>(), [at, setAt] = useState<{ shelf: string; folder?: string }>({ shelf: '0' }), [items, setItems] = useState<Record<string, { list: ZoteroItem[]; total: number; all: boolean }>>({})
  const [file, setFile] = useState<{ name: string; bib: Bib }>(), [wrong, setWrong] = useState(''), [over, setOver] = useState(false), pick = useRef<HTMLInputElement>(null), live = useRef(true), asked = useRef(new Set<string>())
  useEffect(() => { void attempt(findHome().then(setHome)); return () => { live.current = false } }, [])

  const fail = (e: unknown) => { if (live.current) setStuck({ why: (e as ApiError).data?.why, text: (e as Error).message }) }
  const load = () => { setStuck(undefined); setShelves(undefined); setItems({}); asked.current.clear(); api<Shelf[]>('POST', '/api/zotero', { want: 'shelves' }).then((s) => { if (live.current) setShelves(s) }, fail) }
  useEffect(() => { if (pane === 'zotero' && !shelves) load() }, [pane])
  useEffect(() => { // fetch a library the first time it's looked at, a page at a time
    const id = at.shelf
    if (!shelves || asked.current.has(id)) return
    asked.current.add(id)
    void (async () => {
      const got = new Map<string, ZoteroItem>()
      for (let start: number | undefined = 0; start !== undefined && live.current; ) {
        const p: ZoteroPage = await api('POST', '/api/zotero', { want: 'items', library: id, start })
        p.items.forEach((x) => got.set(x.key, x)); start = p.next
        if (live.current) setItems((was) => ({ ...was, [id]: { list: [...got.values()], total: p.total, all: p.next === undefined } }))
      }
    })().catch(fail)
  }, [shelves, at.shelf])

  const known = useMemo(() => (home ? knows(home.have) : () => undefined), [home])
  const lines = useMemo(() => Object.fromEntries(Object.entries(items).map(([s, l]) => [s, l.list.map((x): Line & { in: string[] } => ({ id: `${s}:${x.key}`, who: x.who, year: x.year, title: x.title.replace(/<\/?(i|b|sub|sup|sc|span)\b[^>]*>/g, ''), where: x.where, in: x.in, have: known(identOf({ doi: x.doi, isbn: x.isbn, title: x.title, year: x.year, author: x.author, url: x.url, in: x.where, part: /^(bookSection|conferencePaper|encyclopediaArticle|dictionaryEntry)$/.test(x.type) })) }))])), [items, known])
  const trees = useMemo(() => shelves?.map((s) => ({ s, rows: nest(s.folders) })), [shelves]), here = trees?.find((t) => t.s.id === at.shelf), folder = here?.rows.find((r) => r.f.key === at.folder)
  const inside = (s: string, all?: Set<string>) => (lines[s] ?? []).filter((x) => !all || x.in.some((k) => all.has(k)))
  const shown = useMemo(() => search(inside(at.shelf, folder?.all), find), [lines, at, find, folder]), part = items[at.shelf]
  const read = useMemo(() => (file && home ? look(home.have, file.bib).map((r): Line => ({ ...r, id: `file:${r.at}` })) : []), [file, home]), found = useMemo(() => search(read, find), [read, find])
  useEffect(() => { if (file && home) setOn(new Set(read.filter((x) => !x.have && !x.twin).map((x) => x.id))) }, [read])

  const open = async (f?: File | null) => {
    if (!f) return
    setWrong(''); setFile(undefined); setFind('')
    try { if (f.size > 60e6) throw new Error('That file is too big. Export one collection at a time instead of the whole library.'); setFile({ name: f.name, bib: readSources(decode(new Uint8Array(await f.arrayBuffer()))) }) } catch (e) { setWrong((e as Error).message) }
  }
  const mine = [...on].filter((k) => k.startsWith('file:') === (pane === 'file'))
  const add = async () => {
    if (!home) return
    setBusy('Adding…')
    try {
      const now = await findHome(), o = { style: now.style, keep, t1: now.t1 }
      let m: Merge, bib: Bib
      if (pane === 'file') { bib = file!.bib; m = merge(now.have, bib, { ...o, pick: mine.map((k) => +k.slice(5)) }) }
      else {
        let text = '', n = 0
        for (const s of shelves!) { const keys = mine.filter((k) => k.startsWith(`${s.id}:`)).map((k) => k.slice(s.id.length + 1)); for (let i = 0; i < keys.length && live.current; i += 50) { if (mine.length > 50) setBusy(`Fetching ${n.toLocaleString()} of ${mine.length.toLocaleString()}…`); const part = keys.slice(i, i + 50); text += `\n\n${(await api<{ text: string }>('POST', '/api/zotero', { want: 'bib', library: s.id, keys: part, style: now.style })).text}`; n += part.length } }
        if (!live.current) return
        bib = readSources(text); m = merge(now.have, bib, o)
      }
      if (now.readOnly || !canEdit.value) throw new Error('You can view this project but not change it.')
      const undo = m.added.length > 0 && (await putSources(now, m))
      const rows = new Map(look('', bib).map((r) => [r.at, r])), added = m.added.map((a): Line => ({ ...(rows.get(a.at) ?? { who: '', year: '', title: a.key, where: '' }), id: a.key, have: undefined, twin: undefined }))
      setDone({ added, skipped: m.skipped.length, bib: now.bib, odd: now.any ? [] : m.odd, undo, broken: m.broken }); setFind(''); setOn(new Set(added.length <= 5 ? added.map((a) => a.id) : []))
    } catch (e) { (e as ApiError).data?.why ? fail(e) : toast((e as Error).message, 'error') }
    setBusy('')
  }

  if (done) return <Added {...done} on={on} set={setOn} />
  const ready = pane === 'file' ? !!file : !!shelves && !stuck, n = mine.length
  return <Modal wide held={n > 0} title={isLocal.value ? 'Bring in sources you already have' : 'Bring in sources from a file'} foot={<><button class="left" onClick={() => { dialog.value = { name: 'cite' } }}>Back</button><button onClick={close}>Cancel</button><button class="main" disabled={!ready || !n || !home || !!busy} onClick={() => void add()}>{busy || (n ? `Add ${many(n)}` : 'Add sources')}</button></>}>
    {isLocal.value && <div class="seg">{([['zotero', 'From Zotero'], ['file', 'From a file']] as const).map(([k, t]) => <button class={pane === k ? 'on' : ''} aria-pressed={pane === k} disabled={!!busy} onClick={() => { setPane(k); setFind('') }}>{t}</button>)}</div>}
    {pane === 'zotero' && (stuck ? <Stuck {...stuck} style={home?.style ?? 'biblatex'} again={load} file={() => setPane('file')} /> : !trees ? <p class="hint">Looking for Zotero…</p> : <>
      <div class="zot"><nav class="zfold" aria-label="Collections">{trees.map(({ s, rows }) => <>{trees.length > 1 && <h3>{s.id === '0' ? 'Yours' : 'Shared with a group'}</h3>}
        <button class={at.shelf === s.id && !at.folder ? 'on' : ''} aria-pressed={at.shelf === s.id && !at.folder} onClick={() => setAt({ shelf: s.id })}><span>{s.name}</span><small>{items[s.id]?.total.toLocaleString() ?? ''}</small></button>
        {rows.map(({ f, deep, all }) => <button style={{ '--in': `${Math.min(deep + 1, 6) * 13}px` } as any} title={f.name} class={at.folder === f.key && at.shelf === s.id ? 'on' : ''} aria-pressed={at.folder === f.key && at.shelf === s.id} onClick={() => setAt({ shelf: s.id, folder: f.key })}><span>{f.name}</span><small>{items[s.id]?.all ? inside(s.id, all).length.toLocaleString() : ''}</small></button>)}</>)}</nav>
      <div><input placeholder="Search by author, title or year" aria-label="Search your Zotero sources" value={find} onInput={(e) => setFind(e.currentTarget.value)} />
        <Lines list={shown} on={on} set={setOn} all={find ? 'Everything found' : folder ? 'Everything in this collection' : 'Everything in this library'} empty={!part ? 'Reading your library…' : find ? 'Nothing matches that search.' : folder ? 'There are no sources in this collection.' : 'There are no sources in this library yet.'} note={part && !part.all ? `Reading ${part.list.length.toLocaleString()} of ${part.total.toLocaleString()}…` : undefined} /></div></div>
    </>)}
    {pane === 'file' && (!file ? <><div class={`drop zdrop${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void open(e.dataTransfer?.files[0]) }}>
        <button onClick={() => pick.current!.click()}><Icon n="up" /> Choose a file</button><span>or drop a .bib, .ris or .json file here</span></div>
      {wrong && <p class="err" role="alert">{wrong}</p>}
      <ul class="plain hint"><li><b>Zotero:</b> File, Export Library, then {home?.style === 'bibtex' ? 'BibTeX' : 'BibLaTeX'}. For one collection, right-click it instead.</li><li><b>Mendeley:</b> select your sources, then File, Export, BibTeX.</li><li><b>EndNote:</b> File, Export, then BibTeX Export or RefMan (RIS) as the style.</li></ul></> : !home ? <p class="hint">Reading your document…</p> : <>
      <div class="row"><input class="grow" placeholder={`Search the ${many(read.length)} in ${file.name}`} aria-label="Search this file" value={find} onInput={(e) => setFind(e.currentTarget.value)} /><button onClick={() => { setFile(undefined); setOn(new Set()); setFind('') }}>Choose another</button></div>
      <Lines list={found} on={on} set={setOn} all={find ? 'Everything found' : 'Everything in this file'} empty="Nothing matches that search." />
      {file.bib.bad.length > 0 && <p class="hint warn">{many(file.bib.bad.length)} in this file can’t be read, so {file.bib.bad.length === 1 ? 'it’s' : 'they’re'} left out. Look near line {file.bib.bad.slice(0, 3).join(', ')} for a missing bracket or comma.</p>}</>)}
    <input ref={pick} type="file" accept=".bib,.bibtex,.ris,.json,.txt" hidden onChange={(e) => { void open(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} />
    {ready && <label class="tick"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.currentTarget.checked)} /> Keep my notes, abstracts and keywords too</label>}
    {ready && <p class="hint">{keep ? 'Anyone you share this project with can read them. ' : ''}Links to files on your computer are always left out, because they show your user name.</p>}
  </Modal>
}
function Added({ added, skipped, bib, odd, undo, broken, on, set }: Done & { on: Set<string>; set: (s: Set<string>) => void }) {
  const [inText, setInText] = useState(false), keys = added.filter((a) => on.has(a.id)).map((a) => a.id)
  const go = () => { cite(keys, inText); close() }
  return <Modal wide title={added.length ? `Added ${many(added.length)}` : 'Nothing new to add'} foot={<>{added.length > 0 && <label class="tick left"><input type="checkbox" checked={inText} onChange={(e) => setInText(e.currentTarget.checked)} /> Name the author in my sentence</label>}<button onClick={close}>{added.length ? 'Done' : 'Close'}</button>{added.length > 0 && <button class="main" disabled={!keys.length} onClick={go}>Cite{keys.length > 1 ? ` ${keys.length} sources` : ' it here'}</button>}</>}>
    {added.length ? <p>{added.length === 1 ? 'It’s' : 'They’re'} in <b>{base(bib)}</b>.{skipped ? ` ${many(skipped)} ${skipped === 1 ? 'was' : 'were'} already there, so ${skipped === 1 ? 'it was' : 'they were'} left alone.` : ''}{undo && ` To take ${added.length === 1 ? 'it' : 'them'} out again, open that file and undo.`}</p> : <p>Every source you picked is already in <b>{base(bib)}</b>, so nothing changed.</p>}
    {added.length > 0 && broken && <p class="hint warn">There was already a mistake in {base(bib)}, near line {broken}. Look for a missing bracket or comma and fix it, or LaTeX may skip the new sources.</p>}
    {odd.length > 0 && <p class="hint warn">LaTeX may not be able to print {odd.slice(0, 6).join(' ')} in some of these. If the page shows an error, rewrite those names or titles with English letters in {base(bib)}.</p>}
    {added.length > 0 && <><p class="hint zdone">{added.length === 1 ? 'Want to cite it now? It goes in where your cursor is.' : 'Want to cite any of them now? Tick them and they go in where your cursor is.'}</p><Lines list={added} on={on} set={set} all="All of them" empty="" note={`${keys.length} ticked`} /></>}
  </Modal>
}
