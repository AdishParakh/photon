// Files from before UTF-8: they open once they've been saved again, and the document says so at the top.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { start } from './help.ts'
let s: Awaited<ReturnType<typeof start>>
before(async () => { s = await start(5930) }); after(() => s.stop())
const made = async (name: string, files: Record<string, Buffer | string>) => { const dir = path.join(s.dir, name); for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t) } return { dir, id: (await s.me.call('POST', '/api/projects', { dir })).json.id as string, read: (f: string) => fs.readFileSync(path.join(dir, f), 'utf8') } }
const old = (t: string) => Buffer.from(t, 'latin1'), copies = (dir: string) => (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => /deleted/.test(f))

test('a document in Latin-1 is saved as UTF-8 and still builds', async () => {
  const main = '\\documentclass{article}\n% \\usepackage[latin1]{inputenc}\n\\usepackage[latin1]{inputenc}\n\\begin{document}\nOne.\\input{ch/two}\n\\end{document}\n'
  const d = await made('latin', { 'main.tex': main, 'ch/two.tex': old('Un caf\xe9 \xe0 No\xebl, 20\xb0.\r\n'), 'refs.bib': old('@book{a, author={Bront\xeb}}\n'), 'run.py': old('# caf\xe9\n'), 'new.tex': 'déjà\n' })
  const no = await s.me.call('GET', `/api/p/${d.id}/doc?path=ch/two.tex`); assert.equal(no.status, 415); assert.equal(no.json.need, 'older'); assert.match(no.json.error, /“two\.tex” was saved in an older text format/)
  const typing = await s.me.type(d.id, 'main.tex')
  assert.deepEqual((await s.me.call('POST', `/api/p/${d.id}/modernise`, {})).json.changed.sort(), ['ch/two.tex', 'main.tex', 'refs.bib'])
  assert.equal(d.read('ch/two.tex'), 'Un café à Noël, 20°.\r\n'); assert.equal(d.read('refs.bib'), '@book{a, author={Brontë}}\n'); assert.equal(d.read('new.tex'), 'déjà\n'); assert.deepEqual(fs.readFileSync(path.join(d.dir, 'run.py')), old('# caf\xe9\n'))
  assert.equal(d.read('main.tex'), main.replace('\n\\usepackage[latin1]', '\n\\usepackage[utf8]')); await new Promise((r) => setTimeout(r, 200)); assert.equal(typing.text.toString(), d.read('main.tex')); typing.end()
  const t = await s.me.type(d.id, 'ch/two.tex'); assert.equal(t.text.toString(), 'Un café à Noël, 20°.\n'); t.end()
  assert.ok(copies(s.dir).some((f) => f.endsWith(path.join('ch', 'two.tex'))), 'the old file was not kept')
  execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', 'main.tex'], { cwd: d.dir, stdio: 'ignore' })
  assert.deepEqual((await s.me.call('POST', `/api/p/${d.id}/modernise`, {})).json.changed, [])
})
test('the document says which older format it is, and Notepad’s “Unicode” works too', async () => {
  const d = await made('others', { 'main.tex': Buffer.concat([old('\\documentclass{article}\n\\usepackage[ latin2 ]{inputenc}\n\\begin{document}\n'), Buffer.from([0xb3, 0xf3, 0x64, 0xbc]), old('\n\\end{document}\n')]), 'notes.txt': Buffer.from('\uFEFFπ ≈ 3\n', 'utf16le'), 'data.txt': Buffer.from([1, 0, 255, 254, 0]) })
  assert.deepEqual((await s.me.call('POST', `/api/p/${d.id}/modernise`, {})).json.changed.sort(), ['main.tex', 'notes.txt'])
  assert.match(d.read('main.tex'), /\[ utf8 \]\{inputenc\}\n\\begin\{document\}\nłódź\n/); assert.equal(d.read('notes.txt'), 'π ≈ 3\n'); assert.deepEqual([...fs.readFileSync(path.join(d.dir, 'data.txt'))], [1, 0, 255, 254, 0])
  const no = await s.me.call('GET', `/api/p/${d.id}/doc?path=data.txt`); assert.equal(no.status, 415); assert.match(no.json.error, /not readable as text/)
})
test('something another program left in an unreadable format is kept before it’s written over', async () => {
  const d = await made('over', { 'main.tex': 'one\n' }), t = await s.me.type(d.id, 'main.tex')
  fs.writeFileSync(path.join(d.dir, 'main.tex'), old('one caf\xe9\n')); t.text.insert(0, 'typed ')
  for (let i = 0; i < 40 && !d.read('main.tex').startsWith('typed'); i++) await new Promise((r) => setTimeout(r, 100))
  assert.equal(d.read('main.tex'), 'typed one\n'); t.end()
  assert.ok(copies(s.dir).filter((f) => f.endsWith('main.tex')).some((f) => fs.readFileSync(path.join(s.dir, f)).equals(old('one caf\xe9\n'))), 'the other program’s version is gone')
})
