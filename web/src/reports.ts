import type { Snapshot } from './engine/analytics'

export interface ReportData {
  savedAt: number
  minutes: number
  peak: number
  average: number
  speed: number
  crossed: number
  classes: Snapshot['classes']
  events: { at: number; text: string }[]
  series: { at: number; count: number; speed: number }[]
}
export interface Report { id: string; camera: string; data: ReportData }

const KEY = 'smart-traffic-reports'
const MOST = 50

export function loadReports(): Report[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(saved) ? saved : []
  } catch {
    return [] // storage blocked or unreadable
  }
}

/** Newest first; the oldest drop off past the limit. Throws if the browser refuses to store. */
export function saveReport(camera: string, data: ReportData) {
  localStorage.setItem(KEY, JSON.stringify([{ id: crypto.randomUUID(), camera, data }, ...loadReports()].slice(0, MOST)))
}

export function deleteReport(id: string): Report[] {
  const left = loadReports().filter((r) => r.id !== id)
  localStorage.setItem(KEY, JSON.stringify(left))
  return left
}

export function toReport(s: Snapshot): ReportData {
  const { series } = s
  const step = Math.max(1, Math.ceil(series.length / 120))
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
  return {
    savedAt: Date.now(),
    minutes: series.length ? (series[series.length - 1].at - series[0].at) / 60_000 : 0,
    peak: Math.max(0, ...series.map((p) => p.count)),
    average: mean(series.map((p) => p.count)),
    speed: mean(series.filter((p) => p.speed > 0).map((p) => p.speed)),
    crossed: s.crossedDown + s.crossedUp,
    classes: s.classes,
    events: s.events.slice(0, 20).map(({ at, text }) => ({ at, text })),
    series: series.filter((_, i) => i % step === 0).map(({ at, count, speed }) => ({ at, count, speed: Math.round(speed) })),
  }
}
