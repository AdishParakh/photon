import fsp from 'node:fs/promises'
import path from 'node:path'
import { findTool, toolEnv } from './config.ts'
import type { Project } from './project.ts'
import { exists, HttpError, queue, run } from './util.ts'

export interface SyncResult { status: 'synced' | 'conflict'; pulled: number; pushed: number; conflicts: string[] }

/**
 * Two-way sync with an Overleaf project over its Git address. A private clone in Photon's data
 * folder does the merging, so the project folder never gains a .git or conflict markers.
 */
export class Overleaf {
  private repo: string
  private q = queue()
  constructor(private p: Project) { this.repo = path.join(p.store, 'overleaf') }

  static checkUrl(raw: string): string {
    const url = String(raw ?? '').trim().replace(/^git clone\s+/, '')
    if (process.env.PHOTON_TEST_GIT && url.startsWith('file://')) return url
    let u: URL
    try { u = new URL(url) } catch { throw new HttpError(400, 'Paste the Git address from Overleaf (Menu, then Git). It starts with https://git.overleaf.com/.') }
    const web = /^\/project\/([0-9a-f]{24})/.exec(u.pathname)
    if (web && /(^|\.)overleaf\.com$/.test(u.hostname)) return `https://git.overleaf.com/${web[1]}`
    if (u.protocol !== 'https:') throw new HttpError(400, 'The address must start with https://.')
    if (u.password) throw new HttpError(400, 'Leave the token out of the address. Enter it in its own box.')
    u.username = ''
    return u.toString()
  }
  private async git(args: string[], input?: string) {
    const git = findTool('git')
    if (!git) throw new HttpError(500, 'Git isn’t installed on this computer.', { need: 'git' })
    return run(git, ['-c', 'core.quotepath=off', '-c', 'user.name=Photon', '-c', 'user.email=photon@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: this.repo, input, timeout: 90_000, env: { ...toolEnv(), GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', LC_ALL: 'C' },
    }).done
  }
  private async must(args: string[]) {
    const r = await this.git(args)
    if (r.code === 0) return r.out
    if (/Authentication failed|could not read Username|terminal prompts disabled|403|401/.test(r.out)) throw new HttpError(401, 'Overleaf didn’t accept the sign-in. Create a Git token in your Overleaf account settings and enter it here.', { needToken: true })
    if (/Could not resolve host|timed out|unable to access/.test(r.out) || r.timedOut) throw new HttpError(502, 'Couldn’t reach Overleaf. Check your connection and try again.')
    throw new HttpError(502, `Git reported a problem: ${r.out.trim().split('\n').slice(-3).join(' ')}`)
  }
  /** Hand the token to the system's own password store. Photon never writes it to disk itself. */
  async saveToken(url: string, token: string) {
    const u = new URL(url)
    await fsp.mkdir(this.repo, { recursive: true })
    if (/[\r\n]/.test(token)) throw new HttpError(400, 'That token is not valid.')
    const helper = process.platform === 'darwin' ? ['-c', 'credential.helper=osxkeychain'] : []
    const r = await this.git([...helper, 'credential', 'approve'], `protocol=https\nhost=${u.host}\nusername=git\npassword=${token}\n\n`)
    if (r.code !== 0) throw new HttpError(500, 'The token couldn’t be saved to the keychain.')
  }
  private shared(rel: string) { return !this.p.hidden(rel) && !rel.split('/').some((s) => s.startsWith('.')) }

  sync(prefer?: 'mine' | 'theirs'): Promise<SyncResult> {
    return this.q(async () => {
      const url = this.p.meta.overleaf?.url
      if (!url) throw new HttpError(400, 'This project isn’t linked to Overleaf yet.')
      await this.p.flush()
      await fsp.mkdir(this.repo, { recursive: true })
      const fresh = !(await exists(path.join(this.repo, '.git')))
      if (fresh) {
        await this.must(['init', '-q', '-b', 'photon'])
        if (process.platform === 'darwin') await this.must(['config', 'credential.helper', 'osxkeychain'])
        await this.must(['config', 'core.autocrlf', 'false'])
      }
      await this.git(['remote', 'remove', 'origin'])
      await this.must(['remote', 'add', 'origin', url.replace('https://', 'https://git@')])
      await this.must(['fetch', '-q', 'origin'])
      const branch = (await this.git(['ls-remote', '--symref', 'origin', 'HEAD'])).out.match(/refs\/heads\/(\S+)/)?.[1] ?? 'master'
      const remote = `refs/remotes/origin/${branch}`
      const hasRemote = (await this.git(['rev-parse', '-q', '--verify', remote])).code === 0

      // Record the project as it is now, on top of the last state both sides agreed on.
      await this.git(['merge', '--abort'])
      const listed = (await this.git(['ls-files', '-z'])).out.split('\0').filter(Boolean)
      const mine = this.p.tree.filter((f) => this.shared(f.path) && f.size < 50e6)
      const names = new Set(mine.map((f) => f.path))
      for (const f of listed) if (!names.has(f) && this.shared(f)) await fsp.rm(path.join(this.repo, f), { force: true })
      for (const f of mine) {
        await fsp.mkdir(path.dirname(path.join(this.repo, f.path)), { recursive: true })
        await fsp.copyFile(path.join(this.p.dir, f.path), path.join(this.repo, f.path))
      }
      await this.must(['add', '-A', '-f'])
      const dirty = (await this.git(['diff', '--cached', '--quiet'])).code !== 0
      if (dirty || (await this.git(['rev-parse', '-q', '--verify', 'HEAD'])).code !== 0) await this.must(['commit', '-q', '--allow-empty', '-m', 'Edits from Photon'])
      const local = (await this.must(['rev-parse', 'HEAD'])).trim()

      let pulled = 0
      if (hasRemote) {
        const m = await this.git(['merge', '-q', '--no-edit', '--allow-unrelated-histories', ...(prefer ? ['-X', prefer === 'mine' ? 'ours' : 'theirs'] : []), remote])
        if (m.code !== 0) {
          const conflicts = (await this.git(['diff', '--name-only', '--diff-filter=U', '-z'])).out.split('\0').filter(Boolean)
          if (!conflicts.length) throw new HttpError(502, `The merge failed: ${m.out.trim().slice(-300)}`)
          if (!prefer) { await this.must(['merge', '--abort']); return { status: 'conflict', pulled: 0, pushed: 0, conflicts } }
          // Whole-file clashes, such as an image changed on both sides or a file deleted on one.
          for (const f of conflicts) {
            const side = prefer === 'mine' ? '--ours' : '--theirs'
            if ((await this.git(['checkout', side, '--', f])).code !== 0) await this.git(['rm', '-q', '-f', '--', f])
            else await this.must(['add', '-f', '--', f])
          }
          await this.must(['commit', '-q', '--no-edit'])
        }
        const changes = (await this.must(['diff', '--name-status', '--no-renames', '-z', local, 'HEAD'])).split('\0').filter(Boolean)
        for (let i = 0; i + 1 < changes.length; i += 2) {
          const [st, f] = [changes[i], changes[i + 1]]
          if (!this.shared(f)) continue
          if (st === 'D') { if (names.has(f)) await this.p.remove(f) }
          else {
            const from = path.join(this.repo, f)
            if (!(await fsp.lstat(from)).isFile()) continue
            const to = this.p.abs(f)
            if (names.has(f)) await this.p.snapshot(f, 0) // keep the version being replaced in History
            await fsp.mkdir(path.dirname(to), { recursive: true })
            await fsp.copyFile(from, to)
            await this.p.docs.get(this.p.docId(f))?.checkDisk()
          }
          pulled++
        }
        await this.p.scan()
        if (pulled) this.p.emit('external', changes.filter((_, i) => i % 2))
      }
      const ahead = hasRemote ? (await this.must(['diff', '--name-only', '-z', remote, 'HEAD'])).split('\0').filter(Boolean).length : names.size
      if (ahead) await this.must(['push', '-q', 'origin', `HEAD:refs/heads/${branch}`])
      this.p.meta.overleaf!.lastSync = Date.now()
      return { status: 'synced', pulled, pushed: ahead, conflicts: [] }
    })
  }
}
