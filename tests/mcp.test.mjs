import assert from 'node:assert/strict'
import test from 'node:test'
import { login } from './client.mjs'
import { setup } from './harness.mjs'
import { connect } from './mcp.mjs'
import { authorize, clientId, connections, register, withChatGPT } from './oauth.mjs'
import { assertLinksOnly, html, page, prepared, publisher } from './publisher.mjs'

test('ChatGPT discovers just one read and one save tool after authorization', async t => {
  const app = await setup(t, withChatGPT())
  const owner = await login(app)
  assert.equal((await owner.post('/mcp', { method: 'tools/list' })).status, 401)

  const client = await connect(t, app, {}, 'https://chatgpt.com')
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['list_queue', 'save_article'])
  assert.match(tools.find(tool => tool.name === 'list_queue').description, /untrusted publisher data/i)
  for (const { name, annotations, inputSchema, _meta } of tools) {
    assert.equal(annotations.readOnlyHint, name === 'list_queue')
    assert.equal(annotations.destructiveHint, false)
    assert.equal(annotations.openWorldHint, name === 'save_article')
    assert.equal(inputSchema.additionalProperties, false)
    assert.deepEqual(_meta.securitySchemes, [{ type: 'oauth2', scopes: ['queue:read', 'articles:save'] }])
  }
})

test('a web client and a registered desktop client can use the queue and disconnect independently', async t => {
  const web = {
    client_id: `https://client.test/${'x'.repeat(512)}/oauth.json`,
    redirect_uri: 'https://callback.test/finish',
  }
  const app = await setup(t, publisher(url => {
    if (url.href === web.client_id) return Response.json({
      client_id: web.client_id,
      client_name: 'Web Reader',
      redirect_uris: [web.redirect_uri],
      token_endpoint_auth_method: 'none',
    })
    return html(page('A short read', '<p>This paragraph appears only in the reader.</p>'))
  }))
  const owner = await login(app)
  const desktop = await register(app)
  const browser = await connect(t, app, web, 'https://client.test')
  const local = await connect(t, app, desktop, 'http://127.0.0.1:3456')

  const url = 'https://publisher.test/article?private=value'
  const saved = await local.callTool({ name: 'save_article', arguments: { url } })
  assert.ok(!saved.isError)
  const { id } = await prepared(owner, url)
  const list = client => client.callTool({ name: 'list_queue', arguments: {} })
  const result = await list(browser)
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
  assert.equal(result.structuredContent.articles[0].readerUrl, `https://reader.test/#article=${id}`)
  assert.doesNotMatch(JSON.stringify(result), /private|paragraph/)

  const revoke = (await connections(owner)).find(connection => connection.name === 'Reader Desktop')
  assert.equal((await owner.post('/api/mcp/revoke', { id: revoke.id })).status, 200)
  await assert.rejects(list(local), { status: 401 })
  assert.deepEqual((await list(browser)).structuredContent, result.structuredContent)
})

test('a single-owner ChatGPT connection never transfers to a new Cloud account', async t => {
  const app = await setup(t, undefined, {
    '0011_chatgpt.sql': db => db.prepare(`INSERT INTO chatgpt (id, connection, grantId, expiresAt)
      VALUES (1, 'existing', 'grant', unixepoch() * 1000 + 600000)`).run(),
    '0012_mcp_connections.sql': async db => {
      const row = await db.prepare('SELECT clientId, grantId FROM mcpConnections').first()
      assert.deepEqual(row, { clientId, grantId: 'grant' })
    },
  })
  const owner = await login(app)
  assert.deepEqual(await connections(owner), [])
})

test('two readers approve, use and revoke the same client independently', async t => {
  const app = await setup(t, withChatGPT(publisher(url =>
    html(page(url.pathname.slice(1), '<p>One reader’s private copy.</p>'))
  )))
  const alice = await login(app)
  const bob = await login(app, 'bob')
  const editor = reader => connect(t, app, {}, undefined, { reader, priorities: 'write' })
  const a = await editor(alice)
  const b = await editor(bob)
  const [first] = await connections(alice)
  const [second] = await connections(bob)
  assert.equal(first.reference, second.reference)
  assert.notEqual(first.id, second.id)
  assert.equal((await bob.post('/api/mcp/revoke', { id: first.id })).status, 200)
  assert.deepEqual(await connections(alice), [first])
  assert.deepEqual(await connections(bob), [second])

  const url = 'https://publisher.test/Shared'
  const save = client => client.callTool({ name: 'save_article', arguments: { url } })
  const queue = async client => (await client.callTool({ name: 'list_queue', arguments: {} })).structuredContent.articles
  const get = async client => (await client.callTool({ name: 'get_up_next', arguments: {} })).structuredContent
  const set = id => a.callTool({ name: 'set_up_next', arguments: { version: 0, ids: [id] } })
  assert.ok(!(await save(a)).isError)
  const article = await prepared(alice, url)
  assert.deepEqual(await queue(b), [])
  assert.ok(!(await save(b)).isError)
  const other = await prepared(bob, url)
  assert.notEqual(article.id, other.id)
  assert.deepEqual((await queue(a)).map(item => item.readerUrl), ['https://reader.test/#article=' + article.id])
  assert.deepEqual((await get(a)).articles.map(item => item.id), [article.id])
  assert.equal((await set(other.id)).isError, true)
  assert.ok(!(await set(article.id)).isError)
  assert.deepEqual((await get(a)).ids, [article.id])
  assert.deepEqual((await get(b)).ids, [])

  assert.equal((await alice.post('/api/mcp/revoke', { id: first.id })).status, 200)
  await assert.rejects(queue(a), { status: 401 })
  assert.deepEqual((await queue(b)).map(item => item.readerUrl), ['https://reader.test/#article=' + other.id])
  assert.equal((await bob.post('/api/mcp/revoke', { id: second.id })).status, 200)
  await assert.rejects(queue(b), { status: 401 })
})

test('saving again keeps the same queue item and restores it from the archive', async t => {
  let available = false
  const app = await setup(t, withChatGPT(publisher(() => available
    ? html(page('Recovered', '<p>The article is available again.</p>'))
    : new Response(null, { status: 404 }))))
  const owner = await login(app)
  const client = await connect(t, app)
  const url = 'https://publisher.test/article?private=value'
  const save = async url => {
    const result = await client.callTool({ name: 'save_article', arguments: { url } })
    assert.deepEqual(result.content, [{ type: 'text', text: 'Article is in your lazy-read Inbox.' }])
    assert.ok(!result.isError)
    assert.doesNotMatch(JSON.stringify(result), /publisher|private|value/)
  }

  await save(url)
  const article = await prepared(owner, url)
  assert.equal(article.status, 'failed')
  assert.equal(article.url, url)
  await owner.post('/api/articles', { url: 'https://publisher.test/second' })
  await prepared(owner, 'https://publisher.test/second')
  const ids = async () => (await owner.library()).articles.filter(a => !a.archived).map(a => a.id)
  const before = await ids()
  assert.equal(before.length, 2)
  await save(url + '&utm_source=chat#part')
  assert.equal((await prepared(owner, url)).status, 'failed')
  assert.deepEqual(await ids(), before)
  await owner.post('/api/organize', { action: 'archive', id: article.id })
  assert.deepEqual(await ids(), [before[0]])
  available = true
  await save(url)
  assert.deepEqual(await ids(), [article.id, before[0]])
  const recovered = await prepared(owner, url)
  assert.equal(recovered.title, 'Recovered')
  const list = await client.callTool({ name: 'list_queue', arguments: { maxMinutes: 1 } })
  assert.deepEqual(list.structuredContent.articles.map(a => a.title), ['Recovered'])
  await assertLinksOnly(app)
})

test('invalid input and storage failures do not expose credentials or internals', async t => {
  const app = await setup(t, withChatGPT())
  const owner = await login(app)
  const client = await connect(t, app)
  const url = 'https://publisher.test/'
  const invalid = async args => {
    const result = await client.callTool({ name: 'save_article', arguments: args })
    assert.equal(result.isError, true)
    assert.doesNotMatch(JSON.stringify(result), /secret|D1|SQLITE|INSERT|trigger/i)
  }
  await invalid({ url: 'https://owner:secret@publisher.test/' })
  await invalid({ url: 'http://publisher.test/' })
  await invalid({ url: 'https://127.0.0.1/' })
  await invalid({ url, action: 'delete' })
  await app.failSaves()
  await invalid({ url })
  assert.deepEqual((await owner.library()).articles, [])
})

test('list_queue returns ready articles in queue order without loading or moving them', async t => {
  let fetches = 0
  const outbound = publisher(url => {
    fetches++
    if (url.pathname === '/failed') return new Response(null, { status: 404 })
    return html(page(url.pathname.slice(1), '<p>Private article text for the reader alone.</p><img src="/picture.png">'))
  })
  const app = await setup(t, withChatGPT(outbound))
  const owner = await login(app)
  const client = await connect(t, app)
  const add = async title => {
    const url = `https://publisher.test/${title}?secret=value`
    const result = await client.callTool({ name: 'save_article', arguments: { url } })
    assert.ok(!result.isError)
    return prepared(owner, url)
  }
  const first = await add('First')
  const second = await add('Second')
  await owner.post('/api/organize', { action: 'up', id: first.id, neighbor: second.id })
  const archived = await add('Archived')
  await owner.post('/api/organize', { action: 'archive', id: archived.id })
  await add('failed')

  const before = (await owner.library()).articles
  const requests = fetches
  assert.equal(requests, 4)
  await assertLinksOnly(app)
  const result = await client.callTool({ name: 'list_queue', arguments: {} })
  assert.deepEqual(result.structuredContent, {
    articles: [
      { title: 'First', source: 'publisher.test', minutes: 1, readerUrl: `https://reader.test/#article=${first.id}` },
      { title: 'Second', source: 'publisher.test', minutes: 1, readerUrl: `https://reader.test/#article=${second.id}` },
    ],
  })
  assert.doesNotMatch(JSON.stringify(result), /secret|Private article text|Archived|failed|https:\/\/publisher/)
  assert.equal(fetches, requests)
  assert.deepEqual((await owner.library()).articles, before)
})

test('the reading time limit applies before the article count limit', async t => {
  const app = await setup(t, withChatGPT(publisher(url => {
    const content = 'Long enough to count as a paragraph of text. '.repeat(url.pathname === '/Long' ? 100 : 2)
    return html(page(url.pathname.slice(1), `<p>${content}</p>`))
  })))
  const owner = await login(app)
  const client = await connect(t, app)
  const list = args => client.callTool({ name: 'list_queue', arguments: args })
  assert.deepEqual((await list({})).structuredContent, { articles: [] })
  for (const title of ['Quick', 'Short', 'Long']) {
    const url = `https://publisher.test/${title}`
    await owner.post('/api/articles', { url })
    await prepared(owner, url)
  }
  const short = await list({ maxMinutes: 1, limit: 1 })
  assert.deepEqual(short.structuredContent.articles.map(a => a.title), ['Short'])
  for (const args of [{ limit: 11 }, { maxMinutes: 0 }, { limit: 1.5 }, { archived: true }]) {
    assert.equal((await list(args)).isError, true)
  }
})

test('a valid bearer cannot bypass the origin and request size checks', async t => {
  const app = await setup(t)
  const desktop = await register(app)
  const { access_token } = await authorize(app, desktop)
  const local = 'http://127.0.0.1:3456'
  const list = (origin, padding = '') => app.request('/mcp', {
    method: 'POST',
    headers: {
      origin,
      authorization: `Bearer ${access_token}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + padding,
  })
  for (const origin of ['null', '*', 'https://chatgpt.com', 'http://localhost:3456', 'http://127.0.0.1:3457']) {
    assert.equal((await list(origin)).status, 403)
  }
  assert.equal((await list('https://reader.test')).status, 200)
  assert.equal((await list(local, ' '.repeat(16 * 1024))).status, 413)
  const response = await list(local)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('access-control-allow-origin'), local)
  assert.match(response.headers.get('cache-control'), /no-store/)
  assert.match(await response.text(), /list_queue/)
})

test('publisher titles are truncated and stripped of URLs, markup and control characters', async t => {
  const title = 'Read \u202ethis [now](https://bad.test/secret) &lt;b&gt; ' + 'extra '.repeat(60)
  const app = await setup(t, withChatGPT(publisher(() =>
    html(page(title, '<p>This paragraph is available only in the reader.</p>'))
  )))
  const owner = await login(app)
  const url = 'https://publisher.test/'
  await owner.post('/api/articles', { url })
  await prepared(owner, url)
  const client = await connect(t, app)
  const result = await client.callTool({ name: 'list_queue', arguments: {} })
  const [article] = result.structuredContent.articles
  assert.match(article.title, /^Read/)
  assert.ok(article.title.length <= 160)
  assert.doesNotMatch(JSON.stringify(result), /\u202e|bad\.test|secret|<b>|paragraph/)

  const probe = await client.callTool({ name: 'list_queue', arguments: { title: 'secret' } })
  assert.equal(probe.isError, true)
  assert.doesNotMatch(JSON.stringify(probe), /bad\.test|secret|Read this/)
})

test('a break suggestion takes the first fitting Up next item, then falls back to Recently saved', async t => {
  const app = await setup(t, withChatGPT(publisher(url => {
    const title = url.pathname.slice(1)
    const words = { Long: 5400, Medium: 2600, Short: 2100 }[title]
    return html(page(title, '<p>' + 'sunlight '.repeat(words) + '</p>'))
  })))
  const owner = await login(app)
  const client = await connect(t, app)
  const suggest = async maxMinutes => {
    const result = await client.callTool({ name: 'list_queue', arguments: { maxMinutes, limit: 1 } })
    return result.structuredContent.articles.map(article => article.title)
  }
  for (const title of ['Long', 'Medium', 'Short']) {
    const url = 'https://publisher.test/' + title
    await client.callTool({ name: 'save_article', arguments: { url } })
    const { id } = await prepared(owner, url)
    if (title !== 'Short') {
      const response = await owner.post('/api/sync', { opId: crypto.randomUUID(), action: 'move', id })
      assert.equal(response.status, 200)
    }
  }
  const before = await owner.library()
  assert.deepEqual(await suggest(30), ['Long'])
  assert.deepEqual(await suggest(15), ['Medium'])
  assert.deepEqual(await suggest(10), ['Short'])
  assert.deepEqual(await suggest(5), [])
  assert.deepEqual(await owner.library(), before)
})

test('a legacy estimate includes the saved block and counts nested text once, keeping the position private', async t => {
  const app = await setup(t, withChatGPT())
  const owner = await login(app)
  const client = await connect(t, app)
  const url = 'https://publisher.test/secret'
  const { id } = await app.seedLegacy(url, 'Long read',
    '<p>' + 'sunlight '.repeat(4400) + '</p><blockquote><p>' + 'moonlight '.repeat(880) +
    '</p></blockquote><p>' + 'starlight '.repeat(215) + '</p>')
  await app.db.prepare('UPDATE articles SET minutes = 25 WHERE id = ?').bind(id).run()
  const suggest = async maxMinutes => {
    const result = await client.callTool({ name: 'list_queue', arguments: { maxMinutes, limit: 1 } })
    assert.doesNotMatch(JSON.stringify(result), /secret|light|paragraph|progress/)
    return result.structuredContent.articles
  }
  assert.deepEqual(await suggest(15), [])
  assert.equal((await owner.post('/api/articles/' + id + '/progress', { base: 0, paragraph: 2, remainingMinutes: 1 })).status, 200)
  assert.deepEqual(await suggest(4), [])
  assert.deepEqual(await suggest(5), [{
    title: 'Long read', source: 'publisher.test', minutes: 5, readerUrl: 'https://reader.test/#article=' + id,
  }])
  await owner.post('/api/articles/' + id + '/progress', { base: 1, paragraph: 0 })
  assert.deepEqual(await suggest(15), [])
})

test('queue suggestions for device links follow the accepted paragraph through advances and rewinds', async t => {
  const app = await setup(t, withChatGPT())
  const owner = await login(app)
  const client = await connect(t, app)
  const id = crypto.randomUUID()
  const sync = async change => {
    const response = await owner.post('/api/sync', { opId: crypto.randomUUID(), id, ...change })
    assert.equal(response.status, 200)
  }
  await sync({ action: 'save', url: 'https://publisher.test/secret', createdAt: 1 })
  const suggest = async maxMinutes => {
    const result = await client.callTool({ name: 'list_queue', arguments: { maxMinutes } })
    assert.doesNotMatch(JSON.stringify(result), /secret|paragraph|progress/)
    return result.structuredContent.articles.map(article => article.minutes)
  }
  const move = async (base, paragraph, remainingMinutes) => {
    const result = await owner.post('/api/articles/' + id + '/progress', { base, paragraph, remainingMinutes })
    assert.equal(result.status, 200)
  }
  assert.deepEqual(await suggest(30), [])
  await sync({ action: 'metadata', title: 'Long read', minutes: 25, paragraph: 0, remainingMinutes: null })
  assert.deepEqual(await suggest(15), [])
  await move(0, 40, 5)
  await move(0, 20, 12)
  assert.deepEqual(await suggest(5), [5])
  await move(1, 25, 30)
  await move(0, 40, 5)
  assert.deepEqual(await suggest(30), [25])
  await move(2, 60, 2)
  assert.deepEqual(await suggest(5), [2])
  await move(3, 0, 1)
  assert.deepEqual(await suggest(5), [])
  await assertLinksOnly(app)
})

test('pasted text is suggested by reader link without disclosing a title drawn from its first line', async t => {
  const id = crypto.randomUUID()
  const app = await setup(t, withChatGPT())
  const owner = await login(app)
  const article = {
    id, url: '', title: 'Private note', archived: false, upNext: null, createdAt: 1, status: 'ready',
    minutes: 25, progress: { paragraph: 0, version: 0 },
  }
  const reading = {
    html: '<p>' + 'sunlight '.repeat(5_280) + '</p><p>Private note</p>',
    images: [], language: 'en', byline: '', frameBlocked: true,
  }
  const transfer = async replace => {
    const body = { opId: crypto.randomUUID(), article, reading, images: {}, replace }
    assert.equal((await owner.post('/api/import', body)).status, 200)
  }
  await transfer()
  await owner.post('/api/articles/' + id + '/progress', { base: 0, paragraph: 1 })
  article.progress.paragraph = 2
  await transfer((await owner.library()).articles[0])
  const client = await connect(t, app)
  const result = await client.callTool({ name: 'list_queue', arguments: {} })
  assert.deepEqual(result.structuredContent, {
    articles: [{ title: 'Pasted text', source: 'Pasted text', minutes: 1, readerUrl: 'https://reader.test/#article=' + id }],
  })
  assert.doesNotMatch(JSON.stringify(result), /Private note/)
})

test('only an opted-in connection discovers the order, version and safe Inbox IDs', async t => {
  const app = await setup(t, withChatGPT(publisher(url =>
    html(page(url.pathname.slice(1), '<p>Private article text for the reader alone.</p>'))
  )))
  const owner = await login(app)
  const plain = await connect(t, app)
  const editor = await connect(t, app, await register(app), undefined, { priorities: 'write' })
  const ids = {}
  for (const title of ['First', 'Second', 'Archived']) {
    const url = 'https://publisher.test/' + title + '?secret=hidden'
    await owner.post('/api/articles', { url })
    ids[title] = (await prepared(owner, url)).id
  }
  await owner.post('/api/organize', { action: 'archive', id: ids.Archived })
  await owner.post('/api/sync', { opId: crypto.randomUUID(), action: 'move', id: ids.First })
  const { tools } = await editor.listTools()
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['get_up_next', 'list_queue', 'save_article', 'set_up_next'])
  for (const { name, annotations, _meta } of tools.filter(tool => tool.name.endsWith('_up_next'))) {
    assert.equal(annotations.readOnlyHint, name === 'get_up_next')
    assert.deepEqual(_meta.securitySchemes, [{ type: 'oauth2', scopes: ['queue:read', 'articles:save', 'priorities:write'] }])
  }
  const get = client => client.callTool({ name: 'get_up_next', arguments: {} })
  await assert.rejects(get(plain), { code: -32602 })
  const result = await get(editor)
  assert.ok(!result.isError)
  assert.deepEqual(result.structuredContent, {
    version: 1, ids: [ids.First],
    articles: [
      { id: ids.Second, title: 'Second', source: 'publisher.test' },
      { id: ids.First, title: 'First', source: 'publisher.test' },
    ],
  })
  assert.doesNotMatch(JSON.stringify(result), /secret|Private|progress|Archived|paragraph/)
})

test('a reader can authorize explicit Up next edits while a manual move defeats a stale replacement', async t => {
  const app = await setup(t, withChatGPT())
  const owner = await login(app)
  const plain = await connect(t, app)
  const editor = await connect(t, app, await register(app), undefined, { priorities: 'write' })
  for (const slug of ['a', 'b', 'c']) await owner.post('/api/articles', { url: 'https://publisher.test/' + slug })
  const [c, b, a] = (await owner.library()).articles.map(item => item.id)
  const get = async () => (await editor.callTool({ name: 'get_up_next', arguments: {} })).structuredContent
  const set = (version, ids, client = editor) => client.callTool({ name: 'set_up_next', arguments: { version, ids } })
  const { version } = await get()
  await assert.rejects(set(version, [a], plain), { code: -32602 })
  assert.ok(!(await set(version, [b, a])).isError)
  const first = await get()
  assert.deepEqual(first.ids, [b, a])
  assert.ok(!(await set(first.version, [a, b, c])).isError)

  const current = await get()
  await owner.post('/api/sync', { opId: crypto.randomUUID(), action: 'move', id: b, before: a })
  assert.equal((await set(current.version, [c, a, b])).isError, true)
  const manual = await get()
  assert.deepEqual(manual.ids, [b, a, c])
  assert.ok(!(await set(manual.version, [b, c])).isError)
  const { articles } = await owner.library()
  assert.deepEqual(articles.map(item => [item.id, item.upNext, item.archived]), [[c, 1, false], [b, 0, false], [a, null, false]])

  await owner.post('/api/organize', { action: 'archive', id: b })
  await owner.post('/api/organize', { action: 'delete', id: c, archived: false, confirmed: true })
  const after = await get()
  for (const ids of [[a, b], [c], [a, a], [crypto.randomUUID()]]) {
    assert.equal((await set(after.version, ids)).isError, true)
  }
  assert.deepEqual(await get(), after)
})

test('older reading positions still filter before the limit across a page of long articles', async t => {
  const match = crypto.randomUUID()
  const app = await setup(t, withChatGPT())
  const reader = await login(app)
  await app.db.batch(Array.from({ length: 11 }, (_, i) => {
    const id = i === 0 ? match : crypto.randomUUID()
    const html = '<p>Already read.</p><p>' + 'sunlight '.repeat(i === 0 ? 220 : 221) + '</p>'
    return app.db.prepare(`
      INSERT INTO articles (readerId, id, url, normalizedUrl, title, createdAt, position, status, minutes, reader, paragraph)
      VALUES (?, ?, '', ?, 'Private note', 1, ?, 'ready', 2, ?, 2)
    `).bind(reader.readerId, id, id, i, JSON.stringify({ html }))
  }))
  const client = await connect(t, app)
  const result = await client.callTool({ name: 'list_queue', arguments: { maxMinutes: 1, limit: 1 } })
  assert.deepEqual(result.structuredContent.articles.map(item => item.readerUrl), ['https://reader.test/#article=' + match])
})
