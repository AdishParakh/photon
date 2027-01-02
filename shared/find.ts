const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
/** Whether every word of a search is somewhere in the text, in any order, with or without accents. */
export const finds = (text: string, search: string) => { const t = fold(text); return fold(search).split(/\s+/).every((w) => t.includes(w)) }
/** The folder something is in, to search in and to tell two documents of one name apart. The folders everybody has say nothing. */
export const shelfOf = (dir: string, home = '') => { const d = dir.replaceAll('\\', '/'), h = home.replaceAll('\\', '/').replace(/\/*$/, '/'); return (d.startsWith(h) ? d.slice(h.length) : d).split('/').slice(0, -1).filter((x) => x && !/^(Documents|Photon Documents)$/.test(x)) }
