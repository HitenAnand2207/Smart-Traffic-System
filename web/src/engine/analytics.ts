import type { Track } from './tracker'
import { ground, height, width, type Point, type VehicleClass } from './types'

/** Typical real sizes in metres. */
const REAL_SIZE: Record<VehicleClass, { w: number; h: number }> = {
  car: { w: 1.8, h: 1.5 }, motorcycle: { w: 0.8, h: 1.5 }, bicycle: { w: 0.6, h: 1.6 }, bus: { w: 2.5, h: 3.2 }, truck: { w: 2.4, h: 3 },
}
const MOVING_KMH = 6
/**
 * Focal length as a share of frame width: about a 50 degree view. Vehicle sizes can't
 * reveal a camera's zoom, so speeds are only rough unless a camera supplies its own value.
 */
const DEFAULT_FOCAL = 1.1

/** Position on the road in metres: x across the view, z away from the camera. */
export interface RoadPoint { x: number; z: number }

/**
 * Learns the road plane from the traffic on it. On flat ground, pixels-per-metre
 * grows linearly from zero at the horizon, so a line fitted through the apparent
 * size of many cars gives both the scale and the horizon without manual set-up.
 */
export class RoadPlane {
  constructor(private focal = DEFAULT_FOCAL) {}
  private n = 0
  private sy = 0
  private sp = 0
  private syy = 0
  private syp = 0

  add(k: Track) {
    if (k.cls !== 'car') return // the most uniform and most reliably detected size
    // Parked cars are often on a side street or bank at a different height from the road.
    const start = k.path[0]
    if (Math.hypot(k.box.y2 - start.y, (k.box.x1 + k.box.x2) / 2 - start.x) < height(k.box) * 0.5) return
    const y = k.box.y2
    // Side-on cars look wide and cars seen from above look tall; the smaller scale is the right one.
    const p = Math.min(width(k.box) / REAL_SIZE.car.w, height(k.box) / REAL_SIZE.car.h)
    this.n++; this.sy += y; this.sp += p; this.syy += y * y; this.syp += y * p
  }

  /** ppm = slope * (y - horizon), or null until cars have been seen at enough different depths. */
  fit(frameH: number): { slope: number; horizon: number } | null {
    if (this.n < 60) return null
    const spread = this.syy / this.n - (this.sy / this.n) ** 2
    if (Math.sqrt(spread) < frameH * 0.06) return null
    const slope = (this.syp / this.n - (this.sy / this.n) * (this.sp / this.n)) / spread
    if (slope <= 0) return null
    return { slope, horizon: this.sy / this.n - this.sp / this.n / slope }
  }

  toRoad(p: Point, frameW: number, frameH: number): RoadPoint | null {
    const f = this.fit(frameH)
    if (!f || p.y - f.horizon < frameH * 0.04) return null // too near the horizon to measure
    const ppm = f.slope * (p.y - f.horizon)
    return { x: (p.x - frameW / 2) / ppm, z: (this.focal * frameW) / ppm }
  }
}

/** Road velocity in m/s over the last second, or null if it can't be measured yet. */
export function roadVelocity(k: Track, plane: RoadPlane, w: number, h: number): RoadPoint | null {
  const to = k.path[k.path.length - 1]
  const from = k.path.find((p) => p.t >= to.t - 1)!
  const dt = to.t - from.t
  if (dt < 0.35) return null
  // Box edges wobble by a few pixels; far away that would look like real speed.
  if (Math.hypot(to.x - from.x, to.y - from.y) < height(k.box) * 0.15) return { x: 0, z: 0 }
  const a = plane.toRoad(from, w, h)
  const b = plane.toRoad(to, w, h)
  return a && b ? { x: (b.x - a.x) / dt, z: (b.z - a.z) / dt } : null
}

export interface Line { a: Point; b: Point } // 0..1 of the frame

const side = (l: Line, p: Point) => (l.b.x - l.a.x) * (p.y - l.a.y) - (l.b.y - l.a.y) * (p.x - l.a.x)

/** +1 / -1 for the direction in which p->q crosses the segment, 0 for no crossing. */
export function crossing(line: Line, p: Point, q: Point): -1 | 0 | 1 {
  const s1 = side(line, p)
  const s2 = side(line, q)
  if (s1 === s2 || s1 > 0 === s2 > 0) return 0
  const path = { a: p, b: q }
  if (side(path, line.a) > 0 === side(path, line.b) > 0) return 0
  return s2 > 0 ? 1 : -1
}

export interface TrafficEvent {
  key: string
  kind: 'stopped' | 'close'
  at: number // epoch ms
  text: string
}

export interface Sample { at: number; count: number; speed: number; congestion: number }

export interface Snapshot {
  count: number
  speed: number
  congestion: number
  crossedDown: number
  crossedUp: number
  classes: Record<VehicleClass, number>
  speeds: number[]
  series: Sample[]
  forecast: number[]
  events: TrafficEvent[]
}

export const HEAT_W = 48
export const HEAT_H = 27

/** Damped-trend exponential smoothing (Holt). Damping stops a short burst becoming a runaway forecast. */
export function forecast(values: number[], steps: number, alpha = 0.3, beta = 0.1, phi = 0.92): number[] {
  if (values.length < 10) return []
  let level = values[0]
  let trend = 0
  for (const v of values.slice(1)) {
    const previous = level
    level = alpha * v + (1 - alpha) * (level + phi * trend)
    trend = beta * (level - previous) + (1 - beta) * phi * trend
  }
  let damp = 0
  return Array.from({ length: steps }, (_, i) => {
    damp += phi ** (i + 1)
    return Math.max(0, level + damp * trend)
  })
}

/** 0..1. Crowding alone is only half of congestion; the rest is how much of it is crawling. */
export function congestionLevel(count: number, slow: number): number {
  if (!count) return 0
  return Math.min(1, count / 25) * 0.5 + (slow / count) * Math.min(1, count / 6) * 0.5
}

const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[xs.length >> 1] : 0)
const emptyClasses = (): Record<VehicleClass, number> => ({ car: 0, bus: 0, truck: 0, motorcycle: 0, bicycle: 0 })

export class Analytics {
  line: Line = { a: { x: 0.08, y: 0.62 }, b: { x: 0.92, y: 0.62 } }
  /** Off while a clip replays, so the same vehicles aren't counted twice. */
  counting = true
  readonly heat = new Float32Array(HEAT_W * HEAT_H)
  private down = 0
  private up = 0
  private classes = emptyClasses()
  private seen = new Set<number>()
  private lastPoint = new Map<number, Point>()
  private closeSince = new Map<string, number>()
  private flagged = new Set<string>()
  private events: TrafficEvent[] = []
  private series: Sample[] = []
  private speeds: number[] = []
  private plane: RoadPlane
  private current = { count: 0, speed: 0, congestion: 0 }

  constructor(focal?: number) { this.plane = new RoadPlane(focal) }

  /** Vehicle ids restart meaning when the footage jumps; totals are kept. */
  cut() {
    this.lastPoint.clear()
    this.closeSince.clear()
  }

  resetCounts() { this.down = this.up = 0 }

  update(tracks: Track[], t: number, w: number, h: number, now = Date.now()) {
    for (const k of tracks) {
      this.plane.add(k)
      k.velocity = roadVelocity(k, this.plane, w, h)
      const kmh = k.velocity && Math.hypot(k.velocity.x, k.velocity.z) * 3.6
      k.kmh = kmh === null ? null : k.kmh === null ? kmh : k.kmh + (kmh - k.kmh) * 0.25
    }
    const live = new Set<number>()
    tracks.forEach((k) => {
      live.add(k.id)
      const g = ground(k.box)
      const p = { x: g.x / w, y: g.y / h }
      const last = this.lastPoint.get(k.id)
      if (this.counting) {
        if (!this.seen.has(k.id)) { this.seen.add(k.id); this.classes[k.cls]++ }
        const c = last ? crossing(this.line, last, p) : 0
        if (c > 0) this.down++
        if (c < 0) this.up++
      }
      this.lastPoint.set(k.id, p)
      this.addHeat(p)
    })
    for (const id of this.lastPoint.keys()) if (!live.has(id)) this.lastPoint.delete(id)
    this.findStopped(tracks, t, now)
    this.findClose(tracks, t, w, h, now)
    this.record(tracks, now)
  }

  /** Still images: vehicles can be counted, but nothing can be tracked or timed. */
  updateStill(classes: VehicleClass[], points: Point[], now = Date.now()) {
    this.classes = emptyClasses()
    for (const c of classes) this.classes[c]++
    points.forEach((p) => this.addHeat(p))
    this.current = { count: classes.length, speed: 0, congestion: Math.min(1, classes.length / 25) }
    this.series.push({ at: now, ...this.current })
  }

  private addHeat(p: Point) {
    const x = Math.min(HEAT_W - 1, Math.max(0, Math.floor(p.x * HEAT_W)))
    const y = Math.min(HEAT_H - 1, Math.max(0, Math.floor(p.y * HEAT_H)))
    this.heat[y * HEAT_W + x]++
  }

  private record(tracks: Track[], now: number) {
    const count = tracks.length
    const speeds = tracks.flatMap((k) => (k.kmh === null ? [] : [k.kmh]))
    const moving = speeds.filter((s) => s >= MOVING_KMH)
    const speed = median(moving)
    const congestion = congestionLevel(count, speeds.length - moving.length)
    // Ease the headline numbers so they can be read; the raw counts feed the chart.
    const ease = (a: number, b: number) => a + (b - a) * 0.2
    this.current = { count, speed: !this.current.speed || !speed ? speed || this.current.speed : ease(this.current.speed, speed), congestion: ease(this.current.congestion, congestion) }
    this.speeds = speeds
    const last = this.series[this.series.length - 1]
    if (!last || now - last.at >= 1000) {
      this.series.push({ at: now, ...this.current })
      if (this.series.length > 600) this.series.shift()
    }
  }

  /** A stopped vehicle only matters while others are flowing past; a queue is not an incident. */
  private findStopped(tracks: Track[], t: number, now: number) {
    const flowing = tracks.filter((k) => (k.kmh ?? 0) > 15).length
    if (flowing < 3) return
    for (const k of tracks) {
      const start = k.path[0]
      const end = k.path[k.path.length - 1]
      if (t - start.t < 8) continue
      const spread = Math.max(...k.path.map((p) => Math.hypot(p.x - end.x, p.y - end.y)))
      if (spread < height(k.box) * 0.25) this.flag(`stopped-${k.id}`, 'stopped', `Stopped ${k.cls} while traffic moves past`, now)
    }
  }

  /** Two moving vehicles whose current paths meet within 1.5 seconds. */
  private findClose(tracks: Track[], t: number, w: number, h: number, now: number) {
    const moving = tracks.flatMap((k) => {
      const at = this.plane.toRoad(ground(k.box), w, h)
      return at && k.velocity && (k.kmh ?? 0) > 12 ? [{ k, at, v: k.velocity }] : []
    })
    for (let i = 0; i < moving.length; i++) {
      for (let j = i + 1; j < moving.length; j++) {
        const a = moving[i]
        const b = moving[j]
        const key = `close-${a.k.id}-${b.k.id}`
        if (pathsMeet(a, b)) {
          const since = this.closeSince.get(key) ?? t
          this.closeSince.set(key, since)
          if (t - since >= 0.5) this.flag(key, 'close', `Close approach: ${a.k.cls} and ${b.k.cls}`, now)
        } else this.closeSince.delete(key)
      }
    }
  }

  private flag(key: string, kind: TrafficEvent['kind'], text: string, now: number) {
    if (!this.counting || this.flagged.has(key)) return
    this.flagged.add(key)
    this.events.unshift({ key, kind, at: now, text })
    this.events.length = Math.min(this.events.length, 50)
  }

  snapshot(): Snapshot {
    return {
      ...this.current, crossedDown: this.down, crossedUp: this.up, classes: { ...this.classes },
      speeds: this.speeds, series: [...this.series], events: [...this.events],
      forecast: forecast(this.series.slice(-90).map((s) => s.count), 30),
    }
  }
}

type Mover = { at: RoadPoint; v: RoadPoint }

/** True if, holding course, the pair closes at 4 m/s or more and passes within 1.5 m in the next 1.5 s. */
export function pathsMeet(a: Mover, b: Mover): boolean {
  const dx = b.at.x - a.at.x
  const dz = b.at.z - a.at.z
  const vx = b.v.x - a.v.x
  const vz = b.v.z - a.v.z
  const speed = Math.hypot(vx, vz)
  if (speed < 4) return false
  const t = -(dx * vx + dz * vz) / speed ** 2
  return t > 0 && t < 1.5 && Math.hypot(dx + vx * t, dz + vz * t) < 1.5
}
