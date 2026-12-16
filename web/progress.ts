import type { Library, Progress } from '../shared'
import { api, ApiError } from './api'

type Position = Progress & { pending: boolean }
const prefix = 'position:'

function stored(id: string): Position | null {
  return JSON.parse(localStorage.getItem(prefix + id) ?? 'null')
}

export function localProgress(id: string, remote: Progress): Progress {
  const local = stored(id)
  return local && (local.pending || local.version > remote.version) ? local : remote
}

async function upload(id: string, position: Position) {
  const { paragraph, version: base } = position
  const saved = await api<Progress>('articles/' + id + '/progress', { base, paragraph }, true)
  const current = stored(id)
  if (current?.pending && current.paragraph === paragraph && current.version === base) {
    localStorage.setItem(prefix + id, JSON.stringify({ ...saved, pending: false }))
  }
  return saved
}

export async function saveProgress(id: string, previous: Progress, paragraph: number) {
  const current = stored(id)
  const version = current && !current.pending && current.paragraph === previous.paragraph
    ? Math.max(previous.version, current.version)
    : previous.version
  const position = { version, paragraph, pending: true }
  // pagehide can close the page before an asynchronous write completes.
  localStorage.setItem(prefix + id, JSON.stringify(position))
  if (!navigator.onLine) return position
  try {
    return await upload(id, position)
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) window.dispatchEvent(new Event('expired'))
    return position
  }
}

export function forgetPositions(keep = new Set<string>()) {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(prefix) && !keep.has(key.slice(prefix.length))) localStorage.removeItem(key)
  }
}

export async function syncProgress(library: Library) {
  forgetPositions(new Set(library.articles.map(article => article.id)))
  for (const article of library.articles) {
    const position = stored(article.id)
    if (!position?.pending) continue
    try {
      article.progress = await upload(article.id, position)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) throw error
      if (error instanceof ApiError && error.status === 404) localStorage.removeItem(prefix + article.id)
    }
  }
}
