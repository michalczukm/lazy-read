import { useState } from 'react'
import { Link2, Plus } from 'lucide-react'
import { messageFor } from './api'
import { saveLink } from './library'

export function SaveArticle({ hidden, refresh }: { hidden: boolean, refresh: () => Promise<void> }) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)

  async function save() {
    setBusy(true)
    setSaved(false)
    setError('')
    try {
      await saveLink(draft.trim())
      setDraft('')
      setSaved(true)
      await refresh()
    } catch (error) {
      setError(error instanceof DOMException
        ? 'Could not save on this device. Check your storage and try again.'
        : messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form hidden={hidden} className="lazy-field-group composer" onSubmit={event => {
      event.preventDefault()
      void save()
    }}>
      <label className="lazy-label" htmlFor="draft">Article URL</label>
      <div className="entry">
        <div className="field">
          <Link2 aria-hidden="true" size={20} />
          <input className="lazy-field" id="draft" type="url" required disabled={busy}
            autoCapitalize="none" spellCheck={false} autoComplete="off" placeholder="Paste a link"
            aria-invalid={!!error} aria-describedby={error ? 'save-error' : undefined}
            value={draft} onChange={event => {
              setDraft(event.target.value)
              setError('')
              setSaved(false)
            }} />
        </div>
        <button className="lazy-button lazy-button--primary" disabled={busy}>
          <Plus aria-hidden="true" size={20} /> {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
      {error && <p id="save-error" role="alert" className="lazy-error">{error}</p>}
      <span className="lazy-sr-only" role="status">{saved && 'Saved'}</span>
    </form>
  )
}
