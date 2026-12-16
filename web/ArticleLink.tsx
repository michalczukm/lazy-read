import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import type { Article } from '../shared'
import { api, messageFor } from './api'
import { articleName } from './ArticleActions'
import type { CopyStatus } from './offline'

const labels = {
  complete: 'Available offline',
  text: 'Text only',
  online: 'Online only',
  downloading: 'Downloading…',
}

type LinkProps = {
  offline: boolean
  availability?: CopyStatus
  article: Article
  open: (id: string) => void
  refresh: () => Promise<void>
}

export function ArticleLink({ article, open, refresh, offline, availability }: LinkProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const name = articleName(article)
  const domain = new URL(article.url).hostname

  async function retry() {
    setError('')
    setBusy(true)
    try {
      await api('articles/' + article.id + '/retry', {})
      await refresh()
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  if (article.status === 'ready') {
    const status = availability ?? (article.archived || offline || import.meta.env.DEV ? 'online' : 'downloading')
    return (
      <button disabled={offline && status === 'online'} aria-describedby={article.id + '-details'} id={article.id} className="article-link" aria-label={name} onClick={() => open(article.id)}>
        <strong>{name}</strong>
        <span id={article.id + '-details'} className="lazy-note">{domain} · {article.minutes} min read · {labels[status]}</span>
      </button>
    )
  }
  return (
    <div className="unprepared">
      <a className="article-link" href={article.url} aria-disabled={offline} onClick={event => { if (offline) event.preventDefault() }} target="_blank" rel="noopener noreferrer">
        <strong>{name}</strong>
        <span className="lazy-note">
          {article.status === 'preparing' ? 'Preparing…' : 'Reader unavailable'} ·{' '}
          <span className="original">Original <ArrowUpRight aria-hidden="true" size={15} /></span>
        </span>
      </a>
      {article.status === 'failed' && (
        <button className="lazy-button lazy-button--text" disabled={busy || offline} onClick={retry}>
          Retry
        </button>
      )}
      {error && <p className="lazy-error" role="alert">{error}</p>}
    </div>
  )
}
