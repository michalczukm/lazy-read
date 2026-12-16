import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Archive, ArrowLeft, ArrowUpRight } from 'lucide-react'
import type { Article, Reading, Progress } from '../shared'
import { openReading } from './offline'
import { api, ApiError, messageFor } from './api'
import { articleName } from './ArticleActions'
import { TextSetting } from './TextSettings'
import { useReadingPosition } from './useReadingPosition'
import './reader.css'

type ReaderProps = {
  appearance: ReactNode
  offline: boolean
  article: Article
  refresh: () => Promise<void>
  back: () => void
  signedOut: () => void
}

export function Reader({ article, back, signedOut, appearance, refresh, offline }: ReaderProps) {
  const [archiving, setArchiving] = useState(false)
  const [archiveError, setArchiveError] = useState('')
  async function archive() {
    setArchiving(true)
    try {
      await api('organize', { action: 'archive', id: article.id })
      await refresh()
      back()
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) signedOut()
      else setArchiveError(messageFor(error))
    } finally {
      setArchiving(false)
    }
  }

  const [hidden, setHidden] = useState(false)
  const [settings, setSettings] = useState(false)
  const [size, setSize] = useState(() => Number(localStorage.getItem('textSize')) || 110)
  const [spacing, setSpacing] = useState(() => Number(localStorage.getItem('spacing')) || 160)
  const [reading, setReading] = useState<Reading & { progress: Progress }>()
  const prose = useReadingPosition(article.id, reading?.progress, setHidden)
  const markup = useMemo(() => ({ __html: reading?.html || '' }), [reading])
  useEffect(() => {
    localStorage.setItem('textSize', String(size))
    localStorage.setItem('spacing', String(spacing))
  }, [size, spacing])
  useEffect(() => {
    if (hidden) setSettings(false)
  }, [hidden])
  const [error, setError] = useState('')

  useEffect(() => {
    const urls: string[] = []
    const revoke = () => urls.forEach(url => URL.revokeObjectURL(url))
    let closed = false
    window.scrollTo(0, 0)
    openReading(article, urls).then(result => {
      if (closed) revoke()
      else setReading(result)
    }).catch(error => {
      if (closed) return
      if (error instanceof ApiError && error.status === 401) signedOut()
      else setError(messageFor(error))
    })
    return () => {
      closed = true
      revoke()
    }
  }, [article.id])

  return (
    <main className="reader">
      <nav aria-label="Reader" className={hidden ? 'tucked' : ''} onFocus={() => setHidden(false)}>
        <button className="lazy-button lazy-button--text" onClick={back}>
          <ArrowLeft size={18} aria-hidden="true" /> Back
        </button>
        <button className="lazy-button lazy-button--icon" aria-label="Text settings"
          aria-expanded={settings} onClick={() => setSettings(!settings)}>Aa</button>
        {appearance}
        <a className="lazy-button lazy-button--text" href={article.url} target="_blank" rel="noopener noreferrer">
          Original <ArrowUpRight size={18} aria-hidden="true" />
        </a>
        {settings && (
          <section className="text-settings" aria-label="Text settings">
            <TextSetting label="Text size" value={size} min={90} max={190} change={setSize} />
            <TextSetting label="Line spacing" value={spacing} min={120} max={220} change={setSpacing} />
          </section>
        )}
      </nav>
      {error ? <p className="lazy-error" role="alert">{error}</p> : reading ? (
        <article onClick={event => {
          if (!(event.target as Element).closest('a') && !window.getSelection()?.toString()) setHidden(false)
        }} style={{ fontSize: size + '%', lineHeight: spacing / 100 }} className="lazy-prose" lang={reading.language || undefined} dir="auto">
          <h1>{articleName(article)}</h1>
          <p className="lazy-note">
            {reading.byline && reading.byline + ' · '}
            {new URL(article.url).hostname} · {article.minutes} min read
          </p>
          <div ref={prose} className="prose" dangerouslySetInnerHTML={markup} />
        </article>
      ) : <p role="status">Opening article…</p>}
      {reading && !article.archived && (
        <footer>
          <button className="lazy-button" disabled={archiving || offline} onClick={archive}>
            <Archive size={18} aria-hidden="true" /> Archive article
          </button>
          {archiveError && <p className="lazy-error" role="alert">{archiveError}</p>}
        </footer>
      )}
    </main>
  )
}
