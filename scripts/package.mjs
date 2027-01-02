// Makes the app: node scripts/package.mjs [folder] [win32 or darwin] [x64 or arm64]. Left out, it's for the computer it runs on.
//   On a Mac, dist/app/…/Photon.app. It isn't signed with an Apple developer certificate, so other Macs will ask before opening it.
//   For Windows, dist/app/Photon for Windows, with Photon.exe inside, and the same as a .zip. This works on a Mac too, and needs no Wine.
import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
const [dir = 'dist/app', platform = process.platform, arch = process.arch] = process.argv.slice(2), windows = platform === 'win32'
const [out] = await packager({
  dir: '.', out: dir, name: 'Photon', platform, arch, overwrite: true, prune: false, asar: true, icon: 'desktop/icon',
  appBundleId: 'io.github.adishparakh.photon', appCategoryType: 'public.app-category.productivity', appCopyright: 'Copyright © 2026 Adish Parakh',
  // asInvoker: Photon never asks to be an administrator.
  ...(windows ? { win32metadata: { CompanyName: 'Adish Parakh', FileDescription: 'Photon', 'requested-execution-level': 'asInvoker' } } : {}),
  // Windows gets this beside the app by itself.
  ...(platform === 'darwin' && fs.existsSync('node_modules/electron/dist/LICENSES.chromium.html') ? { extraResource: ['node_modules/electron/dist/LICENSES.chromium.html'] } : {}),
  // Everything is bundled already, so only the built files go in.
  ignore: (p) => p !== '' && !/^\/(package\.json|LICENSE|dist($|\/(web|desktop)($|\/)))/.test(p),
})
if (platform === 'darwin') execFileSync('codesign', ['--force', '--deep', '--sign', '-', path.join(out, 'Photon.app')], { stdio: 'inherit' })
if (!windows) console.log(`Made ${path.join(out, platform === 'darwin' ? 'Photon.app' : 'Photon')}`)
else {
  const name = arch === 'arm64' ? 'Photon for Windows (ARM)' : 'Photon for Windows', folder = path.join(dir, name), zip = path.resolve(dir, arch === 'arm64' ? 'Photon-for-Windows-arm64.zip' : 'Photon-for-Windows.zip')
  fs.rmSync(folder, { recursive: true, force: true }); fs.rmSync(zip, { force: true }); fs.renameSync(out, folder)
  fs.writeFileSync(path.join(folder, 'Read me first.txt'), [
    '\uFEFFPhoton for Windows', '',
    '1. If you opened the .zip and are looking inside it, close it. Right-click the .zip, choose Extract All, and open the new folder.',
    '2. Put the whole folder somewhere it can stay, such as your own user folder. Photon.exe needs the files around it. Avoid OneDrive, which would upload all of it.',
    '3. Double-click Photon.exe.', '',
    'The first time, Windows may say “Windows protected your PC”. It says this about every app that isn’t signed with a paid certificate and that few people have downloaded yet, and Photon is one of those. It doesn’t mean something bad was found.',
    'If you got the .zip from https://github.com/AdishParakh/photon/releases, choose More info, then Run anyway. If you got it anywhere else, get it from there instead.',
    'Some Windows 11 computers have Smart App Control, which blocks every app like this and can’t make an exception for one. Photon can’t run there unless you turn that off for the whole computer, so think about whether you want to.', '',
    'Photon needs LaTeX to make PDFs. If you have TeX Live or MiKTeX, it finds it by itself. If not, Photon offers to install it for you, which takes a few minutes. If that doesn’t work, get TeX Live from https://tug.org/texlive/windows.html and open Photon again afterwards.', '',
    'To remove Photon, delete this folder. Your documents are in Documents, in “Photon Documents”. Photon’s own settings are in %APPDATA%\\Photon and %LOCALAPPDATA%\\Photon.', '',
  ].join('\r\n'))
  if (process.platform === 'darwin') execFileSync('ditto', ['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--keepParent', folder, zip], { stdio: 'inherit' })
  else if (process.platform === 'win32') execFileSync(path.join(process.env.SystemRoot, 'System32/tar.exe'), ['-a', '-cf', zip, '-C', dir, name], { stdio: 'inherit' })
  else execFileSync('zip', ['-qr', zip, name], { cwd: dir, stdio: 'inherit' })
  console.log(`Made ${path.join(folder, 'Photon.exe')}\nMade ${zip}`)
}
