import assert from 'node:assert/strict'
import { browser, evaluate, signIn, save } from './browser-helpers.mjs'
import { serve } from './harness.mjs'
import { illustration, publisher } from './publisher.mjs'

const app = await serve(publisher(illustration))
const offline = value => browser('set', 'offline', value)
const downloaded = () => browser('wait', '--fn', 'document.body.innerText.includes("Available offline")')
async function locked() {
  await browser('wait', 'input[type=password]')
  assert.doesNotMatch(await browser('get', 'text', 'body'), /publisher.test|Seasons|Early summer/)
}

try {
  await browser('open', app.url)
  await signIn(app.password)
  await save('https://publisher.test/reading')
  await downloaded()
  await offline('on')
  await browser('reload')
  await downloaded()
  await browser('find', 'role', 'button', 'click', '--name', 'Sign out')
  await locked()
  await browser('reload')
  await locked()
  await offline('off')
  await browser('reload')
  await locked()
  await signIn(app.password)
  await downloaded()
  await browser('cookies', 'clear')
  await browser('reload')
  await locked()
  await offline('on')
  await browser('reload')
  await locked()

  await offline('off')
  await signIn(app.password)
  await downloaded()
  await offline('on')
  await browser('reload')
  await downloaded()
  await evaluate(`(() => {
    const now = Date.now()
    Date.now = () => now + 31 * 86400000
    document.dispatchEvent(new Event('visibilitychange'))
  })()`)
  await locked()
  await browser('reload')
  await locked()
  console.log('Offline sign-out and expiry passed.')
} finally {
  await browser('close')
  await app.close()
}
