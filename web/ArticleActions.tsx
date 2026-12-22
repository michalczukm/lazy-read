import { useEffect, useRef, useState } from 'react'
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Bookmark, BookmarkMinus, Trash2 } from 'lucide-react'
import type { Article, Edit } from '../shared'
import { messageFor } from './api'
import { organize } from './library'
import './organize.css'

export function articleName(article: Article) {
  return article.title || article.url.replace(/^https?:\/\//, '')
}

type ActionsProps = {
  article: Article
  priorities: Article[]
  canMove: boolean
  deleting?: boolean
  refresh: () => Promise<void>
  close: () => void
}

export function ArticleActions({ article, priorities, canMove, deleting, refresh, close }: ActionsProps) {
  const index = priorities.findIndex(item => item.id === article.id)
  const dialog = useRef<HTMLDialogElement>(null)
  const [confirming, setConfirming] = useState(!!deleting)
  const cancel = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    dialog.current!.showModal()
  }, [])

  useEffect(() => {
    if (confirming) cancel.current?.focus()
  }, [confirming])

  async function change(action: Edit['action'], before?: string | null) {
    setBusy(true)
    try {
      await organize({ action, id: article.id, before, archived: article.archived, confirmed: confirming })
      await refresh()
      dialog.current?.close()
    } catch (error) {
      setError(messageFor(error))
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
              <ArchiveRestore aria-hidden="true" size={20} /> Restore to Inbox
            </button>
          ) : (
            <>
              {canMove && (index < 0 ? (
                <button className="lazy-button" disabled={busy} onClick={() => change('move', null)}>
                  <Bookmark aria-hidden="true" size={20} /> Add to Up next
                </button>
              ) : (
                <>
                  <button className="lazy-button" disabled={busy || index === 0}
                    onClick={() => change('move', priorities[index - 1].id)}>
                    <ArrowUp aria-hidden="true" size={20} /> Move up
                  </button>
                  <button className="lazy-button" disabled={busy || index === priorities.length - 1}
                    onClick={() => change('move', priorities[index + 2]?.id ?? null)}>
                    <ArrowDown aria-hidden="true" size={20} /> Move down
                  </button>
                  <button className="lazy-button" disabled={busy} onClick={() => change('unpin')}>
                    <BookmarkMinus aria-hidden="true" size={20} /> Return to Recently saved
                  </button>
                </>
              ))}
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
