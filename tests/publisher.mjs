import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { jsonPost } from './client.mjs'

export async function assist(app, url) {
  const response = await app.request('/api/assist', jsonPost({ url }))
  assert.equal(response.status, 200)
  const data = await response.formData()
  return { ...JSON.parse(data.get('article')), data }
}

export async function assertLinksOnly(app) {
  const copies = await app.db.prepare("SELECT count(*) FROM articles WHERE url != '' AND reader IS NOT NULL").first('count(*)')
  assert.equal(copies, 0)
  assert.deepEqual(await app.media(), [])
}

export function html(body, headers = {}) {
  return new Response(body, {
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
  })
}

export function page(title, content) {
  return `<!doctype html><html lang="en"><head><title>${title}</title>
    <meta name="author" content="Jo Smith"></head><body>
    <nav>Browse our products</nav>
    <article><h1>${title}</h1>${content}</article></body></html>`
}

export function publisher(serve, address = () => '93.184.216.34') {
  return request => {
    const url = new URL(request.url)
    if (url.hostname !== 'cloudflare-dns.com') return serve(url, request)
    const type = url.searchParams.get('type') === 'A' ? 1 : 28
    const data = address(url.searchParams.get('name'), type)
    const Answer = data && (data.includes(':') === (type === 28)) ? [{ type, data }] : []
    return Response.json({ Status: 0, Answer })
  }
}

export async function waitForArticle(owner, match) {
  for (let i = 0; i < 100; i++) {
    const { articles } = await owner.library()
    const article = articles.find(match)
    if (article) return article
    await delay(50)
  }
  throw new Error('Article did not reach the expected state')
}

export function prepared(owner, url) {
  return waitForArticle(owner, item => item.url === url && item.status !== 'preparing')
}

export const technical = page('A guide to article parsing', `
  <h2>Article parsing</h2>
  <p>Our first paragraph introduces <a href="/reference">a longer explanation</a> of this technique for readers.</p>
  <h2>Implementation</h2>
  <p>There are two important steps to follow. Use <code>parse()</code> with care.</p>
  <ol><li>Read the page</li><li>Keep the words</li></ol>
  <blockquote>A good example can save an hour of work.</blockquote>
  <pre><code>if (a &lt; b) {
  return a &amp; 1
}</code></pre>
  <figure><img src="/diagram.png" alt="The parsing stages" onerror="window.injected=true">
    <figcaption>Steps in order</figcaption></figure>
  <p style="background:url(https://tracking.test/track)" onclick="window.injected=true">
    <a href="javascript:window.injected=true">Danger</a>
    <a href="data:text/html,hi">Data</a>
    <a href="https://user:pass@publisher.test/">Credentials</a>
    <img src="https://tracking.test/pixel" width="1" height="1" />
    <svg onload="window.injected=true"></svg>
    <iframe src="https://tracking.test/frame"></iframe>
    <script>window.injected=true</script>
  </p>
  <p>Our closing paragraph completes the explanation with a final piece of advice.</p>
`)

export const diagram = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAyAAAAGQAQAAAAB+XjmZAAAAPklEQVR4nO3BMQEAAADCoPVPbQ0PoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD4NndAAAfVRSv0AAAAASUVORK5CYII=',
  'base64',
)

export const illustrated = page('Seasons in the valley', `
  <p>Early summer brought the first warm days to the valley.</p>
  <figure><img src="/valley.png" alt="The valley in June">
    <figcaption>The first day of summer</figcaption></figure>
  <figure><img src="/missing.png" alt="Snow returns">
    <figcaption>The last day of autumn</figcaption></figure>
  <p>By December the snow had returned to the slopes above the village.</p>
`)

export function illustration(url) {
  switch (url.pathname) {
    case '/reading': return html(illustrated)
    case '/valley.png': return new Response(diagram, { headers: { 'content-type': 'image/png' } })
    default: return new Response(null, { status: 404 })
  }
}
