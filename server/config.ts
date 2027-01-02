import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Place } from './install.ts'

export interface Config {
  mode: 'desktop' | 'hosted'
  dataDir: string
  cacheDir: string
  webDir: string
  port: number
  host: string
  publicUrl?: string
  trustProxy: boolean
  /** Which Photon this is. Left out, it never looks for updates. */
  version?: string
  /** Moves a file to the system bin. Supplied by the desktop app. */
  trash?: (absolute: string) => Promise<void>
  /** Where this app is, if it can be replaced by a newer one. Supplied by the desktop app. */
  place?: Place
  /** Closes Photon and opens it again, with the new version if one is waiting. */
  restart?: () => void
}

const win = process.platform === 'win32'
/** What only the desktop app can find out. On Windows the Documents folder is often moved into OneDrive. */
export const places: { documents?: string } = {}
/** Where documents made inside the app are kept. */
export const projectsDir = () => process.env.PHOTON_PROJECTS ?? path.join(places.documents ?? path.join(os.homedir(), 'Documents'), 'Photon Documents')

/** Windows keeps an app's settings in one folder, and what it can make again in another. */
const roaming = () => process.env.APPDATA ?? path.join(os.homedir(), 'AppData/Roaming'), nearby = () => process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData/Local')
/** Where Photon keeps the LaTeX and Python packages it installs. No spaces in the path, because TeX trips over them. */
const tools = () => process.env.PHOTON_TOOLS ?? (win ? path.join(nearby(), 'Photon', 'tools') : path.join(os.homedir(), 'Library/PhotonTools'))
export const texDir = () => path.join(tools(), 'texlive')
export const pythonDir = () => path.join(tools(), 'python')
/** The name TeX Live gives this kind of computer, which is also the folder its programs are in. */
export const TEX_ARCH = win ? 'windows' : 'universal-darwin'
/** Where a Python environment keeps its interpreter. */
export const venvPython = (dir: string, platform: string = process.platform) => (platform === 'win32' ? path.win32.join(dir, 'Scripts', 'python.exe') : path.posix.join(dir, 'bin/python'))

/** Where LaTeX, Git, Python and Perl put themselves on Windows, best first. Only folders that are really there. `list` gives the names in a folder, or nothing. */
export function windowsPlaces(env: NodeJS.ProcessEnv, list: (dir: string) => string[]): string[] {
  const w = path.win32, get = (k: string) => env[Object.keys(env).find((x) => x.toUpperCase() === k.toUpperCase()) ?? k] ?? ''
  const drive = get('SystemDrive') || 'C:', local = get('LOCALAPPDATA'), roam = get('APPDATA'), home = get('USERPROFILE'), root = get('SystemRoot') || w.join(drive + '\\', 'Windows')
  const programs = [...new Set([get('ProgramW6432'), get('ProgramFiles') || w.join(drive + '\\', 'Program Files')].filter(Boolean))], own = local ? w.join(local, 'Programs') : ''
  const newest = (dir: string, re: RegExp) => list(dir).filter((n) => re.test(n)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((n) => w.join(dir, n))
  const out: string[] = []
  // TeX Live keeps each year in a folder of its own. Before 2023 its programs were 32-bit, in bin\win32.
  for (const t of [w.join(drive + '\\', 'texlive'), ...(home ? [w.join(home, 'texlive')] : [])]) for (const y of newest(t, /^20\d\d$/)) out.push(w.join(y, 'bin', 'windows'), w.join(y, 'bin', 'win32'))
  for (const p of [own, ...programs]) if (p) out.push(w.join(p, 'MiKTeX', 'miktex', 'bin', 'x64'), w.join(p, 'MiKTeX', 'miktex', 'bin'))
  if (roam) out.push(w.join(roam, 'TinyTeX', 'bin', 'windows'), w.join(roam, 'TinyTeX', 'bin', 'win32'))
  for (const p of [...programs, own]) if (p) out.push(w.join(p, 'Git', 'cmd'))
  for (const p of [own && w.join(own, 'Python'), ...programs]) if (p) out.push(...newest(p, /^Python3\d+(-arm64)?$/i))
  if (local) out.push(w.join(local, 'Python', 'bin'), w.join(own, 'Python', 'Launcher'))
  out.push(w.join(drive + '\\', 'Strawberry', 'perl', 'bin'), w.join(root, 'System32'), root)
  return out.filter((d) => list(d).length)
}
/**
 * Finds a program on Windows, where its file has an ending, and Python is called python.exe rather than python3.
 * Windows also comes with a python.exe that only opens the Microsoft Store. It sits in WindowsApps, and a real Python from the Store puts a folder of its own next to it.
 */
export function windowsTool(name: string, dirs: string[], list: (dir: string) => string[]): string | undefined {
  const py = /^python3?$/.test(name)
  for (const names of py ? [['python.exe', 'python3.exe'], ['py.exe']] : [[`${name}.exe`, `${name}.bat`, `${name}.cmd`]]) for (const dir of dirs) {
    const have = list(dir)
    if (py && /[\\/]Microsoft[\\/]WindowsApps[\\/]?$/i.test(dir) && !have.some((n) => /^PythonSoftwareFoundation\./i.test(n))) continue
    for (const n of names) { const f = have.find((x) => x.toLowerCase() === n); if (f) return path.win32.join(dir, f) }
  }
}
// Reading a folder rather than asking about one file: Windows won't say whether the Store's programs exist.
// Kept for a few seconds, because every build asks several times, and System32 alone holds thousands of files.
const read = new Map<string, { at: number; names: string[] }>()
const names = (dir: string) => {
  const had = read.get(dir); if (had && Date.now() - had.at < 3000) return had.names
  let names: string[] = []; try { names = fs.readdirSync(dir) } catch { /* not there */ }
  read.set(dir, { at: Date.now(), names })
  return names
}
/** Windows calls it Path, and doesn't mind about capitals. Two of them in one environment would hide each other. */
export function withPath(env: NodeJS.ProcessEnv, dirs: string[], separator: string): NodeJS.ProcessEnv & { PATH: string } {
  const out = { ...env }
  for (const k of Object.keys(out)) if (k.toUpperCase() === 'PATH') delete out[k]
  return { ...out, PATH: dirs.join(separator) }
}

/** Apps opened from the Dock don't inherit the Terminal's PATH, so add the places TeX and Python live. */
export function toolEnv(): NodeJS.ProcessEnv {
  const width = { max_print_line: '10000', error_line: '254', half_error_line: '238' }
  if (win) {
    const own = fs.existsSync(path.join(texDir(), 'photon.json')) ? [path.join(texDir(), 'bin', TEX_ARCH)] : []
    const have = (process.env.PATH ?? '').split(';').map((d) => d.trim().replace(/^"|"$/g, '')).filter(Boolean), all = new Map<string, string>()
    for (const d of [...have, ...windowsPlaces(process.env, names), ...own]) { const k = d.toLowerCase().replace(/[\\/]+$/, ''); if (!all.has(k)) all.set(k, d) }
    const dirs = [...all.values()].filter((d) => !process.env.PHOTON_OWN_TEX || d.startsWith(texDir()) || !/[\\/](texlive|miktex|tinytex)[\\/]/i.test(d))
    // Windows looks for programs in the folder it's working in before anywhere else, and that's a document's folder, where a friend could have put a biber.exe.
    return { ...withPath(process.env, dirs, ';'), ...width, NoDefaultCurrentDirectoryInExePath: '1' }
  }
  const extra = ['/Library/TeX/texbin', '/usr/local/bin', '/opt/homebrew/bin',
    '/Library/Frameworks/Python.framework/Versions/Current/bin',
    // photon.json is written last, so a half-finished install is never used.
    ...(fs.existsSync(path.join(texDir(), 'photon.json')) ? [path.join(texDir(), 'bin', TEX_ARCH)] : []), '/usr/bin', '/bin', '/usr/sbin', '/sbin']
  const have = (process.env.PATH ?? '').split(':').filter(Boolean)
  // PHOTON_OWN_TEX=1 uses only the LaTeX Photon installed, even when MacTeX is there too. The tests need it.
  const all = [...new Set([...have, ...extra])].filter((d) => !process.env.PHOTON_OWN_TEX || d.startsWith(texDir()) || !/\/texbin$|\/texlive\//.test(d))
  return { ...process.env, PATH: all.join(':'), ...width }
}

export function defaultDirs(mode: Config['mode']) {
  const env = process.env
  if (mode === 'desktop' && process.platform === 'darwin') return {
    dataDir: env.PHOTON_DATA ?? path.join(os.homedir(), 'Library/Application Support/Photon/data'),
    cacheDir: env.PHOTON_CACHE ?? path.join(os.homedir(), 'Library/Caches/Photon'),
  }
  if (mode === 'desktop' && win) return { dataDir: env.PHOTON_DATA ?? path.join(roaming(), 'Photon', 'data'), cacheDir: env.PHOTON_CACHE ?? path.join(nearby(), 'Photon', 'cache') }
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
  if (win) return windowsTool(name, toolEnv().PATH!.split(';'), names)
  for (const dir of toolEnv().PATH!.split(':')) {
    const p = path.join(dir, name)
    if (fs.existsSync(p) && !(dir === '/usr/bin' && placeholder(name))) return p
  }
}
