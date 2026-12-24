import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, type User } from '../api'

export function AccountDialog({ reason, onDone, onClose }: { reason?: string; onDone: (u: User) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState<'login' | 'signup'>('signup')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { ref.current?.showModal() }, [])

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    setBusy(true)
    setError('')
    try {
      onDone(mode === 'signup'
        ? await api.signup({ name: f.name, email: f.email, password: f.password })
        : await api.login({ email: f.email, password: f.password }))
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  const signup = mode === 'signup'
  return (
    <dialog ref={ref} className="account" onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current?.close() }}>
      <form onSubmit={submit}>
        <h2>{signup ? 'Create an account' : 'Sign in'}</h2>
        <p>{reason ?? 'An account keeps your saved reports. The live cameras work without one.'}</p>
        {signup && <label>Name<input name="name" required maxLength={60} autoComplete="name" /></label>}
        <label>Email<input name="email" type="email" required maxLength={254} autoComplete="email" /></label>
        <label>Password
          <input name="password" type="password" required minLength={signup ? 10 : 1} maxLength={128} autoComplete={signup ? 'new-password' : 'current-password'} />
          {signup && <small>At least 10 characters</small>}
        </label>
        {error && <p role="alert" className="error">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'One moment' : signup ? 'Create account' : 'Sign in'}</button>
        <div className="row">
          <button type="button" className="link" onClick={() => { setMode(signup ? 'login' : 'signup'); setError('') }}>
            {signup ? 'I already have an account' : 'Create an account instead'}
          </button>
          <button type="button" className="link" onClick={() => ref.current?.close()}>Cancel</button>
        </div>
      </form>
    </dialog>
  )
}
