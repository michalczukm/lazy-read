import assert from 'node:assert/strict'
import { browser, click, evaluate, signIn, save } from './browser-helpers.mjs'
import { serve } from './harness.mjs'
import { login } from './client.mjs'
import { html, illustration, publisher, technical } from './publisher.mjs'

const app = await serve(publisher(url => url.pathname === '/remove' ? html(technical) : illustration(url)))
const see = text => browser('wait', '--fn', `document.body.innerText.includes(${JSON.stringify(text)})`)

async function respondOnce(path, response) {
  await evaluate(`(() => {
    const request = window.fetch
    window.fetch = (...args) => {
      if (!args[0].startsWith('${path}')) return request(...args)
      window.fetch = request
      return Promise.resolve(${response})
    }
  })()`)
}

try {
  await browser('open', app.url)
  await signIn(app.password)
  await respondOnce('/api/shortcut/key', 'new Promise(resolve => { window.finishOldRequest = resolve })')
  await click('Settings')
  await see('Checking key')
  await click('Close settings')
  await click('Sign out')
  await signIn(app.password)
  await evaluate("window.finishOldRequest(Response.json({ error: 'Expired' }, { status: 401 }))")
  assert.match(await browser('get', 'text', 'main'), /Inbox/)

  await respondOnce('/api/media/', "new Response('truncated', { headers: { 'Content-Type': 'image/png' } })")
  await save('https://publisher.test/reading')
  await browser('wait', '--fn', '/Text only|Available offline/.test(document.body.innerText)')
  assert.match(await browser('get', 'text', 'main'), /Text only/)
  await click('Refresh')
  await see('Available offline')

  await respondOnce('/api/library', "Response.json({ error: 'Unavailable' }, { status: 503 })")
  await evaluate("window.dispatchEvent(new Event('online'))")
  await see('Refresh')
  assert.match(await browser('get', 'text', 'main'), /Seasons in the valley/)
  assert.doesNotMatch(await browser('get', 'text', 'main'), /Offline ·/)
  await click('Refresh')
  await see('Available offline')
  assert.equal(await evaluate('document.querySelector("[role=alert]")'), null)

  const owner = await login(app)
  await respondOnce('/api/sync', 'new Promise(() => {})')
  await click('Actions for Seasons in the valley')
  await click('Add to Up next')
  await browser('wait', '#up-next')
  await click('Sign out')
  await see('unsynced changes')
  assert.equal((await owner.library()).articles[0].upNext, null)
  await browser('reload')
  await browser('wait', '#up-next')

  await save('https://publisher.test/remove')
  await see('A guide to article parsing')
  assert.equal((await owner.library()).articles.find(article => article.title === 'Seasons in the valley').upNext, 0)
  await browser('wait', '--fn', '(document.body.innerText.match(/Available offline/g) ?? []).length === 2')
  await evaluate("Object.defineProperty(navigator, 'serviceWorker', { value: undefined }); true")
  await click('Actions for A guide to article parsing')
  await click('Delete')
  await click('Delete permanently')
  await see('finish downloading the app')

  await browser('set', 'offline', 'on')
  await app.close()
  await evaluate(`(async () => {
    for (const key of await caches.keys()) await (await caches.open(key)).delete('/icon-512.png')
  })()`)
  await browser('reload')
  await see('finish downloading the app')
  assert.match(await browser('get', 'text', 'main'), /Available offline/)
  assert.doesNotMatch(await browser('get', 'text', 'main'), /A guide to article parsing/)
  await click('Seasons in the valley')
  await see('Early summer')
  console.log('Library recovery passed.')
} finally {
  await browser('close')
  await app.close()
}
