import '@lazy/theme'
import { useLayoutEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowRight,
  Cloud,
  Smartphone,
  BookOpen,
  Eye,
  EyeOff,
  LogOut,
  Moon,
  Sun,
} from 'lucide-react'
import { Assistance } from './Assistance'
import { chooseTheme, useTheme } from './theme'
import { useLibrary } from './useLibrary'
import { chooseLocal, isLocal, locked, session, signIn } from './session'
import { messageFor } from './api'
import { Queue } from './Queue'
import { Settings } from './Settings'
import { Landscape } from './Landscape'
import './style.css'
import './mode.css'

function useAppearance() {
  const active = useTheme()
  const dark = active !== 'light'
  useLayoutEffect(() => {
    document.documentElement.dataset.palette = active
    document.documentElement.dataset.lazyTheme = dark ? 'dark' : 'light'
    document
      .querySelector('meta[name=theme-color]')
      ?.setAttribute(
        'content',
        getComputedStyle(document.documentElement).backgroundColor,
      )
  }, [active, dark])
  const Icon = dark ? Sun : Moon
  return (
    <button
      className="lazy-button lazy-button--icon"
      aria-label="Dark mode"
      aria-pressed={dark}
      onClick={() => chooseTheme('toggle')}
    >
      <Icon aria-hidden="true" />
    </button>
  )
}

type Refresh = () => Promise<void>

function Setup({ refresh }: { refresh: Refresh }) {
  const [cloud, setCloud] = useState(!!session())
  if (cloud) return <SignIn refresh={refresh} back={() => setCloud(false)} />
  return (
    <main className="sign-in">
      <Landscape />
      <h1>Where should we keep your library?</h1>
      <p>Read and save offline either way.</p>
      <div className="modes">
        <button className="lazy-button" aria-label="Local" aria-describedby="local-summary"
          onClick={() => {
            if (locked()) chooseLocal()
            void refresh()
          }}>
          <Smartphone aria-hidden="true" />
          <span>Local<small id="local-summary">Only on this device. No account needed.</small></span>
        </button>
        <button className="lazy-button" aria-label="Cloud" aria-describedby="cloud-summary"
          onClick={() => setCloud(true)}>
          <Cloud aria-hidden="true" />
          <span>Cloud<small id="cloud-summary">Sign in to sync across devices and connect your tools.</small></span>
        </button>
      </div>
      <Assistance />
    </main>
  )
}

function SignIn({ refresh, back }: { refresh: Refresh, back: () => void }) {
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
      <p>{navigator.onLine ? 'Sign in to your Cloud library.' : 'Connect to the internet to sign in.'}</p>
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
        <button type="button" className="lazy-button lazy-button--text" disabled={busy} onClick={back}>Back</button>
      </form>
    </main>
  )
}

function App() {
  const appearance = useAppearance()
  const [renew, setRenew] = useState(false)
  const { library, error, offline, paused, copies, refresh, signOut } = useLibrary()

  if (paused && renew) return <SignIn refresh={async () => {
    await refresh()
    setRenew(false)
  }} back={() => setRenew(false)} />

  return (
    <>
      <header className="lazy-header">
        <div className="lazy-wordmark">
          <BookOpen aria-hidden="true" />
          lazy-read<span>.</span>
        </div>
        <div className="actions">
          {appearance}
          {library && <Settings refresh={refresh} />}
          {library && !isLocal() && (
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
      {paused && (
        <div role="status" className="alert">
          <p>Sync paused. Your library is still available on this device.</p>
          <button className="lazy-button" onClick={() => setRenew(true)}>Sign in again</button>
        </div>
      )}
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
          local={isLocal()}
          appearance={appearance}
          articles={library.articles}
          undo={library.undo}
          offline={offline}
          copies={copies}
          refresh={refresh}
        />
      ) : (
        <Setup refresh={refresh} />
      )}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
