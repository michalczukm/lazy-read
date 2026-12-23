import assert from 'node:assert/strict'
import { browser, click, evaluate, save, see } from './browser-helpers.mjs'
import { serve } from './harness.mjs'
import { diagram, html, page, publisher } from './publisher.mjs'

let updated = false
let changed = false
const app = await serve(publisher(url => {
  if (url.pathname === '/report') return html(page('Survey report', `
    <p>First paragraph.</p>
    <div class="upHtmlApp"><div class="up-html-app">
      ${updated ? '<div class="flourish-embed" data-src="visualisation/123"></div>' : ''}
    </div></div>
    <div class="upArticleReference"><span class="${updated ? 'up-article-reference' : 'legacy'}">
      <button aria-controls="details"><span>Open image description </span><span>Close image description </span></button>
      <div id="details" class="up-article-reference__content" aria-hidden="true" inert>Fewer people chose the second option.</div>
    </span></div>
    <img src="/map.png" alt="Map"><p>${changed ? 'Different' : 'Last'} paragraph.</p>`))
  if (url.pathname === '/map.png' && updated) return new Response(null, { status: 404 })
  return new Response(diagram, { headers: { 'content-type': 'image/png' } })
}))
try {
  await browser('--args', '--host-resolver-rules=MAP publisher.test ~NOTFOUND', 'open', app.url)
  await browser('set', 'viewport', '390', '844')
  await browser('wait', '[aria-label=Local]')
  await click('Local')
  await browser('wait', 'input[type=url]')
  await save('https://publisher.test/report')
  await see('Available offline')
  await click('Survey report')
  await see('Open image description')
  await browser('wait', '--fn', 'document.querySelector("article img")?.naturalWidth > 0')
  await click('Back')
  updated = true
  changed = true
  await click('Actions for Survey report')
  await click('Download images')
  await see('page has changed')
  await click('Cancel')
  changed = false
  await click('Actions for Survey report')
  await click('Download images')
  await browser('wait', '--fn', '!document.querySelector("dialog") || !!document.querySelector("[role=alert]")')
  assert.equal(await browser('get', 'count', 'dialog'), '0')
  await browser('set', 'offline', 'on')
  await browser('reload')
  await see('Available offline')
  await click('Survey report')
  await see('Fewer people chose the second option.')
  await browser('wait', '--fn', 'document.querySelectorAll("article img").length === 2 && [...document.querySelectorAll("article img")].every(i => i.naturalWidth && i.src.startsWith("blob:"))')
  assert.doesNotMatch(await browser('get', 'text', 'article'), /Open image description|Some images are missing/)
  assert.deepEqual(await evaluate('[...document.querySelectorAll("article img")].map(img => img.alt)'), ['Chart', 'Map'])
  console.log('Offline chart repair preserved the existing map and rejected changed prose.')
} finally {
  await browser('close')
  await app.close()
}
