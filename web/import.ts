import type { Reading } from '../shared'
import type { deviceCopy } from '../content/extract'
import { applyImages, localImagePath, maxImages, maxTotalBytes } from '../content/images'
import { hasArticleText, maxReadingBytes, portableBytes } from '../content/text'
import { savedLibrary, updateLibrary } from './offline'
import { isLocal } from './session'

type Prepared = Awaited<ReturnType<typeof deviceCopy>>

export function assistanceEnabled() {
  return localStorage.getItem('assistedImport') !== 'off'
}

function onDevice(url: string) {
  return new Promise<Prepared | null>(resolve => {
    const worker = new Worker(new URL('./acquire.ts', import.meta.url), { type: 'module' })
    const timer = window.setTimeout(() => finish(null), 25_000)
    function finish(article: Prepared | null) {
      window.clearTimeout(timer)
      worker.terminate()
      resolve(article)
    }
    worker.onmessage = event => finish(event.data)
    worker.onerror = () => finish(null)
    worker.postMessage(url)
  })
}

async function assistedCopy(url: string): Promise<Prepared | null> {
  const response = await fetch('/api/assist', {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    signal: AbortSignal.timeout(25_000),
  })
  if (!response.ok) return null
  const data = await response.formData()
  const { title, minutes, reading, fingerprint }: { title: string, minutes: number, reading: Reading, fingerprint?: string } =
    JSON.parse(String(data.get('article')))
  const images: Record<string, Blob> = {}
  for (const path of reading.images) {
    const blob = data.get(path)
    if (!(blob instanceof Blob)) return null
    images[path] = blob
  }
  return { title, minutes, copy: { reading, images }, fingerprint, template: undefined }
}

function fillImages(local: Prepared, assisted: Prepared) {
  if (!local.template || !local.fingerprint || local.fingerprint !== assisted.fingerprint) return
  const reading = { ...local.copy.reading, html: local.template }
  const images = { ...local.copy.images }
  let size = Object.values(images).reduce((total, image) => total + image.size, 0)
  const sources: string[] = []
  for (let index = 0; index < maxImages; index++) {
    const path = localImagePath(index)
    const extra = assisted.copy.images[path]
    if (!images[path] && extra && size + extra.size <= maxTotalBytes) {
      images[path] = extra
      size += extra.size
    }
    if (images[path]) sources[index] = path
  }
  applyImages(reading, sources)
  if (hasArticleText(reading.html) && portableBytes(reading) <= maxReadingBytes) local.copy = { reading, images }
}

export async function prepareLocal(active: () => boolean) {
  await navigator.locks.request('lazy-read-prepare', async () => {
    const pending = (await savedLibrary())?.articles.find(a => a.url && a.status === 'preparing')
    if (!pending || !active() || !isLocal() || !navigator.onLine) return
    const allowed = assistanceEnabled()
    let result = await onDevice(pending.url).catch(() => null)
    if ((!result || result.template) && allowed) {
      const current = (await savedLibrary())?.articles.find(a => a.id === pending.id)
      if (current?.status !== 'preparing' || current.url !== pending.url) return
      if (navigator.onLine && isLocal() && assistanceEnabled()) {
        const assisted = await assistedCopy(pending.url).catch(() => null)
        if (!result) result = assisted
        else if (assisted) fillImages(result, assisted)
      }
    }
    if (!isLocal() || (!result && !navigator.onLine)) return
    await updateLibrary((library, copies) => {
      const article = library.articles.find(a => a.id === pending.id && a.url === pending.url)
      if (!article || article.status !== 'preparing') return
      if (!result) {
        article.status = 'failed'
        return
      }
      article.title = result.title
      article.minutes = result.minutes
      article.status = 'ready'
      void copies.put(result.copy, article.id)
    })
  })
}
