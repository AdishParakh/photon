/// <reference types="vite/client" />
declare module 'monaco-editor/features/register.all.js'
declare module 'monaco-editor/languages/definitions/*'
declare module 'nspell'
interface Window { photon?: { pickFolder(): Promise<string | undefined>; reveal(p: string): void; onMenu(cb: (cmd: string) => void): void; openExternal(u: string): void; look?(dark: boolean, bg: string): void } }
