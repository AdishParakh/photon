import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { start } from './help.ts'
let s: Awaited<ReturnType<typeof start>>
before(async () => { s = await start(5140, 'hosted') })
after(() => s.stop())
test('accounts need a code, and people only see their own projects', async () => {
  const code = s.app.store.newCode(), out = s.as()
  assert.equal((await out.call('GET', '/api/me')).json.firstRun, true)
  assert.notEqual((await out.call('POST', '/api/signup', { name: 'eve', password: 'long enough pass', code: 'wrong' })).status, 200)
  const a = await out.call('POST', '/api/signup', { name: 'ana', password: 'long enough pass', code })
  assert.equal(a.status, 200); const ana = s.as(a.cookie)
  assert.equal((await ana.call('GET', '/api/me')).json.who.admin, true)
  assert.notEqual((await out.call('POST', '/api/signup', { name: 'eve', password: 'long enough pass', code })).status, 200, 'a code worked twice')
  const b = await out.call('POST', '/api/signup', { name: 'ben', password: 'another good pass', code: (await ana.call('POST', '/api/codes')).json.code }), ben = s.as(b.cookie)
  assert.equal((await ben.call('POST', '/api/codes')).status, 403)

  const p = (await ana.call('POST', '/api/projects', { name: 'Ours', template: 'ia-physics' })).json
  assert.equal((await ben.call('GET', `/api/p/${p.id}`)).status, 404)
  assert.equal((await ben.call('GET', '/api/projects')).json.length, 0)
  fs.mkdirSync(path.dirname(s.app.coverPath(p.id)), { recursive: true }); fs.writeFileSync(s.app.coverPath(p.id), '%PDF-1.5')
  assert.equal((await ana.call('GET', `/api/p/${p.id}/cover`)).status, 200); assert.ok((await ana.call('GET', '/api/projects')).json[0].cover)
  for (const x of [ben, out]) assert.equal((await x.call('GET', `/api/p/${p.id}/cover`)).status, 404, 'someone else could see a page of it')
  assert.equal((await ana.call('POST', '/api/projects', { dir: '/etc' })).status, 400, 'a server must not open its own folders')
  assert.equal((await ana.call('POST', `/api/p/${p.id}/python`, { path: 'x.py' })).status, 403)
  assert.equal((await ana.call('PUT', '/api/settings', {})).status, 403)
  assert.equal((await ana.call('GET', `/api/p/${p.id}`)).json.dir, undefined)

  const token = (await ana.call('POST', `/api/p/${p.id}/share`, { role: 'edit' })).json.url.split('/').pop()
  assert.equal((await ben.call('POST', '/api/join', { token })).json.role, 'edit')
  assert.equal((await ben.call('GET', '/api/projects')).json.length, 1)
  assert.equal((await ben.call('POST', `/api/p/${p.id}/share`, { role: 'edit' })).status, 403)
  const [x, y] = await Promise.all([ana.type(p.id, 'main.tex'), ben.type(p.id, 'main.tex')])
  y.text.insert(0, '% hi from ben\n')
  const { until } = await import('./help.ts'); await until(() => x.text.toString().startsWith('% hi from ben'), 'ben’s edit')
  x.end(); y.end()
  assert.notEqual((await out.call('POST', '/api/login', { name: 'ana', password: 'nope' })).status, 200)
  assert.equal((await out.call('POST', '/api/login', { name: 'ana', password: 'long enough pass' })).status, 200)
  await ana.call('POST', '/api/logout'); let last = 0
  for (let i = 0; i < 14; i++) last = (await out.call('POST', '/api/login', { name: 'ana', password: 'guess' + i })).status
  assert.equal(last, 429, 'guessing passwords isn’t slowed down')
})
