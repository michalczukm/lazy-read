import assert from 'node:assert/strict'
import { browser, click, evaluate, signIn, save, see } from './browser-helpers.mjs'
import { serve } from './harness.mjs'
import { assist, illustration, publisher } from './publisher.mjs'

let recover = false
const app = await serve(publisher(url => {
  if (url.pathname === '/older') return illustration({ pathname: '/reading' })
  if (recover && url.pathname === '/missing.png') return illustration({ pathname: '/valley.png' })
  return illustration(url)
}))
try {
  await browser('open', app.url)
  await browser('set', 'viewport', '320', '720')
  await signIn()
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
  await click('Back')
  const url = 'https://publisher.test/older'
  const { id, path } = await app.seedLegacy(url, 'Older valley')
  const { reading } = await assist(app, url)
  reading.html = reading.html.replace(reading.images[0], path)
  reading.images = [path]
  await app.db.prepare('UPDATE articles SET reader = ? WHERE id = ?').bind(JSON.stringify(reading), id).run()
  await browser('reload')
  await see('Older valley')
  await browser('wait', '--fn', `document.querySelector('[aria-label="Older valley"]')?.innerText.includes("Available offline")`)
  recover = true
  await click('Actions for Older valley')
  await click('Download images')
  await browser('wait', '--fn', '!document.querySelector("dialog")')
  await browser('set', 'offline', 'on')
  await browser('reload')
  await see('Older valley')
  await click('Older valley')
  await browser('wait', '--fn', 'document.querySelectorAll("article img").length === 2')
  await browser('wait', '--fn', '[...document.querySelectorAll("article img")].every(img => img.naturalWidth > 0)')
  assert.deepEqual(await app.media(), [app.aliceId + '/' + path.slice('/api/media/'.length)])
  console.log('Private illustrations and recovery alongside an older Cloud image passed.')
} finally {
  await browser('close')
  await app.close()
}
