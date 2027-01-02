import fsp from 'node:fs/promises'
import path from 'node:path'
import { findTool, toolEnv } from './config.ts'
import { ownPdfs } from './mirror.ts'
import type { Doc, Project } from './project.ts'
import { exists, HttpError, patiently, queue, run } from './util.ts'

export interface SyncResult { status: 'synced' | 'conflict'; pulled: number; pushed: number; conflicts: string[] }

/** Git's own helper for the system's password store: the keychain on a Mac, and Credential Manager on Windows, where Git for Windows brings it along. */
export const helper = (platform: string = process.platform) => (platform === 'darwin' ? 'osxkeychain' : platform === 'win32' ? 'manager' : undefined)
const WIN = process.platform === 'win32'
/** Something changed in the folder after it was compared with Overleaf, so that has to be done again. */
const MOVED = new Error('moved on')
/** The last state in the private clone that the folder has too. */
const DONE = 'refs/photon/done'
type Sent = Awaited<ReturnType<Doc['take']>> | { at: string }
/** What Git says when somebody's file has a name Windows can't keep. */
const badName = (said: string) => { const n = /invalid path '([^']+)'/.exec(said)?.[1]; return n ? new HttpError(409, `Windows can’t keep a file called “${n}”. Rename it on Overleaf, then sync again.`) : undefined }

/**
 * Two-way sync with an Overleaf project over its Git address. A private clone in Photon's data
 * folder does the merging, so the project folder never gains a .git or conflict markers.
 */
export class Overleaf {
  private repo: string
  private q = queue()
  constructor(private p: Project) { this.repo = path.join(p.store, 'overleaf') }

  static checkUrl(raw: string): string {
    const url = String(raw ?? '').trim().replace(/^git clone\s+/, '').replace(/^(?=(?:[\w-]+\.)*overleaf\.com\/)/i, 'https://')
    if (process.env.PHOTON_TEST_GIT && url.startsWith('file://')) return url
    let u: URL
    try { u = new URL(url) } catch { throw new HttpError(400, 'Paste the Git address from Overleaf (Menu, then Git). It starts with https://git.overleaf.com/.') }
    const web = /^\/project\/([0-9a-f]{24})/.exec(u.pathname)
    if (web && /(^|\.)overleaf\.com$/.test(u.hostname)) return `https://git.overleaf.com/${web[1]}`
    if (/^(www\.)?overleaf\.com$/.test(u.hostname)) throw new HttpError(400, 'That’s a link for sharing, which Photon can’t sync with. Open the project in Overleaf and copy the address from Menu, then Git.')
    if (u.protocol !== 'https:') throw new HttpError(400, 'The address must start with https://.')
    if (u.password) throw new HttpError(400, 'Leave the token out of the address. Enter it in its own box.')
    u.username = ''
    return u.toString()
  }
  private async git(args: string[], input?: string) {
    const git = findTool('git')
    if (!git) throw new HttpError(500, 'Git isn’t installed on this computer.', { need: 'git' })
    return run(git, ['-c', 'core.quotepath=off', '-c', 'user.name=Photon', '-c', 'user.email=photon@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...(WIN ? ['-c', 'core.longpaths=true'] : []), ...args], {
      cwd: this.repo, input, timeout: 90_000, env: { ...toolEnv(), GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', LC_ALL: 'C', ...(WIN ? { GCM_INTERACTIVE: 'false' } : {}) },
    }).done
  }
  private async text(file: string) { const b = await fsp.readFile(file).catch(() => undefined); return b && b.length < 4e6 && !b.includes(0) ? b.toString('utf8') : undefined }
  private async must(args: string[]) {
    const r = await this.git(args)
    if (r.code === 0) return r.out
    if (/Authentication failed|could not read Username|terminal prompts disabled|403|401/.test(r.out)) throw new HttpError(401, 'Overleaf didn’t accept the sign-in. Create a Git token in your Overleaf account settings and enter it here.', { needToken: true })
    if (/Could not resolve host|timed out|unable to access/.test(r.out) || r.timedOut) throw new HttpError(502, 'Couldn’t reach Overleaf. Check your connection and try again.')
    throw badName(r.out) ?? new HttpError(502, `Git reported a problem: ${r.out.trim().split('\n').slice(-3).join(' ')}`)
  }
  /** Hand the token to the system's own password store. Photon never writes it to disk itself. */
  async saveToken(url: string, token: string) {
    const u = new URL(url)
    await fsp.mkdir(this.repo, { recursive: true })
    if (/[\r\n]/.test(token)) throw new HttpError(400, 'That token is not valid.')
    const h = helper(), r = await this.git([...(h ? ['-c', `credential.helper=${h}`] : []), 'credential', 'approve'], `protocol=https\nhost=${u.host}\nusername=git\npassword=${token}\n\n`)
    if (r.code !== 0) throw new HttpError(500, WIN ? 'The token couldn’t be saved in Windows’ Credential Manager.' : 'The token couldn’t be saved to the keychain.')
  }
  private shared(rel: string) { return !this.p.hidden(rel) && !rel.split('/').some((s) => s.startsWith('.')) }

  private async stamp(rel: string) { const st = await fsp.stat(path.join(this.p.dir, rel)).catch(() => undefined); return st ? `${st.size}:${st.mtimeMs}` : '' }
  private doc(rel: string) { return this.p.docs.get(this.p.idOf(rel) ?? '') }
  /** Is this file still as it was sent? What was typed in an open one since is no trouble, because a change can be put in around it. */
  private async still(rel: string, sent: Sent | undefined, whole: boolean) {
    const d = this.doc(rel)
    if (sent && 'base' in sent) return !!d && !d.closed && d.path === rel && (!whole || d.text.toString() === sent.text)
    await d?.flush()
    return (await this.stamp(rel)) === (sent?.at ?? '')
  }

  sync(prefer?: 'mine' | 'theirs'): Promise<SyncResult> {
    return this.q(async () => {
      const pulled = new Set<string>()
      for (let n = 0; n < 6; n++) try { return await this.once(pulled, prefer) } catch (e) { if (e !== MOVED) throw e }
      throw new HttpError(409, 'Another program keeps changing the files in this folder, so they couldn’t be brought in step. Try again in a moment.')
    })
  }
  private async once(pulled: Set<string>, prefer?: 'mine' | 'theirs'): Promise<SyncResult> {
    const url = this.p.meta.overleaf?.url
    if (!url) throw new HttpError(400, 'This project isn’t linked to Overleaf yet.')
    await this.p.flush(); await this.p.scan()
    await fsp.mkdir(this.repo, { recursive: true })
    const fresh = !(await exists(path.join(this.repo, '.git')))
    if (fresh) {
      await this.must(['init', '-q', '-b', 'photon'])
      const h = helper(); if (h) await this.must(['config', 'credential.helper', h])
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
    // A merge that never fully reached the folder is forgotten. Otherwise the folder, which lacks it, would look like somebody undoing it.
    if ((await this.git(['rev-parse', '-q', '--verify', DONE])).code === 0) await this.must(['reset', '-q', '--hard', DONE])
    const listed = (await this.git(['ls-files', '-z'])).out.split('\0').filter(Boolean)
    const here = new Set(this.p.tree.map((f) => f.path)), own = await ownPdfs([...here, ...listed], (f) => this.p.read(f))
    const mine = this.p.tree.filter((f) => this.shared(f.path) && f.size < 50e6 && !own.has(f.path)), sent = new Map<string, Sent>()
    const names = new Set(mine.map((f) => f.path))
    for (const f of listed) if (!here.has(f) && this.shared(f) && !own.has(f)) await fsp.rm(path.join(this.repo, f), { force: true })
    for (const f of mine) {
      await fsp.mkdir(path.dirname(path.join(this.repo, f.path)), { recursive: true })
      const open = await this.doc(f.path)?.take(), at = { at: await this.stamp(f.path) }
      sent.set(f.path, open ?? at)
      if (open) await fsp.writeFile(path.join(this.repo, f.path), open.body)
      else await fsp.copyFile(path.join(this.p.dir, f.path), path.join(this.repo, f.path))
    }
    await this.must(['add', '-A', '-f'])
    const dirty = (await this.git(['diff', '--cached', '--quiet'])).code !== 0
    if (dirty || (await this.git(['rev-parse', '-q', '--verify', 'HEAD'])).code !== 0) await this.must(['commit', '-q', '--allow-empty', '-m', 'Edits from Photon'])
    const local = (await this.must(['rev-parse', 'HEAD'])).trim(), done = (at: string) => this.must(['update-ref', DONE, at])
    await done(local)

    if (hasRemote) {
      const m = await this.git(['merge', '-q', '--no-edit', '--allow-unrelated-histories', ...(prefer ? ['-X', prefer === 'mine' ? 'ours' : 'theirs'] : []), remote])
      if (m.code !== 0) {
        const conflicts = (await this.git(['diff', '--name-only', '--diff-filter=U', '-z'])).out.split('\0').filter(Boolean)
        if (!conflicts.length) throw badName(m.out) ?? new HttpError(502, `The merge failed: ${m.out.trim().slice(-300)}`)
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
        if (!this.shared(f) || own.has(f) || (here.has(f) && !names.has(f))) continue
        const was = sent.get(f), from = path.join(this.repo, f), now = st === 'D' ? undefined : await this.text(from), woven = was && 'base' in was && now !== undefined
        // What's here now would be lost under the merged version, which was made without it. Forget that one and merge again.
        if (!(await this.still(f, was, !woven))) throw MOVED
        if (st === 'D') { if (names.has(f)) { await this.p.remove(f); await this.p.tidy(f) } }
        else {
          if (!(await fsp.lstat(from)).isFile()) continue
          const to = this.p.abs(f)
          if (names.has(f)) await this.p.snapshot(f, 0) // keep the version being replaced in History
          if (woven) await this.doc(f)!.bring(was.base, now)
          else {
            await fsp.mkdir(path.dirname(to), { recursive: true })
            await patiently(() => fsp.copyFile(from, to))
            await this.doc(f)?.checkDisk()
          }
        }
        pulled.add(f)
      }
      await this.p.scan()
      await done('HEAD')
      if (pulled.size) this.p.emit('external', [...pulled])
    }
    const ahead = hasRemote ? (await this.must(['diff', '--name-only', '-z', remote, 'HEAD'])).split('\0').filter(Boolean).length : names.size
    if (ahead) await this.must(['push', '-q', 'origin', `HEAD:refs/heads/${branch}`])
    this.p.meta.overleaf!.lastSync = Date.now()
    return { status: 'synced', pulled: pulled.size, pushed: ahead, conflicts: [] }
  }
}
