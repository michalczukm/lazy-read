import type { Article, Edit, Reading } from '../shared'
import { normalizedUrl, publicUrl } from '../server/url'
import { ApiError } from './api'
import { updateLibrary, type DeviceLibrary } from './offline'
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
  article.minutes = Math.ceil(text.split(/\s+/).length / 220)
  article.status = 'ready'
  const html = lines.map(line => {
    const paragraph = document.createElement('p')
    paragraph.textContent = line
    return paragraph.outerHTML
  }).join('')
  const reading: Reading = { html, byline: '', language: '', frameBlocked: true, images: [] }
  if (new TextEncoder().encode(JSON.stringify(reading)).length > 1_500_000) {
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
    if (article.archived) return
    article.upNext = null
  }
  const priorities = articles.filter(a => a.upNext !== null).sort((a, b) => a.upNext! - b.upNext!)
  if (edit.action === 'move') {
    const before = priorities.findIndex(a => a.id === edit.before)
    priorities.splice(before < 0 ? priorities.length : before, 0, article)
  }
  priorities.forEach((item, index) => { item.upNext = index })
  queue(library, edit)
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
