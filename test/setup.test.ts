// The installer's checks: what it refuses matters more than what it accepts.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { TEX_ARCH } from '../server/config.ts'
import { checkSignature, closure, MODULES, needs, owner, readList, release } from '../server/setup.ts'
import { start } from './help.ts'

/** Signs like gpg does: a version 4 signature over a file, RSA with SHA-256. */
function sign(data: Buffer, key: crypto.KeyObject, fp: string, text = 0) {
  const sub = Buffer.concat([Buffer.from([22, 33, 4]), Buffer.from(fp, 'hex')])
  sub[0] = sub.length - 1
  const n = Buffer.alloc(2); n.writeUInt16BE(sub.length)
  const signed = Buffer.concat([Buffer.from([4, text, 1, 8]), n, sub]), tail = Buffer.from([4, 255, 0, 0, 0, signed.length])
  const sig = crypto.sign('sha256', Buffer.concat([data, signed, tail]), key), bits = Buffer.alloc(2); bits.writeUInt16BE(sig.length * 8)
  const body = Buffer.concat([signed, Buffer.from([0, 0, 0, 0]), bits, sig]), len = Buffer.alloc(2); len.writeUInt16BE(body.length)
  return `-----BEGIN PGP SIGNATURE-----\n\n${Buffer.concat([Buffer.from([0x89]), len, body]).toString('base64').replace(/.{64}/g, '$&\n')}\n=AAAA\n-----END PGP SIGNATURE-----\n`
}
const pair = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const fp = 'ab'.repeat(20)

test('only a signature from a known key over exactly this data is accepted', () => {
  const a = pair(), b = pair(), n = (k: typeof a) => k.publicKey.export({ format: 'jwk' }).n!, data = Buffer.from('the list'), good = sign(data, a.privateKey, fp)
  checkSignature(data, good, { [fp]: n(a) })
  const lines = Buffer.from('a\nb\n'), asText = sign(Buffer.from('a\r\nb\r\n'), a.privateKey, fp, 1)
  checkSignature(lines, asText, { [fp]: n(a) })
  assert.throws(() => checkSignature(Buffer.from('a\nc\n'), asText, { [fp]: n(a) }), /isn’t signed/)
  assert.throws(() => checkSignature(Buffer.from('the lisT'), good, { [fp]: n(a) }), /isn’t signed/)
  assert.throws(() => checkSignature(data, sign(data, b.privateKey, fp), { [fp]: n(a) }), /isn’t signed/, 'a stranger claiming to be the known key')
  assert.throws(() => checkSignature(data, good, { ['cd'.repeat(20)]: n(a) }), /isn’t signed/)
  assert.throws(() => checkSignature(data, good), /isn’t signed/, 'the real keys')
  for (const junk of ['', 'hello', '-----BEGIN PGP SIGNATURE-----\n\nAAAA\n=AAAA\n-----END PGP SIGNATURE-----']) assert.throws(() => checkSignature(data, junk, { [fp]: n(a) }), /isn’t signed/)
})

test('the package list is read, and everything a package needs comes with it', () => {
  const list = readList(['name 00texlive.config\ndepend release/2026', 'name a\ndepend b\ndepend bin.ARCH\ncontainersize 5\ncontainerchecksum ff\nrunfiles size=1\n texmf-dist/tex/latex/a/a.sty\n texmf-dist/tex/latex/a/x.cls', 'name b\ndepend a', `name bin.${TEX_ARCH}`].join('\n\n'))
  assert.equal(release(list), '2026')
  assert.deepEqual(closure(list, ['a']).map((p) => p.name).sort(), ['a', 'b', `bin.${TEX_ARCH}`])
  assert.equal(owner(list, 'x.cls'), 'a'); assert.equal(owner(list, 'nope.sty'), undefined); assert.equal(list.get('a')!.size, 5)
  assert.deepEqual(needs('% \\usepackage{no}\n\\RequirePackage[x=1]{one, two}[2020/01/01]\\LoadClass{base}\\usepackage{\\name}'), ['one.sty', 'two.sty', 'base.cls'])
})

test('only the person at this computer can install, and only known things', async () => {
  const s = await start(4990)
  try {
    assert.equal((await s.as().call('POST', '/api/setup', { what: 'tex' })).status, 403)
    assert.equal((await s.as().call('GET', '/api/setup')).status, 403)
    assert.equal((await s.me.call('GET', '/api/setup')).json.running, false)
    for (const name of ['reqeusts', '__proto__', 'constructor', '--index-url=x']) assert.equal((await s.me.call('POST', '/api/setup', { what: 'python', name })).status, 400, name)
    for (const name of ['../x.sty', 'a b', '-x;y']) assert.equal((await s.me.call('POST', '/api/setup', { what: 'package', name })).status, 400, name)
    assert.equal((await s.me.call('POST', '/api/setup', { what: 'anything' })).status, 400)
    assert.equal((await s.me.call('GET', '/api/setup')).json.running, false)
    assert.equal(MODULES.PIL, 'pillow')
  } finally { await s.stop() }
})
