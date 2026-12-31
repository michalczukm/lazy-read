import assert from 'node:assert/strict'
import { browser, click, evaluate, save } from './browser-helpers.mjs'
import { serve } from './harness.mjs'

const app = await serve()
try {
  const { headers } = await fetch(app.url)
  const policy = headers.get('Content-Security-Policy') ?? ''
  assert.match(policy, /frame-ancestors 'none'/)
  assert.match(policy, /script-src 'self';/)
  assert.equal(headers.get('X-Content-Type-Options'), 'nosniff')
  await browser('open', app.url)
  await browser('wait', '[aria-label=Local]')
  await browser('wait', '--fn', '!!navigator.serviceWorker.controller')
  await evaluate('caches.keys().then(names => Promise.all(names.map(name => caches.delete(name))))')
  await browser('reload')
  await browser('wait', '[aria-label=Local]')
  await click('Dark mode')
  await browser('set', 'offline', 'on')
  await browser('reload')
  await browser('wait', '[aria-label=Local]')
  assert.equal(await evaluate('getComputedStyle(document.documentElement).colorScheme'), 'dark')
  for (const weight of [400, 600, 700]) {
    assert.equal(
      await evaluate(`document.fonts.load('${weight} 16px "Atkinson Hyperlegible Next"').then(faces => faces.length)`),
      1,
    )
  }
  assert.ok(await evaluate("fetch('/api/library').then(() => false, () => true)"))
  await click('Local')
  await browser('wait', 'input[type=url]:enabled')
  await browser('reload')
  await browser('wait', 'input[type=url]:enabled')
  // Chromium can reset navigator.onLine on reload despite network emulation.
  await browser('set', 'offline', 'on')
  await browser('wait', '--fn', '!navigator.onLine')
  assert.doesNotMatch(await browser('get', 'text', 'body'), /Sign out|Password/)
  await evaluate(`(() => {
    const send = window.fetch
    window.calls = []
    window.fetch = (...args) => {
      if (String(args[0]).startsWith('/api/')) window.calls.push(args[0])
      return send(...args)
    }
  })()`)
  await click('Settings')
  await browser('wait', 'dialog[open]')
  assert.doesNotMatch(await browser('get', 'text', 'dialog'), /MCP|Shortcut|Password/)
  await click('Close settings')
  await save('https://publisher.test/walk')
  await browser('wait', 'input[type=url]:enabled')
  assert.deepEqual(await evaluate('window.calls'), [], 'Local saves never contact the account')
  await browser('reload')
  await browser('wait', '--fn', 'document.body.innerText.includes("publisher.test/walk")')
  console.log('Offline setup, app shell and fonts passed.')
} finally {
  await browser('close')
  await app.close()
}
