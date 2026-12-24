import { expect, it } from 'vitest'
import { Analytics } from '../src/engine/analytics'
import { PARK_MEAD_FOCAL } from '../src/cameras'
import { Tracker } from '../src/engine/tracker'
import type { VehicleClass } from '../src/engine/types'
import clip from './fixtures/park-mead.json'

/**
 * Ground truth from the road itself. Lane dashes here repeat every 9 m (UK standard
 * for fast roads); these are the image rows where successive dashes begin.
 */
const DASH_ROWS = [268, 211, 174, 148, 130.5]
const metres = (y: number) => {
  for (let i = 0; i < DASH_ROWS.length - 1; i++) {
    const [near, far] = [DASH_ROWS[i], DASH_ROWS[i + 1]]
    if (y <= near && y >= far) return 9 * (i + (near - y) / (near - far))
  }
  return null
}

it('estimates speed close to what the lane markings show', () => {
  const tracker = new Tracker()
  const analytics = new Analytics(PARK_MEAD_FOCAL)
  const ratios: number[] = []
  const truths: number[] = []
  for (const [t, boxes] of clip as unknown as [number, [number, number, number, number, number, VehicleClass][]][]) {
    const tracks = tracker.update(boxes.map(([x1, y1, x2, y2, score, cls]) => ({ box: { x1, y1, x2, y2 }, score, cls })), t)
    analytics.update(tracks, t, 352, 288, t * 1000)
    for (const k of tracks) {
      const to = k.path[k.path.length - 1]
      const from = k.path.find((p) => p.t >= t - 1)!
      if (to.x > to.y * 1.05 || to.t - from.t < 0.6 || k.kmh === null) continue // left carriageway only
      const a = metres(from.y)
      const b = metres(to.y)
      if (a === null || b === null || Math.abs(b - a) < 5) continue
      const truth = (Math.abs(b - a) / (to.t - from.t)) * 3.6
      truths.push(truth)
      ratios.push(k.kmh / truth)
    }
  }
  const mid = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]
  console.log(`samples ${ratios.length}, lane-marking speed ${mid(truths).toFixed(0)} km/h, estimate/truth ${mid(ratios).toFixed(2)}`)
  expect(ratios.length).toBeGreaterThan(30)
  expect(mid(ratios)).toBeGreaterThan(0.85)
  expect(mid(ratios)).toBeLessThan(1.15)
})
