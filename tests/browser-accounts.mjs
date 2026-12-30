import assert from 'node:assert/strict'
import { browser, click, evaluate, seedLegacyNote, see, signIn } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'

const app = await serve()
try {
  const alice = await login(app)
  await browser('open', app.url)
  await signIn()
  await browser('cookies', 'clear')
  await browser('reload')
  await see('Sync paused')
  await seedLegacyNote('Alice’s offline journal')
  await click('Settings')
  await click('Nord')
  await click('Close settings')
  app.auth.user = 'bob'
  await click('Sign in again')
  await see('alice@example.com')
  await click('Sign in')
  await see('belongs to another account')
  await see('Alice’s offline journal')
  assert.equal(await app.db.prepare('SELECT count(*) FROM readers').first('count(*)'), 1)
  app.auth.user = 'alice'
  await click('Sign in again')
  await signIn()
  await browser('wait', '--fn', `performance.getEntriesByType('resource').some(r => r.name.endsWith('/api/import'))`)
  assert.equal((await alice.library()).articles[0].title, 'Alice’s offline journal')
  assert.equal((await alice.theme()).active, 'nord')
  await click('Sign out')
  await browser('wait', '.sign-in form')
  app.auth.user = 'bob'
  await signIn()
  await click('Settings')
  await see('bob@example.com')
  assert.doesNotMatch(await browser('get', 'text', 'body'), /Alice’s offline journal|alice@example.com/)
  await click('Close settings')
  await see('Your inbox is empty')
  const theme = await app.db.prepare("SELECT version FROM readingTheme JOIN readers USING (readerId) WHERE workosId = 'user_bob'").first()
  assert.equal(theme.version, 0)
  console.log('Only Alice can resume her pending edits. Bob gets an empty library.')
} finally {
  await browser('close')
  await app.close()
}

const legacy = await serve()
try {
  await browser('open', legacy.url)
  await click('Local')
  await browser('wait', 'input[type=url]')
  await seedLegacyNote('Before accounts')
  await evaluate("localStorage.setItem('session', crypto.randomUUID())")
  await browser('reload')
  await see('Cloud now uses individual accounts')
  await see('Before accounts')
  assert.ok(await evaluate(`performance.getEntriesByType('resource').every(r => !r.name.includes('/api/'))`))
  await click('Keep local copy')
  await browser('wait', '--fn', 'localStorage.session === "local"')
  await click('Settings')
  await see('Export backup')
  await see('Enable cloud sync')
  console.log('The previous Cloud copy stays on this device for backup.')
} finally {
  await browser('close')
  await legacy.close()
}
