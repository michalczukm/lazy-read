import assert from 'node:assert/strict'
import test from 'node:test'
import { setup } from './harness.mjs'
import { beforeRateLimitBurst, jsonPost, login } from './client.mjs'
import { diagram, html, illustration, page, publisher } from './publisher.mjs'

const url = 'https://publisher.test/reading'

test('icon assistance accepts only an origin and rejects invalid or oversized images', async t => {
  const requests = []
  const limit = 128 * 1024
  const padded = size => Buffer.concat([diagram.subarray(0, -12), Buffer.alloc(size - diagram.length), diagram.subarray(-12)])
  const icons = [diagram, Buffer.from('<svg></svg>'), padded(limit), padded(limit + 1)]
  const app = await setup(t, publisher(destination => {
    requests.push(destination.href)
    if (destination.pathname === '/') return html(page('Home', ''))
    return new Response(icons.shift(), { headers: { 'content-type': 'image/x-icon' } })
  }))
  const icon = () => app.request('/api/assist?icon', jsonPost({ url: 'https://publisher.test' }))
  assert.equal((await app.request('/api/assist?icon', jsonPost({ url }))).status, 400)
  const response = await icon()
  assert.equal(response.headers.get('content-type'), 'image/png')
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), diagram)
  assert.equal((await icon()).status, 204)
  assert.equal((await (await icon()).arrayBuffer()).byteLength, limit)
  assert.equal((await icon()).status, 204)
  assert.deepEqual(requests, ['/favicon.ico', '/favicon.ico', '/', '/favicon.ico', '/favicon.ico', '/']
    .map(path => 'https://publisher.test' + path))
})

test('new and previously saved links can use declared PNGs, embedded PNGs and a linked blog icon', async t => {
  const example = {
    'author.test': '<link rel="icon" href="https://cdn.test/logo.png">',
    'software.test': '<link rel="icon" href="/shared/icon.svg">',
    'books.test': '<link rel="shortcut icon" href="/theme/pink.png">',
  }
  const app = await setup(t, publisher(({ hostname, pathname }) => {
    if (pathname === '/favicon.ico') return new Response(null, { status: 404 })
    if (hostname === 'books.test' && pathname === '/') return html(page('Home', '<a href="/blog">Blog</a>'))
    if (pathname === '/shared/icon.svg') return new Response(
      '<svg><image href="data:image/png;base64,' + diagram.toString('base64') + '"/></svg>',
      { headers: { 'content-type': 'image/svg+xml' } })
    if (pathname === '/theme/pink.png' || (hostname === 'cdn.test' && pathname === '/logo.png')) {
      return new Response(diagram, { headers: { 'content-type': 'image/png' } })
    }
    return html(page('A story', '<p>Enough text to read at home.</p>').replace('</head>', example[hostname] + '</head>'))
  }))
  for (const host of Object.keys(example)) {
    const url = 'https://' + host
    const response = await app.request('/api/assist?icon', jsonPost({ url }))
    assert.equal(response.headers.get('content-type'), 'image/png')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), diagram)
    const article = await app.request('/api/assist', jsonPost({ url: url + '/story' }))
    const data = await article.formData()
    assert.deepEqual(Buffer.from(await data.get('icon').arrayBuffer()), diagram)
    assert.deepEqual(JSON.parse(data.get('article')).reading.images, [])
  }
})

test('one-time assistance returns a private, illustrated Reader copy without a login or cloud save', async t => {
  const requests = []
  const app = await setup(t, publisher((url, request) => {
    requests.push(request)
    return illustration(url)
  }))
  const response = await app.request('/api/assist', jsonPost({ url }))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('set-cookie'), null)
  assert.equal(response.headers.get('access-control-allow-origin'), null)
  const data = await response.formData()
  const { title, minutes, reading } = JSON.parse(data.get('article'))
  assert.equal(title, 'Seasons in the valley')
  assert.equal(minutes, 1)
  assert.match(reading.html, /<img src="\/local-media\/0" alt="The valley in June">.*Snow returns/s)
  assert.doesNotMatch(reading.html, /publisher.test|Browse our products|\.png/)
  assert.deepEqual(reading.images, ['/local-media/0'])
  const image = data.get(reading.images[0])
  assert.equal(image.type, 'image/png')
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), diagram)
  assert.ok(requests.every(req => !req.headers.has('cookie') && !req.headers.has('authorization')))
  assert.deepEqual((await (await login(app)).library()).articles, [])
  assert.deepEqual(await app.media(), [])
})

test('assistance accepts only same-origin URL submissions, without credentials or private destinations', async t => {
  const destinations = []
  const app = await setup(t, publisher(destination => {
    destinations.push(destination.href)
    return Response.redirect('https://private.test/member')
  }, host => host === 'private.test' ? '192.168.10.1' : '93.184.216.34'))
  const submit = (body, headers = {}) => {
    const init = jsonPost(body)
    Object.assign(init.headers, headers)
    return app.request('/api/assist', init)
  }
  assert.equal((await submit({ url }, { origin: 'https://other.test' })).status, 403)
  assert.equal((await submit({ url }, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await submit({ url }, { cookie: 'token=x' })).status, 403)
  assert.equal((await submit({ url }, { authorization: 'Bearer x' })).status, 403)
  assert.equal((await submit({ url: 'https://localhost/a' })).status, 400)
  assert.equal((await submit({ url, text: 'private' })).status, 400)
  assert.equal((await submit({ url: 'x'.repeat(20_000) })).status, 413)
  const blocked = await submit({ url })
  assert.equal(blocked.status, 422)
  assert.doesNotMatch(await blocked.text(), /publisher|private.test|member/)
  assert.deepEqual(destinations, [url])
})

test('assistance limits repeated fetches from the same address', async t => {
  const app = await setup(t, publisher(() => new Response(null, { status: 404 })))
  await beforeRateLimitBurst()
  const responses = await Promise.all(Array.from({ length: 6 }, () => app.request('/api/assist', jsonPost({ url }))))
  assert.deepEqual(responses.map(r => r.status).sort(), [422, 422, 422, 422, 422, 429])
})

test('assistance bounds the Reader copy even when escaping expands a small page', async t => {
  const article = page('Ampersands', '<p>Read the following list ' + '& '.repeat(260_000) + '</p>')
  const app = await setup(t, publisher(() => html(article)))
  const response = await app.request('/api/assist', jsonPost({ url }))
  assert.equal(response.status, 422)
})

test('assistance reserves room for each repeated illustration when Cloud assigns private paths', async t => {
  const text = '<p>' + 'Long walk. '.repeat(100) + 'x'.repeat(1_498_530) + '</p>'
  const maps = '<img src="/valley.png" alt="Map">'.repeat(3)
  const app = await setup(t, publisher(source => source.pathname === '/reading' ? html(page('Map', text + maps)) : illustration(source)))
  const response = await app.request('/api/assist', jsonPost({ url }))
  assert.equal(response.status, 422)
})

test('assistance requires text that will survive restore and transfer', async t => {
  const pageWithOnlySvg = page('Map', '<p><svg><text>A map is here</text></svg></p>')
  const app = await setup(t, publisher(() => html(pageWithOnlySvg)))
  const response = await app.request('/api/assist', jsonPost({ url }))
  assert.equal(response.status, 422)
})
