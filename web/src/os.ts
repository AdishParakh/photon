/** Is the person reading this on a Mac (or an iPad or iPhone)? */
export const mac = /Mac|iPhone|iPad/.test(navigator.platform)
/** A shortcut as this computer writes it: ⌘⇧R on a Mac, Ctrl+Shift+R elsewhere. */
export const keys = (s: string, onMac = mac) => (onMac ? s : s.replace(/⌘-?/g, 'Ctrl+').replace(/⇧/g, 'Shift+').replace(/⌥/g, 'Alt+'))
export const computer = mac ? 'Mac' : 'computer'
