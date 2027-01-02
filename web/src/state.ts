import { computed, signal } from '@preact/signals'
import { api } from './api'
import type { BuildInfo } from '../../server/compile'
import type { DocIndex } from '../../server/intel'
import type { TreeFile } from '../../server/project'
import type { Update } from '../../server/update'

export type { BuildInfo, DocIndex, TreeFile }
export interface Me { mode: 'desktop' | 'hosted'; who?: { id: string; name: string; kind: 'local' | 'user' | 'guest'; admin?: boolean }; firstRun: boolean; /** This copy can read maths from photos. */ reader?: boolean; canInstall?: boolean; ownTex?: boolean; settings?: Partial<Settings>; home?: string; os?: string; tex: boolean; version?: string; update?: Update; news?: { ok: boolean; version: string }; canDelete?: boolean; account?: { url: string; name: string; auto: boolean }; phone?: string }
export interface ProjectInfo {
  id: string; name: string; role: 'owner' | 'edit' | 'view'; tree: TreeFile[]; dirs?: string[]; truncated: boolean; dictionary: string[]; dir?: string; python?: string[]
  people: { id: string; name: string; role: string }[]; remote?: { url: string; account?: boolean; state?: string; note?: string }
  overleaf?: { url: string; auto: boolean; lastSync?: number; busy?: boolean; error?: string; conflicts?: string[] }
}
export interface Settings { theme: string; fontSize: number; live: boolean; spell: string; ribbon: boolean; savePdf: boolean; displayName: string; follow: boolean; split: number; side: number; latexindent: string; coached: boolean; updates: boolean; skip: string }
export const defaults: Settings = { theme: 'photon-light', fontSize: 13, live: true, spell: /^en-(GB|AU|NZ|IE|IN|ZA)\b/i.test(globalThis.navigator?.language ?? '') ? 'en-gb' : 'en', ribbon: true, savePdf: true, displayName: '', follow: true, split: 50, side: 230, latexindent: '', coached: false, updates: true, skip: '' }

export const me = signal<Me | undefined>()
export const settings = signal<Settings>({ ...defaults, ...JSON.parse(localStorage.getItem('photon') ?? '{}') })
export function setSettings(p: Partial<Settings>) {
  settings.value = { ...settings.value, ...p }
  localStorage.setItem('photon', JSON.stringify(settings.value))
  if (me.value?.who?.kind === 'local') void api('PUT', '/api/settings', p).catch(() => {})
}

export const project = signal<ProjectInfo | undefined>()
export const tabs = signal<string[]>([])
export const active = signal<string | undefined>()
export const root = signal<string | undefined>()
export const index = signal<DocIndex | undefined>()
export const build = signal<BuildInfo | undefined>()
export const pub = signal(0)
export const building = signal(false)
export const online = signal(true)
export const side = signal<'files' | 'outline' | 'search' | 'learn' | ''>('files')
export const panel = signal<'problems' | 'python' | ''>('')
export const dialog = signal<{ name: string; [k: string]: any } | undefined>()
export const cursor = signal({ line: 1, col: 1, selected: 0 })
export const context = signal<{ kind: 'table' | 'figure' | 'equation' | 'data'; from: number; to: number; file?: string } | undefined>()
export const pyOut = signal<{ running: boolean; path?: string; lines: string; status?: string; lack?: string }>({ running: false, lines: '' })
export const spellCount = signal(0)
export const canEdit = computed(() => project.value?.role !== 'view')
export const isLocal = computed(() => me.value?.who?.kind === 'local')

export const toasts = signal<{ id: number; text: string; kind: 'info' | 'error' }[]>([])
let n = 0
export function toast(text: string, kind: 'info' | 'error' = 'info') {
  const id = ++n
  toasts.value = [...toasts.value.slice(-3), { id, text, kind }]
  setTimeout(() => { toasts.value = toasts.value.filter((t) => t.id !== id) }, kind === 'error' ? 8000 : 4500)
}
/** Run something and show any failure as a message instead of losing it. */
export const attempt = <T,>(p: Promise<T>): Promise<T | undefined> => p.catch((e) => { toast(e.message, 'error'); return undefined })
export const P = (route = '') => `/api/p/${project.value!.id}${route}`
export const base = (p: string) => p.split('/').pop()!
export const IMAGE = /\.(png|jpe?g|gif|webp|svg|pdf|eps)$/i
