import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, powerMonitor, screen, shell, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { App } from '../server/app.ts'
import { defaultDirs, places } from '../server/config.ts'
import { placeOf } from '../server/install.ts'

const env = process.env, mac = process.platform === 'darwin', windows = process.platform === 'win32'
app.setName('Photon')
// Windows groups windows on the taskbar, and finds the icon to show there, by this.
if (windows) app.setAppUserModelId('io.github.adishparakh.photon')
// Keep test runs away from the real app's windows, cookies and lock.
if (env.PHOTON_DATA) app.setPath('userData', path.join(env.PHOTON_DATA, 'window'))
let win: BrowserWindow | undefined, photon: App | undefined, origin = ''

if (!app.requestSingleInstanceLock()) app.quit()
else {
  // Opened again while the last one is still saving and closing: a window made now would close with it, so start afresh once it's done.
  let again = false
  app.on('second-instance', () => { if (closing) { if (!again) { again = true; app.relaunch() } } else if (win) { if (win.isMinimized()) win.restore(); win.focus() } else if (origin) open() }) // without an address yet, it's still starting, and its window is on the way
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
  if (windows) try { places.documents = app.getPath('documents') } catch (e) { console.error(e) } // often inside OneDrive, or on a drive that isn't connected now
  try {
    photon = new App({ mode: 'desktop', ...defaultDirs('desktop'), webDir: path.join(__dirname, '../web'), version: app.getVersion(), port: +(env.PORT ?? 4870), host: '127.0.0.1', trustProxy: false, trash: (p) => shell.trashItem(p), place: app.isPackaged ? placeOf(process.execPath, defaultDirs('desktop').dataDir) : undefined, restart: () => { restart = true; app.quit() } })
    origin = `http://127.0.0.1:${await photon.listen()}`
  } catch (e) { dialog.showErrorBox('Photon couldn’t start', (e as Error).message); app.quit(); return }
  menu()
  open()
  app.on('activate', () => { if (!win) open(); else void awake() })
  powerMonitor.on('resume', () => void awake()); powerMonitor.on('unlock-screen', () => void awake())
}

// The page runs in a process of its own, which the system can stop when memory is short or after a long sleep. The window would
// then stay blank for ever. Everything written is already with the server in this process, so loading the page again loses nothing.
let revived: number[] = []
async function revive() {
  const w = win
  if (!w || w.isDestroyed()) return
  revived = revived.filter((t) => Date.now() - t < 60_000)
  if (revived.length >= 3) {
    const r = await dialog.showMessageBox(w, { type: 'warning', message: 'Photon’s window keeps stopping', detail: 'Your documents are saved. This can happen when the computer is very short of memory, so closing other apps may help.', buttons: ['Try again', 'Quit Photon'], defaultId: 0 })
    if (r.response) return app.quit()
    revived = []
  }
  revived.push(Date.now())
  if (!w.isDestroyed()) w.webContents.reload() // keeps its address, so the same document comes back
}
let looking = false
/** Is the page still there? Asked when the window comes back after being hidden, or the computer after a sleep. */
async function awake() {
  const c = win?.webContents
  if (!c || looking || c.isLoading()) return
  if (c.isCrashed()) return void revive()
  looking = true
  const look = () => Promise.race([c.executeJavaScript('!!document.getElementById("app")?.firstElementChild').catch(() => false), new Promise((r) => setTimeout(() => r('slow'), 8000))])
  let ok = await look()
  if (!ok) { await new Promise((r) => setTimeout(r, 3000)); ok = c.isDestroyed() || (await look()) } // it may only just have opened
  looking = false
  if (c.isDestroyed() || c !== win?.webContents) return
  if (!ok) void revive(); else if (ok === true) c.invalidate() // and draw it afresh, in case the picture was dropped
}

function open() {
  // A laptop with everything enlarged to 150% or more can have less room than this.
  const room = mac ? { width: 1440, height: 900 } : screen.getPrimaryDisplay().workAreaSize
  win = new BrowserWindow({
    width: Math.min(1440, room.width), height: Math.min(900, room.height), minWidth: 760, minHeight: 480, show: false, title: 'Photon', backgroundColor: '#e9eef0',
    ...(mac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 15 } } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  })
  const w = win, c = w.webContents
  w.once('ready-to-show', () => w.show())
  w.on('closed', () => { win = undefined })
  // Windows shuts down without the “before-quit” below, so save when it says the end is near.
  if (windows) w.on('session-end', () => void photon?.close())
  w.on('restore', () => void awake()); w.on('show', () => void awake()); w.on('focus', () => { if (c.isCrashed()) void revive() })
  c.on('render-process-gone', (_e, d) => { console.error('The page stopped:', d.reason, d.exitCode); if (d.reason !== 'clean-exit' && !closing) void revive() })
  c.on('did-fail-load', (_e, code, _d, _u, main) => { if (main && code !== -3 && !closing) setTimeout(() => void revive(), 500) })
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
// The title bar on Windows, menus and file pickers follow the theme too.
ipcMain.handle('look', (e, dark: boolean, bg: string) => { mine(e); nativeTheme.themeSource = dark ? 'dark' : 'light'; if (/^#[0-9a-f]{6}$/i.test(bg)) win?.setBackgroundColor(bg) })
ipcMain.handle('open-external', (e, u: string) => { mine(e); outside(u) })

function menu() {
  const say = (cmd: string) => () => { if (win) win.webContents.send('menu', cmd); else open() }
  const t: MenuItemConstructorOptions[] = [
    ...(mac ? [{ label: 'Photon', submenu: [{ role: 'about' }, { label: 'Check for Updates…', click: say('update') }, { type: 'separator' }, { label: 'Settings…', accelerator: 'Cmd+,', click: say('settings') }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] } as MenuItemConstructorOptions] : []),
    { label: 'File', submenu: [{ label: 'All Projects', accelerator: 'CmdOrCtrl+Shift+O', click: say('home') }, { type: 'separator' }, { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: say('closeTab') }, { role: 'close', accelerator: 'CmdOrCtrl+Shift+W' },
      ...(mac ? [] : [{ type: 'separator' }, { label: 'Settings…', accelerator: 'Ctrl+,', click: say('settings') }, { type: 'separator' }, { role: 'quit', label: 'Exit' }] as MenuItemConstructorOptions[])] },
    { label: 'Edit', submenu: [{ label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: say('undo') }, { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', click: say('redo') }, ...(mac ? [] : [{ label: 'Redo', accelerator: 'Ctrl+Y', visible: false, click: say('redo') }]), { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'zoomIn' }, { role: 'zoomIn', accelerator: 'CmdOrCtrl+=', visible: false }, { role: 'zoomOut' }, { role: 'resetZoom' }, { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] },
    // Elsewhere the ready-made Window menu has a Close of its own on Ctrl+W, which here closes a tab. The title bar has the rest.
    ...(mac ? [{ role: 'windowMenu' } as MenuItemConstructorOptions] : []),
    { label: 'Help', submenu: [{ label: 'Learn Photon', click: say('learn') }, { label: 'Keyboard Shortcuts', click: say('keys') }, ...(mac ? [] : [{ type: 'separator' }, { label: 'Check for Updates…', click: say('update') }, { role: 'about' }] as MenuItemConstructorOptions[])] },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(t))
}

app.on('window-all-closed', () => { if (!mac) app.quit() })
let closing = false, restart = false, off = false
// The computer is being turned off: leave a waiting update for another time.
app.whenReady().then(() => powerMonitor.on('shutdown', () => { off = true }), () => {})
app.on('before-quit', (e) => {
  if (closing || !photon) return
  // Let the last keystrokes reach the disk first.
  e.preventDefault(); closing = true
  void Promise.race([photon.close(), new Promise((r) => setTimeout(r, 5000))]).finally(() => {
    // Swapping waits until this process is gone. Without a new version waiting, a restart is an ordinary one.
    try { if (!off && !photon!.updates.finish(restart) && restart) app.relaunch() } catch (e) { console.error(e); if (restart) app.relaunch() }
    app.quit()
  })
})
