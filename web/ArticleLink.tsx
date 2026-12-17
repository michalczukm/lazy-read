import { useState } from 'react'
import { ArrowUpRight, CircleCheck, Clock3, Cloud, Download, FileText } from 'lucide-react'
import type { Article } from '../shared'
import { messageFor } from './api'
import { articleName } from './ArticleActions'
import { retry } from './library'
import type { CopyStatus } from './offline'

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
        <span id={article.id + '-details'} className="lazy-note">
          {article.url ? new URL(article.url).hostname : 'Pasted text'} ·{' '}
          <span className="duration" title="Estimated reading time">
            <Clock3 size={14} aria-hidden="true" /> {article.minutes} min read
          </span> ·{' '}
          <span className="age">{saved}</span>{' '}
          <span className={'availability ' + status} title={label}>
            <Icon aria-hidden="true" size={16} />
            <span className="lazy-sr-only">{label}</span>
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
