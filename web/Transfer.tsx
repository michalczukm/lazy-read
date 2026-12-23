import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Cloud } from 'lucide-react'
import { api, ApiError, messageFor } from './api'
import { canSync, finishSignOut, isLocal } from './session'
import { articleName } from './ArticleActions'
import { disconnect, excerpt, preview, transfer, type Choices, type Preview } from './transfer'

type Props = { refresh: () => Promise<void> }

export function Transfer({ refresh }: Props) {
  return isLocal() ? <Connect refresh={refresh} /> : <Disconnect refresh={refresh} />
}

function Connect({ refresh }: Props) {
  const [open, setOpen] = useState(false)
  const [summary, setSummary] = useState<Preview>()
  const [choices, setChoices] = useState<Choices>({})
  const conflicts = summary?.items.filter(item => item.conflict) ?? []
  const skipping = conflicts.filter(item => item.deleted && choices[item.device.id] === 'cloud').length
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const signedIn = useRef(false)
  const closed = useRef(false)

  async function cancel() {
    closed.current = true
    if (signedIn.current && isLocal()) {
      signedIn.current = false
      await api('logout', {}, true).catch(() => {})
    }
    setOpen(false)
    setSummary(undefined)
    setError('')
  }

  useEffect(() => () => { void cancel() }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get('password')
    setError('')
    setBusy(true)
    try {
      if (!signedIn.current) {
        await finishSignOut()
        if (closed.current || !isLocal()) return
        await api('login', { password })
        localStorage.removeItem('pendingLogout')
        signedIn.current = true
        if (closed.current) return await cancel()
      }
      if (!summary) {
        setChoices({})
        setSummary(await preview())
      } else {
        await transfer(summary, choices, () => !closed.current && isLocal())
        await refresh()
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) signedIn.current = false
      setError(messageFor(error))
      setSummary(undefined)
    } finally {
      setBusy(false)
    }
  }

  if (!open) return (
    <button className="lazy-button" onClick={() => { closed.current = false; setOpen(true) }}>
      <Cloud size={18} aria-hidden="true" /> Enable cloud sync
    </button>
  )

  return (
    <form className="lazy-field-group" onSubmit={submit}>
      {summary ? <>
        <h3 className="lazy-title">Transfer preview</h3>
        <p>{summary.local.articles.length} on this device · {summary.cloud.articles.length} in Cloud</p>
        <p>{summary.additions - skipping} to add to Cloud · {summary.matches} {summary.matches === 1 ? 'match' : 'matches'}</p>
        {conflicts.map(({ device, remote, changed, deleted, copy, other }) => (
          <fieldset key={device.id} className="transfer-choice">
            <legend>{deleted ? 'Deleted in Cloud' : changed ? 'Different content' : 'Different location'}</legend>
            {(['device', 'cloud'] as const).map(value => {
              const article = value === 'device' ? device : remote
              return (
                <label key={value}>
                  <input type="radio" name={device.id} value={value}
                    onChange={() => setChoices({ ...choices, [device.id]: value })} />
                  {article ? <span>
                    {deleted ? 'Keep as new' : value === 'device' ? 'This device' : 'Cloud'} · {article.archived ? 'Archive' : 'Inbox'}
                    <br /><strong>{articleName(article)}</strong>
                    {changed && <small><br />{value === 'device' ? excerpt(copy, other) : excerpt(other, copy)}</small>}
                  </span> : <span>Remove from this device too</span>}
                </label>
              )
            })}
          </fieldset>
        ))}
        <p>Cloud syncs links, reading progress, themes and existing notes. Web articles and images stay on this device.</p>
        <p>Your Up next order comes first.</p>
      </> : !signedIn.current && <>
        <p>Sign in to preview your Cloud library. Nothing uploads until you confirm.</p>
        <label className="lazy-label" htmlFor="transfer-password">Password</label>
        <input required id="transfer-password" className="lazy-field" name="password"
          type="password" autoComplete="current-password" aria-invalid={!!error}
          aria-describedby={error ? 'transfer-error' : undefined} onChange={() => setError('')} />
      </>}
      {error && <p className="lazy-error" id="transfer-error" role="alert">{error}</p>}
      <button type="submit" className="lazy-button lazy-button--primary"
        disabled={busy || !navigator.onLine || conflicts.some(item => !choices[item.device.id])}>
        {summary ? (busy ? 'Transferring…' : 'Transfer and sync') : (busy ? 'Checking…' : 'Preview transfer')}
      </button>
      <button type="button" className="lazy-button" onClick={cancel} disabled={busy}>Cancel</button>
    </form>
  )
}

function Disconnect({ refresh }: Props) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function stop() {
    setBusy(true)
    setError('')
    try {
      await disconnect()
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setBusy(false)
      await refresh()
    }
  }

  if (!confirm) return (
    <button className="lazy-button" disabled={!canSync()} onClick={() => setConfirm(true)}>
      Stop syncing on this device
    </button>
  )
  return (
    <div className="lazy-field-group">
      <p>Sync one last time and keep your links, downloads and notes here. Future changes will stay on this device.</p>
      <p>Your Cloud library, MCP clients and Shortcut will stay active.</p>
      {error && <p className="lazy-error" role="alert">{error}</p>}
      <button className="lazy-button lazy-button--primary" disabled={!canSync() || busy} onClick={stop}>
        {busy ? 'Checking downloads…' : 'Keep local copy'}
      </button>
      <button className="lazy-button" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
    </div>
  )
}
