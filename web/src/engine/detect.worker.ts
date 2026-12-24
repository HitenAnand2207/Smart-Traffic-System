/// <reference lib="webworker" />
import type * as Ort from 'onnxruntime-web'
import { decode, INPUT_H, INPUT_W, letterbox, toTensor } from './postprocess'

export type WorkerIn =
  | { type: 'init'; model: string; cpu: boolean }
  | { type: 'frame'; id: number; bitmap: ImageBitmap }
export type WorkerOut =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'ready'; backend: 'WebGPU' | 'WebAssembly' }
  | { type: 'result'; id: number; detections: ReturnType<typeof decode>; ms: number }
  | { type: 'error'; id?: number; message: string }

const post = (m: WorkerOut) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m)
const canvas = new OffscreenCanvas(INPUT_W, INPUT_H)
const ctx = canvas.getContext('2d', { willReadFrequently: true })!
const input = new Float32Array(3 * INPUT_W * INPUT_H)
let ort: typeof Ort
let session: Ort.InferenceSession

async function download(url: string): Promise<Uint8Array> {
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`Model download failed (${res.status})`)
  const total = 12_756_908
  const chunks: Uint8Array[] = []
  let loaded = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    loaded += value.length
    post({ type: 'progress', loaded, total })
  }
  const out = new Uint8Array(loaded)
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.length }
  return out
}

const run = () =>
  session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, INPUT_H, INPUT_W]) })

async function init(model: string, cpu: boolean) {
  const bytes = await download(model)
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
  const adapter = !cpu && await gpu?.requestAdapter().catch(() => null)
  if (adapter) {
    try {
      ort = (await import('onnxruntime-web/webgpu')) as typeof Ort
      session = await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'] })
      await run() // compiles shaders now, so the first real frame isn't slow
      return post({ type: 'ready', backend: 'WebGPU' })
    } catch (e) {
      console.warn('WebGPU unavailable, using WebAssembly', e)
    }
  }
  ort = (await import('onnxruntime-web/wasm')) as typeof Ort
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1
  session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] })
  await run()
  post({ type: 'ready', backend: 'WebAssembly' })
}

async function frame(id: number, bitmap: ImageBitmap) {
  const started = performance.now()
  const { width: w, height: h } = bitmap
  const fit = letterbox(w, h)
  ctx.fillStyle = 'rgb(114,114,114)'
  ctx.fillRect(0, 0, INPUT_W, INPUT_H)
  ctx.drawImage(bitmap, fit.padX, fit.padY, w * fit.scale, h * fit.scale)
  bitmap.close()
  toTensor(ctx.getImageData(0, 0, INPUT_W, INPUT_H).data, input)
  const output = (await run())[session.outputNames[0]]
  const detections = decode(output.data as Float32Array, output.dims[2], fit, w, h)
  post({ type: 'result', id, detections, ms: performance.now() - started })
}

self.onmessage = async ({ data }: MessageEvent<WorkerIn>) => {
  try {
    if (data.type === 'init') await init(data.model, data.cpu)
    else await frame(data.id, data.bitmap)
  } catch (e) {
    post({ type: 'error', id: data.type === 'frame' ? data.id : undefined, message: e instanceof Error ? e.message : String(e) })
  }
}
