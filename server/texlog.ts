export interface Diagnostic {
  file: string; line: number; severity: 'error' | 'warning'; message: string
  /** What TeX said, word for word. */
  raw?: string
  /** The command TeX had never heard of. */
  cmd?: string
  /** The line TeX was reading: up to where it stopped, and what came after. */
  near?: string; rest?: string
  /** Where it stopped inside something it had already picked up, such as a caption. */
  arg?: string
  /** The file it happened in, when that isn't one of the document's own. The line then belongs to that file too. */
  inside?: string
  /** Most likely only here because of a problem higher up the list. */
  follows?: boolean
}

const HEAD = /^(.+?\.\w{1,5}"?):(\d+): (.*)$/, KIND = /^(?:LaTeX|Package (\S+)|Class (\S+)) Error: /
const OPEN = /\(((?:"?\.{0,2}[\\/]|"?[A-Za-z]:[\\/]|[\w-])(?:[^()\n]|\([^()\n]*\))*?\.(?:tex|sty|cls|bbl|aux|toc|out|def|cfg|clo|ltx|fd|lbx|bbx|cbx|dfu|mkii|lof|lot|trsl)(?!\w)"?)|\(|\)/g

/** Turn a TeX log into a list of problems, in plain words where there's a well-known cause. */
export function parseLog(log: string, resolve: (p: string) => string | undefined, root: string): Diagnostic[] {
  const out: Diagnostic[] = []
  const seen = new Set<string>()
  const add = (d: Diagnostic) => {
    const k = `${d.file}:${d.line}:${d.message}`
    if (!seen.has(k)) { seen.add(k); out.push(Object.fromEntries(Object.entries(d).filter((e) => e[1] !== undefined)) as unknown as Diagnostic) }
  }
  const files: (string | null)[] = []
  const current = () => { for (let i = files.length - 1; i >= 0; i--) if (files[i]) return files[i]!; return root }
  const lines = unwrap(log.split(/\r?\n/))
  const head = (l: string) => l.startsWith('! ') || HEAD.test(l)
  /** What TeX printed below an error: the rest of its message, the line it was on, and where in that line. */
  const below = (i: number, first: string) => {
    let raw = first, j = i + 1
    const pk = KIND.exec(first)
    if (pk) for (; j < lines.length && (/^ {6,}[^\s.]/.test(lines[j]) || (pk[1] && lines[j].startsWith(`(${pk[1]}) `))); j++) raw += ' ' + lines[j].replace(/^\(\S+\)/, '').trim()
    const top = lines[i + 1] ?? ''
    let at = 0, near: string | undefined, rest: string | undefined, arg: string | undefined
    for (let k = i + 1; k < Math.min(i + 40, lines.length); k++) {
      // A missing file stops LaTeX at once, and only that second message says which line asked for it.
      if (head(lines[k]) && !(/not found/.test(first) && /Emergency stop/.test(lines[k]))) break
      const m = /^l\.(\d+) ?(.*)$/.exec(lines[k])
      if (m) { at = +m[1]; near = show(m[2]); rest = show(/^ {3,}(\S.*)$/.exec(lines[k + 1] ?? '')?.[1] ?? ''); break }
      if (k < i + 8 && arg === undefined) { const a = /^<argument> (.*)$/.exec(lines[k]); if (a) arg = show(a[1]) }
    }
    return { raw: raw.trim(), top, at, near, rest, arg }
  }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    let m: RegExpExecArray | null
    if ((m = HEAD.exec(l)) || l.startsWith('! ')) {
      const said = m ? m[3] : l.slice(2)
      if (/^\s*==>/.test(said)) continue
      const b = below(i, said), file = m ? resolve(m[1]) : current()
      let msg = (/[.?!]$/.test(said) ? said : b.raw).replace(KIND, (_a, p, c) => (p || c ? `${p || c}: ` : '')), cmd: string | undefined
      if (/^Undefined control sequence/.test(msg)) {
        // The command is the last thing on the first line TeX shows, which may be inside a heading or a shortcut of the writer's own.
        const last = /(\\[A-Za-z@]+|\\[^A-Za-z\s])\s*$/, u = last.exec(b.top)?.[1] ?? last.exec(b.near ?? '')?.[1]
        if (u) { cmd = show(u); msg = `Unknown command ${cmd}` }
      }
      // An unclosed brace swallows everything after it. TeX prints what it swallowed just above the error.
      const ate = /^Runaway (argument|definition|text)\?/.test(lines[i - 2] ?? '') ? show(lines[i - 1]) : undefined
      add({ file: file ?? root, line: m ? (file ? +m[2] : 1) : b.at || 1, severity: 'error', message: plain(msg), raw: b.raw, cmd, near: file ? b.near : undefined, rest: file ? b.rest : undefined, arg: b.arg ?? ate, inside: file ? undefined : m?.[1].split(/[\\/]/).pop() })
      continue
    }
    if ((m = /^(?:LaTeX|Package (\S+)|Class (\S+))(?: \S+)? Warning: (.*)$/.exec(l))) {
      let msg = m[3]
      for (let j = i + 1; j < lines.length && /^\(\S+\)\s{2,}/.test(lines[j]); j++) msg += ' ' + lines[j].replace(/^\(\S+\)\s+/, '')
      const at = /on input line (\d+)/.exec(msg)
      const useful = !/Font shape/.test(msg) && /undefined|multiply defined|not found|No file|Empty bibliography/i.test(msg) && !/^There were|Label\(s\) may/.test(msg)
      if (useful) add({ file: current(), line: at ? +at[1] : 1, severity: 'warning', message: msg.replace(/\s+on input line \d+\.?/, '').replace(/ on page \d+/, '').trim() })
      continue
    }
    if (l.length > 4000) continue
    for (const p of l.matchAll(OPEN)) {
      if (p[1]) files.push(resolve(p[1]) ?? null)
      else if (p[0] === '(') files.push(null)
      else files.pop()
    }
  }
  return chain(out)
}

const bytes = (s: string) => new TextEncoder().encode(s).length
/** MiKTeX folds its log at 79 characters whatever it's asked for, so join those lines up again. */
function unwrap(lines: string[]): string[] {
  const long = lines.map(bytes)
  if (!long.includes(79) || long.some((n) => n > 79)) return lines
  const out: string[] = []
  let open = false
  lines.forEach((l, i) => { if (open) out[out.length - 1] += l; else out.push(l); open = long[i] === 79 && !/^l\.\d/.test(l) })
  return out
}
/** Some versions of TeX write é as ^^c3^^a9. */
const show = (s: string) => s.replace(/(?:\^\^[0-9a-f]{2})+/g, (x) => new TextDecoder().decode(Uint8Array.from(x.match(/[0-9a-f]{2}/g)!, (h) => parseInt(h, 16)))).replace(/\^\^M/g, '').replace(/\^\^I/g, ' ').trimEnd()

const OWN = /^Undefined control|^(LaTeX|Package|Class|Fatal).*(Environment \S+ undefined|File .* not found|Unicode character|Invalid UTF-8|Option clash|Undefined color|already defined|Command \S+ undefined|Unknown (float|graphics|option)|No shape named|No counter)|^TeX capacity/
/** One mistake often sets off several errors. Mark the ones that should go away by themselves, so the first real one stands out. */
function chain(list: Diagnostic[]): Diagnostic[] {
  let real: Diagnostic | undefined, last: Diagnostic | undefined, open = '', drawing = false, maths = false, broken = 0
  const had = new Set<string>()
  for (const d of list) {
    if (d.severity !== 'error') continue
    const r = d.raw ?? d.message, near = (d.near ?? '').trimEnd(), ended = /ended by \\end\{([^}]*)\}/.exec(r)?.[1]
    const beside = !!last && last.file === d.file && last.line === d.line && last.inside === d.inside && (d.inside !== undefined || (d.near !== undefined && last.near !== undefined)), gap = last && last.file === d.file ? d.line - last.line : Infinity, since = real && real.file === d.file ? d.line - real.line : Infinity
    const was = real?.raw ?? '', own = OWN.test(r), again = own && had.has(`${d.file}|${d.cmd ?? r}`)
    // A $ that TeX puts in to begin some maths is followed by another to end it, usually at the end of the paragraph.
    const shuts = /^Missing \$/.test(r) && (!near || /\\(end|begin|item|par|(sub)*section)\b[^}]*\}?$/.test(near)), opens = /^Missing \$/.test(r) && !shuts
    const same = (re: RegExp, n: number) => re.test(r) && re.test(last?.raw ?? '') && gap <= n
    const follows = !!real && (
      /^Emergency stop|^I can't find file|normalsize is not defined|^(Extra|Missing) \\endgroup|\\eqno/.test(r) || again
      || (open !== '' && (!own || ended === open || (drawing && !!d.cmd)))
      || (beside && (!own || (d.cmd ? d.cmd.includes('@') : /^Undefined control/.test(r))))
      || (shuts && maths) || (!own && ended !== undefined && (was.includes(`{${ended}}`) || (!OWN.test(was) && since <= d.line - +(/on input line (\d+)/.exec(r)?.[1] ?? Infinity))))
      || ((/^Display math should end|^Misplaced \\(cr|noalign|omit)/.test(r) || (shuts && /\\end\b/.test(near))) && /\$|^Paragraph ended|\\right|Bad math/.test(was) && since < 15)
      || (broken > 0 && !own && d.line - broken < 15 && since !== Infinity) || (/^File ended/.test(r) && /\\right|^Extra .*\\endgroup/.test(was))
      || (!own && !opens && /\\noalign|\\omit|Extra alignment/.test(was) && gap <= 1)
      || same(/^Extra alignment tab/, 5) || same(/^Misplaced alignment tab/, 2) || same(/missing \\item|Lonely \\item/, 10) || same(/Missing \\begin\{document\}/, Infinity) || same(/^Dimension too large/, 0))
    if (follows) d.follows = true
    else real = d
    if (own) had.add(`${d.file}|${d.cmd ?? r}`)
    if (/^Missing \$/.test(r)) maths = opens
    const env = /Environment (\S+) undefined/.exec(r)?.[1] ?? (d.cmd && /^\\b[a-z]{2,5}$/.test(d.cmd) ? /^\{(\w+\*?)\}/.exec(d.rest ?? '')?.[1] : undefined)
    if (ended === open) open = ''
    // A blank line in a displayed equation upsets everything up to the end of it.
    if (/\\end\b/.test(near)) broken = 0
    else if (!near && (/^Display math should end/.test(r) || /^Paragraph ended before \\(align|gather|multline|flalign|split)/.test(r))) broken = d.line
    if (env && !open) { open = env; drawing = /tikz|circuit|axis|forest|listing|minted|algorithm/.test(env) }
    last = d
  }
  for (const d of list) { const f = d.severity === 'warning' && /^File [`'‘]([^'’]+)/.exec(d.message)?.[1]; if (f && list.some((x) => x.severity === 'error' && x.line === d.line && (x.message.includes(f) || /graphics extension/.test(x.message)))) d.follows = true }
  return list
}

function plain(m: string): string {
  if (/^Missing \$ inserted/.test(m)) return 'Missing $: this needs to be in maths mode (or a $ was never closed)'
  if (/^Missing \} inserted/.test(m)) return 'Missing closing brace }'
  if (/^Extra \}, or forgotten/.test(m)) return 'Extra closing brace }, or a $ was never opened'
  if (/^Runaway argument|^Paragraph ended before/.test(m)) return `${m} (usually a missing closing brace)`
  return m
}
