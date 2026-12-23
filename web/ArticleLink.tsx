import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, CircleCheck, Cloud, Download, FileText } from 'lucide-react'
import type { Article } from '../shared'
import { messageFor } from './api'
import { articleName } from './ArticleActions'
import { retry } from './library'
import { siteIcon, type CopyStatus } from './offline'

const availabilityIcons = {
  complete: { label: 'Available offline', Icon: CircleCheck },
  text: { label: 'Text only', Icon: FileText },
  online: { label: 'Online only', Icon: Cloud },
  downloading: { label: 'Downloading…', Icon: Download },
}

function calendarDay(timestamp: number) {
  const date = new Date(timestamp)
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000
}

function age(timestamp: number) {
  const days = calendarDay(Date.now()) - calendarDay(timestamp)
  return days <= 0 ? 'Today' : days === 1 ? '1 day ago' : days + ' days ago'
}

function SiteIcon({ origin, initial, offline }: { origin?: string, initial: string, offline: boolean }) {
  const tile = useRef<HTMLSpanElement>(null)
  const [src, setSrc] = useState<string>()
  useEffect(() => {
    if (!origin) return
    let url: string | undefined
    let closed = false
    const observer = new IntersectionObserver(([entry]) => {
      if (closed || !entry.isIntersecting) return
      observer.disconnect()
      siteIcon(origin, offline).then(image => {
        if (!image || closed) return
        url = URL.createObjectURL(image)
        setSrc(url)
      }).catch(() => {})
    })
    observer.observe(tile.current!)
    return () => {
      closed = true
      observer.disconnect()
      if (url) URL.revokeObjectURL(url)
    }
  }, [origin, offline])

  return (
    <span ref={tile} aria-hidden="true" className="site-icon">
      {src ? <img src={src} alt="" draggable={false} onError={() => setSrc(undefined)} />
        : origin ? initial.toUpperCase() : <FileText size={18} />}
    </span>
  )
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
  const saved = age(article.createdAt)
  const url = article.url ? new URL(article.url) : undefined
  const source = url?.hostname.replace(/^www\./, '') || 'Pasted text'
  const icon = <SiteIcon key={url?.origin} origin={url?.origin} initial={source[0]} offline={offline || article.status === 'preparing'} />

  async function tryAgain() {
    setError('')
    setBusy(true)
    try {
      await retry(article.id)
      await refresh()
    } catch (error) {
      setError(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  if (article.status === 'ready') {
    const status = availability ?? (offline ? 'online' : 'downloading')
    const { label, Icon } = availabilityIcons[status]
    return (
      <button disabled={offline && status === 'online'} aria-describedby={article.id + '-details'}
        id={article.id} className="article-link" aria-label={name} onClick={() => open(article.id)}>
        <strong>{name}</strong>
        <span id={article.id + '-details'} className="lazy-note article-details">
          <span className="source">{icon}{source}</span>
          <span>
            <span className="duration" title="Estimated reading time">
              {article.minutes} min<span className="lazy-sr-only"> read</span>
            </span> ·{' '}
            <span className="age">{saved}{' '}
              <span className={'availability ' + status} title={label}>
                <Icon aria-hidden="true" size={16} />
                <span className="lazy-sr-only">{label}</span>
              </span>
            </span>
          </span>
        </span>
      </button>
    )
  }
  return (
    <div className="unprepared">
      <a className="article-link" href={offline ? undefined : article.url} aria-disabled={offline}
        target="_blank" rel="noopener noreferrer">
        <strong>{name}</strong>
        <span className="lazy-note">
          {icon}
          {article.status === 'preparing' ? offline ? 'Waiting for connection' : 'Preparing…' : 'Reader unavailable'}
          {' · '}<span className="age">{saved}</span>
          {!offline && <> · <span className="original">Original <ArrowUpRight aria-hidden="true" size={15} /></span></>}
        </span>
      </a>
      {article.status === 'failed' && (
        <button className="lazy-button lazy-button--text" disabled={busy} onClick={tryAgain}>Retry</button>
      )}
      {error && <p className="lazy-error" role="alert">{error}</p>}
    </div>
  )
}
