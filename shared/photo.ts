/** Which way up a JPEG was taken, from 1 to 8. LaTeX takes no notice of it, so anything but 1 has to be turned first. */
export function turned(b: Uint8Array): number {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  try {
    if (v.getUint16(0) !== 0xffd8) return 1
    for (let i = 2; i < v.byteLength - 12 && v.getUint8(i) === 0xff; i += 2 + v.getUint16(i + 2)) {
      if (v.getUint8(i + 1) !== 0xe1 || v.getUint32(i + 4) !== 0x45786966) continue // the block called Exif
      const t = i + 10, le = v.getUint16(t) === 0x4949, dir = t + v.getUint32(t + 4, le)
      for (let n = v.getUint16(dir, le), e = dir + 2; n > 0; n--, e += 12) if (v.getUint16(e, le) === 0x112) { const o = v.getUint16(e + 8, le); return o >= 1 && o <= 8 ? o : 1 }
    }
  } catch { /* cut short, or not what it says it is */ }
  return 1
}
