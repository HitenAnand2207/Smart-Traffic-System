import { iou, type Detection, type VehicleClass } from './types'

export const INPUT_W = 640
export const INPUT_H = 384

/** COCO class index -> the vehicle types we report. */
const VEHICLES: [number, VehicleClass][] = [
  [1, 'bicycle'], [2, 'car'], [3, 'motorcycle'], [5, 'bus'], [7, 'truck'],
]

export interface Letterbox { scale: number; padX: number; padY: number }

export function letterbox(srcW: number, srcH: number): Letterbox {
  const scale = Math.min(INPUT_W / srcW, INPUT_H / srcH)
  return { scale, padX: (INPUT_W - srcW * scale) / 2, padY: (INPUT_H - srcH * scale) / 2 }
}

/** RGBA canvas pixels -> planar RGB floats in 0..1, the layout YOLOv8 expects. */
export function toTensor(rgba: Uint8ClampedArray, out: Float32Array): void {
  const n = out.length / 3
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    out[i] = rgba[p] / 255
    out[i + n] = rgba[p + 1] / 255
    out[i + 2 * n] = rgba[p + 2] / 255
  }
}

/**
 * Decode raw YOLOv8 output (1 x 84 x anchors: cx, cy, w, h, 80 class scores).
 * NMS ignores class so one van is never reported as both a car and a truck.
 */
export function decode(
  data: Float32Array, anchors: number, box: Letterbox,
  srcW: number, srcH: number, minScore = 0.15, maxIou = 0.55,
): Detection[] {
  const found: Detection[] = []
  for (let i = 0; i < anchors; i++) {
    let score = 0
    let cls: VehicleClass = 'car'
    for (const [index, name] of VEHICLES) {
      const s = data[(4 + index) * anchors + i]
      if (s > score) { score = s; cls = name }
    }
    if (score < minScore) continue
    const cx = (data[i] - box.padX) / box.scale
    const cy = (data[anchors + i] - box.padY) / box.scale
    const w = data[2 * anchors + i] / box.scale
    const h = data[3 * anchors + i] / box.scale
    found.push({
      score, cls,
      box: {
        x1: Math.max(0, cx - w / 2), y1: Math.max(0, cy - h / 2),
        x2: Math.min(srcW, cx + w / 2), y2: Math.min(srcH, cy + h / 2),
      },
    })
  }
  found.sort((a, b) => b.score - a.score)
  const kept: Detection[] = []
  for (const d of found) if (kept.every((k) => iou(k.box, d.box) < maxIou)) kept.push(d)
  return kept
}
