import { useRef, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { matchesSnapshot, replaceLibrary, snapshot, type DeviceSnapshot, type Snapshot } from './offline'
import { isLocal, session } from './session'

type Preview = { current: DeviceSnapshot, incoming: Snapshot }

async function checkIllustrations({ copies }: Snapshot) {
  for (const { images } of Object.values(copies)) {
    for (const blob of Object.values(images)) {
      const image = await createImageBitmap(blob)
      image.close()
    }
  }
}

export function Backup({ refresh }: { refresh: () => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<Preview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const archived = preview?.incoming.articles.filter(a => a.archived).length ?? 0

  async function prepare(file?: File) {
    const started = session()
    setBusy(true)
    setError('')
    setMessage(file ? 'Checking backup…' : 'Preparing backup…')
    try {
      const current = await snapshot()
      if (!file && !current.articles.length) {
        setMessage('There are no articles to back up yet.')
        return
      }
      const { exportBackup, readBackup } = await import('./backupFile')
      if (file) {
        const incoming = await readBackup(file)
        await checkIllustrations(incoming)
        if (!isLocal() || !incoming.articles.length) throw new Error()
        setPreview({ current, incoming })
        setMessage('')
      } else {
        await checkIllustrations(current)
        const backup = await exportBackup(current)
        if (session() !== started) throw new Error()
        const link = document.createElement('a')
        link.href = URL.createObjectURL(backup)
        link.download = 'lazy-read-' + new Date().toISOString().slice(0, 10) + '.zip'
        link.click()
        window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
        setMessage(current.articles.some(a => a.status !== 'ready')
          ? 'Links without text are included. Choose Retry after restoring to fetch them.'
          : '')
      }
    } catch {
      setMessage('')
      setError(file
        ? 'Could not open this backup. Choose a valid lazy-read ZIP. Your library is unchanged.'
        : 'Could not export a complete backup. Check that all articles and images have downloaded.')
    } finally {
      setBusy(false)
    }
  }

  async function restore({ current, incoming }: Preview) {
    setBusy(true)
    setError('')
    try {
      await replaceLibrary(incoming, undefined, device => {
        if (!isLocal() || !matchesSnapshot(device, current)) throw new DOMException('Library changed', 'AbortError')
      })
      await refresh()
      setMessage('Local library restored.')
    } catch (error) {
      setError(error instanceof DOMException && error.name === 'AbortError'
        ? 'Your library changed. Choose the file again to review it.'
        : 'Could not restore this backup. Check your storage. Your library is unchanged.')
    } finally {
      setPreview(undefined)
      setBusy(false)
    }
  }

  return (
    <>
      <h3 className="lazy-title">Library backup</h3>
      <p>Keep this unencrypted ZIP private. It includes saved text, images and reading progress.</p>
      {preview ? (
        <>
          <p role="status">Backup · {preview.incoming.articles.length - archived} in Inbox · {archived} in Archive</p>
          {preview.current.articles.length > 0 &&
            <p>This will replace your local library ({preview.current.articles.length} saved). This cannot be undone.</p>}
          {preview.incoming.articles.some(a => a.status !== 'ready') &&
            <p>Links without text will wait for you to choose Retry.</p>}
          <button className="lazy-button" disabled={busy} onClick={() => setPreview(undefined)}>Cancel</button>
          <button className="lazy-button" disabled={busy} onClick={() => restore(preview)}>
            {preview.current.articles.length ? 'Replace local library' : 'Restore local library'}
          </button>
        </>
      ) : (
        <>
          <button className="lazy-button" disabled={busy} onClick={() => prepare()} aria-label="Export backup">
            <Download aria-hidden="true" size={18} /> Export backup
          </button>
          {isLocal() && <>
            <button className="lazy-button" disabled={busy} onClick={() => input.current?.click()}>
              <Upload aria-hidden="true" size={18} /> Restore backup
            </button>
            <input ref={input} hidden type="file" accept=".zip,application/zip" onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void prepare(file)
            }} />
          </>}
        </>
      )}
      {message && <p role="status">{message}</p>}
      {error && <p className="lazy-error" role="alert">{error}</p>}
    </>
  )
}
