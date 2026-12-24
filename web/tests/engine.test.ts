import { describe, expect, it } from 'vitest'
import { Analytics, congestionLevel, crossing, forecast, pathsMeet } from '../src/engine/analytics'
import { decode, letterbox } from '../src/engine/postprocess'
import { Tracker, type Track } from '../src/engine/tracker'
import type { Detection } from '../src/engine/types'

const car = (x: number, y = 100, score = 0.8): Detection => ({ cls: 'car', score, box: { x1: x, y1: y, x2: x + 40, y2: y + 30 } })

describe('decode', () => {
  it('maps letterboxed output back to source pixels and merges duplicate classes', () => {
    const n = 2
    const d = new Float32Array(84 * n)
    const fit = letterbox(1280, 720) // scale 0.5, padY 12
    for (const i of [0, 1]) { d[i] = 320; d[n + i] = 192; d[2 * n + i] = 100; d[3 * n + i] = 50 }
    d[(4 + 2) * n] = 0.9 // car
    d[(4 + 7) * n + 1] = 0.6 // same box again as a truck
    const out = decode(d, n, fit, 1280, 720)
    expect(out).toHaveLength(1)
    expect(out[0].cls).toBe('car')
    expect(out[0].box).toEqual({ x1: 540, y1: 310, x2: 740, y2: 410 })
  })
  it('ignores non-vehicles', () => {
    const d = new Float32Array(84)
    d[4] = 0.99 // person
    expect(decode(d, 1, letterbox(640, 384), 640, 384)).toEqual([])
  })
})

describe('Tracker', () => {
  it('keeps ids for two vehicles moving in opposite directions', () => {
    const tr = new Tracker()
    let out: Track[] = []
    for (let i = 0; i < 20; i++) out = tr.update([car(i * 10), car(400 - i * 10, 180)], i * 0.1)
    expect(out.map((k) => k.id).sort()).toEqual([1, 2])
    expect(out.find((k) => k.id === 1)!.vx).toBeCloseTo(100, 0)
  })
  it('survives a short gap and forgets a long one', () => {
    const tr = new Tracker()
    for (let i = 0; i < 6; i++) tr.update([car(i * 10)], i * 0.1)
    expect(tr.update([car(100)], 1.0)[0].id).toBe(1)
    for (let i = 0; i < 3; i++) tr.update([], 3 + i)
    let out: Track[] = []
    for (let i = 0; i < 4; i++) out = tr.update([car(100)], 7 + i * 0.1)
    expect(out[0].id).not.toBe(1)
  })
  it('does not start tracks from weak detections', () => {
    const tr = new Tracker()
    let out: Track[] = []
    for (let i = 0; i < 6; i++) out = tr.update([car(100, 100, 0.2)], i * 0.1)
    expect(out).toEqual([])
  })
})

describe('analytics', () => {
  it('detects line crossings with direction', () => {
    const l = { a: { x: 0, y: 0.5 }, b: { x: 1, y: 0.5 } }
    expect(crossing(l, { x: 0.5, y: 0.4 }, { x: 0.5, y: 0.6 })).toBe(1)
    expect(crossing(l, { x: 0.5, y: 0.6 }, { x: 0.5, y: 0.4 })).toBe(-1)
    expect(crossing(l, { x: 1.5, y: 0.4 }, { x: 1.5, y: 0.6 })).toBe(0)
  })
  it('flags converging paths but not passing or separating vehicles', () => {
    const a = { at: { x: 0, z: 20 }, v: { x: 0, z: 10 } }
    expect(pathsMeet(a, { at: { x: 5, z: 30 }, v: { x: -5, z: 0 } })).toBe(true)
    expect(pathsMeet(a, { at: { x: 3.5, z: 30 }, v: { x: 0, z: -10 } })).toBe(false) // oncoming, next lane
    expect(pathsMeet(a, { at: { x: 0, z: 10 }, v: { x: 0, z: -10 } })).toBe(false) // driving apart
  })
  it('counts each vehicle once and not at all during a replay', () => {
    const run = (an: Analytics) => {
      const tr = new Tracker()
      for (let i = 0; i < 20; i++) an.update(tr.update([car(100, i * 10)], i * 0.1), i * 0.1, 400, 300, i * 100)
    }
    const an = new Analytics()
    run(an)
    expect(an.snapshot().crossedDown).toBe(1)
    an.cut(); an.counting = false
    run(an)
    expect(an.snapshot().crossedDown).toBe(1)
    expect(an.snapshot().classes.car).toBe(1)
  })
  it('forecasts without running away', () => {
    expect(forecast(Array(30).fill(8), 30).every((v) => Math.abs(v - 8) < 1e-6)).toBe(true)
    const up = forecast(Array.from({ length: 30 }, (_, i) => i), 30)
    expect(up[29]).toBeGreaterThan(up[0])
    expect(up[29]).toBeLessThan(60)
  })
  it('rates a crawling queue above the same number flowing', () => {
    expect(congestionLevel(12, 12)).toBeGreaterThan(congestionLevel(12, 0))
    expect(congestionLevel(0, 0)).toBe(0)
  })
})
