import { useEffect, useRef, useState } from 'react'
import { Copy, KeyRound, Settings as Gear, Share, X } from 'lucide-react'
import { api, ApiError, messageFor } from './api'
import './settings.css'

type Props = { signedOut: () => void }

export function Settings({ signedOut }: Props) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        className="lazy-button lazy-button--icon"
        aria-label="Settings"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Gear aria-hidden="true" />
      </button>
      {open && <ShortcutSettings signedOut={signedOut} close={() => setOpen(false)} />}
    </>
  )
}

function ShortcutSettings({ signedOut, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [active, setActive] = useState<boolean>()
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')

  async function update(action: 'status' | 'create' | 'revoke') {
    setBusy(true)
    setError('')
    try {
      if (action === 'status') {
        setActive((await api<{ active: boolean }>('shortcut/key')).active)
      } else if (action === 'create') {
        setKey((await api<{ key: string }>('shortcut/key', {})).key)
        setCopied(false)
        setActive(true)
      } else {
        await api('shortcut/revoke', {})
        setKey('')
        setActive(false)
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) signedOut()
      else setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    dialog.current?.showModal()
    void update('status')
  }, [])

  async function copy() {
    try {
      await navigator.clipboard.writeText(key)
      setCopied(true)
    } catch {
      setError('Select the key and copy it manually.')
    }
  }

  return (
    <dialog className="settings" ref={dialog} onClose={close} aria-labelledby="settings-title">
      <div className="settings-title">
        <h2 id="settings-title">Settings</h2>
        <button className="lazy-button lazy-button--icon" aria-label="Close settings"
          onClick={() => dialog.current?.close()}>
          <X aria-hidden="true" />
        </button>
      </div>
      <h3 className="lazy-title"><Share size={20} aria-hidden="true" /> iPhone Shortcut</h3>
      <p>Save links from the Share sheet. Your key can add articles, but can’t read your library.</p>
      {active === undefined && busy && <p role="status">Checking key…</p>}
      {active && !key && <p role="status" className="lazy-note">Key active. Revoke it to create a new one.</p>}
      {key && (
        <div className="lazy-field-group">
          <label className="lazy-label" htmlFor="shortcut-key">Copy now. This key is shown once.</label>
          <textarea id="shortcut-key" className="lazy-field" readOnly rows={2}
            autoComplete="off" spellCheck={false} value={key} onFocus={e => e.currentTarget.select()} />
          <button className="lazy-button lazy-button--primary" onClick={copy}>
            <Copy size={18} aria-hidden="true" /> {copied ? 'Copied' : 'Copy key'}
          </button>
        </div>
      )}
      {error && <p className="lazy-error" role="alert">{error}</p>}
      {active === undefined ? (
        !busy && <button className="lazy-button" onClick={() => update('status')}>Try again</button>
      ) : (
        <button className={active ? 'lazy-button' : 'lazy-button lazy-button--primary'}
          disabled={busy} onClick={() => update(active ? 'revoke' : 'create')}>
          <KeyRound size={18} aria-hidden="true" /> {active ? 'Revoke key' : 'Create key'}
        </button>
      )}
      <details>
        <summary>Set up Save to lazy-read</summary>
        <ol>
          <li>In Shortcuts, enable Show in Share Sheet for URLs and Text. Get URLs from Input and stop unless there’s exactly one.</li>
          <li>Use Get Contents of URL to POST to <code>{location.origin}/api/shortcut</code>.</li>
          <li>Set Authorization to <code>Bearer </code> followed by your private key. Set the JSON field <code>url</code> to the link.</li>
          <li>Show “Saved” only if the response’s <code>ok</code> value is true. Otherwise show the error.</li>
        </ol>
      </details>
    </dialog>
  )
}
