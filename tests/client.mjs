import assert from 'node:assert/strict'

export function jsonPost(body, cookie = '') {
  return {
    method: 'POST',
    headers: { origin: 'https://reader.test', 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  }
}

export async function beginLogin({ request }, readerId) {
  const start = await request('/api/login', jsonPost({ transfer: false, readerId }))
  assert.equal(start.status, 200)
  const authorize = new URL((await start.json()).url)
  assert.equal(authorize.origin + authorize.pathname, 'https://api.workos.com/user_management/authorize')
  assert.equal(authorize.searchParams.get('redirect_uri'), 'https://reader.test/api/callback')
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256')
  const cookie = start.headers.get('set-cookie').split(';')[0]
  const state = authorize.searchParams.get('state')
  return (code = 'alice', browser = cookie, previous = '') => request('/api/callback?' + new URLSearchParams({ code, state }), {
    headers: { cookie: [browser, previous].filter(Boolean).join('; ') }, redirect: 'manual',
  })
}

export async function login(app, name = 'alice') {
  const response = await (await beginLogin(app))(name)
  assert.equal(response.status, 302)
  assert.match(response.headers.get('location'), /#signed-in$/)
  const sessionCookie = response.headers.getSetCookie().find(value => value.startsWith('__Host-session='))
  const cookie = sessionCookie.split(';')[0]
  const profile = await app.request('/api/session', { headers: { cookie } })
  assert.equal(profile.status, 200)
  const { readerId, email } = await profile.json()
  const headers = { cookie, 'X-Reader': readerId }
  const get = path => app.request(path, { headers })
  const post = (path, body = {}) => {
    const init = jsonPost(body, cookie)
    init.headers['X-Reader'] = readerId
    return app.request(path, init)
  }
  async function read(path) {
    const response = await get(path)
    assert.equal(response.status, 200)
    return response.json()
  }
  return { cookie, sessionCookie, readerId, email, get, post, library: () => read('/api/library'), theme: () => read('/api/theme') }
}

export async function beforeRateLimitBurst() {
  // Miniflare resets counters on the minute, even in the middle of a burst.
  const remaining = 60_000 - Date.now() % 60_000
  if (remaining < 2_000) await new Promise(resolve => setTimeout(resolve, remaining + 50))
}
