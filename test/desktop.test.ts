import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { findTool } from '../server/config.ts'
import { COUNT_RULES } from '../server/count.ts'
import { sample } from './sample-docx.ts'
import { start, until } from './help.ts'

let s: Awaited<ReturnType<typeof start>>, id: string, dir: string
const secret = path.join(os.tmpdir(), `../photon-secret-${process.pid}`)
before(async () => {
  s = await start(5110); process.env.PHOTON_PROJECTS = path.join(s.dir, 'projects')
  dir = path.join(s.dir, 'paper'); fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'main.tex'), '\\documentclass{article}\n\\begin{document}\n\\section{One}\nHello there.\n\\end{document}\n')
  fs.writeFileSync(path.join(dir, 'plot.py'), 'print("ran " + str(6*7))\n'); fs.writeFileSync(path.join(dir, 'latexmkrc'), '$pdf_mode = 1;\n')
  id = (await s.me.call('POST', '/api/projects', { dir })).json.id
})
after(() => s.stop())

test('nothing is served without the app’s own key', async () => {
  for (const r of ['/api/projects', `/api/p/${id}`, `/api/p/${id}/raw?path=main.tex`]) assert.equal((await s.as().call('GET', r)).status, 401)
  assert.equal((await s.me.call('POST', '/api/projects', { name: 'x' }, { Origin: 'https://evil.example' })).status, 403)
})
test('it builds, and jumps between the page and the code', async () => {
  const b = await s.me.build(id)
  assert.equal(b.ok, true); assert.equal(b.pages, 1)
  assert.equal((await s.me.call('GET', `/api/p/${id}/pdf?root=main.tex`)).body.subarray(0, 5).toString(), '%PDF-')
  const f = (await s.me.call('GET', `/api/p/${id}/forward?root=main.tex&path=main.tex&from=4`)).json.rect
  assert.ok(f, 'no place found for line 4')
  assert.ok(await until(async () => (await s.me.call('GET', `/api/p/${id}/status?root=main.tex`)).json.info.words?.text === 2, 'the word count'))
})
test('only the words of the text are counted', () => {
  const f = path.join(s.dir, 'count'); fs.mkdirSync(f); fs.writeFileSync(path.join(f, 'rules.txt'), COUNT_RULES)
  fs.writeFileSync(path.join(f, 'a.tex'), String.raw`\documentclass{article}
\begin{document}
\section{Not here}
One two \parencite[see][12]{key} \textcite{key} \autocites{a}{b} \href{https://a.b/c}{three four} \url{https://a.b/c} \ref{x}\footnote{no no}
\begin{longtable}{ll} a & b \ c & d \end{longtable}
\begin{lstlisting}[language=Python]
x = 1
\end{lstlisting}
\begin{table}\caption{no}\begin{tabular}{l} no \end{tabular}\end{table}
\begin{equation} a = b \text{ since no} \end{equation} five $x$ \textbf{six}.
\end{document}
`)
  const out = execFileSync(findTool('texcount')!, ['-opt=rules.txt', 'a.tex'], { cwd: f, encoding: 'utf8' })
  assert.match(out, /Words in text: 6\n/); assert.ok(!/Invalid/.test(out))
})
test('files can’t be reached outside the project', async () => {
  for (const p of ['../data/photon.json', '/etc/passwd', '..%2f..%2fx', 'a/../../data']) assert.notEqual((await s.me.call('GET', `/api/p/${id}/raw?path=${encodeURIComponent(p)}`)).status, 200, p)
  assert.notEqual((await s.me.call('PUT', `/api/p/${id}/upload?path=${encodeURIComponent('../evil.tex')}`, Buffer.from('x'))).status, 200)
  assert.ok(!fs.existsSync(path.join(s.dir, 'evil.tex')))
})
test('Python runs, and its output comes back', async () => {
  const e = s.me.events(id); await e.open()
  assert.equal((await s.me.call('POST', `/api/p/${id}/python`, { path: 'plot.py' })).status, 200)
  await until(() => e.seen.some((m) => m.type === 'py' && m.event === 'end' && m.code === 0), 'the script to finish')
  assert.match(e.seen.filter((m) => m.event === 'out').map((m) => m.text).join(''), /ran 42/)
  e.end()
})
test('two people type at once, viewers can’t, and guests are kept in their place', async () => {
  const join = async (role: string, name: string) => {
    const link = (await s.me.call('POST', `/api/p/${id}/share`, { role })).json.url as string, u = new URL(link)
    const j = (await s.as(undefined, u.origin).call('POST', '/api/join', { token: u.pathname.split('/').pop(), name, app: true })).json
    return s.as(j.token, u.origin)
  }
  const [friend, reader] = [await join('edit', 'Friend'), await join('view', 'Reader')]
  const [a, b, c] = await Promise.all([s.me.type(id, 'main.tex'), friend.type(id, 'main.tex'), reader.type(id, 'main.tex')])
  assert.equal(c.readOnly, true)
  const at = a.text.toString().indexOf('Hello')
  a.text.insert(at, 'MINE '); b.text.insert(b.text.toString().indexOf('there') + 5, ' FRIEND'); c.text.insert(0, 'VIEWER')
  await until(() => [a, b].every((x) => /MINE Hello there FRIEND\./.test(x.text.toString())), 'both edits to arrive')
  await until(() => /MINE Hello there FRIEND\./.test(fs.readFileSync(path.join(dir, 'main.tex'), 'utf8')), 'the file on disk')
  assert.ok(![a.text.toString(), fs.readFileSync(path.join(dir, 'main.tex'), 'utf8')].some((x) => x.includes('VIEWER')))
  // Another program changing the file is merged in too.
  fs.writeFileSync(path.join(dir, 'main.tex'), fs.readFileSync(path.join(dir, 'main.tex'), 'utf8').replace('One', 'Outside'))
  await until(() => b.text.toString().includes('\\section{Outside}'), 'the outside edit')

  assert.equal((await reader.call('POST', `/api/p/${id}/create`, { path: 'x.tex' })).status, 403)
  assert.equal((await friend.call('PUT', `/api/p/${id}/upload?path=latexmkrc`, Buffer.from('system("x")'))).status, 403)
  assert.equal((await friend.call('POST', `/api/p/${id}/rename`, { from: 'main.tex', to: '.latexmkrc' })).status, 403)
  assert.equal((await friend.call('POST', `/api/p/${id}/python`, { path: 'plot.py' })).status, 403)
  assert.equal((await friend.call('GET', '/api/projects')).json.length, 1)
  assert.equal((await friend.call('POST', '/api/projects', { dir: '/' })).status, 403)
  assert.equal((await friend.call('POST', '/api/import', Buffer.from('x'))).status, 403)

  // A friend's change to a script has to be approved before it runs on this Mac.
  assert.equal((await friend.call('PUT', `/api/p/${id}/upload?path=plot.py`, Buffer.from('print("changed")\n'))).status, 200)
  const no = await s.me.call('POST', `/api/p/${id}/python`, { path: 'plot.py' })
  assert.equal(no.status, 409); assert.deepEqual(no.json.guestEdits, ['plot.py'])

  // While shared, LaTeX can't read the owner's other files.
  fs.writeFileSync(path.join(s.dir, 'secret.txt'), 'TOPSECRET')
  await friend.call('PUT', `/api/p/${id}/upload?path=spy.tex`, Buffer.from(`\\documentclass{article}\\begin{document}\\newread\\f\\openin\\f=${path.join(s.dir, 'secret.txt')}\\relax \\ifeof\\f BLOCKED\\typeout{SPY-BLOCKED}\\else \\read\\f to\\x \\x\\typeout{SPY-READ}\\fi\\end{document}`))
  await friend.build(id, 'spy.tex')
  const logs = fs.readdirSync(path.join(s.dir, 'cache'), { recursive: true }).map(String).filter((f) => f.endsWith('spy.log')).map((f) => fs.readFileSync(path.join(s.dir, 'cache', f), 'latin1')).join('')
  if (process.platform === 'darwin') { assert.match(logs, /SPY-BLOCKED/); assert.ok(!/SPY-READ/.test(logs)) }

  // A bibliography still works inside those limits.
  await friend.call('PUT', `/api/p/${id}/upload?path=r.bib`, Buffer.from('@book{k, author={Ann Lee}, title={Waves}, year={2001}, publisher={P}}'))
  await friend.call('PUT', `/api/p/${id}/upload?path=cite.tex`, Buffer.from('\\documentclass{article}\\usepackage{biblatex}\\addbibresource{r.bib}\\begin{document}See \\cite{k}.\\printbibliography\\end{document}'))
  const cited = await friend.build(id, 'cite.tex')
  assert.equal(cited.ok, true); assert.deepEqual(cited.diagnostics, [])

  await s.me.call('POST', `/api/p/${id}/unshare`)
  const after = await friend.call('GET', `/api/p/${id}`).then((r) => r.status, () => 0)
  assert.ok([0, 401, 404].includes(after), `still in after unsharing: ${after}`)
  for (const x of [a, b, c]) x.end()
})
test('search, history and downloading', async () => {
  assert.equal((await s.me.call('GET', `/api/p/${id}/search?q=friend`)).json[0].path, 'main.tex')
  assert.ok(Array.isArray((await s.me.call('GET', `/api/p/${id}/history?path=main.tex`)).json))
  const f = path.join(s.dir, 'all.zip'); fs.writeFileSync(f, (await s.me.call('GET', `/api/p/${id}/zip`)).body)
  const { execFileSync } = await import('node:child_process'), list = execFileSync('unzip', ['-l', f]).toString()
  assert.match(list, /main\.tex/); assert.ok(!/latexmkrc/.test(list))
})
test('a Google Docs export becomes a document that builds', async () => {
  const i = (await s.me.call('POST', '/api/import', sample())).json
  assert.equal(i.count.equations, 6)
  for (const [name, extra] of [['EE', { template: 'ee-physics', look: 'adish' }], ['Plain', {}]] as const) {
    const imp = name === 'EE' ? i.id : (await s.me.call('POST', '/api/import', sample())).json.id
    const p = (await s.me.call('POST', '/api/projects', { name, import: imp, ...extra })).json
    const b = await s.me.build(p.id)
    assert.equal(b.ok, true, JSON.stringify(b.diagnostics))
    assert.equal((await s.me.call('POST', '/api/projects', { name: name + '2', import: imp })).status, 410)
  }
})
