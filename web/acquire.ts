import { deviceCopy } from '../content/extract'
import { validImage } from '../content/images'
import { readResponse, type FetchSource } from '../content/response'
import { publicUrl } from '../server/url'

const sourceLimit = 8_000_000

async function fitImage(bytes: Uint8Array<ArrayBuffer>, type: string) {
  if (!validImage(type, bytes, sourceLimit)) throw new Error('Invalid image')
  const image = await createImageBitmap(new Blob([bytes], { type }))
  try {
    const scale = Math.min(1, 1800 / Math.max(image.width, image.height))
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image conversion unavailable')
    context.fillStyle = 'white'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })
  } finally {
    image.close()
  }
}

const direct: FetchSource = async (source, types, maxBytes, signal = AbortSignal.timeout(10_000)) => {
  const url = publicUrl(source)
  if (!url || !navigator.onLine) throw new Error('Article unavailable')
  const response = await fetch(url, {
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
    headers: { Accept: types.join(', ') },
    signal,
  })
  const image = types[0].startsWith('image/')
  const result = await readResponse(url, response, types, image ? sourceLimit : maxBytes)
  if (response.status === 403 || (image && response.status === 204)) throw new TypeError('Download blocked')
  if (!result) throw new Error('Article unavailable')
  if (result.bytes.length > maxBytes) {
    const resized = await fitImage(result.bytes, result.type)
    result.bytes = new Uint8Array(await resized.arrayBuffer())
    result.type = resized.type
  }
  return result
}

self.onmessage = async ({ data }) => {
  const article = await deviceCopy(data, direct).catch(() => null)
  self.postMessage(article)
}
