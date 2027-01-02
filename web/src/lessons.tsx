import { useEffect, useState } from 'preact/hooks'
import { LESSONS, START, uncommented, type Seen } from '../../shared/lessons'
import { api, q } from './api'
import { docs } from './docs'
import { Icon } from './icons'
import { active, attempt, build, index, me, project, root, side } from './state'

const COURSE = 'Learn Photon', ours = (name: string) => name === COURSE || new RegExp(`^${COURSE} \\d+$`).test(name)
const DOC = String.raw`\documentclass[a4paper, 11pt]{article}
\usepackage[T1]{fontenc}
\usepackage{amsmath}
\usepackage{graphicx}

\title{My first document}
\author{Me}
\date{\today}

\begin{document}
\maketitle

\section{Introduction}
${START}

% Lines starting with a percent sign are notes to yourself. They never appear on the page.

\end{document}
`
export async function startCourse() {
  const list = await attempt(api<any[]>('GET', '/api/projects'))
  if (!list) return
  let p = list.find((x) => ours(x.name) && !x.missing && x.role === 'owner')
  if (!p) {
    // A practice folder taken off the list is still on the disk, so its name can be taken.
    const make = (n: number): Promise<any> => api('POST', '/api/projects', { name: n > 1 ? `${COURSE} ${n}` : COURSE, empty: true }).catch((e) => { if (e.status === 409 && n < 50) return make(n + 1); throw e })
    p = await attempt(make(1))
    if (!p) return
    const c = document.createElement('canvas'); c.width = 900; c.height = 560
    const g = c.getContext('2d')!
    g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 560); g.strokeStyle = '#17303c'; g.fillStyle = '#17303c'; g.lineWidth = 6; g.lineCap = 'round'
    g.beginPath(); g.moveTo(250, 60); g.lineTo(650, 60); g.stroke()
    g.lineWidth = 3; g.beginPath(); g.moveTo(450, 60); g.lineTo(620, 400); g.stroke()
    g.setLineDash([10, 12]); g.beginPath(); g.moveTo(450, 60); g.lineTo(450, 470); g.stroke(); g.setLineDash([])
    g.beginPath(); g.arc(450, 60, 130, Math.PI / 2 - 0.4636, Math.PI / 2); g.stroke()
    g.fillStyle = '#4fa9c7'; g.beginPath(); g.arc(620, 400, 34, 0, 7); g.fill(); g.stroke()
    g.fillStyle = '#17303c'; g.font = 'italic 44px Georgia, serif'; g.fillText('L', 565, 225); g.fillText('θ', 470, 240); g.fillText('m', 668, 415)
    const png = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'))
    await api('PUT', `/api/p/${p.id}/upload` + q({ path: 'pendulum.png' }), png)
    await api('PUT', `/api/p/${p.id}/upload` + q({ path: 'main.tex' }), new Blob([DOC]))
  }
  side.value = 'learn'
  location.hash = `/p/${p.id}`
}
const key = () => `photon-learn`
/** What the document held when each step came up. */
const began = new Map<string, string>()
const read = (): Record<string, boolean> => JSON.parse(localStorage.getItem(key()) ?? '{}')

export function Learn() {
  const [done, setDone] = useState(read), first = LESSONS.findIndex((l, i) => l.steps.some((_, j) => !done[`${i}.${j}`]))
  const [open, setOpen] = useState(first < 0 ? 0 : first)
  const here = ours(project.value?.name ?? '')
  const mark = (k: string, v: boolean) => { const n = { ...read(), [k]: v }; localStorage.setItem(key(), JSON.stringify(n)); setDone(n) }
  useEffect(() => {
    if (!here) return
    const t = setInterval(() => {
      const d = root.value && docs.get(root.value), ix = index.value
      if (!d || !ix || active.value !== root.value) return
      const s: Seen = { text: uncommented(d.model.getValue()), ix, ok: !!build.value?.ok, built: build.value?.ok }, now = read(), j = LESSONS[open]?.steps.findIndex((_, i) => !now[`${open}.${i}`]) ?? -1, k = `${open}.${j}`
      if (j < 0) return
      if (!began.has(k)) began.set(k, s.text)
      if (LESSONS[open].steps[j].done(s, began.get(k)!)) mark(k, true)
    }, 700)
    return () => clearInterval(t)
  }, [open, here])
  const total = LESSONS.flatMap((l) => l.steps).length, n = Object.values(done).filter(Boolean).length
  return <div class="learn">
    <h2>Learn Photon</h2><p class="hint">{LESSONS.length} short lessons, about {LESSONS.reduce((a, l) => a + l.mins, 0)} minutes in all.</p>
    <progress max={total} value={n} aria-label="Progress" />
    {!here && me.value?.who?.kind !== 'guest' && <button class="main" onClick={() => void startCourse()}>{n ? 'Carry on in the practice document' : 'Open the practice document'}</button>}
    {LESSONS.map((l, i) => { const fin = l.steps.every((_, j) => done[`${i}.${j}`]); return <section class={open === i ? 'on' : ''}>
      <button class="lt" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)}><span class={`dot${fin ? ' fin' : ''}`}>{fin ? <Icon n="check" s={12} /> : i + 1}</span>{l.title}<small>{l.mins} min</small></button>
      {open === i && <div><p>{l.why}</p><ol>{l.steps.map((s, j) => { const k = `${i}.${j}`; return <li class={done[k] ? 'fin' : ''}><label><input type="checkbox" checked={!!done[k]} onChange={(e) => mark(k, e.currentTarget.checked)} /><span>{s.do}</span></label></li> })}</ol>{fin && i < LESSONS.length - 1 && <button class="main" onClick={() => setOpen(i + 1)}>Next: {LESSONS[i + 1].title}</button>}{fin && i === LESSONS.length - 1 && <p><b>That’s the course.</b> You know enough to write a full report.</p>}</div>}
    </section> })}
  </div>
}
