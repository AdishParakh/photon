import { useEffect, useState } from 'preact/hooks'
import { api, q } from './api'
import { docs } from './docs'
import { Icon } from './icons'
import { active, attempt, build, index, project, root, side } from './state'

interface Seen { text: string; ix: NonNullable<typeof index.value>; ok: boolean }
interface Step { do: string; done: (s: Seen) => boolean }
interface Lesson { title: string; mins: number; why: string; steps: Step[] }
const body = (t: string) => t.split('\\begin{document}')[1] ?? t
const START = 'Photon turns what you type on the left into the finished page on the right.'

/** Each step ticks itself off by looking at the document, so it's done by doing rather than reading. */
export const LESSONS: Lesson[] = [
  { title: 'Type and watch', mins: 3, why: 'The left side is your document’s code. The right side is the finished page. Words in the code starting with a backslash, like \\section, are instructions. Everything else is just your writing.', steps: [
    { do: 'Click at the end of the line that starts “Photon turns” on the left. Type a sentence of your own and watch the page.', done: (s) => { const l = s.text.split('\n').find((x) => x.includes('Photon turns')); return !!l && l.trim().length > START.length + 12 } },
    { do: 'Leave an empty line, then type another sentence. An empty line is how you start a new paragraph.', done: (s) => body(s.text).split('\\section')[1]?.split(/\n\s*\n/).filter((x) => /[a-z]{3,} [a-z]{2,}/i.test(x.replace(/^\{[^}]*\}/, ''))).length >= 2 },
    { do: 'Double-click any word on the page. The code jumps to that spot. (Tick this one yourself.)', done: () => false },
  ] },
  { title: 'Headings and formatting', mins: 4, why: 'You say what something is, such as a heading, and LaTeX decides how it looks and numbers it. That keeps the whole document consistent.', steps: [
    { do: 'Click on an empty line, choose “Heading” in the style menu at the top left, and name it Method.', done: (s) => s.ix.outline.some((o) => o.level === 2 && /method/i.test(o.title)) },
    { do: 'Under it, write a sentence. Select one word and press B for bold.', done: (s) => /\\textbf\{[^}]+\}/.test(body(s.text)) },
    { do: 'Add a “Subheading” called Equipment. See how it numbers itself.', done: (s) => s.ix.outline.some((o) => o.level === 3 && /equipment/i.test(o.title)) },
  ] },
  { title: 'Lists', mins: 3, why: 'Lists work like in Word: pressing Return on an item starts the next one.', steps: [
    { do: 'Under Equipment, press the bullet list button and change the points to things you’d use.', done: (s) => /\\begin\{itemize\}[\s\S]*?\\item[\s\S]*?\\item/.test(s.text) },
    { do: 'Add a third point by pressing Return at the end of the second.', done: (s) => /\\begin\{(itemize|enumerate)\}(?:(?!\\end)[\s\S])*?(\\item\s+\S(?:(?!\\item|\\end)[\s\S])*){3}/.test(s.text) },
  ] },
  { title: 'Equations', mins: 6, why: 'This is where LaTeX shines. The equation form writes the code, so you can learn the commands by looking at what it makes.', steps: [
    { do: 'Press Equation. Type T=2pi and then sqrt, l/g. Insert it with numbering switched on.', done: (s) => /\\begin\{equation\}[\s\S]*?\\label\{eq:/.test(body(s.text).split('Method')[1] ?? '') },
    { do: 'Now some maths inside a sentence: press Equation again, tick “Put it inside a sentence”, and insert g=9.81.', done: (s) => /(?<!\$)\$[^$\n]+\$(?!\$)|\\\([^)]*\\\)/.test(body(s.text)) },
    { do: 'Click inside your numbered equation in the code. Press “Edit this equation” and change something.', done: () => false },
  ] },
  { title: 'Figures', mins: 5, why: 'A figure is a picture with a number and a caption. LaTeX puts it where it fits best, which may not be exactly where you added it.', steps: [
    { do: 'Press Figure, pick pendulum.png, write a caption and insert it.', done: (s) => /\\begin\{figure\}[\s\S]*?pendulum[\s\S]*?\\caption\{(?!Describe)[^}]{4,}/.test(s.text) },
    { do: 'Click inside the figure’s code, press “Edit this figure” and set the width to 50%.', done: (s) => /width=0\.5\\/.test(s.text) },
  ] },
  { title: 'Referring to things', mins: 5, why: 'Never type “Figure 1” by hand. If you add a figure earlier on, every number after it changes. A reference always shows the right one.', steps: [
    { do: 'In a sentence, type “As shown in” and press Refer to. Pick your figure.', done: (s) => s.ix.labels.some((l) => /figure/.test(l.env ?? '') && new RegExp(`ref\\{${l.key}\\}`).test(s.text)) },
    { do: 'Do the same for your equation.', done: (s) => s.ix.labels.some((l) => l.key !== 'eq:energy' && /equation/.test(l.env ?? '') && new RegExp(`ref\\{${l.key}\\}`).test(s.text)) },
    { do: 'Refer to a section too. If it has no label, Photon adds one for you.', done: (s) => s.ix.labels.some((l) => !l.env && new RegExp(`ref\\{${l.key}\\}`).test(s.text)) },
  ] },
  { title: 'Tables', mins: 5, why: 'Table code is fiddly by hand, so fill in a grid instead. You can paste straight from a spreadsheet.', steps: [
    { do: 'Press Table. Fill in two columns, such as Length and Period, and a few rows. Give it a caption.', done: (s) => /\\begin\{table\}[\s\S]*?\\caption\{(?!Describe)[^}]{4,}[\s\S]*?\\midrule[\s\S]*?&/.test(s.text) },
    { do: 'Click inside the table’s code, press “Edit this table” and add a row.', done: (s) => (/\\midrule([\s\S]*?)\\bottomrule/.exec(s.text)?.[1].match(/\\\\/g)?.length ?? 0) >= 4 },
    { do: 'Refer to your table in a sentence.', done: (s) => s.ix.labels.some((l) => /table/.test(l.env ?? '') && new RegExp(`ref\\{${l.key}\\}`).test(s.text)) },
  ] },
  { title: 'Citing sources', mins: 6, why: 'You keep one list of sources, and LaTeX writes the bibliography, including only the ones you cite.', steps: [
    { do: 'Press Cite, choose “Add a new source” and fill in any book. Photon sets up the bibliography for you.', done: (s) => s.ix.cites.length > 0 && /\\\w*cite\w*\{/.test(s.text) },
    { do: 'Look at the last page. Your source is listed there, once the page has caught up.', done: (s) => s.ix.cites.some((c) => c.number !== undefined) && s.ok },
  ] },
  { title: 'When something breaks', mins: 4, why: 'Everyone gets errors. They’re almost always a missing bracket or a misspelt command, and nothing you’ve written is lost.', steps: [
    { do: 'On a new line, type \\textbf{oops without the closing bracket. If one was added for you, delete it. Wait for the red message.', done: () => !!build.value && !build.value.ok },
    { do: 'Read the message at the end of the line. Fix it, and see the page come back.', done: () => false },
  ] },
  { title: 'Working together and finishing', mins: 4, why: 'Everything saves by itself. When you’re done, you download a PDF.', steps: [
    { do: 'Press Share to see how friends can join. You’ll see each other’s cursors as you type. (Tick when you’ve looked.)', done: () => false },
    { do: 'Press PDF at the top right to download your finished document. (Tick when you’re done.)', done: () => false },
  ] },
]
const COURSE = 'Learn Photon'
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
  let p = list.find((x) => x.name === COURSE && !x.missing && x.role === 'owner')
  if (!p) {
    p = await attempt(api('POST', '/api/projects', { name: COURSE, empty: true }))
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
const read = (): Record<string, boolean> => JSON.parse(localStorage.getItem(key()) ?? '{}')

export function Learn() {
  const [done, setDone] = useState(read), first = LESSONS.findIndex((l, i) => l.steps.some((_, j) => !done[`${i}.${j}`]))
  const [open, setOpen] = useState(first < 0 ? 0 : first)
  const here = project.value?.name.startsWith(COURSE)
  const mark = (k: string, v: boolean) => { const n = { ...read(), [k]: v }; localStorage.setItem(key(), JSON.stringify(n)); setDone(n) }
  useEffect(() => {
    if (!here) return
    const t = setInterval(() => {
      const d = root.value && docs.get(root.value), ix = index.value
      if (!d || !ix || active.value !== root.value) return
      const s: Seen = { text: d.model.getValue().replace(/(^|[^\\])%.*$/gm, '$1'), ix, ok: !!build.value?.ok }, now = read(), l = LESSONS[open]
      l.steps.forEach((st, j) => { if (!now[`${open}.${j}`] && (j === 0 || now[`${open}.${j - 1}`]) && st.done(s)) mark(`${open}.${j}`, true) })
    }, 700)
    return () => clearInterval(t)
  }, [open, here])
  const total = LESSONS.flatMap((l) => l.steps).length, n = Object.values(done).filter(Boolean).length
  return <div class="learn">
    <h2>Learn Photon</h2><p class="hint">{LESSONS.length} short lessons, about {LESSONS.reduce((a, l) => a + l.mins, 0)} minutes in all.</p>
    <progress max={total} value={n} aria-label="Progress" />
    {!here && <button class="main" onClick={() => void startCourse()}>{n ? 'Carry on in the practice document' : 'Open the practice document'}</button>}
    {LESSONS.map((l, i) => { const fin = l.steps.every((_, j) => done[`${i}.${j}`]); return <section class={open === i ? 'on' : ''}>
      <button class="lt" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)}><span class={`dot${fin ? ' fin' : ''}`}>{fin ? <Icon n="check" s={12} /> : i + 1}</span>{l.title}<small>{l.mins} min</small></button>
      {open === i && <div><p>{l.why}</p><ol>{l.steps.map((s, j) => { const k = `${i}.${j}`; return <li class={done[k] ? 'fin' : ''}><label><input type="checkbox" checked={!!done[k]} onChange={(e) => mark(k, e.currentTarget.checked)} /><span>{s.do}</span></label></li> })}</ol>{fin && i < LESSONS.length - 1 && <button class="main" onClick={() => setOpen(i + 1)}>Next: {LESSONS[i + 1].title}</button>}{fin && i === LESSONS.length - 1 && <p><b>That’s the course.</b> You know enough to write a full report.</p>}</div>}
    </section> })}
  </div>
}
