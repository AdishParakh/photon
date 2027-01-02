// Signs a release, so that Photon will update itself to it: node scripts/sign.mjs <version> <Photon-for-Mac.zip> [Photon-for-Windows.zip …]
// Makes photon-update.json beside the first one. Upload it to the release together with them, under the same names.
// The key stays on the computer of whoever makes Photon, and never goes in the repository. “new-key” makes one, which ends updates for everybody who has the old one.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const keyFile = process.env.PHOTON_SIGN_KEY ?? path.join(os.homedir(), 'Library/Application Support/Photon signing key/photon-update-key.pem')
const [version, ...zips] = process.argv.slice(2), half = (k) => crypto.createPublicKey(k).export({ type: 'spki', format: 'der' }).toString('base64')
const die = (x) => { console.error(x); process.exit(1) }
if (version === 'new-key') {
  if (fs.existsSync(keyFile)) die(`There’s already a key at ${keyFile}.`)
  const { privateKey } = crypto.generateKeyPairSync('ed25519')
  fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 }); fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' })
  console.log(half(privateKey)); process.exit()
}
if (!/^\d+\.\d+\.\d+$/.test(version ?? '') || !zips.length) die('Usage: node scripts/sign.mjs 1.2.3 Photon-for-Mac.zip Photon-for-Windows.zip')
const key = crypto.createPrivateKey(fs.readFileSync(keyFile)), files = {}
if (!process.env.PHOTON_SIGN_KEY && !fs.readFileSync(new URL('../server/install.ts', import.meta.url), 'utf8').includes(`'${half(key)}'`)) die('This key isn’t the one in server/install.ts, so no Photon would accept the update.')
for (const z of zips) {
  const h = crypto.createHash('sha256'); for await (const c of fs.createReadStream(z)) h.update(c)
  files[path.basename(z)] = { bytes: fs.statSync(z).size, sha256: h.digest('hex') }
}
const signed = JSON.stringify({ version, files }), out = path.join(path.dirname(zips[0]), 'photon-update.json')
fs.writeFileSync(out, JSON.stringify({ signed, signature: crypto.sign(null, Buffer.from(signed), key).toString('base64') }))
console.log(`Made ${out}`)
