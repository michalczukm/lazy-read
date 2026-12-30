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
