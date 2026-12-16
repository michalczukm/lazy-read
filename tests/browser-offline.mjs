import assert from 'node:assert/strict'
import { browser, evaluate, signIn } from './browser-helpers.mjs'
import { login } from './client.mjs'
import { serve } from './harness.mjs'
import { html, illustrated, illustration, page, prepared, publisher } from './publisher.mjs'

const click = name => browser('find', 'role', 'button', 'click', '--name', name, '--exact')
const see = text => browser('wait', '--fn', `document.body.innerText.includes(${JSON.stringify(text)})`)
async function online(state) {
  const reported = await evaluate('navigator.onLine')
  await browser('set', 'offline', state ? 'off' : 'on')
  // Chrome's network emulation can reset navigator.onLine on reload.
  if (state && reported) await evaluate("window.dispatchEvent(new Event('online'))")
}
const app = await serve(publisher(url => {
  if (url.pathname === '/city') return html(page('A weekend in Łódź',
    '<p>The last tram carried us back to the city centre just before midnight.</p>'))
  if (url.pathname === '/second') return html(illustrated.replaceAll('Seasons in the valley', 'The second valley'))
  return illustration(url)
}))

try {
  const owner = await login(app)
  async function add(path) {
    const url = 'https://publisher.test' + path
    await owner.post('/api/articles', { url })
    const article = await prepared(owner, url)
    assert.equal(article.status, 'ready')
    return article.id
  }
  const city = await add('/city')
  await owner.post('/api/organize', { action: 'archive', id: city })
  const valley = await add('/reading')

  await browser('open', app.url)
  await signIn(app.password)
  await see('Seasons in the valley')
  await see('Available offline')
  await online(false)
  await browser('reload')
  await see('Seasons in the valley')
  assert.ok(await evaluate('document.querySelector("input[type=url]").disabled'))
  assert.ok(await evaluate('document.querySelector("button[aria-label^=Actions]").disabled'))
  await click('Search')
  await browser('find', 'role', 'searchbox', 'fill', 'weeknd in Lodz')
  await see('A weekend in Łódź')
  await see('Online only')
  assert.ok(await evaluate('document.querySelector("button[aria-label*=weekend]").disabled'))
  await click('Done')
  await click('Seasons in the valley')
  await browser('wait', '--fn', 'document.querySelector("article img")?.naturalWidth > 0')
  assert.match(await browser('get', 'text', 'article'), /Early summer.*Snow returns.*By December/s)
  await click('Back')

  await owner.post('/api/organize', { action: 'archive', id: valley })
  await owner.post('/api/organize', { action: 'restore', id: city })
  await add('/second')
  await browser('network', 'route', '**/api/media/**', '--abort')
  await online(true)
  await see('The second valley')
  await see('Text only')
  await see('A weekend in Łódź')
  assert.doesNotMatch(await browser('get', 'text', 'main'), /Seasons in the valley/)
  await browser('network', 'unroute')
  await online(false)
  await browser('reload')
  await see('Text only')
  await click('The second valley')
  await see('Early summer')
  assert.ok(await evaluate('document.querySelector("footer button").disabled'))
  await click('Back')
  await online(true)
  await browser('wait', '--fn', 'document.querySelector("li")?.innerText.includes("Available offline")')
  console.log('Offline browser journey passed.')
} finally {
  await browser('close')
  await app.close()
}
