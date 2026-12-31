import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Cloud } from 'lucide-react'
import { api, ApiError, messageFor, previewAccount, setPreviewAccount } from './api'
import { canSync, finishSignOut, isLocal, signIn } from './session'
import { articleName } from './ArticleActions'
import { disconnect, excerpt, preview, transfer, type Choices, type Preview } from './transfer'

type Props = { refresh: () => Promise<void> }

export function Transfer({ refresh }: Props) {
  return isLocal() ? <Connect refresh={refresh} /> : <Disconnect refresh={refresh} />
}

function Connect({ refresh }: Props) {
  const [open, setOpen] = useState(!!previewAccount())
  const [summary, setSummary] = useState<Preview>()
  const [choices, setChoices] = useState<Choices>({})
  const conflicts = summary?.items.filter(item => item.conflict) ?? []
  const skipping = conflicts.filter(item => item.deleted && choices[item.device.id] === 'cloud').length
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const closed = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (!summary) return
    heading.current?.focus()
    heading.current?.scrollIntoView({ block: 'start' })
  }, [summary])

  function cancel() {
    closed.current = true
    const preview = previewAccount()
    if (preview && isLocal()) {
      try {
        localStorage.setItem('pendingLogout', preview.readerId)
        void finishSignOut()
      } catch {
        void api('logout', {}, true).catch(() => {})
      }
    }
    setPreviewAccount()
    setOpen(false)
    setSummary(undefined)
    setError('')
  }

  useEffect(() => {
    if (previewAccount()) void submit()
    return cancel
  }, [])

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (!previewAccount()) return await signIn(true)
      if (!summary) {
        setChoices({})
        const next = await preview()
        if (!closed.current) setSummary(next)
      } else {
        await transfer(summary, choices, () => !closed.current && isLocal())
        setPreviewAccount()
        await refresh()
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setPreviewAccount()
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
        <h3 className="lazy-title" ref={heading} tabIndex={-1}>Transfer preview</h3>
        <p>Sync with <strong><bdi>{summary.account.email}</bdi></strong></p>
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
      </> : !previewAccount() && (
        <p>Sign in with Google or email to preview your Cloud library. Nothing uploads until you confirm.</p>
      )}
      {error && <p className="lazy-error" id="transfer-error" role="alert">{error}</p>}
      <button type="submit" className="lazy-button lazy-button--primary"
        disabled={busy || !navigator.onLine || conflicts.some(item => !choices[item.device.id])}>
        {summary ? (busy ? 'Transferring…' : 'Transfer and sync') : (busy ? 'Checking…' : previewAccount() ? 'Preview transfer' : 'Sign in to preview')}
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
