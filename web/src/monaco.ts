import * as monaco from 'monaco-editor/editor/editor.api.js'
import 'monaco-editor/features/register.all.js'
import 'monaco-editor/languages/definitions/python/register.js'
import 'monaco-editor/languages/definitions/markdown/register.js'
import 'monaco-editor/languages/definitions/yaml/register.js'
import 'monaco-editor/languages/definitions/r/register.js'
import 'monaco-editor/languages/definitions/sql/register.js'
import 'monaco-editor/languages/definitions/shell/register.js'
import 'monaco-editor/languages/definitions/ini/register.js'
import 'monaco-editor/languages/definitions/julia/register.js'
import 'monaco-editor/languages/definitions/perl/register.js'
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker'

self.MonacoEnvironment = { getWorker: () => new EditorWorker() }
export { monaco }

monaco.languages.register({ id: 'latex', extensions: ['.tex', '.sty', '.cls', '.tikz', '.bbl', '.def', '.clo', '.ltx', '.dtx'] })
monaco.languages.register({ id: 'bibtex', extensions: ['.bib'] })
const mathRules: monaco.languages.IMonarchLanguageRule[] = [
  [/%.*$/, 'comment'], [/\\(?:begin|end)(?=\s*\{)/, 'keyword.control', '@mathenv'], [/\\[A-Za-z@]+\*?/, 'keyword.math'], [/\\./, 'keyword.math'], [/[{}[\]]/, 'delimiter'], [/[&^_=+\-*/<>|]/, 'operator'], [/\d+(\.\d+)?/, 'number'], [/[^\\$%{}[\]&^_=+\-*/<>|\d]+/, 'string.math'],
]
monaco.languages.setMonarchTokensProvider('latex', {
  defaultToken: '',
  tokenizer: {
    root: [
      [/^\s*%\s*!\s*T[eE]X.*$/, 'comment.doc'], [/%.*$/, 'comment'],
      [/(\\begin)(\s*\{)(verbatim|lstlisting|minted)(\*?\})/, ['keyword.control', 'delimiter', 'type', { token: 'delimiter', next: '@verb.$3' }]],
      [/(\\begin)(\s*\{)((?:equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat)\*?)(\})/, ['keyword.control', 'delimiter', 'type', { token: 'delimiter', next: '@envmath.$3' }]],
      [/(\\(?:begin|end))(\s*\{)([^}]*)(\})/, ['keyword.control', 'delimiter', 'type', 'delimiter']],
      [/(\\(?:part|chapter|section|subsection|subsubsection|paragraph|title)\*?)((?:\s*\[[^\]]*\])?)(\{)/, ['keyword.section', 'attribute', { token: 'delimiter', next: '@heading' }]],
      [/(\\(?:label|ref|eqref|[cC]ref|autoref|pageref|nameref|input|include|includegraphics|usepackage|documentclass|addbibresource|bibliography|bibliographystyle|[A-Za-z]*cite[A-Za-z]*\*?))((?:\s*\[[^\]]*\])*)(\s*\{)([^}]*)(\})/, ['keyword', 'attribute', 'delimiter', 'link', 'delimiter']],
      [/\\\(/, 'delimiter.math', '@paren'], [/\\\[/, 'delimiter.math', '@bracket'], [/\$\$/, 'delimiter.math', '@dollars'], [/\$/, 'delimiter.math', '@dollar'],
      [/\\[A-Za-z@]+\*?/, 'keyword'], [/\\./, 'string.escape'], [/[{}[\]]/, 'delimiter'], [/[&~]/, 'operator'],
    ],
    heading: [[/\}/, 'delimiter', '@pop'], [/\{/, 'delimiter', '@heading'], [/\\[A-Za-z@]+/, 'keyword'], [/[^{}\\]+/, 'markup.heading'], [/\\./, 'string.escape']],
    dollar: [[/\$/, 'delimiter.math', '@pop'], [/^\s*$/, '', '@pop'], { include: '@math' }],
    dollars: [[/\$\$/, 'delimiter.math', '@pop'], { include: '@math' }],
    paren: [[/\\\)/, 'delimiter.math', '@pop'], [/^\s*$/, '', '@pop'], { include: '@math' }],
    bracket: [[/\\\]/, 'delimiter.math', '@pop'], { include: '@math' }],
    envmath: [[/(\\end)(\s*\{)([^}]*)(\})/, { cases: { '$3==$S2': { token: 'keyword.control', next: '@pop' }, '@default': 'keyword.control' } }], [/(\\label)(\s*\{)([^}]*)(\})/, ['keyword', 'delimiter', 'link', 'delimiter']], { include: '@math' }],
    mathenv: [[/\{[^}]*\}/, 'type', '@pop'], [/./, '', '@pop']],
    math: mathRules,
    verb: [[/(\\end)(\s*\{)(\w+)(\*?\})/, { cases: { '$3==$S2': { token: 'keyword.control', next: '@pop' }, '@default': 'string' } }], [/.*?(?=\\end|$)/, 'string'], [/\\/, 'string']],
  },
} as monaco.languages.IMonarchLanguage)
monaco.languages.setMonarchTokensProvider('bibtex', {
  tokenizer: { root: [[/^\s*%.*$/, 'comment'], [/(@\w+)(\s*\{\s*)([^,\s]*)/, ['keyword', 'delimiter', 'link']], [/^\s*([\w-]+)(\s*=)/, ['attribute', 'delimiter']], [/\\[A-Za-z]+/, 'keyword'], [/[{}",]/, 'delimiter'], [/\b\d+\b/, 'number']] },
})
monaco.languages.setLanguageConfiguration('latex', {
  comments: { lineComment: '%' },
  brackets: [['{', '}'], ['[', ']'], ['(', ')']],
  autoClosingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '$', close: '$', notIn: ['comment'] }, { open: '\\(', close: '\\)' }, { open: '\\[', close: '\\]' }, { open: '``', close: "''" }],
  surroundingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '$', close: '$' }],
  autoCloseBefore: ' \t\n.,;:)]}$\\',
  wordPattern: /(\\[A-Za-z@]*\*?)|([^\s\\{}[\]()$&%#^~`"'.,;:!?+=<>|/@-]+)/,
  indentationRules: { increaseIndentPattern: /\\begin\{(?!document|verbatim)[^}]*\}(?!.*\\end)/, decreaseIndentPattern: /^\s*\\end\{(?!document)/ },
  onEnterRules: [
    { beforeText: /^\s*\\begin\{(?!document)([^}]+)\}.*$/, afterText: /^\s*\\end\{/, action: { indentAction: 2 } },
    { beforeText: /^\s*\\item\s+\S.*$/, action: { indentAction: 0, appendText: '\\item ' } },
  ],
})
monaco.languages.setLanguageConfiguration('bibtex', { brackets: [['{', '}']], autoClosingPairs: [{ open: '{', close: '}' }, { open: '"', close: '"' }] })

interface T { name: string; dark: boolean; bg: string; fg: string; key: string; type: string; str: string; com: string; num: string; link: string; head: string; math: string; sel: string; line: string; dim: string }
const THEMES: Record<string, T> = {
  'photon-light': { name: 'Photon Light', dark: false, bg: '#fbfcfc', fg: '#1f2a31', key: '#1b6a86', type: '#7a4a86', str: '#5c6b1e', com: '#8a979e', num: '#a2521a', link: '#a63a30', head: '#0f3a4b', math: '#30586a', sel: '#cde9f3', line: '#f1f5f6', dim: '#a5b1b7' },
  'photon-dark': { name: 'Photon Dark', dark: true, bg: '#151b1f', fg: '#d4dde1', key: '#7cc4dc', type: '#c9a3d6', str: '#b9c77a', com: '#66757d', num: '#e2a673', link: '#f0958b', head: '#c9ecf7', math: '#a4c9d6', sel: '#24465a', line: '#1b2328', dim: '#4d5b63' },
  'vscode-dark': { name: 'VS Code Dark', dark: true, bg: '#1f1f1f', fg: '#cccccc', key: '#569cd6', type: '#4ec9b0', str: '#ce9178', com: '#6a9955', num: '#b5cea8', link: '#9cdcfe', head: '#dcdcaa', math: '#c586c0', sel: '#264f78', line: '#282828', dim: '#6e7681' },
  'vscode-light': { name: 'VS Code Light', dark: false, bg: '#ffffff', fg: '#3b3b3b', key: '#0000ff', type: '#267f99', str: '#a31515', com: '#008000', num: '#098658', link: '#001080', head: '#795e26', math: '#af00db', sel: '#add6ff', line: '#f5f5f5', dim: '#6e7681' },
  dracula: { name: 'Dracula', dark: true, bg: '#282a36', fg: '#f8f8f2', key: '#ff79c6', type: '#8be9fd', str: '#f1fa8c', com: '#6272a4', num: '#bd93f9', link: '#ffb86c', head: '#50fa7b', math: '#bd93f9', sel: '#44475a', line: '#2f313e', dim: '#6272a4' },
  'one-dark': { name: 'One Dark Pro', dark: true, bg: '#282c34', fg: '#abb2bf', key: '#c678dd', type: '#e5c07b', str: '#98c379', com: '#7f848e', num: '#d19a66', link: '#61afef', head: '#e06c75', math: '#56b6c2', sel: '#3e4451', line: '#2c313c', dim: '#5c6370' },
  'github-light': { name: 'GitHub Light', dark: false, bg: '#ffffff', fg: '#1f2328', key: '#cf222e', type: '#953800', str: '#0a3069', com: '#59636e', num: '#0550ae', link: '#8250df', head: '#0550ae', math: '#116329', sel: '#bbdfff', line: '#f6f8fa', dim: '#8c959f' },
  'github-dark': { name: 'GitHub Dark', dark: true, bg: '#0d1117', fg: '#e6edf3', key: '#ff7b72', type: '#ffa657', str: '#a5d6ff', com: '#8b949e', num: '#79c0ff', link: '#d2a8ff', head: '#79c0ff', math: '#7ee787', sel: '#264f78', line: '#161b22', dim: '#6e7681' },
}
export const themeList = Object.entries(THEMES).map(([id, t]) => ({ id, name: t.name, dark: t.dark }))
for (const [id, t] of Object.entries(THEMES)) {
  const h = (c: string) => c.slice(1)
  monaco.editor.defineTheme(id, {
    base: t.dark ? 'vs-dark' : 'vs', inherit: true,
    rules: [
      { token: '', foreground: h(t.fg) }, { token: 'keyword', foreground: h(t.key) }, { token: 'type', foreground: h(t.type) }, { token: 'string', foreground: h(t.str) }, { token: 'comment', foreground: h(t.com), fontStyle: 'italic' }, { token: 'comment.doc', foreground: h(t.num) },
      { token: 'number', foreground: h(t.num) }, { token: 'link', foreground: h(t.link) }, { token: 'attribute', foreground: h(t.type) }, { token: 'markup.heading', foreground: h(t.head), fontStyle: 'bold' }, { token: 'keyword.section', foreground: h(t.key), fontStyle: 'bold' },
      { token: 'keyword.math', foreground: h(t.math) }, { token: 'string.math', foreground: h(t.fg) }, { token: 'delimiter.math', foreground: h(t.num) }, { token: 'operator', foreground: h(t.num) }, { token: 'delimiter', foreground: h(t.dim) },
    ],
    colors: { 'editorOverviewRuler.infoForeground': '#00000000', 'editor.background': t.bg, 'editor.foreground': t.fg, 'editor.selectionBackground': t.sel, 'editor.lineHighlightBackground': t.line, 'editor.lineHighlightBorder': '#00000000', 'editorLineNumber.foreground': t.dim, 'editorLineNumber.activeForeground': t.fg, 'editorGutter.background': t.bg, 'editorCursor.foreground': t.dark ? '#ffffff' : '#111111' },
  })
}
export function useTheme(id: string) {
  const t = THEMES[id] ?? THEMES['photon-light']
  monaco.editor.setTheme(THEMES[id] ? id : 'photon-light')
  document.documentElement.dataset.theme = t.dark ? 'dark' : 'light'
  document.documentElement.style.setProperty('--ed-bg', t.bg)
}
export const languageOf = (p: string) => {
  const e = p.slice(p.lastIndexOf('.')).toLowerCase()
  if (/latexmkrc$/.test(p)) return 'perl'
  return monaco.languages.getLanguages().find((l) => l.extensions?.includes(e))?.id ?? 'plaintext'
}
