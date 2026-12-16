import assert from 'node:assert/strict'
import { browser, click, evaluate } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { approve, exchange, withChatGPT } from './oauth.mjs'
import { html, page, prepared, publisher } from './publisher.mjs'

const title = 'A winter walk'
const url = 'https://publisher.test/walk'
const articles = publisher(url => url.pathname === '/missing'
  ? new Response(null, { status: 404 })
  : html(page(title, '<p>Snow fell as we crossed the fields.</p>')))
const app = await serve(withChatGPT(articles))
const inSettings = text => browser('wait', '--fn', `document.querySelector("dialog")?.innerText.includes(${JSON.stringify(text)})`)
try {
  const owner = await login(app)
  await owner.post('/api/articles', { url })
  const article = await prepared(owner, url)
  const missing = 'https://publisher.test/missing'
  await owner.post('/api/articles', { url: missing })
  const failed = await prepared(owner, missing)
  const link = app.url + '/#article=' + article.id

  await browser('open', link)
  await browser('wait', 'input[type=password]')
  assert.doesNotMatch(await evaluate('document.body.innerText'), /winter walk|publisher\.test/)
  await browser('find', 'label', 'Password', 'fill', app.password)
  await browser('press', 'Enter')
  await browser('wait', 'article h1, input[type=url]')
  assert.equal(await evaluate('document.querySelector("h1").innerText'), title)
  assert.equal(await browser('get', 'count', 'iframe'), '0')
  assert.ok(await evaluate('performance.getEntriesByType("resource").every(r => r.name.startsWith(location.origin))'))
  await click('Back')
  await browser('wait', 'input[type=url]')
  assert.equal(await evaluate('location.hash'), '')
  await browser('reload')
  await browser('wait', 'input[type=url]')
  await browser('open', app.url + '/#article=' + failed.id)
  await browser('reload')
  await browser('wait', 'input[type=url], nav[aria-label=Reader]')
  assert.match(await evaluate('document.body.innerText'), /This article is unavailable/)
  assert.equal(await browser('get', 'count', 'iframe'), '0')
  assert.ok(await evaluate('performance.getEntriesByType("resource").every(r => r.name.startsWith(location.origin))'))
  await click('Dismiss')
  assert.equal(await evaluate('location.hash'), '')
  await browser('open', link)
  await browser('wait', 'article h1')
  assert.equal(await browser('get', 'text', 'article h1'), title)
  await browser('back')
  await browser('wait', 'input[type=url]')

  await browser('set', 'viewport', '320', '568')
  await click('Settings')
  await inSettings('Not connected')
  await browser('find', 'text', 'ChatGPT', 'click')
  const setup = await evaluate('document.querySelector("dialog").innerText')
  assert.ok(setup.includes(app.url + '/mcp'))
  assert.match(setup, /OAuth/)
  assert.ok(await evaluate('document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth'))
  await click('Copy MCP URL')
  await inSettings('Copied')
  const copied = await evaluate(`[...document.querySelectorAll('dialog button')].some(button =>
    button.innerText === 'Copied' && button.getBoundingClientRect().bottom <= innerHeight)`)
  assert.ok(copied, 'Copy confirmation should stay in view')

  await owner.post('/api/shortcut/key')
  const code = await approve(app)
  await evaluate("window.dispatchEvent(new Event('focus'))")
  await inSettings('Pending')
  await inSettings('Revoke ChatGPT access')
  assert.equal((await exchange(app, code)).status, 200)
  await evaluate("document.dispatchEvent(new Event('visibilitychange'))")
  await inSettings('Connected')
  await click('Revoke ChatGPT access')
  await inSettings('Not connected')
  await click('Close settings')
  await click('Settings')
  await inSettings('Not connected')
  await inSettings('Revoke key')
  console.log('ChatGPT setup, revocation and private reader links passed.')
} finally {
  await browser('close')
  await app.close()
}
