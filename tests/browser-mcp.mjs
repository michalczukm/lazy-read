import assert from 'node:assert/strict'
import { browser, click, evaluate } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { approve, consent, exchange, register, withChatGPT } from './oauth.mjs'
import { html, page, prepared, publisher } from './publisher.mjs'

const title = 'A winter walk'
const url = 'https://publisher.test/walk'
const articles = publisher(url => url.pathname === '/missing'
  ? new Response(null, { status: 404 })
  : html(page(title, '<p>Snow fell as we crossed the fields.</p>')))
const app = await serve(withChatGPT(articles))
const inSettings = text => browser('wait', '--fn', `document.querySelector("dialog")?.innerText.includes(${JSON.stringify(text)})`)
const connection = name => `[...document.querySelectorAll("dialog li")].find(li =>
  li.innerText.includes(${JSON.stringify(name)}))`
const waitForStatus = (name, status) => browser('wait', '--fn',
  `${connection(name)}?.querySelector('[role=status]')?.innerText === ${JSON.stringify(status)}`)
const reference = /Client reference ([a-f0-9]{10})\b/

try {
  const owner = await login(app)
  await owner.post('/api/articles', { url })
  const article = await prepared(owner, url)
  const missing = 'https://publisher.test/missing'
  await owner.post('/api/articles', { url: missing })
  const failed = await prepared(owner, missing)
  const link = app.url + '/#article=' + article.id

  await browser('open', link)
  await browser('wait', '[aria-label=Cloud]')
  await click('Cloud')
  await browser('wait', 'input[type=password]')
  assert.doesNotMatch(await evaluate('document.body.innerText'), /winter walk|publisher\.test/)
  await browser('find', 'label', 'Password', 'fill', app.password)
  await browser('press', 'Enter')
  await browser('wait', 'article h1')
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
  await browser('network', 'route', '**/api/mcp/connections', '--abort')
  await click('Settings')
  await inSettings('Create key')
  const targetHeight = await evaluate(`[...document.querySelectorAll('dialog summary')]
    .find(summary => summary.innerText.includes('MCP clients')).getBoundingClientRect().height`)
  assert.ok(targetHeight >= 48, `MCP clients tap target is only ${targetHeight}px tall`)
  await browser('find', 'text', 'MCP clients', 'click')
  await inSettings('Try again')
  await browser('network', 'unroute')
  await click('Try again')
  await inSettings('No connections')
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
  const chat = await approve(app)
  assert.equal((await exchange(app, chat)).status, 200)
  const desktop = await register(app)
  const code = await approve(app, desktop, { priorities: 'write' })
  await evaluate("window.dispatchEvent(new Event('focus'))")
  await waitForStatus('ChatGPT', 'Connected')
  await waitForStatus('Reader Desktop', 'Pending')
  const chatRow = await evaluate(`${connection('ChatGPT')}.innerText`)
  assert.match(chatRow, /chatgpt\.com/)
  assert.match(chatRow, reference)
  assert.doesNotMatch(chatRow, /Can edit Up next/)
  const local = await evaluate(`${connection('Reader Desktop')}.innerText`)
  assert.match(local, /Unverified name/)
  assert.match(local, /Can edit Up next/)
  assert.ok(local.includes('http://127.0.0.1:3456'))
  const desktopRef = local.match(reference)?.[1]
  assert.ok(desktopRef)
  for (const [width, height] of [['320', '568'], ['390', '844']]) {
    await browser('set', 'viewport', width, height)
    assert.ok(await evaluate('document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth'))
  }
  assert.equal((await exchange(app, code)).status, 200)
  await evaluate("document.dispatchEvent(new Event('visibilitychange'))")
  await waitForStatus('Reader Desktop', 'Connected')
  await click('Revoke ChatGPT access')
  await browser('wait', '--fn', `!${connection('ChatGPT')}`)
  await waitForStatus('Reader Desktop', 'Connected')
  await click('Close settings')
  await browser('wait', '--fn', '!document.querySelector("dialog")')
  await click('Settings')
  await inSettings('Revoke key')
  await browser('find', 'text', 'MCP clients', 'click')
  await waitForStatus('Reader Desktop', 'Connected')
  assert.ok(await evaluate(`!${connection('ChatGPT')}`))
  const { html: approval, decide } = await consent(app, await register(app))
  const duplicateRef = approval.match(reference)?.[1]
  assert.ok(duplicateRef && duplicateRef !== desktopRef)
  assert.equal((await decide({ decision: 'approve', password: app.password })).status, 302)
  await evaluate("window.dispatchEvent(new Event('focus'))")
  await waitForStatus(duplicateRef, 'Pending')
  for (const ref of [desktopRef, duplicateRef]) {
    const action = await evaluate(`${connection(ref)}.querySelector('button').ariaLabel`)
    assert.equal(action, `Revoke Reader Desktop #${ref} access`)
  }
  await click(`Revoke Reader Desktop #${duplicateRef} access`)
  await browser('wait', '--fn', 'document.querySelectorAll("dialog ul li").length === 1')
  await waitForStatus(desktopRef, 'Connected')

  await click('Revoke Reader Desktop access')
  await inSettings('No connections')
  await inSettings('Revoke key')
  console.log('MCP setup, independent revocation and private reader links passed.')
} finally {
  await browser('close')
  await app.close()
}
