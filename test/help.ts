// Starts a real server on scratch folders, and small clients to talk to it.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WebSocket } from 'ws'
import { WebsocketProvider } from 'y-websocket'
import * as Y from 'yjs'
import { App } from '../server/app.ts'

export const until = async <T>(f: () => T | Promise<T>, what: string, ms = 25_000): Promise<NonNullable<T>> => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 60))) { const v = await f(); if (v) return v }
  throw new Error(`Gave up waiting for ${what}`)
}
/** Each test file runs in a process of its own, several at once, so each gets its own hundred ports. Two wanting the same one made the second fail, or wait for ever. */
const mine = (port: number) => 10_000 + (process.pid % 390) * 100 + (port % 100)
export async function start(port: number, mode: 'desktop' | 'hosted' = 'desktop') {
  port = mine(port)
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'photon-test-')))
  process.env.PHOTON_PROJECTS = path.join(dir, 'projects') // never the real documents folder
  process.env.PAR_GLOBAL_TEMP ??= path.join(dir, 'par') // biber unpacks itself here, once for each test file
  fs.mkdirSync(process.env.PAR_GLOBAL_TEMP, { recursive: true })
  const app = new App({ mode, dataDir: `${dir}/data`, cacheDir: `${dir}/cache`, webDir: dir, port, host: '127.0.0.1' } as never)
  const at = await app.listen(), url = `http://127.0.0.1:${at}`
  const as = (token?: string, base = url) => {
    const call = async (method: string, route: string, body?: unknown, headers: Record<string, string> = {}) => {
      const raw = body instanceof Uint8Array
      const r = await fetch(base + route, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(raw ? {} : { 'Content-Type': 'application/json' }), ...headers }, body: raw ? new Uint8Array(body) : body === undefined ? undefined : JSON.stringify(body) })
      const b = Buffer.from(await r.arrayBuffer()); let json: any; try { json = JSON.parse(b.toString()) } catch { /* a file */ }
      return { status: r.status, json, body: b, cookie: r.headers.get('set-cookie')?.split(';')[0].split('=')[1] }
    }
    const type = async (project: string, file: string) => {
      const info = (await call('GET', `/api/p/${project}/doc?path=${encodeURIComponent(file)}`)).json, y = new Y.Doc(), text = y.getText('t')
      class WS extends WebSocket { constructor(u: string, p?: string[]) { super(u, p, { headers: { Authorization: `Bearer ${token}` } }) } }
      const link = new WebsocketProvider(`${base.replace('http', 'ws')}/ws/doc/${project}`, info.docId, y, { disableBc: true, WebSocketPolyfill: WS as never })
      await until(() => link.synced, `${file} to load`)
      return { text, link, readOnly: info.readOnly, end: () => { link.destroy(); y.destroy() } }
    }
    const events = (project: string) => {
      const seen: any[] = [], ws = new WebSocket(`${base.replace('http', 'ws')}/ws/events/${project}`, { headers: { Authorization: `Bearer ${token}` } })
      ws.on('message', (d) => seen.push(JSON.parse(String(d)))); ws.on('error', () => {})
      return { seen, ws, open: () => until(() => ws.readyState === 1, 'the live connection'), end: () => ws.close() }
    }
    const build = async (project: string, root = 'main.tex') => {
      await call('POST', `/api/p/${project}/build`, { root })
      return until(async () => { const s = (await call('GET', `/api/p/${project}/status?root=${encodeURIComponent(root)}`)).json; return s?.info && !s.info.held && s.info.kind === 'full' && s.info }, 'the full build', 60_000)
    }
    return { call, type, events, build }
  }
  return { app, dir, url, as, me: as(app.localToken), stop: async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }) } }
}
