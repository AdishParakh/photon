import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export interface Config {
  mode: 'desktop' | 'hosted'
  dataDir: string
  cacheDir: string
  webDir: string
  port: number
  host: string
  publicUrl?: string
  trustProxy: boolean
  /** Moves a file to the system bin. Supplied by the Mac app. */
  trash?: (absolute: string) => Promise<void>
}

/** Where documents made inside the app are kept. */
export const projectsDir = () => process.env.PHOTON_PROJECTS ?? path.join(os.homedir(), 'Documents/Photon Documents')

/** Apps opened from the Dock don't inherit the Terminal's PATH, so add the places TeX and Python live. */
export function toolEnv(): NodeJS.ProcessEnv {
  const extra = ['/Library/TeX/texbin', '/usr/local/bin', '/opt/homebrew/bin',
    '/Library/Frameworks/Python.framework/Versions/Current/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']
  const have = (process.env.PATH ?? '').split(':').filter(Boolean)
  return { ...process.env, PATH: [...new Set([...have, ...extra])].join(':'), max_print_line: '10000', error_line: '254', half_error_line: '238' }
}

export function defaultDirs(mode: Config['mode']) {
  const env = process.env
  if (mode === 'desktop' && process.platform === 'darwin') return {
    dataDir: env.PHOTON_DATA ?? path.join(os.homedir(), 'Library/Application Support/Photon/data'),
    cacheDir: env.PHOTON_CACHE ?? path.join(os.homedir(), 'Library/Caches/Photon'),
  }
  const data = env.PHOTON_DATA ?? path.resolve('photon-data')
  return { dataDir: data, cacheDir: env.PHOTON_CACHE ?? path.join(data, 'cache') }
}

export function findTool(name: string, candidates: string[] = []): string | undefined {
  for (const c of candidates) if (fs.existsSync(c)) return c
  for (const dir of toolEnv().PATH!.split(':')) {
    const p = path.join(dir, name)
    if (fs.existsSync(p)) return p
  }
}
