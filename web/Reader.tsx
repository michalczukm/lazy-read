import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowUpRight } from 'lucide-react'
import type { Article, Reading } from '../shared'
import { api, ApiError, messageFor } from './api'
import { articleName } from './ArticleActions'
import './reader.css'

type ReaderProps = {
  appearance: ReactNode
  article: Article
  back: () => void
  signedOut: () => void
}

export function Reader({ article, back, signedOut, appearance }: ReaderProps) {
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    function hide() { setHidden(window.scrollY > 0) }
    window.addEventListener('scroll', hide)
    return () => window.removeEventListener('scroll', hide)
  }, [])
  const [reading, setReading] = useState<Reading>()
  const [error, setError] = useState('')

  useEffect(() => {
    let closed = false
    window.scrollTo(0, 0)
    api<Reading>('articles/' + article.id).then(result => {
      if (!closed) setReading(result)
    }).catch(error => {
      if (closed) return
      if (error instanceof ApiError && error.status === 401) signedOut()
      else setError(messageFor(error))
    })
    return () => { closed = true }
  }, [article.id])

  return (
    <main className="reader">
      <nav aria-label="Reader" className={hidden ? 'tucked' : ''} onFocus={() => setHidden(false)}>
        <button className="lazy-button lazy-button--text" onClick={back}>
          <ArrowLeft size={18} aria-hidden="true" /> Back
        </button>
        {appearance}
        <a className="lazy-button lazy-button--text" href={article.url} target="_blank" rel="noopener noreferrer">
          Original <ArrowUpRight size={18} aria-hidden="true" />
        </a>
      </nav>
      {error ? <p className="lazy-error" role="alert">{error}</p> : reading ? (
        <article onClick={event => {
          if (!(event.target as Element).closest('a') && !window.getSelection()?.toString()) setHidden(false)
        }} className="lazy-prose" lang={reading.language || undefined} dir="auto">
          <h1>{articleName(article)}</h1>
          <p className="lazy-note">
            {reading.byline && reading.byline + ' · '}
            {new URL(article.url).hostname} · {article.minutes} min read
          </p>
          <div className="prose" dangerouslySetInnerHTML={{ __html: reading.html }} />
        </article>
      ) : <p role="status">Opening article…</p>}
    </main>
  )
}
