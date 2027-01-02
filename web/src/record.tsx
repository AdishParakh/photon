import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { changes, date, days, dots, LEGEND, LINKS, MEANS, moment, only, plot, sheet, tell, time, trim, type Change, type Dot, type Draft, type RecordData } from '../../shared/record'
import { api, q } from './api'
import { Modal } from './dialogs'
import './record.css'
import { attempt, base, dialog, P, toast } from './state'

const close = () => { dialog.value = undefined }
const words = (n: number) => `${n.toLocaleString('en-GB')} word${n === 1 ? '' : 's'}`

function Chart({ d }: { d: Dot[] }) {
  const p = useMemo(() => plot(d, undefined, 960), [d]), [on, setOn] = useState<number>(), box = useRef<HTMLDivElement>(null)
  if (!p) return <p class="hint">A chart of your words over time appears here once you’ve written for a few minutes.</p>
  const near = (x: number) => { const b = box.current!.getBoundingClientRect(), at = ((x - b.left) / b.width) * p.w; let k = 0; d.forEach((c, i) => { if (Math.abs(p.x(c.at) - at) <= Math.abs(p.x(d[k].at) - at)) k = i }); return k }
  const step = (e: KeyboardEvent) => { const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (by) { e.preventDefault(); setOn(Math.min(d.length - 1, Math.max(0, (on ?? d.length) + by))) } }
  const c = on === undefined ? undefined : d[on], left = c && (p.x(c.at) / p.w) * 100
  return <><div class="rchart" ref={box} tabIndex={0} onPointerMove={(e) => setOn(near(e.clientX))} onPointerLeave={() => setOn(undefined)} onKeyDown={step} onBlur={() => setOn(undefined)}>
    <div dangerouslySetInnerHTML={{ __html: p.svg }} />
    {c && <><i style={{ left: `${left}%`, top: `${(p.top / p.h) * 100}%`, height: `${((p.base - p.top) / p.h) * 100}%` }} /><output style={{ left: `${Math.min(84, Math.max(16, left!))}%` }}><b>{words(c.words)}</b><small>{moment(c.at)}</small></output></>}
  </div>{d.some((x) => !x.seen) && <p class="hint">{LEGEND}</p>}</>
}
function Timeline({ d, file }: { d: RecordData; file: string }) {
  const entries = useMemo(() => (file ? only(d.entries, file) : d.entries), [d, file]), list = useMemo(() => days(entries).reverse(), [entries]), line = useMemo(() => dots(entries), [entries]), [all, setAll] = useState(false)
  return <><Chart d={line} />
    {(all ? list : list.slice(0, 30)).map((x, i, a) => <section class="rec-day">
      <h3>{x.name}{x.added + x.removed > 0 && <small>{words(x.added)} added, {x.removed.toLocaleString('en-GB')} removed</small>}</h3>
      {[...x.entries].reverse().map((e) => { const t = tell(e); return <div class={e.t === 'write' && e.who !== 'me' ? 'rec-entry not' : 'rec-entry'}><b>{t.when}</b><div>{t.who}. {t.what}</div>{t.notes.length > 0 && <ul>{t.notes.map((n) => <li>{n}</li>)}</ul>}</div> })}
      {x.gap && (all || i < a.length - 1) && <p class="rec-gap">{x.gap}</p>}
    </section>)}
    {!all && list.length > 30 && <p><button class="btn" onClick={() => setAll(true)}>Show all {list.length} days</button></p>}
    <details><summary>What the words mean</summary><dl>{MEANS.map(([a, b]) => <><dt><b>{a}</b></dt><dd>{b}</dd></>)}</dl><p class="hint">Word counts leave out equations, tables, captions and references, so they can differ a little from the count at the bottom of the window. {LINKS(d.broken)}</p></details></>
}

const draft = (file: string, at: number) => api<{ text: string }>('GET', P('/record/draft') + q({ path: file, at })).then((r) => r.text)
function Drafts({ file, list, reload }: { file: string; list?: Draft[]; reload: () => Promise<unknown> }) {
  const [at, setAt] = useState<number>(), [view, setView] = useState<'new' | 'all'>('new'), [got, setGot] = useState<{ at: number; text: string; before?: string }>(), [name, setName] = useState(''), [busy, setBusy] = useState(false)
  const back = useMemo(() => [...(list ?? [])].reverse(), [list]), i = list?.findIndex((d) => d.at === at) ?? -1, now = list?.[i], prev = i > 0 ? list![i - 1] : undefined
  useEffect(() => { setAt(undefined); setGot(undefined) }, [file])
  useEffect(() => {
    if (!now) return
    let gone = false
    void attempt(Promise.all([draft(file, now.at), prev ? draft(file, prev.at) : undefined])).then((r) => { if (r && !gone) setGot({ at: now.at, text: r[0], before: r[1] }) })
    return () => { gone = true }
  }, [at, file, prev?.at])
  const diff = useMemo(() => (got?.before === undefined ? undefined : trim(changes(got.before, got.text))), [got])
  const keep = async (e: Event) => { e.preventDefault(); setBusy(true); const r = await attempt(api<Draft>('POST', P('/record/draft'), { path: file, name })); if (r) { await reload(); setName(''); setAt(r.at); toast(`Saved a draft called “${r.name}”.`) } setBusy(false) }
  const show = (c: Change | [null, number]) => (c[0] === null ? <em>{words(c[1])} here stayed the same</em> : c[0] > 0 ? <ins>{c[1]}</ins> : c[0] < 0 ? <del>{c[1]}</del> : c[1])
  return <>
    <form class="rec-save" onSubmit={(e) => void keep(e)}><input aria-label="Name for this draft" maxLength={60} value={name} placeholder="Name it, such as First full draft" onInput={(e) => setName(e.currentTarget.value)} /><button class="btn" disabled={busy}>Save a draft now</button></form>
    {!list ? <p class="hint">Reading your drafts…</p> : !list.length ? <p class="hint">There are no drafts of {base(file)} yet. Photon keeps one every few minutes while you write.</p> : <div class="rec-two">
      <div class="rec-list">{back.map((d, k) => { const p = back[k + 1], n = p ? d.words - p.words : 0; return <button class={d.at === at ? 'on' : ''} aria-pressed={d.at === at} onClick={() => setAt(d.at)}>{d.name && <b>{d.name}</b>}{moment(d.at)}<br /><small>{words(d.words)}{p ? n ? `, ${n > 0 ? 'up' : 'down'} ${Math.abs(n).toLocaleString('en-GB')}` : '' : ', the first draft'}</small></button> })}</div>
      <div class="rec-draft">{!now || got?.at !== now.at ? <p class="hint">{now ? 'Opening…' : 'Pick a draft to read it, and to see what changed.'}</p> : <>
        <div class="seg"><button class={view === 'new' ? 'on' : ''} aria-pressed={view === 'new'} onClick={() => setView('new')}>What changed</button><button class={view === 'all' ? 'on' : ''} aria-pressed={view === 'all'} onClick={() => setView('all')}>The whole draft</button></div>
        {view === 'new' && !diff && <p class="hint">This is the first draft, so there’s nothing to compare it with.</p>}
        {view === 'new' && diff && <p class="hint">{diff.some((c) => c[0]) ? <>Compared with the draft from {moment(prev!.at)}. Added words are underlined, and removed words are crossed out.</> : 'Nothing changed since the draft before it.'}</p>}
        {(view === 'all' || !diff) && <pre class="rec-text">{got.text}</pre>}{view === 'new' && diff?.some((c) => c[0]) && <pre class="rec-text">{diff.map(show)}</pre>}
      </>}</div>
    </div>}
    <p class="hint">Photon keeps every copy from the last day, then one an hour for two weeks, then one a day. Your first draft and the ones you name always stay.</p></>
}

function HandIn({ d, files, lists }: { d: RecordData; files: string[]; lists: Record<string, Draft[]> }) {
  const [f, setF] = useState({ title: d.title, author: '', note: '' }), [pick, setPick] = useState<Set<string>>(new Set()), [busy, setBusy] = useState(false)
  const all = files.flatMap((file) => (lists[file] ?? []).map((x) => ({ file, ...x, key: `${x.at} ${file}` }))).sort((a, b) => b.at - a.at)
  const flip = (k: string) => { const s = new Set(pick); if (!s.delete(k)) s.add(k); setPick(s) }
  const save = async () => {
    setBusy(true)
    const now = await attempt((async () => {
      const data = await api<RecordData>('GET', P('/record')), full = []
      for (const x of all.filter((a) => pick.has(a.key)).reverse()) full.push({ file: x.file, at: x.at, name: x.name, text: await draft(x.file, x.at) })
      return sheet({ ...f, title: f.title.trim() || d.title, data, drafts: files.map((file) => ({ file, list: lists[file] ?? [] })), full, now: Date.now() })
    })())
    if (now) {
      const a = document.createElement('a'), url = URL.createObjectURL(new Blob([now], { type: 'text/html' }))
      a.href = url; a.download = `${(f.title.trim() || d.title).replace(/[^\p{L}\p{N} ._-]/gu, '-').slice(0, 80)} - record of drafts.html`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000)
      toast('Saved as a web page. Read it through before you hand it in.')
    }
    setBusy(false)
  }
  return <>
    <p>This makes one web page with your sessions, the chart and the list of drafts. It opens in any browser, with nothing else needed.</p>
    <div class="two"><label class="lab">Title<input value={f.title} maxLength={200} onInput={(e) => setF({ ...f, title: e.currentTarget.value })} /></label><label class="lab">Your name or candidate code<input value={f.author} maxLength={100} placeholder="Leave empty if it should be anonymous" onInput={(e) => setF({ ...f, author: e.currentTarget.value })} /></label></div>
    <label class="lab" for="rnote">A note to your teacher, if you like</label><textarea id="rnote" rows={3} value={f.note} placeholder="Such as: the 300 words added on 4 March came from my handwritten notes." onInput={(e) => setF({ ...f, note: e.currentTarget.value })} />
    {all.length > 0 && <><p class="lab">Drafts to include in full</p><div class="rec-pick">{all.map((x) => <label class="tick"><input type="checkbox" checked={pick.has(x.key)} onChange={() => flip(x.key)} /> <span>{x.name ? <><b>{x.name}</b>, </> : ''}{moment(x.at)}{files.length > 1 ? `, ${base(x.file)}` : ''} ({words(x.words)})</span></label>)}</div></>}
    <p class="hint">The page says plainly that it isn’t proof, because these files are kept {d.hosted ? 'where you can change them' : 'on your own computer, where they can be changed'}. It lists pasted text and outside changes too, so read it first.</p>
    <p><button class="main" disabled={busy} onClick={() => void save()}>{busy ? 'Making the page…' : 'Save the page'}</button></p>
    <p class="hint">Need a PDF? Open the page in your browser, choose Print, then save it as a PDF.</p></>
}

export function RecordForm() {
  const [d, setD] = useState<RecordData>(), [lists, setLists] = useState<Record<string, Draft[]>>({}), [tab, setTab] = useState<'time' | 'drafts' | 'hand'>('time'), [file, setFile] = useState(''), [err, setErr] = useState(''), [asking, setAsking] = useState(false), [too, setToo] = useState(false)
  useEffect(() => { void api<RecordData>('GET', P('/record')).then((r) => { setD(r); if (r.files.length === 1) setFile(r.files[0].path) }, (e) => setErr(e.message)) }, [])
  const files = d?.files.map((f) => f.path) ?? [], main = file || (d?.root && files.includes(d.root) ? d.root : files[0])
  const load = async (f: string) => { const l = await attempt(api<Draft[]>('GET', P('/record/drafts') + q({ path: f }))); if (l) setLists((x) => ({ ...x, [f]: l })) }
  useEffect(() => { if (tab === 'drafts' && main) void load(main); if (tab === 'hand') void (async () => { for (const f of file ? [file] : files) await load(f) })() }, [tab, main, file])
  const began = d?.entries.find((e) => e.t === 'began')
  const turn = async (body: object, say: string) => { const r = await attempt(api<RecordData>('POST', P('/record'), body)); if (r) { setD(r); toast(say) } }
  const erase = async () => { await turn({ erase: true, drafts: too }, too ? 'The record and your drafts were deleted.' : 'The record was deleted. Your drafts are still here.'); if (too) setLists({}); setAsking(false); setToo(false); setTab('time') }
  if (asking) return <Modal title="Delete this record?" foot={<><button onClick={() => setAsking(false)}>Keep it</button><button class="main danger" onClick={() => void erase()}>Delete</button></>}>
    <p>This deletes the list of when you wrote in this document, and switches the record off. It can’t be undone, and Photon can’t rebuild it. Your document itself isn’t touched.</p>
    <label class="tick"><input type="checkbox" checked={too} onChange={(e) => setToo(e.currentTarget.checked)} /> Delete the saved drafts too, including everything in History</label></Modal>
  return <Modal wide="more" title="Record of your drafts" foot={<>{d && (began || Object.keys(lists).length > 0) && <button class="left danger" onClick={() => setAsking(true)}>Delete this record</button>}<button class="main" onClick={close}>Done</button></>}>
    <p>Photon notes when you write and keeps copies of your drafts, so you can show a teacher how your work grew. It’s a good start for a conversation, but it isn’t proof: {d?.hosted ? 'it’s kept with your document, and could be changed.' : 'the files are on your own computer, and could be changed.'}</p>
    {err ? <p class="hint warn">{err}</p> : !d ? <p class="hint">Reading the record…</p> : <>
      <div class="rec-top"><label class="tick"><input type="checkbox" checked={d.on} onChange={(e) => void turn({ on: e.currentTarget.checked }, e.currentTarget.checked ? 'Photon is keeping a record of this document.' : 'The record is off. Photon still keeps drafts in History.')} /> Keep a record of this document</label>
        {files.length > 1 && <label>Show <select value={file} onChange={(e) => setFile(e.currentTarget.value)}><option value="">all files together</option>{files.map((f) => <option value={f}>{f}</option>)}</select></label>}</div>
      <p class="hint">{began ? <>Photon began keeping this record on {date(began.start)} at {time(began.start)}. Anything written before then isn’t in the timeline, though older drafts may still be here.{d.on ? '' : ' It’s switched off now.'}</> : d.on ? '' : 'The record is off, so nothing is being noted. Switch it on and Photon notes what you write from now on.'} {d.hosted ? 'It stays on this Photon server with your document.' : 'It stays on this computer.'} People you share the document with can’t open it.</p>
      {d.broken && <p class="hint warn">{LINKS(d.broken)}</p>}
      <div class="seg rec-tabs">{([['time', 'Timeline'], ['drafts', 'Drafts'], ['hand', 'Hand it in']] as const).map(([k, n]) => <button class={tab === k ? 'on' : ''} aria-pressed={tab === k} onClick={() => setTab(k)}>{n}</button>)}</div>
      {tab === 'time' ? began ? <Timeline d={d} file={file} /> : <p class="hint">There’s nothing here yet.</p> : !main ? <p class="hint">There are no .tex files in this document yet.</p> : tab === 'drafts' ? <><p class="hint">Drafts of {main}.{files.length > 1 ? ' To see another file’s drafts, choose it above.' : ''}</p><Drafts file={main} list={lists[main]} reload={() => load(main)} /></> : <HandIn d={d} files={file ? [file] : files} lists={lists} />}
    </>}
  </Modal>
}
