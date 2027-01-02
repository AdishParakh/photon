import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { start } from './help.ts'
import { keys } from '../web/src/os.ts'
test('a guest can’t get round a rule by changing capitals', async () => {
  const s = await start(5390)
  try {
    const dir = path.join(s.dir, 'caps'); fs.mkdirSync(dir); fs.writeFileSync(dir + '/main.tex', '\\documentclass{article}\\begin{document}x\\end{document}\n'); fs.writeFileSync(dir + '/run.py', 'print("mine")\n')
    const id = (await s.me.call('POST', '/api/projects', { dir })).json.id, u = new URL((await s.me.call('POST', `/api/p/${id}/share`, { role: 'edit' })).json.url)
    const j = (await s.as(undefined, u.origin).call('POST', '/api/join', { token: u.pathname.split('/').pop(), name: 'Guest', app: true })).json, g = s.as(j.token, u.origin)
    for (const n of ['latexmkrc', 'Latexmkrc', '.LATEXMKRC', encodeURIComponent('latexm\u212Arc')]) assert.equal((await g.call('PUT', `/api/p/${id}/upload?path=${n}`, Buffer.from('1;'))).status, 403, n)
    await g.call('PUT', `/api/p/${id}/upload?path=RUN.PY`, Buffer.from('print("guest")\n'))
    const r = await s.me.call('POST', `/api/p/${id}/python`, { path: 'run.py' }); assert.notEqual(r.status, 200, 'it asks first')
    assert.equal((await g.call('POST', `/api/p/${id}/trust`, {})).status, 403); assert.equal((await s.me.call('POST', `/api/p/${id}/trust`, {})).status, 200)
  } finally { await s.stop() }
})
test('somebody who joined another person’s document can also agree to build it, and a stand-in module is noticed', async () => {
  const s = await start(5392)
  try {
    const dir = path.join(s.dir, 'joined'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'main.tex'), 'x\n'); fs.writeFileSync(path.join(dir, 'run.py'), 'import numpy\n')
    const id = (await s.me.call('POST', '/api/projects', { dir })).json.id, u = new URL((await s.me.call('POST', `/api/p/${id}/share`, { role: 'edit' })).json.url)
    const j = (await s.as(undefined, u.origin).call('POST', '/api/join', { token: u.pathname.split('/').pop(), name: 'Guest', app: true })).json, g = s.as(j.token, u.origin)
    for (const n of ['numpy.pyc', 'numpy.pyd', 'numpy.so']) assert.equal((await g.call('PUT', `/api/p/${id}/upload?path=${n}`, Buffer.from('1'))).status, 200)
    assert.equal((await s.me.call('POST', `/api/p/${id}/python`, { path: 'run.py' })).json.guestEdits.length, 3)
    const meta = s.app.store.data.projects[id]; meta.remote = { url: 'http://127.0.0.1:1', projectId: 'x', token: 'x' }; meta.members = { local: 'edit' }
    assert.equal((await s.me.call('POST', `/api/p/${id}/trust`, {})).status, 200); assert.equal(meta.trusted, true)
  } finally { await s.stop() }
})
test('shortcuts are written the way each computer does', () => { assert.equal(keys('⌘⇧R', false), 'Ctrl+Shift+R'); assert.equal(keys('⌘-click a reference', false), 'Ctrl+click a reference'); assert.equal(keys('⇧⌥F', false), 'Shift+Alt+F'); assert.equal(keys('⌘B', true), '⌘B') })
