import { openDB, type DBSchema, type IDBPObjectStore } from 'idb'
import type { Article, Library, Progress, Reading } from '../shared'
import type { Change } from './library'
import { canSync, isLocal, locked, session } from './session'
import { deviceId, forgetPositions, localProgress, pendingProgress } from './progress'
import { api, ApiError, request } from './api'
import { acquireIcon } from './import'

export type DeviceLibrary = Library & { revision?: number, outbox: (Change & { opId: string })[] }
export type Copy = { reading: Reading, images: Record<string, Blob>, missingImages?: boolean }
type StoredCopy = Copy & { contentVersion?: number }
export type Snapshot = { articles: Article[], copies: Record<string, Copy> }
export type DeviceSnapshot = Snapshot & { revision: number }

interface Device extends DBSchema {
  library: { key: string, value: DeviceLibrary }
  copies: { key: string, value: StoredCopy }
}

const storage = openDB<Device>('lazy-read', 1, {
  upgrade(db) {
    db.createObjectStore('library')
    db.createObjectStore('copies')
  },
})

export type CopyStatus = 'complete' | 'text' | 'online'
export type Availability = Record<string, CopyStatus>

const iconCache = 'lazy-read-icons'

export function clearIcons() {
  return caches.delete(iconCache)
}

export function forgetIcons(removed: string[], kept: Article[]) {
  if (!removed.length) return
  const unused = new Set(removed.map(url => new URL(url).origin))
  for (const article of kept) {
    if (article.url) unused.delete(new URL(article.url).origin)
  }
  for (const origin of unused) {
    // Queue deletion behind any icon still downloading for this site.
    void navigator.locks.request('icon:' + origin, async () => {
      const cache = await caches.open(iconCache)
      await cache.delete(origin)
    }).catch(() => {})
  }
}

export async function siteIcon(origin: string, offline: boolean) {
  const started = session()
  return navigator.locks.request('icon:' + origin, async () => {
    const cache = await caches.open(iconCache)
    const cached = await cache.match(origin)
    if (started !== session() || locked()) return
    if (cached?.status === 200) return cached.blob()
    if (offline || !navigator.onLine || Number(cached?.headers.get('Expires-At')) > Date.now()) return
    const result = await acquireIcon(origin)
    if (!result || started !== session() || locked()) return
    const response = result instanceof Blob ? new Response(result) : new Response(null, {
      status: 204, headers: { 'Expires-At': String(Date.now() + result.retryAfter) },
    })
    await cache.put(origin, response).catch(() => {})
    if (result instanceof Blob) return result
  })
}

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
    await change(current, tx.objectStore('copies'))
    current.revision = (current.revision ?? 0) + 1
    await store.put(current, 'owner')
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
    if (copy && copy.contentVersion === article.contentVersion) copies[article.id] = copy
    const { paragraph, version } = localProgress(article)
    article.progress = { paragraph, version }
    delete article.captureId
  }))
  if (locked() || started !== session()) throw new DOMException('Session changed.', 'AbortError')
  return { articles, copies, revision }
}

export function matchesSnapshot(device: DeviceLibrary, expected: DeviceSnapshot) {
  return (device.revision ?? 0) === expected.revision &&
    device.articles.length === expected.articles.length &&
    device.articles.every((article, index) => {
      const current = localProgress(article)
      const saved = expected.articles[index]
      return saved.id === article.id && current.paragraph === saved.progress.paragraph && current.version === saved.progress.version
    })
}

export async function replaceLibrary(
  data: Snapshot, expiresAt = 0, check?: (device: DeviceLibrary) => void,
): Promise<void> {
  let previous: Article[] = []
  await updateLibrary((device, copies) => {
    check?.(device)
    previous = device.articles
    device.articles = data.articles
    device.expiresAt = expiresAt
    device.outbox = []
    return Promise.all([
      copies.clear(),
      ...data.articles.map(({ id, contentVersion }) => {
        const copy = data.copies[id]
        if (copy) return copies.put({ ...copy, contentVersion }, id)
      }),
    ])
  }, expiresAt ? crypto.randomUUID() : undefined)
  forgetIcons(previous.map(article => article.url).filter(Boolean), data.articles)
  forgetPositions()
}

export async function forgetLibrary(confirmed = false) {
  const started = session()
  const tx = (await storage).transaction(['library', 'copies'], 'readwrite')
  const library = tx.objectStore('library')
  const current = normalize(await library.get('owner'))
  if (started !== session() || locked() || isLocal() || current.outbox.length || pendingProgress()) return false
  if (!confirmed && current.articles.some(a => a.url && a.status === 'ready')) return 'confirm'
  await Promise.all([library.clear(), tx.objectStore('copies').clear(), tx.done])
  return true
}

export async function savedCopy({ id, contentVersion }: Article) {
  const copy = await (await storage).get('copies', id)
  return copy?.contentVersion === contentVersion ? copy : undefined
}

async function saveDownload({ id, contentVersion }: Article, copy: Copy, active: () => boolean) {
  const tx = (await storage).transaction(['library', 'copies'], 'readwrite')
  const current = await tx.objectStore('library').get('owner')
  const article = current?.articles.find(item => item.id === id)
  if (!active() || article?.status !== 'ready' || article.contentVersion !== contentVersion) {
    throw new DOMException('Article changed.', 'AbortError')
  }
  await Promise.all([tx.objectStore('copies').put({ ...copy, contentVersion }, id), tx.done])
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

function availability(copy?: Copy): CopyStatus {
  if (!copy) return 'online'
  return copy.reading.images.every(path => copy.images[path]) ? 'complete' : 'text'
}

export async function syncCopies(
  library: Library, online: boolean, active: () => boolean, report?: (state: Availability) => void,
) {
  const queue: Article[] = []
  const state: Availability = {}
  for (const article of library.articles) {
    if (!active()) return
    if (article.status !== 'ready') continue
    const status = availability(await savedCopy(article))
    if (status !== 'online' || !online) state[article.id] = status
    if (online && !article.linkOnly && status !== 'complete') queue.push(article)
  }
  if (!active()) return
  report?.(queue.length ? { ...state } : state)
  for (const article of queue) {
    const { id } = article
    if (!active()) return
    let copy
    try {
      copy = await download(id, active, await savedCopy(article), next => saveDownload(article, next, active))
    } catch {
      if (!active()) return
      copy = await savedCopy(article)
    }
    if (!active()) return
    const status = availability(copy)
    if (state[id] === status) continue
    state[id] = status
    report?.({ ...state })
  }
  return state
}

export async function openReading(article: Article, urls: string[]): Promise<Reading & { progress: Progress, missingImages?: boolean }> {
  let copy = await savedCopy(article)
  if (!copy && article.linkOnly) {
    // Cloud may have reassigned the ID before the updated Inbox reaches the screen.
    const current = (await savedLibrary())?.articles.find(a => deviceId(a) === deviceId(article))
    if (current) copy = await savedCopy(current)
  }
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
    return { ...copy.reading, html, progress: localProgress(article), missingImages: copy.missingImages }
  }
  if (!canSync() || article.linkOnly) throw new ApiError('This article isn’t available on this device.', 404)
  const reading = await api<Reading & { progress: Progress }>('articles/' + article.id)
  return { ...reading, progress: localProgress(article, reading.progress) }
}
