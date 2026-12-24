export type VehicleClass = 'car' | 'motorcycle' | 'bus' | 'truck' | 'bicycle'

/** Box in source-frame pixels, top-left / bottom-right. */
export interface Box { x1: number; y1: number; x2: number; y2: number }

export interface Detection { box: Box; score: number; cls: VehicleClass }

export interface Point { x: number; y: number }

export const width = (b: Box) => b.x2 - b.x1
export const height = (b: Box) => b.y2 - b.y1
/** Where the vehicle touches the road: more stable than the box centre. */
export const ground = (b: Box): Point => ({ x: (b.x1 + b.x2) / 2, y: b.y2 })

export function iou(a: Box, b: Box): number {
  const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)
  const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1)
  if (w <= 0 || h <= 0) return 0
  const inter = w * h
  return inter / (width(a) * height(a) + width(b) * height(b) - inter)
}
