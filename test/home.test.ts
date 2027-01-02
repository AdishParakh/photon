// The menu on a document on the home page: its folder, a copy of it, and deleting it.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { start } from './help.ts'
let s: Awaited<ReturnType<typeof start>>, me: any, bin: string
const list = async () => (await me.call('GET', '/api/projects')).json as any[]
before(async () => {
  s = await start(5240); me = s.me; bin = path.join(s.dir, 'bin'); fs.mkdirSync(bin)
  s.app.config.trash = async (p) => fs.renameSync(p, path.join(bin, path.basename(p)))
})
after(() => s.stop())
const make = async (name: string) => (await me.call('POST', '/api/projects', { name })).json

test('a copy has everything in it, stands by itself, and gets a free name', async () => {
  const p = await make('Essay'); fs.mkdirSync(path.join(p.dir, 'pictures')); fs.writeFileSync(path.join(p.dir, 'pictures/a.png'), 'x')
  Object.assign(s.app.store.data.projects[p.id], { overleaf: { url: 'https://git.overleaf.com/1', auto: true }, root: 'main.tex', dictionary: ['photon'] })
  const a = (await me.call('POST', `/api/p/${p.id}/duplicate`)).json, b = (await me.call('POST', `/api/p/${a.id}/duplicate`)).json
  assert.deepEqual([a.name, b.name], ['Essay copy', 'Essay copy 2']); assert.equal(path.dirname(a.dir), path.dirname(p.dir))
  assert.equal(fs.readFileSync(path.join(a.dir, 'pictures/a.png'), 'utf8'), 'x')
  const m = s.app.store.data.projects[a.id]; assert.equal(m.overleaf, undefined); assert.equal(m.root, 'main.tex'); assert.equal(m.foreign, undefined)
  fs.writeFileSync(path.join(a.dir, 'main.tex'), 'changed'); assert.notEqual(fs.readFileSync(path.join(p.dir, 'main.tex'), 'utf8'), 'changed')
})
test('a copy has what was typed a moment ago', async () => {
  const p = await make('Typing'), t = await me.type(p.id, 'main.tex'); t.text.insert(0, '% just typed\n')
  await new Promise((r) => setTimeout(r, 80))
  const c = (await me.call('POST', `/api/p/${p.id}/duplicate`)).json; t.end()
  assert.match(fs.readFileSync(path.join(c.dir, 'main.tex'), 'utf8'), /^% just typed/)
})
test('a copy of something others could write in is handled with the same care', async () => {
  const p = await make('Shared'); await me.call('GET', `/api/p/${p.id}`); const l = await s.app.open(p.id)
  s.app.store.data.projects[p.id].remote = { url: 'https://a.example', projectId: 'x', token: 't' }; l.project.guestEdits.add('plot.py')
  const c = (await me.call('POST', `/api/p/${p.id}/duplicate`)).json, live = await s.app.open(c.id)
  delete s.app.store.data.projects[p.id].remote
  assert.equal(live.project.meta.remote, undefined); assert.equal(s.app.safety(live.project).sandbox, true); assert.equal(s.app.safety(live.project).trustRc, false)
  assert.ok(live.project.guestEdits.has('plot.py'))
  const again = (await me.call('POST', `/api/p/${c.id}/duplicate`)).json; assert.equal(s.app.store.data.projects[again.id].foreign, true)
})
test('deleting says what is in it, and moves the folder to the bin', async () => {
  const p = await make('Old'); await me.call('GET', `/api/p/${p.id}`)
  const a = (await me.call('GET', `/api/p/${p.id}/about`)).json; assert.equal(a.dir, p.dir); assert.equal(a.files, 1); assert.deepEqual(a.top, ['main.tex'])
  assert.equal((await me.call('POST', `/api/p/${p.id}/trash-document`)).status, 200)
  assert.ok(!fs.existsSync(p.dir)); assert.ok(fs.existsSync(path.join(bin, 'Old/main.tex'))); assert.ok(!(await list()).some((x) => x.id === p.id))
})
test('a folder that holds more than the document is never deleted', async () => {
  const p = await make('Outer'), dir = path.join(p.dir, 'inner'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'main.tex'), 'x')
  const q = (await me.call('POST', '/api/projects', { dir })).json
  const r = await me.call('POST', `/api/p/${p.id}/trash-document`); assert.equal(r.status, 409); assert.match(r.json.error, /inner/); assert.ok(fs.existsSync(p.dir))
  await me.call('POST', `/api/p/${q.id}/forget`)
  const all = (await me.call('POST', '/api/projects', { dir: process.env.PHOTON_PROJECTS })).json
  for (const x of await list()) if (x.id !== all.id) await me.call('POST', `/api/p/${x.id}/forget`)
  assert.equal((await me.call('POST', `/api/p/${all.id}/trash-document`)).status, 409); assert.ok(fs.existsSync(process.env.PHOTON_PROJECTS!))
})
test('if the bin refuses, the document stays, and still works', async () => {
  const p = await make('Stuck'), was = s.app.config.trash; await me.call('GET', `/api/p/${p.id}`)
  s.app.config.trash = async () => { throw new Error('no') }
  assert.equal((await me.call('POST', `/api/p/${p.id}/trash-document`)).status, 500); s.app.config.trash = was
  assert.ok((await list()).some((x) => x.id === p.id)); assert.equal((await me.call('GET', `/api/p/${p.id}`)).status, 200)
})
test('only the person at this computer can do any of it', async () => {
  const p = await make('Private'), inv = (await me.call('POST', `/api/p/${p.id}/invites`, { role: 'edit' })).json
  const other = s.as(s.app.store.createSession({ guest: { id: 'g', name: 'G', projectId: p.id, role: 'edit', inviteId: inv?.id ?? 'x' } }))
  for (const [m, r] of [['GET', 'about'], ['POST', 'duplicate'], ['POST', 'trash-document']]) assert.ok([401, 403].includes((await other.call(m, `/api/p/${p.id}/${r}`)).status), r)
  assert.ok(fs.existsSync(p.dir))
})
test('deleting one file in a document leaves the rest of it alone', async () => {
  const p = await make('Two files'); await me.call('POST', `/api/p/${p.id}/create`, { path: 'b.tex' })
  assert.equal((await me.call('POST', `/api/p/${p.id}/delete`, { path: 'b.tex' })).status, 200)
  assert.ok(!fs.existsSync(path.join(p.dir, 'b.tex'))); assert.ok(fs.existsSync(path.join(p.dir, 'main.tex'))); assert.ok((await list()).some((x) => x.id === p.id))
})
