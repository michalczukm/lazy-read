import assert from 'node:assert/strict'
import { browser, click, evaluate, signIn, save } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { html, page, publisher } from './publisher.mjs'

const app = await serve(publisher(() => html(page('Seasons in the valley',
  Array.from({ length: 60 }, (_, i) =>
    `<p>Day ${i + 1}. Early summer brought the first warm days to the valley.</p>`).join('')))))
async function goOffline() {
  // Chrome can reset network emulation on reload, allowing progress to sync before sign-out.
  await browser('network', 'route', '**/api/**', '--abort')
  await browser('set', 'offline', 'on')
}

async function reconnect() {
  await browser('network', 'unroute')
  await browser('set', 'offline', 'off')
}

const downloaded = () => browser('wait', '--fn', 'document.body.innerText.includes("Available offline")')
async function locked() {
  await browser('wait', 'input[type=password]')
  assert.doesNotMatch(await browser('get', 'text', 'body'), /publisher.test|Seasons|Early summer/)
}

async function readOffline(day) {
  await goOffline()
  await browser('reload')
  await downloaded()
  await browser('set', 'offline', 'on')
  await click('Seasons in the valley')
  await browser('wait', 'article p')
  await evaluate('document.fonts.ready.then(() => true)')
  await evaluate(`scrollBy(0, Array.from(document.querySelectorAll('article p'))
    .find(p => p.innerText.startsWith('Day ${day}.')).getBoundingClientRect().top - 70)`)
  await browser('wait', '--fn', 'window.scrollY > 0')
  await browser('wait', '550')
  await browser('reload')
  await downloaded()
  await browser('wait', 'input[type=url]:disabled')
}

try {
  const owner = await login(app)
  const position = async () => (await owner.library()).articles[0].progress.paragraph
  await browser('open', app.url)
  await browser('set', 'viewport', '375', '650')
  await signIn(app.password)
  await save('https://publisher.test/reading')
  await downloaded()
  await readOffline(12)
  assert.equal(await position(), 0, 'Progress is still pending before sign-out')
  await click('Sign out')
  await locked()
  await browser('reload')
  await locked()
  await reconnect()
  await browser('reload')
  await locked()
  await signIn(app.password)
  await downloaded()
  assert.equal(await position(), 0, 'Sign out discards pending progress')

  await readOffline(20)
  assert.equal(await position(), 0, 'Progress is still pending before the 401')
  await browser('cookies', 'clear')
  await reconnect()
  await browser('reload')
  await locked()
  await goOffline()
  await browser('reload')
  await locked()
  await reconnect()
  await signIn(app.password)
  await downloaded()
  assert.equal(await position(), 20, 'Sync after the owner signs in again following a 401')

  await readOffline(30)
  assert.equal(await position(), 20, 'Progress is still pending before local expiry')
  await evaluate(`(() => {
    const now = Date.now()
    Date.now = () => now + 31 * 86400000
    document.dispatchEvent(new Event('visibilitychange'))
  })()`)
  await locked()
  await browser('reload')
  await locked()
  await reconnect()
  await signIn(app.password)
  await downloaded()
  assert.equal(await position(), 30, 'Sync after the owner signs in again following local expiry')
  console.log('Offline sign-out and expiry passed.')
} finally {
  await browser('close')
  await app.close()
}
