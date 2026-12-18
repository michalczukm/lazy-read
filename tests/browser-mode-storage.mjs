import assert from 'node:assert/strict'
import { browser, click, evaluate } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { html, page, prepared, publisher } from './publisher.mjs'

const app = await serve(publisher(() => html(page('Cloud only', '<p>A misty morning in the valley.</p>'))))
const see = text => browser('wait', '--fn', `document.body.innerText.includes(${JSON.stringify(text)})`)

async function failWrite(key) {
  await evaluate(`(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (name, value) {
      if (name !== '${key}') return set.call(this, name, value)
      Storage.prototype.setItem = set
      throw new DOMException('Device full', 'QuotaExceededError')
    }
  })()`)
}

async function preview() {
  await click('Settings')
  await click('Enable cloud sync')
  await browser('find', 'label', 'Password', 'fill', app.password)
  await click('Preview transfer')
  await see('Transfer and sync')
}

try {
  const owner = await login(app)
  const url = 'https://publisher.test/reading'
  await owner.post('/api/articles', { url })
  await prepared(owner, url)
  await browser('open', app.url)
  await browser('wait', '[aria-label=Local]')
  await click('Local')
  await browser('wait', 'input[type=url]')
  await click('Plain text')
  await browser('find', 'label', 'Article text', 'fill', 'Device notes')
  await click('Save')
  await see('Device notes')
  for (const key of ['cloudUntil', 'session']) {
    await preview()
    await failWrite(key)
    await click('Transfer and sync')
    await browser('wait', 'dialog [role=alert]')
    await browser('reload')
    await see('Device notes')
    assert.doesNotMatch(await browser('get', 'text', 'body'), /Cloud only|Sign out/)
  }
  await preview()
  await click('Transfer and sync')
  await see('Cloud library')
  await click('Stop syncing on this device')
  await failWrite('session')
  await click('Keep local copy')
  await browser('wait', 'dialog [role=alert]')
  await browser('reload')
  await see('Cloud only')
  await click('Settings')
  await see('Cloud library')
  console.log('A failed mode write preserves the previous library in both directions.')
} finally {
  await browser('close')
  await app.close()
}
