import { Fragment } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { api, q } from './api'
import { go } from './docs'
import { Icon } from './icons'
import { Learn } from './lessons'
import { upload } from './dialogs'
import { active, attempt, base, canEdit, cursor, dialog, IMAGE, index, P, project, root, side, toast, type TreeFile } from './state'
import { mac } from './os'

const image = (p: string) => { dialog.value = { name: 'preview', path: p } }
export const openFile = (p: string) => { const f = project.value?.tree.find((t) => t.path === p); if (f?.text) go(p); else if (IMAGE.test(p)) image(p); else window.open(P('/raw') + q({ path: p, download: 1 })) }
interface Node { name: string; path: string; file?: TreeFile; kids: Node[] }
function treeOf(files: TreeFile[], folders: string[] = []): Node[] {
  const top: Node = { name: '', path: '', kids: [] }, dirs = new Map<string, Node>([['', top]])
  const dir = (p: string): Node => { let n = dirs.get(p); if (!n) { const i = p.lastIndexOf('/'); n = { name: p.slice(i + 1), path: p, kids: [] }; dirs.set(p, n); dir(i < 0 ? '' : p.slice(0, i)).kids.push(n) } return n }
  for (const f of files) { const i = f.path.lastIndexOf('/'); dir(i < 0 ? '' : f.path.slice(0, i)).kids.push({ name: f.path.slice(i + 1), path: f.path, file: f, kids: [] }) }
  folders.forEach(dir) // the empty ones too
  const sort = (n: Node) => { n.kids.sort((a, b) => +!!a.file - +!!b.file || a.name.localeCompare(b.name, undefined, { numeric: true })); n.kids.forEach(sort) }
  sort(top)
  return top.kids
}
const refresh = async () => { project.value = { ...project.value!, ...(await api('GET', P('/tree'))) } }
const rename = async (from: string, to: string) => {
  const { changed } = await api<{ changed?: string[] }>('POST', P('/rename'), { from, to, refs: true })
  await refresh()
  if (changed?.length) toast(`Changed the name in ${changed.length === 1 ? changed[0] : `${changed.length} files`} too, so your document still finds it.`)
}
/** Everything in a folder that was dropped, apart from hidden files. */
async function within(d: FileSystemDirectoryEntry, at: string, out: { f: File; at: string }[] = []): Promise<{ f: File; at: string }[]> {
  const r = d.createReader(), here = `${at}${d.name.normalize('NFC')}/`
  for (let l: FileSystemEntry[]; (l = await new Promise<FileSystemEntry[]>((y, n) => r.readEntries(y, n))).length;) for (const e of l) {
    if (e.name.startsWith('.') || out.length > 500) continue
    if (e.isDirectory) await within(e as FileSystemDirectoryEntry, here, out); else out.push({ f: await new Promise<File>((y, n) => (e as FileSystemFileEntry).file(y, n)), at: here })
  }
  return out
}
async function bring(files: File[], dirs: FileSystemDirectoryEntry[], at: string) {
  const id = project.value!.id, here = () => project.value?.id === id // they may open something else before it's finished
  if (files.length) await upload(files, at)
  for (const d of dirs) {
    const all = await within(d, at)
    if (!here()) return
    if (all.length > 500) { toast(`“${d.name}” has more than 500 files in it, so it wasn’t added. Add the files you need instead.`, 'error'); continue }
    if (!all.length) toast(`There’s nothing in “${d.name}” to add.`)
    for (const [dir, l] of Object.entries(Object.groupBy(all, (x) => x.at))) if (here()) await upload(l!.map((x) => x.f), dir)
  }
}
const ask = (o: object) => { dialog.value = { name: 'ask', ...o } }

function Files() {
  const p = project.value!, nodes = useMemo(() => treeOf(p.tree, p.dirs), [p.tree, p.dirs]), few = p.tree.length < 60
  const [open, setOpen] = useState<Record<string, boolean>>({}), [menu, setMenu] = useState<{ x: number; y: number; n: Node } | undefined>(), pick = useRef<HTMLInputElement>(null), [over, setOver] = useState<string>()
  useEffect(() => { const a = active.value; if (a?.includes('/')) setOpen((o) => { const n = { ...o }; a.split('/').slice(0, -1).reduce((x, y) => { const k = x ? `${x}/${y}` : y; n[k] = true; return k }, ''); return n }) }, [active.value])
  useEffect(() => { if (!menu) return; const f = (e: Event) => { if (!(e instanceof KeyboardEvent) || e.key === 'Escape') setMenu(undefined) }, on = ['pointerdown', 'blur', 'keydown']; for (const n of on) addEventListener(n, f); return () => { for (const n of on) removeEventListener(n, f) } }, [menu])
  const dirOf = (n?: Node) => (!n ? '' : n.file ? n.path.slice(0, n.path.lastIndexOf('/') + 1) : n.path + '/')
  const create = (dir: boolean, at = '') => ask({ title: dir ? 'New folder' : 'New file', label: 'Name', action: 'Create', value: at + (dir ? '' : 'untitled.tex'), ok: async (v: string) => { v = v.trim(); if (!dir && /(^|\/)(\.tex)?$/.test(v)) throw new Error('Type a name for the file, then press Create.'); if (!dir && !/\.[a-z][a-z0-9]*$|(^|\/)(latexmkrc|makefile)$/i.test(v)) v += '.tex'; await api('POST', P('/create'), { path: v, dir }); await refresh(); if (!dir) openFile(v) } })
  const drop = (e: DragEvent, at: string) => {
    e.preventDefault(); e.stopPropagation(); setOver(undefined)
    const from = e.dataTransfer?.getData('photon/path')
    if (from) { const to = at + base(from); if (to !== from) void attempt(rename(from, to)) }
    else if (e.dataTransfer?.files.length) { // a folder arrives looking like a file that can't be read
      const all = [...e.dataTransfer.items].filter((x) => x.kind === 'file').map((x) => ({ f: x.getAsFile(), dir: x.webkitGetAsEntry?.() }))
      void attempt(bring(all.flatMap((x) => (x.f && !x.dir?.isDirectory ? [x.f] : [])), all.flatMap((x) => (x.dir?.isDirectory ? [x.dir as FileSystemDirectoryEntry] : [])), at))
    }
  }
  // A plain function, not a component, so rows keep their buttons when the list updates.
  const row = (n: Node, d: number): any => {
    const on = open[n.path] ?? (few && d === 0), here = active.value === n.path
    return <Fragment key={n.path}>
      <button class={`file${here ? ' on' : ''}${over === n.path ? ' over' : ''}`} style={{ paddingLeft: `${10 + d * 13}px` }} aria-expanded={n.file ? undefined : on} draggable={canEdit.value} title={n.path}
        onDragStart={(e) => e.dataTransfer!.setData('photon/path', n.path)} onDragOver={(e) => { if (canEdit.value) { e.preventDefault(); e.stopPropagation(); setOver(n.file ? undefined : n.path) } }} onDrop={(e) => drop(e, dirOf(n))}
        onClick={() => (n.file ? openFile(n.path) : setOpen({ ...open, [n.path]: !on }))} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, n }) }}>
        {n.file ? <i class={`ext e-${n.name.split('.').pop()!.toLowerCase()}`} /> : <i class={`tw${on ? ' open' : ''}`}><Icon n="chevron" s={12} /></i>}<span>{n.name}</span>{n.path === root.value && <small>main</small>}
      </button>
      {!n.file && on && n.kids.map((k) => row(k, d + 1))}
    </Fragment>
  }
  return <div class="files" onDragOver={(e) => { if (canEdit.value) e.preventDefault() }} onDrop={(e) => drop(e, '')} onContextMenu={(e) => e.preventDefault()}>
    <div class="sh"><h2>Files</h2>{canEdit.value && <><button class="icon" title="New file" aria-label="New file" onClick={() => create(false)}><Icon n="plus" s={15} /></button><button class="icon" title="New folder" aria-label="New folder" onClick={() => create(true)}><Icon n="folder" s={15} /></button><button class="icon" title="Add files from your computer" aria-label="Add files" onClick={() => pick.current!.click()}><Icon n="up" s={15} /></button><input ref={pick} type="file" multiple hidden onChange={(e) => { if (e.currentTarget.files) void upload(e.currentTarget.files); e.currentTarget.value = '' }} /></>}</div>
    {nodes.map((n) => row(n, 0))}
    {p.truncated && <p class="hint pad">This folder is very large, so only the first 8,000 files are shown. Open a smaller folder for the full list.</p>}
    {menu && <div class="menu" style={{ left: Math.min(menu.x, innerWidth - 200), top: Math.min(menu.y, innerHeight - 230) }} onPointerDown={(e) => e.stopPropagation()} onClick={() => setMenu(undefined)}>
      {menu.n.file && <button onClick={() => window.open(P('/raw') + q({ path: menu.n.path, download: 1 }))}>Download</button>}
      {menu.n.file && /\.tex$/.test(menu.n.path) && <button onClick={() => { root.value = menu.n.path }}>Build this as the main document</button>}
      {p.dir && window.photon && <button onClick={() => window.photon!.reveal(`${p.dir}/${menu.n.path}`)}>{mac ? 'Show in Finder' : 'Show in File Explorer'}</button>}
      {canEdit.value && <><button onClick={() => create(false, dirOf(menu.n))}>New file here</button><button onClick={() => create(true, dirOf(menu.n))}>New folder here</button>
        <button onClick={() => { const n = menu.n; ask({ title: 'Rename or move', label: 'New name', action: 'Rename', value: n.path, ok: async (v: string) => { await rename(n.path, v) } }) }}>Rename or move</button>
        <button class="danger" onClick={() => { const n = menu.n; dialog.value = { name: 'confirm', title: `Delete “${n.name}”?`, text: window.photon ? `It goes to the ${mac ? 'Bin' : 'Recycle Bin'}, so you can get it back.` : 'A copy is kept with Photon’s data, so it can be recovered.', action: 'Delete', danger: true, ok: async () => { await api('POST', P('/delete'), { path: n.path }); await refresh() } } }}>Delete</button></>}
    </div>}
  </div>
}
function Outline() {
  const ix = index.value, here = ix?.outline.filter((o) => o.file === active.value && o.line <= cursor.value.line).at(-1)
  if (!ix) return <div class="sh"><h2>Outline</h2></div>
  const min = Math.min(...ix.outline.map((o) => o.level))
  return <><div class="sh"><h2>Outline</h2></div>{ix.outline.map((o) => <button class={`file${o === here ? ' on' : ''}`} style={{ paddingLeft: `${12 + (o.level - min) * 14}px` }} onClick={() => { go(o.file, o.line); dispatchEvent(new CustomEvent('photon:show', { detail: { path: o.file, line: o.line } })) }}><em>{o.number}</em><span>{o.title.replace(/\\[A-Za-z]+\s?|[{}$]/g, '') || 'Untitled'}</span></button>)}{!ix.outline.length && <p class="hint pad">Headings you add will show up here.</p>}</>
}
function Search() {
  const [f, setF] = useState(''), [res, setRes] = useState<{ path: string; line: number; col: number; text: string }[]>()
  useEffect(() => { if (f.length < 2) { setRes(undefined); return } let on = true; const t = setTimeout(() => void attempt(api('GET', P('/search') + q({ q: f })).then((r) => { if (on) setRes(r) })), 220); return () => { on = false; clearTimeout(t) } }, [f]) // an earlier search can take longer than a later one
  useEffect(() => document.getElementById('psearch')?.focus(), [])
  const by = Object.entries(Object.groupBy(res ?? [], (r) => r.path))
  const mark = (t: string) => { const i = t.toLowerCase().indexOf(f.toLowerCase()); return i < 0 ? t : <>{t.slice(0, i)}<mark>{t.slice(i, i + f.length)}</mark>{t.slice(i + f.length)}</> }
  return <><div class="sh"><h2>Search</h2></div><div class="pad"><input id="psearch" autofocus placeholder="Search every file" aria-label="Search every file" value={f} onInput={(e) => setF(e.currentTarget.value)} /></div>{by.map(([p, l]) => <section class="res"><h3 title={p}>{base(p)}<small>{l!.length}</small></h3>{l!.map((r) => <button onClick={() => go(r.path, r.line, r.col)}><em>{r.line}</em>{mark(r.text.trim())}</button>)}</section>)}{res && !res.length && <p class="hint pad">Nothing found for “{f}”.</p>}{res?.length === 500 && <p class="hint pad">Showing the first 500 matches.</p>}</>
}
export function Side() {
  const T: [typeof side.value, string, string][] = [['files', 'Files', 'files'], ['outline', 'Outline', 'outline'], ['search', 'Search', 'search'], ['learn', 'Learn', 'learn']]
  return <><nav class="rail" aria-label="Panels">{T.map(([k, n, i]) => <button class={side.value === k ? 'on' : ''} aria-pressed={side.value === k} title={n} onClick={() => { side.value = side.value === k ? '' : k }}><Icon n={i} s={20} /><span>{n}</span></button>)}<i /><button title="Settings" onClick={() => { dialog.value = { name: 'settings' } }}><Icon n="gear" s={20} /><span>Settings</span></button></nav>
    {side.value && <aside class="side">{side.value === 'files' ? <Files /> : side.value === 'outline' ? <Outline /> : side.value === 'search' ? <Search /> : <Learn />}</aside>}</>
}
