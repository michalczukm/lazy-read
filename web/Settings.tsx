import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Copy, KeyRound, MessageCircle, Settings as Gear, Share, X } from 'lucide-react'
import { api, messageFor } from './api'
import './settings.css'

export function Settings() {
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
      {open && <SettingsDialog close={() => setOpen(false)} />}
    </>
  )
}

function SettingsDialog({ close }: { close: () => void }) {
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
      setError(messageFor(error))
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
      <ChatGPTSettings />
    </dialog>
  )
}

function ChatGPTSettings() {
  const url = location.origin + '/mcp'
  const [copyResult, setCopyResult] = useState<'copied' | 'failed'>()
  const [active, setActive] = useState<boolean>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function update(action: 'status' | 'revoke') {
    setBusy(true)
    setError('')
    try {
      if (action === 'revoke') {
        await api('chatgpt/revoke', {})
        setActive(false)
      } else {
        setActive((await api<{ active: boolean }>('chatgpt')).active)
      }
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void update('status')
  }, [])

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopyResult('copied')
    } catch {
      setCopyResult('failed')
    }
  }

  return (
    <details className="chatgpt">
      <summary>
        <MessageCircle size={20} aria-hidden="true" />
        <span className="lazy-title">ChatGPT</span>
        <span className="lazy-note" role="status">
          {active === undefined ? (error ? 'Unknown' : 'Checking…') : active ? 'Connected' : 'Not connected'}
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="lazy-field-group">
        <p>ChatGPT can save public links, restore archived links and see queue titles, sites, reading times and reader links. Article text stays private.</p>
        {error && <p className="lazy-error" role="alert">{error}</p>}
        {active === undefined && error && (
          <button className="lazy-button" onClick={() => update('status')}>Try again</button>
        )}
        {active ? (
          <button className="lazy-button" disabled={busy} onClick={() => update('revoke')}>
            Revoke ChatGPT access
          </button>
        ) : (
          <p>In ChatGPT Plugins, add a custom MCP server with this URL. Choose OAuth and approve access in lazy-read.</p>
        )}
        <code>{url}</code>
        {copyResult === 'failed' && <p className="lazy-error" role="alert">Select the URL and copy it manually.</p>}
        <button className="lazy-button" aria-live="polite" onClick={copy}>
          <Copy size={18} aria-hidden="true" /> {copyResult === 'copied' ? 'Copied' : 'Copy MCP URL'}
        </button>
      </div>
    </details>
  )
}
