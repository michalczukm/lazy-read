import assert from 'node:assert/strict'
import { browser, evaluate, signIn, save } from './browser-helpers.mjs'
import { serve } from './harness.mjs'
import { html, page, publisher, technical } from './publisher.mjs'

let available = false
const app = await serve(publisher(url => {
  if (url.pathname === '/short') return html(page('Short read', '<p>I heard the first cuckoo of the year today.</p>'))
  if (url.pathname === '/large') return html(page('Too big', '<!--' + 'x'.repeat(2_100_000) + '-->'))
  return html(available ? technical : page('Access', '<p>Sign in to continue reading.</p>'))
}))
const url = 'https://publisher.test/reading'
const click = name => browser('find', 'role', 'button', 'click', '--name', name, '--exact')
const see = text => browser('wait', '--fn', `document.body.innerText.includes(${JSON.stringify(text)})`)
try {
  await browser('open', app.url)
  await browser('set', 'viewport', '320', '720')
  await signIn(app.password)
  await save(url)
  await browser('wait', 'a[href="' + url + '"]')
  await see('Retry')
  available = true
  await click('Retry')
  await see('A guide to article parsing')
  await click('A guide to article parsing')
  await browser('wait', 'article pre')
  const article = await browser('get', 'text', 'article')
  assert.match(article, /Our first paragraph.*Our closing paragraph/s)
  assert.match(article, /if \(a < b\) \{\n  return a & 1/)
  assert.match(article, /Jo Smith/)
  assert.match(article, /Steps in order/)
  assert.doesNotMatch(article, /Browse our products/)
  assert.equal(await evaluate('Boolean(window.injected)'), false)
  assert.equal(await evaluate('document.querySelectorAll("article img[src^=http], article iframe, article script").length'), 0)
  assert.ok(await evaluate('performance.getEntriesByType("resource").every(r => r.name.startsWith(location.origin))'))
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  await click('Back')
  await save('https://publisher.test/short')
  await see('Short read')
  await click('Short read')
  await see('I heard the first cuckoo')
  await click('Back')
  await save('https://publisher.test/large')
  await see('Retry')
  assert.equal(await browser('get', 'count', 'a[href="https://publisher.test/large"]'), '1')
  console.log('Private reader browser journey passed.')
} finally {
  await browser('close')
  await app.close()
}
