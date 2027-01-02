import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import test, { after, before } from 'node:test'
import { start, until } from './help.ts'
let a: Awaited<ReturnType<typeof start>>, b: Awaited<ReturnType<typeof start>>
const read = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '')
before(async () => { a = await start(5160); b = await start(5180); process.env.PHOTON_TEST_GIT = '1' })
after(async () => { await b.stop(); await a.stop() })
const folder = async (s: typeof a, name: string, files: Record<string, string>) => { const d = path.join(s.dir, name); fs.mkdirSync(d); for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(d, f), t); return { d, id: (await s.me.call('POST', '/api/projects', { dir: d })).json.id as string } }

test('two apps keep the same folder in step, offline edits included', async () => {
  const p = await folder(a, 'joint', { 'main.tex': 'one\ntwo\nthree\n', 'pic.png': 'PNGDATA' })
  const link = (await a.me.call('POST', `/api/p/${p.id}/share`, { role: 'edit' })).json.url
  process.env.PHOTON_PROJECTS = path.join(b.dir, 'projects')
  const got = (await b.me.call('POST', '/api/join-remote', { link, name: 'Friend' })).json
  await b.me.call('GET', `/api/p/${got.id}`)
  const there = path.join(b.dir, 'projects', 'joint'), M = (d: string) => read(path.join(d, 'main.tex'))
  await until(() => M(there) === 'one\ntwo\nthree\n' && read(path.join(there, 'pic.png')) === 'PNGDATA', 'the files to copy across')
  const x = await a.me.type(p.id, 'main.tex'), y = await b.me.type(got.id, 'main.tex')
  x.text.insert(0, 'A'); y.text.insert(y.text.length, 'B')
  await until(() => M(p.d) === 'Aone\ntwo\nthree\nB' && M(there) === M(p.d), 'both edits on both computers')
  x.end(); y.end()
  fs.writeFileSync(path.join(there, 'new.tex'), 'made on the other side')
  await until(() => read(path.join(p.d, 'new.tex')) === 'made on the other side', 'a new file to cross over')
})
test('Overleaf sync pulls, pushes, and stops at a clash', async () => {
  const git = (cwd: string, ...x: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...x], { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString()
  const bare = path.join(a.dir, 'ol.git'), far = path.join(a.dir, 'far')
  git(a.dir, 'init', '-q', '--bare', '-b', 'master', bare); git(a.dir, 'clone', '-q', bare, far)
  const push = (f: string, t: string) => { git(far, 'pull', '-q', '--no-rebase', 'origin', 'master'); fs.writeFileSync(path.join(far, f), t); git(far, 'add', '-A'); git(far, 'commit', '-qm', 'x'); git(far, 'push', '-q', 'origin', 'HEAD:master') }
  fs.writeFileSync(path.join(far, 'main.tex'), 'l1\nl2\nl3\nl4\nl5\n'); git(far, 'add', '-A'); git(far, 'commit', '-qm', 'x'); git(far, 'push', '-q', 'origin', 'HEAD:master')
  const p = await folder(a, 'ol', { 'mine.tex': 'mine\n' }), sync = (x: object = {}) => a.me.call('POST', `/api/p/${p.id}/overleaf`, x), main = path.join(p.d, 'main.tex')
  assert.equal((await sync({ url: pathToFileURL(bare).href })).json.status, 'synced')
  assert.match(read(main), /l1\nl2/); git(far, 'pull', '-q', '--no-rebase', 'origin', 'master'); assert.equal(read(path.join(far, 'mine.tex')), 'mine\n')
  assert.ok(!fs.existsSync(path.join(p.d, '.git')))
  push('main.tex', 'l1 far\nl2\nl3\nl4\nl5\n'); fs.writeFileSync(main, 'l1\nl2\nl3\nl4\nl5 near\n')
  assert.equal((await sync()).json.status, 'synced'); assert.equal(read(main), 'l1 far\nl2\nl3\nl4\nl5 near\n')
  push('main.tex', 'FAR\nl2\nl3\nl4\nl5 near\n'); fs.writeFileSync(main, 'NEAR\nl2\nl3\nl4\nl5 near\n')
  const c = (await sync()).json
  assert.equal(c.status, 'conflict'); assert.deepEqual(c.conflicts, ['main.tex']); assert.match(read(main), /^NEAR/)
  assert.equal((await sync({ prefer: 'theirs' })).json.status, 'synced'); assert.match(read(main), /^FAR/)
  assert.equal((await sync({ url: 'http://evil.example/x' })).status, 400)
})
