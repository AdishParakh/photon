// Says what a LaTeX error means, why it happens, and how to put it right. Every fix is worked out from the text as it is now, never from the line number alone.
import type { Diagnostic } from '../server/texlog.ts'
import { group } from './text.ts'

/** Lines and columns count from 1, and the end is just past the last character, the way the editor counts. */
export interface Edit { file: string; line: number; col: number; endLine: number; endCol: number; text: string }
/** What one click does: change some text, load a package (`line` goes at the top of the document), or install something. `show` is each changed line before and after. */
export interface Fix { label: string; edits?: Edit[]; package?: string; line?: string; setup?: string; show?: { was: string; now: string }[] }
/** `file` and `line` are where the mistake is, which isn't always where LaTeX noticed it. */
export interface Help { title: string; why: string; fixes: Fix[]; file: string; line: number }
export interface Place { key: string; file: string; line: number }
/** `texts` holds the document's other files, as far as they're to hand. Without the main file, anything that belongs at the top of the document isn't offered. */
export interface Ctx { root: string; packages: string[]; labels: Place[]; cites: Place[]; files: string[]; macros?: string[]; texts?: Record<string, string> }
type Rep = [from: number, to: number, text: string]

// ---------- what LaTeX knows ----------
const words = (s: string) => s.trim().split(/\s+/)
const TEXT = words(`documentclass usepackage begin end part chapter section subsection subsubsection paragraph subparagraph title author date thanks maketitle tableofcontents listoffigures listoftables label ref pageref cite nocite caption centering raggedright raggedleft footnote footnotemark footnotetext item
  textbf textit emph underline texttt textsc textsf textrm textsl textup textmd textnormal tiny scriptsize footnotesize small normalsize large Large LARGE huge Huge bfseries itshape ttfamily sffamily rmfamily scshape mdseries upshape input include newcommand renewcommand providecommand newenvironment renewenvironment newtheorem
  newpage clearpage cleardoublepage pagebreak linebreak newline noindent indent par hspace vspace hfill vfill hline cline multicolumn bibliography bibliographystyle bibitem pagestyle thispagestyle pagenumbering today LaTeX TeX ldots dots quad qquad smallskip medskip bigskip appendix setlength addtolength setcounter addtocounter
  textwidth linewidth columnwidth textheight paperwidth parindent parskip baselineskip mbox fbox makebox framebox parbox minipage raisebox rule verb protect textsuperscript textsubscript textbackslash textasciitilde textasciicircum textdegree texteuro markboth twocolumn onecolumn stepcounter linespread selectfont fontsize pounds copyright textregistered texttrademark textbullet textless textgreater textbar textemdash textendash textellipsis ensuremath newcounter refstepcounter addcontentsline marginpar boldmath hrule hfil thesection thepage thefigure thetable theequation arabic roman alph value`)
/** Commands that need something in braces after them, and how many lots. */
const ARGS = new Map([...words(`documentclass usepackage begin end part chapter section subsection subsubsection paragraph subparagraph title author date label ref eqref pageref autoref nameref cref Cref cite citep citet parencite textcite autocite footcite nocite caption footnote textbf textit emph underline texttt textsc textsf textrm text mbox fbox url input include includegraphics bibitem bibliography bibliographystyle addbibresource
  hspace vspace sqrt mathrm mathbf mathbb mathcal mathit mathsf mathfrak hat bar vec dot ddot tilde overline widehat ce num si unit ang enquote operatorname boldsymbol bm hl sout cancel color textsuperscript textsubscript usetikzlibrary captionsetup geometry hypersetup pagestyle thispagestyle lhead chead rhead lfoot cfoot rfoot fancyhead fancyfoot lstset todo thanks footnotetext`).map((x): [string, number] => [x, 1]), ...words('frac dfrac tfrac binom textcolor colorbox SI qty href newcommand renewcommand setlength setcounter addtolength addtocounter stackrel overset underset rule parbox DeclareMathOperator newtheorem').map((x): [string, number] => [x, 2]), ...words('multicolumn multirow cmidrule definecolor').map((x): [string, number] => [x, 3])])
const OPTIONS = /^(documentclass|usepackage|includegraphics|item|sqrt|section|subsection|caption|cite[tp]?|parencite|begin|newcommand|newtheorem)$/
const SYMBOLS = words(`alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega sum prod int oint lim limsup liminf sup inf max min sin cos tan sec csc cot arcsin arccos arctan sinh cosh tanh log ln exp det dim ker gcd arg
  times div cdot cdots pm mp ast star circ bullet cap cup wedge vee oplus otimes leq geq le ge neq ne equiv approx sim simeq cong propto ll gg subset subseteq supset supseteq in notin ni forall exists nabla partial infty hbar ell Re Im aleph emptyset angle perp parallel mid to rightarrow leftarrow Rightarrow Leftarrow leftrightarrow Leftrightarrow longrightarrow longleftarrow Longrightarrow mapsto iff uparrow downarrow
  langle rangle lfloor rfloor lceil rceil vert Vert prime vdots ddots setminus bigcup bigcap triangle dagger neg land lor`)
const MATHS = [...SYMBOLS, ...words('frac sqrt vec hat bar dot ddot tilde widehat widetilde overline overbrace underbrace overrightarrow mathrm mathbf mathit mathcal mathsf mathtt left right big Big bigg Bigg bigl bigr Bigl Bigr displaystyle textstyle limits nolimits stackrel')]
const table = (t: Record<string, string>) => new Map(Object.entries(t).flatMap(([p, c]) => words(c).map((x): [string, string] => [x, p])))
/** Commands people expect to work that come from a package. */
export const PACKAGE = table({
  amsmath: 'text dfrac tfrac binom dbinom tbinom eqref intertext boldsymbol DeclareMathOperator operatorname iint iiint implies impliedby overset underset substack tag notag numberwithin cfrac genfrac lvert rvert lVert rVert xrightarrow xleftarrow allowdisplaybreaks dddot boxed dotsc dotsb',
  amssymb: 'mathbb mathfrak checkmark blacksquare square Box lesssim gtrsim leqslant geqslant nexists varnothing therefore because complement rightsquigarrow twoheadrightarrow nleq ngeq subsetneq supsetneq nsubseteq triangleq rtimes ltimes measuredangle lozenge blacktriangle bigstar',
  graphicx: 'includegraphics graphicspath scalebox resizebox rotatebox reflectbox', xcolor: 'textcolor color definecolor colorbox fcolorbox pagecolor colorlet', colortbl: 'rowcolor cellcolor columncolor arrayrulecolor',
  booktabs: 'toprule midrule bottomrule cmidrule addlinespace specialrule', multirow: 'multirow', makecell: 'makecell thead', array: 'newcolumntype arraybackslash', siunitx: 'SI si num qty unit ang SIrange qtyrange numrange sisetup qtylist DeclareSIUnit',
  hyperref: 'href url autoref nameref hypersetup texorpdfstring phantomsection hyperlink hypertarget nolinkurl', cleveref: 'cref Cref crefrange cpageref crefname Crefname labelcref', mhchem: 'ce', chemfig: 'chemfig', chemformula: 'ch',
  subcaption: 'subcaption subcaptionbox subref', caption: 'captionsetup captionof', setspace: 'doublespacing onehalfspacing singlespacing setstretch', geometry: 'geometry newgeometry restoregeometry', enumitem: 'setlist newlist', float: 'newfloat floatstyle restylefloat',
  fancyhdr: 'fancyhf fancyhead fancyfoot lhead chead rhead lfoot cfoot rfoot fancypagestyle', titlesec: 'titleformat titlespacing', csquotes: 'enquote textquote', soul: 'hl st ul', ulem: 'sout uline uwave xout', cancel: 'cancel bcancel xcancel cancelto', bm: 'bm',
  physics: 'dv pdv ket bra braket abs norm grad curl laplacian vb vu', mathtools: 'DeclarePairedDelimiter coloneqq prescript mathclap', mathrsfs: 'mathscr', dsfont: 'mathds', bbm: 'mathbbm', gensymb: 'degree', tikz: 'tikz usetikzlibrary tikzset tikzstyle draw filldraw node', pgfplots: 'pgfplotsset addplot', circuitikz: 'ctikzset',
  listings: 'lstset lstinputlisting lstinline lstdefinestyle', lipsum: 'lipsum', blindtext: 'blindtext Blindtext', pdfpages: 'includepdf', todonotes: 'todo missingfigure listoftodos', eurosym: 'euro', nicefrac: 'nicefrac', xfrac: 'sfrac', amsthm: 'theoremstyle qedhere qedsymbol newtheoremstyle',
  biblatex: 'parencite textcite autocite footcite supercite fullcite smartcite printbibliography addbibresource', natbib: 'citet citep citealt citealp citeauthor citeyear citeyearpar', xspace: 'xspace', pifont: 'ding', ragged2e: 'justifying RaggedRight', afterpage: 'afterpage', esint: 'oiint', glossaries: 'gls newglossaryentry newacronym printglossary', tcolorbox: 'tcbset newtcolorbox tcbox',
})
const ENVS = table({
  amsmath: 'align align* gather gather* multline multline* flalign flalign* alignat alignat* equation* split aligned alignedat gathered cases matrix pmatrix bmatrix vmatrix Bmatrix Vmatrix smallmatrix subequations', mathtools: 'dcases', tabularx: 'tabularx', longtable: 'longtable', tabulary: 'tabulary', wrapfig: 'wrapfigure wraptable', subcaption: 'subfigure subtable',
  tikz: 'tikzpicture', circuitikz: 'circuitikz', pgfplots: 'axis semilogxaxis semilogyaxis loglogaxis', listings: 'lstlisting', minted: 'minted', multicol: 'multicols multicols*', tcolorbox: 'tcolorbox', mdframed: 'mdframed', rotating: 'sidewaysfigure sidewaystable', pdflscape: 'landscape', algorithm: 'algorithm', algpseudocode: 'algorithmic',
  amsthm: 'proof', comment: 'comment', threeparttable: 'threeparttable', adjustbox: 'adjustbox', setspace: 'spacing doublespace onehalfspace singlespace', framed: 'framed shaded', fancyvrb: 'Verbatim', csquotes: 'displayquote', forest: 'forest',
})
/** The line that loads a package. `physics` takes \qty and \div for itself, which would change or break what’s written already. */
export function loads(name: string, loaded: string[] = [], src = ''): string {
  const keep = name === 'physics' ? [loaded.includes('siunitx') ? '\\AtBeginDocument{\\RenewCommandCopy\\qty\\SI}' : '', /\\div(?![A-Za-z])/.test(src) ? '\\AtBeginDocument{\\let\\div\\divisionsymbol}' : ''].filter(Boolean) : []
  return [SETUP[name] ?? `\\usepackage{${name}}`, ...keep].join('\n')
}
/** Fonts that bring their own amssymb symbols, and stop the document building when it’s loaded as well. */
const clashes = (name: string, loaded: string[]) => name === 'amssymb' && loaded.some((p) => /^(newtxmath|newpxmath|mathabx|MnSymbol|unicode-math)$/.test(p))
/** Commands that come from more than one package. */
const ALSO: Record<string, string[]> = { braket: ['bra', 'ket', 'braket'], commath: ['abs', 'norm'], derivative: ['pdv'] }
/** The commands a document makes for itself. */
export const made = (src: string) => [...mask(src).c.matchAll(/\\(?:(?:re|provide)?newcommand|(?:re|provide)command|DeclareRobustCommand|Declare\w*(?:Delimiter\w*|Operator)|(?:New|Renew|Provide|Declare)DocumentCommand|[gex]?def|let)\*?\s*\{?(\\[A-Za-z]+)/g)].map((m) => m[1])
/** The packages some LaTeX needs, by the commands and environments in it. `own` are the document’s own shortcuts, and `src` is its text. */
export const packagesFor = (tex: string, own: string[] = [], loaded: string[] = [], src = '') => [...new Set([...tex.matchAll(/\\begin\{([^{}]*)\}|\\([A-Za-z]+)/g)].flatMap((m) => (m[1] !== undefined ? ENVS.get(m[1]) : own.includes('\\' + m[2]) || loaded.some((p) => ALSO[p]?.includes(m[2])) ? undefined : PACKAGE.get(m[2])) ?? []))].filter((name) => !clashes(name, loaded)).map((name) => ({ name, line: loads(name, loaded, src + tex) }))
const PLAIN = words('document itemize enumerate description figure figure* table table* tabular tabular* center flushleft flushright quote quotation verse abstract equation displaymath math array eqnarray eqnarray* verbatim minipage titlepage thebibliography')
const THEOREM: Record<string, string> = Object.fromEntries(words('theorem lemma definition corollary proposition example remark conjecture claim axiom exercise problem question solution note').map((x) => [x, x[0].toUpperCase() + x.slice(1)]))
const CLASSES = words('article report book letter beamer memoir standalone scrartcl scrreprt scrbook IEEEtran amsart exam minimal')
const PACKAGES = [...new Set([...PACKAGE.values(), ...ENVS.values(), ...words('inputenc fontenc babel microtype parskip lmodern tgpagella mathptmx newtxtext newtxmath times helvet palatino amsfonts latexsym textcomp url fontspec unicode-math polyglossia indentfirst appendix tocloft tocbibind lastpage calc ifthen etoolbox xparse chngcntr esint physics2 braket changepage lscape footmisc verbatim')])]
const UNITS = words('metre meter second kilogram gram ampere kelvin mole candela newton joule watt pascal hertz volt ohm coulomb farad tesla weber henry litre liter minute hour day degree degreeCelsius electronvolt tonne radian becquerel percent per square cubic squared cubed pico nano micro milli centi deci kilo mega giga tera')
/** A few packages want settings to behave the way people expect. */
const SETUP: Record<string, string> = { mhchem: '\\usepackage[version=4]{mhchem}', hyperref: '\\usepackage[hidelinks]{hyperref}', ulem: '\\usepackage[normalem]{ulem}', pgfplots: '\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}' }
const COLOURS = words('red green blue cyan magenta yellow black white gray darkgray lightgray brown lime olive orange pink purple teal violet')
const DVIPS = words('Apricot Aquamarine Bittersweet Black Blue BlueGreen BlueViolet BrickRed Brown BurntOrange CadetBlue CarnationPink Cerulean CornflowerBlue Cyan Dandelion DarkOrchid Emerald ForestGreen Fuchsia Goldenrod Gray Green GreenYellow JungleGreen Lavender LimeGreen Magenta Mahogany Maroon Melon MidnightBlue Mulberry NavyBlue OliveGreen Orange OrangeRed Orchid Peach Periwinkle PineGreen Plum ProcessBlue Purple RawSienna Red RedOrange RedViolet Rhodamine RoyalBlue RoyalPurple RubineRed Salmon SeaGreen Sepia SkyBlue SpringGreen Tan TealBlue Thistle Turquoise Violet VioletRed White WildStrawberry Yellow YellowGreen YellowOrange')
const LANGUAGES = words('english british UKenglish american USenglish french german ngerman spanish italian portuguese dutch polish swedish danish norsk finnish greek russian turkish czech hungarian romanian catalan welsh irish latin')
const TO_BIBLATEX: Record<string, string> = { citep: 'parencite', citet: 'textcite', citealt: 'cite', citealp: 'cite' }, TO_NATBIB: Record<string, string> = { parencite: 'citep', textcite: 'citet', autocite: 'citep' }

// Characters pdfLaTeX has no picture for, and the command for each. Symbols that only exist in maths get $ around them in ordinary text.
const pairs = (s: string) => Object.fromEntries(words(s).map((x) => [[...x][0], [...x].slice(1).join('')])) as Record<string, string>
const CHARS = pairs(`αalpha βbeta γgamma δdelta εvarepsilon ϵepsilon ζzeta ηeta θtheta ϑvartheta ιiota κkappa λlambda μmu νnu ξxi πpi ρrho σsigma ςvarsigma τtau υupsilon φvarphi ϕphi χchi ψpsi ωomega ΓGamma ΔDelta ∆Delta ΘTheta ΛLambda ΞXi ΠPi ΣSigma ΦPhi ΨPsi ΩOmega ΩOmega
  ≤leq ≥geq ≠neq ≈approx ≡equiv ∼sim ≃simeq ≅cong ∝propto ≪ll ≫gg ∞infty √surd ∑sum ∏prod ∫int ∮oint ∂partial ∇nabla ∈in ∉notin ∋ni ⊂subset ⊆subseteq ⊃supset ⊇supseteq ∪cup ∩cap ∅emptyset ∀forall ∃exists ∧wedge ∨vee ⊕oplus ⊗otimes ⊥perp ∥parallel ∠angle ∘circ ∙bullet ⋅cdot ∗ast ⋆star ∓mp
  →rightarrow ←leftarrow ↔leftrightarrow ⇒Rightarrow ⇐Leftarrow ⇔Leftrightarrow ↦mapsto ↑uparrow ↓downarrow ⟶longrightarrow ⟨langle ⟩rangle ⌊lfloor ⌋rfloor ⌈lceil ⌉rceil ℏhbar ℓell ℵaleph …ldots ⋯cdots ⋮vdots ⋱ddots ×times ÷div ±pm ¬neg ·cdot ∖setminus △triangle ∴therefore ∵because ✓checkmark ✔checkmark ■blacksquare □square ★bigstar ≲lesssim ≳gtrsim ⩽leqslant ⩾geqslant ∄nexists`)
/** These print perfectly well in ordinary text. */
const FINE = /[×÷±¬·…→←↑↓¹²³]/
const AMS = new Set(words('therefore because checkmark blacksquare square bigstar lesssim gtrsim leqslant geqslant nexists'))
const RAISED = pairs('⁰0 ¹1 ²2 ³3 ⁴4 ⁵5 ⁶6 ⁷7 ⁸8 ⁹9 ⁺+ ⁻- ⁼= ⁽( ⁾) ⁿn ⁱi'), LOWERED = pairs('₀0 ₁1 ₂2 ₃3 ₄4 ₅5 ₆6 ₇7 ₈8 ₉9 ₊+ ₋- ₌= ₍( ₎) ₐa ₑe ₒo ₓx ₕh ₖk ₗl ₘm ₙn ₚp ₛs ₜt ᵢi ⱼj')
const BOARD = pairs('ℝR ℕN ℤZ ℚQ ℂC ℙP 𝔼E'), UNSEEN = /[\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff\ufe0e\ufe0f]/u, SPACES = /[\u2000-\u200a\u202f\u205f\u3000]/
const OTHER: Record<string, string> = { '−': '-', '‐': '-', '‑': '-', '⁄': '/', '′': "'", '″': "''", '‴': "'''", '◦': '\\circ' }

// ---------- reading the text ----------
interface Brace { at: number; by: string; to: number; lost: number }
interface Env { name: string; at: number; from: number; to: number; end: number; lost: number; wrong?: [from: number, to: number, name: string]; m?: Maths; up?: Env }
interface Maths { open: string; at: number; from: number; to: number; lost: number; short?: number; blanks: [number, number][]; inner: number[]; env?: Env; inside?: Maths }
interface Left { at: number; end: number; d: string; lost: number; mate?: Left }
interface Tok { k: string; at: number; end: number; m?: Maths; e?: Env; b?: Brace; pre: boolean }
interface Scan { src: string; c: string; toks: Tok[]; braces: Brace[]; envs: Env[]; maths: Maths[]; strays: [number, number, string][]; extra: [number, Maths | undefined][]; lefts: Left[]; rights: Left[]; pairs: Left[]; delims: [number, number, string, Maths | undefined][]; cuts: number[]; begin: number; finish: number }
type Frame = { t: 'b'; b: Brace; text: boolean } | { t: 'm'; m: Maths } | { t: 'e'; e: Env } | { t: 'l'; l: Left }

const DISPLAY = /^(equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat)\*?$/, INNER = /^(array|[pbvBV]?matrix|smallmatrix|d?cases|aligned|alignedat|gathered|split|subarray)\*?$/, GRID = /^(tabular\*?|tabularx|tabulary|longtable|array)$/
const LISTS = /^(itemize|enumerate|description)$/, VERBATIM = 'verbatim|Verbatim|lstlisting|minted|comment|filecontents'
const PROSE = /^(text|mbox|hbox|fbox|textbf|textit|textrm|textsf|texttt|textup|textnormal|emph|intertext|shortintertext|footnote|parbox|makebox|caption|tag)$/
const NAMES = /^(url|path|nolinkurl|label|ref|eqref|pageref|autoref|nameref|[cC]ref|cite\w*|\w+cite|input|include|includegraphics|usepackage|RequirePackage|documentclass|bibliography|bibliographystyle|addbibresource|graphicspath|lstinputlisting|includepdf|href|pagestyle|thispagestyle|bibitem|begin|end)$/
const HEADS = /^(part|chapter|section|subsection|subsubsection|paragraph|subparagraph|title|author|date|caption)$/
/** An equation that starts on its own, which can’t be part of another. */
const STARTS = /\\begin\{(equation|align|gather|multline|eqnarray|displaymath|flalign|alignat)\*?\}|(?<!\\)\\\[/
/** What never comes inside an equation, so one that isn’t ended stops before it. */
const OUTSIDE = /\\(?:begin|end)\{(?!(?:array|[pbvBV]?matrix|smallmatrix|d?cases|aligned|alignedat|gathered|split|subarray|tikzpicture)\*?\})[^}]*\}|\\(?:item|caption|centering|maketitle|tableofcontents|paragraph|(?:sub)*section|chapter|footnote|includegraphics)(?![A-Za-z])/
/** Commands whose braces never hold more than a paragraph, so a blank line inside them means one wasn't closed. */
const SHORT = new RegExp(`${NAMES.source}|${HEADS.source}|^(text\\w*|emph|underline|mbox|enquote|frac|[dt]frac|sqrt|math\\w+|vec|hat|bar|tilde|overline|[_^]|hspace|vspace|textcolor|SI|si|num|qty|unit|ce|large|ang)$`)
const DEFINES = /^(re|provide)?newcommand$|^(providecommand|DeclareRobustCommand|(re)?newenvironment|[gex]?def|(New|Renew|Provide|Declare)DocumentCommand|newcolumntype|titleformat|tikzset|pgfplotsset|pgfkeys|lstdefinestyle|lstset|newtcolorbox|renewcommand)$/
const FUNCTIONS = /^(sin|cos|tan|sec|csc|cot|log|ln|exp|lim|max|min|dx|dy|dt|dv|dr|d[A-Z]|mol)$/

/** The text with comments and word-for-word passages blanked out, every position kept. `cuts` are % signs straight after a number. */
function mask(src: string): { c: string; cuts: number[] } {
  const cuts: number[] = []
  const c = src.replace(new RegExp(`\\\\(?:url|path|nolinkurl|href)\\s*\\{[^{}\\n]*\\}|\\\\verb\\*?([^a-zA-Z\\s*])[^\\n]*?\\1|(\\\\begin\\{(${VERBATIM})\\*?\\})([\\s\\S]*?)(?=\\\\end\\{\\3\\*?\\})|\\\\[\\s\\S]|%[^\\n]*`, 'g'), (all, verb, open, _n, body, at) => {
    if (open) return open + body.replace(/[^\n]/g, ' ')
    if (verb) return 'x'.repeat(all.length)
    if (all[0] === '%') { if (/\d ?$/.test(src.slice(Math.max(0, at - 2), at))) cuts.push(at); return ' '.repeat(all.length) }
    return all.length > 2 ? all.replace(/(?<=\{.*)[%#&_^$~\\](?=.*\})/g, 'x') : all
  })
  return { c, cuts }
}
const closed = (c: string, at: number) => { const g = group(c, at); return g && !/\n\s*(\n|\\)|\\(begin|end)\b/.test(g[0]) ? g : undefined }
/** Reads the document the way TeX would, noting everything that's opened but not closed, or closed but not opened. */
function read(src: string): Scan {
  const { c, cuts } = mask(src), N = c.length
  const s: Scan = { src, c, cuts, toks: [], braces: [], envs: [], maths: [], strays: [], extra: [], lefts: [], rights: [], pairs: [], delims: [], begin: -1, finish: -1 }, F: Frame[] = []
  let i = 0, prevEnd = -1, prevBy = '', opt: { by: string; n: number } | undefined
  const maths = (): Maths | undefined => { for (let k = F.length - 1; k >= 0; k--) { const f = F[k]; if (f.t === 'm') return f.m; if (f.t === 'b' && f.text) return; if (f.t === 'e') { if (f.e.m) return f.e.m; if (!INNER.test(f.e.name)) return } } }
  const env = () => { const f = F.findLast((x) => x.t === 'e'); return f?.t === 'e' ? f.e : undefined }
  const tok = (k: string, at: number, end: number) => { const b = F.at(-1); s.toks.push({ k, at, end, m: maths(), e: env(), b: b?.t === 'b' ? b.b : undefined, pre: s.begin < 0 }) }
  const lose = (k: number, at: number) => { while (F.length > k) { const f = F.pop()!; if (f.t === 'b') f.b.lost = at; else if (f.t === 'm') f.m.lost = at; else if (f.t === 'l') f.l.lost = at; else { f.e.lost = at; if (f.e.m) f.e.m.lost = at } } }
  const open = (o: string, at: number, from: number, e?: Env) => { const m: Maths = { open: o, at, from, to: -1, lost: -1, blanks: [], inner: [], env: e, inside: maths() }; s.maths.push(m); return m }
  const where = (m: Maths) => F.findIndex((f) => (f.t === 'm' && f.m === m) || (f.t === 'e' && !!m.env && f.e === m.env))
  const left = (at: number) => { const f = F.at(-1); if (f?.t === 'l') { f.l.lost = at; F.pop() } }
  /** Inline maths can't run into a displayed equation. */
  const plain = (at: number) => { const m = maths(); if (m && /^(\$|\\\()$/.test(m.open)) lose(where(m), at) }
  /** Nothing short lasts past the end of a table cell. */
  const cell = (at: number) => { left(at); for (let f = F.at(-1); f && f.t !== 'e'; f = F.at(-1)) { const e = env()?.name ?? ''; if (f.t === 'b' ? !(GRID.test(e) || DISPLAY.test(e) || INNER.test(e)) || !SHORT.test(f.b.by) || /^[^\n{}]*\}/.test(c.slice(at)) : !GRID.test(e) || e === 'array') return; lose(F.length - 1, at) } }
  const comes = (m: Maths, from: number) => {
    const shut = m.open === '$$' ? '$$' : m.open === '\\[' ? '\\]' : `\\end{${m.open}}`, k = c.indexOf(shut, from), t = c.slice(from, k)
    return k >= 0 && !t.includes(m.env ? `\\begin{${m.open}}` : m.open === '$$' ? '\\begin{' : '\\[') && !/\\(chapter|(sub)*section)\b|\\(begin|end)\{document\}/.test(t) && !(m.open === '$$' && prose(t))
  }
  /** A blank line or a heading ends inline maths, and anything that can't run past one. */
  const stop = (at: number, to: number) => {
    for (let f = F.at(-1); f; f = F.at(-1)) {
      if (f.t === 'b') { if (!SHORT.test(f.b.by)) return; lose(F.length - 1, at); continue }
      const m = f.t === 'm' ? f.m : f.t === 'e' ? f.e.m : undefined
      if (f.t !== 'l') { if (!m) return; if (!/^(\$|\\\()$/.test(m.open) && comes(m, to)) { if (c[at] === '\n') m.blanks.push([at, to]); return } }
      lose(F.length - 1, at)
    }
  }
  while (i < N) {
    const ch = c[i]
    if (ch === '\\') {
      const m = /^\\([a-zA-Z@]+)\*?/.exec(c.slice(i, i + 80))
      if (!m) {
        const n = c[i + 1]
        if (n === '\\') { const o = /^\\\\\*?(?:[ \t]*\[[^\]\n]*\])?/.exec(c.slice(i, i + 60))![0].length; cell(i); tok('br', i, i + o); i += o; continue }
        if (n === '[' && c.slice(i, i + 3000).split(/\n\s*\n/)[0].includes('\\]')) plain(i)
        if (n === '(' || n === '[') { const now = maths(); if (now) s.delims.push([i, i + 2, `\\${n}`, now]); else F.push({ t: 'm', m: open(`\\${n}`, i, i + 2) }) }
        if (n === ')' || n === ']') { const now = maths(); if (now?.open === (n === ')' ? '\\(' : '\\[')) { lose(where(now) + 1, i); now.to = i; F.pop() } else s.delims.push([i, i + 2, `\\${n}`, now]) }
        i += 2; continue
      }
      const name = m[1], end = i + m[0].length
      if (name === 'begin' || name === 'end') {
        const a = /^\s*\{([^{}\n\\]*)\}/.exec(c.slice(end, end + 80))
        if (!a) { const b = c.indexOf('{', end), e = /\n|$/.exec(c.slice(end))!.index + end; if (b >= 0 && b < e) s.braces.push({ at: b, by: name, to: -1, lost: e }); i = e; continue }
        const to = end + a[0].length, x = a[1]
        if (name === 'begin') {
          if (x === 'document') { lose(0, i); s.begin = i }
          if (DISPLAY.test(x) && x !== 'math') plain(i)
          const e: Env = { name: x, at: i, from: to, to: -1, end: -1, lost: -1, up: env() }
          if (DISPLAY.test(x)) e.m = open(x, i, to, e)
          tok('begin', i, to); s.envs.push(e); F.push({ t: 'e', e }); prevBy = 'begin'; prevEnd = to
        } else {
          const k = F.findLastIndex((f) => f.t === 'e'), f = F[k], up = F.findLastIndex((g) => g.t === 'e' && g.e.name === x)
          if (f?.t !== 'e') s.strays.push([i, to, x])
          else if (up >= 0) { lose(up + 1, i); const g = F.pop() as Frame & { t: 'e' }; g.e.to = i; g.e.end = to; if (g.e.m) g.e.m.to = i }
          else if (f.e.name === 'document' || laterEnd(c, f.e.name, to)) s.strays.push([i, to, x])
          else { lose(k + 1, i); F.pop(); f.e.wrong = [i, to, x]; f.e.to = i; f.e.end = to; if (f.e.m) f.e.m.to = i }
          tok('end', i, to)
          if (x === 'document') { s.finish = i; break }
        }
        i = to; continue
      }
      if (name === 'left' || name === 'right') {
        const d = /^\s*(\\[a-zA-Z]+|\\.|[^\s\\])/.exec(c.slice(end, end + 30)), l: Left = { at: i, end: end + (d?.[0].length ?? 0), d: d?.[1] ?? '', lost: -1 }
        if (name === 'left') { s.lefts.push(l); F.push({ t: 'l', l }) } else { const f = F.at(-1); if (f?.t === 'l') { f.l.mate = l; l.mate = f.l; F.pop(); s.pairs.push(l) } else s.rights.push(l) }
        tok(name, i, l.end); i = l.end; continue
      }
      if (/^(part|chapter|(sub)*section|item)$/.test(name)) stop(i, end)
      tok(name, i, end)
      if (DEFINES.test(name)) { // What a shortcut stands for is only judged when it's used.
        let j = end, n = 0, ok = true
        for (; ok && n < 9; n++) { const q = /^[ \t]*(?:\n[ \t]*(?!\n))?/.exec(c.slice(j, j + 200))![0].length + j; if (c[q] === '{') { const g = group(c, q); if (g) j = g[1]; else ok = false } else if (c[q] === '[') { const e = c.indexOf(']', q); if (e < 0) ok = false; else j = e + 1 } else { const w = /^(\\[a-zA-Z@]+|#\d)/.exec(c.slice(q, q + 60)); if (!w || (n && w[0][0] === '\\')) break; j = q + w[0].length } }
        if (ok && !/\\begin\s*\{document\}/.test(c.slice(end, j))) { i = j; prevEnd = -1; continue }
      }
      prevEnd = end; prevBy = name
      if (NAMES.test(name)) { // File names, labels and addresses can hold any character.
        let j = end; const o = /^\s*(\[[^\]]*\]\s*)*/.exec(c.slice(j, j + 400))![0]
        if (/\\/.test(o)) { i = end; continue }
        if (c[j + o.length] === '{') { j += o.length; const g = closed(c, j); if (g) { i = prevEnd = g[1]; continue } const e = /\n|$/.exec(c.slice(j))!.index + j; s.braces.push({ at: j, by: name, to: -1, lost: e }); i = j + 1; while (i < e && /[^\\{}]/.test(c[i])) i++; continue }
      }
      i = end; continue
    }
    if (ch === '{') { let q = i; while (q > 0 && /[ \t\n]/.test(c[q - 1])) q--; const by = q === prevEnd ? prevBy : '', b: Brace = { at: i, by, to: -1, lost: -1 }; s.braces.push(b); F.push({ t: 'b', b, text: PROSE.test(by) || (!maths() && !/^[_^]$/.test(by)) }) }
    else if (ch === '}') {
      left(i)
      const f = F.at(-1), k = F.findLastIndex((x) => x.t === 'b')
      if (f?.t === 'b') { F.pop(); f.b.to = i; prevEnd = i + 1; prevBy = f.b.by }
      else if (k < 0) s.extra.push([i, maths()])
      else {
        const rest = /^[^\n]*/.exec(c.slice(i + 1))![0], e = F.slice(k).findLast((x) => x.t === 'e'), q = rest.search(/(?<!\\)\$/)
        // Either this brace is one too many, or whatever was opened since its partner never got closed.
        if (e?.t === 'e' ? laterEnd(c, e.e.name, i) : q >= 0 && !prose(rest.slice(0, q)) && (rest.match(/(?<!\\)\$/g)!.length % 2 === 1)) s.extra.push([i, maths()])
        else { lose(k + 1, i); const g = F.pop() as Frame & { t: 'b' }; g.b.to = i; prevEnd = i + 1; prevBy = g.b.by }
      }
    } else if (ch === '$') {
      const m = maths(), two = c[i + 1] === '$'
      if (!m) { const o = two ? '$$' : '$'; F.push({ t: 'm', m: open(o, i, i + o.length) }); i += o.length; continue }
      if (m.open === '$' || m.open === '$$') { lose(where(m) + 1, i); m.to = i; F.pop(); if (m.open === '$$') { if (two) i++; else m.short = i } }
      else if (prose(c.slice(m.from, i)) && !comes(m, i)) { lose(where(m), i); const o = two ? '$$' : '$'; F.push({ t: 'm', m: open(o, i, i + o.length) }); i += o.length; continue }
      else m.inner.push(i)
    } else if (ch === '[' && i === prevEnd) opt = { by: prevBy, n: F.length }
    else if (ch === ']' && opt && opt.n === F.length) { prevEnd = i + 1; prevBy = opt.by; opt = undefined }
    else if (/[&_^#]/.test(ch)) { if (ch === '&') cell(i); tok(ch, i, i + 1); if (ch === '_' || ch === '^') { prevEnd = i + 1; prevBy = ch } }
    else if (ch === '\n') { const p = /^\n(?:[ \t]*\n)+/.exec(c.slice(i, i + 400)); if (p) { const to = i + p[0].length; stop(i, to); tok('par', i, to); i = to; continue } }
    i++
  }
  lose(0, i)
  // A chapter brought in with \input has no \begin{document}, and all of it gets printed.
  if (s.begin < 0 && !/\\(documentclass|usepackage)\b/.test(c)) for (const t of s.toks) t.pre = false
  return s
}
/** How many things don't match up. A fix should never leave more than it found. */
const faults = (s: Scan) => [...s.braces, ...s.envs, ...s.maths, ...s.lefts].filter((x) => x.lost >= 0).length + s.envs.filter((e) => e.wrong).length + s.maths.reduce((n, m) => n + m.inner.length + m.blanks.length + +(m.short !== undefined), 0) + s.strays.length + s.extra.length + s.rights.length + s.delims.length + s.toks.filter((t) => !t.m && !t.pre && /^[_^]$/.test(t.k)).length
const later = (c: string, name: string, from: number, what: string) => { const k = c.indexOf(`\\${what}{${name}}`, from); return k < 0 ? Infinity : k }
/** Is there still an \end for this name, before another \begin of the same? */
const laterEnd = (c: string, name: string, from: number) => later(c, name, from, 'end') < later(c, name, from, 'begin')
/** Words, rather than maths: anything of three letters or more that isn't a function or a command, or a very common short word. */
const prose = (t: string) => t.replace(/\\(text\w*|mathrm|mbox|operatorname|label|ref|eqref|begin|end)\s*\{[^{}]*\}|\\[a-zA-Z]+/g, ' ').match(/[A-Za-z]+/g)?.some((w) => (w.length > 2 && !FUNCTIONS.test(w)) || /^(is|of|be|to|in|at|by|or|an|as|if|we|it|on|no|so)$/.test(w)) ?? false

/** How far a piece of maths starting at `i` runs on before it turns into ordinary writing. */
function runEnd(c: string, i: number, stop: number): number {
  let end = i, joined = true, depth = 0
  const done = () => { joined = false; if (!depth) end = i }
  while (i < stop) {
    const gap = /^[ \t]*/.exec(c.slice(i, stop))![0].length
    if (i + gap >= stop) break
    const r = c.slice(i + gap, stop), space = gap > 0 && !joined
    let m = /^\\([a-zA-Z]+|[,;:! {}|])/.exec(r)
    if (m) {
      if (/^[a-zA-Z]/.test(m[1]) && !isMaths(m[1])) break
      if (space && !/^(times|cdot|pm|mp|div|leq?|geq?|neq?|approx|equiv|sim|propto|to|in|\w*arrow|ll|gg|cdots|[,;:! {}|])$/.test(m[1]) && !SYMBOLS.includes(m[1]) && /^\w/.test(r.slice(m[0].length))) break
      if (m[1] === 'left' || m[1] === 'right') { const o = /^\s*(\\[a-zA-Z]+|\\.|\S)/.exec(c.slice(i + gap + m[0].length, stop)); if (!o) break; i += gap + m[0].length + o[0].length; depth += m[1] === 'left' ? 1 : -1; if (!depth) { end = i; joined = false } else joined = true; continue }
      i += gap + m[0].length
      for (let g; (g = /^[ \t]*(\{|\[)/.exec(c.slice(i, stop))) && !(g[1] === '[' && m[1] !== 'sqrt'); ) { const at = i + g[0].length - 1, e = g[1] === '{' ? group(c, at)?.[1] : c.indexOf(']', at) + 1; if (!e || e > stop) return end; i = e }
      if (!depth) end = i
      joined = true; continue
    }
    if ((m = /^([_^])[ \t]*(?:(\{)|\\[a-zA-Z]+|-?\d+|[A-Za-z]+|[*+'-])/.exec(r))) { const at = i + gap; if (m[2]) { const g = group(c, at + m[0].length - 1); if (!g || g[1] > stop) break; i = g[1] } else i = at + m[0].length; done(); continue }
    if ((m = /^\{/.exec(r))) { const g = group(c, i + gap); if (!g || g[1] > stop || space) break; i = g[1]; done(); continue }
    if ((m = /^\d+([.,]\d+)*/.exec(r))) { if (space) break; i += gap + m[0].length; done(); continue }
    if ((m = /^[A-Za-z]+/.exec(r))) {
      if ((m[0].length > 1 && !FUNCTIONS.test(m[0])) || (space && !(m[0].length === 1 && /^[_^]/.test(r.slice(1)))) || (/^[aAI]$/.test(m[0]) && gap && /^\s+[a-zA-Z]{2}/.test(r.slice(1)))) break
      i += gap + m[0].length; if (m[0].length > 1) { joined = true; if (!depth) end = i } else done(); continue
    }
    if ((m = /^['!]/.exec(r)) && !gap) { i++; done(); continue }
    if ((m = /^(?:[-+*/=<>|~]|,(?= ?[\dA-Za-z\\])|:(?= ?(?:\\[a-zA-Z]|[A-Z]\b)))/.exec(r))) { i += gap + 1; joined = true; continue }
    if (/^[([]/.test(r)) { if (space) break; depth++; i += gap + 1; joined = true; continue }
    if (/^[)\]]/.test(r) && depth) { depth--; i += gap + 1; done(); continue }
    break
  }
  return end
}
/** The document's own shortcuts that stand for maths. */
const SUMS = new Set(MATHS)
let mine = new Set<string>()
const isMaths = (name: string) => SUMS.has(name) || mine.has(name) || /^(amsmath|amssymb|bm|cancel|mathrsfs|dsfont|bbm|mathtools)$/.test(PACKAGE.get(name) ?? '') && !/^(text|eqref|intertext|DeclareMathOperator|numberwithin|allowdisplaybreaks|checkmark|DeclarePairedDelimiter|tag)$/.test(name)
/** How much of some maths belongs inside a brace that was never closed: x^{2 stops before a space, \\frac{1}{2 before an equals sign. */
function within(t: string, by: string, limits = true): number {
  const script = /^[_^]$/.test(by)
  let end = 0, cmd = false
  for (let i = 0, joined = true; i < t.length; ) {
    const gap = /^\s*/.exec(t.slice(i))![0].length, x = t.slice(i + gap), op = /^(?:[-+*/]|\\(?:cdot|times|pm|to|in|leq?|geq?|neq?)(?![a-zA-Z]))/.exec(x) ?? (by === '_' ? (limits ? /^[=,<>]/ : /^,(?! )/).exec(x) : null)
    if (op && i) { i += gap + op[0].length; joined = true; continue }
    const cmdArgs = /^\\[a-zA-Z]+/.exec(x); let args = cmdArgs?.[0].length ?? 0
    for (let g; cmdArgs && x[args] === '{' && (g = group(x, args)); ) args = g[1]
    const m = args ? [x.slice(0, args)] : /^(?:-?\d+(?:\.\d+)?|[A-Za-z]'*|\([^()]*\)|[_^](?:\{[^{}]*\}|\\[a-zA-Z]+|[^\s\\{}]))/.exec(x)
    if (!m || (script && gap && !joined && !(cmd && /^[A-Za-z]/.test(x))) || (by === '_' && i && x[0] === '^')) break
    i += gap + m[0].length; end = i; joined = false; cmd = /\\[a-zA-Z]+$/.test(m[0])
  }
  return end
}
/** The first \\right with no \\left before it. */
const unpaired = (t: string) => { let n = 0; for (const m of t.matchAll(/\\(left|right)(?![a-zA-Z])/g)) { n += m[1] === 'left' ? 1 : -1; if (n < 0) return m.index } return -1 }
/** The stretch of maths around a position, on its own line. */
function runAt(c: string, pos: number): [number, number] | undefined {
  const from = startOf(c, pos), stop = /\n|$/.exec(c.slice(pos))!.index + pos
  for (let i = from; i <= pos; ) {
    const r = c.slice(i, stop), w = /^[A-Za-z]{2,}/.exec(r)
    if (/^[\s.,;:!?'`~{}\])*=<>/|&]/.test(r) || /^[-+]\s/.test(r)) { i++; continue }
    if (w && !/^[_^]/.test(r.slice(w[0].length)) && !FUNCTIONS.test(w[0])) { i += w[0].length; continue }
    if (/^[aAI]\s+[a-zA-Z]{2}/.test(r)) { i++; continue }
    const cmd = /^\\([a-zA-Z]+|[\s\S])/.exec(r)
    if (cmd && !isMaths(cmd[1])) { i += cmd[0].length; continue }
    const e = w && /^[_^]/.test(r.slice(w[0].length)) ? runEnd(c, i + w[0].length, stop) : runEnd(c, i, stop)
    if (pos >= i && pos < e) return [i, e]
    i = Math.max(e, i + 1)
  }
}
/** Inside new maths, x_12 and x^-1 need braces to come out the way they look, and words need to be upright. */
const tidy = (t: string) => t.replace(/([_^])(-\d+|\d{2,})/g, '$1{$2}').replace(/([_^])([A-Za-z]{2,})/g, '$1{\\mathrm{$2}}')

// ---------- finding the nearest name ----------
/** Letters added, left out, changed or swapped with a neighbour to get from one word to the other. */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + +(a[i - 1] !== b[j - 1]))
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
  }
  return d[a.length][b.length]
}
/** The closest names, best first. More than one only when they're about as likely as each other. */
export function nearest(word: string, list: Iterable<string>, extra: (x: string) => number = () => 0): string[] {
  const w = word.toLowerCase(), most = w.length < 3 ? 0 : w.length < 6 ? 1 : 2
  const all = [...new Set(list)].filter((x) => x !== word && Math.abs(x.length - word.length) <= most).map((x) => {
    const l = x.toLowerCase(), n = distance(w, l)
    let k = 0
    for (const ch of l) if (ch === w[k]) k++
    const dropped = x.length > word.length && k === w.length && l[0] === w[0]
    return { x, n, s: n + (n ? 0 : 0.2) - (dropped ? 0.3 : 0) + (l[0] === w[0] ? 0 : 0.7) + ([...l].sort().join('') === [...w].sort().join('') ? -0.3 : 0) + (x !== l && word === w ? 0.3 : 0) + extra(x) }
  }).filter((o) => o.n <= most && (o.n < 2 || o.x[0].toLowerCase() === w[0])).sort((p, q) => p.s - q.s)
  return all.filter((o) => o.s - all[0].s < 0.25).slice(0, 2).map((o) => o.x)
}

// ---------- making changes ----------
const starts = new Map<string, number[]>()
/** Where each line of a text begins. The last few are kept, because the same text is asked about over and over. */
function begins(src: string): number[] {
  let all = starts.get(src)
  if (!all) { all = [0]; for (let i = -1; (i = src.indexOf('\n', i + 1)) >= 0; ) all.push(i + 1); if (starts.size > 5) starts.clear(); starts.set(src, all) }
  return all
}
function spot(src: string, off: number): [line: number, col: number] {
  const all = begins(src)
  let a = 0, b = all.length
  while (b - a > 1) { const m = (a + b) >> 1; if (all[m] <= off) a = m; else b = m }
  return [a + 1, off - all[a] + 1]
}
const offset = (lines: string[], line: number, col: number) => { let o = col - 1; for (let i = 0; i < line - 1; i++) o += (lines[i]?.length ?? 0) + 1; return o }
/** The text with some changes made. They must all be for the same file. */
export function applyEdits(src: string, edits: Edit[]): string {
  const lines = begins(src), off = (line: number, col: number) => (line > lines.length ? src.length : Math.min(src.length, lines[Math.max(0, line - 1)] + col - 1)), crlf = src.includes('\r\n'), out: string[] = []
  const all = edits.map((e, i) => ({ a: off(e.line, e.col), b: off(e.endLine, e.endCol), t: e.text, i })).sort((p, q) => p.a - q.a || p.b - q.b || p.i - q.i)
  let at = 0
  for (const e of all) { out.push(src.slice(at, Math.max(at, e.a)), crlf ? e.t.replace(/\r?\n/g, '\r\n') : e.t); at = Math.max(at, e.b) }
  return out.join('') + src.slice(at)
}
/** Where a line for a package goes, or nothing if it's there already or the document has no start. hyperref and cleveref want to come last, so others slot in before them. */
export function packageSpot(src: string, name: string): number | undefined {
  const begin = src.search(/^[^%\n]*\\begin\{document\}/m)
  if (begin < 0 || new RegExp(`^[^%\\n]*\\\\usepackage(\\[[^\\]]*\\])?\\{[^}]*\\b${name}\\b`, 'm').test(src.slice(0, begin))) return
  const pre = src.slice(0, begin), pk = [...pre.matchAll(/^[^%\n]*\\usepackage[^\n]*\n/gm)], late = pk.find((m) => /\{[^}]*(hyperref|cleveref)/.test(m[0])), last = pk.at(-1), cls = /\\documentclass[^\n]*\n/.exec(pre)
  return late && name !== 'cleveref' ? late.index : last ? last.index + last[0].length : cls ? cls.index + cls[0].length : begin
}
function edits(file: string, src: string, reps: Rep[]): Edit[] { return reps.map(([a, b, text]) => { const [line, col] = spot(src, a), [endLine, endCol] = spot(src, b); return { file, line, col, endLine, endCol, text } }) }
/** Each changed line as it was and as it will be. */
function preview(src: string, reps: Rep[]): { was: string; now: string }[] {
  const out: { was: string; now: string }[] = [], all = [...reps].sort((p, q) => p[0] - q[0])
  for (let i = 0; i < all.length && out.length < 3; ) {
    const a = startOf(src, all[i][0])
    let b = a, j = i
    for (; j < all.length && (j === i || all[j][0] <= b); j++) { const cut = all[j][1] > all[j][0] && src[all[j][1] - 1] === '\n', e = cut && !all[j][2].endsWith('\n') ? all[j][1] - 1 : all[j][1]; b = Math.max(b, e + /\n|$/.exec(src.slice(e))!.index) }
    let now = src.slice(a, b); for (const [x, y, t] of all.slice(i, j).reverse()) now = now.slice(0, x - a) + t + now.slice(Math.min(y, b) - a)
    out.push({ was: src.slice(a, b).trim(), now: now.trim() }); i = j
  }
  return out
}

let seen: Scan[] = []
const scan = (src: string) => { let s = seen.find((x) => x.src === src); if (!s) { s = read(src); seen = [s, ...seen.slice(0, 5)] } return s }
const q = (t: string) => `“${t.replace(/\s+/g, ' ').trim().slice(0, 40)}”`
const LOOK = 'Look at this line and the one above it for a typing mistake. If you can’t see one, undo your last few changes until it works again.'

// ---------- explaining ----------
/** What a problem means and what would put it right. `source` is the file it's in, as it is now. */
export function explain(d: Diagnostic, source: string, ctx: Ctx): Help {
  const h = look(d, source, ctx), live = (f: string) => /^% Photon data: \{/m.test(((f === d.file ? source : ctx.texts?.[f]) ?? '').slice(0, 2000))
  // Photon writes a live data file again whenever its readings change, so a change made in it by hand wouldn’t last.
  if (!live(h.file) && !h.fixes.some((f) => f.edits?.some((e) => live(e.file)))) return h
  return { ...h, why: h.fixes.some((f) => f.package) ? h.why : 'Photon wrote this file from your readings, and something in it has been changed since. Open the file, press “Edit this data”, then “Update everything”, and Photon will write it again.', fixes: h.fixes.filter((f) => !f.edits?.some((e) => live(e.file))) }
}
function look(d: Diagnostic, source: string, ctx: Ctx, once = false): Help {
  // Changes are given by line and column, so they fit the original too.
  if (source.includes('\r\n') || Object.values(ctx.texts ?? {}).some((t) => t.includes('\r\n'))) return look(d, source.replace(/\r\n/g, '\n'), { ...ctx, texts: Object.fromEntries(Object.entries(ctx.texts ?? {}).map(([k, t]) => [k, t.replace(/\r\n/g, '\n')])) }, once)
  const raw = (d.raw ?? d.message).replace(/^(LaTeX Error: |! )/, ''), s = scan(source), { c } = s, main = d.file === ctx.root ? source : ctx.texts?.[ctx.root]
  const all_ = [main ?? source, ...Object.entries(ctx.texts ?? {}).filter(([f]) => f !== ctx.root && /\.(tex|sty)$/.test(f)).map(([, t]) => t)].join('\n')
  mine = new Set([...[...all_.matchAll(/\\DeclareMathOperator\*?\s*\{?\\([A-Za-z]+)/g)].map((m) => m[1]), ...[...all_.matchAll(/\\(?:newcommand|providecommand)\*?\s*\{?\\([A-Za-z]+)\}?\s*(?:\[\d\])?\{(.*)/g)].filter((m) => { const t = m[2].replace(/\$[^$]*\$|\\(?:ensuremath|ce|SI|qty|num)(?![A-Za-z]).*/g, ''), k = /^\{?\\([a-zA-Z]+)/.exec(t)?.[1]; return /[_^]/.test(t) || (!!k && SUMS.has(k) && !/^(ldots|dots|underline)$/.test(k)) }).map((m) => m[1])])
  const lines = source.split('\n'), loaded = (p: string) => ctx.packages.includes(p)
  const here = locate(d, lines), lineAt = Math.min(Math.max(here?.line ?? d.line, 1), lines.length), from = offset(lines, lineAt, 1), to = from + lines[lineAt - 1].length, pos = here?.pos ?? to
  const sound = (f: Fix) => { const mine = f.edits?.filter((e) => e.file === d.file) ?? []; return !mine.length || faults(read(applyEdits(source, mine))) <= faults(s) }
  const help = (title: string, why: string, fixes: (Fix | undefined)[] = [], at?: number | { file: string; line: number }): Help => ({ title, why, fixes: d.follows ? [] : fixes.filter((f): f is Fix => !!f && sound(f)), file: typeof at === 'object' ? at.file : d.file, line: typeof at === 'object' ? at.line : at !== undefined ? spot(source, at)[0] : lineAt })
  const fix = (label: string, reps: Rep[], more: Partial<Fix> = {}, file = d.file, src = source): Fix | undefined => (reps.length ? { label, edits: edits(file, src, reps), show: preview(src, reps), ...more } : undefined)
  const add = (p: string, line = loads(p, ctx.packages, all_), label = `Add the ${p} package`): Fix | undefined => (loaded(p) || clashes(p, ctx.packages) || main === undefined || packageSpot(main, p) === undefined ? undefined : { label, package: p, line })
  /** A line of its own just above \begin{document}. */
  const top = (label: string, line: string, more: Partial<Fix> = {}) => { const a = main === undefined ? -1 : scan(main).begin; return a < 0 ? undefined : fix(label, [[a, a, line + '\n']], { ...more, show: [{ was: '', now: line }] }, ctx.root, main) }
  const near = (a: number, b: number, slack = 3) => !here?.sure || (spot(source, a)[0] - slack <= lineAt && spot(source, b)[0] + slack >= lineAt)
  const every = (name: string, now: string): Rep[] => [...c.matchAll(new RegExp(`\\\\${esc(name)}(?![A-Za-z])`, 'g'))].map((m): Rep => [m.index, m.index + m[0].length, /^[A-Za-z]/.test(c[m.index + m[0].length] ?? '') ? now + ' ' : now])
  const places = (n: number) => (n > 2 ? ` in all ${n} places` : n > 1 ? ' in both places' : '')
  const lineEnd = (at: number) => c.slice(0, at + /\n|$/.exec(c.slice(at))!.index).trimEnd().length

  // ----- something left open -----
  /** Where a missing closing brace could go. */
  const shut = (b: Brace): Fix[] => {
    const inner = [...c.slice(b.at, b.lost).matchAll(/\\([dt]?frac|binom|textcolor|SI|qty|href)(?=\{)/g)].map((x) => { const at = b.at + x.index + x[0].length, g = group(c, at), k = g && g[1] <= b.lost && c[g[1]] !== '{' ? /^[\s\S]*[^\s\\{}](?=\{(?:[^{}]|\{[^{}]*\})*\}$)/.exec(g[0]) : undefined; return k ? at + 1 + k[0].length : 0 }).find((x) => x > 0)
    if (inner) return [fix(`Add } after ${q(lastWord(source, inner))}`, [[inner, inner, '}']])!]
    const a = b.at + 1, cut = s.cuts.find((p) => p > b.at && p <= Math.max(b.lost, lineEnd(b.at)) && /\}/.test(source.slice(p, lineEndRaw(source, p))))
    if (cut !== undefined) return [fix('Write \\% so the % is printed', [[cut, cut + 1, '\\%']])!]
    if (c[b.at + 1] === '{') return [fix('Take out the extra {', [[b.at, b.at + 1, '']])!]
    const put = (at: number, label: string) => fix(label, [[at, at, '}']])!, home = s.envs.filter((e) => e.at < b.at && Math.max(e.end, e.lost) > b.at).at(-1), cell = home && GRID.test(home.name) ? s.toks.find((t) => t.at > b.at && /^(&|br)$/.test(t.k))?.at : undefined, right = unpaired(c.slice(a, b.lost))
    const stop = Math.max(a, c.slice(0, Math.min(b.lost, cell ?? Infinity, right < 0 ? Infinity : a + right)).trimEnd().length), text = c.slice(a, stop), after = (at: number) => `Add } after ${q(lastWord(source, at))}`
    if (NAMES.test(b.by)) { const n = /^[^\s{}[\]\\,]*(,[ \t]*[^\s{}[\]\\,]+(?=[ \t]*(,|$)))*/m.exec(text)![0].replace(/[.;:!?)]+$/, '').length; return [put(a + n, after(a + n))] }
    const cmd = /\\([a-zA-Z]+)\*?\s*$/.exec(c.slice(Math.max(0, b.at - 40), b.at))?.[1] ?? '', two = (ARGS.get(cmd) ?? 1) > 1 ? /^(?:[^{}\\_^]|[_^](?:\{[^{}]*\})?|\\[a-zA-Z]+(?![a-zA-Z])(?:\{[^{}]*\})?|\\[^a-zA-Z])+(?=\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})/.exec(text.split('\n')[0]) : undefined
    if (two) return [put(a + two[0].length, cmd.endsWith('frac') ? 'Add } after the top of the fraction' : after(a + two[0].length))]
    const m = s.maths.find((x) => x.from <= b.at && (x.to >= b.at || x.lost >= b.at))
    if (/^(SI|si|qty|unit|num|ang|SIrange)$/.test(b.by)) { const n = /^\s*(?:[\d.,+e-]+|(?:\\(?!SI|qty|num)[a-zA-Z]+(?:\{[^{}]*\}|\^-?\d)?)+|[a-zA-Z./^\d-]+)/.exec(text)?.[0].replace(/[.,]$/, '').length; if (n) return [put(a + n, after(a + n))] }
    if (m && !PROSE.test(b.by)) {
      const last = a + text.replace(/(?:[\s.,;:]|\\\\)+$/, '').length, all = put(last, 'Add } at the end of the maths'), one = /^(\\[a-zA-Z]+|-?\d+|[A-Za-z])/.exec(text)?.[0].length ?? 0, n = a + within(text, b.by, /\\(?:sum|prod|coprod|lim\w*|max|min|sup|inf|o?i*nt|big\w+|substack)\s*(?:\^(?:\{[^{}]*\}|\\?\w+))?_\{$/.test(c.slice(Math.max(0, b.at - 60), b.at + 1)))
      if (n > a && n < last) return [put(n, after(n)), all]
      if (!one || a + one >= last || !/^[_^]$/.test(b.by)) return [all]
      return /\d/.test(text[0]) ? [put(a + one, after(a + one)), all] : [all, put(a + one, after(a + one))]
    }
    if (b.by === 'ce') { let n = 0; for (const w of text.matchAll(/\S+/g)) { const t = /^(?:[A-Z][a-z]?(?![a-z])|\((?:aq|s|l|g)\)|[()[\]\d^+<=>-])+/.exec(w[0])?.[0].length ?? 0; if (t) n = w.index + t; if (t < w[0].length) break } if (n && n < text.length) return [put(a + n, after(a + n))] }
    if (/^(newtheorem|newcommand)$/.test(b.by) && /^\\?[A-Za-z]+\*?(?=\[)/.test(text)) { const n = /^\\?[A-Za-z]+\*?/.exec(text)![0].length; return [put(a + n, after(a + n))] }
    if (/^multi(column|row)$/.test(b.by)) { const n = /^[clr|*\d]+(?=\{)/.exec(text)?.[0].length; if (n) return [put(a + n, after(a + n))] }
    let eol = Math.min(lineEnd(b.at), stop)
    if (home && /^(tikzpicture|circuitikz|axis)$/.test(home.name) && /;\s*$/.test(c.slice(a, eol))) eol = c.lastIndexOf(';', eol)
    const tag = c.slice(a, eol).search(/\s*\\label\b/)
    if (b.by === 'caption' && tag > 0) return [put(a + tag, 'Add } at the end of the caption')]
    if (b.by === 'caption') { let e = eol; while (e < stop && /^\n[ \t]*[^\s\\]/.test(c.slice(e))) e = Math.min(stop, lineEnd(e + 1)); return [put(e, 'Add } at the end of the caption')] }
    if (HEADS.test(b.by)) { const l = c.slice(a, eol).search(/\s*\\label\b/), e = l > 0 ? a + l : eol; return [put(e, after(e))] }
    const word = /^\s*[^\s{}\\]*[^\s{}\\.,;:!?]/.exec(c.slice(a, eol))
    if (/^(text\w*|emph|underline|mbox|enquote|hl|sout)$/.test(b.by) && word && a + word[0].length < eol) return [put(a + word[0].length, after(a + word[0].length)), put(eol, 'Add } at the end of the line')]
    return [put(eol, 'Add } at the end of the line')]
  }
  const brace = (b: Brace | undefined): Help | undefined => b && help('A closing brace } is missing', `The { ${/^[_^]$/.test(b.by) ? `after ${b.by}` : b.by ? `after \\${b.by}` : b.at && /\S/.test(source.slice(startOf(source, b.at), b.at)) ? `after ${q(source.slice(Math.max(0, startOf(source, b.at), b.at - 12), b.at))}` : 'at the start of this line'} is never closed, so LaTeX keeps reading everything after it as part of the same thing. Every { needs a }.`, shut(b), b.at)
  const lostBraces = s.braces.filter((b) => b.lost >= 0)
  const inBlock = (x: Brace[]) => { const [a, b] = block(); return x.filter((k) => k.at >= a && k.at <= b).at(-1) }
  const real = (x: string) => ARGS.has(x) || TEXT.includes(x) || MATHS.includes(x) || PACKAGE.has(x) || !!ctx.macros?.includes('\\' + x)
  /** A { or [ that's been left out after a command, as in \section Intro}. */
  const opener = (a = from, b = to): Help | undefined => {
    for (const m of c.slice(a, b).matchAll(/\\([a-zA-Z]+)\*?/g)) {
      const name = ARGS.has(m[1]) || m[1] === 'item' ? m[1] : real(m[1]) ? '' : [...ARGS.keys(), 'item'].filter((x) => m[1].startsWith(x) && (x.length > 2 || /^.{2}[A-Z]/.test(m[1]))).sort((p, q) => q.length - p.length)[0]
      if (!name) continue
      let i = a + m.index + (name === m[1] ? m[0].length : 1 + name.length), n = 0
      const lots = name === 'begin' ? (/^\{(tabular|array|longtable|wrapfigure|minipage|multicols|thebibliography)\}/.test(c.slice(i, b)) ? 2 : 1) : ARGS.get(name) ?? 1
      for (let o; (o = /^\[[^\]\n]*\]/.exec(c.slice(i, b))) || (n < lots && closed(c, i) && c[i] === '{'); ) { if (o) i += o[0].length; else { i = closed(c, i)![1]; n++ } }
      const gap = !n && (HEADS.test(name) || PROSE.test(name)) ? /^ +(?=[^\s{[])/.exec(c.slice(i, b))?.[0].length ?? 0 : 0
      if (n >= lots || (!gap && /^[\s{[]/.test(c.slice(i, b))) || i >= b) continue
      const rest = c.slice(i, Math.min(b, lineEnd(i) + 1)), sq = /^[^[\]{}]*\]/.exec(rest)?.[0].length ?? 0
      let depth = 0, end = -1
      for (let k = 0; k < rest.length && end < 0; k++) { if (rest[k] === '\\') k++; else if (rest[k] === '{') depth++; else if (rest[k] === '}' && --depth < 0) end = k }
      const put = sq > 1 && OPTIONS.test(name) ? '[' : end > 0 && s.extra.some((x) => x[0] >= i) ? '{' : ''
      if (put) return help(`A ${put} is missing after \\${name}`, `\\${name} needs ${put === '[' ? 'its settings between square brackets, [ and ]' : 'what it works on between braces, { and }'}. The closing one is here, but not the opening one.`, [fix(n ? `Put ${put} before ${q(/^[^\s\]}]*/.exec(rest)![0])}` : `Put ${put} after \\${name}`, [[i, i + gap, put]])], i)
    }
  }
  /** A [ that's never closed, as in \includegraphics[width=5cm{photo}. */
  const square = (a = from, b = to): Help | undefined => {
    for (const m of c.slice(a, b).matchAll(/\\(documentclass|usepackage|includegraphics|item|begin\{[A-Za-z]+\*?\}|new(?:command|theorem)\{[^{}\n]*\})\s*\[/g)) {
      const i = a + m.index + m[0].length, line = c.slice(i, lineEnd(i))
      if (/^[^[\]]*\]/.test(line) || /^(?:[^[\]]|\[[^[\]]*\])*\]/.test(line)) continue
      if (!line.trim() || /,\s*$/.test(line)) continue
      const word = /^\s*[^\s{}\\]+/.exec(line), last = [...line.matchAll(/\{/g)].find((k) => group(line, k.index)?.[1] === line.length), end = m[1] === 'item' ? word?.[0].length ?? -1 : last?.index ?? (m[1].startsWith('begin') ? line.length : -1)
      return help('A closing square bracket ] is missing', `The [ after \\${m[1]} is never closed, so LaTeX keeps reading everything after it as settings.`, [end > 0 ? fix(`Add ] after ${q(line.slice(0, end))}`, [[i + end, i + end, ']']]) : undefined], i)
    }
  }
  const spare = (x: [number, Maths | undefined] | undefined): Help | undefined => {
    if (!x) return
    const l = startOf(source, x[0]), up = /([_^])([^\s{}_^$&\\][^{}_^$&\\]*)$/.exec(c.slice(l, x[0])), h = opener(l, x[0] + 1)
    if (h) return h
    const at = up ? x[0] - up[2].length : 0
    return help('There’s one closing brace } too many', `This } has no { to go with it. ${up ? 'Either it’s left over, or the { that should come before it is missing.' : 'That usually happens when something is deleted but its closing brace is left behind.'}`, [up && up[2].length > 1 ? fix(`Put { after ${up[1]}`, [[at, at, '{']]) : undefined, fix('Take out the extra }', [[x[0], x[0] + 1, '']])], x[0])
  }
  /** The stretch of text without a blank line that a problem is in. */
  const block = (): [number, number] => { let a = from, b = to; while (a > 0 && !/\n[ \t]*\n$/.test(c.slice(Math.max(0, a - 200), a))) a = startOf(c, a - 1); if (!lines[lineAt - 1].trim() && a === from) { while (a > 0 && /\s/.test(c[a - 1])) a--; b = a; while (a > 0 && !/\n[ \t]*\n$/.test(c.slice(Math.max(0, a - 200), a))) a = startOf(c, a - 1) } return [a, b] }

  /** Where a missing \end should go: after the last point of a list, or at the first blank line. */
  const endSpots = (e: Env): number[] => {
    const limit = e.lost, items = s.toks.filter((t) => t.k === 'item' && t.e === e).map((t) => t.at), after = Math.max(e.from, LISTS.test(e.name) ? items.at(-1) ?? 0 : 0), trim = (at: number) => Math.max(e.from, c.slice(0, at).trimEnd().length)
    if (e.m && e.name !== 'math') { const k = mathsEnd(e.from + /^\s*(?:\\label\{[^}]*\})?/.exec(c.slice(e.from))![0].length, limit); if (k) return [k] }
    if (/^(tabular|longtable)/.test(e.name)) { const k = s.toks.find((t) => t.at > e.from && t.at < limit && /^(caption|label)$/.test(t.k)); if (k) return [trim(k.at)] }
    const stops = s.toks.filter((t) => t.at > after && t.at <= limit && t.e === e && (t.k === 'par' || /^(part|chapter|(sub)*section|printbibliography|bibliography)$/.test(t.k))).map((t) => t.at)
    return [...new Set([stops[0] ?? limit, limit].map(trim))]
  }
  /** An equation on its own lines ends where the words start again. */
  const mathsEnd = (a: number, stop: number) => { let e = 0; for (let n = a; n < stop; n = lineEndRaw(c, n) + 1) { const l = Math.min(stop, Math.max(lineEnd(n), n)), t = c.slice(n, l); if (prose(t) || (n > a && !t.trim()) || STARTS.test(t) || (n > a && OUTSIDE.test(t))) break; if (t.trim()) e = c.slice(0, l).trimEnd().length } return e }
  const indent = (at: number) => /^[ \t]*/.exec(source.slice(startOf(source, at)))![0]
  const unended = (e: Env): Help => {
    const cut = bare(1000) ?? opener(e.from, e.lost)
    if (cut) return cut
    const [first, last] = endSpots(e), t = `\n${indent(e.at)}\\end{${e.name}}`
    return help(`\\begin{${e.name}} is never ended`, `Every \\begin needs a matching \\end further down. LaTeX reached the end of something else while it was still inside the ${e.name}.`, [
      fix(`Add \\end{${e.name}}${!last ? '' : LISTS.test(e.name) ? ' after the last point' : ' at the first gap'}`, [[first, first, t]]), last ? fix(`Add \\end{${e.name}} further down`, [[last, last, t]]) : undefined], e.at)
  }
  /** begin{itemize}, /begin{itemize} or section{Intro}, which LaTeX prints as words. */
  const bare = (slack = 12): Help | undefined => {
    const all = [...c.matchAll(/(?<![\\A-Za-z{])(\/?)([A-Za-z]{2,})(?=\*?(?:\{([A-Za-z]*\*?)\}|[{[]))/g)].filter((m) => (/^(begin|end)$/.test(m[2]) ? PLAIN.includes(m[3]) || ENVS.has(m[3]) || m[3] in THEOREM : ARGS.has(m[2]) && (m[2].length > 2 || /^(SI|ce)$/.test(m[2]) || (m[2] === 'si' && c[m.index + m[1].length + 3] === '\\')) || (real(m[2]) && m[2].length > 3 && !source.slice(startOf(source, m.index), m.index).trim()))), x = all.find((m) => near(m.index, m.index, slack))
    if (!x) return
    const same = all.filter((m) => /^(begin|end)$/.test(m[2]) === /^(begin|end)$/.test(x[2]))
    return help(`${x[0]} needs a \\ in front of it`, `Commands start with a backslash, \\. Without it, LaTeX just prints the word ${x[2]}.`, [fix(same.length > 1 ? 'Add the missing \\ signs' : `Write \\${x[2]}${x[3] && /^(begin|end)$/.test(x[2]) ? `{${x[3]}}` : ''}`, same.map((m): Rep => [m.index, m.index + m[1].length, '\\']))], x.index)
  }
  /** Where the \begin for a leftover \end should have been, if what comes before it looks the part. */
  const reopen = ([a, , n]: [number, number, string]): Fix | undefined => {
    const past = (t: Tok) => t.end + (/^(par|end)$/.test(t.k) ? 0 : /^(?:\s*\[[^\]]*\])?(?:\s*\{(?:[^{}]|\{[^{}]*\})*\})?(?:\s*\\label\{[^}]*\})?/.exec(c.slice(t.end))![0].length), since = (re: RegExp) => Math.max(s.begin < 0 ? 0 : s.begin + 16, ...s.toks.filter((t) => re.test(t.k) && t.at < a && !(t.k === 'end' && INNER.test(nameOf(c, t)) && DISPLAY.test(n))).map(past)), par = since(/^(par|end|part|chapter|(sub)*section)$/), head = Math.max(0, ...s.toks.filter((t) => t.at < a && /^(part|chapter|(sub)*section)$/.test(t.k)).map((t) => t.end)), items = s.toks.filter((t) => t.k === 'item' && t.at < a && t.at >= head && !(t.e && LISTS.test(t.e.name)))
    let at = par + /^\s*/.exec(c.slice(par))![0].length, more = ''
    const bit = c.slice(at, a)
    if (LISTS.test(n)) { if (!items.length) return; at = items[0].at }
    else if (/^(tabular|array)$/.test(n)) { const cells = Math.max(...bit.split('\\\\').map((x) => (x.match(/(?<!\\)&/g) ?? []).length + 1)); if (cells < 2) return; more = `{${'l'.repeat(cells)}}`; const first = s.toks.find((t) => t.at >= par && /^(&|hline|toprule|multicolumn)$/.test(t.k)); if (first) at = Math.max(at, startOf(source, first.at)); at += /^[ \t]*/.exec(c.slice(at))![0].length }
    else if (/^(tikzpicture|circuitikz)$/.test(n)) { const first = s.toks.find((t) => t.at >= par && t.at < a && /^(draw|node|fill|filldraw|path|coordinate|begin)$/.test(t.k)); if (!first) return; at = first.at }
    else if (n === 'thebibliography') { const first = s.toks.find((t) => t.k === 'bibitem'); if (!first) return; at = first.at; more = '{9}' }
    else if (DISPLAY.test(n)) { // Everything above it that looks like maths.
      let e = source.lastIndexOf('\n', a - 1); at = e + 1
      for (; e > par; ) { const l = startOf(source, e), t = c.slice(l, e); if (!t.trim() || prose(t)) break; at = l; e = l - 1 }
      if (!c.slice(at, a).trim()) return
      at += /^[ \t]*/.exec(c.slice(at))![0].length
    } else if (/^(figure|table|center|quote|quotation|abstract|flushleft|flushright|verse|proof)\*?$/.test(n) || n in THEOREM) {
      const b = since(/^(par|part|chapter|(sub)*section)$/); at = b + /^\s*/.exec(c.slice(b))![0].length
      if (at >= a || c.slice(at, a).includes(`\\end{${n}}`)) return
    } else return
    return fix(`Add \\begin{${n}}${more} above it`, [[at, at, `\\begin{${n}}${more}\n${indent(at)}`]])
  }
  const envs = (): Help | undefined => {
    const slash = bare()
    if (slash) return slash
    const A = /\\begin\{([^}]*)\}(?: on input line (\d+))?/.exec(raw)?.[1], B = /ended by \\end\{([^}]*)\}/.exec(raw)?.[1], fits = (e: Env) => !A || A === e.name || A === 'document'
    const wrong = s.envs.find((e) => e.wrong && fits(e) && near(e.at, e.end)), lost = s.envs.filter((e) => e.lost >= 0 && e.name !== 'document' && near(e.at, e.lost)), open = lost.find((e) => e.name === A) ?? lost[0]
    const stray = s.strays.find((x) => (!B || x[2] === B) && near(x[0], x[1], 1))
    if (wrong) {
      const [a, b, n] = wrong.wrong!, knows = (x: string) => PLAIN.includes(x) || ENVS.has(x) || x in THEOREM || new RegExp(`\\\\(?:newtheorem|new\\w*env\\w*)\\*?\\s*\\{${esc(x)}\\}`, 'i').test(main ?? ''), known = knows(n), typo = !known || distance(n, wrong.name) < 3
      if (n === 'document') return s.begin < 0 ? start() : orphan(wrong.wrong!)
      if (known && !knows(wrong.name)) return help(`\\begin{${wrong.name}} is closed by \\end{${n}}`, 'The names after \\begin and \\end have to be the same, letter for letter.', [fix(`Change \\begin{${wrong.name}} to \\begin{${n}}`, [[wrong.at, wrong.from, `\\begin{${n}}`]])], wrong.at)
      if (!known && !knows(wrong.name) && !n) return
      // Words that ended up inside the braces aren’t ours to take out.
      if (!known && (!/^[A-Za-z]+\*?$/.test(n) || (n.startsWith(wrong.name) && n.length > wrong.name.length + 1))) { const rest = n.startsWith(wrong.name) ? n.slice(wrong.name.length) : ''; return help(`\\begin{${wrong.name}} is closed by \\end{${n}}`, `There should only be ${wrong.name} between the braces after \\end. It looks as if some writing has run into it.`, [rest ? fix(`Move ${q(rest)} after \\end{${wrong.name}}`, [[a, b, `\\end{${wrong.name}}\n${rest.trimStart()}`]]) : undefined], a) }
      return help(`\\begin{${wrong.name}} is closed by \\end{${n}}`, 'The names after \\begin and \\end have to be the same, letter for letter.', [fix(`Change \\end{${n}} to \\end{${wrong.name}}`, [[a, b, `\\end{${wrong.name}}`]]),
        !known || GRID.test(n) || GRID.test(wrong.name) || (typo && !/\*$/.test(n + wrong.name) && distance(n, wrong.name) < 2) ? undefined : fix(`Change \\begin{${wrong.name}} to \\begin{${n}}`, [[wrong.at, wrong.from, `\\begin{${n}}`]])], a)
    }
    if (open) return unended(open)
    if (!stray) return
    return orphan(stray)
  }
  const orphan = (stray: [number, number, string]): Help => {
    const slash = bare()
    if (slash) return slash
    const [a, b, n] = stray, whole = !source.slice(startOf(source, a), a).trim() && !/\S/.test(source.slice(b, lineEndRaw(source, b)))
    if (n === 'document') return s.begin < 0 ? start() : help('The document ends too early', 'LaTeX stops at the first \\end{document}. Check that everything above it is finished: every \\begin needs its \\end, and every { needs a }.', [s.strays.length > 1 || source.indexOf('\\end{document}', b) > 0 ? fix('Take out this \\end{document}', [whole ? [startOf(source, a), Math.min(source.length, lineEndRaw(source, b) + 1), ''] : [a, b, '']]) : undefined], a)
    if (s.finish < 0 && distance(n, 'document') < 3) return help('\\end{document} is misspelt', `LaTeX looks for \\end{document} to know where your document stops, and found \\end{${n}} instead.`, [fix('Change it to \\end{document}', [[a, b, '\\end{document}']])], a)
    return help(`\\end{${n}} has no \\begin{${n}}`, `Nothing called ${n} is open here. Either this line is left over, or the \\begin{${n}} above it was deleted or misspelt.`, [reopen(stray), fix(`Take out \\end{${n}}`, [whole ? [startOf(source, a), Math.min(source.length, lineEndRaw(source, b) + 1), ''] : [a, b, '']])], a)
  }

  // ----- maths -----
  const NAME = (m: Maths) => (m.env ? `\\begin{${m.open}}` : m.open)
  const blank = (m: Maths | undefined): Help | undefined => m?.blanks.length ? help('There’s a blank line inside an equation', 'LaTeX treats an empty line as the start of a new paragraph, and a paragraph can’t start in the middle of an equation.', [fix(m.blanks.length > 1 ? 'Delete the blank lines' : 'Delete the blank line', m.blanks.map(([a, b]): Rep => [a, b, '\n']))], m.blanks[0][0] + 1) : undefined
  const inner = (m: Maths | undefined): Help | undefined => m?.inner.length ? help('There’s a $ inside an equation', `Everything ${m.env ? `between \\begin{${m.open}} and \\end{${m.open}}` : 'here'} is maths already, so it doesn’t need $ signs as well.`, [fix(m.inner.length > 1 ? 'Take out the $ signs' : 'Take out the $', m.inner.map((a): Rep => [a, a + 1, '']))], m.inner[0]) : undefined
  const nested = (): Help | undefined => {
    const m = s.maths.find((x) => x.env && x.inside && !/^(\$|\\\()$/.test(x.inside.open) && near(x.inside.at, Math.max(x.to, x.at)))
    if (!m) return
    const o = m.inside!, shutAt = o.to, size = o.env ? (o.env.end > 0 ? o.env.end - o.env.to : 0) : 2, wrap = o.env ? `\\begin{${o.open}}` : o.open, tail = (at: number) => at + /^[ \t]*\n?/.exec(c.slice(at))![0].length
    const only = !c.slice(o.from, m.at).trim() && shutAt > 0 && m.env!.end > 0 && !c.slice(m.env!.end, shutAt).trim(), whole = (a: number, b: number): Rep => { const l = startOf(source, a); return !source.slice(l, a).trim() && /^[ \t]*\n/.test(source.slice(b) + '\n') ? [l, Math.min(source.length, tail(b)), ''] : [a, b, ''] }
    const inside = /^(align|gather)/.exec(m.open)?.[1]
    return help(`${m.open.replace('*', '')} is already an equation`, `\\begin{${m.open}} starts an equation by itself, so it can’t go inside ${wrap} as well.`, [
      only ? fix(`Take out the ${wrap} around it`, [whole(o.at, o.from), whole(shutAt, shutAt + size)]) : undefined,
      inside && m.env!.end > 0 && o.env ? fix(`Use ${inside}ed inside ${o.open}`, [[m.at, m.env!.from, `\\begin{${inside}ed}`], [m.env!.to, m.env!.end, `\\end{${inside}ed}`]]) : undefined], m.at)
  }
  /** Maths that was opened and never closed. */
  const unclosed = (m: Maths | undefined): Help | undefined => {
    if (!m) return
    if (m.env) return unended(m.env)
    // An odd number of $ signs means one is missing, and it may be well before the one TeX tripped over. Openers have space before them, closers have it after.
    let g = m, shutter = false
    if (m.open === '$') {
      const home = s.envs.filter((e) => e.at < m.at && Math.max(e.end, e.lost) > m.at).at(-1), a = Math.max(0, ...s.toks.filter((t) => t.at < m.at && (/^(par|item|begin|end|part|chapter|(sub)*section)$/.test(t.k) || (/^(&|br)$/.test(t.k) && t.e === home && GRID.test(t.e?.name ?? '')))).map((t) => t.end)), row = s.maths.filter((x) => x.open === '$' && x.at >= a && x.at <= m.at && !x.inside)
      const opens = (i: number) => /^$|[\s([{&~/-]/.test(c[i - 1] ?? '') && /\S/.test(c[i + 1] ?? ''), shuts = (i: number) => /\S/.test(c[i - 1] ?? ' ') && /^(?:$|[\s.,;:!?)}&-]|\\[,;: ])/.test(c.slice(i + 1, i + 3))
      for (const x of row) {
        if (shuts(x.at) && !opens(x.at)) { g = x; shutter = true; break }
        if (x.to > 0 && (prose(c.slice(x.from, x.to)) || (opens(x.to) && !shuts(x.to)))) { g = x; break }
      }
    }
    const stop = c.slice(0, g.to > 0 ? g.to : m.lost).trimEnd().length, mate = { '$': '$', '$$': '$$', '\\(': '\\)', '\\[': '\\]' }[g.open]!, eol = Math.min(stop, lineEnd(g.at)), end = shutter ? 0 : runEnd(c, g.from, g.open === '$' || g.open === '\\(' ? eol : stop), text = c.slice(g.from, stop)
    if (!shutter && g.open === '$' && /^\d[\d.,]*(?=[\s.,;:!?)]|$)(?!\s*(?:[-+*/=<>^_]|\\[a-zA-Z,;]))/.test(text)) {
      const two = [fix('Write \\$ for a dollar sign', [[g.at, g.at + 1, '\\$']]), fix(`Close the maths after ${q(source.slice(g.at, end))}`, [[end, end, mate]])]
      return help('A dollar sign needs a \\ in front of it', 'A plain $ starts some maths. To print a dollar sign, as in a price, write \\$.', /^0(?![.\d])/.test(text) ? two.reverse() : two, g.at)
    }
    if (/^(\$\$|\\\[)$/.test(g.open)) { // An equation on its own line ends where the words start again.
      const odd = /\n[ \t]*(\]|\\|\$)[ \t]*(?=\n|$)/.exec(c.slice(g.from, m.lost)), at = odd ? g.from + odd.index + odd[0].length - odd[0].trimStart().length : 0
      if (odd && !(odd[1] === '$' && g.open !== '$$')) return help(`The maths is never closed with ${mate}`, `${g.open} starts an equation, and it needs ${mate} at the end. There’s only part of it here.`, [fix(`Write ${mate}`, [[at, at + odd[1].length, mate]])], at)
      const e = mathsEnd(g.from, stop)
      if (e > g.from) return help(`The maths is never closed with ${mate}`, `${g.open} starts an equation, and it stays maths until the next ${mate}. Here that’s missing.`, [fix(`Add ${mate} after ${q(source.slice(startOf(source, e), e).slice(-24))}`, [[e, e, c.slice(g.from, g.from + 1) === '\n' ? `\n${indent(g.at)}${mate}` : ` ${mate}`]])], g.at)
    }
    const why = `${g.open} starts some maths, and it stays maths until the next ${mate}. Here the ${/^\$/.test(g.open) ? 'second one' : mate} is missing.`, at = (e: number, label: string) => fix(label, [[e, e, mate]])
    const twin = g.open === '$' && c[g.at - 1] === '$' ? s.maths.find((x) => x.open === '$' && x.to === g.at - 1) : undefined
    if (twin) { // $x$$
      const l = startOf(source, twin.at), alone = !source.slice(l, twin.at).trim() && !source.slice(g.from, lineEndRaw(source, g.from)).trim(), one = fix('Take out one $', [[g.at, g.from, '']]), two = fix('Start with two $ signs', [[twin.at, twin.at, '$']])
      return help('A $ has to be closed with one $', 'Two dollar signs go around an equation on its own line, and one goes each side of some maths in the middle of a sentence. Whichever you start with, end with the same.', alone ? [two, one] : [one, two], twin.at)
    }
    if (end <= g.from) {
      // Nothing that looks like maths follows, so this $ is the closing one and its partner is missing, or it's a leftover.
      const r = [...Array(6).keys()].map((k) => runAt(c, g.at - 1 - k)).find((x) => x && x[1] === c.slice(0, g.at).trimEnd().length)
      return help(`A ${g.open} is missing its partner`, 'Maths goes between two $ signs. There’s an odd number of them in this paragraph, so LaTeX can’t tell which parts are maths.', [r && g.open === '$' && c[r[0] - 1] !== '$' ? fix(`Start the maths at ${q(source.slice(r[0], r[1]))}`, [[r[0], r[0], '$']]) : undefined, fix(`Take out the ${g.open}`, [[g.at, g.from, '']])], g.at)
    }
    const all = eol > end && !prose(c.slice(end, eol)) ? eol : 0
    return help(`The maths is never closed with ${mate}`, why, [at(end, `Add ${mate} after ${q(source.slice(g.from, end))}`), all ? at(all, `Add ${mate} at the end of the line`) : undefined, g.open === '$' && !all ? fix('Write \\$ for a dollar sign', [[g.at, g.at + 1, '\\$']]) : undefined], g.at)
  }
  /** A web address typed straight into the text. */
  const address = (at: number): Help | undefined => {
    const l = startOf(source, at)
    for (const m of source.slice(l, lineEndRaw(source, l)).matchAll(/(?:https?:\/\/|www\.)[^\s{}\\]+/g)) {
      const a = l + m.index, t = m[0].replace(/[.,;:!?'"]+$/, '').replace(/\)$/, (x) => (m[0].includes('(') ? x : ''))
      if (at >= a && at < a + t.length) return help('Web addresses need \\url around them', 'Addresses are full of characters that mean something else to LaTeX, such as _, &, # and %. Inside \\url{…} it prints them as they are, and makes the address a link.', [fix('Put \\url{ } around the address', [[a, a, '\\url{'], [a + t.length, a + t.length, '}']], loaded('hyperref') || loaded('url') ? {} : { package: 'hyperref', line: SETUP.hyperref })], a)
    }
  }
  /** Symbols and commands that only work in maths, used in ordinary text. */
  const loose = (): Help | undefined => {
    const plain = s.toks.filter((t) => !t.m && (!t.pre || /^(title|author|date)$/.test(t.b?.by ?? '')) && (/^[_^]$/.test(t.k) || (/^[a-zA-Z]+$/.test(t.k) && isMaths(t.k) && !/^(ldots|dots|underline)$/.test(t.k)) || (t.k === 'begin' && INNER.test(nameOf(c, t)))))
    const same = d.arg && squash(d.arg).slice(-14), last = same ? plain.filter((t) => t.at <= to && t.at > from - 3000 && squash(c.slice(Math.max(0, t.end - 60), t.end)).endsWith(same)).at(-1) : undefined
    const t = last ?? plain.filter((x) => x.at >= from && x.at < Math.max(pos, from + 1)).at(-1) ?? plain.find((x) => x.at >= from && x.at <= to) ?? plain.find((x) => x.at < from && s.braces.some((b) => b.at < x.at && b.to >= from && b.to <= to)) ?? (/\\maketitle/.test(lines[lineAt - 1]) ? plain.find((x) => x.pre) : undefined) ?? (here?.sure && lines[lineAt - 1].trim() ? undefined : plain.filter((x) => x.at < from && !s.toks.some((p) => p.k === 'par' && p.at > x.at && p.at < from - 1)).at(0))
    if (!t) return
    const web = /^[_^]$/.test(t.k) && address(t.at)
    if (web) return web
    if (t.k === 'begin') { const e = s.envs.find((x) => x.at === t.at)!; return e.end < 0 ? undefined : help(`${e.name} only works inside an equation`, `\\begin{${e.name}} lays out maths, so it has to sit inside an equation, such as between \\[ and \\].`, [fix('Put \\[ and \\] around it', [[e.at, e.at, '\\['], [e.end, e.end, '\\]']])], t.at) }
    // LaTeX only complains about the first one in a paragraph, so put the others right at the same time.
    const end = Math.min(...s.toks.filter((x) => x.at > t.at && (x.k === 'par' || /^(part|chapter|(sub)*section|item|end|begin)$/.test(x.k))).map((x) => x.at), t.b && t.b.to > 0 ? t.b.to : Infinity, c.length), group_ = plain.filter((x) => x.at >= t.at && x.at < end && x.b === t.b && x.k !== 'begin')
    const marks: Rep[] = [], escapes: Rep[] = []
    let formula: Fix | undefined, names = 0, sums = 0
    for (const x of group_) {
      if (marks.some((r) => x.at >= r[0] && x.at < r[1])) { if (x.k === '_') escapes.push([x.at, x.end, '\\_']); else if (x.k === '^') escapes.push([x.at, x.end, '\\textasciicircum{}']); continue }
      const made_ = x.k === '_' && chemical(c, x.at)
      if (made_) {
        // The charge is part of the formula, as in SO_4^{2-} or SO_4^2-.
        const [a, b, f] = made_, ion = /^\^(?:\{(\d*[+-])\}|(\d*[+-])(?![\w{]))/.exec(c.slice(b)), q_ = ion ? `^{${ion[1] ?? ion[2]}}` : '', e = ion ? b + ion[0].length : Math.max(b, runEnd(c, x.at, lineEnd(x.at)))
        if (x === t) formula = fix(`Write it as a chemical formula, \\ce{${f}${q_}}`, [[a, b + (ion?.[0].length ?? 0), `\\ce{${f}${q_}}`]], loaded('mhchem') ? {} : { package: 'mhchem', line: SETUP.mhchem })
        marks.push([a, e, `$\\mathrm{${c.slice(a, b)}}${ion ? q_ : c.slice(b, e)}$`]); escapes.push([x.at, x.end, '\\_']); if (ion) escapes.push([b, b + 1, '\\textasciicircum{}']); sums++; continue
      }
      const base = /[A-Za-z]*$/.exec(tail(c, x.at))![0], word = /^_[A-Za-z0-9_.]*/.exec(c.slice(x.at))?.[0] ?? '', file = x.k === '_' && (base.length > 1 || word.indexOf('_', 1) > 0 || /\d_$/.test(c.slice(x.at - 1, x.end)) || /^_[a-z]{3,}[_.]/.test(word) || (!word[1] && !/[{\\]/.test(c[x.end] ?? '')))
      if (file) { escapes.push([x.at, x.end, '\\_']); marks.push([x.at, x.end, '\\_']); names++; continue }
      if (x.k === '^' && base.length > 1) { const e = runEnd(c, x.at, lineEnd(x.at)); marks.push([x.at, e, `$${tidy(source.slice(x.at, e))}$`]); escapes.push([x.at, x.end, '\\textasciicircum{}']); sums++; continue }
      const r = runAt(c, x.at)
      if (!r || r[1] <= r[0]) continue
      marks.push([r[0], r[1], `$${tidy(source.slice(r[0], r[1]))}$`]); sums++
      if (x.k === '_') escapes.push([x.at, x.end, '\\_']); else if (x.k === '^') escapes.push([x.at, x.end, '\\textasciicircum{}'])
    }
    const sign = /^[a-zA-Z]/.test(t.k) ? `\\${t.k}` : t.k, first = marks.find((r) => t.at >= r[0] && t.at < r[1])
    if (!first) return
    if (names && !sums) return help('An underscore needs a \\ in front of it', 'On its own, _ makes a subscript in maths. To print an underscore, as in a file name, write \\_.', [fix(names > 1 ? 'Write \\_ for each underscore' : 'Write \\_ for the underscore', marks)], t.at)
    const shown = q(source.slice(first[0], first[1]))
    return help(`${sign} only works in maths`, `${t.k === '_' ? 'An underscore makes a subscript' : t.k === '^' ? 'A ^ makes a power' : `${sign} is a maths command`}, so it needs $ signs around it. They tell LaTeX which parts are maths.`, [formula, fix(marks.length > 1 ? `Put $ signs around the maths${names ? '' : places(marks.length)}` : `Put $ signs around ${shown}`, marks), /^[_^]$/.test(t.k) && escapes.length ? fix(t.k === '_' ? 'Print the underscore instead' : 'Print the ^ instead', escapes) : undefined], t.at)
  }
  const MATE: Record<string, string> = { '(': ')', '[': ']', '\\{': '\\}', '|': '|', '\\|': '\\|', '\\langle': '\\rangle', '\\lfloor': '\\rfloor', '\\lceil': '\\rceil', '.': '.' }, BACK = Object.fromEntries(Object.entries(MATE).map(([a, b]) => [b, a]))
  /** An opening or closing bracket typed without \left or \right, that would pair up with one that has it. */
  const lonely = (a: number, b: number, d1: string, d2: string, back: boolean) => {
    let depth = 0
    const all = [...c.slice(a, b).matchAll(/\\(?:left|right|[bB]igg?[lr]?)\s*(?:\\[a-zA-Z]+|\\.|.)|\\[a-zA-Z]+|\\.|[()[\]|]/g)].map((m) => ({ t: m[0], at: a + m.index }))
    for (const x of back ? all.reverse() : all) { if (x.t === (back ? d1 : d2)) { if (!depth) return x.at; depth-- } else if (x.t === (back ? d2 : d1)) depth++ }
  }
  const brackets = (): Help | undefined => {
    const why = '\\left and \\right make brackets grow to fit what’s between them. They only work in pairs, on the same line.', l = s.lefts.find((x) => x.lost >= 0 && near(x.at, x.lost)), r = s.rights.find((x) => near(x.at, x.at))
    if (/^[{}]$/.test(l?.d ?? '') || /^[{}]$/.test(s.rights.find((x) => near(x.at, x.at))?.d ?? '')) return
    const over = l && s.extra.find((x) => x[0] >= l.at && x[0] <= l.lost)
    if (over) return opener() ?? spare(over)
    if (l) {
      const mate = MATE[l.d] ?? '.', found = lonely(l.end, l.lost, l.d, mate, false), t = s.toks.find((x) => x.at === l.lost && /^(br|&)$/.test(x.k)), stop = c.slice(0, l.lost).trimEnd().length, other = s.rights.find((x) => x.at > l.lost && x.at < l.lost + 400)
      if (t && other) { const cell = Math.max(...s.toks.filter((x) => x.at >= l.lost && x.at < other.at && /^(br|&)$/.test(x.k)).map((x) => x.end)); return help('\\left and \\right are on different lines', `${why} To break the line in between, close this one with an invisible \\right. and open the next with \\left.`, [fix('Add \\right. and \\left. at the break', [[stop, stop, ' \\right.'], [cell, cell, '\\left. ']])], l.at) }
      if (found !== undefined && /(?<![\\A-Za-z])right\s*$/.test(tail(c, found))) { const a = c.lastIndexOf('right', found); return help('right needs a \\ in front of it', why, [fix('Write \\right', [[a, a, '\\']])], a) }
      return help('\\left has no \\right', why, [found !== undefined ? fix(`Put \\right before the ${mate.replace('\\', '')}`, [[found, found, '\\right']]) : fix(`Add \\right${mate} at the end`, [[stop, stop, ` \\right${mate}`]]), found === undefined ? fix('Take \\left out', [[l.at, l.at + 5, '']]) : undefined], l.at)
    }
    if (!r) return
    const m = s.maths.find((x) => x.from <= r.at && Math.max(x.to, x.lost) >= r.at), a = Math.max(m?.from ?? from, ...s.toks.filter((x) => x.at < r.at && /^(br|&)$/.test(x.k)).map((x) => x.end)), found = lonely(a, r.at, BACK[r.d] ?? '', r.d, true)
    if (found !== undefined && /(?<![\\A-Za-z])left\s*$/.test(tail(c, found))) { const k = c.lastIndexOf('left', found); return help('left needs a \\ in front of it', why, [fix('Write \\left', [[k, k, '\\']])], k) }
    return help('\\right has no \\left', why, [found !== undefined ? fix(`Put \\left before the ${(BACK[r.d] ?? '').replace('\\', '')}`, [[found, found, '\\left']]) : undefined, r.d === '.' ? undefined : fix('Take \\right out', [[r.at, r.at + 6, '']])], r.at)
  }
  const pick = (f: (m: Maths) => boolean) => s.maths.filter(f).sort((a, b) => Math.abs(a.at - pos) - Math.abs(b.at - pos))[0]
  const around = (m: Maths) => near(m.at, Math.max(m.to, m.lost, m.at), 1)
  const mathsHelp = (): Help | undefined => {
    const [xa, xb] = block(), over = spare(s.extra.find((k) => k[1] && k[0] >= xa && k[0] <= xb))
    if (over) return over
    const left = s.strays.find((x) => DISPLAY.test(x[2]) && x[0] >= from && !s.toks.some((k) => k.k === 'par' && k.at > to && k.at < x[0]))
    if (left) return orphan(left)
    const [a, b] = block(), open = s.maths.filter((m) => m.lost >= 0), lost = open.find((m) => !m.env && m.at >= a && m.at <= b) ?? open.find((m) => Math.abs(spot(source, m.lost)[0] - lineAt) < 2 && m.at <= Math.max(pos, to)) ?? (here?.sure && lines[lineAt - 1].trim() && !c.slice(a, Math.max(b, to)).includes('\\maketitle') ? undefined : open[0])
    const shutter = s.delims.find((k) => k[2] === '\\]' && !k[3] && k[0] >= a), half = shutter && /(?:^|\n)[ \t]*(\[|\\(?=\s))(?:(?!\n[ \t]*\n)[\s\S])*$/.exec(c.slice(0, shutter[0]))
    if (half) { const x = half.index + half[0].indexOf(half[1]); return help('\\[ is only half there', 'An equation on its own line starts with \\[ and ends with \\]. Here the start is missing a piece.', [fix('Write \\[', [[x, x + 1, '\\[']])], x) }
    return blank(pick((m) => m.blanks.some(([x]) => Math.abs(spot(source, x)[0] + 1 - lineAt) < 2))) ?? inner(pick((m) => m.inner.length > 0 && around(m))) ?? unclosed(lost) ?? doubled() ?? bare(1) ?? loose() ?? blank(pick((m) => m.blanks.length > 0 && around(m)))
  }
  /** $$ where one $ was meant, or the other way round. */
  const doubled = (): Help | undefined => {
    const [a, b] = block(), x = pick((k) => k.short !== undefined && k.at <= Math.max(b, to) && (k.at >= a || c.slice(a, Math.max(b, to)).includes('\\maketitle')))
    if (!x) return
    const l = startOf(source, x.at), alone = !source.slice(l, x.at).trim() && !source.slice(x.short! + 1, lineEndRaw(source, x.short!)).trim(), two = fix('Add the second $', [[x.short!, x.short!, '$']]), one = fix('Take out one $', [[x.at, x.at + 1, '']])
    return help('$$ has to be closed with $$', 'Two dollar signs start an equation on its own line, and one starts some maths in the middle of a sentence. Whichever you start with, end with the same.', alone ? [two, one] : [one, two], x.at)
  }

  // ----- tables -----
  const grid = (): Env | undefined => s.envs.filter((e) => (GRID.test(e.name) || DISPLAY.test(e.name) || INNER.test(e.name)) && e.at <= to && Math.max(e.end, e.lost) >= from && (!e.m || /^(align|eqnarray|flalign)/.test(e.name))).sort((a, b) => b.at - a.at)[0]
  const spec = (e: Env): { at: number; text: string } | undefined => {
    let j = e.from
    for (let n = /^tabular[*xy]$/.test(e.name) ? 2 : 1; n; n--) { const o = /^\s*(\[[^\]\n]*\])?[ \t]*/.exec(c.slice(j))![0]; j += o.length; const g = c[j] === '{' ? group(c, j) : undefined; if (!g) return; if (n === 1) return { at: j + 1, text: g[0] }; j = g[1] }
  }
  const rows = (e: Env) => {
    const sp = GRID.test(e.name) ? spec(e) : undefined, start = sp ? sp.at + sp.text.length + 1 : e.from, out: { from: number; to: number; cells: number }[] = [], parts = s.toks.filter((t) => t.e === e && t.at >= start && (t.k === '&' || t.k === 'br' || t.k === 'multicolumn'))
    let r = { from: start, to: 0, cells: 1 }
    for (const t of parts) { if (t.k === 'br') { r.to = t.at; out.push(r); r = { from: t.end, to: 0, cells: 1 } } else r.cells += t.k === '&' ? 1 : (+(/^\s*\{\s*(\d+)/.exec(c.slice(t.end))?.[1] ?? 1)) - 1 }
    r.to = e.to > 0 ? e.to : e.lost; if (c.slice(r.from, r.to).replace(/\\(hline|bottomrule|midrule|toprule)/g, '').trim()) out.push(r)
    return out
  }
  const wide = (): Help | undefined => {
    const e = grid(), sp = e && GRID.test(e.name) ? spec(e) : undefined
    if (!e) return
    const half = /(?<!\\)\\(?=\s)/.exec(c.slice(e.from, Math.max(e.to, e.lost)))
    if (half) { const a = e.from + half.index; return help('A row ends with one \\ instead of two', 'A new row starts after \\\\. A single backslash just makes a space, so LaTeX carries on with the same row and runs out of columns.', [fix('Write \\\\', [[a, a, '\\']])], a) }
    if (!sp) return /matrix$/.test(e.name) ? help('This matrix has more than 10 columns', 'LaTeX stops at 10 columns in a matrix unless it’s told to expect more.', [top('Allow up to 20 columns', '\\setcounter{MaxMatrixCols}{20}')], e.at) : help('There are too many & signs in this row', `Each & starts a new column, and ${e.name} doesn’t have room for this many.`, [], e.at)
    const have = columns(sp.text), all = rows(e), most = Math.max(...all.map((r) => r.cells)), row = all.find((r) => r.cells > have && r.to >= from) ?? all.find((r) => r.cells > have)
    if (!row) return
    // Two full rows with no \\ between them look like one long row.
    const first = c.slice(row.from, row.to), ls: [number, number][] = []; let o = row.from
    for (const l of first.split('\n')) { if (/(?<!\\)&/.test(l)) ls.push([o, o + l.trimEnd().length]); o += l.length + 1 }
    const split = ls.length > 1 && ls.every(([a, b]) => (c.slice(a, b).match(/(?<!\\)&/g) ?? []).length < have), last = /[|\s]*$/.exec(sp.text)!.index, col = /([lcrXS]|[pmb]\{[^{}]*\})$/.exec(sp.text.slice(0, last))?.[1] ?? 'c', bar = /\|/.test(sp.text.slice(1, -1)) ? '|' : ''
    const more = most - have, widen = fix(more > 1 ? `Add ${more} columns to the table` : 'Add a column to the table', [[sp.at + last, sp.at + last, `${bar}${col}`.repeat(more)]])
    return help(split ? 'A table row doesn’t end with \\\\' : `This row has ${row.cells} columns, but the table has ${have}`, split ? 'Each row of a table needs \\\\ at the end. Without it, LaTeX carries the row on to the next line and runs out of columns.' : `The letters after \\begin{${e.name}} set how many columns there are, one letter for each. Every & moves on to the next column.`, split ? [fix(ls.length > 2 ? 'Add \\\\ to the ends of the rows' : 'Add \\\\ to the end of the row', ls.slice(0, -1).map(([, b]): Rep => [b, b, ' \\\\'])), widen] : [widen], ls[0]?.[0] ?? row.from)
  }
  const ruled = (): Help | undefined => {
    const e = grid(), t = s.toks.filter((x) => /^(hline|cline|toprule|midrule|bottomrule|cmidrule|addlinespace)$/.test(x.k) && x.at >= from - 200 && x.at <= to).at(-1)
    const [pa, pb] = block(), over = spare(s.extra.find((k) => k[0] >= pa && k[0] <= pb))
    if (over) return over
    if (!e || !t) return
    const end = c.slice(0, t.at).trimEnd().length, half = /(?<!\\)\\$/.test(tail(c, end))
    return c.slice(0, end).endsWith('\\\\') || end <= e.from ? undefined : help(`The row above \\${t.k} doesn’t end with \\\\`, `\\${t.k} draws a line between two rows, so the row before it has to be finished first. Rows end with \\\\.`, [fix('Add \\\\ to the end of the row', [[end, end, half ? '\\' : ' \\\\']])], end)
  }
  const ampersand = (): Help | undefined => {
    const [pa, pb] = block(), cut = s.strays.some((x) => INNER.test(x[2]) && x[0] >= pa && x[0] <= pb + 400) ? bare(6) : undefined, over = cut ?? spare(s.extra.find((k) => k[0] >= pa && k[0] <= pb))
    if (over) return over
    const all = s.toks.filter((t) => t.k === '&' && (!t.pre || /^(title|author|date)$/.test(t.b?.by ?? ''))), amp = (t: Tok) => !t.e || (!GRID.test(t.e.name) && !INNER.test(t.e.name) && !/^(align|eqnarray|flalign|tabu|x?tabular)/.test(t.e.name))
    const t = all.filter((x) => x.at >= from && x.at < Math.max(pos, from + 1)).at(-1) ?? all.find((x) => x.at >= from && x.at <= to) ?? all.filter((x) => x.at < from && x.at > from - 2000 && amp(x)).at(-1)
    if (!t) return
    const left = s.strays.find((x) => x[0] > t.at && (GRID.test(x[2]) || DISPLAY.test(x[2])) && !s.toks.some((k) => /^(par|begin)$/.test(k.k) && k.at > t.at && k.at < x[0]))
    if (left) return orphan(left)
    const need = t.e && ENVS.get(t.e.name)
    if (need && !loaded(need)) return help(`${t.e!.name} needs the ${need} package`, `\\begin{${t.e!.name}} comes from an add-on called a package, and your document doesn’t load it yet.`, [add(need)], t.e!.at)
    if (t.m?.env && /^(equation|displaymath)/.test(t.m.open)) {
      const e = t.m.env, star = e.name.endsWith('*') || e.name === 'displaymath' ? '*' : '', amps = s.toks.filter((x) => x.k === '&' && x.m === t.m && x.e === e), many = s.toks.some((x) => x.k === 'br' && x.e === e)
      return help('& only lines things up in align', `An ${e.name.replace('*', '')} holds a single line. To line up several lines at the & signs, use align.`, [e.end > 0 ? fix(`Change ${e.name} to align${star}`, [[e.at, e.from, `\\begin{align${star}}`], [e.to, e.end, `\\end{align${star}}`]], loaded('amsmath') ? {} : { package: 'amsmath', line: '\\usepackage{amsmath}' }) : undefined, many ? undefined : fix(amps.length > 1 ? 'Take out the & signs' : 'Take out the &', amps.map((x): Rep => [x.at, x.end, '']))], t.at)
    }
    if (!amp(t) || t.m) return
    const web = address(t.at)
    if (web) return web
    const a = Math.max(0, ...s.toks.filter((x) => x.k === 'par' && x.at < t.at).map((x) => x.end)), b = Math.min(c.length, ...s.toks.filter((x) => x.k === 'par' && x.at > t.at).map((x) => x.at)), para = all.filter((x) => x.at >= a && x.at < b && amp(x) && !x.m)
    return help('An & needs a \\ in front of it', 'A plain & marks the columns of a table. To print one, as in “salt & pepper”, write \\&.', [fix(`Write \\& for ${para.length > 1 ? 'each &' : 'the &'}`, para.map((x): Rep => [x.at, x.end, '\\&']))], t.at)
  }

  // ----- lists -----
  const firstItem = (): Help | undefined => {
    const set = s.envs.find((x) => LISTS.test(x.name) && near(x.at, x.at, 1) && /^\s*\[[^\]]*(=|nosep|noitemsep|leftmargin|inline)/.test(c.slice(x.from)))
    if (set && !loaded('enumitem')) return help('List settings need the enumitem package', 'Settings in square brackets after \\begin{' + set.name + '} come from an add-on called a package, and your document doesn’t load it yet.', [add('enumitem')], set.at)
    const e = s.envs.filter((x) => LISTS.test(x.name) && x.at <= to && near(x.at, Math.max(x.end, x.lost), 1)).find((x) => { const t = s.toks.find((k) => k.k === 'item' && k.e === x), g = c.slice(x.from, t?.at ?? (x.to > 0 ? x.to : x.lost)).replace(/^\s*\[[^\]]*\]/, '').replace(/\\(setlength|addtolength|itemsep|setcounter|small|centering)\b[^\n]*/g, ''); return !!g.trim() || !t })
    if (!e) return
    const at = e.from + /^\s*(\[[^\]]*\])?\s*/.exec(c.slice(e.from))![0].length, words_ = [...c.slice(e.from, e.to > 0 ? e.to : e.lost).matchAll(/(?<=^|\n)([ \t]*)item(?=[ [])/g)].map((m) => e.from + m.index + m[1].length)
    if (words_.includes(at)) return help('item needs a \\ in front of it', 'Commands start with a backslash, \\. Without it, LaTeX just prints the word item.', [fix(words_.length > 1 ? 'Write \\item for each one' : 'Write \\item', words_.map((a): Rep => [a, a, '\\']))], at)
    return help('Something in this list isn’t a list item', `Everything in ${e.name === 'itemize' ? 'a bullet' : e.name === 'enumerate' ? 'a numbered' : 'this kind of'} list has to come after an \\item. LaTeX found ${at < (e.to > 0 ? e.to : e.lost) ? 'words before the first one' : 'none at all'}.`, [fix('Add \\item', [at < (e.to > 0 ? e.to : e.lost) ? [at, at, '\\item '] : [e.from, e.from, `\n${indent(e.at)}  \\item`]])], e.at)
  }
  const looseItems = (): Help | undefined => {
    const slash = bare() ?? (((x) => x && orphan(x))(s.strays.find((x) => LISTS.test(x[2]) && x[0] > from && !s.toks.some((t) => /^(part|chapter|(sub)*section)$/.test(t.k) && t.at > from && t.at < x[0]))))
    if (slash) return slash
    const all = s.toks.filter((t) => t.k === 'item' && !t.pre && !(t.e && (LISTS.test(t.e.name) || !PLAIN.includes(t.e.name)))), i = all.findIndex((t) => t.at >= from && t.at <= to)
    if (i < 0) return
    // Items belong together as long as nothing but their own text comes between them.
    const whole_ = (t: Tok) => s.envs.some((e) => e.at > all[i].at && e.end > 0 && e.at <= t.at && e.end >= t.end), broken = (a: number, b: number) => s.toks.some((t) => t.at > a && t.at < b && /^(begin|end|part|chapter|(sub)*section)$/.test(t.k) && !whole_(t)) || /\n\s*\n(?!\s*\\item\b)/.test(c.slice(a, b + 5))
    let j = i; while (all[j + 1] && !broken(all[j].at, all[j + 1].at)) j++
    const end = Math.min(...s.toks.filter((t) => t.at > all[j].at && /^(par|begin|end|part|chapter|(sub)*section)$/.test(t.k) && !whole_(t)).map((t) => t.at), c.length), stop = c.slice(0, end).trimEnd().length, a = startOf(source, all[i].at), whole = !source.slice(a, all[i].at).trim(), at = whole ? a : all[i].at
    const wrap = (env: string, label: string) => fix(label, [[at, at, `${whole ? indent(all[i].at) : '\n'}\\begin{${env}}\n`], [stop, stop, `\n${whole ? indent(all[i].at) : ''}\\end{${env}}`]])
    return help('\\item only works inside a list', 'List items need \\begin{itemize} above them for bullets, or \\begin{enumerate} for numbers, and a matching \\end below.', [wrap('itemize', 'Make it a bullet list'), wrap('enumerate', 'Make it a numbered list')], all[i].at)
  }

  // ----- names, files and packages -----
  const command = (cmd: string): Help => {
    const name = cmd.slice(1), all = every(name, ''), bib = loaded('biblatex') ? TO_BIBLATEX[name] : loaded('natbib') ? TO_NATBIB[name] : undefined, inMaths = s.toks.find((t) => t.k === name)?.m, at = all.find((r) => r[0] >= from)?.[0] ?? all[0]?.[0]
    const swap = (x: string, more?: Partial<Fix>, now = `\\${x}`) => fix(`Change \\${name} to ${now}${places(all.length)}`, every(name, now), more)
    if (bib) return help(`\\${name} belongs to a different citation package`, `Your document uses ${loaded('biblatex') ? 'biblatex' : 'natbib'} for its sources, where the same command is called \\${bib}.`, [swap(bib)], at)
    if (cmd === '\\ERROR') return bare(1) ?? opener() ?? help('A unit is being used on its own', 'Units such as \\metre only work inside \\SI or \\qty, as in \\qty{5}{\\metre}.')
    const row = at === undefined ? undefined : startOf(source, at), cut = row === undefined || real(name) ? undefined : opener(row, lineEnd(at))
    if (cut) return cut
    if (/^(draw|node|filldraw|fill|path|coordinate|addplot)$/.test(name) && (loaded('tikz') || loaded('pgfplots') || loaded('circuitikz'))) {
      const left = s.strays.find((x) => /^(tikzpicture|circuitikz|axis)$/.test(x[2]) && x[0] > from)
      return bare(40) ?? brace(inBlock(lostBraces)) ?? (left ? orphan(left) : undefined) ?? help(`\\${name} only works inside a drawing`, 'Drawing commands go between \\begin{tikzpicture} and \\end{tikzpicture}. Check that a \\begin or a } just above isn’t missing.', [], at)
    }
    if (name === 'undefinedpagestyle') return /\{fancy\}/.test(lines[lineAt - 1]) ? help('This page style needs the fancyhdr package', 'The style called fancy comes from an add-on called a package, and your document doesn’t load it yet.', [add('fancyhdr')]) : help('There’s no page style with that name', 'The ones that always work are plain, empty and headings.')
    // Too short to guess at, unless what comes after it gives it away.
    const near_ = at === undefined || real(name) ? undefined : /^\\[a-zA-Z]+\*?\{([^{}]*)\}/.exec(c.slice(at))?.[1], short = near_ === undefined ? '' : /^(en|ed|nd)$/.test(name) && s.envs.some((e) => e.name === near_ && e.at < at!) ? 'end' : /^(re|rf|ef)$/.test(name) && ctx.labels.some((l) => l.key === near_) ? 'ref' : ''
    if (short) return help(`LaTeX doesn’t know the command \\${name}`, 'It’s probably a spelling mistake. Commands have to match exactly, including capital letters.', [swap(short)], at)
    if (name === 'chapter') return help('This kind of document doesn’t have chapters', 'Only the longer kinds, report and book, have \\chapter. In an article, the biggest heading is \\section.', [swap('section')], at)
    if (ctx.macros?.includes(cmd) && !MATHS.includes(name) && !TEXT.includes(name)) return help(`\\${name} is used before it’s made`, 'Your project does make this command, but further down, or in a file LaTeX couldn’t finish reading. Whatever makes it has to come before the first place it’s used.', [], at)
    const pk = PACKAGE.get(name)
    if (pk && !/^\\?@/.test(name)) {
      const bibs = ctx.files.filter((f) => /\.bib$/.test(f)), line = pk === 'biblatex' ? (bibs.length === 1 ? `\\usepackage[backend=biber, style=numeric, sorting=none]{biblatex}\n\\addbibresource{${relative(bibs[0], ctx.root)}}` : undefined) : loads(pk, ctx.packages, all_)
      if (loaded(pk)) return help(`LaTeX doesn’t know \\${name} here`, `\\${name} comes from the ${pk} package. Your document loads it now, so this should clear up with the next build. If it doesn’t, check that \\usepackage{${pk}} is above the first place it’s used.`, [], at)
      return help(`\\${name} needs the ${pk} package`, `The command is fine, but it comes from an add-on called a package, and your document doesn’t load it yet.`, [line ? add(pk, line) : undefined], at)
    }
    if (!/^[a-zA-Z]+$/.test(name)) return help(name.includes('@') ? 'LaTeX got confused by this line' : `LaTeX doesn’t know the command \\${name}`, name.includes('@') ? LOOK : `A \\ starts a command, and there isn’t one called \\${name}. To print a backslash, write \\textbackslash.`, [!name.includes('@') && all.length ? fix('Take out the \\', all.map(([a]): Rep => [a, a + 1, ''])) : undefined], at)
    const bits = loaded('siunitx') ? name.match(new RegExp([...UNITS].sort((a, b) => b.length - a.length).join('|'), 'g')) ?? [] : []
    if (bits.length > 1 && bits.join('') === name) return help(`\\${name} has to be split up`, 'In siunitx, each part of a unit is its own command, so kilometres per second is \\kilo\\metre\\per\\second.', [swap(bits.join('\\'))], at)
    const own = (ctx.macros ?? []).map((m) => m.replace(/^\\/, '')), known = new Set([...TEXT, ...MATHS, ...own, ...(loaded('siunitx') ? UNITS : [])]), list = [...known, ...PACKAGE.keys()]
    // In a list, a command that begins a line is nearly always \item. And \Delat is \Delta, not \delta, which means something else.
    const point = at !== undefined && !source.slice(startOf(source, at), at).trim() && /^\\\w+[ \t[]/.test(c.slice(at)) && name.length > 2 && distance(name.toLowerCase(), 'item') === 1 && s.toks.some((t) => t.at === at && t.e && LISTS.test(t.e.name))
    const close = point ? ['item'] : nearest(name, list, (x) => (x[0] !== name[0] && x[0].toLowerCase() === name[0].toLowerCase() ? 0.3 : 0) + (known.has(x) ? 0 : 0.4) + (own.includes(x) ? -0.1 : 0) + (isMaths(x) === !!inMaths || (!isMaths(x) && own.includes(x)) ? 0 : 0.5)).filter((x) => inMaths || name.length > 2 || !isMaths(x)) // In a sentence, \re isn’t likely to be \Re.
    // A symbol run together with the next letter, like \alphax or \itemFirst.
    const pair = [...MATHS, ...TEXT].filter((x) => x.length > 1 && name.startsWith(x) && (MATHS.includes(name.slice(x.length)) || (x.length > 3 && name.length - x.length > 3 && TEXT.includes(name.slice(x.length)))) && name.length > x.length).sort((a, b) => b.length - a.length)[0], glued = [...SYMBOLS, 'item', 'quad'].filter((x) => name.startsWith(x) && x.length > 2).sort((a, b) => b.length - a.length)[0], split = glued && (inMaths ? name.length - glued.length < 3 : glued === 'item') && fix(`Put a space after \\${glued}`, every(name, `\\${glued} ${name.slice(glued.length)}`))
    if (pair) return help(`\\${name} is two commands stuck together`, `It should be \\${pair} and \\${name.slice(pair.length)}. Each one starts with its own backslash.`, [swap(`${pair}\\${name.slice(pair.length)}`)], at)
    const swaps = close.filter((x) => !split || (distance(x, name) < 2 && x !== glued)).map((x) => { const p = known.has(x) ? undefined : PACKAGE.get(x), put = p && !loaded(p) && (p !== 'biblatex') ? add(p) : undefined; return p && !loaded(p) && !put ? undefined : swap(x, put ? { package: p, line: put.line } : undefined) })
    const slip = close.some((x) => x !== glued && ((x.length > name.length && distance(x, name) === x.length - name.length) || (x.length === name.length && [...x].sort().join('') === [...name].sort().join('')))), fixes = split ? (slip ? [...swaps, split] : [split, ...swaps]) : swaps
    return help(`LaTeX doesn’t know the command \\${name}`, close.length || split ? 'It’s probably a spelling mistake. Commands have to match exactly, including capital letters.' : 'Check the spelling, including capital letters. If you copied this from somewhere else, it may be a shortcut from that document, or need a package that yours doesn’t load.', fixes, at)
  }
  const environment = (n: string): Help => {
    const own = [...(main ?? '').matchAll(/\\(?:newtheorem|newenvironment|newtcolorbox|NewDocumentEnvironment)\*?\s*\{([^}]*)\}/g)].map((m) => m[1]), at = s.envs.find((e) => e.name === n && e.at >= from)?.at ?? s.envs.find((e) => e.name === n)?.at, pk = ENVS.get(n), th = THEOREM[n.replace('*', '')]
    if (pk) return loaded(pk) ? help(`LaTeX doesn’t know ${n} here`, `It comes from the ${pk} package. Your document loads it now, so this should clear up with the next build.`, [], at) : help(`${n} needs the ${pk} package`, `\\begin{${n}} comes from an add-on called a package, and your document doesn’t load it yet.`, [add(pk)], at)
    if (th && n === n.replace('*', '')) return help(`LaTeX doesn’t know what ${/^[aeiou]/.test(n) ? 'an' : 'a'} ${n} is yet`, 'You choose which kinds of numbered statement a document has, by naming each one at the top.', [top(`Set up ${n} at the top`, `\\newtheorem{${n}}{${th}}`)], at)
    const close = nearest(n, [...PLAIN, ...ENVS.keys(), ...own], (x) => (PLAIN.includes(x) || own.includes(x) ? 0 : 0.3))
    return help(`LaTeX doesn’t know ${q(n)}`, close.length ? 'It’s probably a spelling mistake. The name has to match exactly, both after \\begin and after \\end.' : 'Check the spelling. If you copied this from somewhere else, it may need a package that your document doesn’t load.', close.map((x) => {
      const p = PLAIN.includes(x) || own.includes(x) ? undefined : ENVS.get(x), put = p ? add(p) : undefined
      return p && !loaded(p) && !put ? undefined : fix(`Change it to ${x}`, [...c.matchAll(new RegExp(`\\\\(begin|end)\\{${esc(n)}\\}`, 'g'))].map((m): Rep => [m.index, m.index + m[0].length, `\\${m[1]}{${x}}`]), put ? { package: p, line: put.line } : {})
    }), at)
  }
  const missing = (f: string): Help => {
    const ext = /\.(\w+)$/.exec(f)?.[1].toLowerCase() ?? '', stem = f.replace(/\.\w+$/, ''), pkg = /^(sty|cls)$/.test(ext)
    const uses = [...(pkg ? main ?? c : c).matchAll(pkg ? /\\(usepackage|RequirePackage|documentclass|LoadClass)\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g : /\\(input|include|includegraphics|subfile|lstinputlisting|includepdf|bibliography|addbibresource)\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g)]
      .map((m) => ({ cmd: m[1], at: m.index + m[0].length - 1 - m[2].length, text: m[2] })).flatMap((u) => { const i = (',' + u.text + ',').replace(/\s/g, (x) => x).search(new RegExp(`,\\s*${esc(stem)}(\\.\\w+)?\\s*,`)); return i < 0 ? [] : [{ ...u, at: u.at + i + /^\s*/.exec(u.text.slice(i))![0].length }] })
    const u = uses.find((x) => pkg || x.at >= from) ?? uses[0], file = pkg ? ctx.root : d.file, src = pkg ? main ?? source : source, size = u ? /^[^,}]*/.exec(src.slice(u.at))![0].trimEnd().length : 0, at = u ? { file, line: spot(src, u.at)[0] } : undefined
    const cut = u ? undefined : opener()
    if (cut) return cut
    const to_ = (x: string) => (u ? fix(`Change it to ${x}`, [[u.at, u.at + size, x]], {}, file, src) : undefined)
    if (pkg) {
      const real = (ext === 'cls' ? CLASSES : PACKAGES).includes(stem), close = real ? [] : nearest(stem, ext === 'cls' ? CLASSES : PACKAGES)
      return help(close.length ? `There’s no ${ext === 'cls' ? 'document type' : 'package'} called ${q(stem)}` : `${f} isn’t installed`, close.length ? 'It’s probably a spelling mistake in the name.' : `Your document asks for ${q(stem)}, and it isn’t on this computer. Check the spelling. If it came with a template, put ${f} in the same folder as your document.`, [...close.map(to_), close.length ? undefined : { label: 'Install it', setup: f }], at)
    }
    const pic = u ? u.cmd === 'includegraphics' : /^(png|jpe?g|pdf|eps|gif|svg|webp)$/.test(ext), want = pic ? /\.(png|jpe?g|pdf)$/i : u?.cmd === 'bibliography' || u?.cmd === 'addbibresource' || ext === 'bib' ? /\.bib$/i : u?.cmd === 'lstinputlisting' ? /./ : /\.tex$/i
    const name = (p: string) => p.split('/').pop()!.replace(/\.\w+$/, ''), flat = (x: string) => x.toLowerCase().replace(/[\s_-]/g, ''), list = ctx.files.filter((p) => want.test(p) && p !== d.file && p !== ctx.root), same = list.filter((p) => flat(name(p)) === flat(name(f)))
    const close = same.length ? same.slice(0, 2) : nearest(name(f), list.map(name)).flatMap((n) => list.filter((p) => name(p) === n)).slice(0, 2), odd = ctx.files.find((p) => flat(name(p)) === flat(name(f)) && /\.(svg|webp|gif|heic|tiff?|bmp)$/i.test(p))
    return help(`There’s no ${pic ? 'picture' : 'file'} called ${q(f)}`, odd && !same.length ? `Your project has ${q(odd)}, but LaTeX can only show PNG, JPEG and PDF pictures. Save a copy as one of those and use that instead.` : close.length ? 'The name has to match exactly, including capital letters and any folder it’s in.' : `Nothing in your project has that name. ${pic ? 'Add the picture to the project, or' : 'Add the file, or'} check the spelling.`,
      close.map((p) => to_(pic || /^(lstinputlisting|addbibresource)$/.test(u?.cmd ?? '') ? relative(p, ctx.root) : relative(p, ctx.root).replace(/\.(tex|bib)$/i, (e) => (size && src.slice(u!.at, u!.at + size).endsWith(e) ? e : '')))), at)
  }
  const unknownKey = (kind: 'label' | 'source', key: string): Help => {
    const list = kind === 'label' ? ctx.labels : ctx.cites, re = kind === 'label' ? /\\(?:eq|page|auto|name|[cC]|v)?ref\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/g : /\\[A-Za-z]*cite[A-Za-z]*\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/g, hits: Rep[] = []
    for (const m of c.matchAll(re)) { let o = m.index + m[0].length - 1 - m[1].length; for (const k of m[1].split(',')) { const a = o + /^\s*/.exec(k)![0].length; if (k.trim() === key) hits.push([a, a + key.length, '']); o += k.length + 1 } }
    const at = hits.find((h) => h[0] >= from)?.[0] ?? hits[0]?.[0], tail = (x: string) => x.replace(/^.*:/, '').toLowerCase().replace(/[\s_-]/g, '')
    if (list.some((l) => l.key === key)) return help(kind === 'label' ? `The reference to ${q(key)} isn’t ready yet` : `The citation ${q(key)} isn’t ready yet`, 'It’s in your document, so this should clear up when Photon finishes the next full build.', [], at)
    const keys = list.map((l) => l.key), same = keys.filter((k) => tail(k) === tail(key) && tail(key)), close = same.length ? same.slice(0, 2) : nearest(key, keys)
    return kind === 'label' ? help(`Nothing is labelled ${q(key)}`, `A reference shows ?? until something has the same name in a \\label. ${close.length ? 'There’s a label with a very similar name.' : 'Check the spelling, or add \\label{' + key + '} to the thing you mean.'}`, close.map((k) => fix(`Change it to ${k}${places(hits.length)}`, hits.map(([a, b]): Rep => [a, b, k]))), at)
      : help(`${q(key)} isn’t in your list of sources`, close.length ? 'There’s a source with a very similar name.' : `Every source you cite needs an entry with the same name in your .bib file. ${list.length ? 'Check the spelling, or add the source.' : 'Your document has no sources yet.'}`, close.map((k) => fix(`Change it to ${k}${places(hits.length)}`, hits.map(([a, b]): Rep => [a, b, k]))), at)
  }
  const twice = (key: string): Help => {
    const all = ctx.labels.filter((l) => l.key === key), last = all.at(-1), src = last && (last.file === d.file ? source : ctx.texts?.[last.file]), keys = new Set(ctx.labels.map((l) => l.key))
    let n = 2; while (keys.has(`${key}-${n}`)) n++
    const hit = src ? [...mask(src).c.matchAll(/\\label\s*\{([^{}]*)\}/g)].filter((m) => m[1] === key).at(-1) : undefined, a = hit ? hit.index + hit[0].length - 1 - key.length : -1, twins = src === source ? [...c.matchAll(/\\label\s*\{([^{}]*)\}/g)].filter((m) => m[1] === key).length : all.length
    return help(`Two things are labelled ${q(key)}`, 'Each label has to be different, or LaTeX can’t tell which one you’re referring to. This often happens after copying and pasting. References to this name will point to the first one once the second is renamed.', [all.length > 1 && twins > 1 && hit ? fix(`Rename the second one to ${key}-${n}`, [[a, a + key.length, `${key}-${n}`]], {}, last!.file, src) : undefined], hit && last ? { file: last.file, line: spot(src!, a)[0] } : undefined)
  }
  const clash = (p: string): Help => {
    const why = 'The same package is being loaded twice with different settings, and LaTeX only takes the first. Some packages also load others, so the first time may not be one you typed.'
    if (main === undefined) return help(`The ${p} package is loaded twice`, why)
    const m = scan(main), uses = [...m.c.slice(0, m.begin < 0 ? undefined : m.begin).matchAll(/\\usepackage\s*(?:\[([^\]]*)\])?\s*\{([^{}]*)\}[ \t]*\n?/g)].filter((x) => x[2].split(',').some((n) => n.trim() === p)), cls = m.c.search(/\\documentclass/), at = uses.at(-1) && { file: ctx.root, line: spot(main, uses.at(-1)!.index)[0] }
    const opts = (x: RegExpMatchArray) => (x[1] ?? '').split(/,(?![^{]*\})/).map((o) => o.trim()).filter(Boolean), alone = (x: RegExpMatchArray) => !x[2].includes(',')
    if (uses.length > 1 && uses.every(alone)) return help(`The ${p} package is loaded twice`, why, [fix('Load it once, with all the settings', uses.map((x, i): Rep => (i ? [x.index, x.index + x[0].length, ''] : [x.index, x.index + x[0].length, `\\usepackage${((o) => (o.length ? `[${o.join(', ')}]` : ''))([...new Set(uses.flatMap(opts))])}{${p}}${x[0].endsWith('\n') ? '\n' : ''}`])), {}, ctx.root, main)], at)
    if (uses.length !== 1 || !alone(uses[0]) || !opts(uses[0]).length || cls < 0) return help(`The ${p} package is loaded twice`, why, [], at)
    const x = uses[0]
    return help(`The ${p} package is loaded twice`, why, [fix('Pass the settings on at the very top', [[cls, cls, `\\PassOptionsToPackage{${opts(x).join(', ')}}{${p}}\n`], [x.index, x.index + x[0].length, `\\usepackage{${p}}${x[0].endsWith('\n') ? '\n' : ''}`]], {}, ctx.root, main)], at)
  }
  const late = (): Help | undefined => {
    const m = [...c.slice(from, to).matchAll(/\\([a-zA-Z]+)\*?/g)].find((x) => /^(usepackage|RequirePackage|DeclareMathOperator|addbibresource|documentclass|PassOptionsToPackage|geometry)$/.test(x[1]))
    if (!m) return
    const a = from + m.index
    if (m[1] === 'documentclass') return help('\\documentclass can only be used once', 'It has to be the very first command of the main file. A file that’s brought in with \\input shouldn’t have one, or its own \\begin{document}.', [], a)
    const n = m[1] === 'DeclareMathOperator' || m[1] === 'PassOptionsToPackage' ? 2 : 1; let b = a + m[0].length
    for (let i = 0; i < n; i++) { const o = /^\s*(\[[^\]]*\])?\s*/.exec(c.slice(b))![0], g = group(c, b + o.length); if (!g) return; b = g[1] }
    const begin = main === undefined ? -1 : scan(main).begin, line = source.slice(a, b), l = startOf(source, a), whole = !source.slice(l, a).trim() && /^[ \t]*(\n|$)/.test(source.slice(b)), cut: Rep = whole ? [l, b + /^[ \t]*\n?/.exec(source.slice(b))![0].length, ''] : [a, b, ''], where = `\\${m[1]} only works at the top of the document`, why = 'Packages and settings go above \\begin{document}, and your writing goes below it.'
    if (begin < 0) return help(where, why, [], a)
    const put: Rep = [begin, begin, line + '\n'], move = d.file === ctx.root ? fix('Move it to the top', [put, cut]) : { label: 'Move it to the top', edits: [...edits(ctx.root, main!, [put]), ...edits(d.file, source, [cut])], show: preview(source, [cut]) }
    return help(where, why, [move], a)
  }
  /** \\newcommand{R}{…} or \\setlength{parindent}{…}, where the name needs its backslash. */
  const nameless = (): Help | undefined => {
    const k = /(\\(?:(?:re)?newcommand|DeclareMathOperator|setlength|addtolength)\*?\{)([A-Za-z]+)\}/.exec(c.slice(from, to)), a = k ? from + k.index + k[1].length : 0
    return k ? help(`${k[2]} needs a \\ in front of it`, `${k[1].slice(0, -1)} works on a command, and the names of commands start with \\.`, [fix(`Write \\${k[2]}`, [[a, a, '\\']])], a) : undefined
  }
  const start = (): Help => {
    const word = /^\s*([A-Za-z]{4,})\s*$/.exec(lines[lineAt - 1])?.[1], slash = d.file === ctx.root ? bare(0) ?? nameless() ?? opener() : undefined
    if (slash) return slash
    if (word && real(word) && !ARGS.has(word)) { const a = from + lines[lineAt - 1].indexOf(word); return help(`${word} needs a \\ in front of it`, `Commands start with a backslash, \\. Without it, LaTeX just prints the word ${word}.`, [fix(`Write \\${word}`, [[a, a, '\\']])], a) }
    const src = main ?? source, m = scan(src), file = main === undefined ? d.file : ctx.root, why = 'A LaTeX document has two parts. Settings go above \\begin{document}, and everything you want printed goes below it.'
    if (m.begin < 0) { // It goes above the first thing that prints.
      const first = /^[ \t]*(?:\\(?:maketitle|tableofcontents|(?:sub)*section|chapter|part|begin|noindent|centering|includegraphics|input|item)\b|[^\\%\s{}[\]])/m.exec(c.slice(/\\documentclass[^\n]*\n?/.exec(c)?.[0].length ?? 0)), a = first ? Math.min(from, first.index + (/\\documentclass[^\n]*\n?/.exec(c)?.[0].length ?? 0)) : from
      return help('\\begin{document} is missing', why, [d.file === file && /^\s*\\documentclass/.test(c) ? fix('Add \\begin{document}', [[a, a, '\\begin{document}\n']]) : undefined], a)
    }
    if (d.file !== file) return help('There’s text above \\begin{document}', why)
    const l = lines[lineAt - 1], bit = /^(\s*\\\w+\*?(?:\[[^\]]*\])?(?:\{[^{}]*\})+)[ \t]*([^\s\\{}%]{1,2})[ \t]*$/.exec(l), next = m.begin + /^\\begin\s*\{document\}[ \t]*\n?/.exec(c.slice(m.begin))![0].length
    return help('There’s text above \\begin{document}', `${why} ${bit ? 'Something extra has been typed at the end of this line.' : ''}`.trim(), [from >= m.begin ? undefined : bit ? fix(`Take out the ${q(bit[2])}`, [[from + bit[1].length, to, '']]) : l.trim() && (!/[\\{}%$&#]/.test(l) || /^\s*\\(?:chapter|(?:sub)*section)\*?\{[^{}%#]*\}(?:\s*\\label\{[^{}]*\})?\s*$/.test(l)) ? fix('Move this line below \\begin{document}', [[from, Math.min(source.length, to + 1), ''], [next, next, l + '\n']]) : undefined])
  }
  const character = (): Help => {
    const code = /\(U\+([0-9A-F]+)\)/.exec(raw)?.[1], ch = code ? String.fromCodePoint(parseInt(code, 16)) : '', hits: number[] = []
    for (let i = ch ? c.indexOf(ch) : -1; i >= 0; i = c.indexOf(ch, i + ch.length)) hits.push(i)
    const near_ = hits.find((h) => h >= from) ?? hits[0], inMaths = (at: number) => s.maths.some((m) => m.from <= at && Math.max(m.to, m.lost) > at) && !/\\(text|mbox|textrm|textbf)\{[^{}]*$/.test(c.slice(Math.max(0, at - 200), at)), many = places(hits.length)
    const put = (f: (at: number) => string) => hits.map((a): Rep => [a, a + ch.length, f(a)]), greek = (a: number) => !inMaths(a) && (/\p{Script=Greek}*$/u.exec(c.slice(Math.max(0, a - 20), a))![0] + /^\p{Script=Greek}*/u.exec(c.slice(a, a + 20))![0]).length > 2
    /** What to write for a character, which depends on whether it's in the middle of some maths. */
    const tex = (x: string, a: number): string | undefined => {
      const m = inMaths(a), w = (t: string) => (m ? t + (/[A-Za-z]$/.test(t) && /[A-Za-z]/.test(c[a + x.length] ?? '') ? ' ' : '') : `$${t}$`)
      return UNSEEN.test(x) ? '' : SPACES.test(x) ? ' ' : x in BOARD ? w(`\\mathbb{${BOARD[x]}}`) : x in OTHER ? (m || !/[−◦′″‴]/.test(x) ? OTHER[x] : `$${OTHER[x]}$`) : x in CHARS ? w(`\\${CHARS[x]}`) : undefined
    }
    const small = (x?: string) => [RAISED, LOWERED].flatMap((set) => [...c.matchAll(new RegExp(`[${esc(Object.keys(set).join(''))}]+`, 'gu'))].filter((m) => (x ? m[0].includes(x) : /[^¹²³]/.test(m[0]))).map((m): Rep => { const t = [...m[0]].map((k) => set[k]).join(''), y = `${set === RAISED ? '^' : '_'}${t.length > 1 ? `{${t}}` : t}`; return [m.index, m.index + m[0].length, inMaths(m.index) ? y : `$${y}$`] }))
    const needs = (x: string) => ((x in BOARD || AMS.has(CHARS[x])) && !loaded('amssymb') ? { package: 'amssymb', line: '\\usepackage{amssymb}' } : {})
    // Copied text tends to bring several of these at once.
    const rest = [...c.matchAll(/[^\x00-\x7f]/gu)].filter((m) => !(m[0] in RAISED || m[0] in LOWERED) && !greek(m.index) && (inMaths(m.index) || !FINE.test(m[0]))).flatMap((m): [string, Rep][] => { const t = tex(m[0], m.index); return t === undefined ? [] : [[m[0], [m.index, m.index + m[0].length, t]]] }), kinds = new Set([...rest.map((x) => x[0]), ...(small().length ? ['small'] : [])])
    const sweep = kinds.size > 1 ? fix(`Change every character like this (${rest.length + small().length} places)`, [...rest.map((x) => x[1]), ...small()], needs([...kinds].find((x) => x in BOARD || AMS.has(CHARS[x])) ?? '')) : undefined
    const title = `LaTeX can’t print the character ${q(ch)}`, why = 'It isn’t in the fonts LaTeX normally uses. This is common in text copied from a website, a PDF or Word.'
    if (!ch) return help('LaTeX can’t read a character here', 'This file isn’t saved as UTF-8, the standard way of storing text. Open it in the program it came from and save it again as UTF-8, or retype any accented letters on this line.')
    if (UNSEEN.test(ch)) return help('There’s an invisible character here', 'It takes up no space, so you can’t see it, but LaTeX trips over it. It usually arrives with text copied from a website or a chat.', [fix(hits.length > 1 ? `Take out all ${hits.length} of them` : 'Take it out', put(() => '')), sweep], near_)
    if (SPACES.test(ch)) return help('There’s an unusual kind of space here', 'It looks like an ordinary space, but LaTeX doesn’t know it. It usually arrives with copied text.', [fix(`Use an ordinary space${many}`, put(() => ' ')), sweep], near_)
    if (/\p{M}/u.test(ch)) {
      const reps = [...c.matchAll(/(\p{L})(\p{M})/gu)].map((m): Rep => [m.index, m.index + m[0].length, (m[1].replace('ı', 'i').replace('ȷ', 'j') + m[2]).normalize('NFC')]).filter((x) => [...x[2]].length === 1)
      return help('An accent is stored separately from its letter', 'The letter and its accent look like one character but are saved as two, which LaTeX can’t print. Some Macs and PDFs do this when you copy.', [fix(reps.length > 1 ? 'Join each accent to its letter' : 'Join the accent to its letter', reps)], near_)
    }
    if (ch in RAISED || ch in LOWERED) { const reps = small(ch); return help(title, 'LaTeX makes small raised and lowered numbers with ^ and _ in maths, rather than with special characters.', [fix(`Write it as ${(reps[0]?.[2] ?? '').replace(/\$/g, '')}${reps.length > 1 ? ', and the others like it' : ''}`, reps), sweep], near_) }
    const say = near_ === undefined || greek(near_) ? undefined : tex(ch, near_)
    if (say) return help(title, ch in CHARS || ch in BOARD ? `${why} There’s a command for it instead.` : why, [fix(`Write it as ${say.replace(/^\$(.*)\$$/, '$1').trim()}${many}`, put((a) => tex(ch, a)!).filter((x) => !greek(x[0])), needs(ch)), sweep], near_)
    if (/\p{Extended_Pictographic}/u.test(ch)) return help('LaTeX can’t print emoji', 'The fonts LaTeX uses don’t have them. Use words, or a small picture, instead.', [fix(`Take out the ${ch}${many}`, put(() => ''))], near_)
    return help(title, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Devanagari}\p{Script=Thai}]/u.test(ch) ? 'This alphabet needs a font that your document doesn’t load. Writing in it takes some extra set-up at the top of the document.' : why, [], near_)
  }
  const sources = (): Help => {
    const bibs = Object.entries(ctx.texts ?? {}).filter(([f]) => /\.bib$/.test(f)), found = bibs.flatMap(([f, t]) => { const r = unescaped(t); return r.length ? [{ f, t, r }] : [] })[0], marks = found && [...new Set(found.r.map((r) => r[2]))].join(' ')
    return help('One of your sources can’t be printed', `LaTeX stopped while setting your list of sources, so the mistake is in your .bib file. ${found ? `A few characters there need a \\ in front of them.` : 'Look for a missing } or an odd character in the entry you changed last.'}`, [found && fix(`Write ${marks} in ${found.f.split('/').pop()}`, found.r, {}, found.f, found.t)], found && { file: found.f, line: spot(found.t, found.r[0][0])[0] })
  }
  const colour = (n: string): Help => {
    const dv = DVIPS.includes(n), made = [...(main ?? '').matchAll(/\\(?:definecolor|colorlet)\s*\{([^}]*)\}/g)].map((m) => m[1]), close = dv ? [] : nearest(n, [...COLOURS, ...made]), hits = [...c.matchAll(new RegExp(`(?<=[{=,!\\s])${esc(n)}(?=[},!\\]\\s])`, 'g'))].map((m) => m.index), at = hits.find((h) => h >= from) ?? hits[0]
    const m = main === undefined ? undefined : /^([^%\n]*\\usepackage)\s*(?:\[([^\]]*)\])?\{xcolor\}/m.exec(main), cls = main === undefined ? -1 : scan(main).c.search(/\\documentclass/)
    const names = m ? fix('Load the extra colour names', [[m.index + m[1].length, m.index + m[0].length, `[${m[2]?.trim() ? `${m[2].trim()}, ` : ''}dvipsnames]{xcolor}`]], {}, ctx.root, main) : cls >= 0 ? fix('Load the extra colour names', [[cls, cls, '\\PassOptionsToPackage{dvipsnames}{xcolor}\n']], {}, ctx.root, main) : undefined
    const first = at !== undefined && COLOURS.find((x) => n.startsWith(x)), cut = first ? at! + first.length : 0
    if (first && faults(read(source.slice(0, cut) + '}' + source.slice(cut))) < faults(s)) return help('A closing brace } is missing', `The { after \\color or \\textcolor is closed too late, so LaTeX takes ${q(n)} as the name of a colour.`, [fix(`Add } after ${q(first)}`, [[cut, cut, '}']])], at)
    return help(`There’s no colour called ${q(n)}`, dv ? `${n} is one of 68 extra colours that have to be switched on with the word dvipsnames.` : close.length ? 'It’s probably a spelling mistake in the name.' : 'The everyday names, such as red, blue, teal and orange, always work. You can make your own with \\definecolor.', dv ? [names] : close.map((x) => fix(`Change it to ${x}${places(hits.length)}`, hits.map((a): Rep => [a, a + n.length, x]))), at)
  }
  const twoScripts = (up: boolean): Help => {
    const k = up ? '^' : '_', t = s.toks.filter((x) => x.k === k && x.m && x.at < Math.max(pos, from + 1) && x.at >= from).at(-1), title = up ? 'There are two powers on the same thing' : 'There are two subscripts on the same thing', why = `LaTeX can’t tell whether ${up ? 'x^2^3' : 'x_1_2'} means ${up ? 'x to the power of 2³, or x² all to the power of 3' : 'one thing below another, or two things side by side'}. Braces make it clear.`
    const atom = (i: number): number => { const g = c[i] === '{' ? group(c, i) : undefined; return g ? g[1] : i + (/^(\\[a-zA-Z]+|\\?[\s\S])/.exec(c.slice(i))?.[0].length ?? 1) }, inner_ = (a: number, b: number) => (source[a] === '{' ? source.slice(a + 1, b - 1) : source.slice(a, b))
    const quote = up && /^'/.test(c.slice(pos - 1)) ? pos - 1 : -1
    if (quote > 0) { const p = s.toks.filter((x) => x.k === k && x.at < quote).at(-1); if (p && atom(p.end) === quote) return help(title, 'A dash like the one in f′ counts as a power too, so it has to come before any other power.', [fix('Put the dash first', [[p.at, p.at, "'"], [quote, quote + 1, '']])], quote) }
    const p = t && s.toks.filter((x) => x.k === k && x.at < t.at).at(-1)
    if (!t || !p || atom(p.end) !== t.at) return help(title, why)
    const e = atom(t.end), base = /(\\[a-zA-Z]+|[A-Za-z0-9])$/.exec(tail(c, p.at))?.[0], one = inner_(p.end, t.at), two = inner_(t.end, e)
    return help(title, why, [fix(`Write ${k}{${one}${k}${two}}`, [[p.end, e, `{${one}${k}${source.slice(t.end, e)}}`]]), up ? (base ? fix(`Write {${base}^${one}}^${two}`, [[p.at - base.length, t.at, `{${source.slice(p.at - base.length, t.at)}}`]]) : undefined) : fix(`Write _{${one},${two}}`, [[p.end, e, `{${one},${two}}`]])], t.at)
  }
  const length = (): Help => {
    const re = /\\(?:vspace|hspace|vskip|hskip|setlength|addtolength|rule|parbox|raisebox|linespread)\*?\s*(?:\[[^\]]*\]|\{\\\w+\}|\s*\\\w+\s*(?=\{))*\{([^{}]*)\}|\b(?:width|height|margin|top|bottom|left|right|sep)\s*=\s*([^,\]}]*)/g, title = 'A length needs a number and a unit', why = 'Write lengths with a unit straight after the number, such as 2cm, 5mm or 0.5\\textwidth.'
  const w = /(?<=[\d.=])(text|line|column|paper)(width|height)\b/.exec(c.slice(from, to))
    if (w) return help(`${w[0]} needs a \\ in front of it`, `Commands start with a backslash, \\. Here it should be \\${w[0]}.`, [fix(`Write \\${w[0]}`, [[from + w.index, from + w.index, '\\']])], from + w.index)
    const WORDS: Record<string, string> = { inch: 'in', inches: 'in', inche: 'in', cms: 'cm', mms: 'mm', centimetres: 'cm', centimeters: 'cm', millimetres: 'mm', points: 'pt', pts: 'pt', pixels: 'bp', px: 'bp' }
    for (const m of c.slice(from, to).matchAll(re)) {
      const v = m[1] ?? m[2], n = /^\s*(-?[\d.]*\d)\s*([A-Za-z]*)\s*$/.exec(v), a = from + m.index + m[0].length - v.length - (m[1] !== undefined ? 1 : 0)
      if (!n || /^(cm|mm|in|pt|em|ex|pc|bp|sp|dd|cc|mu)$/.test(n[2])) continue
      const put = (u: string) => fix(`Write ${n[1]}${u}`, [[a, a + v.length, `${n[1]}${u}`]])
      return help(title, why, WORDS[n[2].toLowerCase()] ? [put(WORDS[n[2].toLowerCase()])] : n[2] ? [] : [put('cm'), put('pt')], a)
    }
    // \alph, \roman and so on want a counter, so in maths they’re nearly always a slip.
    const al = /\\alph(?![a-zA-Z]|\s*\{)/.exec(c.slice(from, to))
    if (al) return help('\\alph isn’t the letter alpha', '\\alph turns a counter into a letter. The Greek letter is \\alpha.', [fix('Change \\alph to \\alpha', every('alph', '\\alpha').filter((x) => x[0] >= from && x[0] <= to))], from + al.index)
    return bare(0) ?? square() ?? opener() ?? help(title, why)
  }
  const colspec = (): Help => {
    const cut = opener()
    if (cut) return cut
    const e = s.envs.filter((x) => GRID.test(x.name) && x.at <= to).sort((a, b) => b.at - a.at)[0], sp = e && spec(e), title = 'The table’s columns aren’t set up properly', why = 'Straight after \\begin{tabular} comes one letter for each column, in braces: l for left, c for centred, r for right.'
    if (!e) return help(title, why)
    if (!sp || /[&\\]/.test(sp.text.replace(/[pmb@!><]\{[^{}]*\}/g, ''))) { const n = Math.max(1, ...rows(e).map((r) => r.cells)); return help('The table doesn’t say how many columns it has', why, [e.name === 'tabular' && !sp ? fix(`Add {${'l'.repeat(n)}} for ${n} column${n > 1 ? 's' : ''}`, [[e.from, e.from, `{${'l'.repeat(n)}}`]]) : undefined], e.at) }
    const bad = sp.text.replace(/[pmb@!><]\{[^{}]*\}|\*\{\d+\}/g, (x) => ' '.repeat(x.length)), i = bad.search(/[^lcrpmb|\s{}XSCLR]/), x = /[XS]/.exec(bad)?.[0]
    if (i >= 0) return help(`${q(bad[i])} isn’t a kind of column`, why, ['l', 'c'].map((n) => fix(`Use ${n} instead`, [[sp.at + i, sp.at + i + 1, n]])), e.at)
    return help(title, x ? `An ${x} column needs the ${x === 'X' ? 'tabularx' : 'siunitx'} package${x === 'X' ? ', and \\begin{tabularx}{\\textwidth} in place of \\begin{tabular}' : ''}.` : why, [x === 'S' ? add('siunitx') : undefined], e.at)
  }
  const defined = (name: string, already: boolean): Help => {
    const re = new RegExp(`\\\\(newcommand|renewcommand)(\\*?)\\s*(?:\\{\\s*)?\\\\${name}(?![A-Za-z])`, 'g'), all = [...c.matchAll(re)], m = all.find((x) => x.index >= from - 1 && x[1] === (already ? 'newcommand' : 'renewcommand')) ?? all.find((x) => x[1] === (already ? 'newcommand' : 'renewcommand')), now = already ? 'renewcommand' : 'newcommand'
    return help(already ? `There’s already a command called \\${name}` : `There’s no \\${name} to change yet`, already ? '\\newcommand only makes brand new commands, so it can’t overwrite one by accident. Pick another name, or replace the old meaning on purpose with \\renewcommand.' : '\\renewcommand changes a command that exists. To make a new one, use \\newcommand.', [m ? fix(`Change it to \\${now}`, [[m.index, m.index + 1 + m[1].length, `\\${now}`]]) : undefined], m?.index)
  }
  const semicolon = (): Help => {
    const title = 'A drawing command doesn’t end with ;', why = 'Every line of a drawing, such as \\draw or \\node, has to finish with a semicolon.', m = [...c.slice(0, Math.max(from, pos - 1)).matchAll(/\\(draw|node|path|fill|filldraw|coordinate|shade|clip|addplot\+?|foreach)\b/g)].filter((x) => x.index < (here?.sure ? from + (/^\s*/.exec(lines[lineAt - 1])![0].length) : pos)).at(-1)
    const end = m ? c.slice(0, here?.sure ? from + /^\s*/.exec(lines[lineAt - 1])![0].length : pos).trimEnd().length : 0
    return help(title, why, [m && !/;/.test(c.slice(m.index, end)) ? fix('Add ; to the end of the line above', [[end, end, ';']]) : undefined], m?.index)
  }
  const nothing = (): Help => {
    const t = s.toks.filter((x) => x.k === 'br' && !x.m && x.at < Math.max(pos, from + 2) && x.at > from - 400).filter((x) => { const before = c.slice(0, x.at).trimEnd(), gap = c.slice(before.length, x.at); return /\n[ \t]*\n/.test(gap) || /\\(end|begin)\s*\{[^{}]*\}$|\\\\$|\\(centering|maketitle|newpage|clearpage|par)$/.test(before) || s.braces.some((b) => b.to === before.length - 1 && HEADS.test(b.by)) }).at(-1)
    const title = 'There’s no line for \\\\ to end', why = '\\\\ breaks a line of text in two, so it needs some text before it. To leave a gap between paragraphs, use a blank line, or \\vspace{1em} for a bigger one.'
    if (!t) return help(title, why)
    const l = startOf(source, t.at), e = lineEndRaw(source, t.at), whole = !source.slice(l, t.at).trim() && !source.slice(t.end, e).trim(), dup = /\n[ \t]*\n$/.test(source.slice(0, l)) && /^\n[ \t]*\n/.test(source.slice(e))
    return help(title, why, [fix('Take out the \\\\', [whole ? [l, Math.min(source.length, e + (dup ? 2 : 1)), ''] : [t.at, t.end + /^[ \t]*/.exec(source.slice(t.end))![0].length, '']])], t.at)
  }
  const captionOut = (): Help => {
    const left = s.strays.find((x) => /^(figure|table)/.test(x[2]) && x[0] > from && !s.toks.some((t) => /^(part|chapter|(sub)*section)$/.test(t.k) && t.at > from && t.at < x[0])), slash = bare(40) ?? (left ? orphan(left) : undefined)
    if (slash) return slash
    const t = s.toks.find((x) => x.k === 'caption' && x.at >= from && x.at <= to) ?? s.toks.find((x) => x.k === 'caption' && !x.e), a = t ? Math.max(0, ...s.toks.filter((x) => x.k === 'par' && x.at < t.at).map((x) => x.end)) : 0, b = t ? Math.min(c.length, ...s.toks.filter((x) => x.k === 'par' && x.at > t.at).map((x) => x.at)) : 0, bit = c.slice(a, b), kind = /\\includegraphics|\{tikzpicture\}/.test(bit) ? 'figure' : /\{(tabular|longtable)/.test(bit) ? 'table' : ''
    return help('\\caption only works inside a figure or table', 'LaTeX numbers captions by what they belong to, so a caption has to be between \\begin{figure} and \\end{figure}, or the same for a table.', [t && kind ? fix(`Use \\captionof{${kind}} here`, [[t.at, t.end, `\\captionof{${kind}}`]], loaded('caption') || loaded('subcaption') ? {} : { package: 'caption', line: '\\usepackage{caption}' }) : undefined], t?.at)
  }
  const delimiters = (): Help => {
    const x = s.delims.filter((k) => near(k[0], k[1], 0)).sort((a, b) => Math.abs(a[1] - pos) - Math.abs(b[1] - pos))[0], title = 'The maths signs don’t pair up', why = '\\( and \\) go around maths in a sentence, and \\[ and \\] around an equation on its own line. They have to come in pairs, and can’t go inside $ signs or each other.'
    const [pa, pb] = block(), cut = s.maths.find((k) => !k.env && k.lost >= 0 && k.at >= pa && k.at <= pb), open = brace(lostBraces.find((k) => near(k.at, k.lost, 0))) ?? unclosed(cut) ?? doubled()
    if (open) return open
    if (!x) return nested() ?? help(title, why)
    const [a, b, t, m] = x
    if (m && /[([]$/.test(t)) { const mate = s.delims.find((k) => k[0] > a && k[2] === (t === '\\(' ? '\\)' : '\\]')); return help(`${t} is inside maths already`, why, [fix(mate ? `Take out ${t} and ${mate[2]}` : `Take out ${t}`, [[a, b, ''], ...(mate ? [[mate[0], mate[1], ''] as Rep] : [])])], a) }
    const end = c.slice(0, a).trimEnd().length, r = t === '\\)' ? runAt(c, end - 1) : undefined
    return help(`${t} has no ${t === '\\)' ? '\\(' : '\\['} before it`, why, [r && r[1] === end ? fix(`Start the maths at ${q(source.slice(r[0], r[1]))}`, [[r[0], r[0], '\\(']]) : undefined, fix(`Take out ${t}`, [[a, b, '']])], a)
  }
  const delimiter = (): Help => {
    const [pa, pb] = block(), all = [...c.slice(from, to).matchAll(/\\(left|right|[bB]igg?[lr]?)\s*([{}<>])/g)], odd = [...s.lefts, ...s.pairs, ...s.pairs.map((x) => x.mate!), ...s.rights].find((x) => x.at >= pa && x.at <= pb && !/^([()[\]|/.<>{}]|\\([{}|]|[lr]?[vV]ert|[lr](angle|floor|ceil)|(up|down|Up|Down)arrow|backslash))$/.test(x.d))
    if (odd && !all.length) {
      const k = c.startsWith('\\left', odd.at), a = odd.at + (k ? 5 : 6), want = odd.mate ? (k ? BACK : MATE)[odd.mate.d] : undefined
      return help(`\\${k ? 'left' : 'right'} needs a bracket straight after it`, '\\left and \\right make a bracket grow to fit what’s between them, so each one has to be followed by the bracket it’s for.', [want ? fix(`Add the ${want}`, [[a, a, want]]) : undefined], odd.at)
    }
    return help('This bracket needs a \\ in front of it', 'On their own, { and } are invisible and only group things. To print a curly bracket in maths, write \\{ and \\}. After \\left and \\right, that gives brackets that grow.', [all.length ? fix('Write \\{ and \\}', all.filter((m) => /[{}]/.test(m[2])).map((m): Rep => [from + m.index + m[0].length - 1, from + m.index + m[0].length, `\\${m[2]}`])) : undefined], all.length ? from + all[0].index : undefined)
  }
  const option = (n: string): Help => {
    const close = nearest(n, LANGUAGES), m = main === undefined ? undefined : new RegExp(`\\\\usepackage\\s*\\[([^\\]]*\\b)?${n}\\b[^\\]]*\\]\\s*\\{babel\\}`).exec(mask(main).c), a = m ? m.index + m[0].indexOf(n, m[0].indexOf('[')) : 0
    return help(`babel doesn’t know the language ${q(n)}`, close.length ? 'It’s probably a spelling mistake.' : 'Check the spelling. Most languages use their English name in small letters, such as french or spanish.', [...close.map((x) => (m ? fix(`Change it to ${x}`, [[a, a + n.length, x]], {}, ctx.root, main) : undefined))], m ? { file: ctx.root, line: spot(main!, a)[0] } : undefined)
  }

  /** Something left open in one file is often only noticed in another, usually the main one. */
  const elsewhere = (): Help | undefined => {
    if (once) return
    const all = Object.entries(ctx.texts ?? {}).filter(([f]) => f !== d.file && /\.(tex|ltx)$/i.test(f)).map(([f, t]) => {
      const x = scan(t), at = Math.min(...[...x.braces.filter((b) => b.lost >= 0), ...x.envs.filter((e) => e.lost >= 0 && e.name !== 'document'), ...x.maths.filter((m) => m.lost >= 0 && !m.env)].map((k) => k.at), ...x.strays.map((k) => k[0]), ...x.extra.map((k) => k[0]))
      return at < Infinity || /^(File ended|Runaway)/.test(raw) ? look({ ...d, file: f, line: at < Infinity ? spot(t, at)[0] : 1, near: undefined, rest: undefined }, t, ctx, true) : undefined
    }).filter((h) => h !== undefined)
    return all.find((h) => h.fixes.length) ?? (d.follows ? all[0] : undefined)
  }
  // ----- which of these is it -----
  if (d.file === ctx.root && !/documentclass|documentstyle|\\doc\w*\s*[[{]/i.test(c) && !Object.entries(ctx.texts ?? {}).some(([f, t]) => f !== d.file && t.includes('\\documentclass')) && /normalsize|^Emergency stop|^Missing \\begin|^Undefined control|no legal \\end/.test(raw)) {
    const why = 'Every document starts with a line such as \\documentclass{article}, which says what kind it is, and everything you want printed goes between \\begin{document} and \\end{document}.', e = source.trimEnd().length
    if (s.begin >= 0) return help('\\documentclass is missing', why, [fix('Add \\documentclass{article} at the top', [[0, 0, '\\documentclass{article}\n']])], 0)
    if (!/\\usepackage/.test(c)) return help(source.trim() ? 'The lines every document needs are missing' : 'This document is empty', why, [fix('Add them', e ? [[0, 0, '\\documentclass{article}\n\\begin{document}\n'], [e, source.length, '\n\\end{document}\n']] : [[0, source.length, '\\documentclass{article}\n\\begin{document}\n\n\\end{document}\n']])], 0)
  }
  let m: RegExpExecArray | null
  if (d.inside?.endsWith('.bbl')) return sources()
  if (d.cmd || (m = /^Unknown command (\\\S+)/.exec(d.message))) { const cmd = d.cmd ?? m![1]; return command(cmd) }
  if (/^Undefined control sequence/.test(raw)) return help('LaTeX doesn’t know a command used here', 'Check the spelling of the commands on this line. One of them may come from a package that isn’t loaded.')
  if ((m = /Environment (\S+) undefined/.exec(raw))) return environment(m[1])
  if ((m = /File [`'‘"]([^'’"]+)['’"] not found/.exec(raw))) return missing(m[1])
  if (/Unicode character|Invalid UTF-8/.test(raw)) return character()
  if ((m = /Reference [`'‘]([^'’]+)['’].*undefined/.exec(raw))) return unknownKey('label', m[1])
  if ((m = /Citation [`'‘]([^'’]+)['’].*undefined/.exec(raw))) return unknownKey('source', m[1])
  if ((m = /Label [`'‘]([^'’]+)['’] multiply defined/.exec(raw))) return twice(m[1])
  if ((m = /Option clash for package (\S+?)\.?$/.exec(raw))) return clash(m[1])
  if ((m = /Undefined color [`'‘]([^'’]+)['’]/.exec(raw))) return colour(m[1])
  if ((m = /Unknown option ['`‘]([^'’]+)['’]/.exec(raw)) && /babel/.test(raw)) return option(m[1])
  if (/Unknown float option [`'‘]H/.test(raw)) return help('[H] needs the float package', 'H means “put it exactly here”. It’s the most useful setting for a figure, but it comes from an add-on called a package.', [add('float')])
  if (/Unknown float option/.test(raw)) { const h = square(...block()); if (h) return h }
  if (/^siunitx: /.test(d.message) || /siunitx/.test(raw)) { const h = opener() ?? bare(0) ?? brace(inBlock(lostBraces)); if (h) return h; return help('siunitx can’t read this number or unit', 'The number goes in the first pair of braces and the unit in the second, as in \\qty{9.8}{\\metre\\per\\second}. Only digits, a decimal point, signs and powers of ten can go in the first.') }
  if (/invalid in math mode|allowed only in paragraph mode/.test(raw)) { const h = mathsHelp(); if (h) return h }
  if (/^Missing control sequence/.test(raw)) { const h = nameless(); if (h) return h }
  if (/^No \\title given/.test(raw)) return bare(1000) ?? help('The document has no title', '\\maketitle prints the title, so it needs a \\title{…} somewhere above it.')
  if ((m = /Command \\(\S+) already defined/.exec(raw))) return defined(m[1], true)
  if ((m = /Command \\(\S+) undefined/.exec(raw))) return defined(m[1], false)
  if (/Can be used only in preamble/.test(raw)) { const h = late(); if (h) return h }
  if (/Missing \\begin\{document\}/.test(raw)) return start()
  if (/before \\documentclass/.test(raw)) {
    const k = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}[ \t]*\n?/.exec(c), cmd = /^(\\\w+)/.exec(raw)?.[1] ?? 'This'
    return help(`${cmd} comes before \\documentclass`, 'The \\documentclass line says what kind of document it is, so it has to be the very first command.', [k && !source.slice(startOf(source, k.index), k.index).trim() ? fix('Move \\documentclass to the top', [[0, 0, k[0].endsWith('\n') ? k[0] : k[0] + '\n'], [k.index, k.index + k[0].length, '']]) : undefined], k?.index)
  }
  if (/Something's wrong--perhaps a missing \\item/.test(raw)) { const h = firstItem(); if (h) return h; return help('This list has nothing in it', 'A list, or a list of sources, needs at least one entry. If this is your list of sources, cite something from your .bib file first.') }
  if (/Lonely \\item/.test(raw)) { const left = /\\bibitem/.test(lines[lineAt - 1]) ? s.strays.find((x) => x[2] === 'thebibliography') : undefined, h = left ? orphan(left) : looseItems(); if (h) return h }
  if (/There's no line here to end/.test(raw)) return nothing()
  if (/caption outside float/.test(raw)) return captionOut()
  if (/Erroneous nesting/.test(raw)) { const h = nested(); if (h) return h }
  if (/Bad math environment delimiter/.test(raw)) return delimiters()
  if (/Illegal character in array arg|Illegal pream-token|Missing # inserted in alignment/.test(raw)) return colspec()
  if (/Did you forget a semicolon/.test(raw)) return semicolon()
  if ((m = /No shape named [`'‘]?([^'’]+?)['’]? is known/.exec(raw))) {
    const n = m[1].trim(), e = s.envs.find((x) => x.name === 'tikzpicture' && x.at <= to && Math.max(x.end, x.lost) >= from), names = [...c.slice(e?.at ?? 0, e?.end ?? 0).matchAll(/\\(?:node|coordinate)\s*(?:\[[^\]]*\]\s*)?\(([^()]+)\)/g)].map((x) => x[1]), close = names.length ? nearest(n, names) : [], hits = [...c.slice(from, to).matchAll(new RegExp(`\\(${esc(n)}(?=[).])`, 'g'))].map((x) => from + x.index + 1)
    return help(`Nothing in this drawing is called ${q(n)}`, 'A line can only join things that have been given a name higher up in the same drawing, as in \\node (a) at (0,0) {Text};', close.map((x) => fix(`Change it to ${x}`, hits.map((a): Rep => [a, a + n.length, x]))), hits[0])
  }
  if (/allowed only in math mode/.test(raw) || /^Missing \$/.test(raw)) { const h = mathsHelp() ?? envs() ?? brace(lostBraces.find((b) => near(b.at, b.lost))) ?? elsewhere(); return h ?? help('Some maths isn’t marked as maths', 'Symbols like _ and ^, and commands like \\alpha, only work between $ signs. Check that every $ on this line has a partner.') }
  if (/^Display math should end with/.test(raw)) {
    const h = inner(pick((k) => k.inner.length > 0 && around(k))) ?? blank(pick((k) => k.blanks.length > 0 && around(k))) ?? doubled() ?? mathsHelp()
    if (h) return h
  }
  if (/^Paragraph ended before/.test(raw)) { const h = blank(pick((k) => k.blanks.some(([a]) => Math.abs(spot(source, a)[0] + 1 - lineAt) < 3))) ?? square(...block()) ?? (/\\Gin@/.test(raw) ? add('graphicx') && help('\\includegraphics needs the graphicx package', 'Settings such as width only work with the graphicx package, and your document doesn’t load it yet.', [add('graphicx')]) : undefined) ?? brace(inBlock(lostBraces) ?? lostBraces.filter((b) => near(b.at, b.lost)).at(-1)) ?? square(Math.max(0, from - 4000), to) ?? ((e) => e && unended(e))(s.envs.filter((e) => e.lost >= 0 && e.at <= to && e.name.replace('*', '') === /before \\(\w+)/.exec(raw)?.[1]).at(-1)); if (h) return h }
  if (/^Too many \}/.test(raw)) { const h = spare(s.extra.filter((x) => near(x[0], x[0], 0)).at(-1) ?? s.extra.at(-1)); if (h) return h }
  if (/right\b/.test(raw) && /^(Missing|Extra)/.test(raw)) { const h = brackets(); if (h) return h }
  if (/^Missing delimiter/.test(raw)) { const h = delimiter(); if (h.fixes.length) return h }
  if (/^(Missing [{}]|Extra \}|File ended|Runaway|Argument of)/.test(raw)) {
    const named = /use of \\([a-zA-Z]+)/.exec(raw)?.[1], ate = d.arg && squash(d.arg.replace(/\\par\b/g, '')).replace(/^\{/, '').slice(0, 20), swallowed = lostBraces.find((b) => ate && ate.length > 1 && squash(c.slice(b.at + 1, b.at + 200)).startsWith(ate.slice(0, 12)))
    const x = s.extra.filter((k) => near(k[0], k[0], 0))[0], e = s.maths.find((k) => k.lost >= 0 && c[k.lost] === '}' && near(k.at, k.lost, 0)), g = grid(), need = g && ENVS.get(g.name)
    if (/^Argument of/.test(raw)) {
      const [pa, pb] = block(), cut = c[pos - 1] === '}' && faults(read(source.slice(0, pos - 1) + source.slice(pos))) < faults(s)
      const h = square(...block()) ?? (cut ? spare([pos - 1, undefined]) : undefined) ?? spare(s.extra.find((k) => k[0] >= pa && k[0] <= pb)) ?? opener()
      if (h) return h
    }
    const h = /^(File ended|Runaway|Argument)/.test(raw) ? square(...block()) ?? brace(swallowed ?? lostBraces.find((b) => b.by === named) ?? lostBraces[0]) ?? square(0, c.length) ?? envs() : inner(pick((k) => k.inner.length > 0 && around(k))) ?? (need && !loaded(need) && /matrix|cases/.test(g!.name) ? help(`${g!.name} needs the ${need} package`, `\\begin{${g!.name}} comes from an add-on called a package, and your document doesn’t load it yet.`, [add(need)], g!.at) : undefined) ?? spare(x) ?? unclosed(e ?? s.maths.find((k) => !k.env && k.lost >= 0 && k.at >= block()[0] && k.at <= block()[1] && c[k.lost] !== '\n')) ?? brace(lostBraces.filter((b) => near(b.at, b.lost, 0)).at(-1)) ?? brackets() ?? envs() ?? ruled() ?? spare(s.extra.filter((k) => k[0] <= to).at(-1)) ?? bare(3)
    if (h) return h
    const far = elsewhere()
    if (far) return far
    return help('The braces { and } don’t match up', 'Every { needs a }. Count them on this line and the ones just above. One is missing, or there’s one too many.')
  }
  if (/ended by \\end|\\endgroup/.test(raw)) { const h = envs() ?? unclosed(pick((k) => !k.env && k.lost >= 0 && around(k))) ?? elsewhere(); if (h) return h }
  if (/^Emergency stop|no legal \\end/.test(raw)) {
    const h = brace(lostBraces[0]) ?? (s.strays.length || s.finish < 0 ? bare(1e6) ?? (s.strays.length ? envs() : undefined) : undefined) ?? elsewhere()
    if (h) return h
    for (const v of source.matchAll(new RegExp(`\\\\begin\\{((?:${VERBATIM})\\*?)\\}`, 'g'))) {
      const rest = source.slice(v.index + v[0].length), b = v.index + v[0].length
      if (rest.includes(`\\end{${v[1]}}`)) continue
      const odd = [...rest.matchAll(/\\?end\{?([A-Za-z]+\*?)\}/g)].find((k) => distance(k[1], v[1]) < 3), gap = /\n[ \t]*\n/.exec(rest)?.index ?? 0
      return help(`\\begin{${v[1]}} is never ended`, `Everything after it is printed word for word until LaTeX finds \\end{${v[1]}}, spelt exactly like that.`, [odd ? fix(`Change ${odd[0]} to \\end{${v[1]}}`, [[b + odd.index, b + odd.index + odd[0].length, `\\end{${v[1]}}`]]) : gap ? fix(`Add \\end{${v[1]}} at the first gap`, [[b + gap, b + gap, `\n\\end{${v[1]}}`]]) : undefined], v.index)
    }
    if (d.file === ctx.root && s.begin >= 0 && s.finish < 0) { const e = source.trimEnd().length, tail = source.slice(e); return help('The document has no ending', 'LaTeX reads until it finds \\end{document}, and reached the bottom of the file without seeing it.', [fix('Add \\end{document} at the bottom', [[e, source.length, `\n\\end{document}${tail.includes('\n') ? '\n' : ''}`]])], e) }
    return help('LaTeX had to stop', 'Something went wrong that it couldn’t carry on from. Fixing the first problem in the list usually clears this one too.')
  }
  if (/^Misplaced alignment tab/.test(raw)) { const h = ampersand(); if (h) return h }
  if (/^Extra alignment tab/.test(raw)) { const h = wide(); if (h) return h }
  if (/^Misplaced \\(noalign|cr)|^Missing \\cr/.test(raw)) { const left = s.strays.find((x) => GRID.test(x[2]) && x[0] > from), h = ruled() ?? (left ? orphan(left) : undefined); if (h) return h }
  if (/^Misplaced \\omit/.test(raw)) {
    const e = grid(), t = s.toks.filter((x) => x.k === 'multicolumn' && x.at <= Math.max(pos, to) && x.at >= from).find((x) => !/(&|\\\\|\n\s*\\(?:hline|toprule|midrule))\s*$/.test(tail(c, x.at))), sp = e && spec(e), row = e && t && rows(e).find((x) => x.from <= t.at && x.to >= t.at)
    return help('\\multicolumn has to come first in its cell', 'Nothing else can be in the same cell in front of it, not even a word. If it belongs in the next column, it needs an & before it.', [t && sp && row && row.cells < columns(sp.text) ? fix('Put & before \\multicolumn', [[t.at, t.at, '& ']]) : undefined], t?.at)
  }
  if (/macro parameter character #|Illegal parameter number/.test(raw)) {
    const all = s.toks.filter((t) => t.k === '#'), hits = all.filter((t) => t.at >= from && t.at <= to), back = hits.length ? hits : all.filter((t) => t.at < from && t.at > from - 1500).slice(-1), web = back.length ? address(back[0].at) : undefined
    if (web) return web
    return help('A # needs a \\ in front of it', 'LaTeX keeps # for its own use. To print one, as in “#1”, write \\#.', [fix(`Write \\# for ${back.length > 1 ? 'each #' : 'the #'}`, back.map((t): Rep => [t.at, t.end, '\\#']))], back[0]?.at)
  }
  if (/^Double (super|sub)script/.test(raw)) return twoScripts(/super/.test(raw))
  if (/^Too many columns in eqnarray/.test(raw)) return help('This row has too many & signs', 'An eqnarray has three columns, so each row can have two & signs at most. The align environment is easier: it only needs one, just before the = sign.')
  if ((m = /No counter [`'‘]([^'’]+)['’] defined/.exec(raw))) {
    const n = m[1], made = [...(main ?? '').matchAll(/\\newcounter\{([^}]*)\}/g)].map((x) => x[1]), hits = [...c.slice(from, to).matchAll(new RegExp(`(?<=\\{\\s*)${esc(n)}(?=\\s*\\})`, 'g'))].map((x) => from + x.index)
    return help(`There’s no counter called ${q(n)}`, 'Counters keep track of numbers, such as page, section, figure, table and equation. Check the spelling, or make a new one with \\newcounter at the top.', nearest(n, [...words('page part chapter section subsection subsubsection figure table equation footnote enumi enumii enumiii secnumdepth tocdepth'), ...made]).map((x) => fix(`Change it to ${x}`, hits.map((a): Rep => [a, a + n.length, x]))), hits[0])
  }
  if (/^Dimension too large/.test(raw)) {
    const k = /(?<![\d.])(\d{2,3})(?=\\(?:text|line|column)width|\\textheight)/.exec(c.slice(from, to)), a = k ? from + k.index : 0
    return help('Something here is far too big', `LaTeX can’t handle anything bigger than about 5.7 metres. ${k ? `${k[1]}\\textwidth means ${k[1]} times the width of the page.` : 'Check the numbers on this line for a missing decimal point or the wrong unit.'}`, [k ? fix(`Change ${k[1]} to ${+k[1] / 100}`, [[a, a + k[1].length, String(+k[1] / 100)]]) : undefined], k ? a : undefined)
  }
  if (/^(Illegal unit|Missing number)/.test(raw)) return length()
  const float = /Float\(s\) lost|Not in outer par mode/.test(raw) ? s.envs.find((e) => /^(figure|table)/.test(e.name) && e.lost >= 0 && e.at < from) : undefined
  if (float) return bare(40) ?? unended(float)
  if (/Float\(s\) lost|Not in outer par mode/.test(raw)) return help('A figure or table is inside something it can’t go in', 'Figures and tables move around the page to where they fit best, so they can’t go inside a box, a footnote, a table cell or another figure. Take it out and put it between two paragraphs. Side by side pictures can share one figure.')
  if (/Too many unprocessed floats/.test(raw)) return help('Too many figures and tables are waiting for a place', 'LaTeX saves them up until it finds room, and it has run out of space to keep them. Put \\clearpage after every few, which prints all the ones waiting.')
  if (/Unknown graphics extension|no BoundingBox/.test(raw)) return help('LaTeX can’t show this kind of picture', 'It can only use PNG, JPEG and PDF. Open the picture in another program, save a copy as one of those, and use that instead.')
  if (/^TeX capacity exceeded/.test(raw)) return help('LaTeX is going round in circles', 'This usually means a command that uses itself, like \\newcommand{\\a}{\\a}. Look at any shortcuts you’ve made recently.')
  if (/Too deeply nested/.test(raw)) return help('There are too many lists inside lists', 'LaTeX allows four levels of bullets inside each other. Check that each list has its own \\end.')
  if (/^\\verb/.test(raw)) return help('\\verb isn’t closed on the same line', 'Whatever character comes straight after \\verb has to come again at the end, on the same line, as in \\verb|like this|.')
  if (/Empty bibliography/.test(raw)) return help('Your list of sources is empty', 'Only sources you cite in the text are listed. Cite one, and check that your .bib file is part of the project.')
  if (/^(Biber|BibTeX):/.test(raw)) return help('Your sources couldn’t be read', `Something in your .bib file isn’t written the way it should be, often a missing comma or }. ${raw.replace(/^\w+:\s*/, '')}`)
  if (/fontspec/.test(raw)) return help('This document needs a different kind of LaTeX', 'The fontspec package only works with XeLaTeX or LuaLaTeX. Put this on the very first line of the document: % !TeX program = xelatex')
  if (/^This took too long/.test(raw)) return help('This took too long to build', 'Photon stopped it, because something may be going round in circles. Look at any shortcuts you’ve made with \\newcommand, or undo your last few changes.')
  const h = (/^You can't use/.test(raw) ? brace(inBlock(lostBraces)) : undefined) ?? envs() ?? (/^You can't use/.test(raw) ? mathsHelp() : undefined)
  if (h) return h
  const other = ([
    [/^Lonely \\item/, '\\item only works inside a list', 'List items need \\begin{itemize} or \\begin{enumerate} above them, and a matching \\end below.'],
    [/ended by \\end|\\endgroup/, 'A \\begin and an \\end don’t match', 'Every \\begin needs an \\end with the same name, in the right order, like brackets.'],
    [/tikz|pgf|\\draw|\\node/, 'LaTeX can’t follow this drawing', 'Check that every (, [ and { on this line has a partner, and that each command ends with ;'],
    [/^(Paragraph ended|File ended|Use of)|^Argument/, 'Something isn’t closed', 'LaTeX got to the end of a paragraph still looking for a closing } or ]. Check the brackets and braces on the lines just above.'],
    [/^(Missing|Extra) \\(left|right)/, '\\left and \\right don’t pair up', 'Every \\left needs a \\right on the same line. If this line uses a shortcut made with \\newcommand, check that too.'],
    [/^Missing delimiter/, '\\left or \\right needs a bracket after it', 'They make a bracket grow to fit what’s between them, so each one has to be followed by the bracket it’s for, as in \\left(.'],
    [/^mhchem/, 'LaTeX can’t read this formula', 'Inside \\ce{…} there should only be a formula or an equation, as in \\ce{2H2 + O2 -> 2H2O}. Check that the closing } is straight after it.'],
    [/^Missing control sequence/, 'LaTeX got confused by this line', 'It expected the name of a command here. If this line uses a shortcut made with \\newcommand, check that it’s written correctly too.'],
    [/alignment tab/, 'There’s an & in the wrong place', 'An & moves on to the next column, so it only works in a table, a matrix or align. To print one, write \\&.'],
    [/^(Misplaced|Missing) \\|^You can't use/, 'LaTeX has lost its place', 'Something just above this wasn’t finished. Check that the table or equation has its \\end, that its rows end with \\\\, and that every { has a }.'],
  ] as const).find(([re]) => re.test(raw) || re.test(d.message))
  return other ? help(other[1], other[2]) : help(d.message.replace(/^\w+: /, '').slice(0, 140), LOOK)
}

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const squash = (t: string) => t.replace(/\^\^I|\^\^M|\s/g, '')
/** The bit just before a position, for patterns that look backwards. */
const tail = (src: string, at: number) => src.slice(Math.max(0, at - 200), at)
const lastWord = (src: string, at: number) => /\S*\s*$/.exec(tail(src, at))![0]
const startOf = (src: string, at: number) => (at > 0 ? src.lastIndexOf('\n', at - 1) + 1 : 0)
const lineEndRaw = (src: string, at: number) => { const e = src.indexOf('\n', at); return e < 0 ? src.length : e }
const nameOf = (c: string, t: Tok) => /\{([^{}]*)\}/.exec(c.slice(t.at, t.end))?.[1] ?? ''
/** The path to write in the document, which LaTeX reads from the main file's folder. */
const relative = (p: string, root: string) => { const dir = root.includes('/') ? root.slice(0, root.lastIndexOf('/') + 1).split('/').slice(0, -1) : [], f = p.split('/'); let i = 0; while (i < dir.length && i < f.length - 1 && dir[i] === f[i]) i++; return [...dir.slice(i).map(() => '..'), ...f.slice(i)].join('/') }
/** How many columns the letters after \begin{tabular} make. */
function columns(spec: string): number {
  const t = spec.replace(/\*\{(\d+)\}\{([^{}]*)\}/g, (_a, n, x) => x.repeat(+n)).replace(/[@!><]\{(?:[^{}]|\{[^{}]*\})*\}/g, '').replace(/([pmbwW])(?:\{[^{}]*\})+/g, 'p')
  return t.match(/[A-Za-z]/g)?.length ?? 0
}
const ELEMENTS = new Set(words('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Ti V Cr Mn Fe Co Ni Cu Zn Br Ag Sn I Ba Pt Au Hg Pb'))
/** A formula such as H_2O, typed without any maths around it. */
function chemical(c: string, at: number): [number, number, string] | undefined {
  const a = at - /[A-Za-z0-9_()]*$/.exec(tail(c, at))![0].length, t = /^[A-Za-z0-9_()]+/.exec(c.slice(a))?.[0] ?? '', parts = t.match(/[A-Z][a-z]?/g) ?? []
  if (/^(?:\(?[A-Z][a-z]?(?:_\d+)?\)?(?:_\d+)?)+$/.test(t) && parts.length > 1 && parts.every((p) => ELEMENTS.has(p))) return [a, a + t.length, t.replace(/_/g, '')]
}
/** Characters in a .bib file that LaTeX would trip over, in the parts that get printed. */
function unescaped(t: string): Rep[] {
  const out: Rep[] = []
  for (const m of t.matchAll(/^[ \t]*(title|subtitle|booktitle|journal|journaltitle|publisher|author|editor|series|note|organization|institution|school|address|location|annote)[ \t]*=[ \t]*([{"])/gim)) {
    const a = m.index + m[0].length, g = m[2] === '{' ? group(t, a - 1) : undefined, b = g ? g[1] - 1 : m[2] === '"' ? t.indexOf('"', a) : -1
    if (b > 0) for (const x of t.slice(a, b).replace(/\$[^$]*\$|\\url\{[^}]*\}/g, (y) => ' '.repeat(y.length)).matchAll(/(?<!\\)[&%#_]/g)) out.push([a + x.index, a + x.index + 1, `\\${x[0]}`])
  }
  return out
}
/** Find the line TeX was reading in the text as it is now. It may have moved since, or be gone. */
function locate(d: Diagnostic, lines: string[]): { line: number; pos: number; sure: boolean } | undefined {
  if (d.near === undefined) return d.severity === 'warning' && d.line > 1 ? { line: Math.min(d.line, lines.length), pos: offset(lines, Math.min(d.line, lines.length), 1), sure: true } : undefined
  const cut = d.near.startsWith('...'), near = squash(d.near.replace(/^\.\.\./, '')), all = near + squash((d.rest ?? '').replace(/\.\.\.$|\\ETC\.$/, '')), first = Math.min(Math.max(d.line, 1), lines.length)
  if (!all) return { line: first, pos: offset(lines, first, 1), sure: !lines[first - 1].trim() }
  for (let k = 0; k < lines.length; k++) for (const n of k ? [first + k, first - k] : [first]) {
    if (n < 1 || n > lines.length) continue
    const t = squash(lines[n - 1]), i = cut ? t.indexOf(all) : t.startsWith(all) ? 0 : -1
    if (i < 0) continue
    let left = i + near.length, p = 0
    for (; p < lines[n - 1].length && left > 0; p++) if (!/\s/.test(lines[n - 1][p])) left--
    return { line: n, pos: offset(lines, n, p + 1), sure: true }
  }
}
