import assert from 'node:assert/strict'
import { browser, click, evaluate, save, see, signIn } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { assertLinksOnly, html, illustrated, illustration, prepared, publisher, waitForArticle } from './publisher.mjs'

const url = 'https://publisher.test/reading'
let edition = 'First edition'
const requests = []
const app = await serve(publisher(link => {
  requests.push(link.pathname)
  if (link.pathname === '/favicon.ico') return illustration({ pathname: '/valley.png' })
  if (link.pathname !== '/reading') return illustration(link)
  const extra = '<p>The autumn leaves have started to fall.</p>'.repeat(48)
  return edition ? html(illustrated.replaceAll('Seasons in the valley', edition).replace('</article>', extra + '</article>'))
    : new Response(null, { status: 410 })
}))

try {
  const owner = await login(app)
  await browser('--args', '--disable-dev-shm-usage,--host-resolver-rules=MAP publisher.test ~NOTFOUND', 'open', app.url)
  await signIn()
  await see('Your inbox is empty')
  await evaluate(`(() => {
    document.addEventListener('visibilitychange', event => event.stopImmediatePropagation(), true)
    window.addEventListener('storage', event => event.stopImmediatePropagation(), true)
    window.confirm = message => { window.prompted = message; return false }
  })()`)
  await browser('tab', 'new', app.url)
  await see('Your inbox is empty')
  await evaluate(`(() => {
    const send = window.fetch
    const blocked = new Promise(resolve => { window.release = resolve })
    window.fetch = async (...args) => {
      if (args[0] === '/api/sync') {
        await blocked
        if (JSON.parse(args[1].body).action === 'metadata') {
          await new Promise(resolve => { window.resumeMetadata = resolve })
        }
      }
      return send(...args)
    }
  })()`)
  await save(url + '?utm_source=phone')
  await see('Available offline')
  assert.deepEqual((await owner.library()).articles, [])
  const localId = await evaluate('document.querySelector("main li").dataset.id')
  edition = 'New edition'
  await owner.post('/api/articles', { url })
  const remote = await prepared(owner, url)
  assert.notEqual(remote.id, localId)
  assert.equal(remote.title, edition)
  await click('First edition')
  await browser('wait', '--fn', 'document.querySelector("article img")?.naturalWidth > 0')
  await evaluate('window.release()')
  await browser('wait', '--fn', '!!window.resumeMetadata')
  await click('Back')
  await browser('wait', '[data-id="' + localId + '"]')
  await click('First edition')
  await browser('wait', '--fn', 'document.querySelector("article img")?.naturalWidth > 0')
  await evaluate(`(() => {
    window.reader = document.querySelector('.prose')
    scrollBy(0, window.reader.querySelectorAll('p')[11].getBoundingClientRect().top - 70)
    window.resumeMetadata()
  })()`)
  await waitForArticle(owner, a => a.id === remote.id && a.progress.paragraph > 0)
  assert.ok(await evaluate(`document.querySelector('.prose') === window.reader && window.scrollY > 0`))
  await evaluate("document.querySelector('[aria-label=Back]').click()")
  await browser('wait', '[data-id="' + remote.id + '"]')
  await see('Available offline')
  assert.equal(await browser('get', 'count', 'main li'), '1')

  await browser('tab', 'close')
  await see('Your inbox is empty')
  await click('Sign out')
  await browser('wait', '--fn', 'window.prompted?.includes("remove downloads")')
  await browser('reload')
  await see('Available offline')

  const second = app.url.replace('127.0.0.1', 'localhost')
  await browser('open', second)
  await browser('wait', '[aria-label=Local]')
  await browser('click', 'input[type=checkbox]')
  const before = requests.length
  await signIn()
  await see('Reader unavailable')
  assert.equal(requests.length, before)
  assert.equal(await browser('get', 'count', 'a[href="' + url + '"]'), '1')
  await click('Settings')
  await browser('focus', 'dialog input[type=checkbox]')
  await browser('press', 'Space')
  assert.equal(await evaluate('document.querySelector("dialog input[type=checkbox]").checked'), true)
  await click('Close settings')
  await click('Retry')
  await see('Available offline')
  await browser('wait', '--fn', 'document.querySelector(".site-icon img")?.naturalWidth > 0')
  await click('New edition')
  await browser('wait', '--fn', 'document.querySelector("article img")?.naturalWidth > 0')
  await click('Back')
  edition = null
  const total = requests.length
  await browser('open', app.url)
  await see('Available offline')
  await click('First edition')
  await browser('wait', '--fn', 'document.querySelector("article img")?.naturalWidth > 0')
  assert.equal(requests.length, total)
  await click('Back')

  const during = url + '?edition=late'
  const id = crypto.randomUUID()
  const saved = await owner.post('/api/sync', {
    action: 'save', id, opId: crypto.randomUUID(), url: during, createdAt: Date.now(),
  })
  assert.equal(saved.status, 200)
  edition = 'Last available copy'
  await evaluate(`(() => {
    const send = window.fetch
    let received
    const response = new Promise(resolve => { received = resolve })
    window.fetch = async (...args) => {
      if (args[0] === '/api/sync') await response
      if (args[0] !== '/api/assist') return send(...args)
      const result = await send(...args)
      received()
      await new Promise(resolve => { window.complete = resolve })
      return result
    }
  })()`)
  await save(during + '&utm_source=phone')
  await browser('wait', '[data-id="' + id + '"]')
  edition = null
  await evaluate('window.complete()')
  await see('Last available copy')
  await click('Last available copy')
  await browser('wait', '--fn', 'document.querySelector("article img")?.naturalWidth > 0')
  await assertLinksOnly(app)
  console.log('Two devices keep independent web copies through a duplicate save, an opt-out and a vanished publisher.')
} finally {
  await browser('close')
  await app.close()
}
