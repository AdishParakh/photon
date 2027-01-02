import path from 'node:path'
import { applyDiff } from '../shared/merge.ts'
import { follow, moved } from '../shared/typed.ts'
import { findRoot } from './intel.ts'
import type { Project } from './project.ts'

const GRAPHICS = /\\graphicspath\s*\{((?:\s*\{[^{}]*\})+)\s*\}/
/** Look at how a project names its files, before one is renamed. What comes back does the rewriting, once it has been. */
export async function refsTo(p: Project, from: string, to: string): Promise<() => Promise<string[]>> {
  const jobs: { path: string; dirs: string[]; now: string[] }[] = [], flat = (d: string) => (d === '.' ? '' : d.replace(/\/$/, ''))
  const names = new Set(p.tree.flatMap((f) => [f.path, f.path.replace(/\.\w{2,4}$/, '')]))
  for (const f of p.tree) {
    if (!/\.(tex|ltx|sty|cls)$/i.test(f.path) || !(await p.isText(f))) continue
    const src = await p.read(f.path)
    if (!src || !/\\(input|include|sub|biblio|addbib|graphics|lst|verbatim|csv|pgfplotstable)/.test(src)) continue
    const root = (await findRoot(p, f.path)) ?? f.path, dir = path.posix.dirname(root), main = root === f.path ? src : (await p.read(root)) ?? ''
    const more = [...(GRAPHICS.exec(main)?.[1] ?? '').matchAll(/\{([^{}]*)\}/g)].map((x) => path.posix.join(dir, x[1]))
    jobs.push({ path: f.path, dirs: [dir, ...more].map(flat), now: [path.posix.dirname(moved(root, from, to)), ...more.map((d) => moved(flat(d), from, to))].map(flat) })
  }
  return async () => {
    const changed: string[] = []
    for (const j of jobs) {
      const at = moved(j.path, from, to)
      const d = await p.openPath(at).catch(() => undefined)
      if (!d || d.waiting) continue
      const was = d.text.toString(), now = follow(was, j.dirs, from, to, j.now, (n) => names.has(n))
      if (was === now) continue
      d.y.transact(() => applyDiff(d.text, was, now), 'rename'); await d.flush(); changed.push(at)
    }
    return changed
  }
}
