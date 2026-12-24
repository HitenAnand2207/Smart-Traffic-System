import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Cross-origin isolation unlocks multi-threaded WASM for visitors without WebGPU.
// `credentialless` still lets the public camera feeds load.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
  server: { headers: isolation, proxy: { '/api': 'http://127.0.0.1:8010' } },
  preview: { headers: isolation, proxy: { '/api': 'http://127.0.0.1:8010' } },
})
