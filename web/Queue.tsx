import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Ellipsis, Link2, Plus, Search } from 'lucide-react'
import Fuse from 'fuse.js/basic'
import type { Availability } from './offline'
import type { Article } from '../shared'
import { api, messageFor } from './api'
import { ArticleLink } from './ArticleLink'
import { Reader } from './Reader'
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
  offline: boolean
  copies: Availability
  appearance: ReactNode
  articles: Article[]
  refresh: () => Promise<void>
}

export function Queue({ articles: library, refresh, appearance, offline, copies }: QueueProps) {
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
  const articles = term && titles
    ? titles.search(fold(term)).map(result => result.item)
    : library.filter(article => article.archived === archived)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [selection, select] = useState<{ articles: Article[], index: number }>()

  const [reading, setReading] = useState(linkedArticle)
  const current = library.find(article => article.id === reading && article.status === 'ready')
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
    document.getElementById(id)?.focus({ preventScroll: true })
  }, [current])
  useEffect(() => {
    if (offline || !library.some(article => article.status === 'preparing')) return
    const timer = window.setTimeout(refresh, 1200)
    return () => window.clearTimeout(timer)
  }, [library, refresh, offline])

  if (current) {
    return <Reader key={current.id} offline={offline} article={current} refresh={refresh} appearance={appearance} back={back} />
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const url = new FormData(form).get('url')
    setBusy(true)
    setSaved(false)
    setError('')
    try {
      await api('articles', { url })
      form.reset()
      setSaved(true)
      await refresh()
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main>
      <div className="collection">
        <h1>{searching ? 'Search' : archived ? 'Archive' : 'Queue'}</h1>
        {searching ? (
          <button className="lazy-button lazy-button--text" onClick={() => setQuery(undefined)}>Done</button>
        ) : (
          <div className="actions">
            <button className="lazy-button lazy-button--icon" aria-label="Search" onClick={() => setQuery('')}>
              <Search aria-hidden="true" />
            </button>
            <button className="lazy-button lazy-button--text" onClick={() => setArchived(!archived)}>
              {archived ? 'Queue' : 'Archive'}
            </button>
          </div>
        )}
      </div>
      {offline && <p className="lazy-note" role="status">Offline · Connect to make changes.</p>}
      {reading !== undefined && (
        <div className="alert">
          <p role="status">This article is unavailable.</p>
          <button className="lazy-button lazy-button--text" onClick={back}>Dismiss</button>
        </div>
      )}
      {searching && (
        <div className="lazy-field-group composer">
          <label className="lazy-label" htmlFor="search">Queue and archive</label>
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
      <form hidden={archived || searching} className="lazy-field-group composer" onSubmit={submit}>
        <label className="lazy-label" htmlFor="url">
          Article URL
        </label>
        <div className="entry">
          <div className="field">
            <Link2 aria-hidden="true" size={20} />
            <input
              id="url"
              name="url"
              type="url"
              required
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Paste a link"
              className="lazy-field"
              disabled={busy || offline}
              aria-invalid={!!error}
              aria-describedby={error ? 'save-error' : undefined}
              onChange={() => {
                setError('')
                setSaved(false)
              }}
            />
          </div>
          <button className="lazy-button lazy-button--primary" disabled={busy || offline}>
            <Plus aria-hidden="true" size={20} /> {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
        {error && (
          <p id="save-error" role="alert" className="lazy-error">
            {error}
          </p>
        )}
        {saved && (
          <p role="status" className="lazy-note">
            Saved
          </p>
        )}
      </form>
      {articles.length ? (
        <ol className="articles">
          {articles.map((article, index) => (
            <li key={article.id}>
              <ArticleLink offline={offline} availability={copies[article.id]} article={article} open={open} refresh={refresh} />
              {searching && <span className="lazy-note">{article.archived ? 'Archive' : 'Queue'}</span>}
              <button className="lazy-button lazy-button--icon"
                aria-label={`Actions for ${articleName(article)}`}
                aria-haspopup="dialog"
                onClick={() => {
                  setSaved(false)
                  select({ articles, index })
                }}>
                <Ellipsis aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      ) : searching ? (
        <section className="empty">
          <h2 aria-live="polite">{term ? 'No matching titles' : 'Find an article'}</h2>
          <p>Try part of a title from your queue or archive.</p>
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
          <h2>Your {archived ? 'archive' : 'queue'} is empty</h2>
          <p>{archived ? 'Articles you archive will appear here.' : 'Paste a link above to save your first article.'}</p>
        </section>
      )}
      {selection && (
        <ArticleActions offline={offline} {...selection} canMove={!searching} refresh={refresh}
          close={() => select(undefined)} />
      )}
    </main>
  )
}
