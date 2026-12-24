import { useEffect, useState } from 'react'
import { api, type Report, type User } from '../api'
import { Bars, CountChart } from './charts'

export function Reports({ user, onSignIn, onSignedOut }: { user: User | null; onSignIn: () => void; onSignedOut: () => void }) {
  const [reports, setReports] = useState<Report[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (user) api.reports().then(setReports, (e: Error) => setError(e.message))
  }, [user])

  if (!user) return (
    <section className="page"><h1>Saved reports</h1><p>Sign in to keep a record of what you measured and come back to it later.</p>
      <button className="primary" onClick={onSignIn}>Sign in or create an account</button></section>
  )

  async function remove(id: number) {
    try { await api.deleteReport(id); setReports((r) => r?.filter((x) => x.id !== id) ?? null) } catch (e) { setError((e as Error).message) }
  }
  async function deleteAccount() {
    if (!confirm('Delete your account and every saved report? This cannot be undone.')) return
    try { await api.deleteAccount(); onSignedOut() } catch (e) { setError((e as Error).message) }
  }

  return (
    <section className="page">
      <h1>Saved reports</h1>
      {error && <p role="alert" className="error">{error}</p>}
      {!reports && !error && <p>Loading your reports</p>}
      {reports?.length === 0 && <p>Nothing saved yet. Open a camera, let it run for a minute, then choose “Save report”.</p>}
      {reports?.map((r) => (
        <article key={r.id} className="report">
          <header><h2>{r.camera}</h2><p>{new Date(r.created * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}, {r.data.minutes < 1 ? 'under a minute' : `${Math.round(r.data.minutes)} min`} measured</p></header>
          <div className="report-body">
            <CountChart series={r.data.series} />
            <div>
              <Bars rows={Object.entries(r.data.classes).filter(([, v]) => v > 0)} />
              <p>Peak {r.data.peak} in view, average {r.data.average.toFixed(1)}. {r.data.crossed} crossed the line. {r.data.speed ? `Typical speed about ${Math.round(r.data.speed)} km/h.` : ''}</p>
              {r.data.events.length > 0 && <p>{r.data.events.length} {r.data.events.length === 1 ? 'event' : 'events'}, latest: {r.data.events[0].text.toLowerCase()}.</p>}
            </div>
          </div>
          <button className="link" onClick={() => remove(r.id)}>Delete report</button>
        </article>
      ))}
      <footer className="account-footer"><p>Signed in as {user.email}</p><button className="link danger" onClick={deleteAccount}>Delete account</button></footer>
    </section>
  )
}
