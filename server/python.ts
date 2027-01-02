import fs from 'node:fs'
import path from 'node:path'
import { findTool, pythonDir, toolEnv, venvPython } from './config.ts'
import { MODULES } from './setup.ts'
import type { Project } from './project.ts'
import { HttpError, run, type Running } from './util.ts'

/** Interpreters worth offering, best first: the project's own environment, then whatever the computer has. */
export function interpreters(p: Project): string[] {
  const out = new Set<string>()
  if (p.meta.python && fs.existsSync(p.meta.python)) out.add(p.meta.python) // the folder it was in may have gone
  for (const d of ['.venv', 'venv', 'env']) {
    const f = venvPython(path.join(p.dir, d))
    if (fs.existsSync(f)) out.add(f)
  }
  const mine = venvPython(pythonDir()); if (fs.existsSync(mine)) out.add(mine)
  const sys = findTool('python3')
  if (sys) out.add(sys)
  return [...out]
}

export class PythonRunner {
  private job?: Running
  constructor(private p: Project, private emit: (e: Record<string, unknown>) => void) {}
  get running() { return !!this.job }
  async start(rel: string) {
    if (this.job) throw new HttpError(409, 'A script is already running. Stop it first.')
    const abs = this.p.abs(rel)
    if (!rel.endsWith('.py') || !fs.existsSync(abs)) throw new HttpError(404, 'That isn’t a Python file in this project.')
    await this.p.flush()
    const py = interpreters(this.p)[0]
    if (!py) throw new HttpError(500, 'Python isn’t installed on this computer.', { need: 'python' })
    this.emit({ type: 'py', event: 'start', path: rel, python: py })
    const t0 = Date.now()
    this.job = run(py, ['-u', abs], { cwd: path.dirname(abs), env: { ...toolEnv(), PYTHONUNBUFFERED: '1', ...(process.platform === 'win32' ? { PYTHONIOENCODING: 'utf-8' } : {}) }, onData: (s) => this.emit({ type: 'py', event: 'out', text: s }) })
    void this.job.done.then((r) => {
      this.job = undefined
      const shared = py === findTool('python3') || py.startsWith(pythonDir()) // not an environment they set up themselves
      const lack = r.code && shared ? /ModuleNotFoundError: No module named '(\w+)/.exec(r.out)?.[1] : undefined
      if (r.code && /^EOFError: EOF when reading a line/m.test(r.out)) this.emit({ type: 'py', event: 'out', text: '\nThis script waits for you to type something with input(), which doesn’t work here. Put the value in the script instead.\n' })
      this.emit({ type: 'py', event: 'end', path: rel, code: r.code, killed: r.killed, ms: Date.now() - t0, lack: lack && Object.hasOwn(MODULES, lack) ? lack : undefined, error: r.code === -1 ? r.out.trim() : undefined })
    })
  }
  stop() { this.job?.kill() }
}
