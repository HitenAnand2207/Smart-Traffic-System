import { useState } from 'react'
import type { Sample } from '../engine/analytics'

const W = 640
const H = 180
const PAD = { l: 28, r: 8, t: 10, b: 22 }

/** Vehicles in view over time, with the next 30 seconds projected as a dashed line. */
export function CountChart({ series, forecast = [] }: { series: Pick<Sample, 'at' | 'count' | 'speed'>[]; forecast?: number[] }) {
  const [hover, setHover] = useState<number | null>(null)
  if (series.length < 2) return <p className="empty">The chart starts once a few seconds of traffic have been measured.</p>
  const t0 = series[0].at
  const last = series[series.length - 1]
  const t1 = last.at + forecast.length * 1000
  const top = Math.max(4, Math.ceil(Math.max(...series.map((s) => s.count), ...forecast) / 4) * 4) // even, so the middle label is a whole vehicle
  const x = (t: number) => PAD.l + ((t - t0) / (t1 - t0)) * (W - PAD.l - PAD.r)
  const y = (v: number) => H - PAD.b - (v / top) * (H - PAD.t - PAD.b)
  const line = series.map((s, i) => `${i ? 'L' : 'M'}${x(s.at).toFixed(1)} ${y(s.count).toFixed(1)}`).join('')
  const next = `M${x(last.at)} ${y(last.count)}` + forecast.map((v, i) => `L${x(last.at + (i + 1) * 1000).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  const picked = hover === null ? null : series.reduce((a, b) => (Math.abs(x(b.at) - hover) < Math.abs(x(a.at) - hover) ? b : a))
  const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Vehicles in view, currently ${last.count}, peak ${Math.max(...series.map((s) => s.count))}`}
        onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setHover(((e.clientX - r.left) / r.width) * W) }}
        onPointerLeave={() => setHover(null)}>
        {[0, top / 2, top].map((v) => (
          <g key={v}><line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className="grid" /><text x={PAD.l - 6} y={y(v) + 4} textAnchor="end">{v}</text></g>
        ))}
        <path d={line} className="series" />
        {forecast.length > 0 && <path d={next} className="series projected" />}
        <text x={PAD.l} y={H - 5}>{time(t0)}</text>
        <text x={W - PAD.r} y={H - 5} textAnchor="end">{time(t1)}</text>
        {picked && <><line x1={x(picked.at)} x2={x(picked.at)} y1={PAD.t} y2={H - PAD.b} className="cursor" /><circle cx={x(picked.at)} cy={y(picked.count)} r="4" className="dot" /></>}
      </svg>
      <figcaption>
        {picked ? `${time(picked.at)}: ${picked.count} vehicles${picked.speed ? `, about ${Math.round(picked.speed)} km/h` : ''}`
          : forecast.length ? 'Dashed line: projection for the next 30 seconds' : 'Point at the chart to read values'}
      </figcaption>
    </figure>
  )
}

export function Bars({ rows, unit = '' }: { rows: [string, number][]; unit?: string }) {
  const max = Math.max(1, ...rows.map((r) => r[1]))
  return (
    <dl className="bars">
      {rows.map(([name, v]) => (
        <div key={name}><dt>{name}</dt><dd><span className="bar" style={{ inlineSize: `${(v / max) * 100}%` }} /><b>{v}{unit}</b></dd></div>
      ))}
    </dl>
  )
}
