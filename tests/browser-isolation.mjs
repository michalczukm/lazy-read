import assert from 'node:assert/strict'
import { browser, click, evaluate } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'

const app = await serve()
const privateRequests = () => evaluate(`performance.getEntriesByType('resource')
  .map(entry => new URL(entry.name).pathname).filter(path => path.startsWith('/api/'))`)

try {
  const owner = await login(app)
  await browser('open', app.url)
  await browser('wait', '[aria-label=Cloud]')
  await click('Cloud')
  await evaluate(`(() => {
    const json = Response.prototype.json
    Response.prototype.json = async function () {
      if (this.url.endsWith('/api/login')) await new Promise(resolve => { window.finishLogin = resolve })
      return json.call(this)
    }
  })()`)
  await browser('find', 'label', 'Password', 'fill', app.password)
  await browser('press', 'Enter')
  await browser('wait', '--fn', '!!window.finishLogin')

  await browser('tab', 'new', '--label', 'stale', app.url)
  await browser('wait', '[aria-label=Cloud]')
  await click('Cloud')
  await browser('find', 'label', 'Password', 'fill', app.password)
  await evaluate(`window.addEventListener('storage', () => {
    document.querySelector('form').requestSubmit()
    window.submitted = true
  }, { once: true })`)

  await browser('tab', 'new', app.url)
  await browser('wait', '[aria-label=Local]')
  await click('Local')
  await browser('wait', 'input[type=url]')
  await click('Plain text')
  await browser('find', 'label', 'Article text', 'fill', 'Device notes')
  await click('Save')
  await browser('wait', '[aria-label="Device notes"]')
  assert.deepEqual(await privateRequests(), [])
  await browser('tab', 'close')

  await browser('tab', 'stale')
  assert.equal(await evaluate('window.submitted'), true)
  await browser('wait', 'input[type=url]')
  assert.deepEqual(await privateRequests(), [])
  await browser('tab', 'close')

  await browser('wait', '[aria-label="Device notes"]')
  await evaluate('window.finishLogin()')
  await click('Settings')
  assert.match(await browser('get', 'text', 'dialog'), /Local library/)
  assert.deepEqual(await privateRequests(), ['/api/login'])
  await browser('reload')
  await browser('wait', '[aria-label="Device notes"]')
  assert.deepEqual(await privateRequests(), [])
  assert.deepEqual((await owner.library()).articles, [])
  console.log('A late Cloud sign-in leaves Local changes on the device.')
} finally {
  await browser('close')
  await app.close()
}
