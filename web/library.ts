import type { Article, Edit, Library } from '../shared'
import { normalizedUrl, publicUrl } from '../server/url'
import { api, ApiError } from './api'
import { deviceId, localProgress, pendingProgress, remainingMinutes, syncProgress } from './progress'
import { availability, forgetIcons, savedCopy, savedLibrary, siteIcon, updateLibrary, visibleArticles, type DeviceLibrary, type Undo } from './offline'
import { isLocal, session } from './session'
import { acquire, fillImages } from './import'

export type Change = Edit
  | { action: 'save', id: string, url: string, createdAt: number }
  | { action: 'text' | 'retry', id: string }
  | { action: 'metadata', id: string, title: string, minutes: number, paragraph: number, remainingMinutes: number | null }

function queue(library: DeviceLibrary, change: Change) {
  if (!isLocal()) library.outbox.push({ opId: crypto.randomUUID(), ...change })
}

export async function saveLink(input: string) {
  const url = publicUrl(input)
  if (!url) throw new ApiError('Enter one public HTTPS article URL.', 400)
  const normalized = normalizedUrl(url)
  await updateLibrary(library => {
    const existing = library.articles.find(a => a.url && normalizedUrl(new URL(a.url)) === normalized)
    if (existing) {
      library.undo = library.undo?.filter(item => item.id !== deviceId(existing))
      if (existing.archived) editArticle(library, { id: existing.id, action: 'restore' })
      return
    }
    const article: Article = {
      id: crypto.randomUUID(), url: url.href, title: '', createdAt: Date.now(),
      archived: false, upNext: null, progress: { paragraph: 0, version: 0 },
      status: 'preparing', minutes: null,
    }
    if (!isLocal()) article.linkOnly = true
    library.articles.unshift(article)
    queue(library, { action: 'save', id: article.id, url: article.url, createdAt: article.createdAt })
  })
}

function checkedArticle(library: DeviceLibrary, edit: Edit) {
  const article = library.articles.find(item => item.id === edit.id)
  if (!article || (edit.archived !== undefined && edit.archived !== article.archived)) {
    throw new ApiError('Your library changed. Refresh and try again.', 409)
  }
  return article
}

function editArticle(library: DeviceLibrary, edit: Edit) {
  const { articles } = library
  const article = checkedArticle(library, edit)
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
  return article
}

function reverse(library: DeviceLibrary, last: Undo, article: Article) {
  if (article.archived !== last.archived || article.upNext !== last.upNext) {
    throw new ApiError('Your library changed. Refresh and try again.', 409)
  }
  const { id } = article
  const next = library.articles.find(a => deviceId(a) === last.before)
  if (last.action === 'archive' || last.action === 'restore') {
    library.outbox = library.outbox.filter(op => op.opId !== last.token)
    article.archived = last.action === 'restore'
    if (article.archived) {
      library.articles.splice(library.articles.indexOf(article), 1)
      library.articles.splice(next ? library.articles.indexOf(next) : library.articles.length, 0, article)
      return
    }
  }
  if (last.action === 'pin') editArticle(library, { id, action: 'unpin' })
  if (last.before !== undefined) editArticle(library, { id, action: 'move', before: next?.id ?? null })
}

export async function organize(edit: Edit | { action: 'undo' | 'expire', token: string }) {
  const removed: string[] = []
  const current = await updateLibrary((library, copies) => {
    const { articles } = library
    const pending = library.undo ?? []
    if ('token' in edit) {
      const last = pending.find(item => item.token === edit.token)
      if (!last) return
      library.undo = pending.filter(item => item !== last)
      const article = articles.find(a => deviceId(a) === last.id)
      if (!article) return
      if (edit.action === 'undo' && last.until > Date.now()) {
        if (last.action !== 'delete') reverse(library, last, article)
      } else if (last.action === 'delete' && article.archived === last.archived) {
        editArticle(library, { action: 'delete', id: article.id, confirmed: true, archived: article.archived })
        if (article.url) removed.push(article.url)
        void copies.delete(article.id)
      }
      return
    }

    const article = checkedArticle(library, edit)
    const id = deviceId(article)
    if (pending.some(item => item.id === id && item.action === 'delete')) {
      throw new ApiError('This article is being deleted.', 409)
    }
    const next = article.archived ? articles[articles.indexOf(article) + 1]
      : article.upNext === null ? undefined : articles.find(a => a.upNext === article.upNext! + 1)
    const before = next ? deviceId(next) : article.upNext === null ? undefined : null
    if (edit.action === 'delete') {
      if (!edit.confirmed) throw new ApiError('Confirm deletion first.', 400)
    } else if (!editArticle(library, edit)) return
    const action = edit.action === 'move' && before === undefined ? 'pin' : edit.action
    const held = edit.action === 'archive' || edit.action === 'restore'
    const token = (held && !isLocal() && library.outbox.at(-1)?.opId) || crypto.randomUUID()
    library.undo = [...pending.filter(item => item.action === 'delete'), {
      token, until: Date.now() + 6000, id, action, archived: article.archived, upNext: article.upNext, before,
    }]
  })
  forgetIcons(removed, current.articles)
}

export async function downloadImages(article: Article) {
  const started = session()
  const matches = (item: Article) => item.id === article.id && item.contentVersion === article.contentVersion &&
    item.url === article.url && item.status === 'ready'
  const fresh = await acquire(article.url, async () => !!(await savedLibrary())?.articles.some(matches), true)
  if (!fresh?.template) throw new ApiError('No images could be downloaded.', 422)
  const { template } = fresh
  await updateLibrary(async (library, copies) => {
    const saved = await copies.get(article.id)
    if (started !== session() || !library.articles.some(matches) || !saved || saved.contentVersion !== article.contentVersion) {
      throw new ApiError('The article changed. Try again.', 409)
    }
    const merged = fillImages(saved, template, fresh.copy.images)
    if (!merged) throw new ApiError('The page has changed. Your saved copy is unchanged.', 409)
    if (merged === saved) throw new ApiError('No additional images could be downloaded.', 422)
    await copies.put({ ...merged, contentVersion: saved.contentVersion }, article.id)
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
    const device = await savedLibrary()
    const pending = device && visibleArticles(device).find(a => a.url && a.status === 'preparing')
    if (!pending || !active() || !navigator.onLine || started !== session()) return
    const matches = (a: Article) => deviceId(a) === deviceId(pending) && a.status === 'preparing' &&
      normalizedUrl(new URL(a.url)) === normalizedUrl(new URL(pending.url))
    const result = await acquire(pending.url, async () => {
      const current = await savedLibrary()
      return !!current && visibleArticles(current).some(matches)
    })
    if (started !== session() || (!result && !navigator.onLine)) return
    let ready: string | undefined
    const updated = await updateLibrary((library, copies) => {
      const article = visibleArticles(library).find(matches)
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
    if (ready && result?.icon && started === session()) {
      await siteIcon(new URL(pending.url).origin, false, result.icon).catch(() => {})
    }
    return { updated, ready: ready && result ? { id: ready, info: availability(result.copy) } : undefined }
  })
}

export async function pending() {
  const device = await savedLibrary()
  return !!device?.outbox.length || !!device?.undo?.some(item => item.action === 'delete') || pendingProgress()
}

async function flush(active: () => boolean) {
  while (active()) {
    const device = await savedLibrary()
    const change = device?.outbox[0]
    if (!device || !change || !active()) return
    const { id, opId } = change
    // Restore promotes the article in Cloud. Hold membership changes so Undo can preserve its position.
    if (device.undo?.some(item => item.token === opId)) return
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
    const removed: string[] = []
    const current = await updateLibrary(async (device, copies) => {
      if (!active() || device.outbox.length) return
      const previous = new Map(device.articles.map(article => [article.id, article]))
      const incoming = new Set(remote.articles.map(a => a.id))
      for (const { id, url } of device.articles) {
        if (incoming.has(id)) continue
        if (url) removed.push(url)
        void copies.delete(id)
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
    forgetIcons(removed, current.articles)
    if (!active() || current.outbox.length) return
    await syncProgress(current, replaced)
    return current
  })
}
