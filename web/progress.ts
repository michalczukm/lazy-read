import { readingMinutes } from '../content/text'
import type { Article, Library, Progress } from '../shared'
import { api, ApiError } from './api'
import { canSync, session } from './session'

type Position = Progress & { pending: boolean, remainingMinutes?: number | null }
export const readingBlocks = 'p,h1,h2,h3,h4,h5,h6,li,pre,figure,table,blockquote'

export function estimateRemaining(blocks: NodeListOf<Element>, paragraph: number) {
  if (!paragraph || !blocks[paragraph - 1]) return null
  let words = 0
  let previous: Element | undefined
  for (let i = paragraph - 1; i < blocks.length; i++) {
    const block = blocks[i]
    if (previous?.contains(block)) continue
    words += block.textContent?.match(/\S+/g)?.length ?? 0
    previous = block
  }
  return readingMinutes(words)
}

export function remainingMinutes(html: string, paragraph: number) {
  if (!paragraph) return null
  const template = document.createElement('template')
  template.innerHTML = html
  return estimateRemaining(template.content.querySelectorAll(readingBlocks), paragraph)
}

const prefix = 'position:'
const uploads = new Map<string, Promise<Progress>>()

function stored(id: string): Position | null {
  return JSON.parse(localStorage.getItem(prefix + id) ?? 'null')
}

export function deviceId(article: Article) {
  return article.captureId ?? article.id
}

export function localProgress(article: Article, remote = article.progress): Progress {
  const local = stored(deviceId(article))
  return local && (local.pending || local.version > remote.version) ? local : remote
}

async function send(article: Article, position: Position, opened: string | null): Promise<Progress> {
  const { paragraph, version: base, remainingMinutes } = position
  const saved = await api<Progress>('articles/' + article.id + '/progress', { base, paragraph, remainingMinutes }, true)
  if (opened !== session()) return saved
  const id = deviceId(article)
  const current = stored(id)
  if (!current?.pending || current.version !== base) return saved
  if (current.paragraph === paragraph) {
    localStorage.setItem(prefix + id, JSON.stringify({ ...saved, pending: false }))
    return saved
  }
  if (saved.paragraph === paragraph) {
    current.version = saved.version
    localStorage.setItem(prefix + id, JSON.stringify(current))
  }
  return canSync() ? send(article, current, opened) : saved
}

function upload(article: Article, position: Position) {
  const opened = session()
  const key = opened + ':' + article.id
  const active = uploads.get(key)
  if (active) return active
  const request = send(article, position, opened).finally(() => uploads.delete(key))
  uploads.set(key, request)
  return request
}

export function saveProgress(article: Article, previous: Progress, paragraph: number, remainingMinutes: number | null) {
  const id = deviceId(article)
  const current = stored(id)
  const version = current?.paragraph === previous.paragraph
    ? Math.max(previous.version, current.version)
    : previous.version
  const position = { version, paragraph, remainingMinutes, pending: true }
  // pagehide can close the page before an asynchronous write completes.
  localStorage.setItem(prefix + id, JSON.stringify(position))
  if (canSync()) void upload(article, position).catch(() => {})
  return position
}

function removePositions(remove: (id: string) => boolean) {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(prefix) && remove(key.slice(prefix.length))) localStorage.removeItem(key)
  }
}

export function forgetPositions(keep = new Set<string>()) {
  removePositions(id => !keep.has(id))
}

export function pendingProgress() {
  return Object.keys(localStorage).some(key => key.startsWith(prefix) && stored(key.slice(prefix.length))?.pending)
}

export async function syncProgress(library: Library, replaced: Set<string>) {
  const opened = session()
  forgetPositions(new Set(library.articles.filter(a => !replaced.has(a.id)).map(deviceId)))
  for (const article of library.articles) {
    if (opened !== session() || !canSync()) return
    const position = stored(deviceId(article))
    if (!position?.pending) continue
    try {
      article.progress = await upload(article, position)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) throw error
      if (opened === session() && error instanceof ApiError && error.status === 404) localStorage.removeItem(prefix + deviceId(article))
    }
  }
}
