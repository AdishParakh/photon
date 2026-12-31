export class ApiError extends Error { constructor(public status: number, message: string, public data: Record<string, any>) { super(message) } }

export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { method, headers: body === undefined || body instanceof Blob ? {} : { 'Content-Type': 'application/json' }, body: body instanceof Blob ? body : body === undefined ? undefined : JSON.stringify(body) })
  } catch { throw new ApiError(0, 'Lost the connection to Photon. It will reconnect by itself.', {}) }
  const data = await res.json().catch(() => ({}))
  if (!res.ok && data.need) dispatchEvent(new CustomEvent('photon:need', { detail: data.need }))
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Something went wrong.', data)
  return data as T
}
export const q = (o: Record<string, string | number | undefined>) => '?' + Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&')
