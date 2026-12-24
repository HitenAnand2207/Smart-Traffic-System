import { useCallback, useEffect, useRef, useState } from 'react'
import { api, toReport, type User } from './api'
import { bestCamera, CAMERAS, CITIES, describe, isDay, toSource, type Camera } from './cameras'
import type { Snapshot } from './engine/analytics'
import { Monitor, type Layers, type Status } from './engine/monitor'
import { About } from './ui/About'
import { AccountDialog } from './ui/AccountDialog'
import { Bars, CountChart } from './ui/charts'
import { Reports } from './ui/Reports'

type Page = 'live' | 'reports' | 'about'
type Own = { id: 'webcam' | 'file'; name: string }

const flow = (s: Snapshot) => (s.count === 0 ? 'Empty road' : s.congestion < 0.25 ? 'Flowing' : s.congestion < 0.5 ? 'Busy' : s.congestion < 0.75 ? 'Slow' : 'Jammed')
const localTime = (tz: string) => new Date().toLocaleTimeString([], { timeZone: tz, hour: '2-digit', minute: '2-digit' })

function download(name: string, text: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  a.download = name
  a.click()
  URL.revokeObjectURL(a.href)
}

export function App() {
  const [page, setPage] = useState<Page>('live')
  const [user, setUser] = useState<User | null>(null)
  const [dialog, setDialog] = useState<{ reason?: string; then?: () => void } | null>(null)
  const [current, setCurrent] = useState<Camera | Own>(() => bestCamera())
  const [offline, setOffline] = useState<ReadonlySet<string>>(new Set())
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [layers, setLayers] = useState<Layers>({ boxes: true, trails: true, heat: false, line: true })
  const [notice, setNotice] = useState('')
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const monitor = useRef<Monitor | null>(null)
  const fileUrl = useRef('')
  const chosen = useRef(false) // the visitor picked this camera, so don't swap it silently

  useEffect(() => { api.me().then(setUser, () => { /* no backend: the demo still works */ }) }, [])

  useEffect(() => {
    const m = new Monitor(video.current!, canvas.current!, (s, st) => { setSnap(s); setStatus(st) })
    monitor.current = m
    m.open(toSource(bestCamera()))
    return () => m.destroy()
  }, [])

  useEffect(() => { if (monitor.current) monitor.current.layers = layers }, [layers])

  const pick = useCallback((c: Camera) => {
    setCurrent(c)
    setNotice('')
    monitor.current?.open(toSource(c))
  }, [])

  // A dead camera should never be the first thing someone sees.
  useEffect(() => {
    if (status?.feed !== 'failed' || !('city' in current) || offline.has(current.id)) return
    const down = new Set(offline).add(current.id)
    setOffline(down)
    if (!chosen.current) pick(bestCamera(new Date(), down))
  }, [status?.feed, current, offline, pick])

  const choose = (c: Camera) => {
    chosen.current = true
    setOffline((o) => { const n = new Set(o); n.delete(c.id); return n })
    pick(c)
    stage.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  async function useWebcam() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } })
      chosen.current = true
      setNotice('')
      setCurrent({ id: 'webcam', name: 'Your camera' })
      monitor.current?.open({ kind: 'webcam', stream })
    } catch {
      setNotice('Your camera is blocked or missing. Allow camera access in the address bar, then try again.')
    }
  }

  function useFile(file?: File) {
    if (!file) return
    URL.revokeObjectURL(fileUrl.current)
    fileUrl.current = URL.createObjectURL(file)
    chosen.current = true
    setNotice('')
    setCurrent({ id: 'file', name: file.name })
    monitor.current?.open({ kind: 'file', url: fileUrl.current })
  }

  async function save() {
    if (!snap) return
    const data = toReport(snap) // freeze now: the feed keeps moving while they sign up
    const send = async () => {
      try { await api.saveReport(current.name.slice(0, 120), data); setNotice('Report saved. Find it under Saved reports.') } catch (e) { setNotice((e as Error).message) }
    }
    if (user) await send()
    else setDialog({ reason: 'Create an account to save this report. It has been captured and will be saved as soon as you’re in.', then: send })
  }

  const exportCsv = () => snap && download('traffic.csv', 'time,vehicles,speed_kmh,congestion\n' + snap.series.map((s) => `${new Date(s.at).toISOString()},${s.count},${s.speed.toFixed(1)},${s.congestion.toFixed(2)}`).join('\n'))

  const cam = 'city' in current ? current : null
  const still = cam?.kind === 'still'
  const ready = status?.model === 'ready' && status.feed === 'playing'
  const measuring = ready && !!snap?.series.length
  const night = cam && cam.kind !== 'recording' && !isDay(cam)
  const enough = (snap?.series.length ?? 0) >= 5

  return (
    <>
      <header className="gantry">
        <a className="brand" href="/" aria-label="Smart Traffic, home">Smart Traffic</a>
        <nav aria-label="Main">
          {([['live', 'Live cameras'], ['reports', 'Saved reports'], ['about', 'How it works']] as const).map(([id, label]) => (
            <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}>{label}</button>
          ))}
        </nav>
        {user
          ? <div className="who"><span>{user.name}</span><button onClick={() => api.logout().then(() => setUser(null), (e: Error) => setNotice(e.message))}>Sign out</button></div>
          : <button className="who" onClick={() => setDialog({})}>Sign in</button>}
      </header>

      <main hidden={page !== 'live'}>
        <div className="watch">
          <div className="stage" ref={stage}>
            <video ref={video} crossOrigin="anonymous" muted playsInline hidden={still} aria-label={`Traffic video: ${current.name}`} />
            <canvas ref={canvas} />
            <div className="plate">
              <h1>{current.name}</h1>
              <p>{cam ? (cam.kind === 'recording' ? 'London' : `${cam.city}, ${localTime(cam.tz)}`) : 'Stays on your device'}</p>
            </div>
            {!ready && (
              <div className="wait" role="status">
                {status?.model === 'failed' ? <p>The detector couldn’t start in this browser. Try a current version of Chrome, Edge, Firefox or Safari.</p>
                  : status?.feed === 'failed' ? <p>{status.error} Pick another camera below.</p>
                  : status?.model === 'loading' ? <><p>Loading the vehicle detector, {Math.round((status.progress ?? 0) * 100)}%</p><progress value={status.progress} /></>
                  : <p>Connecting to {current.name}</p>}
              </div>
            )}
          </div>

          <aside className="readings" aria-label="Measurements">
            <div className="sign">
              <p className="big">{measuring ? snap.count : '–'}</p>
              <p>vehicles in view</p>
              <p className="flow">{measuring ? flow(snap) : 'Waiting'}</p>
            </div>
            {still ? <p className="hint">Speed and direction need video. This camera publishes still images.</p> : (
              <dl className="facts">
                <div><dt>{cam?.focal ? 'Typical speed' : 'Rough speed, uncalibrated'}</dt><dd>{snap && snap.speed >= 6 ? `${cam?.focal ? '' : '~'}${Math.round(snap.speed / 5) * 5} km/h` : '–'}</dd></div>
                <div><dt>Crossed the line, down</dt><dd>{snap?.crossedDown ?? 0}</dd></div>
                <div><dt>Crossed the line, up</dt><dd>{snap?.crossedUp ?? 0}</dd></div>
              </dl>
            )}
            <h2>Events</h2>
            <ul className="events" aria-live="polite">
              {snap?.events.slice(0, 4).map((e) => <li key={e.key} className={e.kind}>{e.text}<time>{new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></li>)}
              {!snap?.events.length && <li className="none">Nothing unusual seen</li>}
            </ul>
          </aside>
        </div>

        <div className="controls">
          <fieldset><legend>Show</legend>
            {([['boxes', 'Vehicles'], ['trails', 'Trails'], ['heat', 'Busy areas'], ['line', 'Counting line']] as const).map(([k, label]) => (
              <label key={k}><input type="checkbox" checked={layers[k]} onChange={(e) => setLayers({ ...layers, [k]: e.target.checked })} />{label}</label>
            ))}
          </fieldset>
          <div className="actions">
            <button onClick={exportCsv} disabled={!enough}>Download CSV</button>
            <button className="primary" onClick={save} disabled={!enough}>Save report</button>
          </div>
        </div>

        <p className="state" role="status">
          {notice || (cam
            ? `${describe[cam.kind]}.${night ? ' It’s dark there, so expect fewer detections.' : ''}${status?.replaying ? ' Replaying, so totals are paused.' : ''}${cam.kind === 'recording' && !chosen.current ? ' It’s night at the live video cameras right now, or they’re offline.' : ''}`
            : 'Analysed on this computer. Nothing is uploaded.')}
          {!notice && !still && layers.line && ' Drag the ends of the yellow line to count a different lane.'}
          {ready && !still && status && <span> {status.perSecond.toFixed(0)} detections a second on {status.backend}, {Math.round(status.ms)} ms each.</span>}
        </p>

        <section className="picker" aria-label="Choose a camera">
          {CITIES.map((city) => {
            const list = CAMERAS.filter((c) => c.city === city)
            return (
              <div key={city}>
                <h2>{city}{city !== 'Recorded' && <span> {localTime(list[0].tz)}, {isDay(list[0]) ? 'daylight' : 'dark'}</span>}</h2>
                <div className="cams">
                  {list.map((c) => (
                    <button key={c.id} aria-pressed={current.id === c.id} onClick={() => choose(c)}>
                      {c.thumb
                        ? <img src={c.thumb} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden' }} />
                        : <video src={`${c.url}#t=1`} preload="metadata" muted playsInline />}
                      <span>{c.name}{offline.has(c.id) && <em> offline</em>}</span>
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
          <div>
            <h2>Your own</h2>
            <div className="own">
              <button onClick={useWebcam} aria-pressed={current.id === 'webcam'}>Use my camera</button>
              <label className="filebtn">Open a video<input type="file" accept="video/*" onChange={(e) => { useFile(e.target.files?.[0]); e.target.value = '' }} /></label>
            </div>
          </div>
        </section>

        {snap && (
          <section className="detail">
            <div><h2>Vehicles in view</h2><CountChart series={snap.series} forecast={still ? [] : snap.forecast} /></div>
            <div><h2>{still ? 'In this image' : 'Seen so far'}</h2><Bars rows={Object.entries(snap.classes)} /></div>
          </section>
        )}
      </main>

      {page === 'reports' && <main><Reports user={user} onSignIn={() => setDialog({})} onSignedOut={() => { setUser(null); setPage('live') }} /></main>}
      {page === 'about' && <main><About /></main>}

      {dialog && <AccountDialog reason={dialog.reason} onClose={() => setDialog(null)} onDone={(u) => { setUser(u); setDialog(null); dialog.then?.() }} />}
    </>
  )
}
