import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Copy, KeyRound, Plug, Settings as Gear, Share, X } from 'lucide-react'
import { Assistance } from './Assistance'
import { Backup } from './Backup'
import { account, api, messageFor, previewAccount } from './api'
import { canSync, isLocal } from './session'
import { Transfer } from './Transfer'
import { ThemePicker } from './ThemePicker'
import './settings.css'

type SettingsProps = { refresh: () => Promise<void> }

export function Settings({ refresh }: SettingsProps) {
  const [open, setOpen] = useState(!!previewAccount())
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
      {open && <SettingsDialog refresh={refresh} close={() => setOpen(false)} />}
    </>
  )
}

function useAccess<T>(path: string) {
  const [status, setStatus] = useState<T>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const changing = useRef(false)

  async function update(change?: () => Promise<T | void>) {
    if (changing.current) return
    const run = ++generation.current
    changing.current = !!change
    setBusy(true)
    setError('')
    try {
      const next = await change?.() ?? await api<T>(path)
      if (run === generation.current) setStatus(next)
    } catch (error) {
      if (run === generation.current) {
        setStatus(undefined)
        setError(messageFor(error))
      }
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

  return { status, busy, error, setError, update }
}

function SettingsDialog({ close, refresh }: SettingsProps & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  return (
    <dialog className="settings" ref={dialog} onClose={close} aria-labelledby="settings-title">
      <div className="settings-title">
        <h2 id="settings-title">Settings</h2>
        <button className="lazy-button lazy-button--icon" aria-label="Close settings"
          onClick={() => dialog.current?.close()}>
          <X aria-hidden="true" />
        </button>
      </div>
      <ThemePicker />
      <h3 className="lazy-title">{isLocal() ? 'Local library' : 'Cloud library'}</h3>
      {isLocal()
        ? <p>This library stays on this device. Clearing site data will remove it.</p>
        : <>
          {account() && <p>Signed in as <strong><bdi>{account()?.email}</bdi></strong></p>}
          <p>Cloud syncs links, reading progress, themes and existing notes. Each device downloads web articles. Export a backup before signing out to keep your downloads.</p>
          <button className="lazy-button" onClick={refresh} disabled={!canSync()}>Sync now</button>
        </>}
      <Assistance />
      <Transfer refresh={refresh} />
      <Backup refresh={refresh} />
      {canSync() && <Integrations />}
    </dialog>
  )
}

function Integrations() {
  const { status, busy, error, setError, update } = useAccess<{ active: boolean }>('shortcut/key')
  const active = status?.active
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
    return { active: !active }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(key)
      setCopied(true)
    } catch {
      setError('Select the key and copy it manually.')
    }
  }

  return (
    <>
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
      <McpSettings />
    </>
  )
}

type Connection = {
  id: string
  reference: string
  name: string
  clientDomain: string | null
  redirectOrigin: string
  pending: boolean
  canEditPriorities?: boolean
}

function McpSettings() {
  const url = location.origin + '/mcp'
  const [copyResult, setCopyResult] = useState<'copied' | 'failed'>()
  const { status, busy, error, update } = useAccess<{ connections: Connection[] }>('mcp/connections')
  const connections = status?.connections
  const nameCount = new Map<string, number>()
  for (const { name } of connections ?? []) {
    nameCount.set(name, (nameCount.get(name) ?? 0) + 1)
  }

  async function revoke(id: string) {
    await api('mcp/revoke', { id })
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
    <details className="mcp">
      <summary>
        <Plug size={20} aria-hidden="true" />
        <span className="lazy-title">MCP clients</span>
        <span className="lazy-note" role="status">{connections?.length ?? (error ? 'Unknown' : '…')}</span>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="lazy-field-group">
        {error && <>
          <p className="lazy-error" role="alert">{error}</p>
          <button className="lazy-button" onClick={() => update()}>Try again</button>
        </>}
        {!connections && busy && <p role="status">Checking connections…</p>}
        {connections?.length === 0 && <p role="status">No connections yet.</p>}
        {!!connections?.length && (
          <ul aria-label="MCP connections">
            {connections.map(({ id, reference, name, clientDomain, redirectOrigin, pending, canEditPriorities }) => {
              const suffix = nameCount.get(name) === 1 ? '' : ' #' + reference
              return (
                <li key={id}>
                  <strong><bdi>{name}</bdi></strong>
                  <p className="lazy-note">{clientDomain ?? 'Unverified name'}</p>
                  <p className="lazy-note">Client reference {reference}</p>
                  <p className="lazy-note">Redirect to {redirectOrigin}</p>
                  {canEditPriorities && <p className="lazy-note">Can edit Up next</p>}
                  <div>
                    <span role="status">{pending ? 'Pending' : 'Connected'}</span>
                    <button className="lazy-button" aria-label={`Revoke ${name}${suffix} access`}
                      disabled={busy} onClick={() => update(() => revoke(id))}>
                      Revoke
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
        <p>Clients can save links, restore archived links and see Inbox titles, sites, time remaining and reader links. Article text stays private.</p>
        <p>In your MCP client, add this server URL, choose OAuth and approve access in lazy-read. Editing Up next needs separate approval. Revoke a client here to stop access.</p>
        <code>{url}</code>
        {copyResult === 'failed' && <p className="lazy-error" role="alert">Select the URL and copy it manually.</p>}
        <button className="lazy-button" aria-live="polite" onClick={copy}>
          <Copy size={18} aria-hidden="true" /> {copyResult === 'copied' ? 'Copied' : 'Copy MCP URL'}
        </button>
      </div>
    </details>
  )
}
