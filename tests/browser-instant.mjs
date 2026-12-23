import assert from 'node:assert/strict'
import { browser, click, evaluate, save, see, signIn } from './browser-helpers.mjs'
import { serve } from './harness.mjs'
import { login } from './client.mjs'
import { html, page, publisher } from './publisher.mjs'

for (const mode of ['Local', 'Cloud']) {
  const app = await serve(publisher(url => html(page(url.pathname.slice(1), '<p>Downloaded after reopening.</p>'))))
  try {
    await browser('--args', '--host-resolver-rules=MAP publisher.test ~NOTFOUND', 'open', 'about:blank')
    await browser('tab', 'new', app.url)
    await browser('wait', '[aria-label=Local]')
    await browser('wait', '--fn', '!!navigator.serviceWorker.controller')
    if (mode === 'Local') await click('Local')
    else await signIn(app.password)
    await see('Your inbox is empty')

    const suspendRequests = () => evaluate(`(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { readText: () => 'https://publisher.test/Pasted' } })
      const send = window.fetch
      window.fetch = (...args) => {
        if (['/api/sync', '/api/assist'].includes(args[0])) {
          window[args[0]] = true
          return new Promise(() => {})
        }
        return send(...args)
      }
    })()`)
    async function reopenOffline() {
      await browser('wait', '--fn', 'document.querySelector(".composer [role=status]").textContent === "Saved"')
      await browser('tab', 'close')
      await browser('tab', 'new', 'about:blank')
      await browser('set', 'offline', 'on')
      await browser('open', app.url)
      await see('publisher.test/Typed')
    }
    await suspendRequests()
    await save('https://publisher.test/Typed')
    await reopenOffline()
    assert.equal(await browser('get', 'count', 'main li'), '1')
    await suspendRequests()
    await browser('set', 'offline', 'off')
    await evaluate('window.dispatchEvent(new Event("online"))')
    await browser('wait', '--fn', mode === 'Local' ? 'window["/api/assist"]' : 'window["/api/sync"]')
    await click('Paste & Save')
    await reopenOffline()
    await see('publisher.test/Pasted')
    await see('publisher.test/Typed')
    assert.equal(await browser('get', 'count', 'main li'), '2')
    const owner = await login(app)
    assert.deepEqual((await owner.library()).articles, [])

    await browser('set', 'offline', 'off')
    await evaluate('window.dispatchEvent(new Event("online"))')
    await browser('wait', '--fn', '(document.body.innerText.match(/Available offline/g) ?? []).length === 2')
    assert.equal(await browser('get', 'count', 'main li'), '2')
    await click('Typed')
    await see('Downloaded after reopening.')
    await click('Back')

    await evaluate(`(() => {
      const put = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'library' && args[0].articles.some(a => a.url.endsWith('/Full'))) {
          throw new DOMException('Device full', 'QuotaExceededError')
        }
        return put.apply(this, args)
      }
    })()`)
    await save('https://publisher.test/Full')
    await browser('wait', '.composer [role=alert]')
    assert.equal(await evaluate('document.querySelector(".composer [role=status]").textContent'), '')
    assert.equal(await browser('get', 'value', 'input[type=url]'), 'https://publisher.test/Full')
    assert.equal(await browser('get', 'count', 'main li'), '2')
    console.log(mode, 'acknowledges durable saves while requests are pending and resumes both links.')
  } finally {
    await browser('close')
    await app.close()
  }
}
