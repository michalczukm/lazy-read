import { readResponse, type FetchSource } from '../content/response'
import { publicUrl } from '../server/url'

export const direct: FetchSource = async (source, types, maxBytes, signal = AbortSignal.timeout(10_000)) => {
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
  if (response.status === 403 || (types[0].startsWith('image/') && response.status === 204)) throw new TypeError('Download blocked')
  if (!result) throw new Error('Article unavailable')
  return result
}
