import { useState } from 'react'
import { ClipboardPaste, Link2, Plus } from 'lucide-react'
import { messageFor } from './api'
import { saveLink, saveText } from './library'

export function SaveArticle({ hidden, refresh }: { hidden: boolean, refresh: () => Promise<void> }) {
  const [text, setText] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)

  function update(value: string) {
    setDraft(value)
    setError('')
    setSaved(false)
  }

  async function save(paste: boolean) {
    setBusy(true)
    setSaved(false)
    setError('')
    try {
      let value = draft.trim()
      let plain = text
      if (paste) {
        try {
          value = (await navigator.clipboard.readText()).trim()
        } catch {
          setError('Clipboard unavailable. Please paste manually below.')
          return
        }
        plain = !/^https?:\/\/\S+$/i.test(value)
      }
      if (!value) {
        setError('Paste a link or some text first.')
        return
      }
      if (plain) await saveText(value)
      else await saveLink(value)
      setDraft('')
      setText(false)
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

  const field = {
    value: draft,
    className: 'lazy-field',
    required: true,
    disabled: busy,
    'aria-invalid': !!error,
    'aria-describedby': error ? 'save-error' : undefined,
    autoComplete: 'off',
  }
  return (
    <form hidden={hidden} className="lazy-field-group composer" onSubmit={event => {
      event.preventDefault()
      void save(false)
    }}>
      <div className="capture-options">
        <label className="lazy-label" htmlFor="draft">{text ? 'Article text' : 'Article URL'}</label>
        <button type="button" className="lazy-button lazy-button--text" disabled={busy}
          onClick={() => {
            setText(!text)
            update(draft)
          }}>{text ? 'Link' : 'Plain text'}</button>
        <button type="button" className="lazy-button paste" disabled={busy || !!draft}
          onClick={() => save(true)}>
          <ClipboardPaste size={17} aria-hidden="true" /> Paste &amp; Save
        </button>
      </div>
      <div className={text ? 'text-entry' : 'entry'}>
        {text ? (
          <textarea {...field} id="draft" rows={5} placeholder="The first line becomes the title"
            onChange={event => update(event.target.value)} />
        ) : (
          <div className="field">
            <Link2 aria-hidden="true" size={20} />
            <input {...field} id="draft" type="url" autoCapitalize="none" spellCheck={false}
              placeholder="Paste a link" onChange={event => update(event.target.value)} />
          </div>
        )}
        <button className="lazy-button lazy-button--primary" disabled={busy}>
          <Plus aria-hidden="true" size={20} /> {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
      {error && <p id="save-error" role="alert" className="lazy-error">{error}</p>}
      <span className="lazy-sr-only" role="status">{saved && 'Saved'}</span>
    </form>
  )
}
