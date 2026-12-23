import type { Article, Edit, Library, Reading } from '../shared'
import { escapeText, maxReadingBytes, portableBytes, readingMinutes } from '../content/text'
import { normalizedUrl, publicUrl } from '../server/url'
import { api, ApiError } from './api'
import { pendingProgress, syncProgress } from './progress'
import { savedCopy, savedLibrary, updateLibrary, type DeviceLibrary } from './offline'
import { isLocal } from './session'

export type Change = Edit
  | { action: 'save', id: string, url: string, createdAt: number }
  | { action: 'text' | 'retry', id: string }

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
    queue(library, { id, action: 'retry' })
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
    await updateLibrary(library => {
      if (!active() || library.outbox[0]?.opId !== opId) return
      library.outbox.shift()
      if (mapped === id) return
      for (const edit of library.outbox) {
        if (edit.id === id) edit.id = mapped
        if ('before' in edit && edit.before === id) edit.before = mapped
      }
      const article = library.articles.find(a => a.id === id)
      if (article) article.id = mapped
    })
  }
}

export async function syncCloud(active: () => boolean) {
  return navigator.locks.request('lazy-read-sync', async () => {
    await flush(active)
    if (!active()) return
    const remote = await api<Library>('library')
    if (!active()) return
    const replaced = new Set<string>()
    const current = await updateLibrary((device, copies) => {
      if (!active() || device.outbox.length) return
      const tagged = []
      const incoming = new Map(remote.articles.map(article => [article.id, article]))
      for (const { id, url, contentVersion } of device.articles) {
        const next = incoming.get(id)
        // Pasted text already has a complete device copy when the server assigns its first revision.
        const firstUpload = !url && contentVersion === undefined
        const changed = next?.contentVersion !== contentVersion
        if (changed && contentVersion !== undefined) replaced.add(id)
        if (next?.status !== 'ready' || (changed && !firstUpload)) void copies.delete(id)
        else if (firstUpload) tagged.push(copies.get(id).then(copy => {
          if (copy) return copies.put({ ...copy, contentVersion: next.contentVersion }, id)
        }))
      }
      device.articles = remote.articles
      device.expiresAt = remote.expiresAt
      return Promise.all(tagged)
    })
    if (!active() || current.outbox.length) return
    await syncProgress(current, replaced)
    return current
  })
}
