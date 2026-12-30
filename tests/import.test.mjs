import assert from 'node:assert/strict'
import test from 'node:test'
import { setup } from './harness.mjs'
import { jsonPost, login } from './client.mjs'
import { assertLinksOnly, diagram, html, prepared, publisher, technical } from './publisher.mjs'

function item(url = '') {
  return {
    opId: crypto.randomUUID(),
    article: {
      id: crypto.randomUUID(), url, title: 'My notes', archived: false, upNext: null,
      progress: { paragraph: 1, version: 3 }, createdAt: 1_700_000_000_000, status: 'ready', minutes: 1,
    },
    reading: { html: '<p>First</p><p>Second</p>', images: [], language: 'en', byline: '', frameBlocked: true },
    images: {},
  }
}

async function upload(owner, body, id = body.article.id) {
  const response = await owner.post('/api/import', body)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, id })
}

test('a URL must still fit after encoding for capture, sync, assistance and transfer', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const url = 'https://publisher.test/' + 'ą'.repeat(1_700)
  const { opId, article: { id, createdAt } } = item()
  const save = { action: 'save', opId, id, url, createdAt }
  assert.equal((await owner.post('/api/sync', save)).status, 400)
  assert.equal((await owner.post('/api/articles', { url })).status, 400)
  assert.equal((await app.request('/api/assist', jsonPost({ url }))).status, 400)
  assert.equal((await owner.post('/api/import', item(url))).status, 400)
  assert.deepEqual((await owner.library()).articles, [])
})

test('the owner can transfer archived text and pasted notes without a publisher URL', async t => {
  const app = await setup(t)
  const phone = await login(app)
  const desktop = await login(app)
  const first = item()
  first.article.archived = true
  first.reading.html += '<p>' + 'More notes '.repeat(2_000) + '</p>'
  assert.equal((await app.request('/api/import', jsonPost(first))).status, 401)
  const otherOrigin = jsonPost(first, phone.cookie)
  otherOrigin.headers.origin = 'https://other.example'
  assert.equal((await app.request('/api/import', otherOrigin)).status, 403)
  await upload(phone, first)
  const second = item()
  await upload(phone, second)
  const { articles } = await desktop.library()
  assert.equal(articles.length, 2)
  const stored = articles.find(a => a.id === first.article.id)
  assert.ok(Number.isSafeInteger(stored.contentVersion))
  assert.partialDeepStrictEqual(stored, first.article)
  const copy = await desktop.get('/api/articles/' + stored.id)
  assert.deepEqual(await copy.json(), { ...first.reading, progress: first.article.progress })
})

test('retrying a text upload preserves a later archive or deletion and a new operation cannot reuse the ID', async t => {
  const owner = await login(await setup(t))
  const original = item()
  const { id } = original.article
  await upload(owner, original)
  await owner.post('/api/organize', { action: 'archive', id })
  await upload(owner, original)
  assert.equal((await owner.library()).articles[0].archived, true)
  const fresh = { ...original, opId: crypto.randomUUID() }
  assert.equal((await owner.post('/api/import', fresh)).status, 409)
  await owner.post('/api/organize', { action: 'delete', id, confirmed: true, archived: true })
  await upload(owner, original)
  assert.equal((await owner.post('/api/import', fresh)).status, 409)
  assert.deepEqual((await owner.library()).articles, [])
})

function illustrated(url = '') {
  const body = item(url)
  const src = '/local-media/2'
  body.reading.images = [src]
  body.reading.html += `<figure><img src="${src}" alt="Map"><figcaption>Paths</figcaption></figure>`
  body.images[src] = { type: 'image/png', data: diagram.toString('base64') }
  return body
}

test('illustrated pasted notes remain private and sanitized', async t => {
  const requests = []
  const app = await setup(t, request => {
    requests.push(request.url)
    return new Response(null, { status: 404 })
  })
  const owner = await login(app)
  const body = illustrated()
  body.reading.html += '<script>bad()</script><a href="javascript:bad()">Stay safe</a><img src="https://evil.test/" onload="bad()" alt="Missing">'
  await upload(owner, body)
  const { id } = body.article
  const reading = await (await owner.get('/api/articles/' + id)).json()
  const [path] = reading.images
  assert.ok(path.startsWith('/api/media/' + id + '/'))
  assert.equal(reading.html, `<p>First</p><p>Second</p><figure><img src="${path}" alt="Map"><figcaption>Paths</figcaption></figure>Stay safeMissing`)
  assert.equal((await app.request(path)).status, 401)
  const image = await owner.get(path)
  assert.equal(image.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), diagram)
  await upload(owner, body)
  assert.deepEqual(await app.media(), [owner.readerId + '/' + path.slice('/api/media/'.length)])
  assert.deepEqual(requests, [])
})

test('replacing a reviewed pasted note preserves its canonical ID and revokes old images', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const original = illustrated()
  const { id } = original.article
  await upload(owner, original)
  const [before] = (await owner.library()).articles
  const path = '/api/articles/' + id
  const [old] = (await (await owner.get(path)).json()).images
  const local = illustrated()
  local.article.id = id
  local.reading.html += '<p>New text</p>'
  local.article.progress = { paragraph: 0, version: 0 }
  const transfer = replace => owner.post('/api/import', { ...local, replace })
  assert.equal((await transfer()).status, 409)
  assert.equal((await transfer({ ...before, contentVersion: undefined })).status, 400)
  await owner.post(path + '/progress', { base: 3, paragraph: 4 })
  assert.equal((await transfer(before)).status, 409)
  const [read] = (await owner.library()).articles
  await owner.post('/api/organize', { action: 'archive', id })
  assert.equal((await transfer(read)).status, 409)
  assert.equal((await owner.get(old)).status, 200)
  const [replace] = (await owner.library()).articles
  await upload(owner, { ...local, replace }, id)
  await upload(owner, { ...local, replace }, id)
  const { articles } = await owner.library()
  assert.equal(articles.length, 1)
  assert.equal(articles[0].archived, false)
  assert.equal(articles[0].progress.paragraph, 0)
  assert.ok(articles[0].progress.version > read.progress.version)
  assert.notEqual(articles[0].contentVersion, before.contentVersion)
  assert.equal((await owner.get(old)).status, 404)
  const updated = await (await owner.get(path)).json()
  assert.match(updated.html, /New text/)
  assert.equal((await owner.get(updated.images[0])).status, 200)
  assert.deepEqual(await app.media(), [owner.readerId + '/' + updated.images[0].slice('/api/media/'.length)])
  const stale = await owner.post(path + '/progress', { base: read.progress.version, paragraph: 7 })
  assert.equal((await stale.json()).paragraph, 0)
})

test('a ready URL transfers just metadata, rejects Reader uploads and merges by reviewed revision', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const body = illustrated('https://gone.test/guide')
  const { id } = body.article
  body.article.minutes = 12
  body.article.remainingMinutes = 11
  assert.equal((await owner.post('/api/import', body)).status, 400)
  body.reading = null
  assert.equal((await owner.post('/api/import', body)).status, 400)
  body.images = {}
  await upload(owner, body)
  await upload(owner, body)
  const [merge] = (await owner.library()).articles
  assert.partialDeepStrictEqual(merge, { ...body.article, linkOnly: true })
  assert.equal((await owner.get('/api/articles/' + id)).status, 404)
  const duplicate = { ...body, opId: crypto.randomUUID(), article: { ...body.article, id: crypto.randomUUID() } }
  assert.equal((await owner.post('/api/import', duplicate)).status, 409)
  const change = {
    opId: crypto.randomUUID(), merge, paragraph: 2, archived: true,
    remainingMinutes: 9, title: 'Other title', minutes: 25,
  }
  await upload(owner, change, id)
  const [updated] = (await owner.library()).articles
  assert.deepEqual(updated, {
    ...merge, archived: true, remainingMinutes: 9, progress: { paragraph: 2, version: 4 },
  })
  assert.equal((await owner.post('/api/import', { ...change, opId: crypto.randomUUID() })).status, 409)
  await assertLinksOnly(app)
})

test('a prepared device can supply missing title, time and progress on an existing link', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const url = 'https://gone.test/example'
  await owner.post('/api/articles', { url })
  const merge = await prepared(owner, url)
  assert.equal(merge.status, 'failed')
  const body = {
    opId: crypto.randomUUID(), merge, paragraph: 5, archived: false,
    title: 'A device title', minutes: 14, remainingMinutes: 8,
  }
  await upload(owner, body, merge.id)
  assert.deepEqual((await owner.library()).articles, [{
    ...merge, status: 'ready', title: body.title, minutes: 14, remainingMinutes: 8, progress: { paragraph: 5, version: 1 },
  }])
  await assertLinksOnly(app)
})

test('a late total time bounds an earlier estimate even when the paragraph is unchanged', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const article = item('https://gone.test/guide').article
  article.status = 'failed'
  article.minutes = null
  article.remainingMinutes = 12
  await upload(owner, { opId: crypto.randomUUID(), article, reading: null, images: {} })
  const [merge] = (await owner.library()).articles
  await upload(owner, {
    opId: crypto.randomUUID(), merge, paragraph: merge.progress.paragraph, archived: false,
    title: 'Guide', minutes: 5, remainingMinutes: 5,
  }, article.id)
  assert.equal((await owner.library()).articles[0].remainingMinutes, 5)
})

test('a transfer cannot displace the only surviving Cloud copy, even with a reviewed replacement', async t => {
  const app = await setup(t, publisher(() => new Response(null, { status: 410 })))
  const owner = await login(app)
  const url = 'https://gone.test/guide'
  const { article, id, path } = await app.seedLegacy(url)
  const local = illustrated(url + '?utm_source=safari')
  for (const payload of [local, { ...local, reading: null, images: {} }]) {
    assert.equal((await owner.post('/api/import', { ...payload, replace: article })).status, 400)
  }
  const merge = {
    opId: crypto.randomUUID(), merge: article, archived: true, paragraph: 1,
    title: 'Replacement', minutes: 12, remainingMinutes: 5,
  }
  await upload(owner, merge, id)
  const [stored] = (await owner.library()).articles
  assert.deepEqual(stored, { ...article, archived: true, progress: { paragraph: 1, version: 1 }, remainingMinutes: 1 })
  const reading = await (await owner.get('/api/articles/' + id)).json()
  assert.match(reading.html, /Early summer/)
  assert.deepEqual(reading.images, [path])
  assert.deepEqual(Buffer.from(await (await owner.get(path)).arrayBuffer()), diagram)
})

test('an unfinished link transfers as unavailable until the owner retries', async t => {
  const app = await setup(t, publisher(() => html(technical)))
  const owner = await login(app)
  const body = item('https://publisher.test/unfinished')
  body.article.status = 'preparing'
  body.article.minutes = null
  body.reading = null
  await upload(owner, body)
  const [unavailable] = (await owner.library()).articles
  assert.equal(unavailable.status, 'failed')
  assert.equal((await owner.get('/api/articles/' + unavailable.id)).status, 404)
  assert.equal((await owner.post('/api/articles/' + unavailable.id + '/retry')).status, 200)
  const recovered = await prepared(owner, body.article.url)
  assert.equal(recovered.status, 'ready')
  assert.equal(recovered.title, body.article.title)
  await assertLinksOnly(app)
})

test('Up next must still match the approved version, including changes from archived replacements', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const path = '/api/priorities'
  assert.equal((await app.request(path)).status, 401)
  assert.equal((await app.request(path, jsonPost({ version: 0, ids: [] }))).status, 401)
  const first = item()
  const second = item()
  await upload(owner, first)
  await upload(owner, second)
  const ids = [first.article.id, second.article.id]
  const order = async () => (await owner.get(path)).json()
  assert.deepEqual(await order(), { ids: [], version: 0 })
  const approved = { ids, version: 0 }
  assert.equal((await owner.post(path, approved)).status, 200)
  assert.equal((await owner.post(path, { ...approved, ids: [] })).status, 409)
  assert.deepEqual(await order(), { ids, version: 1 })
  const replace = (await owner.library()).articles.find(article => article.id === ids[0])
  first.article.archived = true
  await upload(owner, { ...first, opId: crypto.randomUUID(), replace })
  assert.deepEqual(await order(), { ids: [ids[1]], version: 2 })
  assert.equal((await owner.post(path, { ids, version: 2 })).status, 409)
  assert.equal((await owner.post(path, { ids: [ids[1], ids[1]], version: 2 })).status, 409)
  assert.deepEqual(await order(), { ids: [ids[1]], version: 2 })
})

test('unsafe copies and oversized uploads are rejected before publishing anything', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const invalid = [
    body => { body.article.url = 'https://localhost/private' },
    body => { body.article.progress.paragraph = -1 },
    body => { body.article.createdAt = 'today' },
    body => { body.reading = null },
    body => { body.images = {} },
    body => { body.images['/local-media/2'].data = btoa('<script>alert(1)</script>') },
    body => { body.images['/local-media/2'].type = 'image/svg+xml' },
    body => { body.images['/local-media/2'].data = 'A'.repeat(2_000_004) },
    body => { body.reading.images = ['/api/media/../../secret'] },
    body => { body.reading.html = '<p>Text only</p>' },
    body => {
      body.reading.html = '<p></p><script>hidden()</script>'
      body.reading.images = []
      body.images = {}
    },
  ]
  for (const change of invalid) {
    const body = illustrated()
    change(body)
    assert.equal((await owner.post('/api/import', body)).status, 400, String(change))
  }
  assert.equal((await owner.post('/api/import', { padding: 'x'.repeat(10_000_000) })).status, 413)
  assert.deepEqual((await owner.library()).articles, [])
  assert.deepEqual(await app.media(), [])
})

test('concurrent replacements publish one reviewed revision and leave only its illustrations', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const original = illustrated()
  await Promise.all([upload(owner, original), upload(owner, original)])
  const [replace] = (await owner.library()).articles
  const attempts = ['Monday', 'Tuesday'].map(day => {
    const body = illustrated()
    body.article.id = replace.id
    body.reading.html += '<p>' + day + '</p>'
    return { ...body, replace }
  })
  const updates = await Promise.all(attempts.map(body => owner.post('/api/import', body)))
  assert.deepEqual(updates.map(r => r.status).sort(), [200, 409])
  const winner = attempts[updates.findIndex(response => response.ok)]
  const [stored] = (await owner.library()).articles
  assert.notEqual(stored.contentVersion, replace.contentVersion)
  assert.equal(stored.progress.version, replace.progress.version + 1)
  const reading = await (await owner.get('/api/articles/' + stored.id)).json()
  assert.equal(reading.html, winner.reading.html.replace('/local-media/2', reading.images[0]))
  assert.deepEqual(await app.media(), [owner.readerId + '/' + reading.images[0].slice('/api/media/'.length)])
})

test('failed storage does not acknowledge the transfer or leave staged media behind', async t => {
  const app = await setup(t)
  const owner = await login(app)
  await app.failSaves()
  const body = illustrated()
  assert.equal((await owner.post('/api/import', body)).status, 503)
  assert.equal((await owner.post('/api/import', body)).status, 503)
  assert.deepEqual(await app.media(), [])
  assert.deepEqual((await owner.library()).articles, [])
})

test('only the owner can preview deleted identities', async t => {
  const app = await setup(t)
  const owner = await login(app)
  const original = item()
  await upload(owner, original)
  const id = original.article.id
  await owner.post('/api/organize', { action: 'delete', id, confirmed: true, archived: false })
  assert.equal((await app.request('/api/retired')).status, 401)
  const response = await owner.get('/api/retired')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), [id])
})

test('merging positions on identical text keeps another device’s offline advance and rejects stale choices', async t => {
  const owner = await login(await setup(t))
  const original = illustrated()
  original.reading.html += '<p>Third</p><p>Fourth</p>'
  await upload(owner, original)
  const [merge] = (await owner.library()).articles
  const body = { opId: crypto.randomUUID(), merge, paragraph: 2, archived: true }
  await upload(owner, body, merge.id)
  const [updated] = (await owner.library()).articles
  assert.equal(updated.archived, true)
  assert.equal(updated.contentVersion, merge.contentVersion)
  assert.equal(updated.progress.paragraph, 2)
  const offline = await owner.post('/api/articles/' + merge.id + '/progress', {
    base: merge.progress.version, paragraph: 3,
  })
  assert.equal((await offline.json()).paragraph, 3)
  await upload(owner, body, merge.id)
  const [current] = (await owner.library()).articles
  assert.equal(current.progress.paragraph, 3)
  for (const reviewed of [merge, { ...current, contentVersion: 0 }]) {
    const stale = { ...body, merge: reviewed, opId: crypto.randomUUID(), paragraph: 4, archived: false }
    assert.equal((await owner.post('/api/import', stale)).status, 409)
  }
  assert.deepEqual((await owner.library()).articles, [current])
})

test('two readers can import the same IDs without sharing notes, images, progress or Up next', async t => {
  const app = await setup(t)
  const alice = await login(app)
  const bob = await login(app, 'bob')
  const note = illustrated()
  const { id } = note.article
  const path = '/api/articles/' + id
  await upload(alice, note)
  const [merge] = (await alice.library()).articles
  const original = await (await alice.get(path)).json()
  const progress = { base: 3, paragraph: 2 }
  assert.equal((await bob.get(path)).status, 404)
  assert.equal((await bob.get(original.images[0])).status, 404)
  assert.equal((await bob.post(path + '/progress', progress)).status, 404)
  assert.equal((await bob.post('/api/organize', { action: 'archive', id })).status, 409)
  assert.equal((await bob.post('/api/priorities', { ids: [id], version: 0 })).status, 409)
  const edit = { opId: crypto.randomUUID(), merge, paragraph: 2, archived: true }
  assert.equal((await bob.post('/api/import', edit)).status, 409)
  assert.deepEqual((await alice.library()).articles, [merge])

  note.reading.html += '<p>Bob only</p>'
  await upload(bob, note)
  const copy = await (await bob.get(path)).json()
  assert.match(copy.html, /Bob only/)
  assert.equal((await bob.post(path + '/progress', progress)).status, 200)
  assert.equal((await bob.post('/api/priorities', { ids: [id], version: 0 })).status, 200)
  assert.deepEqual(await (await alice.get(path)).json(), original)
  assert.deepEqual((await alice.library()).articles, [merge])
  const remove = { action: 'delete', id, confirmed: true, archived: false }
  assert.equal((await alice.post('/api/organize', remove)).status, 200)
  assert.equal((await alice.get(original.images[0])).status, 404)
  assert.equal((await bob.get(copy.images[0])).status, 200)
  assert.partialDeepStrictEqual((await bob.library()).articles[0], { id, upNext: 0, progress: { paragraph: 2 } })
})
