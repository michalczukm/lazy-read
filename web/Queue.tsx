import { useState, type FormEvent } from 'react'
import { ArrowUpRight, Ellipsis, Link2, Plus } from 'lucide-react'
import type { Article } from '../shared'
import { api, ApiError, messageFor } from './api'
import { Landscape } from './Landscape'
import { ArticleActions, articleName } from './ArticleActions'

type QueueProps = {
  articles: Article[]
  refresh: () => Promise<void>
  signedOut: () => void
}

export function Queue({ articles: library, refresh, signedOut }: QueueProps) {
  const [archived, setArchived] = useState(false)
  const articles = library.filter(article => article.archived === archived)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [selection, select] = useState<{ articles: Article[], index: number }>()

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
      if (error instanceof ApiError && error.status === 401) signedOut()
      else setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main>
      <div className="collection">
        <h1>{archived ? 'Archive' : 'Queue'}</h1>
        <button className="lazy-button lazy-button--text" onClick={() => setArchived(!archived)}>
          {archived ? 'Queue' : 'Archive'}
        </button>
      </div>
      <form hidden={archived} className="lazy-field-group composer" onSubmit={submit}>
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
              disabled={busy}
              aria-invalid={!!error}
              aria-describedby={error ? 'save-error' : undefined}
              onChange={() => {
                setError('')
                setSaved(false)
              }}
            />
          </div>
          <button className="lazy-button lazy-button--primary" disabled={busy}>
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
              <a href={article.url} target="_blank" rel="noopener noreferrer">
                <span>
                  <strong>
                    {article.title || article.url.replace(/^https?:\/\//, '')}
                  </strong>
                  <span className="lazy-note">
                    {new URL(article.url).hostname}
                  </span>
                </span>
                <span className="original">
                  Original <ArrowUpRight aria-hidden="true" size={18} />
                </span>
              </a>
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
      ) : (
        <section className="empty">
          <Landscape />
          <h2>Your {archived ? 'archive' : 'queue'} is empty</h2>
          <p>{archived ? 'Articles you archive will appear here.' : 'Paste a link above to save your first article.'}</p>
        </section>
      )}
      {selection && (
        <ArticleActions {...selection} refresh={refresh} signedOut={signedOut} close={() => select(undefined)} />
      )}
    </main>
  )
}
