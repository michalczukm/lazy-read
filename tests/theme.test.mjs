import assert from 'node:assert/strict'
import test from 'node:test'
import { jsonPost, login } from './client.mjs'
import { setup } from './harness.mjs'

const change = (version, preferredDark, active = preferredDark) =>
  ({ active, preferredDark, version, opId: crypto.randomUUID() })

test('the owner’s devices share one theme pair and a delayed retry cannot replay it', async t => {
  const app = await setup(t)
  const phone = await login(app)
  const laptop = await login(app)
  assert.equal(await phone.theme(), null)
  const dracula = change(0, 'dracula')
  const save = await phone.post('/api/theme', dracula)
  assert.equal(save.status, 200)
  assert.deepEqual(await save.json(), { ...dracula, version: 1 })

  const light = change(1, 'dracula', 'light')
  await phone.post('/api/theme', light)
  const expected = { ...light, version: 2 }
  assert.deepEqual(await laptop.theme(), expected)
  for (const stale of [dracula, light, change(1, 'nord')]) {
    const reply = await laptop.post('/api/theme', stale)
    assert.deepEqual(await reply.json(), expected)
  }
  assert.deepEqual(await phone.theme(), expected)
})

test('only a valid owner write can change the theme, even when two devices race', async t => {
  const app = await setup(t)
  const phone = await login(app)
  const laptop = await login(app)
  const nord = change(0, 'nord')
  assert.equal((await app.request('/api/theme')).status, 401)
  assert.equal((await app.request('/api/theme', jsonPost(nord))).status, 401)
  const foreign = jsonPost(nord, phone.cookie)
  foreign.headers.origin = 'https://other.test'
  assert.equal((await app.request('/api/theme', foreign)).status, 403)
  for (const fields of [
    { active: 'unknown' }, { preferredDark: 'light' }, { active: 'dark' }, { active: undefined },
    { version: -1 }, { version: 1.5 }, { version: undefined }, { opId: '' }, { textSize: 110 },
  ]) assert.equal((await phone.post('/api/theme', { ...nord, ...fields })).status, 400)
  assert.equal(await phone.theme(), null)

  const [first, second] = await Promise.all([
    phone.post('/api/theme', nord), laptop.post('/api/theme', change(0, 'gruvbox')),
  ])
  const winner = await first.json()
  assert.equal(winner.version, 1)
  assert.deepEqual(await second.json(), winner)
  await laptop.post('/api/logout')
  assert.equal((await laptop.post('/api/theme', change(1, 'solarized'))).status, 401)
  await phone.post('/api/sync', {
    action: 'save', id: crypto.randomUUID(), opId: crypto.randomUUID(), url: 'https://example.org/', createdAt: 1,
  })
  assert.deepEqual(await phone.theme(), winner)
})
