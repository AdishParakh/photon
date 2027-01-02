// Makes desktop/icon.ico, the Windows icon, from the Mac one: node scripts/icon.mjs (on a Mac, which has iconutil and sips).
// An .ico is a list of sizes followed by the pictures. Windows reads PNG pictures in it, and has done since Vista.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** Puts square PNG pictures in one .ico file. */
export function ico(pictures) {
  const head = Buffer.alloc(6 + 16 * pictures.length)
  head.writeUInt16LE(1, 2); head.writeUInt16LE(pictures.length, 4) // 1 means an icon rather than a cursor
  let at = head.length
  pictures.forEach((png, i) => {
    if (png.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a PNG picture')
    const size = png.readUInt32BE(16), e = 6 + 16 * i
    if (size !== png.readUInt32BE(20) || size > 256) throw new Error('Pictures must be square, and 256 at most')
    head[e] = head[e + 1] = size % 256 // 256 is written as 0
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6); head.writeUInt32LE(png.length, e + 8); head.writeUInt32LE(at, e + 12)
    at += png.length
  })
  return Buffer.concat([head, ...pictures])
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  const desktop = path.join(import.meta.dirname, '../desktop'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photon-icon-'))
  try {
    execFileSync('iconutil', ['-c', 'iconset', path.join(desktop, 'icon.icns'), '-o', path.join(dir, 'i.iconset')])
    const big = fs.readdirSync(path.join(dir, 'i.iconset')).map((f) => path.join(dir, 'i.iconset', f)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0]
    const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256] // what Windows asks for at 100%, 125%, 150% and 200%
    fs.writeFileSync(path.join(desktop, 'icon.ico'), ico(sizes.map((n) => {
      const to = path.join(dir, `${n}.png`)
      execFileSync('sips', ['-s', 'format', 'png', '-z', String(n), String(n), big, '--out', to], { stdio: 'ignore' })
      return fs.readFileSync(to)
    })))
    console.log('Made desktop/icon.ico')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
