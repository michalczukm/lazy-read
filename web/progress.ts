import { readingMinutes } from '../content/text'
import type { Library, Progress } from '../shared'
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

export function localProgress(id: string, remote: Progress): Progress {
  const local = stored(id)
  return local && (local.pending || local.version > remote.version) ? local : remote
}

async function send(id: string, position: Position, opened: string | null): Promise<Progress> {
  const { paragraph, version: base, remainingMinutes } = position
  const saved = await api<Progress>('articles/' + id + '/progress', { base, paragraph, remainingMinutes }, true)
  if (opened !== session()) return saved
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
  return canSync() ? send(id, current, opened) : saved
}

function upload(id: string, position: Position) {
  const opened = session()
  const key = opened + ':' + id
  const active = uploads.get(key)
  if (active) return active
  const request = send(id, position, opened).finally(() => uploads.delete(key))
  uploads.set(key, request)
  return request
}

export function remapProgress(id: string, mapped: string) {
  const position = stored(id)
  if (!position) return
  if (position.pending) localStorage.setItem(prefix + mapped, JSON.stringify(position))
  localStorage.removeItem(prefix + id)
}

export function saveProgress(id: string, previous: Progress, paragraph: number, remainingMinutes: number | null) {
  const current = stored(id)
  const version = current?.paragraph === previous.paragraph
    ? Math.max(previous.version, current.version)
    : previous.version
  const position = { version, paragraph, remainingMinutes, pending: true }
  // pagehide can close the page before an asynchronous write completes.
  localStorage.setItem(prefix + id, JSON.stringify(position))
  if (canSync()) void upload(id, position).catch(() => {})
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
  forgetPositions(new Set(library.articles.map(article => article.id).filter(id => !replaced.has(id))))
  for (const article of library.articles) {
    if (opened !== session() || !canSync()) return
    const position = stored(article.id)
    if (!position?.pending) continue
    try {
      article.progress = await upload(article.id, position)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) throw error
      if (opened === session() && error instanceof ApiError && error.status === 404) localStorage.removeItem(prefix + article.id)
    }
  }
}
