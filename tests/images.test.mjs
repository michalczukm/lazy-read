import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { setup } from './harness.mjs'
import { login } from './client.mjs'
import { diagram, html, illustration, page, prepared, publisher } from './publisher.mjs'

const url = 'https://publisher.test/reading'

test('Reader shows private illustrations in place and keeps captions and text for missing ones', async t => {
  const app = await setup(t, publisher(illustration))
  const owner = await login(app)
  await owner.post('/api/articles', { url })
  const article = await prepared(owner, url)
  const reading = await (await owner.get('/api/articles/' + article.id)).json()
  assert.match(reading.html, /Early summer.*<figure>.*<img [^>]*alt="The valley in June"[^>]*>.*<figcaption>The first day of summer.*Snow returns.*The last day of autumn.*By December/s)
  assert.doesNotMatch(reading.html, /publisher.test|valley.png|missing.png/)
  assert.equal(reading.images.length, 1)
  const [path] = reading.images
  assert.ok(path.startsWith('/api/'))
  assert.ok(reading.html.includes(`src="${path}"`))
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
  const owner = await login(app)
  await owner.post('/api/articles', { url })
  const article = await prepared(owner, url)
  const reading = await (await owner.get('/api/articles/' + article.id)).json()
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
  const owner = await login(await setup(t, publisher(({ pathname }) => {
    if (pathname === '/reading') return html(page('Gallery', `<p>Views of the city.</p>${pictures}`))
    const name = pathname.slice(1)
    return new Response(media[name], { headers: { 'content-type': 'image/' + (name === 'valid' ? 'jpeg' : name) } })
  })))
  await owner.post('/api/articles', { url })
  const article = await prepared(owner, url)
  const reading = await (await owner.get('/api/articles/' + article.id)).json()
  assert.equal(reading.images.length, 1)
  assert.match(reading.html, /Figure jpeg.*Figure png.*Figure gif.*Figure webp.*alt="Figure valid"/s)
  assert.deepEqual(Buffer.from(await (await owner.get(reading.images[0])).arrayBuffer()), jpeg)
})

test('long galleries have a request budget and repeated images share one private copy', async t => {
  const sources = ['/first', '/first', ...Array.from({ length: 10 }, (_, i) => '/image-' + i)]
  const gallery = sources.map(src => `<figure><img alt="Illustration ${src}" src="${src}"></figure>`).join('')
  const requests = []
  const owner = await login(await setup(t, publisher(({ pathname }) => {
    if (pathname === '/reading') return html(page('Gallery', `<p>Views of the city.</p>${gallery}`))
    requests.push(pathname)
    return new Response(diagram, { headers: { 'content-type': 'image/png' } })
  })))
  await owner.post('/api/articles', { url })
  const article = await prepared(owner, url)
  const reading = await (await owner.get('/api/articles/' + article.id)).json()
  assert.equal(requests.length, 8)
  assert.equal(reading.images.length, 8)
  assert.equal(reading.html.split(reading.images[0]).length - 1, 2)
  assert.match(reading.html, /Illustration \/image-9/)
})

test('deleting a saved article revokes its images, including across saves during a delayed download', async t => {
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  t.after(() => resume.resolve())
  let delayed = false
  const owner = await login(await setup(t, publisher(async destination => {
    if (delayed && destination.pathname === '/valley.png') {
      started.resolve()
      await resume.promise
    }
    return illustration(destination)
  })))
  const remove = async id => {
    const response = await owner.post('/api/organize', { action: 'delete', id, confirmed: true, archived: false })
    assert.equal(response.status, 200)
  }
  await owner.post('/api/articles', { url })
  const first = await prepared(owner, url)
  const { images: [path] } = await (await owner.get('/api/articles/' + first.id)).json()
  await remove(first.id)
  assert.equal((await owner.get(path)).status, 404)

  delayed = true
  await owner.post('/api/articles', { url })
  await started.promise
  const [pending] = (await owner.library()).articles
  await remove(pending.id)
  delayed = false
  resume.resolve()
  await owner.post('/api/articles', { url })
  const latest = await prepared(owner, url)
  const { images: [replacement] } = await (await owner.get('/api/articles/' + latest.id)).json()
  assert.equal((await owner.get(replacement)).status, 200)
  assert.equal((await owner.get(path)).status, 404)
  assert.equal((await owner.get('/api/articles/' + pending.id)).status, 404)
  assert.deepEqual((await owner.library()).articles.map(a => a.id), [latest.id])
})

async function storedImages(app, count) {
  for (let i = 0; i < 80; i++) {
    const keys = await app.media()
    if (keys.length === count) return keys
    await delay(25)
  }
  assert.fail(`Expected ${count} stored images, got ${(await app.media()).length}`)
}

test('a confirmed deletion succeeds during an R2 outage and the next library sync cleans up', async t => {
  const app = await setup(t, publisher(illustration))
  const owner = await login(app)
  await owner.post('/api/articles', { url })
  const article = await prepared(owner, url)
  const { images: [path] } = await (await owner.get('/api/articles/' + article.id)).json()
  await app.advance(1000, { failMediaDeletes: true })
  const removed = await owner.post('/api/organize', {
    action: 'delete', id: article.id, confirmed: true, archived: false,
  })
  assert.equal(removed.status, 200)
  assert.equal((await owner.get(path)).status, 404)
  assert.deepEqual((await owner.library()).articles, [])
  assert.equal((await app.media()).length, 1)
  await app.advance(2000)
  await owner.library()
  await storedImages(app, 0)
})

test('retrying an interrupted download cleans only the old attempt when R2 recovers', async t => {
  const wait = Promise.withResolvers()
  t.after(() => wait.resolve())
  let paused = true
  const app = await setup(t, publisher(async destination => {
    if (paused && destination.pathname === '/missing.png') await wait.promise
    return illustration(destination)
  }))
  const owner = await login(app)
  await owner.post('/api/articles', { url })
  const [pending] = (await owner.library()).articles
  await storedImages(app, 1)
  await app.advance(31_000, { failMediaDeletes: true })
  paused = false
  wait.resolve()
  const retry = '/api/articles/' + pending.id + '/retry'
  assert.equal((await owner.post(retry)).status, 200)
  const article = await prepared(owner, url)
  const { images: [path] } = await (await owner.get('/api/articles/' + article.id)).json()
  assert.equal((await app.media()).length, 2)
  await app.advance(32_000)
  await owner.library()
  assert.deepEqual(await storedImages(app, 1), [path.slice('/api/media/'.length)])
  assert.equal((await owner.get(path)).status, 200)
})
