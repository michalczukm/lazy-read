import assert from 'node:assert/strict'
import test from 'node:test'
import { beginLogin, jsonPost, login } from './client.mjs'
import { setup } from './harness.mjs'

test('callbacks require the initiating browser, unused state and a verified identity', async t => {
  const app = await setup(t)
  const finish = await beginLogin(app)
  const denied = async response => {
    assert.ok(!response.headers.getSetCookie().some(cookie => /^__Host-session=[^;]/.test(cookie)))
    assert.doesNotMatch(response.headers.get('location') ?? '', /#signed-in/)
  }
  await denied(await finish('alice', ''))
  assert.deepEqual(app.auth.calls, [])
  const valid = await beginLogin(app)
  assert.match((await valid()).headers.get('location'), /#signed-in/)
  await denied(await valid())
  app.auth.unverified = true
  await denied(await (await beginLogin(app))())
  app.auth.unverified = false
  app.auth.claims = { client_id: 'other' }
  await denied(await (await beginLogin(app))())
})

test('changing the cookie cannot upload another reader’s pending work', async t => {
  const app = await setup(t)
  const alice = await login(app)
  const bob = await login(app, 'bob')
  assert.notEqual(alice.readerId, bob.readerId)
  const finish = await beginLogin(app, alice.readerId)
  const mismatch = await finish('bob')
  assert.match(mismatch.headers.get('location'), /#wrong-account/)
  const pending = jsonPost({ url: 'https://example.com/alice' }, bob.cookie)
  for (const expected of [undefined, alice.readerId]) {
    if (expected) pending.headers['X-Reader'] = expected
    assert.equal((await app.request('/api/articles', pending)).status, 401)
  }
  assert.deepEqual((await bob.library()).articles, [])
  const theme = { version: 0, active: 'dark', preferredDark: 'dark', opId: crypto.randomUUID() }
  await alice.post('/api/theme', theme)
  assert.equal(await bob.theme(), null)
  assert.equal((await bob.post('/api/theme', { ...theme, active: 'light' })).status, 200)
  assert.equal((await alice.theme()).active, 'dark')
})

test('a transient refresh failure retries, an inactive session stops syncing', async t => {
  const app = await setup(t)
  const alice = await login(app)
  await app.advance(360_000)
  app.auth.unavailable = true
  assert.equal((await alice.get('/api/library')).status, 503)
  app.auth.unavailable = false
  await alice.library()
  await app.advance(720_000)
  app.auth.expired = true
  assert.equal((await alice.get('/api/session')).status, 401)
  app.auth.expired = false
  assert.equal((await alice.get('/api/library')).status, 401)
})

test('suspension blocks existing sessions and future sign-ins without deleting the library', async t => {
  const app = await setup(t)
  const alice = await login(app)
  await app.seedLegacy('https://publisher.test/valley')
  await app.db.prepare('UPDATE readers SET suspended = 1 WHERE readerId = ?').bind(alice.readerId).run()
  assert.equal((await alice.get('/api/library')).status, 401)
  const blocked = await (await beginLogin(app))()
  assert.doesNotMatch(blocked.headers.get('location') ?? '', /#signed-in/)
  assert.equal((await app.db.prepare('SELECT count(*) n FROM articles').first('n')), 1)
})

test('interactive sign-in replaces an unrelated browser-only session without granting access to it', async t => {
  const app = await setup(t)
  const bob = await login(app, 'bob')
  const complete = await beginLogin(app, app.aliceId)
  const response = await complete('alice', undefined, bob.cookie)
  assert.equal(response.headers.get('location'), '/#signed-in')
  assert.equal((await bob.get('/api/session')).status, 401)
})

test('signing out during the provider exchange cancels the pending callback', async t => {
  const app = await setup(t)
  const alice = await login(app)
  const start = await app.request('/api/login', jsonPost({ transfer: false, readerId: alice.readerId }, alice.cookie))
  const state = new URL((await start.json()).url).searchParams.get('state')
  const cookie = alice.cookie + '; ' + start.headers.get('set-cookie').split(';')[0]
  const exchanging = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const original = app.auth.handle
  app.auth.handle = async (request, offset) => {
    if (request.url.endsWith('/authenticate')) {
      exchanging.resolve()
      await resume.promise
    }
    return original(request, offset)
  }
  const callback = app.request('/api/callback?state=' + state + '&code=alice', { headers: { cookie }, redirect: 'manual' })
  await exchanging.promise
  const logout = jsonPost({}, cookie)
  logout.headers['X-Reader'] = alice.readerId
  const signedOut = await app.request('/api/logout', logout)
  resume.resolve()
  assert.equal(signedOut.status, 200)
  assert.equal((await callback).headers.get('location'), '/#auth-error')
  assert.equal((await app.db.prepare('SELECT count(*) n FROM sessions').first('n')), 0)
})

test('parallel sync requests share the refreshed credential', async t => {
  const app = await setup(t)
  const reader = await login(app)
  await app.advance(360_000)
  const original = app.auth.handle
  let refreshes = 0
  app.auth.handle = async (request, offset) => {
    if (request.url.endsWith('/authenticate')) {
      if (++refreshes > 1) return Response.json({ error: 'invalid_grant' }, { status: 400 })
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    return original(request, offset)
  }
  const responses = await Promise.all([reader.get('/api/theme'), reader.get('/api/library')])
  assert.deepEqual(responses.map(r => r.status), [200, 200])
  assert.equal(refreshes, 1)
})
