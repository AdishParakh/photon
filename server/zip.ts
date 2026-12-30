import zlib from 'node:zlib'

/** A minimal .zip writer: enough for "download this project". */
export function zip(files: { path: string; data: Buffer; mtime: number }[]): Buffer {
  const parts: Buffer[] = [], dir: Buffer[] = []
  let at = 0
  for (const f of files) {
    const name = Buffer.from(f.path, 'utf8'), crc = zlib.crc32(f.data), body = zlib.deflateRawSync(f.data)
    const d = new Date(f.mtime)
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)
    const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0800, 2); common.writeUInt16LE(8, 4)
    common.writeUInt16LE(time, 6); common.writeUInt16LE(date, 8); common.writeUInt32LE(crc, 10)
    common.writeUInt32LE(body.length, 14); common.writeUInt32LE(f.data.length, 18); common.writeUInt16LE(name.length, 22)
    parts.push(Buffer.from([0x50, 0x4b, 3, 4]), common, name, body)
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(at, 10)
    dir.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 3]), common, tail, name)
    at += 30 + name.length + body.length
  }
  const d = Buffer.concat(dir), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, d, end])
}
