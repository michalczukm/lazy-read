import { useEffect, useRef, useState } from 'react'
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Bookmark, BookmarkMinus, ImageDown, Trash2 } from 'lucide-react'
import type { Article, Edit } from '../shared'
import { messageFor } from './api'
import { downloadImages, organize } from './library'
import './organize.css'

export function articleName(article: Article) {
  return article.title || article.url.replace(/^https?:\/\//, '')
}

type Action = Edit['action'] | 'images'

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
  const [open, setOpen] = useState(true)
  const [pending, setPending] = useState<Action>()
  const busy = !!pending
  const [error, setError] = useState('')

  // Moving a row remounts its action button, so restore focus after React commits the new list.
  useEffect(() => {
    if (open) dialog.current!.showModal()
    else dialog.current?.close()
  }, [open])

  useEffect(() => {
    if (confirming) cancel.current?.focus()
  }, [confirming])

  async function change(action: Action, before?: string | null) {
    setPending(action)
    try {
      if (action === 'images') await downloadImages(article)
      else await organize({ action, id: article.id, before, archived: article.archived, confirmed: confirming })
      await refresh()
      setOpen(false)
    } catch (error) {
      setError(error instanceof DOMException && error.name === 'QuotaExceededError'
        ? 'Could not save on this device. Check your storage and try again.'
        : messageFor(error))
    } finally {
      setPending(undefined)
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
            setOpen(false)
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
                <button className="lazy-button" disabled={busy} onClick={() => change('pin')}>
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
          {article.url && article.status === 'ready' && (
            <button className="lazy-button" disabled={busy || !navigator.onLine} onClick={() => change('images')}>
              <ImageDown aria-hidden="true" size={20} />
              {pending === 'images' ? 'Downloading…' : 'Download images'}
            </button>
          )}
          <button className="lazy-button danger" disabled={busy} onClick={() => setConfirming(true)}>
            <Trash2 aria-hidden="true" size={20} /> Delete
          </button>
        </>
      )}
      <button ref={cancel} className="lazy-button cancel" disabled={busy}
        onClick={() => setOpen(false)}>Cancel</button>
    </dialog>
  )
}
