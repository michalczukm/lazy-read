import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, Bookmark, Check, Clock3, Ellipsis, Search } from 'lucide-react'
import Fuse from 'fuse.js/basic'
import { visibleArticles, type Availability, type Undo } from './offline'
import type { Article, Edit } from '../shared'
import { organize } from './library'
import { messageFor } from './api'
import { SaveArticle } from './SaveArticle'
import { ArticleRow } from './ArticleRow'
import { ArticleLink } from './ArticleLink'
import { Reader } from './Reader'
import { session } from './session'
import { deviceId } from './progress'
import { Landscape } from './Landscape'
import { ArticleActions, articleName } from './ArticleActions'

function fold(text: string) {
  return text.toLowerCase().replaceAll('ł', 'l')
}

function linkedArticle() {
  const prefix = '#article='
  if (location.hash.startsWith(prefix)) return location.hash.slice(prefix.length)
}

function clearArticleLink() {
  if (linkedArticle() !== undefined) history.replaceState(null, '', location.pathname + location.search)
}

type QueueProps = {
  local: boolean
  offline: boolean
  copies: Availability
  appearance: ReactNode
  articles: Article[]
  undo?: Undo[]
  refresh: () => Promise<void>
}

const notices = {
  archive: 'Archived', restore: 'Restored to Inbox', delete: 'Deleted',
  pin: 'Added to Up next', unpin: 'Unpinned', move: 'Reordered',
}

function Notice({ item, title, undo }: { item: Undo, title?: string, undo: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const target = button.current
    return () => {
      if (document.activeElement !== target) return
      requestAnimationFrame(() => {
        const row = Array.from(document.querySelectorAll<HTMLButtonElement>('.dots')).find(el => {
          const box = el.getBoundingClientRect()
          return box.top >= 0 && box.bottom <= innerHeight
        })
        const previous = document.getElementById('actions-' + item.id)
        const destination = previous ?? row ?? document.querySelector<HTMLElement>('.collection h1')
        destination?.focus({ preventScroll: true })
      })
    }
  }, [item.id])
  return (
    <div className="undo">
      <span role="status">{notices[item.action]}{title && ' · ' + title}</span>
      <button ref={button} className="lazy-button" onClick={undo}>Undo</button>
    </div>
  )
}

export function Queue({ articles: saved, undo, refresh, appearance, offline, copies, local }: QueueProps) {
  const library = useMemo(() => visibleArticles({ articles: saved, undo }), [saved, undo])
  const [archived, setArchived] = useState(false)
  const [query, setQuery] = useState<string>()
  const searchField = useRef<HTMLInputElement>(null)
  const searching = query !== undefined
  const term = query?.trim()
  const titles = useMemo(() => searching ? new Fuse(library, {
    keys: [{ name: 'title', getFn: article => fold(article.title) }],
    ignoreDiacritics: true,
    threshold: 0.3,
    ignoreFieldNorm: true,
    ignoreLocation: true,
  }) : undefined, [library, searching])
  const inbox = !archived && !searching
  const articles = term && titles
    ? titles.search(fold(term)).map(result => result.item)
    : library.filter(article => article.archived === archived)
  const priorities = articles.filter(article => article.upNext !== null)
    .sort((a, b) => a.upNext! - b.upNext!)
  const recent = articles.filter(article => article.upNext === null)
  const [reordering, setReordering] = useState(false)
  const [error, setError] = useState('')
  async function change(edit: Edit | { action: 'undo', token: string }) {
    setError('')
    try {
      await organize(edit)
      await refresh()
    } catch (error) {
      setError(messageFor(error))
    }
  }
  const [selection, select] = useState<{ id: string, deleting?: boolean }>()
  const selected = library.find(article => article.id === selection?.id || deviceId(article) === selection?.id)
  const [reading, setReading] = useState(linkedArticle)
  const linked = library.find(article => article.id === reading || deviceId(article) === reading)
  const current = linked?.status === 'ready' ? linked : undefined
  const previous = useRef<{ id: string, y: number }>(null)
  function open(id: string) {
    clearArticleLink()
    previous.current = { id, y: window.scrollY }
    setReading(id)
  }
  function back() {
    clearArticleLink()
    setReading(undefined)
  }
  useEffect(() => {
    function followLink() {
      setReading(linkedArticle())
    }
    window.addEventListener('hashchange', followLink)
    return () => window.removeEventListener('hashchange', followLink)
  }, [])
  useLayoutEffect(() => {
    if (current || !previous.current) return
    const { id, y } = previous.current
    previous.current = null
    window.scrollTo(0, y)
    const target = library.find(article => deviceId(article) === id)?.id ?? id
    document.getElementById(target)?.focus({ preventScroll: true })
  }, [current])
  if (current) {
    return <Reader key={`${session()}:${deviceId(current)}:${current.url ? "" : current.contentVersion}`} offline={offline}
      article={current} refresh={refresh} appearance={appearance} back={back} />
  }

  function list(rows: Article[], reorder = false) {
    return (
      <ol className="articles">
        {rows.map((article, i) => (
          <ArticleRow key={article.id} id={article.id}
            add={inbox && article.upNext === null ? () => change({ id: article.id, action: 'pin' }) : undefined}
            requestDelete={() => select({ id: article.id, deleting: true })}>
            <ArticleLink offline={offline} availability={copies[article.id]?.status} article={article} open={open} refresh={refresh} />
            {searching && <span className="lazy-note">{article.archived ? 'Archive' : 'Inbox'}</span>}
            {reorder ? (
              <div className="moves">
                <button className="lazy-button lazy-button--icon" disabled={!i} aria-label={'Move up ' + articleName(article)}
                  onClick={() => change({ action: 'move', id: article.id, before: rows[i - 1].id })}>
                  <ArrowUp aria-hidden="true" />
                </button>
                <button className="lazy-button lazy-button--icon" disabled={i === rows.length - 1} aria-label={'Move down ' + articleName(article)}
                  onClick={() => change({ action: 'move', id: article.id, before: rows[i + 2]?.id ?? null })}>
                  <ArrowDown aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button className="lazy-button lazy-button--icon dots" id={'actions-' + article.id}
                aria-label={`Actions for ${articleName(article)}`} aria-haspopup="dialog" aria-expanded={selected === article}
                onClick={() => select(selected === article ? undefined : { id: article.id })}>
                <Ellipsis aria-hidden="true" />
              </button>
            )}
          </ArticleRow>
        ))}
      </ol>
    )
  }

  return (
    <main className={undo?.length ? 'has-undo' : undefined}>
      <div className="collection">
        <h1 tabIndex={-1}>{searching ? 'Search' : archived ? 'Archive' : 'Inbox'}</h1>
        {searching ? (
          <button className="lazy-button lazy-button--text" onClick={() => setQuery(undefined)}>Done</button>
        ) : (
          <div className="actions">
            <button className="lazy-button lazy-button--icon" aria-label="Search" onClick={() => { setReordering(false); setQuery('') }}>
              <Search aria-hidden="true" />
            </button>
            <button className="lazy-button lazy-button--text" onClick={() => { setReordering(false); setArchived(!archived) }}>
              {archived ? 'Inbox' : 'Archive'}
            </button>
          </div>
        )}
      </div>
      {offline && <p className="lazy-note" role="status">Offline · {local ? 'Links will download' : 'Changes will sync'} when you reconnect.</p>}
      {reading !== undefined && (
        <div className="alert">
          <p role="status">{linked?.status === 'preparing' ? 'Preparing this article…' : 'This article is unavailable.'}</p>
          <button className="lazy-button lazy-button--text" onClick={back}>Dismiss</button>
        </div>
      )}
      {searching && (
        <div className="lazy-field-group composer">
          <label className="lazy-label" htmlFor="search">Inbox and archive</label>
          <div className="field">
            <Search aria-hidden="true" size={20} />
            <input
              ref={searchField}
              id="search"
              className="lazy-field"
              type="search"
              placeholder="Search titles"
              autoFocus={!query}
              autoComplete="off"
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
          </div>
        </div>
      )}
      <SaveArticle hidden={!inbox} refresh={refresh} />
      {error && <p role="alert" className="lazy-error">{error}</p>}
      {articles.length ? inbox ? (
        <div className="inbox">
          {priorities.length > 0 && (
            <section aria-labelledby="up-next">
              <div className="priority-heading">
                <h2 className="list-heading" id="up-next"><Bookmark aria-hidden="true" /> Up next</h2>
                {priorities.length > 1 && (
                  <button className="lazy-button reorder" aria-pressed={reordering} onClick={() => setReordering(!reordering)}>
                    {reordering ? <Check aria-hidden="true" size={16} /> : <ArrowUpDown aria-hidden="true" size={16} />}
                    {reordering ? 'Done' : 'Reorder'}
                  </button>
                )}
              </div>
              {list(priorities, reordering && priorities.length > 1)}
            </section>
          )}
          {recent.length > 0 && (
            <section aria-labelledby="recent">
              <h2 className="list-heading" id="recent"><Clock3 aria-hidden="true" /> Recently saved</h2>
              {list(recent)}
            </section>
          )}
        </div>
      ) : list(articles) : searching ? (
        <section className="empty">
          <h2 aria-live="polite">{term ? 'No matching titles' : 'Find an article'}</h2>
          <p>Try part of a title from your inbox or archive.</p>
          {term && (
            <button className="lazy-button lazy-button--text" onClick={() => {
              setQuery('')
              searchField.current?.focus()
            }}>Clear search</button>
          )}
        </section>
      ) : (
        <section className="empty">
          <Landscape />
          <h2>Your {archived ? 'archive' : 'inbox'} is empty</h2>
          <p>{archived ? 'Articles you archive will appear here.' : 'Paste a link to save your first article.'}</p>
        </section>
      )}
      {selected && (
        <ArticleActions key={selected.id} article={selected} deleting={selection?.deleting} repair={copies[selected.id]?.repair} refresh={refresh}
          close={(focus = true) => {
            select(current => current === selection ? undefined : current)
            if (focus) requestAnimationFrame(() => {
              if (document.querySelector('dialog[open]')) return
              const target = document.getElementById('actions-' + selected.id) ??
                document.querySelector<HTMLElement>('.undo:last-child button') ?? document.querySelector<HTMLElement>('.collection h1')
              target?.focus({ preventScroll: true })
            })
          }} />
      )}
      {!!undo?.length && (
        <div className="notices">
          {undo.map(item => (
            <Notice key={item.token} item={item}
              title={undo.length > 1 ? saved.find(article => deviceId(article) === item.id)?.title : undefined}
              undo={() => change({ action: 'undo', token: item.token })} />
          ))}
        </div>
      )}
    </main>
  )
}
