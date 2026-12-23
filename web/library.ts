import type { Article, Edit, Library, Reading } from '../shared'
import { escapeText, maxReadingBytes, portableBytes, readingMinutes } from '../content/text'
import { normalizedUrl, publicUrl } from '../server/url'
import { api, ApiError } from './api'
import { deviceId, localProgress, pendingProgress, remainingMinutes, syncProgress } from './progress'
import { savedCopy, savedLibrary, updateLibrary, type DeviceLibrary } from './offline'
import { isLocal, session } from './session'
import { acquire } from './import'

export type Change = Edit
  | { action: 'save', id: string, url: string, createdAt: number }
  | { action: 'text' | 'retry', id: string }
  | { action: 'metadata', id: string, title: string, minutes: number, paragraph: number, remainingMinutes: number | null }

function queue(library: DeviceLibrary, change: Change) {
  if (!isLocal()) library.outbox.push({ opId: crypto.randomUUID(), ...change })
}

function create(url: string): Article {
  return {
    id: crypto.randomUUID(), url, title: '', createdAt: Date.now(),
    archived: false, upNext: null, progress: { paragraph: 0, version: 0 },
    status: 'preparing', minutes: null,
  }
}

export async function saveLink(input: string) {
  const url = publicUrl(input)
  if (!url) throw new ApiError('Enter one public HTTPS article URL.', 400)
  const normalized = normalizedUrl(url)
  await updateLibrary(library => {
    const existing = library.articles.find(a => a.url && normalizedUrl(new URL(a.url)) === normalized)
    if (existing) {
      if (existing.archived) editArticle(library, { id: existing.id, action: 'restore' })
      return
    }
    const article = create(url.href)
    if (!isLocal()) article.linkOnly = true
    library.articles.unshift(article)
    queue(library, { action: 'save', id: article.id, url: article.url, createdAt: article.createdAt })
  })
}

export async function saveText(input: string) {
  const text = input.trim()
  if (!text) throw new ApiError('Paste some text first.', 400)
  const lines = text.split(/[\r\n]+/)
  const article = create('')
  article.title = lines[0].slice(0, 100)
  article.minutes = readingMinutes(text.split(/\s+/).length)
  article.status = 'ready'
  const html = lines.map(line => `<p>${escapeText(line)}</p>`).join('')
  const reading: Reading = { html, byline: '', language: '', frameBlocked: true, images: [] }
  if (portableBytes(reading) > maxReadingBytes) {
    throw new ApiError('This text is too long. Save it in smaller parts.', 400)
  }
  await updateLibrary((library, copies) => {
    library.articles.unshift(article)
    void copies.put({ reading, images: {} }, article.id)
    queue(library, { action: 'text', id: article.id })
  })
}

function editArticle(library: DeviceLibrary, edit: Edit) {
  const { articles } = library
  const article = articles.find(item => item.id === edit.id)
  if (!article || (edit.archived !== undefined && edit.archived !== article.archived)) {
    throw new ApiError('Your library changed. Refresh and try again.', 409)
  }
  if (edit.action === 'delete') {
    if (!edit.confirmed) throw new ApiError('Confirm deletion first.', 400)
    articles.splice(articles.indexOf(article), 1)
  } else if (edit.action === 'archive' || edit.action === 'restore') {
    article.archived = edit.action === 'archive'
    article.upNext = null
    if (!article.archived) articles.unshift(...articles.splice(articles.indexOf(article), 1))
  } else {
    if (article.archived || (edit.action === 'pin' && article.upNext !== null)) return
    article.upNext = null
  }
  const priorities = articles.filter(a => a.upNext !== null).sort((a, b) => a.upNext! - b.upNext!)
  if (edit.action === 'pin') priorities.push(article)
  if (edit.action === 'move') {
    const before = priorities.findIndex(a => a.id === edit.before)
    priorities.splice(before < 0 ? priorities.length : before, 0, article)
  }
  priorities.forEach((item, index) => { item.upNext = index })
  const { action, id, before } = edit
  if (action === 'delete') queue(library, { action, id, archived: article.archived, confirmed: true })
  else if (action === 'move') queue(library, { action, id, before })
  else queue(library, { action, id })
}

export async function organize(edit: Edit) {
  await updateLibrary((library, copies) => {
    editArticle(library, edit)
    if (edit.action === 'delete') void copies.delete(edit.id)
  })
}

export async function retry(id: string) {
  await updateLibrary(library => {
    const article = library.articles.find(a => a.id === id)
    if (article?.status !== 'failed') return
    article.status = 'preparing'
    if (article.url && !isLocal()) article.linkOnly = true
  })
}

export async function prepareNext(active: () => boolean) {
  const started = session()
  return navigator.locks.request('lazy-read-prepare', async () => {
    const pending = (await savedLibrary())?.articles.find(a => a.url && a.status === 'preparing')
    if (!pending || !active() || !navigator.onLine || started !== session()) return
    const matches = (a: Article) => deviceId(a) === deviceId(pending) && a.status === 'preparing' &&
      normalizedUrl(new URL(a.url)) === normalizedUrl(new URL(pending.url))
    const result = await acquire(pending.url, async () => !!(await savedLibrary())?.articles.some(matches))
    if (started !== session() || (!result && !navigator.onLine)) return
    let ready: string | undefined
    const updated = await updateLibrary((library, copies) => {
      const article = library.articles.find(matches)
      if (started !== session() || !article) return
      if (!result) {
        article.status = 'failed'
        return
      }
      const { title, minutes, copy } = result
      article.title = title
      article.minutes = minutes
      article.status = 'ready'
      const { id, contentVersion } = article
      ready = id
      const { paragraph } = localProgress(article)
      queue(library, { action: 'metadata', id, title, minutes, paragraph, remainingMinutes: remainingMinutes(copy.reading.html, paragraph) })
      return copies.put({ ...copy, contentVersion }, id)
    })
    return { updated, ready }
  })
}

export async function pending() {
  return !!(await savedLibrary())?.outbox.length || pendingProgress()
}

async function flush(active: () => boolean) {
  while (active()) {
    const device = await savedLibrary()
    const change = device?.outbox[0]
    if (!device || !change || !active()) return
    const { id, opId } = change
    let mapped = id
    if (change.action === 'text') {
      const article = device.articles.find(item => item.id === id)
      if (article) {
        const copy = await savedCopy(article)
        if (!active()) return
        if (!copy) {
          if ((await savedLibrary())?.articles.some(item => item.id === id)) {
            throw new ApiError('Missing text on this device.', 404)
          }
          continue
        }
        await api('import', { opId, article, reading: copy.reading, images: {} })
      }
    } else {
      mapped = (await api<{ id: string }>('sync', change)).id
    }
    if (!active()) return
    await updateLibrary(async (library, copies) => {
      if (!active() || library.outbox[0]?.opId !== opId) return
      library.outbox.shift()
      if (mapped === id) return
      for (const edit of library.outbox) {
        if (edit.id === id) edit.id = mapped
        if ('before' in edit && edit.before === id) edit.before = mapped
      }
      const article = library.articles.find(a => a.id === id)
      if (!article) return
      // A concurrent save can assign the Cloud ID while the download or reader is still open.
      article.captureId = id
      article.id = mapped
      const copy = await copies.get(id)
      if (copy) {
        await copies.put(copy, mapped)
        await copies.delete(id)
      }
    })
  }
}

export function deviceArticle(remote: Article, previous?: Article): Article {
  if (!remote.url) return remote
  if (previous?.captureId) remote = { ...remote, captureId: previous.captureId }
  if (previous?.status === 'ready') {
    return { ...remote, status: 'ready', title: previous.title, minutes: previous.minutes }
  }
  if (!remote.linkOnly) return remote
  return { ...remote, status: previous?.status ?? 'preparing', minutes: null }
}

export async function syncCloud(active: () => boolean) {
  return navigator.locks.request('lazy-read-sync', async () => {
    await flush(active)
    if (!active()) return
    const remote = await api<Library>('library')
    if (!active()) return
    const replaced = new Set<string>()
    const current = await updateLibrary(async (device, copies) => {
      if (!active() || device.outbox.length) return
      const previous = new Map(device.articles.map(article => [article.id, article]))
      const incoming = new Set(remote.articles.map(a => a.id))
      for (const { id } of device.articles) {
        if (!incoming.has(id)) void copies.delete(id)
      }
      device.expiresAt = remote.expiresAt
      const downloaded = new Set(await copies.getAllKeys())
      device.articles = await Promise.all(remote.articles.map(async article => {
        const { id, contentVersion } = article
        const local = previous.get(id)
        if (!local) return deviceArticle(article)
        if (local.contentVersion !== contentVersion) {
          if (!article.url && local.contentVersion !== undefined) {
            replaced.add(id)
            await copies.delete(id)
          } else {
            const copy = await copies.get(id)
            if (copy) await copies.put({ ...copy, contentVersion }, id)
          }
        }
        if (article.linkOnly && local.status === 'ready' && !downloaded.has(id)) {
          return deviceArticle({ ...article, captureId: local.captureId })
        }
        return deviceArticle(article, local)
      }))
    })
    if (!active() || current.outbox.length) return
    await syncProgress(current, replaced)
    return current
  })
}
