import { openDB, type DBSchema } from 'idb'
import type { Article, Library, Progress, Reading } from '../shared'
import { localProgress } from './progress'
import { api, ApiError } from './api'

type Copy = { reading: Reading, images: Record<string, Blob> }
interface Device extends DBSchema {
  library: { key: string, value: Library }
  copies: { key: string, value: Copy }
}

const storage = openDB<Device>('lazy-read', 1, {
  upgrade(db) {
    db.createObjectStore('library')
    db.createObjectStore('copies')
  },
})

export type Availability = Record<string, 'Available offline' | 'Text only' | 'Online only'>

export async function savedLibrary() {
  return (await storage).get('library', 'owner')
}

export async function forgetLibrary() {
  const db = await storage
  const tx = db.transaction(['library', 'copies'], 'readwrite')
  await Promise.all([tx.objectStore('library').clear(), tx.objectStore('copies').clear(), tx.done])
}

async function download(id: string, active: () => boolean) {
  const db = await storage
  let copy = await db.get('copies', id)
  if (!copy) {
    if (!active()) return
    const reading = await api<Reading>('articles/' + id)
    if (!active()) return
    copy = { reading, images: {} }
    await db.put('copies', copy, id)
  }
  for (const path of copy.reading.images) {
    if (copy.images[path]) continue
    if (!active()) return
    const response = await fetch(path, { cache: 'no-store' }).catch(() => undefined)
    if (response?.status === 401) throw new ApiError('Sign in again.', 401)
    if (!response?.ok || !response.headers.get('Content-Type')?.startsWith('image/')) continue
    const blob = await response.blob()
    if (!active()) return
    copy.images[path] = blob
    await db.put('copies', copy, id)
  }
  return copy
}

export async function syncCopies(
  library: Library, online: boolean, active: () => boolean, report: (state: Availability) => void,
) {
  const db = await storage
  const queue = library.articles.filter(article => !article.archived && article.status === 'ready')
  const ids = new Set(queue.map(article => article.id))
  if (online) {
    const saved = await db.getAllKeys('copies')
    if (!active()) return
    await Promise.all(saved.filter(id => !ids.has(id)).map(id => db.delete('copies', id)))
    if (!active()) return
    await db.put('library', library, 'owner')
  }
  const state: Availability = {}
  for (const { id } of queue) {
    if (!active()) return
    let copy
    try {
      copy = online ? await download(id, active) : await db.get('copies', id)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) throw error
      copy = await db.get('copies', id)
    }
    if (!active()) return
    const complete = copy?.reading.images.every(path => copy?.images[path])
    state[id] = !copy ? 'Online only' : complete ? 'Available offline' : 'Text only'
    report({ ...state })
  }
  return state
}

export async function openReading(article: Article, urls: string[]): Promise<Reading & { progress: Progress }> {
  try {
    const reading = await api<Reading & { progress: Progress }>('articles/' + article.id)
    return { ...reading, progress: localProgress(article.id, reading.progress) }
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) throw error
    const copy = await (await storage).get('copies', article.id)
    if (!copy) throw error
    let html = copy.reading.html
    for (const [path, blob] of Object.entries(copy.images)) {
      const url = URL.createObjectURL(blob)
      urls.push(url)
      html = html.replaceAll(`src="${path}"`, `src="${url}"`)
    }
    return { ...copy.reading, html, progress: localProgress(article.id, article.progress) }
  }
}
