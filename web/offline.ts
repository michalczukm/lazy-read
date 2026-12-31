import { openDB, type DBSchema, type IDBPObjectStore } from 'idb'
import type { Article, Edit, Library, Progress, Reading } from '../shared'
import type { Change } from './library'
import { canSync, isLocal, locked, session } from './session'
import { deviceId, forgetPositions, localProgress, pendingProgress } from './progress'
import { account, api, ApiError, request, type Account } from './api'
import { acquireIcon, needsImages } from './import'

export type Undo = {
  token: string
  until: number
  action: Edit['action']
  id: string
  archived: boolean
  before?: string | null
  upNext: number | null
}
export type DeviceLibrary = Library & { readerId?: string, revision?: number, outbox: (Change & { opId: string })[], undo?: Undo[] }
export type Copy = { reading: Reading, images: Record<string, Blob>, missingImages?: boolean }
type StoredCopy = Copy & { contentVersion?: number }
export type Snapshot = { articles: Article[], copies: Record<string, Copy> }
export type DeviceSnapshot = Snapshot & { revision: number }

interface Device extends DBSchema {
  library: { key: string, value: DeviceLibrary }
  copies: { key: string, value: StoredCopy }
}

// Version 1 tabs can write unowned edits into the same outbox. Wait for them to close.
const storage = openDB<Device>('lazy-read', 2, {
  blocked() {
    window.dispatchEvent(new Event('libraryblocked'))
  },
  upgrade(db, previous) {
    if (previous) return
    db.createObjectStore('library')
    db.createObjectStore('copies')
  },
})

export type CopyStatus = 'complete' | 'text' | 'online'
export type Availability = Record<string, ReturnType<typeof availability>>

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

export async function siteIcon(origin: string, offline: boolean, declared?: Blob) {
  const started = session()
  return navigator.locks.request('icon:' + origin, async () => {
    const cache = await caches.open(iconCache)
    const cached = await cache.match(origin)
    if (started !== session() || locked()) return
    if (!declared && cached?.status === 200) return cached.blob()
    // Older misses only checked /favicon.ico and should retry with icon discovery.
    if (!declared && (offline || !navigator.onLine || Number(cached?.headers.get('Retry-At')) > Date.now())) return
    const result = declared ?? await acquireIcon(origin)
    if (result === undefined || started !== session() || locked()) return
    if (result instanceof Blob) {
      const bitmap = await createImageBitmap(result).catch(() => undefined)
      if (bitmap) {
        bitmap.close()
        await cache.put(origin, new Response(result)).catch(() => {})
        return result
      }
      if (declared) return
    }
    const retry = result && 'retryAfter' in result ? result.retryAfter : 86_400_000
    await cache.put(origin, new Response(null, {
      status: 204, headers: { 'Retry-At': String(Date.now() + retry) },
    })).catch(() => {})
  })
}

function normalize(data?: DeviceLibrary): DeviceLibrary {
  const readerId = account()?.readerId
  if (data && data.readerId !== readerId) throw new ApiError('Sign in to the account that owns this device library.', 401)
  const library = data ?? { articles: [], expiresAt: 0, outbox: [], readerId }
  library.outbox ??= []
  library.undo = library.undo?.filter(item => item.action === 'delete' || item.until > Date.now())
  for (const article of library.articles) article.upNext ??= null
  return library
}

export function visibleArticles(library: Pick<DeviceLibrary, 'articles' | 'undo'>) {
  const hidden = library.undo?.filter(item => item.action === 'delete')
  return hidden?.length ? library.articles.filter(article => !hidden.some(item => item.id === deviceId(article))) : library.articles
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
  if ((locked() && !nextSession) || opened !== session()) throw new DOMException('Session changed.', 'AbortError')
  let undo: (() => void) | undefined
  try {
    await change(current, tx.objectStore('copies'))
    if (nextSession) current.readerId = account(nextSession)?.readerId
    current.revision = (current.revision ?? 0) + 1
    await store.put(current, 'owner')
    if (nextSession) {
      if (opened !== session()) throw new DOMException('Session changed.', 'AbortError')
      const until = localStorage.getItem('cloudUntil')
      undo = () => {
        if (session() === nextSession) {
          if (opened) localStorage.setItem('session', opened)
          else localStorage.removeItem('session')
        }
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
  const { articles, revision = 0, undo } = normalize(await tx.objectStore('library').get('owner'))
  if (undo?.some(item => item.action === 'delete')) throw new Error('Deletion pending')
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

export function cloudSession({ readerId, email }: Account) {
  return JSON.stringify({ readerId, email, nonce: crypto.randomUUID() })
}

export async function replaceLibrary(
  data: Snapshot, cloud?: Account & { expiresAt: number }, check?: (device: DeviceLibrary) => void,
): Promise<void> {
  let previous: Article[] = []
  await updateLibrary((device, copies) => {
    check?.(device)
    previous = device.articles
    device.articles = data.articles
    device.expiresAt = cloud?.expiresAt ?? 0
    device.outbox = []
    delete device.undo
    return Promise.all([
      copies.clear(),
      ...data.articles.map(({ id, contentVersion }) => {
        const copy = data.copies[id]
        if (copy) return copies.put({ ...copy, contentVersion }, id)
      }),
    ])
  }, cloud && cloudSession(cloud))
  forgetIcons(previous.map(article => article.url).filter(Boolean), data.articles)
  forgetPositions()
}

export async function forgetLibrary(confirmed = false) {
  const started = session()
  const tx = (await storage).transaction(['library', 'copies'], 'readwrite')
  const library = tx.objectStore('library')
  const current = normalize(await library.get('owner'))
  if (started !== session() || locked() || isLocal() || current.outbox.length || current.undo?.some(item => item.action === 'delete') || pendingProgress()) return false
  if (!confirmed && current.articles.some(a => a.url && a.status === 'ready')) return 'confirm'
  try {
    if (current.readerId) localStorage.setItem('pendingLogout', current.readerId)
    localStorage.setItem('session', 'logout')
    await Promise.all([library.clear(), tx.objectStore('copies').clear(), tx.done])
  } catch (error) {
    if (started && session() === 'logout') localStorage.setItem('session', started)
    localStorage.removeItem('pendingLogout')
    throw error
  }
  localStorage.removeItem('cloudUntil')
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

export function availability(copy?: Copy): { status: CopyStatus, repair: boolean } {
  if (!copy) return { status: 'online', repair: false }
  const complete = copy.reading.images.every(path => copy.images[path])
  return { status: complete ? 'complete' : 'text', repair: !complete || needsImages(copy) }
}

export async function syncCopies(
  library: Library, online: boolean, active: () => boolean, report?: (state: Availability) => void,
) {
  const queue: Article[] = []
  const state: Availability = {}
  for (const article of visibleArticles(library)) {
    if (!active()) return
    if (article.status !== 'ready') continue
    const info = availability(await savedCopy(article))
    if (info.status !== 'online' || !online) state[article.id] = info
    if (online && !article.linkOnly && info.status !== 'complete') queue.push(article)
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
    const info = availability(copy)
    if (state[id]?.status === info.status && state[id].repair === info.repair) continue
    state[id] = info
    report?.({ ...state })
  }
  return state
}

export async function openReading(article: Article, urls: string[]): Promise<Reading & { progress: Progress, missingImages?: boolean }> {
  const started = session()
  const active = () => started === session() && canSync()
  let copy = await savedCopy(article)
  let progress = article.progress
  if (!copy && article.linkOnly) {
    // Cloud may have reassigned the ID before the updated Inbox reaches the screen.
    const current = (await savedLibrary())?.articles.find(a => deviceId(a) === deviceId(article))
    if (current) copy = await savedCopy(current)
  }
  if (!copy) {
    if (!active() || article.linkOnly) throw new ApiError('This article isn’t available on this device.', 404)
    const { progress: remote, ...reading } = await api<Reading & { progress: Progress }>('articles/' + article.id)
    progress = remote
    copy = { reading, images: {} }
  }
  if (active() && !article.linkOnly) await download(article.id, active, copy)
  if (started !== session()) throw new DOMException('Session changed.', 'AbortError')
  let html = copy.reading.html
  for (const path of copy.reading.images) {
    const blob = copy.images[path]
    const url = blob && URL.createObjectURL(blob)
    if (url) urls.push(url)
    html = html.replaceAll(`src="${path}"`, url ? `src="${url}"` : '')
  }
  return { ...copy.reading, html, progress: localProgress(article, progress), missingImages: copy.missingImages }
}
