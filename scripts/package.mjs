// Makes dist/app/Photon.app. It isn't signed with an Apple developer certificate, so other Macs will ask before opening it.
import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
const [out] = await packager({
  dir: '.', out: process.argv[2] ?? 'dist/app', name: 'Photon', platform: process.platform, arch: process.arch, overwrite: true, prune: false, asar: true, icon: 'desktop/icon',
  appBundleId: 'io.github.adishparakh.photon', appCategoryType: 'public.app-category.productivity', appCopyright: 'Copyright © 2026 Adish Parakh',
  // Everything is bundled already, so only the built files go in.
  ignore: (p) => p !== '' && !/^\/(package\.json|LICENSE|dist($|\/(web|desktop)($|\/)))/.test(p),
})
if (process.platform === 'darwin') execFileSync('codesign', ['--force', '--deep', '--sign', '-', path.join(out, 'Photon.app')], { stdio: 'inherit' })
console.log(`Made ${path.join(out, process.platform === 'darwin' ? 'Photon.app' : 'Photon')}`)
