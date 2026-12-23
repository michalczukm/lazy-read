import type { Reading } from '../shared'
import type { Copy } from './offline'
import type { deviceCopy } from '../content/extract'
import { applyImages, localImagePath, maxImages, maxImageBytes, maxTotalBytes } from '../content/images'
import { hasArticleText, maxReadingBytes, portableBytes } from '../content/text'
import { ApiError, session } from './api'

type Prepared = Omit<Awaited<ReturnType<typeof deviceCopy>>, 'copy'> & { copy: Copy }

export function assistanceEnabled() {
  return localStorage.getItem('assistedImport') !== 'off'
}

function onDevice<T>(url: string, start: () => Worker) {
  return new Promise<T | null>(resolve => {
    const worker = start()
    const timer = window.setTimeout(() => finish(null), 25_000)
    function finish(result: T | null) {
      window.clearTimeout(timer)
      worker.terminate()
      resolve(result)
    }
    worker.onmessage = event => finish(event.data)
    worker.onerror = () => finish(null)
    worker.postMessage(url)
  })
}

function assist(url: string, query: string) {
  return fetch('/api/assist' + query, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: url.split('#', 1)[0] }),
    signal: AbortSignal.timeout(25_000),
  })
}

export async function acquireIcon(origin: string) {
  const started = session()
  const allowed = assistanceEnabled()
  let icon = await onDevice<Blob | 'blocked'>(origin,
    () => new Worker(new URL('./acquire-icon.ts', import.meta.url), { type: 'module' }))
  if (icon === 'blocked') {
    if (!allowed || !navigator.onLine) return
    await checkConnection()
    if (!assistanceEnabled() || session() !== started || !navigator.onLine) return
    const response = await assist(origin, '?icon')
    if (response.status === 429) return { retryAfter: 60_000 }
    if (!response.ok) return
    icon = response.status === 204 ? null : await response.blob()
  }
  if (icon) {
    const bitmap = await createImageBitmap(icon).catch(() => undefined)
    if (bitmap) {
      bitmap.close()
      return icon
    }
  }
  return { retryAfter: 86_400_000 }
}

async function assistedCopy(url: string, recover: boolean): Promise<Prepared | null> {
  const response = await assist(url, recover ? '?images' : '')
  if (response.status === 429) throw new ApiError('More downloads will start in a minute.', 429)
  if (!response.ok) return null
  const data = await response.formData()
  const { title, minutes, reading, missingImages = false, fingerprint }: {
    title: string, minutes: number, reading: Reading, missingImages?: boolean, fingerprint?: string
  } = JSON.parse(String(data.get('article')))
  const images: Record<string, Blob> = {}
  for (const path of reading.images) {
    const blob = data.get(path)
    if (!(blob instanceof Blob)) return null
    images[path] = blob
  }
  const template = data.get('template')
  const charts: Prepared['charts'] = JSON.parse(String(data.get('charts') ?? '[]'))
  return { title, minutes, charts, copy: { reading, images, missingImages }, fingerprint, blocked: false,
    template: typeof template === 'string' ? template : undefined }
}

const flourishUrl = String.raw`https://public\.flourish\.studio/visualisation/\d{1,16}/`
const chartLink = `<a href="${flourishUrl}" target="_blank" rel="noopener noreferrer">View on Flourish</a>`
const preview = String.raw`<span data-image="\d+">Chart</span> ${chartLink} `
const description = new RegExp(`<p>(?:${preview})?<strong data-description>Image description</strong> [^<]+</p>`, 'g')

function upgradeDescriptions(copy: Copy, template: string) {
  const labels = '<p> Open image description Close image description </p>'
  if (!copy.reading.html.includes(labels)) return null

  // Only the old empty controls may change. Removing previews restores the old image order.
  const legacy = template.replace(description, labels)
  if (legacy === template) return null
  const indices = [...new Set(Array.from(legacy.matchAll(/<span data-image="(\d+)">/g), m => Number(m[1])))]
  const sources: string[] = []
  for (const path of copy.reading.images) {
    const index = indices.find((_, i) => path === localImagePath(i))
    if (index === undefined || !copy.images[path]) return null
    sources[index] = path
  }
  const reading = { ...copy.reading, html: legacy }
  applyImages(reading, sources)
  const normalize = (html: string) => html.split(labels).map(part => part.trim()).join(labels)
  return normalize(reading.html) === normalize(copy.reading.html) ? sources : null
}

export function fillImages(copy: Copy, template: string, extra: Record<string, Blob>) {
  const reading = { ...copy.reading, html: template }
  const sources = Array.from({ length: maxImages }, (_, index) =>
    reading.images.find(path => path.endsWith('/' + index)) ?? '')
  // Rebuild the old markup first so a different edition can never replace saved text.
  applyImages(reading, sources)
  const upgrading = reading.html !== copy.reading.html
  const images: Record<string, Blob> = {}
  if (upgrading) {
    const previous = upgradeDescriptions(copy, template)
    if (!previous) return null
    for (const index of sources.keys()) {
      sources[index] = previous[index] ? localImagePath(index) : ''
      if (previous[index]) images[sources[index]] = copy.images[previous[index]]
    }
  } else {
    Object.assign(images, copy.images)
  }
  let size = Object.values(images).reduce((total, image) => total + image.size, 0)
  for (const [index, source] of sources.entries()) {
    const path = source || localImagePath(index)
    const image = extra[localImagePath(index)]
    if (!images[path] && image && size + image.size <= maxTotalBytes) {
      images[path] = image
      size += image.size
      sources[index] = path
    }
  }
  reading.html = template
  const missingImages = applyImages(reading, sources) || reading.images.some(path => !images[path])
  if (!hasArticleText(reading.html) || portableBytes(reading) > maxReadingBytes) return copy
  return { reading, images, missingImages }
}

async function renderCharts(article: Prepared) {
  if (!article.charts.length || !article.template) return
  const images: Record<string, Blob> = {}
  for (const { index, svg } of article.charts) {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight)
      const context = canvas.getContext('2d')
      if (!context) continue
      context.fillStyle = '#faf9f5'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0)
      const png = await canvas.convertToBlob()
      if (png.size <= maxImageBytes) images[localImagePath(index)] = png
    } catch {
      // Keep the article and its other figures if this browser cannot decode a diagram.
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  article.copy = fillImages(article.copy, article.template, images) ?? article.copy
}

async function checkConnection() {
  // A cold offline launch can report online until the network changes.
  await fetch('/', {
    method: 'HEAD', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000),
  })
}

export async function acquire(url: string, allowAssistance: (direct: Prepared | null) => Promise<boolean>, recover = false) {
  const started = session()
  const allowed = assistanceEnabled()
  const result = await onDevice<Prepared>(url,
    () => new Worker(new URL('./acquire.ts', import.meta.url), { type: 'module' })).catch(() => null)
  if (result) await renderCharts(result)
  if (result && !result.blocked && !(recover && result.copy.missingImages)) return result
  if (!await allowAssistance(result) || !navigator.onLine || session() !== started) return result
  if (!allowed || !assistanceEnabled()) {
    if (!result) await checkConnection()
    return result
  }
  const assisted = await assistedCopy(url, recover).catch(async error => {
    if (error instanceof ApiError && (!result || error.status !== 429)) throw error
    if (!result && error instanceof TypeError && navigator.onLine) await checkConnection()
    return null
  })
  if (!result) {
    if (assisted) await renderCharts(assisted)
    return assisted
  }
  if (assisted && result.template && result.fingerprint && result.fingerprint === assisted.fingerprint) {
    result.copy = fillImages(result.copy, result.template, assisted.copy.images) ?? result.copy
  }
  return result
}
