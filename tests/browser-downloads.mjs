import assert from 'node:assert/strict'
import { browser, click, evaluate, signIn } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { html, page, prepared, publisher } from './publisher.mjs'

const app = await serve(publisher(url => html(page(url.pathname.slice(1), '<p>The first edition.</p>'))))
const see = text => browser('wait', '--fn', `document.body.innerText.includes(${JSON.stringify(text)})`)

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
  const slow = await add('Slow')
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

  const { progress, ...reading } = await (await owner.get('/api/articles/' + slow.id)).json()
  const changed = await owner.post('/api/import', {
    opId: crypto.randomUUID(), replace: slow, article: { ...slow, title: 'Revised' },
    reading: { ...reading, html: '<p>The second edition.</p>' }, images: {},
  })
  assert.equal(changed.status, 200)
  await browser('tab', 'new', app.url)
  await browser('wait', '--fn', 'document.querySelector("[aria-label=Revised]")?.innerText.includes("Available offline")')
  await evaluate("localStorage.setItem('release', 'yes')")
  await browser('wait', '--fn', "localStorage.getItem('released') === 'yes'")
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
