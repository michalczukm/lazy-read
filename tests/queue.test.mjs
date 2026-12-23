import assert from 'node:assert/strict'
import test from 'node:test'
import { setup } from './harness.mjs'
import { html, prepared, publisher, technical } from './publisher.mjs'
import { beforeRateLimitBurst, jsonPost, login } from './client.mjs'

const month = 30 * 24 * 60 * 60 * 1000

test('only the owner can start a private, 30-day browser session', async t => {
  const { request, password } = await setup(t)
  for (const cookie of ['', '__Host-session=forged']) {
    assert.equal((await request('/api/library', { headers: { cookie } })).status, 401)
  }

  const denied = await request('/api/login', jsonPost({ password: 'wrong' }))
  assert.equal(denied.status, 401)
  assert.equal(denied.headers.get('set-cookie'), null)

  const start = Date.now()
  const accepted = await request('/api/login', jsonPost({ password }))
  assert.equal(accepted.status, 200)
  const [cookie, ...attributes] = accepted.headers.get('set-cookie').split('; ')
  for (const flag of ['Secure', 'HttpOnly', 'Path=/', 'SameSite=Strict', 'Max-Age=2592000']) {
    assert.ok(attributes.includes(flag), flag)
  }

  const response = await request('/api/library', { headers: { cookie } })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control'), /no-store/)
  const { articles, expiresAt } = await response.json()
  assert.deepEqual(articles, [])
  assert.ok(expiresAt >= start + month && expiresAt <= Date.now() + month)
})

test('password guesses are rate limited even when followed by a correct password', async t => {
  const { request, password } = await setup(t)
  await beforeRateLimitBurst()
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await request('/api/login', jsonPost({ password: 'bad' }))).status, 401)
  }
  const response = await request('/api/login', jsonPost({ password }))
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('set-cookie'), null)
})

test('only same-origin browser writes can start, use or end a session', async t => {
  const app = await setup(t)
  const owner = await login(app)
  for (const [path, body] of [
    ['/api/login', { password: app.password }],
    ['/api/logout', {}],
    ['/api/articles', { url: 'https://example.com' }],
  ]) {
    for (const origin of ['https://reader.test.evil.com', 'http://reader.test', null]) {
      const init = jsonPost(body, owner.cookie)
      if (origin) init.headers.origin = origin
      else delete init.headers.origin
      const response = await app.request(path, init)
      assert.equal(response.status, 403)
      assert.equal(response.headers.get('set-cookie'), null)
    }
  }
  assert.deepEqual((await owner.library()).articles, [])
})

test('logout invalidates the signed-out session without affecting a second sign-in', async t => {
  const app = await setup(t)
  const first = await login(app)
  const second = await login(app)
  const response = await first.post('/api/logout')
  assert.equal(response.status, 200)
  assert.match(response.headers.get('set-cookie'), /Max-Age=0/)
  assert.equal((await first.get('/api/library')).status, 401)
  assert.equal((await first.post('/api/articles', { url: 'https://example.com' })).status, 401)
  assert.deepEqual((await second.library()).articles, [])
})

test('reading the library does not extend the absolute session expiry', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const { expiresAt } = await owner.library()
  await app.advance(month - 60_000)
  assert.equal((await owner.library()).expiresAt, expiresAt)
  await app.advance(month)
  assert.equal((await owner.get('/api/library')).status, 401)
  assert.equal((await owner.post('/api/articles', { url: 'https://example.com' })).status, 401)
})

test('pasted links appear newest first on both signed-in devices', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const first = 'https://example.com/article?part=1&utm_source=share#page'
  const second = 'https://example.com/article?part=2'
  for (const url of [first, second]) {
    const response = await owner.post('/api/articles', { url })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true })
  }
  await prepared(owner, second)
  const { articles } = await owner.library()
  assert.deepEqual(articles.map(a => a.url), [second, first])
  assert.equal(articles[0].archived, false)
  assert.equal(articles[0].title, '')
  assert.ok(articles[0].createdAt > 0)
  assert.notEqual(articles[0].id, articles[1].id)
  const phone = await login(app)
  assert.deepEqual((await phone.library()).articles, articles)
})

test('concurrent saves ignore trackers and fragments without moving or replacing the article', async t => {
  const requests = []
  const owner = await login(await setup(t, publisher(source => {
    requests.push(source.searchParams.get('part'))
    return html(technical)
  })))
  const urls = [
    'https://example.com/article?part=1#heading',
    'https://example.com/article?utm_medium=email&part=1',
    'https://EXAMPLE.com/article?part=1&fbclid=ad',
    'https://example.com/article?part=1',
  ]
  const save = url => owner.post('/api/articles', { url })
  const responses = await Promise.all(urls.map(save))
  for (const response of responses) assert.equal(response.status, 200)
  const { articles } = await owner.library()
  assert.equal(articles.length, 1)
  assert.ok(urls.map(url => new URL(url).href).includes(articles[0].url))

  const original = await prepared(owner, articles[0].url)
  assert.equal(original.status, 'ready')
  const next = 'https://example.com/article?part=2'
  assert.equal((await save(next)).status, 200)
  assert.equal((await save(urls[3] + '&utm_source=retry')).status, 200)
  const after = await owner.library()
  assert.equal(after.articles.length, 2)
  assert.equal(after.articles[0].url, next)
  assert.deepEqual(after.articles[1], original)
  assert.deepEqual(requests.filter(part => part === '1'), ['1'])
})

test('unsafe and ambiguous inputs leave the queue untouched', async t => {
  const owner = await login(await setup(t))
  for (const url of [
    '', 3, ['https://example.com/'], 'not a URL', 'javascript:alert(1)',
    'http://example.com', 'https://owner:secret@example.com', 'https://example.com:8080/',
    'https://localhost', 'https://dev.localhost.', 'https://intranet', 'https://printer.local',
    'https://metadata.google.internal', 'https://home.arpa', 'https://127.1', 'https://[::1]',
    'https://0x7f000001', 'https://169.254.169.254', 'https://192.168.1.1', 'https://8.8.8.8/',
    'https://example.com/1\nhttps://example.com/2',
  ]) {
    const response = await owner.post('/api/articles', { url })
    assert.equal(response.status, 400, String(url))
    assert.ok((await response.json()).error)
  }
  assert.deepEqual((await owner.library()).articles, [])
})

test('a failed write is never acknowledged or reflected in the library', async t => {
  const app = await setup(t)
  const owner = await login(app)
  await app.failSaves()
  const response = await owner.post('/api/articles', { url: 'https://example.com' })
  assert.equal(response.status, 503)
  const body = await response.json()
  assert.ok(body.error)
  assert.equal(body.ok, undefined)
  assert.deepEqual((await owner.library()).articles, [])
})

test('oversized JSON is rejected before signing in or saving', async t => {
  const app = await setup(t)
  const padding = 'x'.repeat(20_000)
  const signin = await app.request('/api/login', jsonPost({ password: app.password, padding }))
  assert.equal(signin.status, 413)
  const owner = await login(app)
  const save = await owner.post('/api/articles', { url: 'https://example.com', padding })
  assert.equal(save.status, 413)
  assert.deepEqual((await owner.library()).articles, [])
})
