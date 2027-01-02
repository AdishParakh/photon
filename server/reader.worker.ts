// Reads maths from a photo, in a thread of its own so that the app never waits for it. Nothing here uses the internet.
import fs from 'node:fs'
import path from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
// @ts-ignore The package is only there when Photon is built with photo reading.
import * as ort from 'onnxruntime-web'
import { pieces, readMaths, SIDE, type Engine } from '../shared/handwriting.ts'

type T = InstanceType<typeof ort.Tensor>
const { dir, wasm, loader, threads } = workerData as { dir: string; wasm: Uint8Array; loader: string; threads: number }
const LAYERS = 12, PARTS = ['decoder.key', 'decoder.value', 'encoder.key', 'encoder.value']
async function engine(): Promise<Engine> {
  ort.env.wasm.wasmBinary = wasm.buffer as ArrayBuffer; ort.env.wasm.wasmPaths = { mjs: loader }; ort.env.wasm.numThreads = threads; ort.env.logLevel = 'error'
  const open = (f: string) => ort.InferenceSession.create(fs.readFileSync(path.join(dir, f)), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
  const look = await open('encoder.onnx'), write = await open('decoder.onnx')
  let seen: T, past: Record<string, T> = {}
  const empty = () => Object.fromEntries([...Array(LAYERS)].flatMap((_, i) => PARTS.map((p) => [`past_key_values.${i}.${p}`, new ort.Tensor('float32', new Float32Array(16 * 64), [1, 16, 1, 64])])))
  return {
    async see(px) { seen = Object.values(await look.run({ [look.inputNames[0]]: new ort.Tensor('float32', px, [1, 1, SIDE, SIDE]) }))[0] },
    async next(piece, fresh) {
      if (fresh) past = empty()
      const o = await write.run({ input_ids: new ort.Tensor('int64', BigInt64Array.from([BigInt(piece)]), [1, 1]), encoder_hidden_states: seen, use_cache_branch: new ort.Tensor('bool', Uint8Array.from([fresh ? 0 : 1]), [1]), ...past })
      // What it knows about the picture is only worked out on the first step. After that only what it has written grows.
      for (let i = 0; i < LAYERS; i++) for (const p of PARTS) if (fresh || p.startsWith('decoder')) past[`past_key_values.${i}.${p}`] = o[`present.${i}.${p}`]
      const l = o.logits.data as Float32Array, n = o.logits.dims[2]
      return l.slice(l.length - n)
    },
  }
}
const words = pieces(JSON.parse(fs.readFileSync(path.join(dir, 'tokenizer.json'), 'utf8'))), ready = engine()
ready.catch(() => {})
parentPort!.on('message', async ({ id, px, most }: { id: number; px: Float32Array; most: number }) => {
  let model: Engine; try { model = await ready } catch (e) { return parentPort!.postMessage({ id, start: true, error: String((e as Error)?.stack ?? e) }) }
  const until = Date.now() + most // getting ready the first time doesn’t count
  try { parentPort!.postMessage({ id, reading: await readMaths(model, px, words, () => Date.now() > until) }) } catch (e) { parentPort!.postMessage({ id, error: String((e as Error)?.stack ?? e) }) }
})
