import assert from 'node:assert/strict'
import { browser, evaluate, signIn, save } from './browser-helpers.mjs'
import { serve } from './harness.mjs'
import { illustration, publisher } from './publisher.mjs'

const app = await serve(publisher(illustration))
const click = name => browser('find', 'role', 'button', 'click', '--name', name, '--exact')
try {
  await browser('open', app.url)
  await browser('set', 'viewport', '320', '720')
  await signIn(app.password)
  await save('https://publisher.test/reading')
  await browser('wait', '--fn', 'document.body.innerText.includes("Seasons in the valley")')
  await click('Seasons in the valley')
  await browser('wait', '--fn', 'document.querySelector("article img")?.naturalWidth > 0')
  const layout = await evaluate(`(() => {
    const image = document.querySelector("article img")
    const { width, height } = image.getBoundingClientRect()
    return { alt: image.alt, width, height, origin: new URL(image.src).origin }
  })()`)
  assert.equal(layout.alt, 'The valley in June')
  assert.equal(layout.origin, app.url)
  assert.ok(layout.width > 0 && layout.width <= 320)
  assert.ok(Math.abs(layout.width - layout.height * 2) < 1)
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  assert.ok(await evaluate('performance.getEntriesByType("resource").every(r => r.name.startsWith(location.origin))'))
  const article = await browser('get', 'text', 'article')
  assert.match(article, /Early summer.*The first day of summer.*Snow returns.*The last day of autumn.*By December/s)
  console.log('Private illustrations browser journey passed.')
} finally {
  await browser('close')
  await app.close()
}
