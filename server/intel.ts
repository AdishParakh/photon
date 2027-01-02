import { commands } from '../shared/livedata.ts'
import { fontOf, type Font } from '../shared/fonts.ts'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { findTool, toolEnv } from './config.ts'
import type { Project } from './project.ts'
import { run } from './util.ts'

export interface OutlineItem { level: number; title: string; number: string; file: string; line: number }
export interface LabelInfo { key: string; file: string; line: number; number?: string; page?: string; context: string; env?: string }
export interface CiteInfo { key: string; type: string; title: string; author: string; year: string; journal: string; file: string; line: number; number?: number }
export interface DocIndex {
  root: string; files: string[]; outline: OutlineItem[]; labels: LabelInfo[]; cites: CiteInfo[]
  macros: Record<string, string>; /** Commands that are a whole table, graph or working. */ blocks: Record<string, string>; /** Files of readings whose results the document uses. */ live: { file: string; title: string; prefix: string }[]; packages: string[]; numericCites: boolean; font: Font['live']; pick?: string
  fontSize: number; twoColumn: boolean; loaded: string[]; targets: Target[]; bibFiles: string[]
}
/** Something that could be referred to but has no label yet, and where a label would go. */
export interface Target { kind: 'section' | 'figure' | 'table' | 'equation'; text: string; file: string; line: number; col: number; at: string }

const LEVEL: Record<string, number> = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5 }

/** Blank out comments, keeping every offset the same. */
export const strip = (s: string) => s.replace(/(^|[^\\])%.*$/gm, (m, a) => a + ' '.repeat(m.length - a.length))

export function braced(s: string, open: number): [string, number] | undefined {
  if (s[open] !== '{') return
  let d = 0
  for (let i = open; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue }
    if (s[i] === '{') d++
    else if (s[i] === '}' && --d === 0) return [s.slice(open + 1, i), i + 1]
  }
}

export async function findRoot(p: Project, active: string): Promise<string | undefined> {
  const tex = p.tree.filter((f) => /\.tex$/i.test(f.path)).map((f) => f.path)
  const text = active.endsWith('.tex') ? (await p.read(active)) ?? '' : ''
  const magic = /^%\s*!\s*T[Ee]X\s+root\s*=\s*(.+?)\s*$/m.exec(text.slice(0, 2000))?.[1]
  if (magic) {
    const r = path.posix.normalize(path.posix.join(path.posix.dirname(active), magic))
    if (tex.includes(r)) return r
  }
  if (/^[^%\n]*\\documentclass/m.test(text)) return active
  // Otherwise the nearest document that includes this file, looking in its own folder first and then outwards.
  let dir = path.posix.dirname(active)
  for (;;) {
    const near = tex.filter((t) => path.posix.dirname(t) === dir && t !== active)
    for (const t of near.sort((a, b) => +(path.basename(b) === 'main.tex') - +(path.basename(a) === 'main.tex'))) {
      const s = await p.read(t)
      if (!s || !/^[^%\n]*\\documentclass/m.test(s)) continue
      if (!/\.tex$/.test(active) || (await includes(p, t)).includes(active)) return t
      if (path.basename(t) === 'main.tex') return t
    }
    if (dir === '.' || dir === '') return
    dir = path.posix.dirname(dir)
  }
}

const target = (p: Project, base: string, name: string, ext: string) => {
  const r = path.posix.normalize(path.posix.join(base, name.trim().replace(/^"|"$/g, '')))
  return p.tree.find((f) => f.path === r || f.path === r + ext)?.path
}

export async function includes(p: Project, root: string): Promise<string[]> {
  const base = path.posix.dirname(root)
  const seen: string[] = []
  const visit = async (f: string) => {
    if (seen.includes(f) || seen.length > 300) return
    seen.push(f)
    const s = strip((await p.read(f)) ?? '')
    for (const m of s.matchAll(/\\(?:input|include|subfile)\s*\{([^}#]+)\}/g)) { const t = target(p, base, m[1], '.tex'); if (t) await visit(t) }
    for (const m of s.matchAll(/\\usepackage(?:\[[^\]]*\])?\{([^}#]+)\}/g)) for (const n of m[1].split(',')) { const t = target(p, base, n, '.sty'); if (t) await visit(t) }
  }
  await visit(root)
  return seen
}

export async function buildIndex(p: Project, root: string, aux: string, used: string[] = []): Promise<DocIndex> {
  const files = await includes(p, root)
  const base = path.posix.dirname(root)
  const ix: DocIndex = { root, files, outline: [], labels: [], cites: [], macros: {}, blocks: {}, live: [], packages: [], numericCites: false, font: 'cm', fontSize: 10, twoColumn: false, loaded: [], targets: [], bibFiles: [] }
  const numbers = new Map<string, { n: string; p: string }>()
  for (const m of aux.matchAll(/\\newlabel\{([^}]+)\}\{/g)) {
    const first = braced(aux, m.index + m[0].length), second = first && braced(aux, first[1])
    if (first && second && !m[1].endsWith('@cref')) numbers.set(m[1], { n: first[0].replace(/[{}]|\\relax\s*/g, ''), p: second[0] })
  }
  let appendix = false
  const count = [0, 0, 0, 0, 0, 0]
  const bibs = new Set<string>()
  let preamble = ''
  let opts = ''

  // Walk the files in reading order so that sections number the way the document does.
  const walked = new Set<string>()
  const walk = async (file: string, depth: number) => {
    if (depth > 12) return
    walked.add(file)
    const raw = (await p.read(file)) ?? ''
    const data = commands(raw)
    if (data) { ix.live.push({ file, title: data.title, prefix: data.prefix }); Object.assign(ix.macros, data.short); Object.assign(ix.blocks, data.long); return }
    const s = strip(raw)
    if (file === root || file.endsWith('.sty')) preamble += s.split('\\begin{document}')[0] + '\n'
    const starts = [0]
    for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) starts.push(i + 1)
    const lineAt = (o: number) => { let a = 0, b = starts.length; while (b - a > 1) { const m = (a + b) >> 1; if (starts[m] <= o) a = m; else b = m } return a + 1 }
    const re = /\\(part|chapter|section|subsection|subsubsection|paragraph)(\*?)\s*(?:\[[^\]]*\])?\s*(?=\{)|\\(input|include|subfile)\s*\{([^}#]+)\}|\\label\s*\{([^}#]+)\}|\\appendix\b|\\(?:addbibresource|bibliography)(?:\[[^\]]*\])?\s*\{([^}#]+)\}|\\begin\s*\{(\w+\*?)\}|\\end\s*\{(\w+\*?)\}|\\(?:usepackage|RequirePackage)(?:\[([^\]]*)\])?\s*\{([^}#]+)\}|\\bibitem\s*(?:\[((?:[^\]{}]|\{[^{}]*\})*)\])?\s*\{([^}#]+)\}/g
    const envs: { name: string; at: number }[] = []
    const target_ = (kind: Target['kind'], text: string, o: number) => {
      const line = lineAt(o), col = o - starts[line - 1] + 1
      ix.targets.push({ kind, text, file, line, col, at: raw.slice(starts[line - 1], o) })
    }
    for (let m; (m = re.exec(s)); ) {
      if (m[1]) {
        const b = braced(s, m.index + m[0].length)
        if (!b || b[0].includes('#')) continue
        const lv = LEVEL[m[1]]
        let number = ''
        if (!m[2] && lv < 5) {
          count[lv]++
          for (let i = lv + 1; i < 6; i++) count[i] = 0
          const used = count.slice(1, lv + 1)
          while (used.length > 1 && used[0] === 0) used.shift()
          number = used.map((n, i) => (i === 0 && appendix ? String.fromCharCode(64 + n) : String(n))).join('.')
        }
        if (lv < 5 && !m[2] && !/^\s*\\label/.test(s.slice(b[1], b[1] + 200))) target_('section', plainTitle(b[0]), b[1])
        ix.outline.push({ level: lv, title: plainTitle(b[0]), number, file, line: lineAt(m.index) })
      } else if (m[3]) { const t = target(p, base, m[4], '.tex'); if (t && t !== file) await walk(t, depth + 1) }
      else if (m[5]) {
        const env = envs.at(-1)
        const at = numbers.get(m[5])
        const float = envs.findLast((e) => /^(figure|table)/.test(e.name))
        let context = ''
        if (float) {
          const c = s.indexOf('\\caption', float.at), o = c < 0 ? -1 : s.indexOf('{', c)
          context = plainTitle((o > 0 && braced(s, o)?.[0]) || '').slice(0, 300)
        } else if (env && env.name !== 'document') {
          const e = s.indexOf(`\\end{${env.name}}`, env.at)
          context = s.slice(env.at, e < 0 ? env.at + 600 : Math.min(e + env.name.length + 6, env.at + 3000))
        } else context = ix.outline.at(-1)?.title ?? ''
        ix.labels.push({ key: m[5], file, line: lineAt(m.index), number: at?.n, page: at?.p, context, env: float?.name ?? (env?.name === 'document' ? undefined : env?.name) })
      } else if (m[0] === '\\appendix') { appendix = true; count.fill(0) }
      else if (m[6]) for (const b of m[6].split(',')) { const t = target(p, base, b, '.bib'); if (t) bibs.add(t) }
      else if (m[12]) { // a source listed by hand
        const o = m.index + m[0].length, rest = s.slice(o, o + 2000), e = rest.search(/\\bibitem(?![A-Za-z])|\\end\s*\{thebibliography\}/)
        ix.cites.push({ key: m[12].trim(), type: 'bibitem', title: plainTitle(rest.slice(0, e < 0 ? 300 : e).replace(/\\(?:emph|textit|textbf|textsc|url|newblock)\b\s*/g, '').replace(/\\([&%$#_])/g, '$1').replace(/[{}]/g, '')).slice(0, 300), author: '', year: '', journal: '', file, line: lineAt(m.index), number: m[11] === undefined ? ix.cites.filter((c) => c.number).length + 1 : undefined })
      } else if (m[7]) envs.push({ name: m[7], at: m.index })
      else if (m[8]) {
        const i = envs.findLastIndex((e) => e.name === m![8])
        if (i < 0) continue
        const body = s.slice(envs[i].at, m.index), kind = /^(figure|table|equation)$/.exec(m[8].replace('*', ''))?.[1] as Target['kind'] | undefined
        if (kind && !(kind === 'equation' && m[8].endsWith('*')) && !/\\label\s*\{/.test(body)) {
          const c = kind === 'equation' ? -1 : body.indexOf('\\caption'), o = c < 0 ? -1 : body.indexOf('{', c), b = o < 0 ? undefined : braced(body, o)
          if (kind === 'equation') target_(kind, body.slice(body.indexOf('}') + 1).trim(), envs[i].at + body.indexOf('}') + 1)
          else if (b) target_(kind, plainTitle(b[0]), envs[i].at + b[1])
        }
        envs.length = i
      }
      else if (m[10]) {
        for (const n of m[10].split(',')) {
          const name = n.trim()
          ix.packages.push(name)
          if (name === 'biblatex' || name === 'natbib') opts = m[9] ?? ''
          const t = target(p, base, name, '.sty')
          if (t) await walk(t, depth + 1)
        }
      }
    }
  }
  await walk(root, 0)
  for (const f of used) if (!walked.has(f)) { ix.files.push(f); await walk(f, 1) }

  const cls = /\\documentclass(?:\[[^\]]*\])?\s*\{([^}]+)\}/.exec(preamble)?.[1] ?? ''
  ix.numericCites = /numeric|ieee|phys|nature|science|numbers/.test(opts) || (!opts && !ix.packages.includes('natbib') && !/aastex|mnras/.test(cls))
  const chosen = fontOf(preamble)
  if (chosen) { ix.font = chosen.live; ix.pick = chosen.id }
  else if (ix.packages.some((x) => /tgpagella|newpx|mathpazo|palatino/.test(x))) ix.font = 'pagella'
  else if (ix.packages.some((x) => /tgtermes|newtx|mathptmx|^times$/.test(x)) || /aastex|mnras|IEEEtran/.test(cls)) ix.font = 'times'
  else if (/\\familydefault\s*\}\s*\{\s*\\sfdefault/.test(preamble)) ix.font = 'sans'
  macros(preamble, ix.macros)
  const co = /\\documentclass\s*\[([^\]]*)\]/.exec(preamble)?.[1] ?? ''
  ix.fontSize = +(/\b(\d+)pt/.exec(co)?.[1] ?? 10)
  ix.twoColumn = /twocolumn/.test(co) || /IEEEtran|revtex/.test(cls)
  ix.bibFiles = [...bibs]

  const order = new Map<string, number>()
  for (const m of aux.matchAll(/\\abx@aux@cite\{[^}]*\}\{([^}]+)\}|\\citation\{([^}]+)\}/g))
    for (const k of (m[1] ?? m[2]).split(',')) if (!order.has(k.trim()) && k !== '*') order.set(k.trim(), order.size + 1)
  for (const b of bibs) ix.cites.push(...parseBib((await p.read(b)) ?? '', b, order))
  return ix
}

const plainTitle = (t: string) => t.replace(/\\texorpdfstring\s*\{((?:[^{}]|\{[^{}]*\})*)\}\s*\{([^{}]*)\}/g, '$2').replace(/\\(?:label|footnote)\{[^}]*\}/g, '')
  .replace(/~/g, ' ').replace(/\\(?:textbf|textit|emph|text|mathrm)\s*/g, '').replace(/\s+/g, ' ').trim()

/** The document's own maths shortcuts, in a form KaTeX understands. */
export function macros(src: string, into: Record<string, string>) {
  for (const m of src.matchAll(/\\(?:re)?newcommand\*?\s*(?:\{\s*(\\[A-Za-z]+)\s*\}|(\\[A-Za-z]+))\s*(?:\[\d\])?\s*(\[[^\]]*\])?\s*(?=\{)|\\(?:providecommand|DeclareRobustCommand)\*?\s*\{?(\\[A-Za-z]+)\}?\s*(?:\[\d\])?\s*(?=\{)/g)) {
    if (m[3]) continue // optional arguments have no KaTeX equivalent
    const b = braced(src, m.index + m[0].length)
    if (b && !/@|\\(?:begin|def|if)/.test(b[0])) into[m[1] ?? m[2] ?? m[4]] = b[0]
  }
  for (const m of src.matchAll(/\\DeclareMathOperator(\*?)\s*\{?(\\[A-Za-z]+)\}?\s*\{([^}]*)\}/g)) into[m[2]] = `\\operatorname${m[1]}{${m[3]}}`
  for (const m of src.matchAll(/\\DeclarePairedDelimiter\s*\{?(\\[A-Za-z]+)\}?\s*\{([^}]*)\}\s*\{([^}]*)\}/g)) into[m[1]] = `\\left${m[2]}#1\\right${m[3]}`
  for (const m of src.matchAll(/\\def\s*(\\[A-Za-z]+)((?:#\d)*)\s*(?=\{)/g)) {
    const b = braced(src, m.index + m[0].length)
    if (b && !/@|\\(?:begin|if)/.test(b[0])) into[m[1]] = b[0]
  }
}

export function parseBib(src: string, file: string, order = new Map<string, number>()): CiteInfo[] {
  const out: CiteInfo[] = []
  let line = 1, last = 0
  for (const m of src.matchAll(/^[ \t]*@(\w+)\s*\{\s*([^,\s}]+)\s*,/gm)) {
    if (/^(comment|string|preamble)$/i.test(m[1])) continue
    for (let i = last; i < m.index; i++) if (src[i] === '\n') line++
    last = m.index
    const body = braced(src, src.indexOf('{', m.index))?.[0] ?? src.slice(m.index, m.index + 3000)
    const f: Record<string, string> = {}
    const re = /(\w+)\s*=\s*/g
    re.lastIndex = m[2].length
    for (let k; (k = re.exec(body)); ) {
      const at = re.lastIndex
      let v = ''
      if (body[at] === '{') { const b = braced(body, at); if (!b) break; v = b[0]; re.lastIndex = b[1] }
      else if (body[at] === '"') { const e = body.indexOf('"', at + 1); if (e < 0) break; v = body.slice(at + 1, e); re.lastIndex = e + 1 }
      else { const w = /^[^,\s}]+/.exec(body.slice(at)); v = w?.[0] ?? ''; re.lastIndex = at + Math.max(1, v.length) }
      f[k[1].toLowerCase()] ??= v.replace(/\s+/g, ' ')
    }
    const text = (v = '') => v.replace(/[{}]/g, '').replace(/\\[&%$#_]/g, (x) => x[1]).replace(/~/g, ' ')
    out.push({ key: m[2], type: m[1].toLowerCase(), title: text(f.title), author: text(f.author ?? f.editor ?? f.organization), year: text(f.year ?? f.date).slice(0, 4), journal: text(f.journal ?? f.journaltitle ?? f.booktitle ?? f.publisher), file, line, number: order.get(m[2]) })
  }
  return out
}

export interface PkgCommand { name: string; args: number; env?: boolean; pkg: string }
const cache = new Map<string, PkgCommand[]>()
let kernel: Promise<string[]> | undefined

/** Read the commands straight out of the installed packages, so completion always matches the real TeX setup. */
export async function packageCommands(files: string[]): Promise<PkgCommand[]> {
  kernel ??= (async () => {
    const k = findTool('kpsewhich')
    if (!k) return []
    return (await run(k, ['latex.ltx', 'fontmath.ltx'], { cwd: os.homedir(), env: toolEnv(), timeout: 10_000 }).done).out.split(/\r?\n/).filter(Boolean)
  })()
  const seen = new Map<string, PkgCommand>()
  for (const f of [...(await kernel), ...files.filter((f) => /\.(sty|cls|def|tex)$/.test(f) && /texmf|texlive|miktex|\.(sty|cls)$/i.test(f))]) {
    let list = cache.get(f)
    if (!list) {
      const s = strip(await fsp.readFile(f, 'latin1').catch(() => ''))
      const pkg = path.basename(f).replace(/\.\w+$/, '')
      list = []
      const add = (name: string, args = 0, env = false) => { if (name.length > 1) list!.push({ name, args: Math.min(args, 9), env: env || undefined, pkg }) }
      for (const m of s.matchAll(/\\(?:newcommand|renewcommand|providecommand|DeclareRobustCommand)\*?\s*\{?\\([A-Za-z]+)\}?\s*(?:\[(\d)\])?(\[)?/g)) add(m[1], +(m[2] ?? 0) - (m[3] ? 1 : 0))
      for (const m of s.matchAll(/\\(?:New|Renew|Declare|Provide)(?:Expandable)?DocumentCommand\s*\{?\s*\\([A-Za-z]+)\s*\}?\s*\{([^\n]*?)\}/g)) add(m[1], (m[2].match(/\bm\b|m/g) ?? []).length)
      for (const m of s.matchAll(/\\(?:DeclareMathSymbol|DeclareMathAccent|DeclareMathOperator\*?|DeclareTextFontCommand|DeclareMathDelimiter|DeclareSIUnit|DeclareSIPrefix)\s*\{?\\([A-Za-z]+)\}?/g)) add(m[1], /Accent|TextFont/.test(m[0]) ? 1 : 0)
      for (const m of s.matchAll(/^\s*\\(?:protected|long|global)?\\?(?:g|e|x)?def\s*\\([A-Za-z]+)((?:#\d)*)\s*\{/gm)) add(m[1], m[2].length / 2)
      for (const m of s.matchAll(/\\(?:newenvironment|NewDocumentEnvironment|newtheorem)\*?\s*\{([A-Za-z]+\*?)\}/g)) add(m[1], 0, true)
      cache.set(f, list)
    }
    for (const c of list) { const k = (c.env ? 'e:' : 'c:') + c.name; if (!seen.has(k) || seen.get(k)!.args < c.args) seen.set(k, c) }
  }
  return [...seen.values()]
}
