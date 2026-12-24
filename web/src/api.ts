import type { Snapshot } from './engine/analytics'

export interface User { name: string; email: string }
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
export interface Report { id: number; camera: string; created: number; data: ReportData }

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new Error("Can't reach the server. Check your connection and try again.")
  }
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const detail = data?.detail
    throw new Error(typeof detail === 'string' ? detail
      : res.status === 422 ? 'Check your email address, and use at least 10 characters for the password.'
      : 'The server had a problem. Try again in a minute.')
  }
  return data as T
}

export const api = {
  me: () => call<User | null>('/auth/me'),
  login: (b: { email: string; password: string }) => call<User>('/auth/login', 'POST', b),
  signup: (b: { name: string; email: string; password: string }) => call<User>('/auth/signup', 'POST', b),
  logout: () => call<void>('/auth/logout', 'POST'),
  deleteAccount: () => call<void>('/auth/me', 'DELETE'),
  reports: () => call<Report[]>('/reports'),
  saveReport: (camera: string, data: ReportData) => call<{ id: number }>('/reports', 'POST', { camera, data }),
  deleteReport: (id: number) => call<void>(`/reports/${id}`, 'DELETE'),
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
