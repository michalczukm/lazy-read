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

type Access = { active: boolean, pending?: boolean }

function useAccess(path: string) {
  const [status, setStatus] = useState<Access>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const changing = useRef(false)

  async function update(change?: () => Promise<boolean>) {
    if (changing.current) return
    const run = ++generation.current
    changing.current = !!change
    setBusy(true)
    setError('')
    try {
      const next = change ? { active: await change() } : await api<Access>(path)
      if (run === generation.current) setStatus(next)
    } catch (error) {
      if (run === generation.current) setError(messageFor(error))
    } finally {
      if (run === generation.current) {
        changing.current = false
        setBusy(false)
      }
    }
  }

  useEffect(() => {
    void update()
    function resume() {
      if (!document.hidden) void update()
    }
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [path])

  return { ...status, busy, error, setError, update }
}

function SettingsDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { active, busy, error, setError, update } = useAccess('shortcut/key')
  const [key, setKey] = useState('')
  const [copied, setCopied] = useState(false)

  async function changeKey() {
    if (active) {
      await api('shortcut/revoke', {})
      setKey('')
    } else {
      setKey((await api<{ key: string }>('shortcut/key', {})).key)
      setCopied(false)
    }
    return !active
  }

  useEffect(() => {
    dialog.current?.showModal()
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
      {active && key && (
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
        !busy && <button className="lazy-button" onClick={() => update()}>Try again</button>
      ) : (
        <button className={active ? 'lazy-button' : 'lazy-button lazy-button--primary'}
          disabled={busy} onClick={() => update(changeKey)}>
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
  const { active, pending, busy, error, update } = useAccess('chatgpt')

  async function revoke() {
    await api('chatgpt/revoke', {})
    return false
  }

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
          {active === undefined ? (error ? 'Unknown' : 'Checking…') : pending ? 'Pending' : active ? 'Connected' : 'Not connected'}
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="lazy-field-group">
        <p>ChatGPT can save public links, restore archived links and see queue titles, sites, reading times and reader links. Article text stays private.</p>
        {error && <p className="lazy-error" role="alert">{error}</p>}
        {active === undefined && error && (
          <button className="lazy-button" onClick={() => update()}>Try again</button>
        )}
        {active || pending ? (
          <button className="lazy-button" disabled={busy} onClick={() => update(revoke)}>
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
