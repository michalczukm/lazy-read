import assert from 'node:assert/strict'
import test from 'node:test'
import { setup } from './harness.mjs'
import { beforeRateLimitBurst, jsonPost, login } from './client.mjs'
import { diagram, html, illustration, page, publisher } from './publisher.mjs'

const url = 'https://publisher.test/reading'

test('icon assistance only requests the site favicon and rejects invalid or oversized images', async t => {
  const requests = []
  const limit = 128 * 1024
  const padded = size => Buffer.concat([diagram.subarray(0, -12), Buffer.alloc(size - diagram.length), diagram.subarray(-12)])
  const icons = [diagram, Buffer.from('<svg></svg>'), padded(limit), padded(limit + 1)]
  const app = await setup(t, publisher(destination => {
    requests.push(destination.href)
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
  assert.deepEqual(requests, Array(4).fill('https://publisher.test/favicon.ico'))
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

test('inline diagrams keep only bounded static geometry and escaped text', async t => {
  const calls = []
  const app = await setup(t, publisher(u => {
    calls.push(u.href)
    return html(page('Results', `<p>Changes by year.</p>
      <figure><div role="img" aria-label="Sales rose">
        <svg width="350" viewBox="0 0 350 150" onload="run()">
          <style>text { fill: url(https://other.test/style) }</style>
          <script>run()</script>
          <image href="https://other.test/image"/>
          <foreignObject><p>Hidden content</p></foreignObject>
          <rect x="1" y="1" width="50" height="90" fill="url(https://other.test/paint)" onclick="run()"/>
          <text x="12" y="95">Sales &amp; prices</text>
        </svg>
      </div><figcaption>Annual totals.</figcaption></figure>
      <figure><svg role="img" aria-label="Too large" viewBox="0 0 5000 400"><rect width="100"/></svg></figure>
      <p>More details below.</p>`))
  }))
  const response = await app.request('/api/assist', jsonPost({ url }))
  assert.equal(response.status, 200)
  const data = await response.formData()
  const charts = JSON.parse(data.get('charts'))
  assert.equal(charts.length, 1)
  assert.match(charts[0].svg, /<rect .*Sales &amp; prices/s)
  assert.doesNotMatch(charts[0].svg, /run\(|other\.test|href|<style|<image|<script|foreignObject|Hidden content/)
  assert.doesNotMatch(JSON.parse(data.get('article')).reading.html, /<svg|data-diagram/)
  assert.deepEqual(calls, [url])
  assert.deepEqual(await app.media(), [])
})
