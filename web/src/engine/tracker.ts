import { ground, height, iou, width, type Box, type Detection, type Point, type VehicleClass } from './types'

export interface Track {
  id: number
  box: Box
  cls: VehicleClass
  score: number
  /** Ground-point velocity in px/s. */
  vx: number
  vy: number
  firstSeen: number
  lastSeen: number
  hits: number
  path: (Point & { t: number })[]
  /** Estimated by Analytics; null until the road's scale is known. */
  kmh: number | null
  velocity: { x: number; z: number } | null
  votes: Partial<Record<VehicleClass, number>>
}

const HIGH = 0.35 // detections that may start a new track
const LOST_AFTER = 1.2 // seconds
const PATH_SECONDS = 12

const shift = (b: Box, dx: number, dy: number): Box => ({ x1: b.x1 + dx, y1: b.y1 + dy, x2: b.x2 + dx, y2: b.y2 + dy })

/** Overlap, or centre distance when a fast vehicle has jumped clear of its last box. */
function similarity(a: Box, b: Box): number {
  const pa = ground(a)
  const pb = ground(b)
  const size = Math.max(width(a), height(a), width(b), height(b))
  const near = 0.5 * (1 - Math.hypot(pa.x - pb.x, pa.y - pb.y) / size)
  const ratio = Math.min(height(a), height(b)) / Math.max(height(a), height(b))
  return ratio < 0.4 ? 0 : Math.max(iou(a, b), near)
}

/**
 * ByteTrack-style tracker: match confident detections first, then use the weak
 * ones only to keep existing tracks alive through blur and partial occlusion.
 */
export class Tracker {
  private tracks: Track[] = []
  private nextId = 1

  reset() { this.tracks = [] }

  update(detections: Detection[], t: number): Track[] {
    const strong = detections.filter((d) => d.score >= HIGH)
    const weak = detections.filter((d) => d.score < HIGH)
    const rest = this.match(this.tracks, strong, t, 0.2)
    this.match(rest.tracks, weak, t, 0.35)
    for (const d of rest.detections) this.start(d, t)
    this.tracks = this.tracks.filter((k) => t - k.lastSeen <= LOST_AFTER)
    return this.confirmed(t)
  }

  /** Tracks seen often enough to trust and still visible. */
  private confirmed(t: number) { return this.tracks.filter((k) => k.hits >= 3 && t - k.lastSeen < 0.5) }

  private match(tracks: Track[], detections: Detection[], t: number, min: number) {
    const pairs: { s: number; k: Track; d: Detection }[] = []
    for (const k of tracks) {
      const dt = t - k.lastSeen
      const predicted = shift(k.box, k.vx * dt, k.vy * dt)
      for (const d of detections) {
        const s = similarity(predicted, d.box)
        if (s >= min) pairs.push({ s, k, d })
      }
    }
    pairs.sort((a, b) => b.s - a.s)
    const usedK = new Set<Track>()
    const usedD = new Set<Detection>()
    for (const { k, d } of pairs) {
      if (usedK.has(k) || usedD.has(d)) continue
      usedK.add(k)
      usedD.add(d)
      this.extend(k, d, t)
    }
    return { tracks: tracks.filter((k) => !usedK.has(k)), detections: detections.filter((d) => !usedD.has(d)) }
  }

  private start(d: Detection, t: number) {
    this.tracks.push({
      id: this.nextId++, box: d.box, cls: d.cls, score: d.score, vx: 0, vy: 0, kmh: null, velocity: null,
      firstSeen: t, lastSeen: t, hits: 1, path: [{ ...ground(d.box), t }], votes: { [d.cls]: d.score },
    })
  }

  private extend(k: Track, d: Detection, t: number) {
    k.box = d.box
    k.score = d.score
    k.lastSeen = t
    k.hits++
    k.path.push({ ...ground(d.box), t })
    while (k.path[0].t < t - PATH_SECONDS) k.path.shift()
    // Velocity over ~0.6 s: long enough to average out box jitter.
    const from = k.path.find((p) => p.t >= t - 0.6)!
    const to = k.path[k.path.length - 1]
    const dt = to.t - from.t
    if (dt > 0.05) {
      k.vx = (to.x - from.x) / dt
      k.vy = (to.y - from.y) / dt
    }
    k.votes[d.cls] = (k.votes[d.cls] ?? 0) + d.score
    k.cls = (Object.entries(k.votes) as [VehicleClass, number][]).reduce((a, b) => (b[1] > a[1] ? b : a))[0]
  }
}
