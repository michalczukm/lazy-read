import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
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
  await browser('wait', 'input[type=url]:enabled')
}

async function paused() {
  await downloaded()
  await browser('wait', '--fn', 'document.body.innerText.includes("Sync paused")')
  assert.ok(await evaluate('!!document.querySelector("input[type=url]:enabled")'))
}

async function resume() {
  await click('Sign in again')
  await signIn(app.password)
  await browser('wait', '--fn', '!document.body.innerText.includes("Sync paused")')
  await downloaded()
}

try {
  const owner = await login(app)
  const position = async () => (await owner.library()).articles[0].progress.paragraph
  async function synced(day) {
    for (let attempt = 0; attempt < 60; attempt++) {
      if (await position() === day) return
      await delay(50)
    }
    assert.fail('Expected synced paragraph ' + day)
  }
  await browser('open', app.url)
  await browser('set', 'viewport', '375', '650')
  await signIn(app.password)
  await save('https://publisher.test/reading')
  await downloaded()
  await readOffline(12)
  assert.equal(await position(), 0, 'Progress is still pending before sign-out')
  await click('Sign out')
  await browser('wait', '--fn', 'document.body.innerText.includes("unsynced changes")')
  await downloaded()
  await reconnect()
  await browser('reload')
  await downloaded()
  await synced(12)
  await evaluate("window.confirm = message => { window.warning = message; return false }")
  await click('Sign out')
  await browser('wait', '--fn', 'window.warning?.includes("Cloud keeps the links")')
  await downloaded()
  await evaluate("window.confirm = () => true")
  await click('Sign out')
  await locked()
  await browser('reload')
  await locked()
  await signIn(app.password)
  await downloaded()
  assert.equal(await position(), 12)

  await readOffline(20)
  assert.equal(await position(), 12, 'Progress is still pending before the 401')
  await browser('cookies', 'clear')
  await reconnect()
  await browser('reload')
  await paused()
  await click('Actions for Seasons in the valley')
  await click('Add to Up next')
  await browser('wait', '#up-next')
  assert.equal((await owner.library()).articles[0].upNext, null)
  await goOffline()
  await browser('reload')
  await paused()
  await reconnect()
  await resume()
  await synced(20)
  assert.equal((await owner.library()).articles[0].upNext, 0)

  await readOffline(30)
  assert.equal(await position(), 20, 'Progress is still pending before local expiry')
  await evaluate(`(() => {
    const now = Date.now()
    Date.now = () => now + 31 * 86400000
    document.dispatchEvent(new Event('visibilitychange'))
  })()`)
  await paused()
  await browser('reload')
  await paused()
  await reconnect()
  await resume()
  await synced(30)
  await goOffline()
  await evaluate('window.confirm = () => true')
  await click('Sign out')
  await locked()
  await browser('reload')
  await locked()
  await reconnect()
  await browser('reload')
  await locked()
  console.log('Offline sign-out and expiry passed.')
} finally {
  await browser('close')
  await app.close()
}
