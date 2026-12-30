import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { readResponse } from '../content/response.ts'
import { setup } from './harness.mjs'
import { jsonPost, login } from './client.mjs'
import { assertLinksOnly, assist, diagram, html, illustration, page, prepared, publisher } from './publisher.mjs'

const url = 'https://publisher.test/reading'

test('bounded image downloads work on Safari streams without an async iterator', async () => {
  const response = () => {
    const result = new Response(diagram, { headers: { 'content-type': 'image/png' } })
    Object.defineProperty(result.body, Symbol.asyncIterator, { value: undefined })
    return result
  }
  const image = await readResponse(new URL(url), response(), ['image/png'], diagram.length)
  assert.deepEqual(Buffer.from(image.bytes), diagram)
  await assert.rejects(readResponse(new URL(url), response(), ['image/png'], diagram.length - 1), /too large/)
})

test('Reader shows private illustrations in place and keeps captions and text for missing ones', async t => {
  const app = await setup(t, publisher(illustration))
  const { reading } = await assist(app, url)
  assert.match(reading.html, /Early summer.*<figure>.*<img [^>]*alt="The valley in June"[^>]*>.*<figcaption>The first day of summer.*Snow returns.*The last day of autumn.*By December/s)
  assert.doesNotMatch(reading.html, /publisher.test|valley.png|missing.png/)
  assert.equal(reading.images.length, 1)
  const [path] = reading.images
  assert.ok(path.startsWith('/local-media/'))
  assert.ok(reading.html.includes(`src="${path}"`))
  await assertLinksOnly(app)
})

test('legacy Reader text and images stay private and recoverable after the publisher vanishes', async t => {
  const app = await setup(t, publisher(() => new Response(null, { status: 410 })))
  const { id, path, article } = await app.seedLegacy(url)
  const owner = await login(app)
  assert.equal((await app.request('/api/assist', jsonPost({ url }))).status, 422)
  assert.deepEqual((await owner.library()).articles, [article])
  const action = { id, opId: crypto.randomUUID(), action: 'metadata', title: 'Other', minutes: 3, paragraph: 0, remainingMinutes: null }
  assert.equal((await owner.post('/api/sync', action)).status, 200)
  assert.equal((await owner.post('/api/articles', { url })).status, 200)
  assert.equal((await owner.post('/api/articles/' + id + '/retry')).status, 409)
  assert.deepEqual((await owner.library()).articles, [article])
  const reading = await (await owner.get('/api/articles/' + id)).json()
  assert.deepEqual(reading.images, [path])
  assert.match(reading.html, /Early summer/)
  assert.equal((await app.request(path)).status, 401)
  const { key } = await (await owner.post('/api/shortcut/key')).json()
  assert.equal((await app.request(path, { headers: { authorization: 'Bearer ' + key } })).status, 401)
  const response = await owner.get(path)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'image/png')
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), diagram)
})

test('unsafe destinations, oversized files and disguised HTML keep only the alternative text', async t => {
  const requests = []
  const pictures = ['redirect', 'oversized', 'html', 'svg', 'valid']
    .map(name => `<figure><img src="/${name}" alt="Figure ${name}"></figure>`).join('')
  const app = await setup(t, publisher((destination, request) => {
    requests.push({ host: destination.hostname, headers: request.headers })
    const png = bytes => new Response(bytes, { headers: { 'content-type': 'image/png' } })
    switch (destination.pathname) {
      case '/reading': return html(page('Examples', `<p>Examples of five illustrations.</p>${pictures}`))
      case '/redirect': return Response.redirect('https://private.test/secret')
      case '/oversized': return png(Buffer.concat([diagram, Buffer.alloc(2_000_000)]))
      case '/html': return png('<script>alert(1)</script>')
      case '/svg': return new Response('<svg onload="alert(1)"/>', { headers: { 'content-type': 'image/svg+xml' } })
      default: return png(diagram)
    }
  }, host => host === 'private.test' ? '192.168.1.1' : '93.184.216.34'))
  const { reading } = await assist(app, url)
  assert.match(reading.html, /Figure redirect.*Figure oversized.*Figure html.*Figure svg.*alt="Figure valid"/s)
  assert.equal(reading.images.length, 1)
  assert.equal(reading.html.match(/<img /g).length, 1)
  assert.ok(requests.every(({ host, headers }) =>
    host === 'publisher.test' && !headers.has('cookie') && !headers.has('authorization')
  ))
})

test('truncated image containers leave alt text while a real JPEG is still readable', async t => {
  const jpeg = Buffer.from(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJVAA//Z',
    'base64',
  )
  const media = {
    jpeg: Buffer.concat([jpeg.subarray(0, 19), jpeg.subarray(-2)]),
    png: Buffer.concat([diagram.subarray(0, 16), diagram.subarray(-12)]),
    gif: Buffer.from('GIF89a............not an image;'),
    webp: Buffer.from('RIFF....WEBPVP8Lonly a header'),
    valid: jpeg,
  }
  const pictures = Object.keys(media).map(name => `<figure><img src="/${name}" alt="Figure ${name}"></figure>`).join('')
  const app = await setup(t, publisher(({ pathname }) => {
    if (pathname === '/reading') return html(page('Gallery', `<p>Views of the city.</p>${pictures}`))
    const name = pathname.slice(1)
    return new Response(media[name], { headers: { 'content-type': 'image/' + (name === 'valid' ? 'jpeg' : name) } })
  }))
  const { reading, data } = await assist(app, url)
  assert.equal(reading.images.length, 1)
  assert.match(reading.html, /Figure jpeg.*Figure png.*Figure gif.*Figure webp.*alt="Figure valid"/s)
  assert.deepEqual(Buffer.from(await data.get(reading.images[0]).arrayBuffer()), jpeg)
})

test('long galleries have a request budget and repeated images share one private copy', async t => {
  const sources = ['/first', '/first', ...Array.from({ length: 10 }, (_, i) => '/image-' + i)]
  const gallery = sources.map(src => `<figure><img alt="Illustration ${src}" src="${src}"></figure>`).join('')
  const requests = []
  const app = await setup(t, publisher(({ pathname }) => {
    if (pathname === '/reading') return html(page('Gallery', `<p>Views of the city.</p>${gallery}`))
    requests.push(pathname)
    return new Response(diagram, { headers: { 'content-type': 'image/png' } })
  }))
  const { reading } = await assist(app, url)
  assert.equal(requests.length, 8)
  assert.equal(reading.images.length, 8)
  assert.equal(reading.html.split(reading.images[0]).length - 1, 2)
  assert.match(reading.html, /Illustration \/image-9/)
})

test('deletion revokes legacy images and a late metadata response cannot resurrect a link', async t => {
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  t.after(() => resume.resolve())
  let delayed = true
  const app = await setup(t, publisher(async destination => {
    if (delayed) {
      started.resolve()
      await resume.promise
    }
    return illustration(destination)
  }))
  const owner = await login(app)
  const remove = async id => {
    const response = await owner.post('/api/organize', { action: 'delete', id, confirmed: true, archived: false })
    assert.equal(response.status, 200)
  }
  const { id, path } = await app.seedLegacy(url)
  await remove(id)
  assert.equal((await owner.get(path)).status, 404)
  await owner.post('/api/articles', { url })
  await started.promise
  const [pending] = (await owner.library()).articles
  await remove(pending.id)
  delayed = false
  resume.resolve()
  await owner.post('/api/articles', { url })
  const latest = await prepared(owner, url)
  assert.equal(latest.status, 'ready')
  assert.equal((await owner.get(path)).status, 404)
  assert.equal((await owner.get('/api/articles/' + pending.id)).status, 404)
  assert.deepEqual((await owner.library()).articles, [latest])
  await storedImages(app, 0)
})

async function storedImages(app, count) {
  for (let i = 0; i < 80; i++) {
    const keys = await app.media()
    if (keys.length === count) return keys
    await delay(25)
  }
  assert.fail(`Expected ${count} stored images, got ${(await app.media()).length}`)
}

test('after an R2 outage each library sync cleans up only its own deleted images', async t => {
  const app = await setup(t)
  const alice = await login(app)
  const bob = await login(app, 'bob')
  const first = await app.seedLegacy(url)
  const second = await app.seedLegacy(url, undefined, undefined, bob.readerId)
  await app.advance(1000, { failMediaDeletes: true })
  for (const [owner, { id, path }] of [[alice, first], [bob, second]]) {
    const removed = await owner.post('/api/organize', { action: 'delete', id, confirmed: true, archived: false })
    assert.equal(removed.status, 200)
    assert.equal((await owner.get(path)).status, 404)
    assert.deepEqual((await owner.library()).articles, [])
  }
  assert.equal((await app.media()).length, 2)
  await app.advance(2000)
  await alice.library()
  assert.deepEqual(await storedImages(app, 1), [bob.readerId + '/' + second.path.slice('/api/media/'.length)])
  await bob.library()
  await storedImages(app, 0)
})

test('retrying an interrupted legacy download cleans only the old attempt when R2 recovers', async t => {
  const app = await setup(t, publisher(illustration))
  const owner = await login(app)
  const { id } = await app.seedLegacy(url)
  await app.db.prepare("UPDATE articles SET reader = NULL, status = 'preparing', minutes = NULL WHERE id = ?").bind(id).run()
  const { path } = await app.seedLegacy('https://publisher.test/other')
  await app.advance(31_000, { failMediaDeletes: true })
  assert.equal((await owner.post('/api/articles/' + id + '/retry')).status, 200)
  assert.equal((await prepared(owner, url)).status, 'ready')
  assert.equal((await app.media()).length, 2)
  await app.advance(32_000)
  await owner.library()
  assert.deepEqual(await storedImages(app, 1), [owner.readerId + '/' + path.slice('/api/media/'.length)])
  assert.equal((await owner.get(path)).status, 200)
})

test('public Flourish previews and local descriptions survive the image limit without running embeds', async t => {
  const calls = []
  const photos = Array.from({ length: 8 }, (_, i) => `<img src="/photo-${i}" alt="Photo ${i}">`).join('')
  const chart = (id, description) => `
    <div class="upHtmlApp"><div class="up-html-app">
      <div class="flourish-embed" data-src="visualisation/${id}?1748157"><script src="https://public.flourish.studio/resources/embed.js"></script></div>
    </div></div>
    <div class="upArticleReference"><span class="up-article-reference">
      <button aria-controls="repeated">Open image description Close image description</button>
      <div id="repeated" class="up-article-reference__content" aria-hidden="true" inert><span>${description}</span></div>
    </span></div>`
  const body = page('Survey', `<p>Before the results.</p>${photos}
    ${chart(123, 'Rates fell from 50% to 30%.')}${chart(456, 'The <b>second</b> measure grew.')}
    <div class="flourish-embed" data-src="visualisation/123/../../private"></div>
    <img alt="Capacity diagram" src="/capacity.png"><p>After the results.</p>`)
  const app = await setup(t, publisher(u => {
    if (u.pathname === '/reading') return html(body)
    calls.push(u.href)
    if (u.pathname === '/visualisation/123/thumbnail') return Response.redirect('https://public.flourish.studio/preview.jpg')
    if (u.pathname === '/visualisation/456/thumbnail') return new Response(null, { status: 204 })
    return new Response(diagram, { headers: { 'content-type': 'image/png' } })
  }))
  const { reading, missingImages } = await assist(app, url)
  assert.equal(missingImages, true)
  assert.equal(reading.images.length, 7)
  assert.match(reading.html, /Before the results.*Photo 7.*<img [^>]+alt="Chart">.*View on Flourish.*Rates fell.*The second measure grew.*alt="Capacity diagram".*After the results/s)
  assert.doesNotMatch(reading.html, /Open image description|Close image description|<script|<iframe|data-src|thumbnail/)
  assert.match(reading.html, /href="https:\/\/public\.flourish\.studio\/visualisation\/456\/"/)
  assert.equal(calls.length, 9)
  assert.ok(calls.includes('https://public.flourish.studio/visualisation/123/thumbnail'))
  assert.ok(calls.includes('https://publisher.test/capacity.png'))
  assert.ok(!calls.some(path => /private|embed.js|photo-[567]/.test(path)))
  await assertLinksOnly(app)
})

test('a publisher preview keeps its own description without a second chart download', async t => {
  const calls = []
  const app = await setup(t, publisher(u => {
    if (u.pathname === '/reading') return html(page('Costs', `
      <p>The annual cost of the program.</p>
      <div class="flourish-embed" data-src="visualisation/123">
        <noscript><img src="/preview.png" alt="Costs doubled in May"></noscript>
      </div>
      <p>Source and methodology.</p>`))
    calls.push(u.href)
    return new Response(diagram, { headers: { 'content-type': 'image/png' } })
  }))
  const { reading, missingImages } = await assist(app, url)
  assert.deepEqual(calls, ['https://publisher.test/preview.png'])
  assert.match(reading.html, /<img [^>]+alt="Costs doubled in May">.*View on Flourish/s)
  assert.equal(missingImages, false)
})
