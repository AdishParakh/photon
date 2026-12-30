import { app, BrowserWindow, dialog, ipcMain, Menu, shell, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { App } from '../server/app.ts'
import { defaultDirs } from '../server/config.ts'

const env = process.env, mac = process.platform === 'darwin'
app.setName('Photon')
// Keep test runs away from the real app's windows, cookies and lock.
if (env.PHOTON_DATA) app.setPath('userData', path.join(env.PHOTON_DATA, 'window'))
let win: BrowserWindow | undefined, photon: App | undefined, origin = ''

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } else open() })
  void app.whenReady().then(start)
}

/** The app was first called Galley. Carry its project list and history over, once. */
function moveIn() {
  const now = defaultDirs('desktop').dataDir, old = path.join(app.getPath('appData'), 'Galley/data')
  if (env.PHOTON_DATA || !mac || fs.existsSync(now) || !fs.existsSync(path.join(old, 'galley.json'))) return
  try {
    fs.cpSync(old, now, { recursive: true })
    fs.writeFileSync(path.join(now, 'photon.json'), fs.readFileSync(path.join(now, 'galley.json'), 'utf8').replace(/"galley-(light|dark)"/g, '"photon-$1"'), { mode: 0o600 })
    fs.rmSync(path.join(now, 'galley.json'))
  } catch (e) { fs.rmSync(now, { recursive: true, force: true }); console.error(e) }
}

async function start() {
  moveIn()
  photon = new App({ mode: 'desktop', ...defaultDirs('desktop'), webDir: path.join(__dirname, '../web'), port: +(env.PORT ?? 4870), host: '127.0.0.1', trustProxy: false, trash: (p) => shell.trashItem(p) })
  try { origin = `http://127.0.0.1:${await photon.listen()}` } catch (e) { dialog.showErrorBox('Photon couldn’t start', (e as Error).message); app.quit(); return }
  menu()
  open()
  app.on('activate', () => { if (!win) open() })
}

function open() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 760, minHeight: 480, show: false, title: 'Photon', backgroundColor: '#e9eef0',
    ...(mac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 15 } } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  })
  const w = win, c = w.webContents
  w.once('ready-to-show', () => w.show())
  w.on('closed', () => { win = undefined })
  // The window only ever shows Photon itself. Links go to the browser, and files download.
  c.on('will-navigate', (e, url) => { if (new URL(url).origin !== origin) { e.preventDefault(); outside(url) } })
  c.setWindowOpenHandler(({ url }) => { if (url.startsWith(origin + '/')) c.downloadURL(url); else outside(url); return { action: 'deny' } })
  c.session.setPermissionRequestHandler((_c, what, ok) => ok(what === 'clipboard-sanitized-write'))
  void w.loadURL(`${origin}/?t=${photon!.localToken}`)
}
const outside = (u: string) => { if (/^(https?|mailto):/.test(u)) void shell.openExternal(u) }
const mine = (e: IpcMainInvokeEvent) => { if (!e.senderFrame || new URL(e.senderFrame.url).origin !== origin) throw new Error('Not allowed') }

ipcMain.handle('pick-folder', async (e) => {
  mine(e)
  const r = await dialog.showOpenDialog(win!, { title: 'Open a LaTeX folder', buttonLabel: 'Open', properties: ['openDirectory', 'createDirectory'] })
  return r.canceled ? undefined : r.filePaths[0]
})
ipcMain.handle('reveal', (e, p: string) => { mine(e); shell.showItemInFolder(path.normalize(p)) })
ipcMain.handle('open-external', (e, u: string) => { mine(e); outside(u) })

function menu() {
  const say = (cmd: string) => () => { if (win) win.webContents.send('menu', cmd); else open() }
  const t: MenuItemConstructorOptions[] = [
    ...(mac ? [{ label: 'Photon', submenu: [{ role: 'about' }, { type: 'separator' }, { label: 'Settings…', accelerator: 'Cmd+,', click: say('settings') }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] } as MenuItemConstructorOptions] : []),
    { label: 'File', submenu: [{ label: 'All Projects', accelerator: 'CmdOrCtrl+Shift+O', click: say('home') }, { type: 'separator' }, { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: say('closeTab') }, { role: 'close', accelerator: 'CmdOrCtrl+Shift+W' }] },
    { label: 'Edit', submenu: [{ label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: say('undo') }, { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', click: say('redo') }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'zoomIn' }, { role: 'zoomIn', accelerator: 'CmdOrCtrl+=', visible: false }, { role: 'zoomOut' }, { role: 'resetZoom' }, { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] },
    { role: 'windowMenu' },
    { label: 'Help', submenu: [{ label: 'Learn Photon', click: say('learn') }, { label: 'Keyboard Shortcuts', click: say('keys') }] },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(t))
}

app.on('window-all-closed', () => { if (!mac) app.quit() })
let closing = false
app.on('before-quit', (e) => {
  if (closing || !photon) return
  // Let the last keystrokes reach the disk first.
  e.preventDefault(); closing = true
  void Promise.race([photon.close(), new Promise((r) => setTimeout(r, 5000))]).finally(() => app.quit())
})
