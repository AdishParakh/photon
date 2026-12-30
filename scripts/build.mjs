// Bundles the server and the desktop shell. The interface is built by Vite.
import { build } from 'esbuild'
const common = { bundle: true, platform: 'node', target: 'node22', logLevel: 'warning', sourcemap: false }
const cjsShim = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" }
await build({ ...common, entryPoints: ['server/main.ts'], outfile: 'dist/server/main.js', format: 'esm', banner: cjsShim })
await build({ ...common, entryPoints: ['desktop/main.ts'], outfile: 'dist/desktop/main.cjs', format: 'cjs', external: ['electron'] })
await build({ ...common, entryPoints: ['desktop/preload.ts'], outfile: 'dist/desktop/preload.cjs', format: 'cjs', external: ['electron'] })
