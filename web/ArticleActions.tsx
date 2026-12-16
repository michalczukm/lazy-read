import { useEffect, useRef, useState } from 'react'
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Trash2 } from 'lucide-react'
import type { Article } from '../shared'
import { api, ApiError, messageFor } from './api'
import './organize.css'

export function articleName(article: Article) {
  return article.title || article.url.replace(/^https?:\/\//, '')
}

type ActionsProps = {
  articles: Article[]
  index: number
  canMove: boolean
  offline: boolean
  refresh: () => Promise<void>
  signedOut: () => void
  close: () => void
}

export function ArticleActions({ articles, index, canMove, refresh, signedOut, close, offline }: ActionsProps) {
  const article = articles[index]
  const dialog = useRef<HTMLDialogElement>(null)
  const [confirming, setConfirming] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    dialog.current!.showModal()
  }, [])

  useEffect(() => {
    if (confirming) cancel.current?.focus()
  }, [confirming])

  async function change(action: string, neighbor?: string) {
    if (offline) return setError('Connect to the internet to make changes.')
    setBusy(true)
    try {
      await api('organize', {
        action, id: article.id, neighbor, archived: article.archived, confirmed: confirming,
      })
      await refresh()
      dialog.current?.close()
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) signedOut()
      else setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} onClose={close} className="article-actions" aria-labelledby="selected-article">
      <h2 id="selected-article">{articleName(article)}</h2>
      {error ? (
        <>
          <p role="alert" className="lazy-error">{error}</p>
          <button className="lazy-button" onClick={async () => {
            await refresh()
            dialog.current?.close()
          }}>Refresh</button>
        </>
      ) : confirming ? (
        <>
          <p>Delete this article and its reading progress? This cannot be undone.</p>
          <button className="lazy-button danger" disabled={busy} onClick={() => change('delete')}>
            <Trash2 aria-hidden="true" size={20} /> Delete permanently
          </button>
        </>
      ) : (
        <>
          {article.archived ? (
            <button className="lazy-button" disabled={busy} onClick={() => change('restore')}>
              <ArchiveRestore aria-hidden="true" size={20} /> Restore to queue
            </button>
          ) : (
            <>
              <button className="lazy-button" disabled={busy || !canMove || !articles[index - 1]}
                onClick={() => change('up', articles[index - 1].id)}>
                <ArrowUp aria-hidden="true" size={20} /> Move up
              </button>
              <button className="lazy-button" disabled={busy || !canMove || !articles[index + 1]}
                onClick={() => change('down', articles[index + 1].id)}>
                <ArrowDown aria-hidden="true" size={20} /> Move down
              </button>
              <button className="lazy-button" disabled={busy} onClick={() => change('archive')}>
                <Archive aria-hidden="true" size={20} /> Archive article
              </button>
            </>
          )}
          <button className="lazy-button danger" disabled={busy} onClick={() => setConfirming(true)}>
            <Trash2 aria-hidden="true" size={20} /> Delete
          </button>
        </>
      )}
      <button ref={cancel} className="lazy-button cancel" disabled={busy}
        onClick={() => dialog.current?.close()}>Cancel</button>
    </dialog>
  )
}
