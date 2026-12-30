import assert from 'node:assert/strict'
import test from 'node:test'
import { setup } from './harness.mjs'
import { login } from './client.mjs'

async function queue(t) {
  const app = await setup(t)
  const owner = await login(app)
  for (const name of ['third', 'second', 'first']) {
    assert.equal((await owner.post('/api/articles', { url: 'https://example.org/' + name })).status, 200)
  }
  const { articles } = await owner.library()
  const organize = (action, article, neighbor) =>
    owner.post('/api/organize', { action, id: article.id, neighbor: neighbor?.id })
  return { app, owner, articles, organize }
}

test('moving an article swaps only the expected neighbors across devices', async t => {
  const { app, articles: [first, second, third], organize } = await queue(t)
  const phone = await login(app)
  assert.equal((await organize('up', third, second)).status, 200)
  assert.deepEqual((await phone.library()).articles.map(a => a.id), [first.id, third.id, second.id])
  assert.equal((await organize('down', first, third)).status, 200)
  assert.deepEqual((await phone.library()).articles.map(a => a.id), [third.id, first.id, second.id])
})

test('only one conflicting move wins, with no articles lost or duplicated', async t => {
  const { owner, articles: [first, second, third], organize } = await queue(t)
  const results = await Promise.all([organize('up', second, first), organize('down', first, second)])
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  assert.equal((await organize('down', second, third)).status, 409)
  assert.deepEqual((await owner.library()).articles.map(a => a.id), [second.id, first.id, third.id])
})

test('archived articles leave the queue until restored or saved again', async t => {
  const { owner, articles: [first, second, third], organize } = await queue(t)
  assert.equal((await organize('archive', second)).status, 200)
  assert.equal((await organize('archive', second)).status, 409)
  assert.equal((await organize('down', first, second)).status, 409)
  assert.equal((await organize('down', first, third)).status, 200)
  const archived = (await owner.library()).articles.filter(a => a.archived)
  assert.deepEqual(archived.map(a => a.id), [second.id])
  assert.equal((await organize('restore', second)).status, 200)
  assert.deepEqual((await owner.library()).articles.map(a => a.id), [second.id, third.id, first.id])

  assert.equal((await organize('archive', first)).status, 200)
  assert.equal((await owner.post('/api/articles', { url: first.url + '?utm_source=share' })).status, 200)
  assert.equal((await owner.post('/api/articles', { url: third.url })).status, 200)
  const { articles } = await owner.library()
  assert.deepEqual(articles.map(a => a.id), [first.id, second.id, third.id])
  assert.equal(articles[0].archived, false)
  assert.equal(articles[0].url, first.url)
})

test('deletion requires confirmation in the same collection and invalidates the old article', async t => {
  const { owner, articles: [first], organize } = await queue(t)
  const remove = options => owner.post('/api/organize', { action: 'delete', id: first.id, ...options })
  assert.equal((await remove({ archived: false })).status, 400)
  assert.equal((await organize('archive', first)).status, 200)
  assert.equal((await remove({ archived: false, confirmed: true })).status, 409)
  assert.equal((await remove({ archived: true, confirmed: true })).status, 200)
  assert.equal((await owner.library()).articles.length, 2)
  assert.equal((await organize('restore', first)).status, 409)
  assert.equal((await owner.post('/api/articles', { url: first.url })).status, 200)
  assert.equal((await remove({ archived: false, confirmed: true })).status, 409)
  const { articles } = await owner.library()
  assert.equal(articles.length, 3)
  assert.notEqual(articles[0].id, first.id)
  assert.equal(articles[0].url, first.url)
})

test('neighbor swaps ignore other libraries even when article IDs and positions overlap', async t => {
  const app = await setup(t)
  const alice = await login(app)
  const bob = await login(app, 'bob')
  const ids = Array.from({ length: 3 }, () => crypto.randomUUID())
  const save = (reader, n) => reader.post('/api/sync', {
    action: 'save', id: ids[n], url: 'https://example.org/' + n, createdAt: 100 + n, opId: crypto.randomUUID(),
  })
  for (const n of [0, 2]) await save(alice, n)
  for (const n of [0, 1, 2]) await save(bob, n)
  const swap = neighbor => alice.post('/api/organize', { action: 'up', id: ids[0], neighbor })
  assert.equal((await swap(ids[1])).status, 409)
  assert.equal((await swap(ids[2])).status, 200)
  assert.deepEqual((await alice.library()).articles.map(a => a.id), [ids[0], ids[2]])
  assert.deepEqual((await bob.library()).articles.map(a => a.id), [ids[2], ids[1], ids[0]])
})
