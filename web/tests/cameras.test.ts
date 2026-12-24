import { expect, it } from 'vitest'
import { bestCamera, CAMERAS, sunElevation } from '../src/cameras'

it('knows where the sun is', () => {
  const noon = new Date('2026-12-24T12:00:00Z')
  expect(sunElevation(51.5, -0.12, noon)).toBeCloseTo(15, 0)
  expect(sunElevation(34, -118.2, noon)).toBeLessThan(0)
})
it('opens on daylight video, and on a recording when it is dark everywhere', () => {
  expect(bestCamera(new Date('2026-12-24T12:00:00Z')).city).toBe('London')
  expect(bestCamera(new Date('2026-12-24T20:00:00Z')).city).toBe('California')
  expect(bestCamera(new Date('2026-12-24T03:00:00Z')).kind).toBe('recording')
})
it('skips offline cameras', () => {
  const all = new Set(CAMERAS.filter((c) => c.kind !== 'recording').map((c) => c.id))
  expect(bestCamera(new Date('2026-12-24T12:00:00Z'), all).kind).toBe('recording')
})
