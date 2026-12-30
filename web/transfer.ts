import type { Article, Library } from '../shared'
import { normalizedUrl } from '../server/url'
import { api, ApiError, previewAccount } from './api'
import {
  download, matchesSnapshot, replaceLibrary, savedLibrary, snapshot, syncCopies, updateLibrary,
  type Copy, type Snapshot,
} from './offline'
import { deviceArticle, pending, syncCloud } from './library'
import { forgetPositions, pendingProgress, remainingMinutes } from './progress'
import { canSync, isLocal, session } from './session'
import { detachTheme } from './theme'
import { shellReady } from './register'

type Priorities = { ids: string[], version: number }
export type Choices = Record<string, 'device' | 'cloud'>

function check(valid: unknown): asserts valid {
  if (!valid) throw new ApiError('Your library changed. Preview the transfer again.', 409)
}

function key(article: Article) {
  return article.url ? normalizedUrl(new URL(article.url)) : article.id
}

function markup(copy: Copy) {
  const template = document.createElement('template')
  template.innerHTML = copy.reading.html
  for (const img of template.content.querySelectorAll('img')) {
    img.src = String(copy.reading.images.indexOf(img.getAttribute('src')!))
  }
  return template.innerHTML
}

async function equal(a?: Copy, b?: Copy) {
  if (!a || !b) return a === b
  if (a.reading.byline !== b.reading.byline || a.reading.language !== b.reading.language) return false
  if (markup(a) !== markup(b) || a.reading.images.length !== b.reading.images.length) return false
  for (const [i, path] of a.reading.images.entries()) {
    const left = new Uint8Array(await a.images[path].arrayBuffer())
    const right = new Uint8Array(await b.images[b.reading.images[i]].arrayBuffer())
    if (left.length !== right.length || !left.every((byte, index) => byte === right[index])) return false
  }
  return true
}

async function cloudCopy(article: Article, active: () => boolean) {
  if (article.linkOnly || article.status !== 'ready') return
  const copy = await download(article.id, active)
  if (!copy || !copy.reading.images.every(path => copy.images[path])) {
    throw new ApiError('Download incomplete. Check your connection and try again.', 503)
  }
  return copy
}

async function availableId(id: string, retired: Set<string>) {
  while (retired.has(id)) {
    // A lost import response must resolve to the same new UUID on every retry.
    const input = new TextEncoder().encode('lazy-read/replacement/' + id)
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', input))
    const hex = Array.from(hash.slice(0, 16), byte => byte.toString(16).padStart(2, '0')).join('')
    id = [hex.slice(0, 8), hex.slice(8, 12), '8' + hex.slice(13, 16), '8' + hex.slice(17, 20), hex.slice(20)].join('-')
  }
  return id
}

export function excerpt(copy?: Copy, other?: Copy) {
  if (!copy) return 'Link only'
  const template = document.createElement('template')
  template.innerHTML = copy.reading.html
  const text = template.content.textContent?.trim() ?? ''
  const { byline, language } = copy.reading
  return [
    byline !== other?.reading.byline && (byline || 'No byline'),
    language !== other?.reading.language && (language || 'Language unspecified'),
    text.slice(0, 100) + (text.length > 100 ? '…' : ''),
  ].filter(Boolean).join(' · ')
}

export async function preview() {
  const account = previewAccount()
  check(account)
  const local = await snapshot()
  const cloud = await api<Library>('library')
  const priorities = await api<Priorities>('priorities')
  const retired = new Set(await api<string[]>('retired'))
  const existing = new Map(cloud.articles.map(article => [key(article), article]))
  const items = []
  for (const device of local.articles) {
    const id = await availableId(device.id, retired)
    const remote = existing.get(device.url ? key(device) : id)
    const deleted = !remote && id !== device.id
    const copy = local.copies[device.id]
    const other = remote && !device.url ? await cloudCopy(remote, isLocal) : undefined
    const changed = !!remote && !device.url && (device.title !== remote.title || !await equal(copy, other))
    const conflict = deleted || (!!remote && (changed || device.archived !== remote.archived))
    items.push({ device, remote, copy, other, conflict, changed, deleted, id, opId: crypto.randomUUID() })
  }
  const matches = items.filter(item => item.remote).length
  return { account, local, cloud, priorities, items, matches, additions: items.length - matches }
}

export type Preview = Awaited<ReturnType<typeof preview>>

async function encode(copy?: Copy) {
  const images: Record<string, { type: string, data: string }> = {}
  for (const path of copy?.reading.images ?? []) {
    const blob = copy!.images[path]
    const data = await new Promise<string>((resolve, reject) => {
      const file = new FileReader()
      file.onload = () => resolve(String(file.result).split(',')[1])
      file.onerror = () => reject(file.error)
      file.readAsDataURL(blob)
    })
    images[path] = { type: blob.type, data }
  }
  return images
}

function resolve(item: Preview['items'][number], choices: Choices) {
  const { device, remote, changed, conflict } = item
  check(!conflict || choices[device.id])
  const keepCloud = !!remote && (!conflict || choices[device.id] === 'cloud')
  const selected = keepCloud ? remote : device
  const copy = keepCloud && !device.url ? item.other : item.copy
  let progress = selected.progress
  if (remote && !changed) {
    progress = device.progress.paragraph > remote.progress.paragraph ? device.progress : remote.progress
  }
  const article = { ...selected, id: item.id, progress }
  const metadata = remote?.linkOnly && (!remote.title || !remote.minutes) && device.minutes
    ? { title: device.title, minutes: device.minutes } : undefined
  const upload = !remote || !keepCloud || progress.paragraph !== remote.progress.paragraph || !!metadata
  return { ...item, id: remote?.id ?? item.id, article, copy, metadata, upload }
}

export async function transfer(plan: Preview, choices: Choices, active: () => boolean) {
  const { local, cloud, priorities } = plan
  check(plan.account === previewAccount())
  const items = plan.items.filter(item => !item.deleted || choices[item.device.id] !== 'cloud')
    .map(item => resolve(item, choices))
  const latest = await api<Library>('library')
  check(JSON.stringify(latest.articles) === JSON.stringify(cloud.articles))
  check((await api<Priorities>('priorities')).version === priorities.version)
  const current = await savedLibrary()
  check(active() && (current ? matchesSnapshot(current, local) : !local.revision))
  for (const { id, article, remote, copy, opId, upload, changed, metadata } of items) {
    if (!upload) continue
    const { paragraph } = article.progress
    const estimate = article.url && copy ? remainingMinutes(copy.reading.html, paragraph) : undefined
    let body
    if (remote && !changed) {
      body = { opId, merge: remote, archived: article.archived, paragraph, remainingMinutes: estimate, ...metadata }
    } else if (article.url) {
      body = { opId, article: { ...article, remainingMinutes: estimate }, reading: null, images: {} }
    } else {
      body = { opId, article, reading: copy?.reading ?? null, images: await encode(copy), replace: remote }
    }
    check(active())
    const saved = await api<{ id: string }>('import', body)
    check(saved.id === id)
  }
  const archived = new Set(items.filter(item => item.article.archived).map(item => item.id))
  const remaining = priorities.ids.filter(id => !archived.has(id))
  const first = items.filter(item => item.device.upNext !== null && !item.article.archived)
    .sort((a, b) => a.device.upNext! - b.device.upNext!).map(item => item.id)
  const ids = [...new Set([...first, ...remaining])]
  const version = priorities.version + priorities.ids.length - remaining.length
  check(active())
  if (JSON.stringify(ids) !== JSON.stringify(remaining)) await api('priorities', { ids, version })
  const { articles, expiresAt } = await api<Library>('library')
  const merged: Snapshot = { articles: [], copies: {} }
  const expected = new Map(items.map(item => [item.id, item]))
  for (const article of articles) {
    const item = expected.get(article.id)
    const reviewed = item?.remote?.contentVersion === article.contentVersion
    const cached = article.url ? item?.copy : reviewed ? item?.other : undefined
    const copy = cached ?? await cloudCopy(article, active)
    if (copy) merged.copies[article.id] = copy
    if (item) {
      check(key(article) === key(item.article) && article.archived === item.article.archived &&
        article.progress.paragraph === item.article.progress.paragraph)
      if (!article.url) check(article.title === item.article.title && await equal(copy, item.copy))
      else if (item.remote) check(reviewed)
      else check(article.linkOnly && article.title === item.article.title)
      expected.delete(article.id)
    }
    const previous = item?.device.status === 'ready' && !item.copy ? undefined : item?.device
    merged.articles.push(deviceArticle(article, previous))
  }
  check(!expected.size && ids.every((id, i) => articles.some(a => a.id === id && a.upNext === i)))
  check(JSON.stringify((await api<Library>('library')).articles) === JSON.stringify(articles))
  await replaceLibrary(merged, { ...plan.account, expiresAt }, device => {
    check(active() && !device.outbox.length && matchesSnapshot(device, local))
  })
}

function libraryState(articles: Article[]) {
  // The final progress upload can update the time estimate after the device snapshot was stored.
  return JSON.stringify(articles.map(({ remainingMinutes, ...article }) => article))
}

export async function disconnect() {
  const started = session()
  const active = () => started === session() && canSync()
  const synced = await syncCloud(active)
  const incomplete = new ApiError('Download incomplete. Check your connection and free space, then try again.', 503)
  const changed = new ApiError('You have unsynced changes. Sync and try again.', 409)
  if (!synced || await pending()) throw changed
  await navigator.locks.request('lazy-read-sync', async () => {
    if (!active()) throw changed
    const state = await syncCopies(synced, true, active)
    if (!state || synced.articles.some(a => a.status === 'ready' && state[a.id]?.status !== 'complete') ||
      (!import.meta.env.DEV && !await shellReady())) throw incomplete
    const local = await snapshot()
    const cloud = await api<Library>('library')
    const articles = cloud.articles.map((article, i) => deviceArticle(article, local.articles[i]))
    if (!active() || await pending() || libraryState(local.articles) !== libraryState(articles)) throw changed
    await api('logout', {})
    await updateLibrary(device => {
      if (started !== session() || device.outbox.length || pendingProgress() || !matchesSnapshot(device, local)) throw changed
      device.articles = articles
      device.expiresAt = 0
    }, 'local')
    detachTheme()
    forgetPositions()
  })
}
