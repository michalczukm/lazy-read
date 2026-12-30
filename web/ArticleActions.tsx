import { useLayoutEffect, useRef, useState } from 'react'
import { autoUpdate, computePosition, flip, offset, shift, size } from '@floating-ui/dom'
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
  repair?: boolean
  deleting?: boolean
  refresh: () => Promise<void>
  close: (focus?: boolean) => void
}

export function ArticleActions({ article, priorities, repair, deleting, refresh, close }: ActionsProps) {
  const index = priorities.indexOf(article)
  const dialog = useRef<HTMLDialogElement>(null)
  const [confirming, setConfirming] = useState(!!deleting)
  const [pending, setPending] = useState<Action>()
  const [error, setError] = useState('')
  const modal = confirming || !!error || pending === 'images'

  useLayoutEffect(() => {
    const panel = dialog.current!
    if (modal) {
      panel.showModal()
      panel.querySelector<HTMLButtonElement>('button.cancel')?.focus()
      return () => panel.close()
    }
    const trigger = document.getElementById('actions-' + article.id)
    if (!trigger) return close(false)
    panel.classList.toggle('keyboard', trigger.matches(':focus-visible'))
    panel.show()
    let open = true
    const stop = autoUpdate(trigger, panel, async () => {
      const bounds = trigger.getBoundingClientRect()
      if (bounds.bottom <= 0 || bounds.top >= innerHeight) return close(false)
      const { x, y } = await computePosition(trigger, panel, {
        strategy: 'fixed', placement: 'bottom-end',
        middleware: [
          offset(3), flip({ padding: 12, crossAxis: false, fallbackPlacements: ['top-end', 'left'] }),
          shift({ padding: 12 }),
          size({ padding: 12, apply: ({ availableHeight }) => {
            panel.style.maxHeight = Math.max(0, availableHeight) + 'px'
          } }),
        ],
      })
      if (open) {
        panel.style.left = Math.round(x) + 'px'
        panel.style.top = Math.round(y) + 'px'
      }
    })
    function outside(event: MouseEvent) {
      const target = event.target as Element
      if (panel.contains(target) || trigger?.contains(target)) return
      if (target.closest('.article-link')) {
        event.preventDefault()
        event.stopPropagation()
      }
      close(false)
    }
    document.addEventListener('click', outside, true)
    return () => {
      open = false
      stop()
      document.removeEventListener('click', outside, true)
      panel.close()
    }
  }, [modal, article.id])

  async function change(action: Action, before?: string | null) {
    setPending(action)
    try {
      if (action === 'images') await downloadImages(article)
      else await organize({ action, before, id: article.id, archived: article.archived, confirmed: confirming })
      await refresh()
      close()
    } catch (error) {
      setError(error instanceof DOMException && error.name === 'QuotaExceededError'
        ? 'Could not save this article. Check your storage and try again.'
        : messageFor(error))
    } finally {
      setPending(undefined)
    }
  }

  return (
    <dialog key={modal ? 'modal' : 'menu'} ref={dialog} className={modal ? 'article-actions' : 'article-menu'}
      aria-label={articleName(article)} onCancel={event => { event.preventDefault(); if (!pending) close() }}
      onKeyDown={event => {
        if (modal) return
        event.currentTarget.classList.add('keyboard')
        if (event.key === 'Escape') return close()
        if (event.key === 'Tab') {
          document.getElementById('actions-' + article.id)?.focus()
          return close(false)
        }
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
        const i = buttons.indexOf(event.target as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? -1 : (i + (event.key === 'ArrowUp' ? -1 : 1)) % buttons.length
        buttons.at(next)?.focus()
      }}>
      {modal && <h2>{articleName(article)}</h2>}
      {pending === 'images' ? <p role="status">Downloading images…</p> : error ? (
        <>
          <p role="alert" className="lazy-error">{error}</p>
          <button className="lazy-button" onClick={async () => { await refresh(); close() }}>Refresh</button>
        </>
      ) : confirming ? (
        <>
          <p>Delete this article and its reading progress? You’ll have 6 seconds to undo.</p>
          <button className="lazy-button danger" disabled={!!pending} onClick={() => change('delete')}>
            <Trash2 aria-hidden="true" size={20} /> Delete article
          </button>
        </>
      ) : (
        <>
          {article.archived ? (
            <button disabled={!!pending} onClick={() => change('restore')}>
              <ArchiveRestore aria-hidden="true" size={20} /> Restore to Inbox
            </button>
          ) : (
            <>
              {article.upNext === null ? (
                <button disabled={!!pending} onClick={() => change('pin')}>
                  <Bookmark aria-hidden="true" size={20} /> Add to Up next
                </button>
              ) : (
                <button disabled={!!pending} onClick={() => change('unpin')}>
                  <BookmarkMinus aria-hidden="true" size={20} /> Unpin
                </button>
              )}
              {index > 0 && (
                <button disabled={!!pending} onClick={() => change('move', priorities[index - 1].id)}>
                  <ArrowUp aria-hidden="true" size={20} /> Move up
                </button>
              )}
              {index >= 0 && index < priorities.length - 1 && (
                <button disabled={!!pending} onClick={() => change('move', priorities[index + 2]?.id ?? null)}>
                  <ArrowDown aria-hidden="true" size={20} /> Move down
                </button>
              )}
              <button disabled={!!pending} aria-label="Archive article" onClick={() => change('archive')}>
                <Archive aria-hidden="true" size={20} /> Archive
              </button>
            </>
          )}
          {article.url && article.status === 'ready' && repair && (
            <button disabled={!!pending || !navigator.onLine} onClick={() => change('images')}>
              <ImageDown aria-hidden="true" size={20} />
              Download images
            </button>
          )}
          <button className="danger" disabled={!!pending} onClick={() => setConfirming(true)}>
            <Trash2 aria-hidden="true" size={20} /> Delete
          </button>
        </>
      )}
      {modal && <button className="lazy-button cancel" disabled={!!pending} onClick={() => close()}>Cancel</button>}
    </dialog>
  )
}
