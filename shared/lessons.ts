// The lessons, and how each step tells from the document that it's been done.
export interface Seen {
  text: string; ok: boolean
  /** Whether the last build worked, or nothing if there hasn't been one yet. */
  built?: boolean
  ix: { outline: { level: number; title: string }[]; labels: { key: string; env?: string }[]; cites: { key: string; number?: number }[] }
}
/** `was` is the document as it stood when this step came up, for steps that ask for a change. */
export interface Step { do: string; done: (s: Seen, was: string) => boolean }
export interface Lesson { title: string; mins: number; why: string; steps: Step[] }

export const START = 'Photon turns what you type on the left into the finished page on the right.'
/** Take the comments out, but not a \% that prints as a percent sign. */
export const uncommented = (t: string) => t.replace(/(^|[^\\])%.*$/gm, '$1')
const body = (t: string) => t.split('\\begin{document}')[1] ?? t
/** The paragraphs of ordinary writing, without headings and commands on lines of their own. */
const paras = (t: string) => body(t).replace(/\\(?:sub)*section\*?\s*\{[^}]*\}(?:\s*\\label\{[^}]*\})?/g, '\n\n').split(/\n[ \t\r]*\n/).map((x) => x.replace(/\\(?:begin|end)\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim()).filter((x) => /\p{L}+[\s,~]+\p{L}+/u.test(x.replace(/\\[A-Za-z]+/g, ' ')))
/** The contents of every environment with one of these names. */
const envs = (t: string, names: string) => [...body(t).matchAll(new RegExp(String.raw`\\begin\{(${names})\*?\}([\s\S]*?)\\end\{\1\*?\}`, 'g'))].map((m) => m[2])
const lists = (t: string, names = 'itemize|enumerate') => envs(t, names).map((x) => x.split(/\\item(?![A-Za-z])/).slice(1).map((i) => i.replace(/\\begin\{[^}]*\}/g, '').trim()).filter((i) => i && !/^(First|Second) point$/.test(i)))
const caption = (x: string) => /\\caption\s*(?:\[[^\]]*\])?\s*\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}/.exec(x)?.[1].trim() ?? '', captioned = (x: string) => caption(x).length > 2 && !/^(Describe this \w+|\\ldots)$/.test(caption(x))
const equations = (t: string, names = 'equation|align|gather|multline') => envs(t, names).filter((x) => !x.includes('\\label{eq:energy}')).map((x) => x.replace(/\\label\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean)
/** The numbered ones: a star on the name switches the number off. */
const numbered = (t: string) => equations(body(t).replace(/\\begin\{(\w+)\*\}[\s\S]*?\\end\{\1\*\}/g, ''))
const pendulums = (t: string) => envs(t, 'figure').filter((x) => /\\includegraphics\s*(\[[^\]]*\])?\s*\{[^}]*pendulum[^}]*\}/i.test(x))
/** The rows of each table that have something in at least two columns. */
const rows = (t: string) => Math.max(0, ...envs(t, 'tabular|tabularx|longtable').map((x) => x.split('\\\\').filter((r) => r.replace(/\\(?:top|mid|bottom)rule|\\hline/g, '').replace(/^\s*(\{[^}]*\})+/, '').split(/(?<!\\)&/).filter((c) => c.trim()).length > 1).length))
const refers = (s: Seen, want: (l: Seen['ix']['labels'][number]) => boolean) => { const to = new Set([...s.text.matchAll(/\\[A-Za-z]*ref\*?\s*(?:\[[^\]]*\]\s*)?\{([^}]*)\}/g)].flatMap((m) => m[1].split(',').map((k) => k.trim()))); return s.ix.labels.some((l) => to.has(l.key) && want(l)) }
const cited = (s: Seen) => { const to = new Set([...s.text.matchAll(/\\[A-Za-z]*cite[A-Za-z]*\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^}]*)\}/g)].flatMap((m) => m[1].split(',').map((k) => k.trim()))); return s.ix.cites.filter((c) => to.has(c.key)) }

/** Each step ticks itself off by looking at the document, so it's done by doing rather than reading. */
export const LESSONS: Lesson[] = [
  { title: 'Type and watch', mins: 3, why: 'The left side is your document’s code. The right side is the finished page. Words in the code starting with a backslash, like \\section, are instructions. Everything else is just your writing.', steps: [
    { do: 'Click at the end of the line that starts “Photon turns” on the left. Type a sentence of your own and watch the page.', done: (s) => (paras(s.text).find((x) => x.includes('Photon turns'))?.length ?? 0) > START.length + 9 || paras(s.text).filter((x) => !x.includes('Photon turns')).length > 0 },
    { do: 'Leave an empty line, then type another sentence. An empty line is how you start a new paragraph.', done: (s) => paras(s.text).length >= 2 },
    { do: 'Double-click any word on the page. The code jumps to that spot. (Tick this one yourself.)', done: () => false },
  ] },
  { title: 'Headings and formatting', mins: 4, why: 'You say what something is, such as a heading, and LaTeX decides how it looks and numbers it. That keeps the whole document consistent.', steps: [
    { do: 'Click on an empty line, choose “Heading” in the style menu at the top left, and name it Method.', done: (s) => s.ix.outline.some((o) => o.level === 2 && /method/i.test(o.title)) },
    { do: 'Under it, write a sentence. Select one word and press B for bold.', done: (s) => /\\textbf\s*\{\s*[^}\s]|\{\s*\\bfseries\s+[^}\s]/.test(body(s.text)) },
    { do: 'Add a “Subheading” called Equipment. See how it numbers itself.', done: (s) => s.ix.outline.some((o) => o.level === 3 && /equipment/i.test(o.title)) },
  ] },
  { title: 'Lists', mins: 3, why: 'Lists work like in Word: pressing Return on an item starts the next one.', steps: [
    { do: 'Under Equipment, press the bullet list button and change the points to things you’d use.', done: (s) => lists(s.text, 'itemize').some((l) => l.length >= 2) },
    { do: 'Add a third point by pressing Return at the end of the second.', done: (s) => lists(s.text).some((l) => l.length >= 3) },
  ] },
  { title: 'Equations', mins: 6, why: 'This is where LaTeX shines. The equation form writes the code, so you can learn the commands by looking at what it makes.', steps: [
    { do: 'Press Equation. Type T=2pi and then sqrt, l/g. Insert it with numbering switched on.', done: (s) => numbered(s.text).length > 0 },
    { do: 'Now some maths inside a sentence: press Equation again, tick “Put it inside a sentence”, and insert g=9.81.', done: (s) => [...body(s.text).replace(/\\\$/g, '').replace(/\$\$[\s\S]*?\$\$/g, '').matchAll(/\$((?:(?!\n\s*\n)[^$])+)\$|\\\(([\s\S]*?)\\\)/g)].some((m) => (m[1] ?? m[2]).trim()) },
    { do: 'Click inside your numbered equation in the code. Press “Edit this equation” and change something.', done: (s, was) => numbered(s.text).length >= numbered(was).length && numbered(s.text).join().replace(/\s/g, '') !== numbered(was).join().replace(/\s/g, '') },
  ] },
  { title: 'Figures', mins: 5, why: 'A figure is a picture with a number and a caption. LaTeX puts it where it fits best, which may not be exactly where you added it.', steps: [
    { do: 'Press Figure, pick pendulum.png, write a caption and insert it.', done: (s) => pendulums(s.text).some(captioned) },
    { do: 'Click inside the figure’s code, press “Edit this figure” and set the width to 50%.', done: (s) => envs(s.text, 'figure').some((x) => /width\s*=\s*0?\.50*\s*\\/.test(x)) },
  ] },
  { title: 'Referring to things', mins: 5, why: 'Never type “Figure 1” by hand. If you add a figure earlier on, every number after it changes. A reference always shows the right one.', steps: [
    { do: 'In a sentence, type “As shown in” and press Refer to. Pick your figure.', done: (s) => refers(s, (l) => /figure/.test(l.env ?? '')) },
    { do: 'Do the same for your equation.', done: (s) => refers(s, (l) => l.key !== 'eq:energy' && /equation|align|gather|multline/.test(l.env ?? '')) },
    { do: 'Refer to a section too. If it has no label, Photon adds one for you.', done: (s) => refers(s, (l) => !l.env) },
  ] },
  { title: 'Tables', mins: 5, why: 'Table code is fiddly by hand, so fill in a grid instead. You can paste straight from a spreadsheet.', steps: [
    { do: 'Press Table. Fill in two columns, such as Length and Period, and a few rows. Give it a caption.', done: (s) => envs(s.text, 'table').some(captioned) && rows(s.text) >= 3 },
    { do: 'Click inside the table’s code, press “Edit this table” and add a row.', done: (s, was) => rows(s.text) > rows(was) },
    { do: 'Refer to your table in a sentence.', done: (s) => refers(s, (l) => /table/.test(l.env ?? '')) },
  ] },
  { title: 'Citing sources', mins: 6, why: 'You keep one list of sources, and LaTeX writes the bibliography, including only the ones you cite.', steps: [
    { do: 'Press Cite, choose “Add a new source” and fill in any book. Photon sets up the bibliography for you.', done: (s) => cited(s).length > 0 },
    { do: 'Look at the last page. Your source is listed there, once the page has caught up.', done: (s) => cited(s).some((c) => c.number !== undefined) && s.ok },
  ] },
  { title: 'When something breaks', mins: 4, why: 'Everyone gets errors. They’re almost always a missing bracket or a misspelt command, and nothing you’ve written is lost.', steps: [
    { do: 'On a new line, type \\textbf{oops without the closing bracket. If one was added for you, delete it. Wait for the red message.', done: (s) => s.built === false },
    { do: 'Read the message at the end of the line. Fix it, and see the page come back.', done: (s) => s.built === true },
  ] },
  { title: 'Working together and finishing', mins: 4, why: 'Everything saves by itself. When you’re done, you download a PDF.', steps: [
    { do: 'Press Share to see how friends can join. You’ll see each other’s cursors as you type. (Tick when you’ve looked.)', done: () => false },
    { do: 'Press PDF at the top right to download your finished document. (Tick when you’re done.)', done: () => false },
  ] },
]
