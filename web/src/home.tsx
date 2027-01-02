import type { ComponentChildren } from 'preact'
import { signal } from '@preact/signals'
import { useEffect, useRef, useState } from 'preact/hooks'
import { finds, shelfOf } from '../../shared/find'
import { findMore } from '../../shared/templates'
import { api } from './api'
import { Icon } from './icons'
import { startCourse } from './lessons'
import { pdfjs } from './pdf'
import { attempt, dialog, isLocal, me, toast } from './state'
import { UpdateNote } from './dialogs'

const open = (name: string, more = {}) => { dialog.value = { name, ...more } }
/** The window for bringing a document in already knows how to read a chosen file, so choose the dropped one in it. */
const bringIn = (f: File) => {
  open('new', { bring: true })
  const mine = dialog.value, give = () => { // a busy computer can take a while to draw the window
    const i = document.querySelector<HTMLInputElement>('.modal input[type=file]'), t = new DataTransfer()
    if (dialog.value !== mine) return
    if (!i) { setTimeout(give, 30); return }
    t.items.add(f); i.files = t.files; i.dispatchEvent(new Event('change', { bubbles: true }))
  }
  setTimeout(give)
}
const QUICK = ['report', 'essay', 'paper', 'slides', 'formal-letter', 'cv']
interface Item { id: string; name: string; role: string; openedAt: number; dir?: string; remote?: string; synced?: boolean; overleaf: boolean; missing: boolean; cover?: number }

// ---------- pictures of first pages ----------
const pictures = new Map<string, string>()
let queue: Promise<unknown> = Promise.resolve()
/** Draws page one of a document's last PDF. One at a time, so a long list doesn't slow the window down. */
const picture = (p: Item, wanted: () => boolean) => {
  const job = queue.then(async () => {
    const key = `${p.id}-${p.cover}`, had = pictures.get(key)
    if (had || !wanted()) return had
    const res = await fetch(`/api/p/${p.id}/cover`)
    if (!res.ok) return
    const task = pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()), enableXfa: false })
    try {
      const page = await (await task.promise).getPage(1), one = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: Math.min(440 / one.width, 600 / one.height) }), canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height)
      await page.render({ canvas, viewport }).promise
      const url = canvas.toDataURL('image/png')
      pictures.set(key, url)
      return url
    } finally { void task.destroy() }
  }).catch(() => undefined)
  queue = job
  return job
}
function Cover({ p }: { p: Item }) {
  const box = useRef<HTMLSpanElement>(null), [src, setSrc] = useState(pictures.get(`${p.id}-${p.cover}`))
  useEffect(() => {
    if (src || !p.cover) return
    let on = true
    const seen = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { seen.disconnect(); void picture(p, () => on).then((u) => { if (on && u) setSrc(u) }) } }, { rootMargin: '300px' })
    seen.observe(box.current!)
    return () => { on = false; seen.disconnect() }
  }, [p.cover])
  return <span class="cover" ref={box}>{src ? <img src={src} alt="" /> : <i><Icon n="files" s={30} /></i>}</span>
}

const DAY = 864e5
const when = (t: number) => {
  const d = new Date(t), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / DAY)
  return days <= 0 ? `Today, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : days === 1 ? 'Yesterday' : days < 7 ? `${days} days ago` : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}
const sort = signal(localStorage.getItem('photon-sort') === 'name' ? 'name' : 'recent')

export function Home({ need }: { need: ComponentChildren }) {
  const [list, setList] = useState<Item[]>(), [find, setFind] = useState(''), [code, setCode] = useState(''), local = isLocal.value, m = me.value!
  const load = () => api('GET', '/api/projects').then(setList, () => setList([]))
  const [far, setFar] = useState<Item[]>([]), account = m.account
  const loadFar = () => { if (local && account) void api('GET', '/api/account/projects').then(setFar, () => setFar([])); else setFar([]) }
  useEffect(() => { void load() }, []); useEffect(() => { loadFar(); addEventListener('focus', loadFar); return () => removeEventListener('focus', loadFar) }, [account?.url, account?.name])
  const openDir = async () => {
    const dir = window.photon ? await window.photon.pickFolder() : undefined
    const add = (d: string) => api('POST', '/api/projects', { dir: d }).then((p) => { location.hash = `/p/${p.id}` })
    if (dir) await attempt(add(dir)); else if (!window.photon) open('ask', { title: 'Open a folder', label: 'Folder path', action: 'Open', value: '~/Documents/', ok: add })
  }
  const empty = () => open('ask', { title: 'New empty project', label: 'Name', action: 'Create', hint: 'For sending files up from the Photon app.', ok: async (name: string) => { const p = await api('POST', '/api/projects', { name, empty: true }); location.hash = `/p/${p.id}` } })
  const join = () => open('ask', { title: 'Join a friend’s project', label: 'Share link', action: 'Join', hint: local ? 'It becomes a folder on your computer that stays in step, even after working offline.' : undefined, ok: async (link: string) => { if (local) { const p = await api('POST', '/api/join-remote', { link }); location.hash = `/p/${p.id}` } else { const at = /^\s*(https?:\/\/\S+\/j\/[\w-]+)/.exec(link); if (!at) throw new Error('That doesn’t look like a Photon share link. It should contain /j/ near the end.'); location.href = at[1] } } })
  const forget = (p: Item) => open('confirm', { title: `Remove “${p.name}” from the list?`, text: 'The files stay where they are. Any share links for it stop working.', action: 'Remove', ok: () => api('POST', `/api/p/${p.id}/forget`).then(() => { void load(); loadFar() }) })
  const place = (p: Item) => p.dir?.replace(m.home ?? '~', '~') ?? (p.role === 'owner' ? 'Yours' : 'Shared with you')
  const shelf = (p: Item) => (p.dir ? shelfOf(p.dir, m.home) : []), shown = (list ?? []).filter((p) => finds(`${p.name} ${p.dir ? shelf(p).join(' ') : place(p)}`, find.trim()))
  // Two documents called “ia” can only be told apart by the folder they're in.
  const twin = (p: Item) => { const f = shelf(p).at(-1); return f && list!.some((x) => x !== p && x.name === p.name) ? `In ${f}. ` : '' }
  const drop = (e: DragEvent) => {
    const f = e.dataTransfer?.files[0]
    if (!f || dialog.value) return
    e.preventDefault()
    if (e.dataTransfer!.items[0]?.webkitGetAsEntry?.()?.isDirectory) toast(local ? 'To work on a folder, press Open a folder and choose it there.' : 'Folders can’t be opened here. Make an empty project, then add your files to it.')
    else if (/\.(docx|pdf)$/i.test(f.name)) { bringIn(f); if (e.dataTransfer!.files.length > 1) toast(`Photon brings in one document at a time, so it took “${f.name}”. Drop the others afterwards.`) }
    else toast(/\.(doc|odt|rtf|pages)$/i.test(f.name) ? 'Save it as a Word document (.docx) first, then drop that here.' : /\.zip$/i.test(f.name) ? 'Unzip it first, then press Open a folder and choose the folder you get.' : 'Word (.docx) and PDF files can be dropped here. For a .tex file, press Open a folder and choose the folder it’s in.', 'error')
  }
  if (sort.value === 'name') shown.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const Go = ({ n, t, ok }: { n: string; t: string; ok: () => unknown }) => <button onClick={() => void ok()}><Icon n={n} s={17} />{t}</button>
  return <div class="home start" onDrop={drop}>
    <nav aria-label="Start">
      <header><img src="/icon.svg" alt="" width="38" height="38" /><h1>Photon</h1></header>
      <button class="main" onClick={() => open('new')}><Icon n="plus" s={17} />New document</button>
      {local && <Go n="folder" t="Open a folder" ok={openDir} />}<Go n="down" t="Bring in a document" ok={() => open('new', { bring: true })} /><Go n="share" t="Join a friend" ok={join} />{local && <Go n="sync" t="Your devices" ok={() => open('account')} />}<Go n="learn" t="Learn the basics" ok={startCourse} />
      <h2>Create</h2>
      {QUICK.map((id) => <Go n="files" t={id === 'paper' ? 'Research paper' : findMore(id)!.name} ok={() => open('new', { pick: id })} />)}
      <i class="gap" />{m.who?.kind === 'user' && <button class="txt" onClick={() => void api('POST', '/api/logout').then(() => location.reload())}>Sign out {m.who.name}</button>}
    </nav>
    <main>
      <UpdateNote />
      {!m.tex && <p class="note">{need}</p>}
      {!local && <p class="hint"><button class="txt" onClick={empty}>New empty project</button> for sending files up from the app.{m.who?.admin && <> <button class="txt" onClick={() => void attempt(api('POST', '/api/codes').then((r) => setCode(r.code)))}>Create a sign-up code</button> for a friend.</>}{code && <> Code: <code>{code}</code> (works once)</>}</p>}
      {!!list?.length && <div class="shelfbar"><h2>Your documents</h2><i class="gap" /><input type="search" placeholder="Find a document" aria-label="Find a document" value={find} onInput={(e) => setFind(e.currentTarget.value)} /><select aria-label="Order" value={sort.value} onChange={(e) => { sort.value = e.currentTarget.value; localStorage.setItem('photon-sort', sort.value) }}><option value="recent">Last opened</option><option value="name">Name</option></select></div>}
      <div class="shelf">{shown.map((p) => <article key={p.id}>
        <button class="doc" disabled={p.missing} title={place(p)} onClick={() => { location.hash = `/p/${p.id}` }}><Cover p={p} /><b>{p.name}</b><small>{twin(p)}{p.missing ? 'Folder not found' : when(p.openedAt)}{p.synced ? ', on all devices' : p.remote ? ', shared folder' : p.overleaf ? ', Overleaf' : p.role !== 'owner' && !p.dir ? ', shared with you' : ''}</small></button>
        {(local || p.role === 'owner') && <button class="icon" title="Remove from this list. The files stay where they are." aria-label={`Remove ${p.name} from the list`} onClick={() => forget(p)}><Icon n="x" s={14} /></button>}
      </article>)}</div>
      {!!far.length && <><div class="shelfbar"><h2>On your other devices</h2></div><div class="shelf">{far.map((p) => <article key={p.id}><button class="doc" onClick={() => void attempt(api('POST', '/api/account/open', { id: p.id }).then((x) => { location.hash = `/p/${x.id}` }))}><span class="cover"><i><Icon n="down" s={30} /></i></span><b>{p.name}</b><small>{when(p.openedAt)}{p.role === 'owner' ? '' : ', shared with you'}</small></button></article>)}</div></>}
      {list && !list.length && !far.length && <div class="none"><Icon n="files" s={40} /><h2>Your documents will show up here</h2><p>Pick something to create on the left, or open a folder you already have.</p></div>}
      {!!list?.length && !shown.length && <p class="hint">No document matches that.</p>}
    </main>
  </div>
}
