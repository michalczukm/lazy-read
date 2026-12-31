import assert from 'node:assert/strict'
import test from 'node:test'
import { setup } from './harness.mjs'
import { login } from './client.mjs'
import { assertLinksOnly, html, prepared, publisher, technical } from './publisher.mjs'

const operation = (action, id, fields) => ({ opId: crypto.randomUUID(), action, id, ...fields })
const save = url => operation('save', crypto.randomUUID(), { url, createdAt: 1_700_000_000_000 })

async function sync(owner, op) {
  const response = await owner.post('/api/sync', op)
  assert.equal(response.status, 200)
  const { ok, id } = await response.json()
  assert.equal(ok, true)
  return id
}

test('an offline save keeps its device identity and age when synchronized to another phone', async t => {
  const app = await setup(t)
  const phone = await login(app)
  const desktop = await login(app)
  const op = save('https://example.org/article')
  assert.equal(await sync(phone, op), op.id)
  const { articles: [article] } = await desktop.library()
  assert.equal(article.id, op.id)
  assert.equal(article.createdAt, op.createdAt)
  assert.equal(article.url, op.url)
  assert.equal(article.upNext, null)
})

test('sync never fetches a device save and accepts only missing metadata for the live link', async t => {
  const requests = []
  const app = await setup(t, request => {
    requests.push(request.url)
    return new Response(null, { status: 404 })
  })
  const phone = await login(app)
  const desktop = await login(app)
  const op = save('https://publisher.test/reading')
  const id = await sync(phone, op)
  const [unprepared] = (await desktop.library()).articles
  assert.equal(unprepared.linkOnly, true)
  assert.equal(unprepared.status, 'failed')
  const metadata = operation('metadata', id, {
    title: 'Ż'.repeat(16_384), minutes: 25, paragraph: 0, remainingMinutes: null,
  })
  for (const fields of [
    { title: 'x'.repeat(16_385) }, { minutes: 0 }, { minutes: 1e9 }, { minutes: 1.5 },
    { paragraph: -1 }, { remainingMinutes: -1 }, { reading: '<p>Private</p>' },
  ]) assert.equal((await phone.post('/api/sync', { ...metadata, ...fields })).status, 400)
  assert.equal(await sync(phone, metadata), id)
  const [article] = (await desktop.library()).articles
  assert.equal(article.status, 'ready')
  assert.equal(article.linkOnly, true)
  assert.equal(article.minutes, 25)
  assert.equal(article.title, metadata.title)
  assert.equal(article.contentVersion, unprepared.contentVersion)
  assert.equal((await desktop.get('/api/articles/' + id)).status, 404)
  await sync(desktop, operation('archive', id))
  assert.equal(await sync(phone, metadata), id)
  assert.equal(await sync(phone, { ...metadata, opId: crypto.randomUUID(), title: 'Stale', minutes: 5 }), id)
  assert.deepEqual((await desktop.library()).articles, [{ ...article, archived: true }])
  await sync(desktop, operation('delete', id, { confirmed: true, archived: true }))
  assert.equal(await sync(phone, { ...metadata, opId: crypto.randomUUID() }), id)
  assert.deepEqual((await desktop.library()).articles, [])
  assert.deepEqual(requests, [])
})

test('progress can arrive before metadata and a stale estimate cannot move the reader', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const id = await sync(owner, save('https://publisher.test/reading'))
  const path = '/api/articles/' + id + '/progress'
  assert.equal((await owner.post(path, { base: 0, paragraph: 20, remainingMinutes: 7 })).status, 200)
  await sync(owner, operation('metadata', id, { title: 'Guide', minutes: 16, paragraph: 2, remainingMinutes: 15 }))
  const [article] = (await owner.library()).articles
  assert.deepEqual(article.progress, { paragraph: 20, version: 1 })
  assert.equal(article.remainingMinutes, 7)
  await assertLinksOnly(app)
})

test('concurrent saves share one identity and replay cannot undo a later archive', async t => {
  const app = await setup(t)
  const phone = await login(app)
  const desktop = await login(app)
  const first = save('https://example.org/article?topic=3')
  const second = save('https://example.org/article?utm_medium=email&topic=3#part')
  const [id, duplicate] = await Promise.all([sync(phone, first), sync(desktop, second)])
  assert.equal(duplicate, id)
  assert.ok([first.id, second.id].includes(id))
  assert.equal((await desktop.post('/api/organize', { action: 'archive', id })).status, 200)
  assert.equal(await sync(phone, first), id)
  assert.equal(await sync(desktop, second), id)
  const { articles } = await phone.library()
  assert.equal(articles.length, 1)
  assert.equal(articles[0].archived, true)
})

test('migration preserves the single-owner queue with tied timestamps and starts new libraries empty', async t => {
  const app = await setup(t, undefined, {
    '0012_mcp_connections.sql': db => db.prepare(`
      INSERT INTO articles (id, url, normalizedUrl, position, createdAt) VALUES
      ('a', 'https://a.org/', 'https://a.org/', 2, 100),
      ('b', 'https://b.org/', 'https://b.org/', 3, 100),
      ('c', 'https://c.org/', 'https://c.org/', 1, 200)
    `).run(),
  })
  const legacy = await app.db.prepare('SELECT id, position FROM legacyArticles ORDER BY position DESC').all()
  assert.deepEqual(legacy.results, [{ id: 'b', position: 200 }, { id: 'a', position: 101 }, { id: 'c', position: 100 }])
  const phone = await login(app)
  assert.deepEqual((await phone.library()).articles, [])
  const old = await sync(phone, { ...save('https://old.org/'), createdAt: 50 })
  const recent = await sync(phone, { ...save('https://new.org/'), createdAt: 300 })
  assert.deepEqual((await phone.library()).articles.map(a => a.id), [recent, old])
})

test('an offline pin preserves another device’s Up next order and cannot replay after unpinning', async t => {
  const app = await setup(t)
  const phone = await login(app)
  const desktop = await login(app)
  const a = await sync(phone, save('https://example.org/a'))
  const b = await sync(phone, save('https://example.org/b'))
  const offline = operation('pin', a)
  await sync(desktop, operation('pin', a))
  await sync(desktop, operation('pin', b))
  const priorities = async () => (await desktop.get('/api/priorities')).json()
  const original = await priorities()
  assert.deepEqual(original.ids, [a, b])
  await sync(phone, offline)
  assert.deepEqual(await priorities(), original)
  await sync(desktop, operation('unpin', a))
  await sync(phone, offline)
  assert.deepEqual((await priorities()).ids, [b])
})

test('manual moves apply to the latest Up next and leave unrelated priorities and recent saves in place', async t => {
  const app = await setup(t)
  const phone = await login(app)
  const desktop = await login(app)
  const a = await sync(phone, save('https://example.org/a'))
  const b = await sync(phone, save('https://example.org/b'))
  const c = await sync(phone, save('https://example.org/c'))
  const offline = operation('move', a, { before: b })
  await sync(desktop, operation('move', b))
  await sync(desktop, operation('move', c))
  await sync(desktop, operation('move', a, { before: null }))
  await desktop.post('/api/articles', { url: 'https://example.org/new' })
  await sync(phone, offline)
  const order = async () => (await desktop.library()).articles.map(item => [item.id, item.upNext])
  const recent = (await desktop.library()).articles.find(item => item.url.endsWith('/new'))
  assert.deepEqual(await order(), [[recent.id, null], [c, 2], [b, 1], [a, 0]])
  await sync(desktop, operation('unpin', b))
  await sync(desktop, operation('move', a, { before: null }))
  await sync(phone, offline)
  assert.deepEqual(await order(), [[recent.id, null], [c, 0], [b, null], [a, 1]])
})

test('archive clears priority and prevents a stale move or unconfirmed removal from changing the article', async t => {
  const app = await setup(t)
  const phone = await login(app)
  const desktop = await login(app)
  const id = await sync(phone, save('https://example.org/a'))
  const archive = operation('archive', id)
  const staleMove = operation('move', id)
  await sync(phone, operation('move', id))
  await sync(desktop, archive)
  await sync(phone, staleMove)
  await sync(phone, operation('delete', id, { confirmed: true, archived: false }))
  const [article] = (await desktop.library()).articles
  assert.equal(article.archived, true)
  assert.equal(article.upNext, null)
  await sync(desktop, operation('restore', id))
  await sync(phone, staleMove)
  await sync(desktop, archive)
  const [restored] = (await phone.library()).articles
  assert.equal(restored.archived, false)
  assert.equal(restored.upNext, null)
  await sync(phone, operation('move', id))
  await desktop.post('/api/organize', { action: 'archive', id })
  await desktop.post('/api/articles', { url: article.url })
  assert.equal((await phone.library()).articles[0].upNext, null)
})

test('deletion retires the identity even across replays and a deliberate fresh save', async t => {
  const app = await setup(t)
  const phone = await login(app)
  const desktop = await login(app)
  const original = save('https://example.org/a')
  const id = await sync(phone, original)
  await sync(phone, operation('move', id))
  const remove = operation('delete', id, { confirmed: true, archived: false })
  await sync(desktop, remove)
  await sync(phone, original)
  await sync(phone, { ...save(original.url), id })
  await sync(phone, operation('move', id))
  await sync(phone, operation('restore', id))
  assert.deepEqual((await desktop.library()).articles, [])
  const replacement = await sync(phone, save(original.url))
  assert.notEqual(replacement, id)
  await sync(desktop, remove)
  assert.equal(await sync(phone, original), id)
  assert.equal(await sync(phone, { ...save(original.url), id }), id)
  assert.deepEqual((await desktop.library()).articles.map(a => [a.id, a.upNext]), [[replacement, null]])
  assert.equal((await desktop.post('/api/organize', { ...remove, id: replacement })).status, 200)
  await sync(phone, { ...save(original.url), id: replacement })
  assert.deepEqual((await desktop.library()).articles, [])
})

test('replaying a failed retry makes no second request but a fresh retry can recover the article', async t => {
  let allowed = false
  const app = await setup(t, publisher(() => allowed ? html(technical) : new Response(null, { status: 403 })))
  const phone = await login(app)
  const url = 'https://publisher.test/article'
  const id = await sync(phone, save(url))
  assert.equal((await prepared(phone, url)).status, 'failed')
  const retry = operation('retry', id)
  assert.equal(await sync(phone, retry), id)
  assert.equal((await prepared(phone, url)).status, 'failed')
  allowed = true
  assert.equal(await sync(phone, retry), id)
  assert.equal((await prepared(phone, url)).status, 'failed')
  await sync(phone, operation('retry', id))
  assert.equal((await prepared(phone, url)).status, 'ready')
  await assertLinksOnly(app)
})

test('canonical URLs, sync receipts and retired IDs belong to one reader', async t => {
  const app = await setup(t)
  const alice = await login(app)
  const bob = await login(app, 'bob')
  const first = save('https://example.org/article')
  const second = { ...save(first.url), opId: first.opId }
  assert.equal(await sync(alice, first), first.id)
  assert.equal(await sync(bob, second), second.id)
  for (const [reader, article] of [[alice, first], [bob, second]]) {
    assert.equal(await sync(reader, save(first.url + '#again')), article.id)
    assert.deepEqual((await reader.library()).articles.map(a => a.id), [article.id])
  }

  await sync(alice, operation('delete', first.id, { confirmed: true, archived: false }))
  assert.deepEqual(await (await alice.get('/api/retired')).json(), [first.id])
  assert.deepEqual(await (await bob.get('/api/retired')).json(), [])
  await sync(bob, { ...save('https://example.org/another'), id: first.id })
  assert.deepEqual((await bob.library()).articles.map(a => a.id), [first.id, second.id])
  assert.deepEqual((await alice.library()).articles, [])
})
