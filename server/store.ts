import crypto from 'node:crypto'
import path from 'node:path'
import { HttpError, newId, readJson, sha, writeJson } from './util.ts'

export type Role = 'owner' | 'edit' | 'view'
export interface User { id: string; name: string; salt: string; hash: string; admin: boolean }
export interface Session { userId?: string; guest?: { id: string; name: string; projectId: string; role: Role; inviteId: string }; local?: boolean; at: number }
export interface Invite { id: string; token: string; projectId: string; role: 'edit' | 'view'; at: number }
/** `account` means it belongs to the person signed in here, so their sign-in is used rather than a token of its own. */
export interface Remote { url: string; projectId: string; token: string; account?: boolean }
/** The Photon server this Mac is signed in to. `auto` puts new documents on it too. */
export interface Account { url: string; token: string; name: string; id: string; auto: boolean }
export interface ProjectMeta {
  id: string; name: string; dir: string; ownerId?: string; members: Record<string, Role>; openedAt: number
  remote?: Remote; overleaf?: { url: string; auto: boolean; lastSync?: number }; python?: string; root?: string; dictionary?: string[]
  /** The person at this computer has agreed to build what others write where LaTeX can't be locked in, which is the case on Windows. */
  trusted?: boolean
  /** A copy of something others could write in. What they put there is still in it, so it's handled with the same care. */
  foreign?: boolean
}
interface Data {
  users: User[]; sessions: Record<string, Session>; projects: Record<string, ProjectMeta>
  invites: Invite[]; codes: string[]; settings: Record<string, unknown>; account?: Account
}

export interface Principal { id: string; name: string; kind: 'local' | 'user' | 'guest'; admin?: boolean; session: Session }

const SESSION_DAYS = 90

export class Store {
  data: Data
  private file: string
  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'photon.json')
    this.data = { users: [], sessions: {}, projects: {}, invites: [], codes: [], settings: {}, ...readJson<Partial<Data>>(this.file, {}) }
    const cutoff = Date.now() - SESSION_DAYS * 864e5
    for (const [k, s] of Object.entries(this.data.sessions)) if (s.at < cutoff) delete this.data.sessions[k]
  }
  save() { writeJson(this.file, this.data, true) }

  // Sessions are stored hashed, so a leaked data file doesn't hand out logins.
  createSession(s: Omit<Session, 'at'>): string {
    const token = newId(32)
    this.data.sessions[sha(token)] = { ...s, at: Date.now() }
    this.save()
    return token
  }
  endSession(token: string) { delete this.data.sessions[sha(token)]; this.save() }
  principal(token: string | undefined): Principal | undefined {
    if (!token) return
    const session = this.data.sessions[sha(token)]
    if (!session) return
    if (session.local) return { id: 'local', name: String(this.data.settings.displayName || this.data.account?.name || 'Me'), kind: 'local', admin: true, session }
    if (session.guest) return { id: session.guest.id, name: session.guest.name, kind: 'guest', session }
    const u = this.data.users.find((x) => x.id === session.userId)
    if (u) return { id: u.id, name: u.name, kind: 'user', admin: u.admin, session }
  }

  private hash(password: string, salt: string) { return crypto.scryptSync(password, salt, 32).toString('hex') }
  signup(name: string, password: string, code: string): User {
    name = String(name ?? '').trim()
    if (!/^[\p{L}\p{N} ._-]{2,40}$/u.test(name)) throw new HttpError(400, 'Use a name of 2 to 40 letters, numbers or spaces.')
    if (String(password ?? '').length < 10) throw new HttpError(400, 'Use a password of at least 10 characters.')
    const i = this.data.codes.indexOf(sha(String(code ?? '').trim()))
    if (i < 0) throw new HttpError(403, 'That sign-up code is not valid. Ask the server owner for a new one.')
    if (this.data.users.some((u) => u.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, 'That name is taken.')
    this.data.codes.splice(i, 1)
    const salt = newId(16)
    const user: User = { id: newId(), name, salt, hash: this.hash(password, salt), admin: this.data.users.length === 0 }
    this.data.users.push(user)
    this.save()
    return user
  }
  login(name: string, password: string): User {
    const u = this.data.users.find((x) => x.name.toLowerCase() === String(name ?? '').trim().toLowerCase())
    // Do the same work for unknown names, so timing doesn't reveal which accounts exist.
    const hash = this.hash(String(password ?? ''), u?.salt ?? 'none')
    if (!u || !crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(u.hash))) throw new HttpError(403, 'Wrong name or password.')
    return u
  }
  newCode(): string {
    const code = newId(9)
    this.data.codes.push(sha(code))
    this.save()
    return code
  }

  role(p: Principal, project: ProjectMeta): Role | undefined {
    if (p.kind === 'local') return project.remote ? this.remoteRole(project) : 'owner'
    if (p.kind === 'guest') return p.session.guest!.projectId === project.id ? p.session.guest!.role : undefined
    return project.ownerId === p.id ? 'owner' : project.members[p.id]
  }
  private remoteRole(project: ProjectMeta): Role { return project.members.local ?? 'edit' }

  invite(projectId: string, role: 'edit' | 'view'): Invite {
    let inv = this.data.invites.find((i) => i.projectId === projectId && i.role === role)
    if (!inv) {
      inv = { id: newId(), token: newId(18), projectId, role, at: Date.now() }
      this.data.invites.push(inv)
      this.save()
    }
    return inv
  }
  /** Switching a link off also signs out every guest who came in through it. */
  revoke(projectId: string) {
    this.data.invites = this.data.invites.filter((i) => i.projectId !== projectId)
    for (const [k, s] of Object.entries(this.data.sessions)) if (s.guest?.projectId === projectId) delete this.data.sessions[k]
    this.save()
  }
  findInvite(token: string) { return this.data.invites.find((i) => i.token === token) }
}
