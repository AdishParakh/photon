import { ApiError } from './api'
import { isLocal } from './state'

/** Open any picture, the right way up. iPhones save HEIC photos, which the browser can’t open but the Mac can. */
export async function bitmap(f: Blob): Promise<ImageBitmap> {
  const open = (b: Blob) => createImageBitmap(b, { imageOrientation: 'from-image' })
  try { return await open(f) } catch (e) {
    const head = new TextDecoder('latin1').decode(await f.slice(4, 12).arrayBuffer())
    if (!/^ftyp(hei|hev|mif1|msf1)/.test(head)) throw e
    if (!isLocal.value) throw new Error('iPhone HEIC photos can’t be opened here. Open it in Preview, choose File, Export, and pick JPEG.')
    const r = await fetch('/api/jpeg', { method: 'POST', body: f })
    if (!r.ok) throw new ApiError(r.status, (await r.json().catch(() => ({}))).error ?? 'That photo can’t be opened.', {})
    return open(await r.blob())
  }
}
export const isHeic = (f: File) => /heic|heif/i.test(f.type + f.name)
