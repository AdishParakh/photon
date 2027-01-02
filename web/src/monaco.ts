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
import { THEMES } from './themes'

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
  tokenizer: { root: [[/^\s*%.*$/, 'comment'], [/(@\w+)(\s*\{\s*)([^,\s]*)/, ['keyword', 'delimiter', 'link']], [/^(\s*)([\w-]+)(\s*=)/, ['', 'attribute', 'delimiter']], [/\\[A-Za-z]+/, 'keyword'], [/[{}",]/, 'delimiter'], [/\b\d+\b/, 'number']] },
})
monaco.languages.setLanguageConfiguration('latex', {
  comments: { lineComment: '%' },
  brackets: [['{', '}'], ['[', ']'], ['(', ')']],
  autoClosingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '$', close: '$', notIn: ['comment'] }, { open: '\\(', close: '\\)' }, { open: '\\[', close: '\\]' }],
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
    colors: { 'editorOverviewRuler.infoForeground': '#00000000', 'editor.background': t.bg, 'editor.foreground': t.fg, 'editor.selectionBackground': t.sel, 'editor.lineHighlightBackground': t.line, 'editor.lineHighlightBorder': '#00000000', 'editorLineNumber.foreground': t.dim, 'editorLineNumber.activeForeground': t.fg, 'editorGutter.background': t.bg, 'editorCursor.foreground': t.dark ? '#ffffff' : '#111111',
      // The editor's own pop-ups: suggestions, find, hints, the right-click menu and the command list.
      ...Object.fromEntries(['editorWidget', 'editorSuggestWidget', 'editorHoverWidget', 'quickInput', 'menu', 'dropdown', 'input', 'peekViewResult', 'peekViewTitle'].map((w) => [w + '.background', t.ui.raise])),
      ...Object.fromEntries(['editorWidget', 'editorSuggestWidget', 'editorHoverWidget', 'quickInput', 'menu', 'dropdown', 'input', 'icon'].map((w) => [w + '.foreground', t.ui.ink])),
      ...Object.fromEntries(['editorWidget', 'editorSuggestWidget', 'editorHoverWidget', 'menu', 'peekView', 'widget'].map((w) => [w + '.border', t.ui.line])), 'input.border': t.ui.edge, 'dropdown.border': t.ui.edge, 'menu.separatorBackground': t.ui.line,
      'editorSuggestWidget.selectedBackground': t.ui.tint, 'editorSuggestWidget.selectedForeground': t.ui.ink, 'editorSuggestWidget.highlightForeground': t.ui.accent, 'editorSuggestWidget.focusHighlightForeground': t.ui.accent, 'menu.selectionBackground': t.ui.tint, 'menu.selectionForeground': t.ui.ink,
      'list.hoverBackground': t.ui.panel, 'list.focusBackground': t.ui.tint, 'list.focusForeground': t.ui.ink, 'list.highlightForeground': t.ui.accent, 'quickInputList.focusBackground': t.ui.tint, 'quickInputList.focusForeground': t.ui.ink, 'pickerGroup.foreground': t.ui.accent, 'pickerGroup.border': t.ui.line,
      focusBorder: t.ui.accent, 'textLink.foreground': t.ui.accent, 'inputOption.activeBackground': t.ui.tint, 'inputOption.activeForeground': t.ui.ink, 'inputOption.activeBorder': t.ui.accent,
    },
  })
}
export function useTheme(id: string) {
  const at = THEMES[id] ? id : 'photon-light', t = THEMES[at], html = document.documentElement
  monaco.editor.setTheme(at)
  html.dataset.theme = t.dark ? 'dark' : 'light'
  html.style.setProperty('--ed-bg', t.bg)
  for (const [k, v] of Object.entries(t.ui)) html.style.setProperty('--' + k, v)
  window.photon?.look?.(t.dark, t.ui.bg)
}
export const languageOf = (p: string) => {
  const e = p.slice(p.lastIndexOf('.')).toLowerCase()
  if (/latexmkrc$/.test(p)) return 'perl'
  return monaco.languages.getLanguages().find((l) => l.extensions?.includes(e))?.id ?? 'plaintext'
}
