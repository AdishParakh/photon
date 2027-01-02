// Updating by itself: who may send an update, and swapping the old app for the new one without ever losing both.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { Installer, placeOf, signedBy, SWAP, UPDATE_KEY } from '../server/install.ts'
import { newer } from '../server/update.ts'

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519'), key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const sign = (o: object, k = privateKey) => { const signed = JSON.stringify(o); return JSON.stringify({ signed, signature: crypto.sign(null, Buffer.from(signed), k).toString('base64') }) }
const scratch = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'photon-update-')))
const file = { bytes: 5, sha256: crypto.createHash('sha256').update('hello').digest('hex') }

test('only the maker of Photon can sign an update', () => {
  const good = sign({ version: '1.0.0', files: {} })
  assert.equal(signedBy(key, good)?.version, '1.0.0')
  assert.equal(signedBy(key, good.replace('1.0.0', '2.0.0')), undefined)
  assert.equal(signedBy(key, sign({ version: '1.0.0', files: {} }, crypto.generateKeyPairSync('ed25519').privateKey)), undefined)
  for (const bad of ['', '{}', 'null', '[]', '{"signed":"{}"}']) assert.equal(signedBy(key, bad), undefined)
  assert.equal(signedBy('', good), undefined)
  assert.equal(crypto.createPublicKey({ key: Buffer.from(UPDATE_KEY, 'base64'), format: 'der', type: 'spki' }).asymmetricKeyType, 'ed25519')
})

test('nothing is unpacked unless it is signed, newer, and exactly what was signed', async () => {
  const app = path.join(scratch(), 'Photon.app'), stage = app + '-stage'; fs.mkdirSync(app)
  let raw = '', body = 'hello', asked = 0
  const get = (async (u: string) => { if (!u.endsWith('.json')) asked++; return new Response(u.endsWith('.json') ? raw : body) }) as unknown as typeof fetch
  const go = (v = '2.0.0') => new Installer({ app, stage, exe: 'x' }, '1.0.0', newer, key, get).prepare(v, 'https://a/b.json', { name: 'a.zip', url: 'https://a/a.zip' })
  const files = { 'a.zip': file }
  raw = sign({ version: '2.0.0', files }, crypto.generateKeyPairSync('ed25519').privateKey); await assert.rejects(go(), /signed/)
  raw = sign({ version: '1.5.0', files }); await assert.rejects(go(), /signed/) // another release's signature
  raw = sign({ version: '0.9.0', files }); await assert.rejects(go('0.9.0'), /signed/) // an old release offered as new
  raw = sign({ version: '2.0.0', files: { 'b.zip': file } }); await assert.rejects(go(), /signed/)
  assert.equal(asked, 0)
  raw = sign({ version: '2.0.0', files }); body = 'jello'; await assert.rejects(go(), /thrown away/)
  assert.equal(asked, 1); assert.ok(!fs.existsSync(path.join(stage, 'new')) && !fs.existsSync(path.join(stage, 'ready.json')))
})

test('an app that can’t be replaced where it is is left to the person', () => {
  const dir = scratch(), exe = (a: string) => path.join(a, 'Contents/MacOS/Photon'), app = path.join(dir, 'Photon.app')
  fs.mkdirSync(path.join(app, 'Contents/MacOS'), { recursive: true })
  if (process.platform !== 'win32') assert.deepEqual(placeOf(exe(app), '/data', 'darwin'), { app, stage: '/data/update', exe: 'Contents/MacOS/Photon' })
  assert.equal(placeOf(exe('/private/var/folders/x/AppTranslocation/ABC/d/Photon.app'), '/data', 'darwin'), undefined)
  assert.equal(placeOf(exe('/Volumes/Photon/Photon.app'), '/data', 'darwin'), undefined)
  assert.equal(placeOf('/usr/local/bin/node', '/data', 'darwin'), undefined)
  assert.equal(placeOf('/usr/bin/photon', '/data', 'linux'), undefined)
})

const swap = (win: boolean, spoil?: (d: string) => void) => {
  const dir = scratch(), app = path.join(dir, 'Photon'), stage = win ? path.join(app, '.update') : path.join(dir, 'stage'), put = (f: string, s: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s) }
  put(path.join(app, 'Photon.exe'), 'old'); put(path.join(app, 'resources/app.asar'), 'old'); put(path.join(app, 'mine.txt'), 'mine')
  put(path.join(stage, 'new/Photon.exe'), 'new'); put(path.join(stage, 'new/resources/app.asar'), 'new'); put(path.join(stage, 'new/added.dll'), 'new'); put(path.join(stage, 'ready.json'), '{}')
  if (win) put(path.join(stage, 'new/.update/log.txt'), 'packed after it had been opened once')
  spoil?.(dir)
  fs.writeFileSync(path.join(stage, 'swap.cjs'), SWAP)
  const gone = execFileSync(process.execPath, ['-p', 'process.pid']).toString().trim()
  execFileSync(process.execPath, [path.join(stage, 'swap.cjs'), JSON.stringify({ app, stage, exe: 'Photon.exe', pid: +gone, version: '2.0.0', restart: false, win })])
  return { app, stage, read: (f: string) => { try { return fs.readFileSync(path.join(app, f), 'utf8') } catch { return } }, said: JSON.parse(fs.readFileSync(path.join(stage, 'result.json'), 'utf8')) }
}
test('the new one takes the place of the old one', () => {
  for (const win of process.platform === 'win32' ? [true] : [true, false]) {
    const r = swap(win)
    assert.deepEqual(r.said, { ok: true, version: '2.0.0' })
    for (const f of ['Photon.exe', 'resources/app.asar', 'added.dll']) assert.equal(r.read(f), 'new', f)
    if (win) assert.equal(r.read('mine.txt'), 'mine') // on Windows it's a folder people can put things in
    assert.ok(!fs.existsSync(path.join(r.stage, 'ready.json')))
  }
})
test('if the new one can’t go in, the old one is put back whole', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const r = swap(true, (d) => fs.chmodSync(path.join(d, 'Photon/.update/new/resources'), 0))
  assert.equal(r.said.ok, false)
  for (const f of ['Photon.exe', 'resources/app.asar']) assert.equal(r.read(f), 'old', f)
  assert.equal(r.read('added.dll'), undefined); assert.equal(r.read('mine.txt'), 'mine')
  const m = swap(false, (d) => fs.rmSync(path.join(d, 'stage/new'), { recursive: true }))
  assert.equal(m.said.ok, false); assert.equal(m.read('Photon.exe'), 'old')
})
