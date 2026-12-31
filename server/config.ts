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

/** Where Photon keeps the LaTeX and Python packages it installs. No spaces in the path, because TeX trips over them. */
const tools = () => process.env.PHOTON_TOOLS ?? path.join(os.homedir(), 'Library/PhotonTools')
export const texDir = () => path.join(tools(), 'texlive')
export const pythonDir = () => path.join(tools(), 'python')

/** Apps opened from the Dock don't inherit the Terminal's PATH, so add the places TeX and Python live. */
export function toolEnv(): NodeJS.ProcessEnv {
  const extra = ['/Library/TeX/texbin', '/usr/local/bin', '/opt/homebrew/bin',
    '/Library/Frameworks/Python.framework/Versions/Current/bin',
    // photon.json is written last, so a half-finished install is never used.
    ...(fs.existsSync(path.join(texDir(), 'photon.json')) ? [path.join(texDir(), 'bin/universal-darwin')] : []), '/usr/bin', '/bin', '/usr/sbin', '/sbin']
  const have = (process.env.PATH ?? '').split(':').filter(Boolean)
  // PHOTON_OWN_TEX=1 uses only the LaTeX Photon installed, even when MacTeX is there too. The tests need it.
  const all = [...new Set([...have, ...extra])].filter((d) => !process.env.PHOTON_OWN_TEX || d.startsWith(texDir()) || !/\/texbin$|\/texlive\//.test(d))
  return { ...process.env, PATH: all.join(':'), max_print_line: '10000', error_line: '254', half_error_line: '238' }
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

/** Every Mac has a /usr/bin/git and python3, but until Apple's command line tools are installed they only open a window asking for them. */
function placeholder(name: string) {
  if (process.platform !== 'darwin' || !/^(git|python3)$/.test(name)) return false
  let dev = '/Library/Developer/CommandLineTools'; try { dev = fs.readlinkSync('/var/db/xcode_select_link') } catch { /* the usual place */ }
  return ![dev, '/Library/Developer/CommandLineTools', '/Applications/Xcode.app/Contents/Developer'].some((d) => fs.existsSync(path.join(d, 'usr/bin', name)))
}
export function findTool(name: string, candidates: string[] = []): string | undefined {
  for (const c of candidates) if (fs.existsSync(c)) return c
  for (const dir of toolEnv().PATH!.split(':')) {
    const p = path.join(dir, name)
    if (fs.existsSync(p) && !(dir === '/usr/bin' && placeholder(name))) return p
  }
}
