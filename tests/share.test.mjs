import assert from 'node:assert/strict'
import test from 'node:test'
import { setup } from './harness.mjs'
import { beforeRateLimitBurst, jsonPost, login } from './client.mjs'
import { assertLinksOnly, illustration, prepared, publisher } from './publisher.mjs'

const keyPath = '/api/shortcut/key'
const revokePath = '/api/shortcut/revoke'

async function issue(owner) {
  const response = await owner.post(keyPath)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control'), /no-store/)
  const { key } = await response.json()
  assert.ok(typeof key === 'string' && key.length >= 32)
  return key
}

test('the owner can issue a Shortcut key and later see only its status', async t => {
  const owner = await login(await setup(t))
  const status = async () => (await owner.get(keyPath)).json()
  assert.deepEqual(await status(), { active: false })
  await issue(owner)
  assert.deepEqual(await status(), { active: true })
  assert.equal((await owner.post(revokePath)).status, 200)
  assert.deepEqual(await status(), { active: false })
})

function share(app, key, url) {
  return app.request('/api/shortcut', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
  })
}

test('Shortcut prepares title and time without downloading pictures or keeping a Reader copy', async t => {
  const requests = []
  const app = await setup(t, publisher(source => {
    requests.push(source.href)
    return illustration(source)
  }))
  const owner = await login(app)
  const url = 'https://publisher.test/reading'
  assert.equal((await share(app, await issue(owner), url)).status, 200)
  const article = await prepared(owner, url)
  assert.equal(article.linkOnly, true)
  assert.equal(article.title, 'Seasons in the valley')
  assert.equal(article.minutes, 1)
  assert.deepEqual(requests, [url])
  await assertLinksOnly(app)
})

test('concurrent Shortcut and browser saves prepare a device link once without moving it', async t => {
  const waiting = Promise.withResolvers()
  t.after(() => waiting.resolve())
  const requests = []
  const app = await setup(t, publisher(async source => {
    requests.push(source.href)
    await waiting.promise
    return illustration(source)
  }))
  const owner = await login(app)
  const key = await issue(owner)
  const url = 'https://publisher.test/reading'
  const id = crypto.randomUUID()
  const save = { action: 'save', id, opId: crypto.randomUUID(), createdAt: 1, url }
  const newer = { ...save, id: crypto.randomUUID(), opId: crypto.randomUUID(), createdAt: 2, url: url + '/new' }
  for (const op of [save, newer, { action: 'move', id, opId: crypto.randomUUID() }]) {
    assert.equal((await owner.post('/api/sync', op)).status, 200)
  }
  await owner.post('/api/articles/' + id + '/progress', { base: 0, paragraph: 2, remainingMinutes: 1 })
  assert.equal((await share(app, key, url + '?utm_source=safari')).status, 200)
  const pending = (await owner.library()).articles.find(a => a.id === id)
  assert.equal(pending.status, 'preparing')
  assert.equal((await owner.post('/api/articles', { url })).status, 200)
  assert.equal((await owner.post('/api/articles/' + id + '/retry')).status, 409)
  waiting.resolve()
  const article = await prepared(owner, url)
  assert.partialDeepStrictEqual(article, {
    id, url, title: 'Seasons in the valley', status: 'ready', createdAt: 1, upNext: 0, minutes: 1,
    progress: { paragraph: 2, version: 1 }, remainingMinutes: 1,
  })
  assert.deepEqual((await owner.library()).articles.map(a => a.id), [newer.id, id])
  assert.deepEqual(requests, [url])
  await assertLinksOnly(app)
})

test('sharing after sign-out gives the same acknowledgement for a new or repeated save until revoked', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const key = await issue(owner)
  await owner.post('/api/logout')
  const url = 'https://example.com/article'
  const first = await share(app, key, url)
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('set-cookie'), null)
  assert.deepEqual(await first.json(), { ok: true })

  const second = await login(app)
  const next = 'https://example.com/next'
  await second.post('/api/articles', { url: next })
  const repeat = await share(app, key, url + '?utm_source=safari')
  assert.equal(repeat.status, 200)
  assert.deepEqual(await repeat.json(), { ok: true })
  const queued = (await second.library()).articles
  assert.deepEqual(queued.map(a => a.url), [next, url])
  const id = queued[1].id
  assert.equal((await second.post('/api/organize', { action: 'archive', id })).status, 200)
  const restored = await share(app, key, url)
  assert.equal(restored.status, 200)
  assert.deepEqual(await restored.json(), { ok: true })
  await second.post(revokePath)
  const revoked = await share(app, key, 'https://example.com/blocked')
  assert.equal(revoked.status, 401)
  assert.match((await revoked.json()).error, /key/i)
  const { articles } = await second.library()
  assert.deepEqual(articles.map(a => a.url), [url, next])
  assert.equal(articles[0].archived, false)
  assert.equal(articles[0].id, id)
})

test('repeated Shortcut attempts are limited independently of browser login', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const key = await issue(owner)
  const url = 'https://example.com/article'
  await beforeRateLimitBurst()
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await share(app, 'wrong', url)).status, 401)
  }
  assert.equal((await share(app, key, url)).status, 429)
  assert.deepEqual((await (await login(app)).library()).articles, [])
})

test('only HTTPS Shortcut saves accept the key and no browser cookie can substitute for it', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const key = await issue(owner)
  const url = 'https://example.com/one'
  const headers = { authorization: 'Bearer ' + key }
  const save = jsonPost({ url })
  Object.assign(save.headers, headers)
  for (const path of ['/api/library', keyPath]) {
    assert.equal((await app.request(path, { headers })).status, 401)
  }
  for (const path of ['/api/articles', '/api/logout', keyPath, revokePath, '/api/organize']) {
    assert.equal((await app.request(path, save)).status, 401)
  }
  for (const path of [keyPath, revokePath]) {
    const crossSite = jsonPost({}, owner.cookie)
    crossSite.headers.origin = 'https://elsewhere.test'
    assert.equal((await app.request(path, crossSite)).status, 403)
  }
  assert.equal((await owner.post('/api/shortcut', { url })).status, 401)
  delete save.headers.origin
  assert.equal((await app.request('http://reader.test/api/shortcut', save)).status, 403)
  assert.deepEqual((await owner.library()).articles, [])
})

test('the Shortcut cannot confirm ambiguous, unsafe or uncommitted links', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const key = await issue(owner)
  const url = 'https://example.com/article'
  for (const invalid of [[url, url], url + '\n' + url, 'https://localhost']) {
    const response = await share(app, key, invalid)
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /one public HTTPS/i)
  }
  await app.failSaves()
  const response = await share(app, key, url)
  assert.equal(response.status, 503)
  assert.equal((await response.json()).ok, undefined)
  assert.deepEqual((await owner.library()).articles, [])
})

test('Shortcut keys save only to their own library and stop working on revocation or suspension', async t => {
  const app = await setup(t)
  const alice = await login(app)
  const bob = await login(app, 'bob')
  const a = await issue(alice)
  assert.deepEqual(await (await bob.get(keyPath)).json(), { active: false })
  const b = await issue(bob)
  const url = 'https://example.org/article'
  assert.equal((await share(app, a, url)).status, 200)
  assert.deepEqual((await bob.library()).articles, [])
  assert.equal((await alice.post(revokePath)).status, 200)
  assert.equal((await share(app, a, url)).status, 401)
  assert.equal((await share(app, b, url)).status, 200)
  assert.notEqual((await alice.library()).articles[0].id, (await bob.library()).articles[0].id)
  await app.db.prepare('UPDATE readers SET suspended = 1 WHERE readerId = ?').bind(bob.readerId).run()
  assert.equal((await share(app, b, url)).status, 401)
})
