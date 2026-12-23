import type { Reading } from '../shared'
import type { deviceCopy } from '../content/extract'
import { applyImages, localImagePath, maxImages, maxTotalBytes } from '../content/images'
import { hasArticleText, maxReadingBytes, portableBytes } from '../content/text'
import { ApiError, session } from './api'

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
  if (response.status === 429) throw new ApiError('More downloads will start in a minute.', 429)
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

async function checkConnection() {
  // A cold offline launch can report online until the network changes.
  await fetch('/', {
    method: 'HEAD', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000),
  })
}

export async function acquire(url: string, active: () => Promise<boolean>) {
  const started = session()
  const allowed = assistanceEnabled()
  const result = await onDevice(url).catch(() => null)
  if (result && !result.template) return result
  if (!await active() || !navigator.onLine || session() !== started) return result
  if (!allowed || !assistanceEnabled()) {
    if (!result) await checkConnection()
    return result
  }
  const assisted = await assistedCopy(url).catch(async error => {
    if (error instanceof ApiError) throw error
    if (!result && error instanceof TypeError && navigator.onLine) await checkConnection()
    return null
  })
  if (!result) return assisted
  if (assisted) fillImages(result, assisted)
  return result
}
