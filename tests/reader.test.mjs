import assert from 'node:assert/strict'
import test from 'node:test'
import { setup } from './harness.mjs'
import { login } from './client.mjs'
import { assertLinksOnly, assist, html, page, prepared, publisher, technical } from './publisher.mjs'

const url = 'https://publisher.test/reading'

test('a saved link is available while its short article prepares privately', async t => {
  const waiting = Promise.withResolvers()
  t.after(() => waiting.resolve())
  const app = await setup(t, publisher(async () => {
    await waiting.promise
    return html(page('Early spring', '<p>The first swallows have arrived in town.</p>'))
  }))
  const owner = await login(app)
  assert.equal((await owner.post('/api/articles', { url })).status, 200)
  const [pending] = (await owner.library()).articles
  assert.equal(pending.url, url)
  assert.equal(pending.status, 'preparing')
  waiting.resolve()
  const article = await prepared(owner, url)
  assert.equal(article.id, pending.id)
  assert.equal(article.status, 'ready')
  assert.equal(article.title, 'Early spring')
  assert.equal(article.minutes, 1)
  assert.equal(article.html, undefined)
  const path = '/api/articles/' + pending.id
  assert.equal((await app.request(path)).status, 401)
  const response = await owner.get(path)
  assert.equal(response.headers.get('content-security-policy'), "frame-ancestors 'none'")
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(response.status, 404)
  assert.equal(article.linkOnly, true)
  await assertLinksOnly(app)
  const { reading: reader } = await assist(app, url)
  assert.equal(reader.language, 'en')
  assert.equal(reader.byline, 'Jo Smith')
  assert.match(reader.html, /<p>The first swallows have arrived in town\.<\/p>/)
  assert.doesNotMatch(reader.html, /Early spring|Browse our products/)
})

test('technical writing retains its structure without executing or loading publisher content', async t => {
  const app = await setup(t, publisher(() => html(technical, {
    'x-frame-options': 'SAMEORIGIN',
  })))
  const { title, reading: reader } = await assist(app, url)
  assert.equal(title, 'A guide to article parsing')
  assert.equal(reader.frameBlocked, true)
  assert.match(reader.html, /Our first paragraph.*<h2>Implementation<\/h2>.*Our closing paragraph/s)
  assert.match(reader.html, /href="https:\/\/publisher.test\/reference"/)
  assert.match(reader.html, /<code>parse\(\)<\/code>/)
  assert.match(reader.html, /<ol>.*<li>Read the page<\/li>/s)
  assert.match(reader.html, /<blockquote>.*A good example/s)
  assert.match(reader.html, /<pre><code>if \(a &lt; b\) \{\n  return a &amp; 1/)
  assert.match(reader.html, /<figcaption>Steps in order<\/figcaption>/)
  assert.match(reader.html, /The parsing stages/)
  assert.match(reader.html, /<h2>Article parsing<\/h2>/)
  assert.doesNotMatch(reader.html, /<img|<script|<iframe|<svg|javascript:|data:|onclick|onerror|injected|tracking.test|user:pass/)
})

test('a declared Latin-1 encoding preserves accents in the title and article', async t => {
  const content = page('Café du jour', '<p>La récolte est déjà terminée.</p>')
  const app = await setup(t, publisher(({ pathname }) => {
    const body = pathname === '/meta' ? content.replace('<head>', '<head><meta charset="iso-8859-1">') : content
    return html(Buffer.from(body, 'latin1'), {
      'content-type': pathname === '/meta' ? 'text/html' : 'text/html; Charset="ISO-8859-1"',
    })
  }))
  for (const url of ['https://publisher.test/header', 'https://publisher.test/meta']) {
    const { title, reading } = await assist(app, url)
    assert.equal(title, 'Café du jour')
    assert.match(reading.html, /La récolte est déjà terminée/)
  }
})

test('a table keeps its native markup inside a named keyboard scroll region', async t => {
  const content = page('Seasons', `<p>Some temperatures in the valley.</p>
    <table onclick="injected()"><caption>Winter &amp; summer</caption>
    <tr><th>Season</th><th>Temperature</th></tr><tr><td>June</td><td>25</td></tr></table>`)
  const app = await setup(t, publisher(() => html(content)))
  const { reading } = await assist(app, url)
  assert.match(reading.html, /<div role="region" aria-label="Winter &amp; summer" tabindex="0"><table>.*<td>June<\/td>.*<\/table><\/div>/s)
  assert.doesNotMatch(reading.html, /onclick|injected/)
})

test('only public destinations receive requests, with no reader credentials, including redirects', async t => {
  const requests = []
  const app = await setup(t, publisher((destination, request) => {
    requests.push({
      host: destination.hostname,
      cookie: request.headers.get('cookie'),
      auth: request.headers.get('authorization'),
    })
    switch (destination.pathname) {
      case '/private': return Response.redirect('https://private.test/secret')
      case '/local': return Response.redirect('https://127.0.0.1/admin')
      case '/loop': return Response.redirect('https://publisher.test/loop')
      case '/redirect': return Response.redirect('https://final.test/writing')
      default: return html(technical, { 'content-security-policy': "default-src *; frame-ancestors 'none'" })
    }
  }, (host, type) => {
    if (host === 'private.test') return '10.0.0.5'
    if (host === 'mixed.test' && type === 28) return 'fd00::1'
    return '93.184.216.34'
  }))
  const owner = await login(app)
  for (const url of ['https://private.test/secret', 'https://mixed.test/secret',
    'https://publisher.test/private', 'https://publisher.test/local', 'https://publisher.test/loop']) {
    await owner.post('/api/articles', { url })
    const article = await prepared(owner, url)
    assert.equal(article.status, 'failed', url)
    assert.equal(article.url, url)
  }
  assert.ok(requests.length <= 6)
  assert.ok(requests.every(item => item.host === 'publisher.test'))
  const redirect = 'https://publisher.test/redirect'
  await owner.post('/api/articles', { url: redirect })
  const article = await prepared(owner, redirect)
  assert.equal(article.url, redirect)
  assert.equal(article.status, 'ready')
  const { reading } = await assist(app, redirect)
  assert.match(reading.html, /https:\/\/final.test\/reference/)
  assert.equal(reading.frameBlocked, true)
  assert.ok(requests.every(item => item.cookie === null && item.auth === null))
})

function blockedDomain(domain) {
  const block = `<h2><span data-translate="unable_to_access">You are unable to access</span> ${domain}</h2>`
  return new Response(block, { status: 403, headers: { 'content-type': 'text/html' } })
}

test('blocked Medium articles use the matching publication, profile or custom domain feed', async t => {
  const requests = []
  const feeds = new Map()
  const app = await setup(t, publisher(url => {
    requests.push(url.href)
    const article = feeds.get(url.href)
    if (!article) return url.hostname === 'netflixtechblog.com' ? blockedDomain('medium.com') : new Response(null, { status: 403 })
    return new Response(`<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
      <item><link>https://other.test${article.pathname}</link>
        <title>Other site</title><content:encoded><![CDATA[<p>Wrong article</p>]]></content:encoded></item>
      <item><link>${article.href}?source=rss----123</link><title><![CDATA[Agents & isolation]]></title>
        <content:encoded><![CDATA[<p>How to isolate <a href="/agents">agents</a>.</p>
        <script>injected()</script><p>The end of the article.</p>]]></content:encoded></item>
    </channel></rss>`, { headers: { 'content-type': 'text/xml; charset=UTF-8' } })
  }))
  for (const [prefix, path] of [
    ['https://medium.com/airbnb-engineering', '/feed/airbnb-engineering'],
    ['https://medium.com/@dan_abramov', '/feed/@dan_abramov'],
    ['https://ev.medium.com', '/feed'],
    ['https://netflixtechblog.com', '/feed'],
  ]) {
    const article = new URL(prefix + '/agent-isolation-c8f6e4c505e7')
    const feed = article.origin + path
    feeds.set(feed, article)
    const source = article.href + '?source=share'
    const { title, reading } = await assist(app, source)
    assert.equal(title, 'Agents & isolation')
    assert.ok(reading.html.includes(`href="${article.origin}/agents"`))
    assert.match(reading.html, /How to isolate .*The end of the article/s)
    assert.doesNotMatch(reading.html, /Wrong article|injected/)
    assert.equal(reading.frameBlocked, true)
    assert.deepEqual(requests.splice(0), [source, feed])
  }

  const owner = await login(app)
  const missing = 'https://netflixtechblog.com/older-article-abcd1234abcd'
  await owner.post('/api/articles', { url: missing })
  assert.equal((await prepared(owner, missing)).status, 'failed')
})

test('only identified Medium articles request a feed and feed redirects are not followed', async t => {
  const requests = []
  const app = await setup(t, publisher(url => {
    requests.push(url.href)
    if (url.pathname === '/feed') return Response.redirect('https://other.test/rss')
    return blockedDomain('notmedium.com')
  }))
  const owner = await login(app)
  const other = 'https://publisher.test/agent-isolation-c8f6e4c505e7'
  const medium = 'https://writer.medium.com/agent-isolation-c8f6e4c505e7'
  for (const url of [other, medium]) {
    await owner.post('/api/articles', { url })
    assert.equal((await prepared(owner, url)).status, 'failed')
  }
  assert.deepEqual(requests, [other, medium, 'https://writer.medium.com/feed'])
})

test('Medium metadata needs a complete feed and a full article body', async t => {
  const articleUrl = 'https://writer.medium.com/agent-isolation-f394d68d4e7'
  const start = `<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item>
    <link>${articleUrl}</link><title>Agents</title>`
  const finish = '</item></channel></rss>'
  let feed = start + '<content:encoded><![CDATA[<p>First paragraph only.</p>'
  const app = await setup(t, publisher(url => url.pathname === '/feed'
    ? new Response(feed, { headers: { 'content-type': 'text/xml' } })
    : new Response(null, { status: 403 })))
  const owner = await login(app)
  await owner.post('/api/articles', { url: articleUrl })
  const failed = await prepared(owner, articleUrl)
  assert.equal(failed.status, 'failed')
  const retry = '/api/articles/' + failed.id + '/retry'
  const content = text => `<content:encoded><![CDATA[<p>${text}</p>]]></content:encoded>`
  for (const partial of [
    content('Incomplete item') + '</rss>',
    '<description>Member preview only</description>' + finish,
    content('Introduction. <a href="/more">Continue reading on Medium »</a>') + finish,
    content('Introduction. Become a member to read this story.') + finish,
    '<item><link>https://other.test/article</link>' + content('Wrong article') + '</item>' + finish,
  ]) {
    feed = start + partial
    await owner.post(retry)
    assert.equal((await prepared(owner, articleUrl)).status, 'failed', partial)
  }
  feed = start + content('The full article.') + finish
  await owner.post(retry)
  const ready = await prepared(owner, articleUrl)
  assert.equal(ready.title, 'Agents')
  assert.equal(ready.linkOnly, true)
  await assertLinksOnly(app)
})

test('access prompts, unsupported responses and oversized pages leave a recoverable original', async t => {
  const sources = {
    forbidden: () => new Response(technical, { status: 403 }),
    unknownCharset: () => html(technical, { 'content-type': 'text/html;charset=unknown-8bit' }),
    unsupported: () => new Response(technical, { headers: { 'content-type': 'text/plain' } }),
    prompt: () => html(page('Members only', '<p>Sign in to continue reading this article.</p>')),
    paywall: () => html(page('Private', '<p>This is only the first paragraph.</p><p>Subscribe to keep reading.</p>')),
    empty: () => html(page('No article', '<form><input type="password"></form>')),
    oversized: () => html(page('Too big', `<!--${'x'.repeat(2_100_000)}--><p>Just a little text.</p>`)),
  }
  const owner = await login(await setup(t, publisher(url => sources[url.pathname.slice(1)]())))
  for (const name of Object.keys(sources)) {
    const url = 'https://publisher.test/' + name
    await owner.post('/api/articles', { url })
    const article = await prepared(owner, url)
    assert.equal(article.status, 'failed', name)
    assert.equal(article.url, url)
    assert.equal((await owner.get('/api/articles/' + article.id)).status, 404)
  }
})

test('retry prepares the same failed link in place without replacing a ready article', async t => {
  let allowed = false
  const owner = await login(await setup(t, publisher(() => allowed
    ? html(technical)
    : new Response(null, { status: 403 }))))
  await owner.post('/api/articles', { url })
  const failed = await prepared(owner, url)
  assert.equal(failed.status, 'failed')
  const retry = '/api/articles/' + failed.id + '/retry'
  await owner.post('/api/articles', { url: 'https://other.test/latest' })
  allowed = true
  assert.equal((await owner.post(retry)).status, 200)
  const ready = await prepared(owner, url)
  assert.equal(ready.status, 'ready')
  assert.equal(ready.id, failed.id)
  assert.equal((await owner.post(retry)).status, 409)
  assert.deepEqual((await owner.library()).articles.map(a => a.url), ['https://other.test/latest', url])
})

test('a section heading that shares words with the title is preserved', async t => {
  const cases = [
    ['Energy', 'Saving Energy'],
    ['Machine learning and statistics', 'Machine learning'],
  ]
  const app = await setup(t, publisher(({ pathname }) => {
    const [title, heading] = cases[pathname.slice(1)]
    return html(page(title, `<h2>${heading}</h2><p>The first paragraph of this section.</p>`))
  }))
  for (const [index, [, heading]] of cases.entries()) {
    const url = 'https://publisher.test/' + index
    const { reading } = await assist(app, url)
    assert.ok(reading.html.includes(`<h2>${heading}</h2>`), reading.html)
  }
})

test('a publisher that repeats a title prefix does not create an extra heading', async t => {
  const title = 'From Markup to Text: A Guide to Article Parsing'
  const content = page(title, `<h2>From Markup to Text: ${title}</h2><p>The first paragraph of the article.</p>`)
  const app = await setup(t, publisher(() => html(content)))
  const { reading } = await assist(app, url)
  assert.match(reading.html, /The first paragraph/)
  assert.doesNotMatch(reading.html, /From Markup to Text/)
})

test('an interrupted preparation becomes retryable after the Worker deadline', async t => {
  const waiting = Promise.withResolvers()
  t.after(() => waiting.resolve())
  let stalled = true
  const app = await setup(t, publisher(async () => {
    if (stalled) await waiting.promise
    return html(technical)
  }))
  const owner = await login(app)
  await owner.post('/api/articles', { url })
  const [pending] = (await owner.library()).articles
  const retry = '/api/articles/' + pending.id + '/retry'
  assert.equal((await owner.post(retry)).status, 409)
  await app.advance(31_000)
  stalled = false
  assert.equal((await owner.library()).articles[0].status, 'failed')
  assert.equal((await owner.post(retry)).status, 200)
  assert.equal((await prepared(owner, url)).status, 'ready')
})
