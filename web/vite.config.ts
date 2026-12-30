import preact from '@preact/preset-vite'
import path from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  root: import.meta.dirname,
  plugins: [preact()],
  build: { outDir: path.join(import.meta.dirname, '../dist/web'), emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 6000, assetsInlineLimit: 0 },
  worker: { format: 'es' },
})
