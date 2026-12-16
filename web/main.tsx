import '@lazy/theme'
import { useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowRight,
  BookOpen,
  Eye,
  EyeOff,
  LogOut,
  Moon,
  Sun,
} from 'lucide-react'
import type { Library } from '../shared'
import { api, ApiError, messageFor } from './api'
import { Queue } from './Queue'
import { Settings } from './Settings'
import { Landscape } from './Landscape'
import './style.css'

function useAppearance() {
  const [dark, setDark] = useState(
    () => localStorage.getItem('appearance') === 'dark',
  )
  useEffect(() => {
    document.documentElement.dataset.lazyTheme = dark ? 'dark' : 'light'
    document
      .querySelector('meta[name=theme-color]')
      ?.setAttribute(
        'content',
        getComputedStyle(document.documentElement).backgroundColor,
      )
  }, [dark])
  const Icon = dark ? Sun : Moon
  return (
    <button
      className="lazy-button lazy-button--icon"
      aria-label="Dark mode"
      aria-pressed={dark}
      onClick={() => {
        localStorage.setItem('appearance', dark ? 'light' : 'dark')
        setDark(!dark)
      }}
    >
      <Icon aria-hidden="true" />
    </button>
  )
}

function SignIn({ refresh }: { refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [visible, setVisible] = useState(false)
  const Icon = visible ? EyeOff : Eye

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get('password')
    setError('')
    setBusy(true)
    try {
      await api('login', { password })
      await refresh()
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="sign-in">
      <Landscape />
      <h1>Welcome back</h1>
      <p>Sign in to your private reading queue.</p>
      <form className="lazy-field-group" onSubmit={submit}>
        <label className="lazy-label" htmlFor="password">
          Password
        </label>
        <div className="field">
          <input
            required
            className="lazy-field"
            type={visible ? 'text' : 'password'}
            id="password"
            name="password"
            autoComplete="current-password"
            aria-invalid={!!error}
            aria-describedby={error ? 'login-error' : undefined}
            onChange={() => setError('')}
          />
          <button
            type="button"
            className="lazy-button lazy-button--icon"
            aria-label={visible ? 'Hide password' : 'Show password'}
            onClick={() => setVisible(!visible)}
          >
            <Icon aria-hidden="true" />
          </button>
        </div>
        {error && (
          <p id="login-error" className="lazy-error" role="alert">
            {error}
          </p>
        )}
        <button className="lazy-button lazy-button--primary" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}{' '}
          <ArrowRight size={20} aria-hidden="true" />
        </button>
      </form>
    </main>
  )
}

function App() {
  const appearance = useAppearance()
  const [library, setLibrary] = useState<Library | null>()
  const [error, setError] = useState('')
  const [signingOut, setSigningOut] = useState(false)

  function clear() {
    setLibrary(null)
    setError('')
  }

  async function refresh() {
    setError('')
    try {
      const current = await api<Library>('library')
      setLibrary(current.expiresAt > Date.now() ? current : null)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) clear()
      else setError(messageFor(error))
    }
  }

  async function signOut() {
    setSigningOut(true)
    try {
      await api('logout', {})
      clear()
      localStorage.setItem('signedOut', String(Date.now()))
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) clear()
      else setError('Could not sign out. ' + messageFor(error))
    } finally {
      setSigningOut(false)
    }
  }

  useEffect(() => {
    void refresh()
  }, [])
  useEffect(() => {
    if (!library) return
    const expiresAt = library.expiresAt
    let timeout: number
    function check() {
      window.clearTimeout(timeout)
      const left = expiresAt - Date.now()
      if (left <= 0) clear()
      else timeout = window.setTimeout(check, Math.min(left, 2_147_483_647))
    }
    function onStorage(event: StorageEvent) {
      if (event.key === 'signedOut') clear()
    }
    check()
    window.addEventListener('storage', onStorage)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timeout)
      window.removeEventListener('storage', onStorage)
      document.removeEventListener('visibilitychange', check)
    }
  }, [library])

  return (
    <>
      <header className="lazy-header">
        <div className="lazy-wordmark">
          <BookOpen aria-hidden="true" />
          lazy-read<span>.</span>
        </div>
        <div className="actions">
          {appearance}
          {library && <Settings signedOut={clear} />}
          {library && (
            <button
              className="lazy-button sign-out"
              disabled={signingOut}
              onClick={signOut}
            >
              <LogOut size={18} aria-hidden="true" />
              Sign out
            </button>
          )}
        </div>
      </header>
      {error && (
        <div role="alert" className="alert">
          <p className="lazy-error">{error}</p>
          <button className="lazy-button" onClick={refresh}>
            Refresh
          </button>
        </div>
      )}
      {library === undefined ? (
        !error && <main role="status">Opening library…</main>
      ) : library ? (
        <Queue
          appearance={appearance}
          articles={library.articles}
          refresh={refresh}
          signedOut={clear}
        />
      ) : (
        <SignIn refresh={refresh} />
      )}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
