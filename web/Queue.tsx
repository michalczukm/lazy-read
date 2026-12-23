import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Bookmark, Clock3, Ellipsis, GripVertical, Search } from 'lucide-react'
import Fuse from 'fuse.js/basic'
import type { Availability } from './offline'
import type { Article } from '../shared'
import { usePriorityDrag } from './usePriorityDrag'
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
  refresh: () => Promise<void>
}

export function Queue({ articles: library, refresh, appearance, offline, copies, local }: QueueProps) {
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
  const { drag, grip, move, error } = usePriorityDrag(refresh)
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

  function list(rows: Article[]) {
    return (
      <ol className="articles">
        {rows.map(article => (
          <ArticleRow key={article.id} id={article.id}
            className={drag?.id === article.id ? 'dragging' : drag?.target?.before === article.id ? 'insert-before' : ''}
            add={inbox && article.upNext === null ? () => move(article.id, { action: 'move', before: null }) : undefined}
            requestDelete={() => select({ id: article.id, deleting: true })}>
            {inbox && (
              <button className="lazy-button lazy-button--icon grip" tabIndex={-1}
                aria-label={`Drag ${articleName(article)}`} aria-haspopup="dialog"
                {...grip(article, () => select({ id: article.id }))}>
                <GripVertical aria-hidden="true" />
              </button>
            )}
            <ArticleLink offline={offline} availability={copies[article.id]} article={article} open={open} refresh={refresh} />
            {searching && <span className="lazy-note">{article.archived ? 'Archive' : 'Inbox'}</span>}
            <button className="lazy-button lazy-button--icon" id={'actions-' + article.id}
              aria-label={`Actions for ${articleName(article)}`} aria-haspopup="dialog"
              onClick={() => select({ id: article.id })}>
              <Ellipsis aria-hidden="true" />
            </button>
          </ArticleRow>
        ))}
      </ol>
    )
  }

  return (
    <main>
      <div className="collection">
        <h1>{searching ? 'Search' : archived ? 'Archive' : 'Inbox'}</h1>
        {searching ? (
          <button className="lazy-button lazy-button--text" onClick={() => setQuery(undefined)}>Done</button>
        ) : (
          <div className="actions">
            <button className="lazy-button lazy-button--icon" aria-label="Search" onClick={() => setQuery('')}>
              <Search aria-hidden="true" />
            </button>
            <button className="lazy-button lazy-button--text" onClick={() => setArchived(!archived)}>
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
          {(priorities.length > 0 || drag) && (
            <section aria-labelledby="up-next" className={priorities.length ? '' : 'first-drop'}
              data-target={drag?.target?.before === null}>
              <h2 className="list-heading" id="up-next"><Bookmark aria-hidden="true" /> Up next</h2>
              {list(priorities)}
            </section>
          )}
          {(recent.length > 0 || drag) && (
            <section aria-labelledby="recent" data-target={drag?.target?.action === 'unpin'}>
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
          <p>{archived ? 'Articles you archive will appear here.' : 'Paste a link or text to save your first article.'}</p>
        </section>
      )}
      {selected && (
        <ArticleActions article={selected} deleting={selection?.deleting} priorities={priorities} canMove={inbox} refresh={refresh}
          close={() => {
            select(undefined)
            document.getElementById('actions-' + selected.id)?.focus()
          }} />
      )}
    </main>
  )
}
