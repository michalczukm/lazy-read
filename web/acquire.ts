import { deviceCopy } from '../content/extract'
import { readResponse, type FetchSource } from '../content/response'
import { publicUrl } from '../server/url'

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
  const result = await readResponse(url, response, types, maxBytes)
  if (response.status === 403) throw new TypeError('Access denied')
  if (!result) throw new Error('Article unavailable')
  return result
}

self.onmessage = async ({ data }) => {
  const article = await deviceCopy(data, direct).catch(() => null)
  self.postMessage(article)
}
