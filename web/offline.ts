import { openDB, type DBSchema, type IDBPObjectStore } from 'idb'
import type { Article, Library, Progress, Reading } from '../shared'
import type { Change } from './library'
import { canSync, isLocal, locked, session } from './session'
import { forgetPositions, localProgress, pendingProgress } from './progress'
import { api, ApiError, request } from './api'

export type DeviceLibrary = Library & { revision?: number, outbox: (Change & { opId: string })[] }
export type Copy = { reading: Reading, images: Record<string, Blob> }
export type Snapshot = { articles: Article[], copies: Record<string, Copy> }
export type DeviceSnapshot = Snapshot & { revision: number }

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

export async function updateLibrary(
  change: (library: DeviceLibrary, copies: Copies) => void | Promise<unknown>, nextSession?: string,
) {
  const opened = session()
  const tx = (await storage).transaction(['library', 'copies'], 'readwrite')
  const store = tx.objectStore('library')
  const current = normalize(await store.get('owner'))
  if (locked() || opened !== session()) throw new DOMException('Session changed.', 'AbortError')
  let undo: (() => void) | undefined
  try {
    const writes = change(current, tx.objectStore('copies'))
    current.revision = (current.revision ?? 0) + 1
    await Promise.all([writes, store.put(current, 'owner')])
    if (nextSession) {
      if (!opened || opened !== session()) throw new DOMException('Session changed.', 'AbortError')
      const until = localStorage.getItem('cloudUntil')
      undo = () => {
        if (session() === nextSession) localStorage.setItem('session', opened)
        if (until === null) localStorage.removeItem('cloudUntil')
        else localStorage.setItem('cloudUntil', until)
      }
      if (current.expiresAt) localStorage.setItem('cloudUntil', String(current.expiresAt))
      else localStorage.removeItem('cloudUntil')
      localStorage.setItem('session', nextSession)
    }
    await tx.done
  } catch (error) {
    try { tx.abort() } catch {}
    await tx.done.catch(() => {})
    undo?.()
    throw error
  }
  return current
}

export async function snapshot(): Promise<DeviceSnapshot> {
  const started = session()
  const tx = (await storage).transaction(['library', 'copies'])
  const { articles, revision = 0 } = normalize(await tx.objectStore('library').get('owner'))
  const copies: Record<string, Copy> = {}
  await Promise.all(articles.map(async article => {
    const copy = await tx.objectStore('copies').get(article.id)
    if (copy) copies[article.id] = copy
    const { paragraph, version } = localProgress(article.id, article.progress)
    article.progress = { paragraph, version }
  }))
  if (locked() || started !== session()) throw new DOMException('Session changed.', 'AbortError')
  return { articles, copies, revision }
}

export function matchesSnapshot(device: DeviceLibrary, expected: DeviceSnapshot) {
  return (device.revision ?? 0) === expected.revision &&
    device.articles.length === expected.articles.length &&
    device.articles.every(({ id, progress }, index) => {
      const current = localProgress(id, progress)
      const saved = expected.articles[index]
      return saved.id === id && current.paragraph === saved.progress.paragraph && current.version === saved.progress.version
    })
}

export async function replaceLibrary(
  data: Snapshot, expiresAt = 0, check?: (device: DeviceLibrary) => void,
): Promise<void> {
  await updateLibrary((device, copies) => {
    check?.(device)
    device.articles = data.articles
    device.expiresAt = expiresAt
    device.outbox = []
    return Promise.all([
      copies.clear(),
      ...Object.entries(data.copies).map(([id, copy]) => copies.put(copy, id)),
    ])
  }, expiresAt ? crypto.randomUUID() : undefined)
  forgetPositions()
}

export async function forgetLibrary() {
  const started = session()
  const tx = (await storage).transaction(['library', 'copies'], 'readwrite')
  const library = tx.objectStore('library')
  const current = normalize(await library.get('owner'))
  if (started !== session() || locked() || isLocal() || current.outbox.length || pendingProgress()) return false
  await Promise.all([library.clear(), tx.objectStore('copies').clear(), tx.done])
  return true
}

export async function savedCopy(id: string) {
  return (await storage).get('copies', id)
}

export async function download(
  id: string, active: () => boolean, copy?: Copy, save?: (copy: Copy) => Promise<unknown>,
) {
  if (!copy) {
    if (!active()) return
    const { progress, ...reading } = await api<Reading & { progress: Progress }>('articles/' + id)
    if (!active()) return
    copy = { reading, images: {} }
    await save?.(copy)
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
    await save?.(copy)
  }
  return copy
}

export async function syncCopies(
  library: Library, online: boolean, active: () => boolean, report: (state: Availability) => void,
) {
  const db = await storage
  const queue = library.articles.filter(article => article.status === 'ready')
  const state: Availability = {}
  for (const { id } of queue) {
    if (!active()) return
    let copy
    try {
      copy = await db.get('copies', id)
      if (online) copy = await download(id, active, copy, next => db.put('copies', next, id))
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
    if (!canSync()) {
      for (const path of copy.reading.images) html = html.replaceAll(`src="${path}"`, '')
    }
    return { ...copy.reading, html, progress: localProgress(article.id, article.progress) }
  }
  if (!canSync()) throw new ApiError('This article isn’t available on this device.', 404)
  const reading = await api<Reading & { progress: Progress }>('articles/' + article.id)
  return { ...reading, progress: localProgress(article.id, reading.progress) }
}
