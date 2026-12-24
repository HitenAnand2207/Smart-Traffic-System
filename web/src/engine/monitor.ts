import Hls from 'hls.js'
import { Analytics, HEAT_H, HEAT_W, type Snapshot } from './analytics'
import type { WorkerIn, WorkerOut } from './detect.worker'
import { Tracker, type Track } from './tracker'
import { ground, height, width, type Detection, type Point } from './types'

export type Source =
  | { kind: 'hls' | 'clip' | 'still' | 'recording' | 'file'; url: string; focal?: number }
  | { kind: 'webcam'; stream: MediaStream }

export interface Layers { boxes: boolean; trails: boolean; heat: boolean; line: boolean }

export interface Status {
  model: 'loading' | 'ready' | 'failed'
  progress: number
  backend?: string
  feed: 'connecting' | 'playing' | 'failed'
  replaying: boolean
  ms: number
  perSecond: number
  error?: string
}

const CONNECT_TIMEOUT = 15_000
const STILL_REFRESH = 20_000
const FONT = '"Overpass Variable", sans-serif'

/** Owns one video, the detection worker and the overlay. React only sees snapshots. */
export class Monitor {
  analytics = new Analytics()
  layers: Layers = { boxes: true, trails: true, heat: false, line: true }
  private status: Status = { model: 'loading', progress: 0, feed: 'connecting', replaying: false, ms: 0, perSecond: 0 }
  private worker = new Worker(new URL('./detect.worker.ts', import.meta.url), { type: 'module' })
  private tracker = new Tracker()
  private tracks: Track[] = []
  private stillBoxes: Detection[] = []
  private image: HTMLImageElement | null = null
  private source: Source | null = null
  private hls: Hls | null = null
  private busy = false
  private calibrated = false
  private generation = 0 // bumps on every source change, so late results are dropped
  private lastTime = -1
  private frameTime = 0
  private finished: number[] = []
  private raf = 0
  private ticker = 0
  private connectTimer = 0
  private stillTimer = 0
  private heatCanvas = new OffscreenCanvas(HEAT_W, HEAT_H)
  private dragging: 'a' | 'b' | null = null
  private clipVersion: string | null = null

  constructor(
    private video: HTMLVideoElement,
    private canvas: HTMLCanvasElement,
    private onUpdate: (s: Snapshot, status: Status) => void,
  ) {
    this.worker.onmessage = ({ data }: MessageEvent<WorkerOut>) => this.receive(data)
    this.worker.onerror = (e) => this.patch({ model: 'failed', error: e.message })
    this.send({ type: 'init', model: '/models/yolov8n.onnx', cpu: new URLSearchParams(location.search).has('cpu') })
    video.addEventListener('ended', this.onEnded)
    video.addEventListener('error', this.onVideoError)
    video.addEventListener('playing', this.onPlaying)
    canvas.addEventListener('pointerdown', this.onDown)
    canvas.addEventListener('pointermove', this.onMove)
    canvas.addEventListener('pointerup', this.onUp)
    canvas.addEventListener('pointercancel', this.onUp)
    this.raf = requestAnimationFrame(this.loop)
    this.ticker = window.setInterval(() => this.emit(), 500)
  }

  destroy() {
    this.close()
    cancelAnimationFrame(this.raf)
    clearInterval(this.ticker)
    this.worker.terminate()
    this.video.removeEventListener('ended', this.onEnded)
    this.video.removeEventListener('error', this.onVideoError)
    this.video.removeEventListener('playing', this.onPlaying)
    this.canvas.removeEventListener('pointerdown', this.onDown)
    this.canvas.removeEventListener('pointermove', this.onMove)
    this.canvas.removeEventListener('pointerup', this.onUp)
    this.canvas.removeEventListener('pointercancel', this.onUp)
  }

  private close() {
    this.generation++
    clearTimeout(this.connectTimer)
    clearInterval(this.stillTimer)
    this.hls?.destroy()
    this.hls = null
    if (this.source?.kind === 'webcam') this.source.stream.getTracks().forEach((t) => t.stop())
    this.source = null
    this.video.pause()
    this.video.srcObject = null
    this.video.removeAttribute('src')
    this.video.load()
    this.image = null
  }

  open(source: Source) {
    this.close()
    this.source = source
    const line = this.analytics.line
    this.calibrated = 'focal' in source && source.focal !== undefined
    this.analytics = new Analytics('focal' in source ? source.focal : undefined)
    this.analytics.line = line
    this.cut()
    this.stillBoxes = []
    this.clipVersion = null
    this.patch({ feed: 'connecting', replaying: false, error: undefined })
    this.connectTimer = window.setTimeout(() => this.fail('The camera did not respond.'), CONNECT_TIMEOUT)

    if (source.kind === 'still') {
      this.loadStill(source.url)
      this.stillTimer = window.setInterval(() => this.loadStill(source.url), STILL_REFRESH)
      return
    }
    if (source.kind === 'webcam') this.video.srcObject = source.stream
    else if (source.kind === 'hls' && Hls.isSupported()) {
      this.hls = new Hls({ liveSyncDurationCount: 2, maxBufferLength: 20 })
      this.hls.on(Hls.Events.ERROR, (_, e) => { if (e.fatal) this.fail('This camera is offline right now.') })
      this.hls.loadSource(source.url)
      this.hls.attachMedia(this.video)
    } else this.video.src = source.kind === 'clip' ? fresh(source.url) : source.url
    this.play()
  }

  private play() { this.video.play().catch(() => { /* a newer source replaced this one, or autoplay will retry on canplay */ }) }

  private fail(error: string) {
    if (!this.source) return
    clearTimeout(this.connectTimer)
    this.patch({ feed: 'failed', error })
  }

  private onPlaying = () => {
    clearTimeout(this.connectTimer)
    this.patch({ feed: 'playing' })
  }

  private onVideoError = () => { if (this.video.getAttribute('src')) this.fail('This video could not be played.') }

  /** London publishes a new ten-second clip every few minutes. Replay until a newer one exists. */
  private onEnded = async () => {
    const { source, generation } = this
    if (source?.kind === 'clip') {
      const version = await lastModified(fresh(source.url))
      if (generation !== this.generation) return
      const isNew = !!version && this.clipVersion !== null && version !== this.clipVersion
      this.clipVersion = version ?? this.clipVersion
      this.analytics.counting = isNew
      this.patch({ replaying: !isNew })
      if (isNew) this.video.src = fresh(source.url)
    } else if (source?.kind === 'recording') {
      this.analytics.counting = false
      this.patch({ replaying: true })
    } else return
    this.cut()
    this.video.currentTime = 0
    this.play()
  }

  private cut() {
    this.tracker.reset()
    this.analytics.cut()
    this.tracks = []
    this.lastTime = -1
  }

  private loadStill(url: string) {
    const generation = this.generation
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => {
      if (generation !== this.generation) return
      this.image = image
      this.onPlaying()
      this.detectStill()
    }
    image.onerror = () => { if (generation === this.generation && !this.image) this.fail('This camera is offline right now.') }
    image.src = `${url}?t=${Math.floor(Date.now() / STILL_REFRESH)}`
  }

  private async detectStill() {
    if (!this.image || this.status.model !== 'ready') return
    this.detect(this.image)
  }

  private send(m: WorkerIn, transfer: Transferable[] = []) { this.worker.postMessage(m, transfer) }

  private async detect(from: HTMLVideoElement | HTMLImageElement) {
    this.busy = true
    const id = this.generation
    try {
      const bitmap = await createImageBitmap(from)
      this.send({ type: 'frame', id, bitmap }, [bitmap])
    } catch {
      this.busy = false // frame not decodable yet; the loop tries again
    }
  }

  private receive(m: WorkerOut) {
    if (m.type === 'progress') this.status.progress = Math.min(1, m.loaded / m.total)
    else if (m.type === 'ready') {
      this.patch({ model: 'ready', backend: m.backend, progress: 1 })
      this.detectStill()
    } else if (m.type === 'error') {
      this.busy = false
      if (m.id === undefined) this.patch({ model: 'failed', error: m.message })
      else console.error(m.message)
    } else {
      this.busy = false
      if (m.id !== this.generation) {
        if (this.image) this.detectStill()
        return
      }
      this.result(m.detections, m.ms)
    }
  }

  private result(detections: Detection[], ms: number) {
    const { w, h } = this.size()
    this.status.ms = this.status.ms ? this.status.ms * 0.9 + ms * 0.1 : ms
    this.finished.push(performance.now())
    if (this.source?.kind === 'still') {
      this.stillBoxes = detections.filter((d) => d.score >= 0.3)
      this.analytics.updateStill(
        this.stillBoxes.map((d) => d.cls),
        this.stillBoxes.map((d) => { const g = ground(d.box); return { x: g.x / w, y: g.y / h } }),
      )
      return
    }
    // Media time, not wall time: speeds stay right even when detection drops frames.
    this.tracks = this.tracker.update(detections, this.frameTime)
    this.analytics.update(this.tracks, this.frameTime, w, h)
  }

  private loop = () => {
    const v = this.video
    if (this.status.model === 'ready' && !this.busy && !this.image && v.readyState >= 2 && !v.paused && v.currentTime !== this.lastTime) {
      if (Math.abs(v.currentTime - this.lastTime) > 3 && this.lastTime >= 0) this.cut()
      this.lastTime = this.frameTime = v.currentTime
      this.detect(v)
    }
    this.draw()
    this.raf = requestAnimationFrame(this.loop)
  }

  private patch(p: Partial<Status>) {
    Object.assign(this.status, p)
    this.emit()
  }

  private emit() {
    const now = performance.now()
    this.finished = this.finished.filter((t) => now - t < 2000)
    this.onUpdate(this.analytics.snapshot(), { ...this.status, perSecond: this.finished.length / 2 })
  }

  // --- overlay -------------------------------------------------------------

  private size() {
    return this.image
      ? { w: this.image.naturalWidth, h: this.image.naturalHeight }
      : { w: this.video.videoWidth || 16, h: this.video.videoHeight || 9 }
  }

  /** Where the picture sits inside the stage, in CSS pixels (same maths as object-fit: contain). */
  private fit() {
    const { w, h } = this.size()
    const cw = this.canvas.clientWidth
    const ch = this.canvas.clientHeight
    const s = Math.min(cw / w, ch / h)
    return { s, x: (cw - w * s) / 2, y: (ch - h * s) / 2, w: w * s, h: h * s, cw, ch }
  }

  private draw() {
    const f = this.fit()
    const dpr = Math.min(2, devicePixelRatio || 1)
    const W = Math.round(f.cw * dpr)
    const H = Math.round(f.ch * dpr)
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H }
    const c = this.canvas.getContext('2d')!
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.clearRect(0, 0, f.cw, f.ch)
    if (this.status.feed !== 'playing') return
    if (this.image) c.drawImage(this.image, f.x, f.y, f.w, f.h)
    c.save()
    c.beginPath()
    c.rect(f.x, f.y, f.w, f.h)
    c.clip()
    if (this.layers.heat) this.drawHeat(c, f)
    const still = this.source?.kind === 'still'
    if (still && this.layers.boxes) for (const d of this.stillBoxes) this.drawBox(c, f, d.box, d.cls, '#fff')
    if (!still) {
      if (this.layers.line) this.drawLine(c, f)
      // Glide boxes between detections using each vehicle's own velocity.
      const ahead = Math.min(0.35, Math.max(0, this.video.currentTime - this.frameTime))
      for (const k of this.tracks) {
        if (this.layers.trails) this.drawTrail(c, f, k)
        if (!this.layers.boxes) continue
        const dx = k.vx * ahead
        const dy = k.vy * ahead
        const stopped = k.kmh !== null && k.kmh < 6
        const label = stopped ? '' : k.kmh === null || !this.calibrated ? k.cls : `${k.cls} ${Math.round(k.kmh / 5) * 5}`
        this.drawBox(c, f, { x1: k.box.x1 + dx, y1: k.box.y1 + dy, x2: k.box.x2 + dx, y2: k.box.y2 + dy }, label, stopped ? '#ffc72c' : '#fff')
      }
    }
    c.restore()
  }

  private drawBox(c: CanvasRenderingContext2D, f: ReturnType<Monitor['fit']>, b: Detection['box'], label: string, colour: string) {
    const x = f.x + b.x1 * f.s
    const y = f.y + b.y1 * f.s
    const w = width(b) * f.s
    const h = height(b) * f.s
    c.strokeStyle = 'rgba(0,30,20,.55)'
    c.lineWidth = 4
    c.beginPath(); c.roundRect(x, y, w, h, 4); c.stroke()
    c.strokeStyle = colour
    c.lineWidth = 2
    c.stroke()
    if (w < 22 || !label) return
    c.font = `700 12px ${FONT}`
    const tw = c.measureText(label).width + 10
    const ty = y > f.y + 18 ? y - 17 : y
    c.fillStyle = colour
    c.beginPath(); c.roundRect(x - 1, ty, tw, 17, 3); c.fill()
    c.fillStyle = '#10231c'
    c.fillText(label, x + 4, ty + 13)
  }

  private drawTrail(c: CanvasRenderingContext2D, f: ReturnType<Monitor['fit']>, k: Track) {
    const pts = k.path.filter((p) => p.t > this.frameTime - 2.5)
    c.lineWidth = 3
    c.lineCap = 'round'
    for (let i = 1; i < pts.length; i++) {
      c.strokeStyle = `rgba(255,199,44,${(i / pts.length) * 0.85})`
      c.beginPath()
      c.moveTo(f.x + pts[i - 1].x * f.s, f.y + pts[i - 1].y * f.s)
      c.lineTo(f.x + pts[i].x * f.s, f.y + pts[i].y * f.s)
      c.stroke()
    }
  }

  private drawLine(c: CanvasRenderingContext2D, f: ReturnType<Monitor['fit']>) {
    const { a, b } = this.analytics.line
    c.strokeStyle = '#ffc72c'
    c.lineWidth = 3
    c.setLineDash([14, 9])
    c.beginPath()
    c.moveTo(f.x + a.x * f.w, f.y + a.y * f.h)
    c.lineTo(f.x + b.x * f.w, f.y + b.y * f.h)
    c.stroke()
    c.setLineDash([])
    for (const p of [a, b]) {
      c.beginPath()
      c.arc(f.x + p.x * f.w, f.y + p.y * f.h, 8, 0, Math.PI * 2)
      c.fillStyle = '#ffc72c'
      c.fill()
      c.strokeStyle = '#10231c'
      c.lineWidth = 2
      c.stroke()
    }
  }

  private drawHeat(c: CanvasRenderingContext2D, f: ReturnType<Monitor['fit']>) {
    const { heat } = this.analytics
    const max = heat.reduce((m, v) => Math.max(m, v), 0)
    if (!max) return
    const h = this.heatCanvas.getContext('2d')!
    const img = h.createImageData(HEAT_W, HEAT_H)
    heat.forEach((v, i) => {
      const s = Math.sqrt(v / max) // sqrt keeps a parked vehicle from hiding everything else
      img.data.set([255, 210 - s * 170, 40, s * 215], i * 4)
    })
    h.putImageData(img, 0, 0)
    c.imageSmoothingQuality = 'high'
    c.drawImage(this.heatCanvas, f.x, f.y, f.w, f.h)
  }

  // --- moving the counting line ----------------------------------------------

  private toFrame(e: PointerEvent): Point {
    const f = this.fit()
    const r = this.canvas.getBoundingClientRect()
    const clamp = (v: number) => Math.min(1, Math.max(0, v))
    return { x: clamp((e.clientX - r.left - f.x) / f.w), y: clamp((e.clientY - r.top - f.y) / f.h) }
  }

  private handleAt(e: PointerEvent): 'a' | 'b' | null {
    if (!this.layers.line || this.source?.kind === 'still') return null
    const f = this.fit()
    const p = this.toFrame(e)
    for (const k of ['a', 'b'] as const) {
      const q = this.analytics.line[k]
      if (Math.hypot((p.x - q.x) * f.w, (p.y - q.y) * f.h) < 24) return k
    }
    return null
  }

  private onDown = (e: PointerEvent) => {
    this.dragging = this.handleAt(e)
    if (this.dragging) this.canvas.setPointerCapture(e.pointerId)
  }

  private onMove = (e: PointerEvent) => {
    if (this.dragging) this.analytics.line[this.dragging] = this.toFrame(e)
    this.canvas.style.cursor = this.dragging ? 'grabbing' : this.handleAt(e) ? 'grab' : ''
  }

  private onUp = () => {
    if (this.dragging) this.analytics.resetCounts() // totals from the old position would mislead
    this.dragging = null
  }
}

const fresh = (url: string) => `${url}?t=${Math.floor(Date.now() / 30_000)}`

/** TfL's CORS policy allows GET but not HEAD, so start a GET and stop once the headers arrive. */
async function lastModified(url: string): Promise<string | null> {
  const stop = new AbortController()
  try {
    return (await fetch(url, { signal: stop.signal, cache: 'no-cache' })).headers.get('last-modified')
  } catch {
    return null
  } finally {
    stop.abort()
  }
}
