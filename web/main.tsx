import '@lazy/theme'
import { useLayoutEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowRight,
  Cloud,
  Smartphone,
  BookOpen,
  LogOut,
  Moon,
  Sun,
} from 'lucide-react'
import { Assistance } from './Assistance'
import { chooseTheme, detachTheme, useTheme } from './theme'
import { useLibrary } from './useLibrary'
import { isLocal, legacyCloud, locked, session, signIn } from './session'
import { finishLogin } from './login'
import { updateLibrary } from './offline'
import { account, messageFor } from './api'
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
  const [error, setError] = useState('')

  async function chooseLocal() {
    try {
      if (locked()) await updateLibrary(device => { device.expiresAt = 0 }, 'local')
    } catch {
      if (locked()) setError('Could not open Local. Check your device storage and try again.')
    }
    await refresh()
  }

  if (cloud) return <SignIn back={() => setCloud(false)} />
  return (
    <main className="sign-in">
      <Landscape />
      <h1>Where should we keep your library?</h1>
      <p>Read and save offline either way.</p>
      <div className="modes">
        <button className="lazy-button" aria-label="Local" aria-describedby="local-summary"
          onClick={chooseLocal}>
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
      {error && <p className="lazy-error" role="alert">{error}</p>}
    </main>
  )
}

function SignIn({ back }: { back: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await signIn()
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="sign-in">
      <Landscape />
      <h1>{account() ? 'Resume syncing' : 'Open your Cloud library'}</h1>
      <p>{account() ? <>Sign in as <bdi>{account()?.email}</bdi> to sync your changes.</>
        : 'Use Google or your email and password on the WorkOS sign-in page.'}</p>
      <form className="lazy-field-group" onSubmit={submit}>
        {error && <p className="lazy-error" role="alert">{error}</p>}
        <button className="lazy-button lazy-button--primary" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={20} aria-hidden="true" />
        </button>
        <button type="button" className="lazy-button lazy-button--text" disabled={busy} onClick={back}>Back</button>
      </form>
    </main>
  )
}

function App({ loginError }: { loginError?: string }) {
  const appearance = useAppearance()
  const [renew, setRenew] = useState(false)
  const [notice, setNotice] = useState(loginError)
  const { library, error, offline, paused, copies, refresh, signOut } = useLibrary()

  async function keepLocal() {
    try {
      await updateLibrary(device => {
        if (!legacyCloud()) throw new DOMException('Session changed.', 'AbortError')
        device.expiresAt = 0
        device.outbox = []
      }, 'local')
      detachTheme()
      await refresh()
    } catch (error) {
      setNotice(messageFor(error))
    }
  }

  if (paused && renew) return <SignIn back={() => setRenew(false)} />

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
      {notice && <div role="alert" className="alert">
        <p>{notice}</p>
        <button className="lazy-button" onClick={() => setNotice(undefined)}>Dismiss</button>
      </div>}
      {legacyCloud() ? (
        <div role="status" className="alert">
          <p>Cloud now uses individual accounts. Keep these articles in Local to back them up or transfer them.</p>
          <button className="lazy-button" onClick={keepLocal}>Keep local copy</button>
        </div>
      ) : paused && (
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

const root = createRoot(document.getElementById('root')!)
void finishLogin().then(loginError => root.render(<App loginError={loginError} />))
