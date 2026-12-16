import assert from 'node:assert/strict'
import { browser, evaluate, signIn, save } from './browser-helpers.mjs'

import { serve } from './harness.mjs'

const app = await serve()
try {
  await browser('open', app.url)
  await browser('set', 'viewport', '390', '844')
  assert.ok(
    await evaluate('!!document.querySelector("link[rel=manifest]")'),
    'Home Screen manifest missing',
  )
  const manifest = await (
    await fetch(new URL('/manifest.webmanifest', app.url))
  ).json()
  assert.equal(manifest.display, 'standalone')
  for (const icon of manifest.icons) {
    const response = await fetch(new URL(icon.src, app.url))
    assert.equal(response.headers.get('content-type'), 'image/png')
  }

  await browser('wait', 'input[type=password]')
  await browser('press', 'Tab')
  assert.ok(
    await evaluate(
      'parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 3',
    ),
  )
  await browser('find', 'role', 'button', 'click', '--name', 'Dark mode')
  await browser('find', 'label', 'Password', 'fill', 'incorrect')
  await browser('press', 'Enter')
  await browser('wait', '[role="alert"]')
  await signIn(app.password)
  assert.match(await browser('get', 'text', 'main'), /empty/i)
  await save('http://127.0.0.1/private')
  await browser('wait', '[role="alert"]')
  assert.doesNotMatch(await browser('get', 'text', 'main'), /saved/i)

  const first = 'https://example.com/reading?part=1'
  const second = 'https://example.com/reading?part=2'
  await save(first)
  await browser('wait', 'a[href="' + first + '"]')
  await save(second)
  await browser('wait', 'a[href="' + second + '"]')
  await save(first + '&utm_source=retry')
  await browser(
    'wait',
    '--fn',
    "document.querySelector('input[type=url]').value === ''",
  )
  await browser('reload')
  await browser('wait', 'a[href="' + first + '"]')
  assert.equal(
    await evaluate('getComputedStyle(document.documentElement).colorScheme'),
    'dark',
  )
  assert.deepEqual(
    await evaluate(
      `Array.from(document.querySelectorAll('main a[href^="https:"]'), a => a.href)`,
    ),
    [second, first],
  )
  assert.ok(
    await evaluate('document.documentElement.scrollWidth <= innerWidth'),
  )

  await browser('find', 'role', 'button', 'click', '--name', 'Sign out')
  await browser('wait', 'input[type=password]')
  await browser('reload')
  await browser('wait', 'input[type=password]')
  assert.doesNotMatch(await browser('get', 'text', 'body'), /example\.com/)
  await signIn(app.password)
  await browser('wait', 'a[href="' + second + '"]')
  await app.failSaves()
  const failed = 'https://example.com/failed'
  await save(failed)
  await browser('wait', '[role="alert"]')
  assert.doesNotMatch(await browser('get', 'text', 'main'), /saved/i)
  assert.equal(await browser('get', 'value', 'input[type=url]'), failed)
  await browser('reload')
  await browser('wait', 'a[href="' + second + '"]')
  assert.equal(await browser('get', 'count', 'a[href="' + failed + '"]'), '0')

  await browser('cookies', 'clear')
  await save(failed)
  await browser('wait', 'input[type=password]')
  assert.doesNotMatch(await browser('get', 'text', 'body'), /example\.com/)
  console.log('Private queue browser journey passed.')
} finally {
  await browser('close')
  await app.close()
}
