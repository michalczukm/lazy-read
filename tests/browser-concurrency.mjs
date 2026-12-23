import assert from 'node:assert/strict'
import test from 'node:test'
import { browser, click, evaluate, save, signIn } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { connect } from './mcp.mjs'
import { register } from './oauth.mjs'
import { html, page, prepared, publisher, waitForArticle } from './publisher.mjs'

test('an offline move wins over an MCP reorder and both devices keep their saves', async t => {
  const app = await serve(publisher(url => html(page(url.pathname.slice(1), '<p>Cloud article text.</p>'))))
  t.after(app.close)
  t.after(() => browser('close'))
  const owner = await login(app)
  const client = await connect(t, app, await register(app), undefined, { priorities: 'write' })
  async function tool(name, args = {}) {
    const result = await client.callTool({ name, arguments: args })
    assert.ok(!result.isError)
    return result.structuredContent
  }
  async function add(title) {
    const url = 'https://publisher.test/' + title
    await tool('save_article', { url })
    return (await prepared(owner, url)).id
  }
  const first = await add('First')
  const second = await add('Second')
  const third = await add('Third')
  const { version } = await tool('get_up_next')
  await tool('set_up_next', { version, ids: [first, second, third] })

  await browser('open', app.url)
  await browser('wait', '[aria-label=Local]')
  await evaluate(`window.addEventListener('storage', () => {
    document.querySelector('[aria-label=Local]').click()
    window.clicked = true
  }, { once: true })`)
  await browser('tab', 'new', app.url)
  await signIn(app.password)
  await browser('tab', 'close')
  assert.equal(await evaluate('window.clicked'), true)
  await browser('wait', 'input[type=url]')
  await click('Settings')
  assert.match(await browser('get', 'text', 'dialog'), /Cloud library/)
  await click('Close settings')
  await browser('wait', '[aria-label="Third"]')
  await browser('set', 'offline', 'on')
  await click('Reorder')
  await click('Move up Second')
  await browser('wait', '--fn', 'document.querySelector("main li strong")?.innerText === "Second"')
  await click('Done')
  const titles = () => evaluate('Array.from(document.querySelectorAll("main li strong"), el => el.innerText)')
  assert.deepEqual(await titles(), ['Second', 'First', 'Third'])
  await save('https://publisher.test/Phone')
  await browser('wait', '[aria-label="Actions for publisher.test/Phone"]')
  await browser('network', 'route', '**/api/**', '--abort')
  await browser('tab', 'new', app.url)
  await browser('wait', 'input[type=url]')
  await click('Sign out')
  await browser('wait', '--fn', 'document.body.innerText.includes("unsynced changes")')
  await browser('tab', 'close')
  await browser('network', 'unroute')

  const current = await tool('get_up_next')
  assert.deepEqual(current.ids, [first, second, third])
  await tool('set_up_next', { version: current.version, ids: [first, third, second] })
  await add('Desktop')
  assert.deepEqual((await tool('get_up_next')).ids, [first, third, second])
  await browser('set', 'offline', 'off')
  await browser('wait', '[aria-label="Phone"]')
  await browser('wait', '[aria-label="Desktop"]')
  assert.deepEqual(await titles(), ['Second', 'First', 'Third', 'Desktop', 'Phone'])

  await waitForArticle(owner, a => a.title === 'Phone')
  const synced = await tool('get_up_next')
  assert.deepEqual(synced.ids, [second, first, third])
  const suggestion = await tool('list_queue', { maxMinutes: 15, limit: 1 })
  assert.deepEqual(suggestion.articles, [{
    title: 'Second', minutes: 1, source: 'publisher.test', readerUrl: 'https://reader.test/#article=' + second,
  }])
  assert.deepEqual(await tool('get_up_next'), synced)

  await click('Second')
  await browser('wait', 'article h1')
  await browser('tab', 'new', app.url)
  await browser('wait', 'input[type=url]')
  await evaluate(`(() => {
    window.confirm = () => true
    const send = window.fetch
    window.fetch = async (...args) => {
      const response = await send(...args)
      if (args[0] === '/api/library') await new Promise(resolve => { window.releaseSync = resolve })
      return response
    }
    const clear = caches.delete.bind(caches)
    caches.delete = async name => {
      await new Promise(resolve => { window.releaseCache = resolve })
      return clear(name)
    }
    window.dispatchEvent(new Event('online'))
  })()`)
  await browser('wait', '--fn', '!!window.releaseSync')
  await click('Sign out')
  await browser('wait', '--fn', '!!window.releaseCache')
  await evaluate('window.releaseSync()')
  await evaluate('navigator.locks.request("lazy-read-sync", () => true)')
  assert.ok(await evaluate('["logout", "locked"].includes(localStorage.getItem("session"))'))
  await evaluate('window.releaseCache()')
  await browser('wait', 'input[type=password]')
  await browser('tab', 'close')
  await browser('wait', 'input[type=password]')
  assert.doesNotMatch(await browser('get', 'text', 'body'), /Second|Phone|Cloud article text/)
  assert.deepEqual(await tool('get_up_next'), synced)
})
