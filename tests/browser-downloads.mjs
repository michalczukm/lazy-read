import assert from 'node:assert/strict'
import { browser, click, evaluate, signIn, see } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { html, page, prepared, publisher } from './publisher.mjs'

let available = true
const app = await serve(publisher(url => available
  ? html(page(url.pathname.slice(1), '<p>The first edition.</p>'))
  : new Response(null, { status: 410 })))

try {
  const owner = await login(app)
  async function add(name) {
    const url = 'https://publisher.test/' + name
    await owner.post('/api/articles', { url })
    return prepared(owner, url)
  }
  await add('Cached')
  await browser('open', app.url)
  await signIn(app.password)
  await see('Available offline')
  const slow = await app.seedLegacy('https://publisher.test/Slow', 'Slow')
  await add('Quick')
  await evaluate(`(() => {
    const fetch = window.fetch
    window.fetch = async (...args) => {
      const response = await fetch(...args)
      if (args[0] === '/api/articles/${slow.id}') {
        window.fetch = fetch
        await new Promise(resolve => {
          window.addEventListener('storage', event => { if (event.key === 'release') resolve() })
          window.waiting = true
        })
        localStorage.setItem('released', 'yes')
      }
      return response
    }
    window.dispatchEvent(new Event('online'))
  })()`)
  await browser('wait', '--fn', 'window.waiting && document.querySelector("[aria-label=Quick]").innerText.includes("Available offline")')
  assert.match(await browser('get', 'text', 'main'), /Cached.*Available offline/s)

  assert.equal((await owner.post('/api/organize', {
    id: slow.id, action: 'delete', confirmed: true, archived: false,
  })).status, 200)
  const revised = await app.seedLegacy('https://publisher.test/Slow', 'Revised', '<p>The second edition.</p>')
  available = false
  await browser('tab', 'new', app.url)
  await browser('wait', '--fn', 'document.querySelector("[aria-label=Revised]")?.innerText.includes("Available offline")')
  await evaluate("localStorage.setItem('release', 'yes')")
  await browser('wait', '--fn', "localStorage.getItem('released') === 'yes'")
  assert.notEqual(slow.id, revised.id)
  assert.equal(await browser('get', 'count', 'main li'), '3')
  await browser('set', 'offline', 'on')
  await browser('reload')
  await see('Available offline')
  await click('Cached')
  await see('The first edition.')
  await click('Back')
  await browser('set', 'offline', 'off')
  await click('Settings')
  await click('Stop syncing on this device')
  await click('Keep local copy')
  await see('Local library')
  await browser('reload')
  await see('Revised')
  await click('Revised')
  await browser('wait', 'article .prose p')
  assert.match(await browser('get', 'text', 'article'), /The second edition/)
  console.log('Downloads preserve cached availability and a late response cannot replace newer text.')
} finally {
  await browser('close')
  await app.close()
}
