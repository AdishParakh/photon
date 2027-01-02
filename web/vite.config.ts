import preact from '@preact/preset-vite'
import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'

/** Notes which packages go in, so that scripts/notices.mjs can give their licences. */
const used = new Set<string>()
const packages = (): Plugin => ({
  name: 'packages',
  transform(_, id) { const n = /^.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id.replaceAll('\\', '/'))?.[1]; if (n) used.add(n); return null },
  writeBundle(o) { if (o.dir && fs.existsSync(path.join(o.dir, 'index.html'))) fs.writeFileSync(path.join(o.dir, 'packages.json'), JSON.stringify([...used])) },
})

export default defineConfig({
  root: import.meta.dirname,
  plugins: [preact(), packages()],
  build: { outDir: path.join(import.meta.dirname, '../dist/web'), emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 6000, assetsInlineLimit: 0 },
  worker: { format: 'es', plugins: () => [packages()] },
})
