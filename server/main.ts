import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { App } from './app.ts'
import { canIsolate } from './compile.ts'
import { defaultDirs } from './config.ts'

// photon-server              a shared server with accounts
// photon-server --desktop    what the desktop app runs, in a browser instead
const desktop = process.argv.includes('--desktop')
const mode = desktop ? 'desktop' : 'hosted'
const env = process.env

if (!desktop && !canIsolate() && env.PHOTON_ALLOW_UNSANDBOXED !== '1') {
  console.error('Photon can’t lock LaTeX into each project on this machine, so documents could read each other’s files.\n' +
    'Run it with the supplied Dockerfile (as root inside the container), or set PHOTON_ALLOW_UNSANDBOXED=1 if you trust everyone who can edit.')
  process.exit(1)
}
const app = new App({
  mode, ...defaultDirs(mode), webDir: env.PHOTON_WEB ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../web'),
  port: +(env.PORT ?? 4870), host: env.HOST ?? (desktop ? '127.0.0.1' : '0.0.0.0'), publicUrl: env.PUBLIC_URL?.replace(/\/$/, ''), trustProxy: env.TRUST_PROXY === '1',
})
const port = await app.listen()
if (desktop) console.log(`Photon is ready: http://127.0.0.1:${port}/?t=${app.localToken}`)
else {
  console.log(`Photon server is listening on port ${port}`)
  if (!app.store.data.users.length) console.log(`No accounts yet. Create the first one (the server owner) with this sign-up code: ${app.store.newCode()}`)
}
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { void app.close().finally(() => process.exit(0)) })
