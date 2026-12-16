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
import { useLibrary } from './useLibrary'
import { signIn } from './session'
import { messageFor } from './api'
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
      await signIn(password)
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
      <p>{navigator.onLine ? 'Sign in to your private reading queue.' : 'Connect to the internet to sign in.'}</p>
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
  const { library, error, offline, copies, refresh, signOut, clear } = useLibrary()

  return (
    <>
      <header className="lazy-header">
        <div className="lazy-wordmark">
          <BookOpen aria-hidden="true" />
          lazy-read<span>.</span>
        </div>
        <div className="actions">
          {appearance}
          {library && !offline && <Settings signedOut={clear} />}
          {library && (
            <button
              className="lazy-button sign-out"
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
          offline={offline}
          copies={copies}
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
