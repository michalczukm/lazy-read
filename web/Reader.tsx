import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Archive, ArrowLeft } from 'lucide-react'
import type { Article } from '../shared'
import { openReading } from './offline'
import { messageFor } from './api'
import { organize } from './library'
import { articleName } from './ArticleActions'
import { TextSetting } from './TextSettings'
import { useReadingPosition } from './useReadingPosition'
import { ArticleView } from './ArticleView'
import { ThemePicker } from './ThemePicker'
import './reader.css'

type ReaderProps = {
  appearance: ReactNode
  offline: boolean
  article: Article
  refresh: () => Promise<void>
  back: () => void
}

export function Reader({ article, back, appearance, refresh, offline }: ReaderProps) {
  const [archiving, setArchiving] = useState(false)
  const [archiveError, setArchiveError] = useState('')
  async function archive() {
    setArchiving(true)
    try {
      await organize({ action: 'archive', id: article.id })
      await refresh()
      back()
    } catch (error) {
      setArchiveError(messageFor(error))
    } finally {
      setArchiving(false)
    }
  }

  const [hidden, setHidden] = useState(false)
  const [settings, setSettings] = useState(false)
  const [size, setSize] = useState(() => Number(localStorage.getItem('textSize')) || 110)
  const [spacing, setSpacing] = useState(() => Number(localStorage.getItem('spacing')) || 160)
  const [reading, setReading] = useState<Awaited<ReturnType<typeof openReading>>>()
  const prose = useReadingPosition(article, reading?.progress, setHidden)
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
      setError(messageFor(error))
    })
    return () => {
      closed = true
      revoke()
    }
  }, [])

  const backButton = (
    <button className="lazy-button lazy-button--text back" onClick={back} aria-label="Back">
      <ArrowLeft size={21} aria-hidden="true" /> <span>Back</span>
    </button>
  )

  return (
    <main className="reader">
      <nav aria-label="Reader" className={hidden ? 'tucked' : ''} onFocus={() => setHidden(false)}>
        {backButton}
        {article.url && <ArticleView backButton={backButton} offline={offline} url={article.url}
          frameBlocked={reading?.frameBlocked ?? true} />}
        <div className="reader-tools">
          <button className="lazy-button lazy-button--icon" aria-label="Text settings"
            aria-expanded={settings} onClick={() => setSettings(!settings)}>Aa</button>
          {appearance}
        </div>
        {settings && (
          <section className="text-settings" aria-label="Text settings">
            <ThemePicker />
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
            {article.url && new URL(article.url).hostname + ' · '}{article.minutes} min read
          </p>
          {reading.missingImages && <p className="lazy-note">Some images are missing. Try “Download images” from the article menu.</p>}
          <div ref={prose} className="prose" dangerouslySetInnerHTML={markup} />
        </article>
      ) : <p role="status">Opening article…</p>}
      {reading && !article.archived && (
        <footer>
          <button className="lazy-button" disabled={archiving} onClick={archive}>
            <Archive size={18} aria-hidden="true" /> Archive article
          </button>
          {archiveError && <p className="lazy-error" role="alert">{archiveError}</p>}
        </footer>
      )}
    </main>
  )
}
