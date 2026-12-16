import assert from 'node:assert/strict'

export function jsonPost(body, cookie = '') {
  return {
    method: 'POST',
    headers: { origin: 'https://reader.test', 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  }
}

export async function login({ request, password }) {
  const response = await request('/api/login', jsonPost({ password }))
  assert.equal(response.status, 200)
  const cookie = response.headers.get('set-cookie').split(';')[0]
  const get = path => request(path, { headers: { cookie } })
  const post = (path, body = {}) => request(path, jsonPost(body, cookie))
  const library = async () => {
    const response = await get('/api/library')
    assert.equal(response.status, 200)
    return response.json()
  }
  return { cookie, get, post, library }
}

export async function beforeRateLimitBurst() {
  // Miniflare resets counters on the minute, even in the middle of a burst.
  const remaining = 60_000 - Date.now() % 60_000
  if (remaining < 2_000) await new Promise(resolve => setTimeout(resolve, remaining + 50))
}
