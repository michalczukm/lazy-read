import assert from 'node:assert/strict'
import test from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { login } from './client.mjs'
import { setup } from './harness.mjs'
import { authorize, clientId, connections, register, resource, withChatGPT } from './oauth.mjs'
import { html, page, prepared, publisher } from './publisher.mjs'

async function connect(t, app, identity, origin) {
  const { access_token } = await authorize(app, identity)
  const headers = { authorization: `Bearer ${access_token}` }
  if (origin) headers.origin = origin
  const client = new Client({ name: 'reader-test', version: '1' })
  t.after(() => client.close())
  await client.connect(new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers },
    fetch: app.request,
  }))
  return client
}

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

test('a ChatGPT connection survives migration with its original expiry', async t => {
  const app = await setup(t, undefined, {
    '0011_chatgpt.sql': db => db.prepare(`INSERT INTO chatgpt (id, connection, grantId, expiresAt)
      VALUES (1, 'existing', 'grant', unixepoch() * 1000 + 600000)`).run(),
    '0012_mcp_connections.sql': async db => {
      const row = await db.prepare('SELECT clientId, grantId FROM mcpConnections').first()
      assert.deepEqual(row, { clientId, grantId: 'grant' })
    },
  })
  const owner = await login(app)
  assert.deepEqual(await connections(owner), [{
    id: 'existing', name: 'ChatGPT', clientDomain: 'chatgpt.com', reference: '7555f92010',
    redirectOrigin: 'https://chatgpt.com', pending: false,
  }])
  await app.advance(601_000)
  assert.deepEqual(await connections(owner), [])
})

test('saving again keeps the same queue item and restores it from the archive', async t => {
  const app = await setup(t, withChatGPT())
  const owner = await login(app)
  const client = await connect(t, app)
  const url = 'https://publisher.test/article?private=value'
  const save = async url => {
    const result = await client.callTool({ name: 'save_article', arguments: { url } })
    assert.deepEqual(result.content, [{ type: 'text', text: 'Article is in your lazy-read queue.' }])
    assert.ok(!result.isError)
    assert.doesNotMatch(JSON.stringify(result), /publisher|private|value/)
  }

  await save(url)
  const [article] = (await owner.library()).articles
  assert.equal(article.url, url)
  await owner.post('/api/articles', { url: 'https://publisher.test/second' })
  const ids = async () => (await owner.library()).articles.filter(a => !a.archived).map(a => a.id)
  const before = await ids()
  assert.equal(before.length, 2)
  await save(url + '&utm_source=chat#part')
  assert.deepEqual(await ids(), before)
  await owner.post('/api/organize', { action: 'archive', id: article.id })
  assert.deepEqual(await ids(), [before[0]])
  await save(url)
  assert.deepEqual(await ids(), [article.id, before[0]])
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
    return html(page(url.pathname.slice(1), '<p>Private article text for the reader alone.</p>'))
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
