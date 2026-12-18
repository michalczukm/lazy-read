import assert from 'node:assert/strict'
import { browser, click, evaluate, signIn } from './browser-helpers.mjs'
import { serve } from './harness.mjs'

const app = await serve()
try {
  await browser('open', app.url)
  await signIn(app.password)
  await browser('set', 'offline', 'on')
  await click('Sign out')
  await browser('wait', 'input[type=password]')
  await click('Back')
  await click('Local')
  await browser('wait', 'input[type=url]')
  await browser('set', 'offline', 'off')
  await browser('wait', '--fn', `performance.getEntriesByType('resource').some(r => r.name.endsWith('/api/logout'))`)
  assert.equal(await evaluate('fetch("/api/library").then(r => r.status)'), 401)
  assert.doesNotMatch(await browser('get', 'text', 'body'), /Sign out/)
  console.log('Offline sign-out still revokes the Cloud session after switching to Local.')
} finally {
  await browser('close')
  await app.close()
}
