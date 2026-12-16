import assert from 'node:assert/strict'
import { browser, evaluate } from './browser-helpers.mjs'
import { serve } from './harness.mjs'

const app = await serve()
try {
  await browser('open', app.url)
  await browser('wait', 'input[type=password]')
  await browser('wait', '--fn', '!!navigator.serviceWorker.controller')
  await evaluate('caches.keys().then(names => Promise.all(names.map(name => caches.delete(name))))')
  await browser('reload')
  await browser('wait', 'input[type=password]')
  await browser('find', 'role', 'button', 'click', '--name', 'Dark mode')
  await browser('set', 'offline', 'on')
  await browser('reload')
  await browser('wait', 'input[type=password]')
  assert.equal(await evaluate('getComputedStyle(document.documentElement).colorScheme'), 'dark')
  for (const weight of [400, 600, 700]) {
    assert.equal(
      await evaluate(`document.fonts.load('${weight} 16px "Atkinson Hyperlegible Next"').then(faces => faces.length)`),
      1,
    )
  }
  assert.ok(await evaluate("fetch('/api/library').then(() => false, () => true)"))
  console.log('Offline app shell and fonts passed.')
} finally {
  await browser('close')
  await app.close()
}
