import { effect } from '@preact/signals'
import { api } from './api'
import { docs } from './docs'
import { monaco } from './monaco'
import { active, attempt, P, project, settings, spellCount } from './state'
import SpellWorker from './spell.worker?worker'

const worker = new SpellWorker()
let id = 0
const asks = new Map<number, (v: any) => void>()
worker.onmessage = (e) => { asks.get(e.data.id)?.(e.data); asks.delete(e.data.id) }
const ask = (m: object): Promise<any> => new Promise((r) => { asks.set(++id, r); worker.postMessage({ ...m, id }) })

let timer = 0
async function check() {
  const d = active.value && docs.get(active.value), lang = settings.value.spell
  const kind = d ? d.model.getLanguageId() : ''
  if (!d || !/^(latex|markdown|plaintext)$/.test(kind) || /\.(sty|cls|bbl|def|csv|dat)$/.test(d.path) || lang === 'off') { spellCount.value = 0; if (d) monaco.editor.setModelMarkers(d.model, 'spell', []); return }
  const v = d.model.getVersionId()
  const { bad } = await ask({ type: 'check', text: d.model.getValue(), latex: kind === 'latex', lang, words: project.value?.dictionary ?? [] })
  if (d.model.isDisposed() || d.model.getVersionId() !== v) return
  spellCount.value = bad.length
  monaco.editor.setModelMarkers(d.model, 'spell', bad.map((b: { at: number; word: string }) => {
    const s = d.model.getPositionAt(b.at), e = d.model.getPositionAt(b.at + b.word.length)
    return { startLineNumber: s.lineNumber, startColumn: s.column, endLineNumber: e.lineNumber, endColumn: e.column, message: `“${b.word}” isn’t in the dictionary`, severity: monaco.MarkerSeverity.Info, source: 'spelling' }
  }))
}
export const recheck = () => { clearTimeout(timer); timer = window.setTimeout(() => void check(), 500) }
effect(() => { void active.value; void settings.value.spell; void project.value?.dictionary; recheck() })

export async function addWord(word: string) {
  const p = project.value!
  project.value = { ...p, dictionary: [...p.dictionary, word] }
  await attempt(api('POST', P('/dictionary'), { word }))
}
monaco.editor.registerCommand('photon.addWord', (_a, w: string) => void addWord(w))
monaco.languages.registerCodeActionProvider(['latex', 'markdown', 'plaintext'], {
  async provideCodeActions(model, _r, c) {
    const actions: monaco.languages.CodeAction[] = []
    for (const m of c.markers.filter((x) => x.source === 'spelling')) {
      const word = model.getValueInRange(m)
      const { list } = await ask({ type: 'suggest', word })
      for (const s of list as string[]) actions.push({ title: `Change to “${s}”`, kind: 'quickfix', diagnostics: [m], edit: { edits: [{ resource: model.uri, versionId: undefined, textEdit: { range: m, text: s } }] } })
      actions.push({ title: `Add “${word}” to this project’s dictionary`, kind: 'quickfix', diagnostics: [m], command: { id: 'photon.addWord', title: '', arguments: [word] } })
    }
    return { actions, dispose() {} }
  },
})
