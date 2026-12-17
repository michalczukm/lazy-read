import { openDB, type DBSchema, type IDBPObjectStore } from 'idb'
import type { Article, Library, Progress, Reading } from '../shared'
import type { Change } from './library'
import { isLocal, locked, session } from './session'
import { localProgress } from './progress'
import { api, ApiError, request } from './api'

export type DeviceLibrary = Library & { outbox: (Change & { opId: string })[] }
export type Copy = { reading: Reading, images: Record<string, Blob> }
interface Device extends DBSchema {
  library: { key: string, value: DeviceLibrary }
  copies: { key: string, value: Copy }
}

const storage = openDB<Device>('lazy-read', 1, {
  upgrade(db) {
    db.createObjectStore('library')
    db.createObjectStore('copies')
  },
})

export type CopyStatus = 'complete' | 'text' | 'online'
export type Availability = Record<string, CopyStatus>

function normalize(data?: DeviceLibrary): DeviceLibrary {
  const library = data ?? { articles: [], expiresAt: 0, outbox: [] }
  library.outbox ??= []
  for (const article of library.articles) article.upNext ??= null
  return library
}

export async function savedLibrary() {
  const saved = await (await storage).get('library', 'owner')
  return saved && normalize(saved)
}

type Copies = IDBPObjectStore<Device, ['library', 'copies'], 'copies', 'readwrite'>

export async function updateLibrary(change: (library: DeviceLibrary, copies: Copies) => void) {
  const opened = session()
  const tx = (await storage).transaction(['library', 'copies'], 'readwrite')
  const store = tx.objectStore('library')
  const current = normalize(await store.get('owner'))
  if (locked() || opened !== session()) throw new DOMException('Session changed.', 'AbortError')
  change(current, tx.objectStore('copies'))
  await Promise.all([store.put(current, 'owner'), tx.done])
  return current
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
    const response = await request(path).catch(() => undefined)
    if (!response?.ok || !response.headers.get('Content-Type')?.startsWith('image/')) continue
    const blob = await response.blob()
    const image = await createImageBitmap(blob).catch(() => undefined)
    if (!image) continue
    image.close()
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
  const queue = library.articles.filter(article => article.status === 'ready')
  const ids = new Set(queue.map(article => article.id))
  if (online) {
    const saved = await db.getAllKeys('copies')
    if (!active()) return
    await Promise.all(saved.filter(id => !ids.has(id)).map(id => db.delete('copies', id)))
    if (!active()) return
    await db.put('library', { ...library, outbox: [] }, 'owner')
  }
  const state: Availability = {}
  for (const { id } of queue) {
    if (!active()) return
    let copy
    try {
      copy = online ? await download(id, active) : await db.get('copies', id)
    } catch {
      if (!active()) return
      copy = await db.get('copies', id)
    }
    if (!active()) return
    const complete = copy?.reading.images.every(path => copy?.images[path])
    state[id] = !copy ? 'online' : complete ? 'complete' : 'text'
    report({ ...state })
  }
  return state
}

export async function openReading(article: Article, urls: string[]): Promise<Reading & { progress: Progress }> {
  const copy = await (await storage).get('copies', article.id)
  if (copy) {
    let html = copy.reading.html
    for (const [path, blob] of Object.entries(copy.images)) {
      const url = URL.createObjectURL(blob)
      urls.push(url)
      html = html.replaceAll(`src="${path}"`, `src="${url}"`)
    }
    return { ...copy.reading, html, progress: localProgress(article.id, article.progress) }
  }
  if (isLocal()) throw new ApiError('This article isn’t available on this device.', 404)
  const reading = await api<Reading & { progress: Progress }>('articles/' + article.id)
  return { ...reading, progress: localProgress(article.id, reading.progress) }
}
