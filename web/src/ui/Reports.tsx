import { useState } from 'react'
import { deleteReport, loadReports } from '../reports'
import { Bars, CountChart } from './charts'

export function Reports() {
  const [reports, setReports] = useState(loadReports)
  return (
    <section className="page">
      <h1>Saved reports</h1>
      <p>{reports.length ? 'Kept in this browser only. Clearing your browsing data removes them.' : 'Nothing saved yet. Open a camera, let it run for a minute, then choose “Save report”.'}</p>
      {reports.map((r) => (
        <article key={r.id} className="report">
          <header><h2>{r.camera}</h2><p>{new Date(r.data.savedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}, {r.data.minutes < 1 ? 'under a minute' : `${Math.round(r.data.minutes)} min`} measured</p></header>
          <div className="report-body">
            <CountChart series={r.data.series} />
            <div>
              <Bars rows={Object.entries(r.data.classes).filter(([, v]) => v > 0)} />
              <p>Peak {r.data.peak} in view, average {r.data.average.toFixed(1)}. {r.data.crossed} crossed the line. {r.data.speed ? `Typical speed about ${Math.round(r.data.speed)} km/h.` : ''}</p>
              {r.data.events.length > 0 && <p>{r.data.events.length} {r.data.events.length === 1 ? 'event' : 'events'}, latest: {r.data.events[0].text.toLowerCase()}.</p>}
            </div>
          </div>
          <button className="link" onClick={() => setReports(deleteReport(r.id))}>Delete report</button>
        </article>
      ))}
    </section>
  )
}
