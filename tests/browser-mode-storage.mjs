import assert from 'node:assert/strict'
import { browser, click, evaluate, seedLegacyNote, see } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { html, page, prepared, publisher } from './publisher.mjs'

const app = await serve(publisher(() => html(page('Cloud only', '<p>A misty morning in the valley.</p>'))))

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
  await click('Sign in to preview')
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
  await seedLegacyNote('Device notes')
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
  await click('Close settings')
  await browser('set', 'offline', 'on')
  await see('Changes will sync')
  await failWrite('pendingLogout')
  await evaluate('window.confirm = () => true')
  await click('Sign out')
  await see('Could not clear this device')
  assert.ok(await evaluate(`new Promise(resolve => {
    const open = indexedDB.open('lazy-read')
    open.onsuccess = () => {
      const library = open.result.transaction('library').objectStore('library').get('owner')
      library.onsuccess = () => resolve(library.result?.articles.length > 0)
    }
  })`), 'the library survived a failed sign-out')
  await browser('set', 'offline', 'off')
  await click('Settings')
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
