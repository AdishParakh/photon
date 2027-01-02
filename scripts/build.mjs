// Bundles the server and the desktop shell. The interface is built by Vite.
import { build } from 'esbuild'
import fs from 'node:fs'
const common = { bundle: true, platform: 'node', target: 'node22', logLevel: 'warning', sourcemap: false }
const cjsShim = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" }
await build({ ...common, entryPoints: ['server/main.ts'], outfile: 'dist/server/main.js', format: 'esm', banner: cjsShim })
await build({ ...common, entryPoints: ['desktop/main.ts'], outfile: 'dist/desktop/main.cjs', format: 'cjs', external: ['electron'] })
await build({ ...common, entryPoints: ['desktop/preload.ts'], outfile: 'dist/desktop/preload.cjs', format: 'cjs', external: ['electron'] })
// Reading maths from photos needs one more package. Without it Photon builds and works as usual, and doesn't offer that.
const ort = 'node_modules/onnxruntime-web/dist/', wasm = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']
if (wasm.every((f) => fs.existsSync(ort + f))) {
  // It only needs an address that could exist, and on Windows one without a drive letter couldn’t.
  await build({ ...common, entryPoints: ['server/reader.worker.ts'], outfile: 'dist/desktop/reader.cjs', format: 'cjs', define: { 'import.meta.url': '__here' }, banner: { js: "const __here = process.platform === 'win32' ? 'file:///C:/reader.cjs' : 'file:///reader.cjs';" } })
  for (const f of wasm) fs.copyFileSync(ort + f, 'dist/desktop/' + f)
} else for (const f of ['reader.cjs', ...wasm]) fs.rmSync('dist/desktop/' + f, { force: true })
